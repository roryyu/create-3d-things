/**
 * 千问图片生成（DashScope 原生协议）。
 * 移植自 zhubao server/image-service.mjs 的 dashscope 分支 + model-config.mjs 端点推导
 * + provider-error.mjs 脱敏错误映射。compatible-mode 不支持出图，
 * 端点固定推导为同域 /api/v1/services/aigc/multimodal-generation/generation。
 */

export const imageConfig = {
  apiKey: process.env.IMAGE_API_KEY || process.env.DASHSCOPE_API_KEY || '',
  baseUrl: process.env.IMAGE_BASE_URL || process.env.DASHSCOPE_BASE_URL || 'https://dashscope.aliyuncs.com/compatible-mode/v1',
  model: process.env.IMAGE_MODEL || 'qwen-image-3.0-pro',
  timeoutMs: Number(process.env.IMAGE_TIMEOUT_MS || 240_000),
}

export interface ImageRef {
  /** 纯 base64，不含 data: 前缀。 */
  base64: string
  mediaType: 'image/jpeg' | 'image/png' | 'image/webp'
}

/** 图片魔数校验（移植 zhubao imageType）：只认 PNG/JPEG/WEBP 真实字节。 */
export function imageExtension(bytes: Uint8Array): '.png' | '.jpg' | '.webp' {
  if (bytes.length >= 8 && bytes[0] === 137 && bytes[1] === 80 && bytes[2] === 78 && bytes[3] === 71 && bytes[4] === 13 && bytes[5] === 10 && bytes[6] === 26 && bytes[7] === 10) return '.png'
  if (bytes.length >= 3 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return '.jpg'
  if (bytes.length >= 12 && Buffer.from(bytes.subarray(0, 4)).toString('ascii') === 'RIFF' && Buffer.from(bytes.subarray(8, 12)).toString('ascii') === 'WEBP') return '.webp'
  throw new Error('模型未返回有效的 PNG、JPEG 或 WEBP 图片')
}

/**
 * 清晰度 + 画幅比例 → 像素尺寸（移植 zhubao helperSize）。
 * 1k/2k 是等效像素面积；比例超 1:8～8:1 拒绝；4K 由入参 schema 直接拒绝。
 */
export function computeImageSize(imageSize: '1k' | '2k', aspectRatio?: string): string {
  // 服务层兜底：4K 等非法清晰度直接拒绝（API schema 已先行拦截）。
  if (imageSize !== '1k' && imageSize !== '2k') {
    throw new Error('当前图片模型最高支持约 2K 等效像素，请选择 1k 或 2k')
  }
  const area = imageSize === '1k' ? 1024 ** 2 : 2048 ** 2
  const ratio = /^(\d+):(\d+)$/.exec(aspectRatio || '')
  const factor = ratio ? Number(ratio[1]) / Number(ratio[2]) : 1
  if (factor < 1 / 8 || factor > 8) throw new Error('图片比例超出当前模型支持范围')
  return `${Math.floor(Math.sqrt(area * factor) / 16) * 16}*${Math.floor(Math.sqrt(area / factor) / 16) * 16}`
}

/** DashScope 原生出图端点：取 base 的 host，替换路径。 */
export function imageEndpoint(): URL {
  const url = new URL(imageConfig.baseUrl)
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('图片接口地址格式不正确')
  }
  url.pathname = '/api/v1/services/aigc/multimodal-generation/generation'
  url.search = ''
  url.hash = ''
  return url
}

/** 有界读取错误响应并脱敏（移植 zhubao imageProviderError，不保留原始服务商响应）。 */
async function providerError(response: Response): Promise<Error> {
  const reader = response.body?.getReader()
  let bytes = 0
  const chunks: Uint8Array[] = []
  if (reader) {
    try {
      while (bytes < 8192) {
        const { done, value } = await reader.read()
        if (done) break
        const chunk = value.subarray(0, 8192 - bytes)
        chunks.push(chunk)
        bytes += chunk.length
      }
    } finally {
      await reader.cancel().catch(() => {})
    }
  }
  const text = Buffer.concat(chunks).toString('utf8')
  let packet: any
  try { packet = JSON.parse(text) } catch {}
  const value = packet?.error?.message || packet?.message || packet?.msg
  let detail = typeof value === 'string' ? value : ''
  if (imageConfig.apiKey) detail = detail.replaceAll(imageConfig.apiKey, '[REDACTED]')
  detail = detail.replace(/Bearer\s+[^\s"'<>]+/gi, 'Bearer [REDACTED]')
    .replace(/\bsk-[\w-]+/g, '[REDACTED]')
    .replace(/data:image\/[^\s"'<>]+/gi, '[IMAGE]')
    .replace(/https?:\/\/[^\s"'<>]+/g, '[URL]')
    .replace(/[\u0000-\u001f]/g, ' ').slice(0, 500)
  const prefix = response.status === 429
    ? '模型服务额度不足或请求过于频繁'
    : [401, 403].includes(response.status)
      ? '模型服务鉴权失败，请检查图片服务 Key 与模型权限'
      : '图片模型调用失败'
  return new Error(`${prefix}（HTTP ${response.status}）${detail ? '：' + detail : '，请检查接口地址、模型权限和请求协议'}`)
}

export interface GeneratedImage {
  bytes: Uint8Array
  ext: '.png' | '.jpg' | '.webp'
}

/**
 * 调千问图片模型：文生图或 ≤4 张参考图编辑。
 * 响应只认真实图片字节（URL 下载或 b64），不把文字当生成结果。
 */
export async function generateImage(params: {
  prompt: string
  refs: ImageRef[]
  aspectRatio?: string
  imageSize: '1k' | '2k'
}): Promise<GeneratedImage> {
  if (!imageConfig.apiKey) {
    throw new Error('IMAGE_API_KEY / DASHSCOPE_API_KEY 未配置，请在 .env 中设置')
  }
  const size = computeImageSize(params.imageSize, params.aspectRatio)
  const signal = AbortSignal.timeout(imageConfig.timeoutMs)
  const body = JSON.stringify({
    model: imageConfig.model,
    input: {
      messages: [{
        role: 'user',
        content: [
          ...params.refs.map((r) => ({ image: `data:${r.mediaType};base64,${r.base64}` })),
          { text: params.prompt },
        ],
      }],
    },
    parameters: { n: 1, watermark: false, size },
  })
  const response = await fetch(imageEndpoint(), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${imageConfig.apiKey}` },
    body,
    signal,
  })
  if (!response.ok) throw await providerError(response)
  const result: any = await response.json()
  const content = (result.choices || result.output?.choices)?.[0]?.message?.content
  const link = Array.isArray(content)
    ? content.find((x: any) => x.image || x.image_url)?.image || content.find((x: any) => x.image_url)?.image_url?.url
    : null
  let bytes: Uint8Array
  if (typeof link === 'string' && link.startsWith('data:image/')) {
    bytes = Buffer.from(link.split(',')[1] || '', 'base64')
  } else if (typeof link === 'string' && /^https?:\/\//.test(link)) {
    const downloaded = await fetch(link, { signal })
    if (!downloaded.ok) throw new Error('模型图片下载失败')
    bytes = Buffer.from(await downloaded.arrayBuffer())
  } else {
    throw new Error('模型响应中没有图片，未将文字或预存图片当作生成结果')
  }
  if (bytes.length > 50 * 1024 * 1024) throw new Error('模型输出图片超过本地 50 MiB 限制')
  return { bytes, ext: imageExtension(bytes) }
}
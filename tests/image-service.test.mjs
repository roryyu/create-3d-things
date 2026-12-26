import assert from 'node:assert/strict'
import { test } from 'node:test'
import { IMAGE_PRESETS, findImagePreset, buildImagePrompt } from '../shared/utils/image-presets.ts'

// imageConfig 在模块加载时读取环境变量，先设置再动态导入（不调真实付费接口）。
process.env.IMAGE_API_KEY = 'test-key-123'
process.env.IMAGE_BASE_URL = 'https://dashscope.aliyuncs.com/compatible-mode/v1'
process.env.IMAGE_MODEL = 'qwen-image-test'
const {
  generateImage, computeImageSize, imageExtension, imageEndpoint,
} = await import('../server/utils/image/dashscope.ts')

// 最小 PNG 魔数字节（imageExtension 只校验魔数）
const PNG_BYTES = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13])
const PNG_DATA_URL = 'data:image/png;base64,' + PNG_BYTES.toString('base64')

test('清晰度与比例 → 像素换算（/16 取整），4K 与超范围比例拒绝', () => {
  assert.equal(computeImageSize('1k'), '1024*1024')
  assert.equal(computeImageSize('2k', '1:1'), '2048*2048')
  assert.equal(computeImageSize('1k', '16:9'), '1360*768')
  assert.throws(() => computeImageSize('1k', '1:9'), /比例超出/)
  assert.throws(() => computeImageSize('4k'), /2K/)
})

test('图片魔数校验：PNG/JPEG/WEBP 通过，其余拒绝', () => {
  assert.equal(imageExtension(PNG_BYTES), '.png')
  assert.equal(imageExtension(Buffer.from([255, 216, 255, 224])), '.jpg')
  const webp = Buffer.alloc(16)
  webp.write('RIFF', 0, 'ascii')
  webp.write('WEBP', 8, 'ascii')
  assert.equal(imageExtension(webp), '.webp')
  assert.throws(() => imageExtension(Buffer.from('not an image')), /有效的 PNG/)
})

test('DashScope 原生端点推导：保留 host，替换路径', () => {
  const url = imageEndpoint()
  assert.equal(url.host, 'dashscope.aliyuncs.com')
  assert.equal(url.pathname, '/api/v1/services/aigc/multimodal-generation/generation')
})

test('generateImage 请求体形状：原生协议 messages + parameters，参考图在前文字在后', async (t) => {
  let captured
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    captured = { url: String(url), opts }
    return Response.json({ output: { choices: [{ message: { content: [{ image: PNG_DATA_URL }] } }] } })
  })
  const { bytes, ext } = await generateImage({
    prompt: '一枚戒指',
    refs: [{ base64: 'AAAA', mediaType: 'image/png' }],
    aspectRatio: '1:1',
    imageSize: '2k',
  })
  assert.equal(ext, '.png')
  assert.deepEqual([...bytes], [...PNG_BYTES])
  assert.equal(captured.url, imageEndpoint().href)
  assert.equal(captured.opts.method, 'POST')
  assert.equal(captured.opts.headers.Authorization, 'Bearer test-key-123')
  const body = JSON.parse(captured.opts.body)
  assert.equal(body.model, 'qwen-image-test')
  const content = body.input.messages[0].content
  assert.equal(body.input.messages[0].role, 'user')
  assert.deepEqual(content[0], { image: 'data:image/png;base64,AAAA' })
  assert.deepEqual(content[1], { text: '一枚戒指' })
  assert.deepEqual(body.parameters, { n: 1, watermark: false, size: '2048*2048' })
})

test('generateImage 支持 URL 结果下载', async (t) => {
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url) => {
    calls.push(String(url))
    if (calls.length === 1) {
      return Response.json({ output: { choices: [{ message: { content: [{ image: 'https://cdn.example/x.png' }] } }] } })
    }
    return new Response(PNG_BYTES, { status: 200 })
  })
  const { ext } = await generateImage({ prompt: '戒指', refs: [], imageSize: '1k' })
  assert.equal(ext, '.png')
  assert.deepEqual(calls, [imageEndpoint().href, 'https://cdn.example/x.png'])
})

test('429/401 友好错误映射且脱敏凭证', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response(
    JSON.stringify({ error: { message: 'quota sk-secret123 exceeded, key test-key-123' } }),
    { status: 429 },
  ))
  await assert.rejects(
    () => generateImage({ prompt: 'x', refs: [], imageSize: '1k' }),
    (err) => {
      assert.ok(err.message.includes('额度不足或请求过于频繁'))
      assert.ok(err.message.includes('HTTP 429'))
      assert.ok(!err.message.includes('sk-secret123'))
      assert.ok(!err.message.includes('test-key-123'))
      return true
    },
  )
  t.mock.method(globalThis, 'fetch', async () => new Response('{"message":"bad key"}', { status: 401 }))
  await assert.rejects(
    () => generateImage({ prompt: 'x', refs: [], imageSize: '1k' }),
    /鉴权失败.*HTTP 401/,
  )
})

test('响应没有图片时拒绝，不把文字当生成结果', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    output: { choices: [{ message: { content: [{ text: '抱歉我无法生成' }] } }] },
  }))
  await assert.rejects(() => generateImage({ prompt: 'x', refs: [], imageSize: '1k' }), /没有图片/)
})

test('珠宝预设：minRefs 约束与提示词组装', () => {
  assert.equal(IMAGE_PRESETS.length, 8)
  assert.equal(findImagePreset('design').minRefs, 0)
  assert.equal(findImagePreset('fusion').minRefs, 2)
  assert.equal(findImagePreset('refine').minRefs, 1)
  assert.equal(findImagePreset('nope'), undefined)
  const prompt = buildImagePrompt(findImagePreset('setting'), '椭圆形蓝宝石', '3:4', '2k')
  assert.ok(prompt.includes('裸石'))
  assert.ok(prompt.includes('椭圆形蓝宝石'))
  assert.ok(prompt.includes('3:4'))
  assert.ok(prompt.includes('2k'))
})
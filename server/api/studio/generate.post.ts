import { randomUUID } from 'node:crypto'
import { getUserFromToken } from '../../utils/auth'
import { createQwenClient, parseQwenJson, qwenConfig } from '../../utils/qwen'
import { prisma } from '../../utils/prisma'
import { tryAcquireUserSlot, releaseUserSlot } from '../../utils/task-busy'
import { saveModelArtifacts } from '../../utils/artifacts'
import { decorateTask } from '../../utils/design-tasks'
import {
  evaluateScultaScript, extractScultaScript, ScultaEvalError,
} from '../../utils/sculta/engine'
import {
  buildScultaSystemPrompt, buildScultaTextPrompt, buildScultaImagePrompt,
  buildAnalysisSystemPrompt, buildAnalysisPrompt, buildScultaCorrectionPrompt,
} from '../../utils/sculta/prompts'
import type { ChatCompletionMessageParam } from 'openai/resources/chat/completions'
import { z } from 'zod'

/** 单次文字描述上限（字符）。 */
const MAX_TEXT_LENGTH = 2000
/** 纯 base64 图片上限（约 15MB 图片），不含 data: 前缀。 */
const MAX_IMAGE_LENGTH = 20_000_000
/** 建模脚本求值失败后的最大修正重试次数（对齐 zhubao attempts 上限）。 */
const MAX_CORRECTIONS = 2

const requestSchema = z.object({
  text: z.string().trim().max(MAX_TEXT_LENGTH, `文字描述最多 ${MAX_TEXT_LENGTH} 字，请精简后重试`).default(''),
  imageBase64: z.string().trim().max(MAX_IMAGE_LENGTH).default(''),
  mediaType: z.enum(['image/jpeg', 'image/png', 'image/webp']).default('image/jpeg'),
  mode: z.enum(['jewelry', 'product']).default('jewelry'),
})

/**
 * POST /api/studio/generate
 * 文字/图片 → （图片先 Qwen-VL 结构分析）→ Qwen 生成 Sculta-Pipe 脚本
 * → sculta WASM strict 求值（失败回喂修正 ≤2 次）→ GLB + 四视角 PNG + 统计。
 *
 * 日志只记阶段名与长度等元数据，禁止输出脚本正文、图片、凭证或模型原文。
 */
export default defineEventHandler(async (event) => {
  const requestId = randomUUID()
  const startedAt = performance.now()
  let stage = '鉴权'
  const log = (message: string, details: Record<string, string | number | boolean> = {}) => {
    console.log(`[studio/generate][${requestId}] ${message}`, {
      stage, elapsedMs: Math.round(performance.now() - startedAt), ...details,
    })
  }
  const onProgress = (message: string, details: Record<string, string | number | boolean> = {}) => {
    stage = message
    log(message, details)
  }

  const user = getUserFromToken(event)
  if (!user) throw createError({ statusCode: 401, message: '未授权' })

  const request = requestSchema.safeParse(await readBody(event))
  if (!request.success) {
    throw createError({ statusCode: 400, message: '请求参数不合法，请检查描述长度、图片格式或模式' })
  }
  const { text, imageBase64, mediaType, mode } = request.data
  if (!text && !imageBase64) {
    throw createError({ statusCode: 400, message: '请输入文字描述或上传参考图' })
  }
  if (!tryAcquireUserSlot(user.userId)) {
    throw createError({ statusCode: 409, message: '已有设计正在生成，请等待完成后再提交' })
  }
  log('收到请求', { mode, textLength: text.length, hasImage: !!imageBase64 })

  const taskId = randomUUID()
  try {
    const client = createQwenClient()
    const imageUrl = imageBase64 ? `data:${mediaType};base64,${imageBase64}` : ''

    // 图片模式：先结构分析（失败不阻断，跳过 plan 直接建模）。
    let plan: unknown = null
    if (imageUrl) {
      onProgress('图片结构分析')
      try {
        const analysis = await client.chat.completions.create({
          model: qwenConfig.visionModel,
          messages: [
            { role: 'system', content: buildAnalysisSystemPrompt() },
            { role: 'user', content: [
              { type: 'image_url', image_url: { url: imageUrl } },
              { type: 'text', text: buildAnalysisPrompt(text) },
            ] },
          ] as ChatCompletionMessageParam[],
        })
        plan = parseQwenJson(analysis.choices[0]?.message?.content || '')
        log('结构分析完成', { hasPlan: !!plan })
      } catch (err: any) {
        log('结构分析失败，跳过', { message: err?.message?.slice(0, 120) || '' })
      }
    }

    onProgress('准备建模提示词', { channel: imageUrl ? '视觉模型' : '文档模型' })
    const systemPrompt = buildScultaSystemPrompt(mode)
    const userPrompt = imageUrl ? buildScultaImagePrompt(text, plan) : buildScultaTextPrompt(text)
    const messages: ChatCompletionMessageParam[] = [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: imageUrl
        ? [{ type: 'image_url', image_url: { url: imageUrl } }, { type: 'text', text: userPrompt }]
        : userPrompt },
    ]
    const model = imageUrl ? qwenConfig.visionModel : qwenConfig.docModel

    // 生成 → 求值 → 失败回喂修正（同一对话，≤2 次）。
    let script = ''
    let result: Awaited<ReturnType<typeof evaluateScultaScript>> | null = null
    let lastError = ''
    for (let attempt = 0; attempt <= MAX_CORRECTIONS; attempt++) {
      onProgress(attempt === 0 ? '调用建模模型' : `修正重试 ${attempt}/${MAX_CORRECTIONS}`)
      const response = await client.chat.completions.create({ model, messages })
      const rawText = response.choices[0]?.message?.content || ''
      log('建模模型返回', { outputLength: rawText.length, attempt })
      try {
        script = extractScultaScript(rawText)
        result = await evaluateScultaScript(script)
        break
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err)
        log('求值失败', { attempt, errorLength: lastError.length })
        if (attempt >= MAX_CORRECTIONS) break
        messages.push({ role: 'assistant', content: rawText })
        messages.push({ role: 'user', content: buildScultaCorrectionPrompt(lastError) })
      }
    }

    if (!result) {
      const error = `建模失败：${lastError.slice(0, 500)}`
      await prisma.designTask.create({
        data: { id: taskId, userId: user.userId, kind: 'model', mode, prompt: text || '(参考图建模)', status: 'failed', error },
      })
      throw createError({ statusCode: 422, message: error })
    }

    onProgress('保存产物')
    const artifacts = await saveModelArtifacts(taskId, { glb: result.glb, png: result.png, script })
    const task = await prisma.designTask.create({
      data: {
        id: taskId, userId: user.userId, kind: 'model', mode,
        prompt: text || '(参考图建模)', script, status: 'succeeded',
        artifacts, stats: result.stats as object,
      },
    })
    log('请求成功', { parts: result.stats.parts.length, elapsedMs: result.stats.elapsedMs })
    return { success: true, task: decorateTask(task), warnings: result.warnings }
  } catch (err: any) {
    if (err?.statusCode) throw err
    log('请求异常', { error: err?.message?.slice(0, 200) || String(err) })
    throw createError({ statusCode: 500, message: err instanceof ScultaEvalError ? err.message : '建模服务异常，请稍后重试' })
  } finally {
    releaseUserSlot(user.userId)
  }
})
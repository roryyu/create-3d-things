import { randomUUID } from 'node:crypto'
import { getUserFromToken } from '../../utils/auth'
import { prisma } from '../../utils/prisma'
import { tryAcquireUserSlot, releaseUserSlot } from '../../utils/task-busy'
import { saveImageArtifact } from '../../utils/artifacts'
import { decorateTask } from '../../utils/design-tasks'
import { generateImage } from '../../utils/image/dashscope'
import { IMAGE_PRESETS, findImagePreset, buildImagePrompt } from '#shared/utils/image-presets'
import { z } from 'zod'

const MAX_PROMPT_LENGTH = 12_000
const MAX_REF_LENGTH = 20_000_000
const presetIds = IMAGE_PRESETS.map((p) => p.id) as [string, ...string[]]

const requestSchema = z.object({
  prompt: z.string().trim().min(1, '请输入设计需求').max(MAX_PROMPT_LENGTH, `设计描述最多 ${MAX_PROMPT_LENGTH} 字`),
  preset: z.enum(presetIds).default('design'),
  refs: z.array(z.object({
    base64: z.string().min(1).max(MAX_REF_LENGTH),
    mediaType: z.enum(['image/jpeg', 'image/png', 'image/webp']),
  })).max(4, '最多使用 4 张参考图').default([]),
  aspectRatio: z.string().regex(/^\d+:\d+$/, '画幅比例格式应为 W:H').optional(),
  // 4K 明确拒绝：当前图片模型最高约 2K 等效像素，不接入超分。
  imageSize: z.enum(['1k', '2k'], { message: '当前图片模型最高支持约 2K 等效像素，请选择 1k 或 2k' }).default('2k'),
})

/**
 * POST /api/image/generate
 * 珠宝图片设计：文生图 / ≤4 张参考图编辑（DashScope 千问图片原生协议）。
 * 日志只记元数据，不输出提示词正文、图片与凭证。
 */
export default defineEventHandler(async (event) => {
  const user = getUserFromToken(event)
  if (!user) throw createError({ statusCode: 401, message: '未授权' })

  const request = requestSchema.safeParse(await readBody(event))
  if (!request.success) {
    throw createError({ statusCode: 400, message: request.error.issues[0]?.message || '请求参数不合法' })
  }
  const { prompt, preset: presetId, refs, aspectRatio, imageSize } = request.data
  const preset = findImagePreset(presetId)!
  if (refs.length < preset.minRefs) {
    throw createError({ statusCode: 400, message: `「${preset.label}」需要至少 ${preset.minRefs} 张参考图` })
  }
  if (!tryAcquireUserSlot(user.userId)) {
    throw createError({ statusCode: 409, message: '已有设计正在生成，请等待完成后再提交' })
  }

  const taskId = randomUUID()
  console.log(`[image/generate][${taskId}] 收到请求`, { preset: presetId, promptLength: prompt.length, refs: refs.length, imageSize })
  try {
    const fullPrompt = buildImagePrompt(preset, prompt, aspectRatio, imageSize)
    const { bytes, ext } = await generateImage({ prompt: fullPrompt, refs, aspectRatio, imageSize })
    const imagePath = await saveImageArtifact(taskId, bytes, ext)
    const task = await prisma.designTask.create({
      data: {
        id: taskId, userId: user.userId, kind: 'image', mode: 'jewelry', preset: presetId,
        prompt, status: 'succeeded', artifacts: { image: imagePath },
      },
    })
    console.log(`[image/generate][${taskId}] 成功`, { bytes: bytes.length, ext })
    return { success: true, task: decorateTask(task) }
  } catch (err: any) {
    const message = err?.name === 'TimeoutError'
      ? '生成超时，请在服务商控制台核对调用状态后重试'
      : err instanceof Error ? err.message : '图片生成失败，请检查模型配置或网络'
    await prisma.designTask.create({
      data: {
        id: taskId, userId: user.userId, kind: 'image', mode: 'jewelry', preset: presetId,
        prompt, status: 'failed', error: message.slice(0, 500),
      },
    }).catch(() => {})
    console.log(`[image/generate][${taskId}] 失败`, { message: message.slice(0, 200) })
    throw createError({ statusCode: 502, message })
  } finally {
    releaseUserSlot(user.userId)
  }
})
import { randomUUID } from 'node:crypto'
import { getUserFromToken } from '../../utils/auth'
import { prisma } from '../../utils/prisma'
import { saveModelArtifacts } from '../../utils/artifacts'
import { decorateTask, getOwnedTask } from '../../utils/design-tasks'
import { evaluateScultaScript, precheckScript, ScultaEvalError, MAX_SCRIPT_LENGTH } from '../../utils/sculta/engine'
import { z } from 'zod'

const requestSchema = z.object({
  script: z.string().trim().min(1, '脚本不能为空').max(MAX_SCRIPT_LENGTH, `脚本最多 ${MAX_SCRIPT_LENGTH} 字符`),
  taskId: z.string().uuid().optional(),
})

/**
 * POST /api/studio/evaluate
 * 手动编辑脚本后重新求值（不调大模型）。带 taskId 时更新该任务产物，
 * 否则新建一条 mode='general' 的任务记录。
 */
export default defineEventHandler(async (event) => {
  const user = getUserFromToken(event)
  if (!user) throw createError({ statusCode: 401, message: '未授权' })

  const request = requestSchema.safeParse(await readBody(event))
  if (!request.success) {
    throw createError({ statusCode: 400, message: request.error.issues[0]?.message || '请求参数不合法' })
  }
  const { script, taskId } = request.data
  try {
    precheckScript(script)
  } catch (err) {
    throw createError({ statusCode: 400, message: err instanceof Error ? err.message : '脚本规模超限' })
  }

  const existing = taskId ? await getOwnedTask(user, taskId, 'model') : null

  let result: Awaited<ReturnType<typeof evaluateScultaScript>>
  try {
    result = await evaluateScultaScript(script)
  } catch (err) {
    throw createError({
      statusCode: 422,
      message: err instanceof ScultaEvalError ? err.message : '脚本求值失败',
    })
  }

  const id = existing?.id || randomUUID()
  const artifacts = await saveModelArtifacts(id, { glb: result.glb, png: result.png, script })
  const data = {
    script, status: 'succeeded', error: null, artifacts, stats: result.stats as object,
  }
  const task = existing
    ? await prisma.designTask.update({ where: { id }, data })
    : await prisma.designTask.create({
        data: { id, userId: user.userId, kind: 'model', mode: 'general', prompt: '(手动求值)', ...data },
      })
  return { success: true, task: decorateTask(task), warnings: result.warnings }
})
import { prisma } from './prisma'
import type { AuthPayload } from './auth'

/**
 * DesignTask 的归属校验与出参装饰。
 * artifacts 落库是相对 data/ 的路径，出参统一转成 /api/files/<path> URL。
 */

export interface DecoratedTask {
  id: string
  kind: string
  mode: string
  preset: string | null
  prompt: string
  script: string | null
  status: string
  error: string | null
  stats: unknown
  artifacts: Record<string, string>
  createdAt: Date
}

export function decorateTask(task: {
  id: string; kind: string; mode: string; preset: string | null; prompt: string
  script: string | null; status: string; error: string | null; stats: unknown
  artifacts: unknown; createdAt: Date
}): DecoratedTask {
  const artifacts = (task.artifacts && typeof task.artifacts === 'object' ? task.artifacts : {}) as Record<string, string>
  return {
    id: task.id,
    kind: task.kind,
    mode: task.mode,
    preset: task.preset,
    prompt: task.prompt,
    script: task.script,
    status: task.status,
    error: task.error,
    stats: task.stats,
    artifacts: Object.fromEntries(Object.entries(artifacts).map(([k, v]) => [k, `/api/files/${v}`])),
    createdAt: task.createdAt,
  }
}

/** 取本人任务；不存在或不属于当前用户一律 404（不泄露他人任务存在性）。 */
export async function getOwnedTask(user: AuthPayload, taskId: string, kind?: 'model' | 'image') {
  const task = await prisma.designTask.findFirst({
    where: { id: taskId, userId: user.userId, ...(kind ? { kind } : {}) },
  })
  if (!task) throw createError({ statusCode: 404, message: '未找到该任务' })
  return task
}

/** 本人任务分页列表（新→旧）。 */
export async function listOwnedTasks(user: AuthPayload, kind: 'model' | 'image', query: Record<string, unknown>) {
  const page = Math.max(1, Number(query.page) || 1)
  const pageSize = Math.max(1, Math.min(50, Number(query.pageSize) || 10))
  const where = { userId: user.userId, kind }
  const [rows, total] = await Promise.all([
    prisma.designTask.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (page - 1) * pageSize, take: pageSize }),
    prisma.designTask.count({ where }),
  ])
  return { list: rows.map(decorateTask), total, page, pageSize }
}
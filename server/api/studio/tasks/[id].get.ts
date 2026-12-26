import { getUserFromToken } from '../../../utils/auth'
import { decorateTask, getOwnedTask } from '../../../utils/design-tasks'

/** GET /api/studio/tasks/:id —— 本人建模任务详情。 */
export default defineEventHandler(async (event) => {
  const user = getUserFromToken(event)
  if (!user) throw createError({ statusCode: 401, message: '未授权' })
  const id = getRouterParam(event, 'id') || ''
  const task = await getOwnedTask(user, id, 'model')
  return decorateTask(task)
})
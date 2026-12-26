import { getUserFromToken } from '../../utils/auth'
import { listOwnedTasks } from '../../utils/design-tasks'

/** GET /api/studio/tasks?page=&pageSize= —— 本人建模任务分页列表。 */
export default defineEventHandler(async (event) => {
  const user = getUserFromToken(event)
  if (!user) throw createError({ statusCode: 401, message: '未授权' })
  return listOwnedTasks(user, 'model', getQuery(event))
})
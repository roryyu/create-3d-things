import { getUserFromToken } from '../../utils/auth'
import { listOwnedTasks } from '../../utils/design-tasks'

/** GET /api/image/tasks?page=&pageSize= —— 本人图片任务分页列表。 */
export default defineEventHandler(async (event) => {
  const user = getUserFromToken(event)
  if (!user) throw createError({ statusCode: 401, message: '未授权' })
  return listOwnedTasks(user, 'image', getQuery(event))
})
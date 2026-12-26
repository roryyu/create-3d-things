import { extname } from 'node:path'
import { getUserFromToken } from '../../utils/auth'
import { getOwnedTask } from '../../utils/design-tasks'
import { readArtifact, resolveArtifactPath, ARTIFACT_MIME } from '../../utils/artifacts'

/**
 * GET /api/files/artifacts/<taskId>/<file>
 * 产物文件服务：鉴权 + 任务归属校验 + 路径逃逸防护。
 * 同源 cookie 鉴权，<img> 与 GLTFLoader 可直接加载。
 */
export default defineEventHandler(async (event) => {
  const user = getUserFromToken(event)
  if (!user) throw createError({ statusCode: 401, message: '未授权' })
  const relPath = getRouterParam(event, 'path') || ''
  const segments = relPath.split('/')
  // 形如 artifacts/<taskId>/<filename>，taskId 必须是 UUID 且属于当前用户。
  if (segments.length !== 3 || segments[0] !== 'artifacts') {
    throw createError({ statusCode: 404, message: '文件不存在' })
  }
  let abs: string
  try {
    abs = resolveArtifactPath(relPath)
  } catch {
    throw createError({ statusCode: 404, message: '文件不存在' })
  }
  await getOwnedTask(user, segments[1])
  let bytes: Buffer
  try {
    bytes = await readArtifact(relPath)
  } catch {
    throw createError({ statusCode: 404, message: '文件不存在' })
  }
  setHeader(event, 'Content-Type', ARTIFACT_MIME[extname(abs).toLowerCase()] || 'application/octet-stream')
  setHeader(event, 'Cache-Control', 'private, max-age=3600')
  return bytes
})
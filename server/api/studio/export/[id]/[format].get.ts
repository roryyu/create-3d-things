import { getUserFromToken } from '../../../../utils/auth'
import { getOwnedTask } from '../../../../utils/design-tasks'
import { exportScultaScript, SCULTA_EXPORT_FORMATS, type ScultaExportFormat } from '../../../../utils/sculta/engine'

const CONTENT_TYPES: Record<ScultaExportFormat, string> = {
  glb: 'model/gltf-binary',
  stl: 'model/stl',
  step: 'application/step',
  obj: 'text/plain; charset=utf-8',
  '3mf': 'model/3mf',
  svg: 'image/svg+xml',
}

/**
 * GET /api/studio/export/:id/:format
 * 从任务存储的脚本即时求值导出（毫秒级），不预生成文件。
 * 注：JS API 不支持 usdz（CLI convert 专属），故格式白名单为 glb/stl/step/obj/3mf/svg。
 */
export default defineEventHandler(async (event) => {
  const user = getUserFromToken(event)
  if (!user) throw createError({ statusCode: 401, message: '未授权' })
  const id = getRouterParam(event, 'id') || ''
  const format = getRouterParam(event, 'format') || ''
  if (!SCULTA_EXPORT_FORMATS.includes(format as ScultaExportFormat)) {
    throw createError({ statusCode: 400, message: `不支持的导出格式，可选：${SCULTA_EXPORT_FORMATS.join('/')}` })
  }
  const task = await getOwnedTask(user, id, 'model')
  if (!task.script) throw createError({ statusCode: 400, message: '该任务没有可导出的建模脚本' })

  let bytes: Uint8Array
  try {
    bytes = await exportScultaScript(task.script, format as ScultaExportFormat)
  } catch (err) {
    throw createError({ statusCode: 422, message: err instanceof Error ? err.message : '导出求值失败' })
  }
  setHeader(event, 'Content-Type', CONTENT_TYPES[format as ScultaExportFormat])
  setHeader(event, 'Content-Disposition', `attachment; filename="${id}.${format}"`)
  return bytes
})
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve, relative, extname } from 'node:path'

/**
 * 任务产物存储：文件本体在 data/artifacts/<taskId>/，数据库只存相对 data/ 的路径。
 * 读取前必须做路径逃逸防护（对齐 zhubao reference() 的 relative 检查）。
 */

const DATA_ROOT = resolve(process.cwd(), 'data')
const ARTIFACTS_ROOT = resolve(DATA_ROOT, 'artifacts')

export interface ModelArtifactPaths {
  glb: string
  preview: string
  script: string
}

/** 保存建模产物，返回相对 data/ 的路径（供 DesignTask.artifacts 落库）。 */
export async function saveModelArtifacts(
  taskId: string,
  files: { glb: Uint8Array; png: Uint8Array; script: string },
): Promise<ModelArtifactPaths> {
  const dir = resolve(ARTIFACTS_ROOT, taskId)
  await mkdir(dir, { recursive: true })
  await writeFile(resolve(dir, 'model.glb'), files.glb)
  await writeFile(resolve(dir, 'preview.png'), files.png)
  await writeFile(resolve(dir, 'script.sculta'), files.script, 'utf8')
  return {
    glb: `artifacts/${taskId}/model.glb`,
    preview: `artifacts/${taskId}/preview.png`,
    script: `artifacts/${taskId}/script.sculta`,
  }
}

/** 保存图片产物，返回相对 data/ 的路径。 */
export async function saveImageArtifact(taskId: string, bytes: Uint8Array, ext: string): Promise<string> {
  const dir = resolve(ARTIFACTS_ROOT, taskId)
  await mkdir(dir, { recursive: true })
  await writeFile(resolve(dir, `image${ext}`), bytes)
  return `artifacts/${taskId}/image${ext}`
}

/** 把相对路径解析为绝对路径；越出 data/artifacts 或格式不符一律拒绝。 */
export function resolveArtifactPath(relPath: string): string {
  if (typeof relPath !== 'string' || !relPath.startsWith('artifacts/')) {
    throw new Error('产物路径不合法')
  }
  const abs = resolve(DATA_ROOT, relPath)
  if (relative(ARTIFACTS_ROOT, abs).startsWith('..')) {
    throw new Error('产物路径不合法')
  }
  const ext = extname(abs).toLowerCase()
  if (!['.glb', '.png', '.jpg', '.jpeg', '.webp', '.sculta'].includes(ext)) {
    throw new Error('产物格式不支持')
  }
  return abs
}

export async function readArtifact(relPath: string): Promise<Buffer> {
  return readFile(resolveArtifactPath(relPath))
}

export const ARTIFACT_MIME: Record<string, string> = {
  '.glb': 'model/gltf-binary',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.sculta': 'text/plain; charset=utf-8',
}
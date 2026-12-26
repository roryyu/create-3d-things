import { loadSculta, type ScultaEngine, type ScultaObservation } from 'sculta-3d'

/**
 * sculta WASM 引擎封装（新建模主链路）。
 *
 * 受限解释器原则：大模型只产出声明式 Sculta-Pipe 脚本，由 sculta 引擎求值，
 * 服务端永不执行模型产出的通用代码。脚本规模先预检再求值，超限直接拒绝（不截断）。
 * eval 是同步调用，无法中途打断；防失控依赖脚本预检 + 引擎内部上限
 * （4096 语句 / 200k 面 / 512 阵列），实测常规脚本求值在毫秒级。
 */

/** 脚本长度上限（字符）。 */
export const MAX_SCRIPT_LENGTH = 8192
/** 脚本行数上限。 */
export const MAX_SCRIPT_LINES = 200
/** 预览渲染分辨率（四视角影棚 PNG）。 */
const PREVIEW_SIZE = 768

export class ScultaEvalError extends Error {
  constructor(message: string) {
    super(message.slice(0, 4000))
    this.name = 'ScultaEvalError'
  }
}

export interface ScultaPartStats {
  name: string
  watertight: boolean
  volume: number
  size: [number, number, number]
  components: number
}

export interface ScultaStats {
  parts: ScultaPartStats[]
  /** 场景包围盒尺寸（模型单位，脚本声明 units 后通常为 mm）。 */
  bboxSize: [number, number, number]
  totalVolume: number
  elapsedMs: number
}

export interface ScultaEvaluateResult {
  glb: Uint8Array
  png: Uint8Array
  stats: ScultaStats
  warnings: string[]
}

let enginePromise: Promise<ScultaEngine> | null = null

/** 引擎单例（WASM 实例化一次，会话按请求创建并及时 free）。 */
function getEngine(): Promise<ScultaEngine> {
  if (!enginePromise) {
    enginePromise = loadSculta().catch((err) => {
      enginePromise = null
      throw err
    })
  }
  return enginePromise
}

/**
 * 从模型回复中提取 Pipe 脚本：容忍 ```sculta / ```pipe / 裸代码块与前后缀文字。
 * 拒绝 load()（外部资产加载）——本服务不注入任何资产，建模必须自包含。
 */
export function extractScultaScript(rawText: string): string {
  let text = rawText.trim()
  const fence = text.match(/```(?:sculta|pipe)?\s*\n([\s\S]*?)\n?```/)
  if (fence) text = fence[1].trim()
  if (!text) throw new ScultaEvalError('模型未返回建模脚本')
  if (/\bload\s*\(/.test(text)) throw new ScultaEvalError('脚本包含 load() 外部资产加载，已被拒绝；建模必须自包含')
  return text
}

/** 脚本规模预检：超限直接拒绝，不截断。 */
export function precheckScript(script: string): void {
  if (script.length > MAX_SCRIPT_LENGTH) {
    throw new ScultaEvalError(`建模脚本超过 ${MAX_SCRIPT_LENGTH} 字符上限，请精简结构`)
  }
  if (script.split('\n').length > MAX_SCRIPT_LINES) {
    throw new ScultaEvalError(`建模脚本超过 ${MAX_SCRIPT_LINES} 行上限，请精简结构`)
  }
}

function collectStats(obs: ScultaObservation): ScultaStats {
  const parts: ScultaPartStats[] = []
  const min: [number, number, number] = [Infinity, Infinity, Infinity]
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity]
  let totalVolume = 0
  for (const [name, inv] of Object.entries(obs.parts)) {
    // `_` 前缀是临时辅助体，不进场景导出，也不进统计。
    if (name.startsWith('_')) continue
    parts.push({ name, watertight: inv.watertight, volume: inv.volume, size: inv.size, components: inv.components })
    totalVolume += inv.volume
    for (let i = 0; i < 3; i++) {
      min[i] = Math.min(min[i], inv.bbox_min[i])
      max[i] = Math.max(max[i], inv.bbox_max[i])
    }
  }
  const bboxSize: [number, number, number] = parts.length
    ? [max[0] - min[0], max[1] - min[1], max[2] - min[2]]
    : [0, 0, 0]
  return { parts, bboxSize, totalVolume, elapsedMs: obs.elapsed_ms }
}

/** strict 求值结果守卫：失败 / 近似布尔 / 无可见部件一律拒绝。导出供测试锁定策略。 */
export function assertCleanEval(obs: ScultaObservation): void {
  if (!obs.ok) {
    throw new ScultaEvalError(obs.text || '脚本求值失败')
  }
  if (obs.boolean_approximate) {
    throw new ScultaEvalError('布尔运算结果依赖工具位移（SCULTA_BOOLEAN_APPROXIMATE），strict 模式已拒绝；请让工具体与基体明确相交')
  }
  const visible = Object.keys(obs.parts).filter((name) => !name.startsWith('_'))
  if (!visible.length) throw new ScultaEvalError('脚本没有产出任何可见部件（命名实体）')
}

/** 求值脚本并产出 GLB + 四视角 PNG + 统计。失败抛 ScultaEvalError。 */
export async function evaluateScultaScript(script: string): Promise<ScultaEvaluateResult> {
  precheckScript(script)
  const engine = await getEngine()
  const session = engine.createSession()
  try {
    let obs: ScultaObservation
    try {
      obs = session.eval(script, { strict: true })
    } catch (err) {
      throw new ScultaEvalError(err instanceof Error ? err.message : String(err))
    }
    assertCleanEval(obs)
    const glb = session.exportSceneBytes('glb')
    const png = session.exportScenePngBytes(PREVIEW_SIZE, 'quad')
    return { glb, png, stats: collectStats(obs), warnings: obs.warnings }
  } finally {
    session.free()
  }
}

export const SCULTA_EXPORT_FORMATS = ['glb', 'stl', 'step', 'obj', '3mf', 'svg'] as const
export type ScultaExportFormat = typeof SCULTA_EXPORT_FORMATS[number]

/** 按需导出：从脚本即时求值（毫秒级），不预生成文件。 */
export async function exportScultaScript(script: string, format: ScultaExportFormat): Promise<Uint8Array> {
  precheckScript(script)
  const engine = await getEngine()
  const session = engine.createSession()
  try {
    let obs: ScultaObservation
    try {
      obs = session.eval(script, { strict: true })
    } catch (err) {
      throw new ScultaEvalError(err instanceof Error ? err.message : String(err))
    }
    assertCleanEval(obs)
    if (format === 'svg') return new TextEncoder().encode(session.exportSceneSvg())
    return session.exportSceneBytes(format)
  } finally {
    session.free()
  }
}
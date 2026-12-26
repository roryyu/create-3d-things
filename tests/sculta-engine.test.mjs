import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  evaluateScultaScript, extractScultaScript, precheckScript, exportScultaScript,
  assertCleanEval, ScultaEvalError, MAX_SCRIPT_LENGTH, MAX_SCRIPT_LINES, SCULTA_EXPORT_FORMATS,
} from '../server/utils/sculta/engine.ts'

// 已知水密脚本：40×20×6 板 + 中心 Ø8 贯穿孔
const PLATE = 'units("mm")\nplate = box(40, 20, 6) | cut(cyl(4, 20))'

test('已知脚本求值：水密、体积与包围盒正确，GLB/PNG 魔数有效', async () => {
  const { glb, png, stats } = await evaluateScultaScript(PLATE)
  // GLB 魔数 "glTF"
  assert.equal(Buffer.from(glb.subarray(0, 4)).toString('ascii'), 'glTF')
  // PNG 魔数
  assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10])
  assert.equal(stats.parts.length, 1)
  assert.equal(stats.parts[0].name, 'plate')
  assert.equal(stats.parts[0].watertight, true)
  // 40*20*6 - π*4²*6 ≈ 4498.4
  assert.ok(Math.abs(stats.totalVolume - (4800 - Math.PI * 16 * 6)) < 5)
  assert.deepEqual(stats.bboxSize.map((n) => Math.round(n)), [40, 20, 6])
})

test('strict 近似布尔视为失败（守卫策略锁定）', () => {
  const fakeObs = {
    ok: true, boolean_approximate: true, elapsed_ms: 1, diff: '', warnings: [], text: '',
    parts: { a: { watertight: true, volume: 1, size: [1, 1, 1], components: 1, bbox_min: [0, 0, 0], bbox_max: [1, 1, 1] } },
  }
  assert.throws(() => assertCleanEval(fakeObs), /SCULTA_BOOLEAN_APPROXIMATE/)
})

test('strict 求值失败与无可见部件一律拒绝', async () => {
  // assert 契约失败 → 引擎回滚 → ok=false
  await assert.rejects(
    () => evaluateScultaScript('units("mm")\na = box(10,10,10)\nassert size_x(a) == 999, "bad"'),
    ScultaEvalError,
  )
  // 只有 _ 前缀辅助体，没有可见部件
  await assert.rejects(() => evaluateScultaScript('_tmp = box(1,1,1)'), /可见部件/)
  // 语法错误
  await assert.rejects(() => evaluateScultaScript('a = box('), ScultaEvalError)
})

test('脚本规模预检：超长与超行拒绝，不截断', () => {
  assert.throws(() => precheckScript('x'.repeat(MAX_SCRIPT_LENGTH + 1)), /字符上限/)
  assert.throws(() => precheckScript('a\n'.repeat(MAX_SCRIPT_LINES + 1)), /行上限/)
  precheckScript(PLATE) // 正常脚本通过
})

test('脚本提取：剥围栏、拒绝 load() 与空输出', () => {
  assert.equal(extractScultaScript('```sculta\n' + PLATE + '\n```'), PLATE)
  assert.equal(extractScultaScript('前言\n```\n' + PLATE + '\n```\n后记'), PLATE)
  assert.equal(extractScultaScript(PLATE), PLATE)
  assert.throws(() => extractScultaScript('a = load("https://evil/x.glb")'), /load\(\)/)
  assert.throws(() => extractScultaScript('   '), /未返回/)
})

test('导出格式白名单字节有效（glb/stl/step/obj/3mf/svg）', async () => {
  assert.deepEqual([...SCULTA_EXPORT_FORMATS], ['glb', 'stl', 'step', 'obj', '3mf', 'svg'])
  for (const format of SCULTA_EXPORT_FORMATS) {
    const bytes = await exportScultaScript(PLATE, format)
    assert.ok(bytes.length > 0, `${format} 导出为空`)
    const head = Buffer.from(bytes.subarray(0, 16)).toString('ascii')
    if (format === 'glb') assert.equal(head.slice(0, 4), 'glTF')
    if (format === 'step') assert.ok(head.includes('ISO-10303-21'), 'STEP 缺少 ISO 头')
    if (format === '3mf') assert.equal(head.slice(0, 2), 'PK') // ZIP 容器
    if (format === 'obj') assert.ok(Buffer.from(bytes).toString('utf8').includes('\nv '), 'OBJ 缺少顶点')
    if (format === 'svg') assert.ok(Buffer.from(bytes).toString('utf8').includes('<svg'), 'SVG 缺少根元素')
    if (format === 'stl') {
      // 二进制 STL：80 字节头 + uint32 三角数，总长 = 84 + n*50
      const n = Buffer.from(bytes).readUInt32LE(80)
      assert.equal(bytes.length, 84 + n * 50)
    }
  }
})
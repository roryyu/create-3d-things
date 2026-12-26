import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  buildScultaSystemPrompt, buildScultaTextPrompt, buildScultaImagePrompt,
  buildAnalysisSystemPrompt, buildAnalysisPrompt, buildScultaCorrectionPrompt,
} from '../server/utils/sculta/prompts.ts'
import { evaluateScultaScript } from '../server/utils/sculta/engine.ts'

/**
 * 从系统提示词中提取 few-shot 示例脚本：示例以独立一行 units("mm") 开始，
 * 位于提示词末尾（domain 段是最后拼接的）。
 */
function extractFewShot(prompt) {
  const match = /^units\("mm"\)$/m.exec(prompt)
  assert.ok(match, '提示词中未找到 few-shot 示例脚本')
  return prompt.slice(match.index)
}

test('珠宝 few-shot（六爪圆钻戒指）真实求值通过且水密', async () => {
  const script = extractFewShot(buildScultaSystemPrompt('jewelry'))
  const { stats } = await evaluateScultaScript(script)
  const names = stats.parts.map((p) => p.name).sort()
  assert.deepEqual(names, ['band', 'gem', 'head'])
  for (const part of stats.parts) {
    assert.equal(part.watertight, true, `${part.name} 非水密`)
  }
  // 戒圈立起后整体高度应明显大于宽度（宝石在顶部）
  assert.ok(stats.bboxSize[2] > stats.bboxSize[0])
})

test('产品 few-shot（带孔法兰板）真实求值通过且尺寸契约成立', async () => {
  const script = extractFewShot(buildScultaSystemPrompt('product'))
  const { stats } = await evaluateScultaScript(script)
  assert.equal(stats.parts.length, 1)
  assert.equal(stats.parts[0].name, 'flange')
  assert.equal(stats.parts[0].watertight, true)
  assert.deepEqual(stats.bboxSize.map((n) => Math.round(n)), [80, 40, 8])
  // 中心孔 + 四角孔 → genus 5（脚本内 assert 已保证尺寸/落地）
  assert.ok(stats.totalVolume < 80 * 40 * 8)
})

test('系统提示词包含语言参考与输出契约关键约束', () => {
  for (const mode of ['jewelry', 'product']) {
    const prompt = buildScultaSystemPrompt(mode)
    assert.ok(prompt.includes('Sculta-Pipe'))
    assert.ok(prompt.includes('units("mm")'))
    assert.ok(prompt.includes('禁止 load()'))
    assert.ok(prompt.includes('assert connected(_check)'))
    assert.ok(prompt.includes('connected() does NOT accept a list literal'))
  }
  assert.ok(buildScultaSystemPrompt('jewelry').includes('珠宝配方'))
  assert.ok(buildScultaSystemPrompt('product').includes('工业产品配方'))
})

test('用户/图片/分析/修正提示词组装正确', () => {
  assert.ok(buildScultaTextPrompt('一枚戒指').includes('一枚戒指'))
  const imagePrompt = buildScultaImagePrompt('补充说明', { parts: [] })
  assert.ok(imagePrompt.includes('补充说明'))
  assert.ok(imagePrompt.includes('"parts"'))
  assert.ok(buildScultaImagePrompt('', null).includes('参考图'))
  assert.ok(buildAnalysisSystemPrompt().includes('keyDimsMm'))
  assert.ok(buildAnalysisPrompt('看图').includes('看图'))
  const correction = buildScultaCorrectionPrompt('x'.repeat(9000))
  assert.ok(correction.includes('完整修正后的 Sculta-Pipe 脚本'))
  // 错误文本裁剪到 5000 字符
  assert.ok(correction.length < 9000)
})
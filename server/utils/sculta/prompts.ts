/**
 * Sculta-Pipe 建模提示词（珠宝 / 工业产品双模式）。
 *
 * 语法事实源：下方 SPEC / SCENE / CURVES 常量逐字来自 `npx sculta-3d spec`
 * 与 `spec --topic scene|curves` 的实际输出（sculta-3d 0.5.1），不凭记忆写语法。
 * 珠宝领域知识（毫米尺寸表、材质色值、戒托连通规则）移植自 zhubao
 * server/cad/prompts.mjs，并翻译为 Pipe 表达；few-shot 戒指脚本已经真实
 * eval 验证（tests/sculta-prompts.test.mjs 锁定），修改脚本必须同步跑测试。
 */

const SPEC = `Sculta-Pipe (Z-up, watertight, default m; scalars persist; # comment, // floor-div):
name = expr | op (multi-line |; _tmp local; del("name"); def f(a=1)=expr; a if c else b; [e for i in range(n) if c], [e for i in xs], [e for (x,z) in pairs]; mesh lists union; [..]+[..]; add/cut/union([..]); len/sum; math +-*/ // % < <= > >= == != and or not sqrt sin cos tan asin acos atan atan2 abs pi; "+" joins str+num; last exports, pass --scene/scene=true for all).
Prims (at=(x,y,z)|[...], z0=Z, rot=(rx,ry,rz)):
box(sx,sy,sz) cyl(r,h,segs=32,axis=z) [6:k*60deg] cone(r0,r1,h,segs=32) sphere(r,segs=32,rings=) icosphere(r,subdiv=1) torus(R,r,segs=32,rings=) pipe(ro,ri,h)
revolve([(r,z),...],segs=32) extrude2d([(x,y),...],d0,d1,holes=,plane="xy"|"xz"|"yz") loft([(z,[(x,y),...]),...],t=0) sheet([[(x,y,z),...],...],t=0.02,closed=false) gear(z,m=,h=,bore=)
arc_tube(center=,rx=,rz=,start=-90,end=90,r=) tube([(x,y,z),...],r=) thread(r0,r1,pitch,turns) text3d("T",height=,depth=)
Ops (| or op(m,...); add/cut take at=):
add(b,at=) cut(b,at=) intersect(b) mirror(x|y|z) array(n,step) radial(n,r=,axis=z) shell(t,open_top=true) subsurf(levels=1,crease=false)
bevel(edges,w,segs=1) [vertical|top_rim|bottom_rim|outer_rim|sharp|seam|between(a,b)|all] extrude(faces,d) inset(faces,amt,depth=0) [top|bottom|sides|all]
move(x,y,z) rot(rx,ry,rz) scale(sx,sy,sz) align(x|y|z,min|center|max,val) on(base) align_z0(z)
mat(name,color=(r,g,b[,a]),metallic=0,roughness=0.5,alpha=1,emissive=(r,g,b),transmission=0,double_sided=false) color(r,g,b[,a]) smooth(angle=35) flat() group(path) inst(p,at=,rot=,group=) units("mm") [m|cm|mm|um|in|ft] clearance(a,b) section(part,z) features(part)
Limits: 4096 stmts, 200k faces/part, 512 range/at/batch, 8192 comp, 16/2048 macro, 256 array (64 overlap); inst() for copies.`

const SCENE = `Scene & contracts (excerpt):
- assert <expr> [, "msg"] — declarative contract, fails with rollback. Queries: grounded(part, z=0, tol=1e-4), connected(part, tol=1e-4) (part must be ONE named union mesh), clearance(a, b), volume(part), size_x/y/z(part), section_area(part, z).
- connected() does NOT accept a list literal: first merge, e.g. _check = union([a, b, c]) then assert connected(_check).
- Prefix temporary/helper meshes with _ (e.g. _seat = ...) so they stay local and do not appear in scene exports. All non-underscore named parts are exported together.
- inst(proto, at=[(x,y,z),...], rot=[(rx,ry,rz),...], group="path") for lightweight copies.`

const CURVES = `2D sketch & curves (excerpt):
- 2D primitives (CCW loop): rect2d(w, h, at=(0,0), r=0, segs=8), circle2d(r, at=(0,0), segs=32), ellipse2d(rx, ry, at=(0,0), segs=32), slot2d(length, width, at=(0,0), segs=16), regpoly2d(n, r, at=(0,0), rot=0)
- 2D ops: fillet2d(r, segs=6), chamfer2d(d), offset2d(d, join="miter"|"round"), union2d(b), cut2d(b), intersect2d(b) — e.g. rect2d(60, 40) | fillet2d(6) | cut2d(slot2d(20, 8)) | extrude2d(0, 5)
- bezier([(x,y,z),...], segs=24) / nurbs(...) -> 3D path for tube()/sweep()
- extrude2d(profile, d0, d1, holes=[[(x,y),...],...], plane="xy"|"xz"|"yz") — watertight, automatic hole nesting
- sweep(profile2d, path3d, scale_end=1.0, cap="flat"|"round"|"round_tip", twist=0.0, closed=false)`

const COMMON_RULES = `## 输出契约
只输出一段 Sculta-Pipe 脚本，不要解释、不要 markdown 代码块标记。脚本必须自包含：
- 第一行 units("mm")；坐标系 Z 轴向上，尺寸用真实毫米。
- 禁止 load()、外部资产、URL、贴图；禁止输出脚本以外的任何文字。
- 每个最终可见部件用具名赋值（如 band = ...），中间辅助体一律加 _ 前缀（如 _seat）。
- 每个可见部件用 mat(...) 赋物理材质；不同材质必须拆成不同具名部件，不要 union 混合材质。
- 装配体必须连通：_check = union([部件...]) 后 assert connected(_check), "..."。
- 关键假设尺寸写成 # 注释。语句数建议 ≤ 60；segs ≤ 128；array/radial 数量 ≤ 64。
- cut 的工具体必须与基体明确相交（贯穿或明确嵌入），否则 strict 求值会回滚。
- 复杂有机曲面只能近似，用注释说明近似，不声称精确重建。`

const JEWELRY_RULES = `## 珠宝配方（优先使用，不要用球/圆锥堆砌近似曲线）
- 戒圈：revolve 闭合截面（内弧中间点内收做舒适内弧）绕 Z 轴车削后 | rot(90,0,0) 立起（指孔沿 Y 轴）；或 torus(R, r) | rot(90,0,0)。戒圈必须是中空环，不能用实心体。
- 明亮式切割宝石：revolve([[0,-亭深],[腰半径,0],[腰半径,腰厚],[台面半径,冠高],[0,冠高]], segs=16) | flat()，低 segs + flat 出刻面感。
- 镶爪：cyl(爪半径, 爪长, at=(分布半径,0,爪中心z), rot=(0,-倾角,0)) 先摆好一份，再 | radial(爪数, axis=z)。
- 戒托（镶座+爪）必须坐在戒圈外缘顶部并与之相交：戒圈立起后顶部 z ≈ 外半径，镶座用 z0= 落到该高度附近，宝石亭尖嵌入镶座。头部不能放在原点（指孔中心）正上方悬空。
- 吊坠：2D 轮廓（circle2d/rect2d/regpoly2d + fillet2d/offset2d/cut2d）| extrude2d(0, 厚) + bevel；挂环用 torus 小环，与主体相交。
- 链条/手镯弯管：tube(bezier([...]), r=) 或 torus 链节相邻旋转 90° 交错（inst/array）。
- 珠串：sphere | array(n, step) 或 radial。

## 珠宝典型毫米尺寸（假设值，写入注释）
- 戒圈：内径 16～18（内半径 8～9），圈宽 2～4，壁厚 1.2～1.8。
- 圆形明亮式主石：直径 4～8；亭深 ≈ 直径×0.43，冠高 ≈ 直径×0.16，台面 ≈ 直径×0.55，腰厚 0.2～0.4。
- 镶爪：直径 0.8～1.2，高出腰围 0.5～1，向石心倾斜 8～15°；4 爪或 6 爪。
- 吊坠：主体 15～30，厚 1.5～3；挂环内径 3～5。耳环/手链珠：珠径 4～10。

## 材质色值（mat 的 color 用 0～1 浮点三元组）
- 黄金 (0.83,0.69,0.22)、白金/铂 (0.91,0.91,0.93)、玫瑰金 (0.88,0.66,0.60)、银 (0.77,0.79,0.82)：metallic=1, roughness=0.1～0.3。
- 宝石：metallic=0, roughness=0.02, transmission=0.9～0.96；钻石 (0.96,0.97,1.0)、祖母绿 (0.12,0.54,0.35)、蓝宝石 (0.14,0.34,0.78)、红宝石 (0.75,0.12,0.24)。

## 建模示例（六爪圆钻戒指，已验证可求值；戒圈内径17.4/主石直径6.5，尺寸均为假设值）
units("mm")
band = revolve([[8.9,-1.4],[8.7,0],[8.9,1.4],[10.1,1.4],[10.1,-1.4],[8.9,-1.4]], segs=96) | rot(90,0,0) | mat("gold", color=(0.83,0.69,0.22), metallic=1, roughness=0.15)
_seat = cone(1.2, 2.6, 2.2, segs=32, z0=9.9) | mat("gold", color=(0.83,0.69,0.22), metallic=1, roughness=0.15)
_prong = cyl(0.55, 3.4, segs=12, at=(3.05,0,13.4), rot=(0,-12,0)) | mat("gold", color=(0.83,0.69,0.22), metallic=1, roughness=0.15)
_prongs = _prong | radial(6, axis=z)
head = _seat | add(_prongs)
gem = revolve([[0,-2.8],[3.25,0],[3.25,0.3],[1.8,1.6],[0,1.6]], segs=16, at=(0,0,14.8)) | flat() | mat("diamond", color=(0.96,0.97,1.0), metallic=0, roughness=0.02, transmission=0.95)
_check = union([band, head, gem])
assert connected(_check), "ring must be one connected assembly"`

const PRODUCT_RULES = `## 工业产品配方
- 板/壳/ enclosure：box + bevel(vertical, w) 倒角；空心壳体用 shell(t, open_top=true)。
- 孔系：cut(cyl(r, h)) 中心孔；多孔用 cut(cyl(r, h), at=[(x,y,z), ...]) 批量（工具贯穿基体）。
- 2D 轮廓件：rect2d/circle2d/slot2d/regpoly2d + fillet2d/chamfer2d/offset2d/cut2d | extrude2d(d0, d1)，自动孔洞嵌套。
- 回转体：revolve 闭合截面；管：pipe(ro, ri, h)；螺纹：thread(r0, r1, pitch, turns)。
- 曲线扫掠：sweep(profile2d, bezier([...]))；文字浮雕：text3d。
- 阵列结构：array(n, step=(dx,dy,dz)) / radial(n, axis=z)；镜像对称：mirror(x|y|z)。
- 尺寸契约：用 assert 锁定关键尺寸与装配，如 assert size_x(part) == 80, "plate width"；assert grounded(part)；装配连通 assert connected(_check)。
- 配合面留 clearance(a, b) ≥ 0 检查；不确定公差时注释说明假设。

## 建模示例（带孔法兰板，已验证可求值；80×40×8 板，中心孔 Ø20，四角 Ø10 螺栓孔）
units("mm")
flange = box(80, 40, 8) | bevel(vertical, 1.5) | cut(cyl(10, 20)) | cut(cyl(5, 20), at=[(-28,-12,0), (-28,12,0), (28,-12,0), (28,12,0)]) | mat("steel", color=(0.55,0.68,0.85), metallic=0.9, roughness=0.25)
assert size_x(flange) == 80, "plate width 80mm"
assert size_y(flange) == 40, "plate depth 40mm"
assert grounded(flange, z=-4), "plate centered on z=0"`

export type ScultaMode = 'jewelry' | 'product'

export function buildScultaSystemPrompt(mode: ScultaMode): string {
  const role = mode === 'jewelry'
    ? '你是一名资深珠宝 CAD 建模师，擅长把自然语言或图片需求转化为 Sculta-Pipe 建模脚本（构造实体几何）。'
    : '你是一名资深机械产品建模师，擅长把自然语言或图片需求转化为 Sculta-Pipe 建模脚本（构造实体几何）。'
  const domain = mode === 'jewelry' ? JEWELRY_RULES : PRODUCT_RULES
  return `${role}
你必须且只能输出一段 Sculta-Pipe 脚本，不要输出任何解释、前后缀或 markdown 代码块标记。

## 语言参考（事实源，严格遵循）
${SPEC}

${SCENE}

${CURVES}

${COMMON_RULES}

${domain}`
}

export function buildScultaTextPrompt(userText: string): string {
  return `请根据以下需求生成 Sculta-Pipe 建模脚本。曲线造型优先 revolve/extrude2d/tube/sweep，对称结构优先 mirror/radial/array。只输出脚本。

用户需求：${userText}`
}

export function buildScultaImagePrompt(userText: string, plan: unknown): string {
  const extra = userText?.trim() ? `\n\n用户的补充说明：${userText}` : ''
  const planText = plan ? `\n\n已完成的结构分析（据此建模，可修正明显错误）：\n${JSON.stringify(plan)}` : ''
  return `请观察参考图，提取物体的形状、相对位置、材质与可推断的尺寸，生成对应的 Sculta-Pipe 建模脚本。对无法确定的尺寸或材质做合理假设并写成 # 注释。只输出脚本。${planText}${extra}`
}

export function buildAnalysisSystemPrompt(): string {
  return `你是物体结构分析师。观察参考图（可能多张视角），把目标物体分解为可用 Sculta-Pipe 原语参数化建模的部件。
只输出一个 JSON 对象，不要解释或 markdown。结构：
{
  "object": "物体名称与整体风格",
  "symmetry": "对称性描述（如：绕Z轴6重旋转对称 / 左右镜像 / 无对称）",
  "parts": [ { "name": "部件名", "shape": "几何描述", "primitive": "建议原语 revolve/extrude2d/tube/sweep/torus/cyl/box/sphere/cone/pipe/thread",
               "relativeSize": "相对比例（以最大部件为1）", "position": "相对位置（Z-up）", "material": "金属/宝石/塑料/..." } ],
  "keyDimsMm": { "部件名": "估计毫米尺寸（假设值）" },
  "notes": "遮挡/背面结构的推断与近似说明"
}
部件不超过 12 个，抓主结构，忽略微小纹理。尺寸是估计值，不是测量。`
}

export function buildAnalysisPrompt(userText: string): string {
  return `请分析参考图中的物体结构，输出结构分析 JSON。${userText?.trim() ? `\n用户补充说明：${userText}` : ''}`
}

/** eval 失败后回喂同一对话的修正指令（错误文本已由引擎层裁剪）。 */
export function buildScultaCorrectionPrompt(errorText: string): string {
  return `建模脚本求值失败，请保持设计意图并修正以下问题，只输出完整修正后的 Sculta-Pipe 脚本，不得省略结构、不得输出解释。
注意：connected() 只接受单个具名 union 实体；cut 工具必须与基体明确相交；中间辅助体加 _ 前缀。

引擎错误：
${errorText.slice(0, 5000)}`
}
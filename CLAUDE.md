# CLAUDE.md · Create 3D Things

给在本仓库工作的 Agent 的速查说明。人类文档见 `README.md`。

## 范围

两条建模链路 + 一条图片链路：

- **/studio（主链路）**：文字/图片 → Sculta-Pipe 脚本 → sculta-3d WASM 求值 → GLB/四视角 PNG/统计，
  珠宝与产品双模式；脚本可编辑重求值，按需导出 GLB/STL/STEP/OBJ/3MF/SVG。
- **/image**：珠宝图片设计（DashScope 千问图片原生协议，文生图 / ≤4 张参考图编辑），
  结果可一键送 /studio 作建模参考图。
- **/cad（旧链路，仅兼容）**：JSON DSL + three-bvh-csg 浏览器求值。`shared/types/cad.ts`、
  `server/utils/cad/*`、`app/utils/cad-renderer.ts` 与相关测试**不动**。

没有任务队列、对象存储、管理后台。引入新能力前先确认它属于哪条链路。

## 路由与鉴权

- 文件式路由，`app/pages/` 下：`index.vue`（重定向 `/studio`）、`studio.vue`、`image.vue`、
  `cad.vue`、`login/register/forgot-password/reset-password.vue`。
- `app/middleware/auth.ts`：`useAuth().status !== 'authenticated'` 时跳 `/login`。
  `studio/image/cad.vue` 声明 `middleware: 'auth'`；`forgot-password` / `reset-password` 用 nuxt-auth
  内置的 `auth: { unauthenticatedOnly: true }`；`login` / `register` 都不声明，靠页面内的
  `watch(status)` 或 `signIn/signUp` 的回调跳转。
- `studio/image/cad.vue` 用 `layout: false` 自绘头部；四个账号页用 `layout: 'default'`。
- 产物文件走 `server/api/files/[...path].get.ts`：鉴权 + 任务归属校验 + 路径逃逸防护；
  同源请求自动带 nuxt-auth cookie，`<img>` / GLTFLoader 可直接加载。

## 数据流

```
studio.vue ─$fetch POST /api/studio/generate─▶ server/api/studio/generate.post.ts
      │ getUserFromToken → 401；zod → 400；同用户串行闸 → 409
      │ 图片先 Qwen-VL 结构分析（失败不阻断）
      │ sculta/prompts.ts 组提示词 → qwen.ts 生成 Pipe 脚本
      │ sculta/engine.ts：extract → precheck → evalPipe(strict)
      │ 失败回喂修正 ≤2 次；仍失败 → 422（落 failed 记录）
      ▼
  data/artifacts/<taskId>/（glb/png/script）+ Prisma DesignTask
      │ 返回 { task: decorateTask, warnings }（artifacts 转 /api/files/ URL）
      ▼
  StudioGlbViewer.client.vue（GLTFLoader）；脚本编辑 → POST /api/studio/evaluate
  导出 → GET /api/studio/export/:id/:format（从存储脚本即时求值）

image.vue ─POST /api/image/generate─▶ image/dashscope.ts（原生协议）
      → 魔数校验 → data/artifacts/<taskId>/image.* + DesignTask(kind='image')
      → 「送入 3D 建模」携 /api/files URL 跳 /studio?ref=...

cad.vue ─POST /api/cad/generate─▶（旧链路不动）JSON DSL → Viewer3D.client.vue
      → three-bvh-csg 浏览器求值 + DXF 导出
```

## 不可破坏的约定

### sculta 主链路

1. **spec 是语法事实源**：`sculta/prompts.ts` 的 SPEC/SCENE/CURVES 常量逐字来自
   `npx sculta-3d spec`（及 `--topic scene|curves`）实际输出，不凭记忆写语法。
   升级 sculta-3d 后必须重新比对 spec 并跑测试。
2. **few-shot 须测试锁定**：提示词里的示例脚本必须真实 eval 通过
   （`tests/sculta-prompts.test.mjs` 从提示词提取脚本求值），改示例必须同步跑测试。
   已知坑：`connected()` 不接受列表字面量，先 `_check = union([...])` 再断言；
   中间辅助体加 `_` 前缀避免重复进场景导出。
3. **受限解释器**：LLM 只产出声明式 Pipe 脚本，由 sculta 引擎求值，服务端永不执行
   模型产出的通用代码；`extractScultaScript` 拒绝 `load()` 外部资产。
4. **规模预检**：脚本 ≤8192 字符 / ≤200 行，超限直接拒绝（不截断）；
   strict 求值，`boolean_approximate` 视为失败（`assertCleanEval` 有测试锁定）。
5. **导出白名单**：JS API 只有 glb/stl/step/obj/3mf/svg（**无 usdz**，CLI 专属）；
   导出从存储脚本即时求值，不预生成文件。
6. **GPL-3.0-or-later**：sculta-3d 仅作为 npm 依赖服务端使用；对外分发需评估 GPL 义务。
7. **同用户串行**：`task-busy.ts` 进程内闸，生成中重复提交 409。

### 旧 /cad 链路（仅兼容，不动）

1. **DSL 单一事实源**：`shared/types/cad.ts` 是类型契约，`server/utils/cad/schema.ts`
   是运行时校验，`app/utils/cad-renderer.ts` 是求值实现。三处必须同步修改，
   提示词（`server/utils/cad/prompts.ts`）也必须与它们一致。
2. **受限解释器**：大模型只输出 JSON，永远不在服务端执行模型产出的代码。
3. **规模预检**：`cadModelSchema` 先迭代节点/深度上限再递归解析；材质编辑的
   `currentModel` 在校验前先按 JSON 长度判断，超限直接 400 拒绝（不截断）。
4. **材质编辑不碰几何**：`cadMaterialEditSchema` 是 `.strict()`，且
   `applyCadMaterialEdit` 会拒绝给 `subtract`/`intersect` 的工具体赋材质。
5. **CSG 材质分组**：renderer 必须保留 `evaluator.useGroups`，切面沿用第一实体材质；
   更换材质后几何不能变（有测试锁定）。

### 通用

- **不要记录内容**：所有 generate 路由的日志只允许阶段名与长度等元数据，
  禁止输出提示词、脚本正文、模型原文、图片或凭证。
- **产物归属**：`getOwnedTask` 非本人一律 404；`resolveArtifactPath` 防路径逃逸。

## 资源释放

旧链路：`buildCadMesh` 用 try/finally 释放所有中间 Brush 与未使用材质；
`disposeCadMesh` 用于最终网格（`cad-materials.test.mjs` 里有释放计数断言）。
新链路：`GlbViewer.client.vue` 卸载/换模型时 dispose 几何/材质/纹理；
sculta 会话按请求创建并 try/finally `session.free()`，WASM 引擎单例只实例化一次。

## 测试

```bash
npm test        # node:test，无框架依赖，直接导入 .ts
```

- `tests/sculta-engine.test.mjs` — 求值水密性、GLB/PNG 魔数、strict 拒绝策略、规模预检、导出字节
- `tests/sculta-prompts.test.mjs` — few-shot 真实求值锁定（提示词与引擎语法一致）
- `tests/image-service.test.mjs` — mock fetch 验证 DashScope 请求体/错误映射/魔数/预设
- `tests/cad-*.test.mjs` — 旧 DSL 链路（不动）

新增几何/材质能力时，先在 `tests/` 里写断言，再改实现。需要肉眼回归旧建模页时用
`npm run preview:cad`（需先 `npm i -D vite @vitejs/plugin-vue`）。

## 环境变量

`DATABASE_URL`、`AUTH_SECRET`（缺失直接抛错）、`DASHSCOPE_API_KEY`、
可选 `AUTH_ORIGIN` / `DASHSCOPE_BASE_URL` / `QWEN_MODEL` / `QWEN_DOC_MODEL` /
`QWEN_FLASH_MODEL`；图片链路可选 `IMAGE_MODEL`（默认 qwen-image-3.0-pro）/
`IMAGE_API_KEY` / `IMAGE_BASE_URL` / `IMAGE_TIMEOUT_MS`（缺省复用 DASHSCOPE 配置，
端点推导为同域 DashScope 原生路径）。完整说明见 `.env.example` 与 `README.md`。

## Prisma

- generator 输出到 `app/generated/prisma`，`server/utils/prisma.ts` 用 `@/generated/prisma` 导入；
  该目录已 gitignore，改完 schema 要跑 `npx prisma migrate dev`。
- `DATABASE_URL` 上的 `?schema=` 会透传给 `PrismaPg`，支持非 public schema。
- `DesignTask`：新链路任务落库（kind='model'|'image'，mode/preset/script/stats/artifacts）；
  产物文件本体在 `data/artifacts/<taskId>/`（gitignore），库存相对路径。
  旧 /cad 链路仍不落库。
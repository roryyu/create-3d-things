# Create 3D Things · AI 3D 设计工作室

用自然语言（或一张参考图）生成可交互预览、可导出多种格式的 3D 模型，
另带珠宝图片设计（文生图 / 参考图编辑）。

主链路（/studio）：大模型只输出一段**声明式 Sculta-Pipe 脚本**，服务端用
[sculta-3d](https://github.com/wrong-nebula/sculta)（Rust → WASM）strict 求值，
产出 GLB + 四视角渲染 + 水密性/体积/尺寸统计；求值失败自动回喂修正（≤2 次）。
把「让模型执行任意代码」降级为「受限解释器」，既安全又便于把校验错误回灌重试。

> 许可提示：sculta-3d 为 **GPL-3.0-or-later**。本地/内部使用无碍；若对外分发
> 本应用（含服务端部署给第三方使用），需评估 GPL 义务。

---

## 功能

| 能力 | 说明 |
| --- | --- |
| 珠宝建模（/studio） | 毫米级珠宝配方：戒圈/宝石切割/镶爪/吊坠/链条，贵金属与宝石材质 |
| 产品建模（/studio） | 工程配方：倒角/抽壳/螺纹/草图拉伸，自带尺寸断言 |
| 图片建模 | 上传参考图（jpeg/png/webp ≤15MB），先结构分析再建模 |
| 交互预览 | GLB 轨道旋转/缩放，四视角影棚渲染，水密/体积/包围盒统计 |
| 脚本编辑 | Sculta-Pipe 脚本可编辑后重新求值（不调 AI，毫秒级） |
| 多格式导出 | GLB / STL / STEP / OBJ / 3MF / SVG（从存储脚本即时求值） |
| 珠宝图片设计（/image） | 8 个预设，文生图 / ≤4 张参考图编辑，1K/2K，结果可送入 3D 建模 |
| 任务历史 | 建模/图片任务落库（Prisma DesignTask），本人历史可回看 |
| 旧版 CAD（/cad） | 保留原 JSON DSL + three-bvh-csg 链路，仅兼容旧模型，DXF 导出 |
| 账号体系 | 邮箱密码注册登录、JWT 会话、密码找回 |

旧 /cad 链路支持的图元：`box` / `cylinder` / `sphere` / `cone` / `torus`；
布尔运算：`union` / `subtract` / `intersect`；
材质类型：`default` / `wood` / `metal` / `glass` / `plastic` / `ceramic` / `stone` / `rubber`。

---

## 技术栈

- **框架**：Nuxt 4（`app/` 为 srcDir）+ Vue 3 + Element Plus
- **3D 引擎**：sculta-3d（Rust → WASM，服务端求值，主链路）；Three.js + three-bvh-csg（旧 /cad 链路 + GLB 预览）
- **模型服务**：阿里云百炼 DashScope（文字/视觉走 OpenAI 兼容模式，图片走原生出图协议）
- **数据库**：PostgreSQL + Prisma 7（driver adapter）
- **鉴权**：`@sidebase/nuxt-auth`（local provider，JWT Cookie）+ bcryptjs
- **校验**：zod

---

## 目录结构

```
.
├── app/                          # 前端（Nuxt srcDir）
│   ├── assets/css/main.css       # 设计令牌 + Element Plus 暗色覆盖
│   ├── components/
│   │   ├── studio/GlbViewer.client.vue  # GLB 预览（客户端 only）
│   │   └── cad/Viewer3D.client.vue      # 旧链路 3D 预览 + DXF 导出
│   ├── layouts/default.vue       # 登录/注册等页面使用的通用布局
│   ├── middleware/auth.ts        # 未登录跳 /login
│   ├── pages/
│   │   ├── index.vue             # / 重定向到 /studio
│   │   ├── studio.vue            # 3D 设计工作室（珠宝/产品双模式）
│   │   ├── image.vue             # 珠宝图片设计
│   │   ├── cad.vue               # 旧版文字建模（仅兼容）
│   │   └── login.vue  register.vue  forgot-password.vue  reset-password.vue
│   ├── plugins/theme.client.ts   # Element Plus 霓虹青主题覆盖
│   ├── utils/cad-renderer.ts     # 旧链路 CSG 求值 + 程序化材质
│   └── app.vue
├── server/
│   ├── api/
│   │   ├── studio/               # generate / evaluate / tasks / export
│   │   ├── image/                # generate / tasks
│   │   ├── files/[...path].get.ts # 产物文件（鉴权+归属+防逃逸）
│   │   ├── cad/generate.post.ts  # 旧链路入口（不动）
│   │   └── auth/*.ts             # login / logout / register / me / forgot / reset
│   └── utils/
│       ├── sculta/               # engine.ts（WASM 封装）prompts.ts（双模式提示词）
│       ├── image/dashscope.ts    # 千问图片原生协议
│       ├── artifacts.ts          # 产物存储 + 路径防护
│       ├── design-tasks.ts       # 任务归属/装饰/分页
│       ├── task-busy.ts          # 同用户串行闸
│       ├── auth.ts  prisma.ts  qwen.ts
│       └── cad/                  # 旧链路 schema / prompts（不动）
├── shared/
│   ├── types/cad.ts              # 旧 DSL 类型契约
│   └── utils/                    # cad-export.ts（DXF）image-presets.ts（图片预设）
├── data/artifacts/               # 任务产物文件（gitignore）
├── prisma/                       # schema / migrations / seed（含 DesignTask）
└── tests/                        # node:test 单元测试 + 隔离预览 harness
```

`shared/` 放前后端共用的类型与纯函数：类型与客户端组件用相对路径导入；
页面/Nitro 服务端的运行时导入用 Nuxt 4 的 `#shared` 别名（相对路径在 SSR 打包时会被重写失效）。

---

## 快速开始

要求：Node.js ≥ 24（测试使用 Node 内置 TS 类型剥离）、PostgreSQL。

```bash
# 1. 安装依赖（同时执行 nuxt prepare）
npm install

# 2. 配置环境变量
cp .env.example .env
# 编辑 .env：DASHSCOPE_API_KEY、AUTH_SECRET、DATABASE_URL 必填

# 3. 初始化数据库
npx prisma migrate dev

# 4. 可选：创建初始管理员账号 admin@admin.com / admin123
npx prisma db seed   # 首次执行会经 npx 拉取 tsx

# 5. 启动开发服务器（默认 http://localhost:3000）
npm run dev
```

访问 `/` 会自动跳转到 `/studio`（需先登录）；旧版建模在 `/cad`。

### 环境变量

| 变量 | 必填 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `DATABASE_URL` | 是 | — | PostgreSQL 连接串，可用 `?schema=xxx` 指定非 public schema |
| `AUTH_SECRET` | 是 | — | JWT 签名密钥，缺失时服务启动即报错 |
| `AUTH_ORIGIN` | 否 | — | `@sidebase/nuxt-auth` 的 baseURL |
| `DASHSCOPE_API_KEY` | 是 | — | 阿里云百炼 API Key |
| `DASHSCOPE_BASE_URL` | 否 | `https://dashscope.aliyuncs.com/compatible-mode/v1` | OpenAI 兼容端点 |
| `QWEN_MODEL` | 否 | `qwen-vl-max` | 图片输入使用的视觉模型 |
| `QWEN_DOC_MODEL` | 否 | `qwen3-max` | 长文字描述使用的文档模型 |
| `QWEN_FLASH_MODEL` | 否 | `qwen-flash` | 短提示词（< 200 字符）自动使用 |
| `IMAGE_MODEL` | 否 | `qwen-image-3.0-pro` | 珠宝图片设计的出图模型 |
| `IMAGE_API_KEY` | 否 | 复用 `DASHSCOPE_API_KEY` | 图片服务单独 Key |
| `IMAGE_BASE_URL` | 否 | 复用 `DASHSCOPE_BASE_URL` | 图片服务端点（取 host 推导原生路径） |
| `IMAGE_TIMEOUT_MS` | 否 | `240000` | 出图超时（毫秒） |

---

## API

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `POST` | `/api/auth/login` | 邮箱密码登录，返回 `{ token, user }` |
| `POST` | `/api/auth/register` | 注册并直接登录 |
| `POST` | `/api/auth/logout` | 退出登录 |
| `GET` | `/api/auth/me` | 当前会话用户 |
| `POST` | `/api/auth/forgot-password` | 生成密码重置令牌（有效期 1 小时） |
| `POST` | `/api/auth/reset-password` | 用令牌重置密码 |
| `POST` | `/api/studio/generate` | 文字/图片 → Sculta-Pipe → GLB（需登录） |
| `POST` | `/api/studio/evaluate` | 手动编辑脚本重新求值（不调 AI） |
| `GET` | `/api/studio/tasks` | 本人建模任务分页列表 |
| `GET` | `/api/studio/tasks/:id` | 任务详情 |
| `GET` | `/api/studio/export/:id/:format` | 导出 glb/stl/step/obj/3mf/svg |
| `POST` | `/api/image/generate` | 珠宝图片文生图/参考图编辑 |
| `GET` | `/api/image/tasks` | 本人图片任务分页列表 |
| `GET` | `/api/files/artifacts/:taskId/:file` | 产物文件（鉴权+归属校验） |
| `POST` | `/api/cad/generate` | 旧链路：文字/图片 → CadModel（不动） |

### `POST /api/studio/generate`

```jsonc
{
  "text": "一枚 18K 黄金六爪镶嵌戒指…", // ≤ 2000 字，与图片至少填一项
  "mode": "jewelry",         // jewelry | product
  "imageBase64": "...",      // 可选，不含 data: 前缀的纯 base64
  "mediaType": "image/jpeg"  // jpeg | png | webp
}
```

返回 `{ success, task, warnings }`；task 含 `script/stats/artifacts`（artifacts 为
`/api/files/...` URL）。图片输入先经视觉模型结构分析；求值失败自动回喂修正 ≤2 次。
错误码：`400` 参数非法、`401` 未登录、`409` 同用户已有任务生成中、
`422` 建模失败、`500` 服务异常。

### `POST /api/image/generate`

```jsonc
{
  "prompt": "玫瑰金莫桑石戒指…",   // ≤ 12000 字
  "preset": "design",            // 8 个预设，见 shared/utils/image-presets.ts
  "refs": [{ "base64": "...", "mediaType": "image/png" }], // ≤4 张
  "aspectRatio": "3:4",          // 可选，W:H
  "imageSize": "2k"              // 1k | 2k（4K 拒绝）
}
```

返回 `{ success, task }`。错误码：`400`/`401`/`409` 同上，`502` 出图失败
（429/401 等服务商错误已映射为友好文案并脱敏）。

### `POST /api/cad/generate`（旧链路）

```jsonc
{
  "text": "一块 60×40×8 的拉丝铝板，四角各钻一个 φ6 通孔", // ≤ 500 字
  "mode": "generate",        // generate | material
  "imageBase64": "...",      // 可选，不含 data: 前缀的纯 base64
  "mediaType": "image/jpeg", // 可选
  "currentModel": { ... }    // mode=material 时必填
}
```

返回 `{ success: true, model, title, summary }`。

- 文字输入走文档模型（短提示词自动切轻量模型），图片输入走视觉模型。
- `mode: 'material'` 只允许修改材质，服务端拒绝任何几何字段变更。
- 错误码：`400` 参数非法、`401` 未登录、`422` 建模结构校验失败、`502` 模型返回无法解析。

---

## 数据模型

`prisma/schema.prisma`：

- **User** — 邮箱/手机号唯一、bcrypt 密码、`role` 字段保留
- **PasswordReset** — 重置令牌、过期时间、是否已使用
- **DesignTask** — 新链路任务：`kind`（model/image）、`mode`（jewelry/product/general）、
  `preset`、`prompt`、`script`、`status`、`stats`、`artifacts`（相对 data/ 路径）

产物文件本体在 `data/artifacts/<taskId>/`（gitignore），数据库只存相对路径。
旧 /cad 链路的 `CadModel` 仍不落库，仅存在于前端会话内存中。

---

## 测试

```bash
npm test
```

- `tests/sculta-engine.test.mjs` — sculta 求值水密性、GLB/PNG 魔数、strict 拒绝策略、规模预检、导出字节
- `tests/sculta-prompts.test.mjs` — 珠宝/产品 few-shot 真实求值锁定（提示词与引擎语法一致）
- `tests/image-service.test.mjs` — mock fetch 验证 DashScope 请求体、比例换算、错误映射与脱敏、预设
- `tests/cad-export.test.mjs` — 旧链路三角网格提取与 DXF 生成
- `tests/cad-materials.test.mjs` — 旧链路 zod 契约、CSG 求值、材质分组、资源释放

所有文件都直接导入 `.ts` 源文件，依赖 Node 内置类型剥离，无需测试框架，不调付费模型。

### 材质回归预览（可选）

想不连数据库、不调用模型服务就肉眼回归建模页时使用，需要额外安装 `vite` 与
`@vitejs/plugin-vue`：

```bash
npm i -D vite @vitejs/plugin-vue
npm run preview:cad     # 打开 http://127.0.0.1:4178
```

harness 只 mock Nuxt 会话与 `$fetch`，页面里除 `/api/cad/generate` 以外的任何请求都会抛错。

---

## 已知限制

- sculta-3d 的 JS API 不支持 USDZ 导出（CLI 专属），导出白名单为 glb/stl/step/obj/3mf/svg。
- 建模脚本上限 8192 字符 / 200 行；复杂有机曲面只能近似，不声称精确重建。
- 图片出图最高约 2K 等效像素（4K 拒绝）；同一用户同时只允许一个生成任务。
- 旧 /cad 链路：DXF 导出是三角网格（上限 10 万面），文字描述上限 500 字。
- `forgot-password` 尚未接入邮件服务：开发环境把重置链接打印在服务端日志里，
  **生产环境不打印令牌，必须先补齐发信，否则重置流程不可用**。
- `main.css` 里的 Google Fonts 走外网 CDN，内网离线部署时页面会回退到系统字体。
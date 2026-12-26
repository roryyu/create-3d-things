<script setup lang="ts">
import { Upload, CircleClose, Promotion, Picture, Box, Clock, Refresh, Download } from '@element-plus/icons-vue'

definePageMeta({
  middleware: 'auth',
  layout: false,
})

const { data: authData, signOut } = useAuth()
const router = useRouter()
const route = useRoute()

// nuxt-auth 的 SessionData 类型未声明 user 字段，这里宽松取值
const authUser = computed<any>(() => (authData.value as any)?.user)

interface PartStats {
  name: string
  watertight: boolean
  volume: number
  size: [number, number, number]
  components: number
}
interface ModelStats {
  parts: PartStats[]
  bboxSize: [number, number, number]
  totalVolume: number
  elapsedMs: number
}
interface DesignTaskView {
  id: string
  kind: string
  mode: string
  preset: string | null
  prompt: string
  script: string | null
  status: string
  error: string | null
  stats: ModelStats | null
  artifacts: Record<string, string>
  createdAt: string
}

const mode = ref<'jewelry' | 'product'>('jewelry')
const input = ref('')
const uploadedFile = ref<File | null>(null)
const previewUrl = ref('')
// 从 /image「送入 3D 建模」带过来的参考图（已转 base64）
const refImage = ref<{ raw: string; mediaType: string; dataUrl: string } | null>(null)
const isGenerating = ref(false)
const elapsedSec = ref(0)
let elapsedTimer: ReturnType<typeof setInterval> | null = null

const currentTask = ref<DesignTaskView | null>(null)
const warnings = ref<string[]>([])
const scriptDraft = ref('')
const isEvaluating = ref(false)
const activeTab = ref('preview')
const exportingFormat = ref('')

const historyVisible = ref(false)
const historyLoading = ref(false)
const historyTasks = ref<DesignTaskView[]>([])
const historyPage = ref(1)
const historyTotal = ref(0)
const HISTORY_PAGE_SIZE = 10

const EXPORT_FORMATS = [
  { format: 'glb', label: 'GLB' },
  { format: 'stl', label: 'STL' },
  { format: 'step', label: 'STEP' },
  { format: 'obj', label: 'OBJ' },
  { format: '3mf', label: '3MF' },
  { format: 'svg', label: 'SVG' },
]

const modeExamples = computed(() => mode.value === 'jewelry'
  ? [
      '一枚 18K 黄金六爪镶嵌戒指，主石为 1 克拉圆形明亮式切割钻石，戒圈内径 17mm',
      '玫瑰金吊坠，水滴形轮廓，中央镶嵌椭圆形蓝宝石，周围一圈小钻',
      '白金素圈戒指，戒臂宽 3mm，表面拉丝质感，内圈圆弧舒适佩戴',
    ]
  : [
      '一块 80×40×8mm 的钢制法兰板，中央 φ20 通孔，四角各一个 φ10 安装孔，边缘倒角 1.5mm',
      '手机支架：底座 70×60mm，背板倾斜 65°，带两个线缆过孔',
      '六角旋钮：对边距 24mm，高 15mm，顶部滚花，中心 M6 螺纹孔',
    ])

const glbUrl = computed(() => currentTask.value?.artifacts?.glb || null)
const previewPngUrl = computed(() => {
  const url = currentTask.value?.artifacts?.preview
  // 重新求值后覆盖同名文件，追加时间戳绕过浏览器缓存
  return url ? `${url}?t=${currentTask.value?.id}-${scriptVersion.value}` : ''
})
const scriptVersion = ref(0)
const stats = computed(() => currentTask.value?.stats || null)

async function handleLogout() {
  await signOut()
  router.push('/login')
}

// File -> { raw base64, mediaType, dataUrl }
function fileToBase64(file: File | Blob): Promise<{ raw: string; mediaType: string; dataUrl: string }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const dataUrl = reader.result as string
      const parts = dataUrl.split(',')
      const meta = parts[0] || ''
      const raw = parts[1] || ''
      const mediaType = meta.replace('data:', '').replace(';base64', '') || 'image/jpeg'
      resolve({ raw, mediaType, dataUrl })
    }
    reader.onerror = reject
    reader.readAsDataURL(file)
  })
}

// 图片上传限制：与 server/api/studio/generate.post.ts 的 mediaType 枚举和 base64 上限一致。
const ACCEPTED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp']
const MAX_IMAGE_BYTES = 15 * 1024 * 1024

function handleFileUpload(event: Event) {
  const el = event.target as HTMLInputElement
  const file = el.files?.[0]
  if (!file) return
  el.value = ''
  if (!ACCEPTED_IMAGE_TYPES.includes(file.type)) {
    ElMessage.error('仅支持 JPG / PNG / WebP 图片')
    return
  }
  if (file.size > MAX_IMAGE_BYTES) {
    ElMessage.error('图片不能超过 15MB')
    return
  }
  removeFile()
  uploadedFile.value = file
  previewUrl.value = URL.createObjectURL(file)
}

function removeFile() {
  if (previewUrl.value) URL.revokeObjectURL(previewUrl.value)
  uploadedFile.value = null
  previewUrl.value = ''
  refImage.value = null
}

const shownImageUrl = computed(() => refImage.value?.dataUrl || previewUrl.value)

function applyTask(task: DesignTaskView) {
  currentTask.value = task
  scriptDraft.value = task.script || ''
  scriptVersion.value++
  activeTab.value = 'preview'
}

async function generate() {
  const text = input.value.trim()
  if (!text && !uploadedFile.value && !refImage.value) {
    ElMessage.warning('请输入描述或上传参考图')
    return
  }
  if (isGenerating.value) return
  isGenerating.value = true
  elapsedSec.value = 0
  elapsedTimer = setInterval(() => { elapsedSec.value++ }, 1000)
  warnings.value = []
  try {
    let imageRaw = refImage.value?.raw || ''
    let mediaType = refImage.value?.mediaType || 'image/jpeg'
    if (uploadedFile.value) {
      const b = await fileToBase64(uploadedFile.value)
      imageRaw = b.raw
      mediaType = b.mediaType
    }
    const res = await $fetch<{ success: boolean; task: DesignTaskView; warnings: string[] }>(
      '/api/studio/generate',
      {
        method: 'POST',
        body: {
          text,
          mode: mode.value,
          imageBase64: imageRaw || undefined,
          mediaType: imageRaw ? mediaType : undefined,
        },
      },
    )
    applyTask(res.task)
    warnings.value = res.warnings || []
    ElMessage.success('模型生成完成')
  } catch (e: any) {
    ElMessage({ type: 'error', message: e?.data?.message || e?.message || '生成失败，请重试', duration: 10_000, showClose: true })
  } finally {
    isGenerating.value = false
    if (elapsedTimer) { clearInterval(elapsedTimer); elapsedTimer = null }
  }
}

async function reEvaluate() {
  const script = scriptDraft.value.trim()
  if (!script || isEvaluating.value) return
  isEvaluating.value = true
  try {
    const res = await $fetch<{ success: boolean; task: DesignTaskView; warnings: string[] }>(
      '/api/studio/evaluate',
      { method: 'POST', body: { script, taskId: currentTask.value?.id } },
    )
    applyTask(res.task)
    warnings.value = res.warnings || []
    ElMessage.success('重新求值完成')
  } catch (e: any) {
    ElMessage({ type: 'error', message: e?.data?.message || e?.message || '求值失败', duration: 10_000, showClose: true })
  } finally {
    isEvaluating.value = false
  }
}

async function downloadExport(format: string) {
  if (!currentTask.value || exportingFormat.value) return
  exportingFormat.value = format
  try {
    const blob = await $fetch<Blob>(`/api/studio/export/${currentTask.value.id}/${format}`, { responseType: 'blob' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `model-${currentTask.value.id.slice(0, 8)}.${format}`
    document.body.appendChild(link)
    try {
      link.click()
    } finally {
      link.remove()
      setTimeout(() => URL.revokeObjectURL(url), 30_000)
    }
  } catch (e: any) {
    ElMessage.error(e?.data?.message || '导出失败，请重试')
  } finally {
    exportingFormat.value = ''
  }
}

async function loadHistory(page = 1) {
  historyLoading.value = true
  try {
    const res = await $fetch<{ list: DesignTaskView[]; total: number; page: number }>(
      '/api/studio/tasks', { query: { page, pageSize: HISTORY_PAGE_SIZE } },
    )
    historyTasks.value = res.list
    historyTotal.value = res.total
    historyPage.value = res.page
  } catch (e: any) {
    ElMessage.error(e?.data?.message || '历史任务加载失败')
  } finally {
    historyLoading.value = false
  }
}

function openHistory() {
  historyVisible.value = true
  loadHistory(1)
}

async function openTask(task: DesignTaskView) {
  if (task.status !== 'succeeded') {
    ElMessage.warning(task.error || '该任务未成功，无法预览')
    return
  }
  // 列表出参已含 script/stats/artifacts，直接应用即可
  applyTask(task)
  historyVisible.value = false
}

function onViewerError(msg: string) {
  ElMessage({ type: 'error', message: msg, duration: 10_000, showClose: true })
}

function fmt(n: number, digits = 2) {
  return Number.isFinite(n) ? n.toFixed(digits) : '-'
}

function modeLabel(m: string) {
  return m === 'jewelry' ? '珠宝' : m === 'product' ? '产品' : '通用'
}

// /image「送入 3D 建模」：?ref=<encodeURIComponent(/api/files/...)>，同源带 cookie 拉取转 base64
onMounted(async () => {
  const ref = route.query.ref
  if (typeof ref === 'string' && ref.startsWith('/api/files/')) {
    try {
      const blob = await $fetch<Blob>(ref, { responseType: 'blob' })
      refImage.value = await fileToBase64(blob)
      ElMessage.success('已载入图片设计作为建模参考图')
    } catch {
      ElMessage.error('参考图载入失败，请手动上传')
    }
    // 清掉 query，避免刷新重复拉取
    router.replace({ query: {} })
  }
})

onBeforeUnmount(() => {
  if (elapsedTimer) clearInterval(elapsedTimer)
  if (previewUrl.value) URL.revokeObjectURL(previewUrl.value)
})
</script>

<template>
  <div class="studio-page">
    <el-header class="studio-header">
      <div class="header-left">
        <NuxtLink to="/studio" class="logo">Create 3D Things · 3D 设计工作室</NuxtLink>
        <NuxtLink to="/image" class="nav-link">图片设计</NuxtLink>
        <NuxtLink to="/cad" class="nav-link muted">旧版 CAD</NuxtLink>
      </div>
      <div class="header-right">
        <span class="user-name">{{ authUser?.name || authUser?.email }}</span>
        <el-button type="danger" plain size="small" @click="handleLogout">退出登录</el-button>
      </div>
    </el-header>

    <div class="studio-body">
      <!-- 左侧：输入 -->
      <section class="input-panel">
        <div class="panel-scroll">
          <div class="mode-row">
            <el-radio-group v-model="mode" :disabled="isGenerating">
              <el-radio-button value="jewelry">珠宝设计</el-radio-button>
              <el-radio-button value="product">产品建模</el-radio-button>
            </el-radio-group>
          </div>
          <p class="mode-desc">
            {{ mode === 'jewelry'
              ? '毫米级珠宝配方：戒圈 / 宝石切割 / 镶爪 / 吊坠 / 链条，贵金属与宝石材质。'
              : '工程产品配方：毫米单位、倒角 / 抽壳 / 螺纹 / 草图拉伸，自带尺寸断言。' }}
          </p>

          <div class="examples">
            <p class="examples-title">示例（点击填入）：</p>
            <button
              v-for="example in modeExamples"
              :key="example"
              class="example-item"
              :disabled="isGenerating"
              @click="input = example"
            >{{ example }}</button>
          </div>

          <div v-if="currentTask" class="current-prompt">
            <p class="examples-title">当前任务</p>
            <p class="prompt-text">{{ currentTask.prompt }}</p>
            <el-tag size="small" effect="dark" type="success">{{ modeLabel(currentTask.mode) }} · 已生成</el-tag>
          </div>
        </div>

        <div class="input-area">
          <div v-if="shownImageUrl" class="preview-row">
            <div class="preview-item">
              <img :src="shownImageUrl" />
              <el-icon class="remove" @click="removeFile"><CircleClose /></el-icon>
            </div>
            <span class="preview-tip">参考图（先结构分析再建模）</span>
          </div>
          <div class="input-box">
            <el-input
              v-model="input"
              type="textarea"
              :rows="4"
              resize="none"
              maxlength="2000"
              show-word-limit
              placeholder="描述形状、尺寸与材质（2000 字以内），也可只上传参考图…"
            />
            <div class="input-actions">
              <label class="upload-btn" title="上传参考图（JPG/PNG/WebP ≤15MB）">
                <el-icon><Upload /></el-icon>
                <input type="file" accept="image/jpeg,image/png,image/webp" class="file-input" @change="handleFileUpload" />
              </label>
              <div class="right-actions">
                <el-button text size="small" :icon="Clock" @click="openHistory">历史任务</el-button>
                <el-button
                  type="success"
                  class="send-btn"
                  :loading="isGenerating"
                  :disabled="isGenerating || (!input.trim() && !uploadedFile && !refImage)"
                  @click="generate"
                >
                  <el-icon v-if="!isGenerating"><Promotion /></el-icon>
                </el-button>
              </div>
            </div>
          </div>
          <p v-if="isGenerating" class="progress-text">
            <el-icon class="is-loading"><Promotion /></el-icon>
            AI 建模中（{{ elapsedSec }}s）：生成脚本 → 引擎求值 → 失败自动修正，通常 30–120 秒…
          </p>
        </div>
      </section>

      <!-- 右侧：结果 -->
      <section class="result-panel">
        <div class="result-head">
          <span class="result-title">
            <el-icon><Box /></el-icon>
            3D 预览
          </span>
          <el-tag v-if="currentTask" type="success" size="small" effect="dark">已渲染</el-tag>
          <el-tag v-else type="info" size="small">等待生成</el-tag>
          <div class="export-group">
            <el-button
              v-for="item in EXPORT_FORMATS"
              :key="item.format"
              size="small"
              :icon="Download"
              :disabled="!currentTask"
              :loading="exportingFormat === item.format"
              @click="downloadExport(item.format)"
            >{{ item.label }}</el-button>
          </div>
        </div>

        <div class="viewer-area">
          <StudioGlbViewer :url="glbUrl" @error="onViewerError" />
          <div v-if="!currentTask" class="canvas-placeholder">
            <el-icon><Picture /></el-icon>
            <p>生成的 GLB 模型会显示在这里，可拖拽旋转、滚轮缩放</p>
          </div>
        </div>

        <div v-if="warnings.length" class="warnings-row">
          <el-alert v-for="(w, i) in warnings" :key="i" :title="w" type="warning" :closable="false" show-icon />
        </div>

        <div v-if="currentTask" class="detail-area">
          <el-tabs v-model="activeTab">
            <el-tab-pane label="四视角 & 统计" name="preview">
              <div class="preview-stats">
                <div class="quad-png">
                  <img v-if="previewPngUrl" :src="previewPngUrl" alt="四视角渲染" />
                </div>
                <div v-if="stats" class="stats-box">
                  <el-descriptions :column="1" size="small" border>
                    <el-descriptions-item label="包围盒 (mm)">
                      {{ stats.bboxSize.map((n) => fmt(n)).join(' × ') }}
                    </el-descriptions-item>
                    <el-descriptions-item label="总体积 (mm³)">{{ fmt(stats.totalVolume) }}</el-descriptions-item>
                    <el-descriptions-item label="求值耗时">{{ stats.elapsedMs }} ms</el-descriptions-item>
                  </el-descriptions>
                  <el-table :data="stats.parts" size="small" class="parts-table">
                    <el-table-column prop="name" label="部件" min-width="80" />
                    <el-table-column label="水密" width="70">
                      <template #default="{ row }">
                        <el-tag :type="row.watertight ? 'success' : 'danger'" size="small">
                          {{ row.watertight ? '✓' : '✗' }}
                        </el-tag>
                      </template>
                    </el-table-column>
                    <el-table-column label="体积 mm³" width="100">
                      <template #default="{ row }">{{ fmt(row.volume) }}</template>
                    </el-table-column>
                    <el-table-column label="尺寸 mm" min-width="140">
                      <template #default="{ row }">{{ row.size.map((n: number) => fmt(n, 1)).join('×') }}</template>
                    </el-table-column>
                  </el-table>
                </div>
              </div>
            </el-tab-pane>
            <el-tab-pane label="Pipe 脚本" name="script">
              <div class="script-box">
                <el-input
                  v-model="scriptDraft"
                  type="textarea"
                  :rows="12"
                  class="script-editor"
                  placeholder="Sculta-Pipe 脚本，可编辑后重新求值…"
                />
                <div class="script-actions">
                  <span class="script-tip">编辑声明式脚本后重新求值（不调用 AI，毫秒级）</span>
                  <el-button
                    type="primary"
                    :icon="Refresh"
                    :loading="isEvaluating"
                    :disabled="!scriptDraft.trim()"
                    @click="reEvaluate"
                  >重新求值</el-button>
                </div>
              </div>
            </el-tab-pane>
          </el-tabs>
        </div>
      </section>
    </div>

    <!-- 历史任务抽屉 -->
    <el-drawer v-model="historyVisible" title="历史建模任务" size="420px">
      <div v-loading="historyLoading" class="history-list">
        <div
          v-for="task in historyTasks"
          :key="task.id"
          class="history-item"
          @click="openTask(task)"
        >
          <div class="history-item-head">
            <el-tag size="small">{{ modeLabel(task.mode) }}</el-tag>
            <el-tag :type="task.status === 'succeeded' ? 'success' : 'danger'" size="small" effect="dark">
              {{ task.status === 'succeeded' ? '成功' : '失败' }}
            </el-tag>
            <span class="history-time">{{ new Date(task.createdAt).toLocaleString() }}</span>
          </div>
          <p class="history-prompt">{{ task.prompt }}</p>
          <p v-if="task.error" class="history-error">{{ task.error }}</p>
        </div>
        <el-empty v-if="!historyLoading && historyTasks.length === 0" description="暂无历史任务" />
        <el-pagination
          v-if="historyTotal > HISTORY_PAGE_SIZE"
          layout="prev, pager, next"
          :total="historyTotal"
          :page-size="HISTORY_PAGE_SIZE"
          :current-page="historyPage"
          class="history-pagination"
          @current-change="loadHistory"
        />
      </div>
    </el-drawer>
  </div>
</template>

<style scoped>
.studio-page {
  height: 100vh;
  display: flex;
  flex-direction: column;
  background: var(--lxp-bg-deep);
  overflow: hidden;
}

.studio-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  height: 60px;
  padding: 0 20px;
  background: var(--lxp-glass);
  backdrop-filter: blur(20px) saturate(150%);
  -webkit-backdrop-filter: blur(20px) saturate(150%);
  border-bottom: 1px solid var(--lxp-glass-border);
  flex-shrink: 0;
}

.header-left {
  display: flex;
  align-items: center;
  gap: 16px;
}

.logo {
  font-size: 18px;
  font-weight: 700;
  color: var(--lxp-primary);
  font-family: 'Space Grotesk', 'Inter', sans-serif;
  text-shadow: 0 0 10px rgba(0, 229, 255, 0.3);
  text-decoration: none;
}

.nav-link {
  font-size: 14px;
  color: var(--lxp-text-secondary);
  text-decoration: none;
  padding: 4px 10px;
  border-radius: 8px;
  transition: all 0.2s;
}

.nav-link:hover {
  color: var(--lxp-primary);
  background: var(--lxp-primary-dim);
}

.nav-link.muted {
  color: var(--lxp-text-muted);
}

.header-right {
  display: flex;
  align-items: center;
  gap: 12px;
}

.user-name {
  color: var(--lxp-text-secondary);
  font-size: 14px;
}

.studio-body {
  flex: 1;
  display: flex;
  gap: 16px;
  padding: 16px;
  min-height: 0;
}

/* 左侧输入 */
.input-panel {
  width: 420px;
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  background: var(--lxp-glass);
  backdrop-filter: blur(16px);
  -webkit-backdrop-filter: blur(16px);
  border-radius: 12px;
  border: 1px solid var(--lxp-glass-border);
  box-shadow: var(--lxp-glow);
  overflow: hidden;
}

.panel-scroll {
  flex: 1;
  overflow-y: auto;
  padding: 16px;
}

.mode-row {
  margin-bottom: 8px;
}

.mode-desc {
  font-size: 13px;
  color: var(--lxp-text-secondary);
  margin: 0 0 16px;
  line-height: 1.6;
}

.examples-title {
  font-size: 13px;
  color: var(--lxp-text-muted);
  margin: 0 0 8px;
}

.examples {
  margin-bottom: 16px;
}

.example-item {
  display: block;
  width: 100%;
  text-align: left;
  background: var(--lxp-bg-elevated);
  border: 1px solid var(--lxp-glass-border);
  border-radius: 10px;
  color: var(--lxp-text-secondary);
  font-size: 13px;
  line-height: 1.6;
  padding: 10px 12px;
  margin-bottom: 8px;
  cursor: pointer;
  transition: all 0.2s;
}

.example-item:hover:not(:disabled) {
  border-color: var(--lxp-primary);
  color: var(--lxp-text-primary);
}

.current-prompt {
  border-top: 1px solid var(--lxp-border);
  padding-top: 12px;
}

.prompt-text {
  font-size: 13px;
  color: var(--lxp-text-secondary);
  line-height: 1.6;
  margin: 0 0 8px;
  word-break: break-all;
}

.input-area {
  border-top: 1px solid var(--lxp-border);
  padding: 12px;
  flex-shrink: 0;
}

.preview-row {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 10px;
}

.preview-item {
  position: relative;
  width: 64px;
  height: 64px;
  flex-shrink: 0;
}

.preview-item img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  border-radius: 8px;
  border: 1px solid var(--lxp-glass-border);
}

.preview-item .remove {
  position: absolute;
  top: -6px;
  right: -6px;
  background: rgba(0, 0, 0, 0.6);
  color: #fff;
  border-radius: 50%;
  cursor: pointer;
  font-size: 16px;
}

.preview-tip {
  font-size: 12px;
  color: var(--lxp-text-muted);
}

.input-box {
  border: 1px solid var(--lxp-glass-border);
  background: var(--lxp-bg-surface);
  border-radius: 12px;
  padding: 8px 10px;
}

.input-box :deep(.el-textarea__inner) {
  border: none;
  box-shadow: none;
  padding: 0;
  font-size: 14px;
}

.input-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 8px;
  padding-top: 8px;
  border-top: 1px solid var(--lxp-border);
}

.upload-btn {
  cursor: pointer;
  color: var(--lxp-text-muted);
  font-size: 20px;
  padding: 4px 8px;
  border-radius: 6px;
  display: flex;
  align-items: center;
  transition: all 0.2s;
}

.upload-btn:hover {
  background: var(--lxp-primary-dim);
  color: var(--lxp-primary);
}

.file-input {
  display: none;
}

.right-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.send-btn {
  width: 38px;
  height: 38px;
  background: linear-gradient(135deg, #00e5ff 0%, #0091ea 100%);
  border: none;
  box-shadow: 0 0 12px rgba(0, 229, 255, 0.3);
}

.send-btn:disabled {
  background: var(--lxp-bg-elevated);
}

.progress-text {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--lxp-accent);
  margin: 8px 0 0;
}

/* 右侧结果 */
.result-panel {
  flex: 1;
  display: flex;
  flex-direction: column;
  background: var(--lxp-glass);
  backdrop-filter: blur(16px);
  -webkit-backdrop-filter: blur(16px);
  border-radius: 12px;
  border: 1px solid var(--lxp-glass-border);
  box-shadow: var(--lxp-glow);
  overflow: hidden;
  min-width: 0;
}

.result-head {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 12px 18px;
  border-bottom: 1px solid var(--lxp-border);
  flex-wrap: wrap;
}

.result-title {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 15px;
  font-weight: 600;
  color: var(--lxp-text-primary);
}

.export-group {
  margin-left: auto;
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.export-group .el-button + .el-button {
  margin-left: 0;
}

.viewer-area {
  flex: 1;
  position: relative;
  min-height: 260px;
  background: #0f172a;
}

.canvas-placeholder {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  color: #64748b;
  pointer-events: none;
  z-index: 5;
}

.canvas-placeholder .el-icon {
  font-size: 48px;
}

.warnings-row {
  padding: 8px 18px 0;
}

.detail-area {
  flex-shrink: 0;
  max-height: 42%;
  overflow-y: auto;
  padding: 0 18px 12px;
  border-top: 1px solid var(--lxp-border);
}

.preview-stats {
  display: flex;
  gap: 16px;
  align-items: flex-start;
}

.quad-png {
  width: 280px;
  flex-shrink: 0;
}

.quad-png img {
  width: 100%;
  border-radius: 10px;
  border: 1px solid var(--lxp-glass-border);
  background: #0f172a;
  display: block;
}

.stats-box {
  flex: 1;
  min-width: 0;
}

.parts-table {
  margin-top: 10px;
}

.script-box {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.script-editor :deep(.el-textarea__inner) {
  font-family: 'SF Mono', 'Fira Code', monospace;
  font-size: 13px;
  line-height: 1.6;
}

.script-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.script-tip {
  font-size: 12px;
  color: var(--lxp-text-muted);
}

/* 历史抽屉 */
.history-list {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-height: 200px;
}

.history-item {
  border: 1px solid var(--lxp-glass-border);
  border-radius: 10px;
  padding: 12px;
  cursor: pointer;
  transition: all 0.2s;
}

.history-item:hover {
  border-color: var(--lxp-primary);
}

.history-item-head {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 6px;
}

.history-time {
  margin-left: auto;
  font-size: 12px;
  color: var(--lxp-text-muted);
}

.history-prompt {
  font-size: 13px;
  color: var(--lxp-text-secondary);
  line-height: 1.6;
  margin: 0;
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.history-error {
  font-size: 12px;
  color: var(--lxp-danger);
  margin: 6px 0 0;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.history-pagination {
  justify-content: center;
  margin-top: 8px;
}
</style>
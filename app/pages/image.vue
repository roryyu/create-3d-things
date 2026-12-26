<script setup lang="ts">
import { Upload, CircleClose, Promotion, Picture, Clock, Box } from '@element-plus/icons-vue'
import { IMAGE_PRESETS, findImagePreset } from '#shared/utils/image-presets'

definePageMeta({
  middleware: 'auth',
  layout: false,
})

const { data: authData, signOut } = useAuth()
const router = useRouter()

// nuxt-auth 的 SessionData 类型未声明 user 字段，这里宽松取值
const authUser = computed<any>(() => (authData.value as any)?.user)

interface ImageTaskView {
  id: string
  kind: string
  mode: string
  preset: string | null
  prompt: string
  script: string | null
  status: string
  error: string | null
  stats: unknown
  artifacts: Record<string, string>
  createdAt: string
}

interface RefImage {
  raw: string
  mediaType: string
  dataUrl: string
}

const presetId = ref('design')
const prompt = ref('')
const refs = ref<RefImage[]>([])
const aspectRatio = ref('')
const imageSize = ref<'1k' | '2k'>('2k')
const isGenerating = ref(false)
const elapsedSec = ref(0)
let elapsedTimer: ReturnType<typeof setInterval> | null = null

const currentTask = ref<ImageTaskView | null>(null)

const historyVisible = ref(false)
const historyLoading = ref(false)
const historyTasks = ref<ImageTaskView[]>([])
const historyPage = ref(1)
const historyTotal = ref(0)
const HISTORY_PAGE_SIZE = 10

const ASPECT_RATIOS = [
  { value: '', label: '自动' },
  { value: '1:1', label: '1:1 方形' },
  { value: '3:4', label: '3:4 竖版' },
  { value: '4:3', label: '4:3 横版' },
  { value: '16:9', label: '16:9 宽幅' },
  { value: '9:16', label: '9:16 长图' },
]

const MAX_REFS = 4
const ACCEPTED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp']
const MAX_IMAGE_BYTES = 15 * 1024 * 1024

const currentPreset = computed(() => findImagePreset(presetId.value)!)
const canGenerate = computed(() =>
  !!prompt.value.trim() && refs.value.length >= currentPreset.value.minRefs && !isGenerating.value)
const resultImageUrl = computed(() => currentTask.value?.artifacts?.image || '')

async function handleLogout() {
  await signOut()
  router.push('/login')
}

function fileToBase64(file: File): Promise<RefImage> {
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

async function handleFileUpload(event: Event) {
  const el = event.target as HTMLInputElement
  const files = Array.from(el.files || [])
  el.value = ''
  for (const file of files) {
    if (refs.value.length >= MAX_REFS) {
      ElMessage.warning(`最多使用 ${MAX_REFS} 张参考图`)
      break
    }
    if (!ACCEPTED_IMAGE_TYPES.includes(file.type)) {
      ElMessage.error('仅支持 JPG / PNG / WebP 图片')
      continue
    }
    if (file.size > MAX_IMAGE_BYTES) {
      ElMessage.error('单张图片不能超过 15MB')
      continue
    }
    try {
      refs.value.push(await fileToBase64(file))
    } catch {
      ElMessage.error('图片读取失败，请重新上传')
    }
  }
}

function removeRef(index: number) {
  refs.value.splice(index, 1)
}

async function generate() {
  if (!prompt.value.trim()) {
    ElMessage.warning('请输入设计需求')
    return
  }
  if (refs.value.length < currentPreset.value.minRefs) {
    ElMessage.warning(`「${currentPreset.value.label}」需要至少 ${currentPreset.value.minRefs} 张参考图`)
    return
  }
  if (isGenerating.value) return
  isGenerating.value = true
  elapsedSec.value = 0
  elapsedTimer = setInterval(() => { elapsedSec.value++ }, 1000)
  try {
    const res = await $fetch<{ success: boolean; task: ImageTaskView }>('/api/image/generate', {
      method: 'POST',
      body: {
        prompt: prompt.value.trim(),
        preset: presetId.value,
        refs: refs.value.map(({ raw, mediaType }) => ({ base64: raw, mediaType })),
        aspectRatio: aspectRatio.value || undefined,
        imageSize: imageSize.value,
      },
    })
    currentTask.value = res.task
    ElMessage.success('图片生成完成')
  } catch (e: any) {
    ElMessage({ type: 'error', message: e?.data?.message || e?.message || '生成失败，请重试', duration: 10_000, showClose: true })
  } finally {
    isGenerating.value = false
    if (elapsedTimer) { clearInterval(elapsedTimer); elapsedTimer = null }
  }
}

/** 携结果图跳转 /studio 作建模参考图（传 URL，由 studio 同源拉取，避免超长 query）。 */
function sendToStudio() {
  if (!resultImageUrl.value) return
  router.push(`/studio?ref=${encodeURIComponent(resultImageUrl.value)}`)
}

async function loadHistory(page = 1) {
  historyLoading.value = true
  try {
    const res = await $fetch<{ list: ImageTaskView[]; total: number; page: number }>(
      '/api/image/tasks', { query: { page, pageSize: HISTORY_PAGE_SIZE } },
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

function openTask(task: ImageTaskView) {
  if (task.status !== 'succeeded') {
    ElMessage.warning(task.error || '该任务未成功，无法预览')
    return
  }
  currentTask.value = task
  historyVisible.value = false
}

function presetLabel(id: string | null) {
  return findImagePreset(id || '')?.label || '自由设计'
}

onBeforeUnmount(() => {
  if (elapsedTimer) clearInterval(elapsedTimer)
})
</script>

<template>
  <div class="image-page">
    <el-header class="image-header">
      <div class="header-left">
        <NuxtLink to="/studio" class="logo">Create 3D Things · 珠宝图片设计</NuxtLink>
        <NuxtLink to="/studio" class="nav-link">3D 建模</NuxtLink>
        <NuxtLink to="/cad" class="nav-link muted">旧版 CAD</NuxtLink>
      </div>
      <div class="header-right">
        <span class="user-name">{{ authUser?.name || authUser?.email }}</span>
        <el-button type="danger" plain size="small" @click="handleLogout">退出登录</el-button>
      </div>
    </el-header>

    <div class="image-body">
      <!-- 左侧：输入 -->
      <section class="input-panel">
        <div class="panel-scroll">
          <p class="field-label">设计预设</p>
          <div class="preset-grid">
            <button
              v-for="preset in IMAGE_PRESETS"
              :key="preset.id"
              :class="['preset-item', { active: presetId === preset.id }]"
              :disabled="isGenerating"
              @click="presetId = preset.id"
            >
              <span class="preset-label">{{ preset.label }}</span>
              <span v-if="preset.minRefs > 0" class="preset-refs">需 {{ preset.minRefs }} 图</span>
            </button>
          </div>
          <p class="preset-desc">{{ currentPreset.instruction }}</p>

          <p class="field-label">参考图（{{ refs.length }}/{{ MAX_REFS }}）</p>
          <div class="refs-row">
            <div v-for="(ref, i) in refs" :key="i" class="ref-item">
              <img :src="ref.dataUrl" />
              <el-icon class="remove" @click="removeRef(i)"><CircleClose /></el-icon>
            </div>
            <label v-if="refs.length < MAX_REFS" class="ref-add" title="上传参考图（JPG/PNG/WebP ≤15MB）">
              <el-icon><Upload /></el-icon>
              <input type="file" accept="image/jpeg,image/png,image/webp" multiple class="file-input" @change="handleFileUpload" />
            </label>
          </div>

          <div class="option-row">
            <div class="option-field">
              <p class="field-label">画幅比例</p>
              <el-select v-model="aspectRatio" :disabled="isGenerating" size="small">
                <el-option v-for="r in ASPECT_RATIOS" :key="r.value" :value="r.value" :label="r.label" />
              </el-select>
            </div>
            <div class="option-field">
              <p class="field-label">清晰度</p>
              <el-radio-group v-model="imageSize" size="small" :disabled="isGenerating">
                <el-radio-button value="1k">1K</el-radio-button>
                <el-radio-button value="2k">2K</el-radio-button>
              </el-radio-group>
            </div>
          </div>
        </div>

        <div class="input-area">
          <div class="input-box">
            <el-input
              v-model="prompt"
              type="textarea"
              :rows="4"
              resize="none"
              maxlength="12000"
              placeholder="描述设计需求，例如：一枚玫瑰金莫桑石戒指，复古花丝镶嵌，白色摄影棚背景…"
            />
            <div class="input-actions">
              <el-button text size="small" :icon="Clock" @click="openHistory">历史任务</el-button>
              <el-button
                type="success"
                class="send-btn"
                :loading="isGenerating"
                :disabled="!canGenerate"
                @click="generate"
              >
                <el-icon v-if="!isGenerating"><Promotion /></el-icon>
              </el-button>
            </div>
          </div>
          <p v-if="isGenerating" class="progress-text">
            <el-icon class="is-loading"><Promotion /></el-icon>
            图片生成中（{{ elapsedSec }}s），通常 20–120 秒…
          </p>
        </div>
      </section>

      <!-- 右侧：结果 -->
      <section class="result-panel">
        <div class="result-head">
          <span class="result-title">
            <el-icon><Picture /></el-icon>
            设计结果
          </span>
          <el-tag v-if="currentTask" type="success" size="small" effect="dark">
            {{ presetLabel(currentTask.preset) }}
          </el-tag>
          <el-tag v-else type="info" size="small">等待生成</el-tag>
          <el-button
            v-if="resultImageUrl"
            type="primary"
            size="small"
            :icon="Box"
            class="to-studio-btn"
            @click="sendToStudio"
          >送入 3D 建模</el-button>
        </div>
        <div class="result-area">
          <template v-if="resultImageUrl">
            <img :src="resultImageUrl" class="result-image" alt="生成的珠宝设计图" />
            <p class="result-prompt">{{ currentTask?.prompt }}</p>
          </template>
          <div v-else class="result-placeholder">
            <el-icon><Picture /></el-icon>
            <p>生成的珠宝设计图会显示在这里</p>
            <p class="placeholder-tip">支持文生图与最多 4 张参考图编辑，结果可一键送入 3D 建模</p>
          </div>
        </div>
      </section>
    </div>

    <!-- 历史任务抽屉 -->
    <el-drawer v-model="historyVisible" title="历史图片任务" size="420px">
      <div v-loading="historyLoading" class="history-list">
        <div
          v-for="task in historyTasks"
          :key="task.id"
          class="history-item"
          @click="openTask(task)"
        >
          <img v-if="task.artifacts?.image" :src="task.artifacts.image" class="history-thumb" />
          <div class="history-info">
            <div class="history-item-head">
              <el-tag size="small">{{ presetLabel(task.preset) }}</el-tag>
              <el-tag :type="task.status === 'succeeded' ? 'success' : 'danger'" size="small" effect="dark">
                {{ task.status === 'succeeded' ? '成功' : '失败' }}
              </el-tag>
            </div>
            <p class="history-prompt">{{ task.prompt }}</p>
            <p class="history-time">{{ new Date(task.createdAt).toLocaleString() }}</p>
          </div>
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
.image-page {
  height: 100vh;
  display: flex;
  flex-direction: column;
  background: var(--lxp-bg-deep);
  overflow: hidden;
}

.image-header {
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

.image-body {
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

.field-label {
  font-size: 13px;
  color: var(--lxp-text-muted);
  margin: 0 0 8px;
}

.preset-grid {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 8px;
  margin-bottom: 8px;
}

.preset-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  background: var(--lxp-bg-elevated);
  border: 1px solid var(--lxp-glass-border);
  border-radius: 10px;
  color: var(--lxp-text-secondary);
  font-size: 13px;
  padding: 9px 12px;
  cursor: pointer;
  transition: all 0.2s;
}

.preset-item:hover:not(:disabled) {
  border-color: var(--lxp-primary);
}

.preset-item.active {
  border-color: var(--lxp-primary);
  color: var(--lxp-primary);
  background: var(--lxp-primary-dim);
}

.preset-refs {
  font-size: 11px;
  color: var(--lxp-text-muted);
  flex-shrink: 0;
}

.preset-desc {
  font-size: 12px;
  color: var(--lxp-text-muted);
  line-height: 1.6;
  margin: 0 0 16px;
}

.refs-row {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  margin-bottom: 16px;
}

.ref-item {
  position: relative;
  width: 72px;
  height: 72px;
}

.ref-item img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  border-radius: 8px;
  border: 1px solid var(--lxp-glass-border);
}

.ref-item .remove {
  position: absolute;
  top: -6px;
  right: -6px;
  background: rgba(0, 0, 0, 0.6);
  color: #fff;
  border-radius: 50%;
  cursor: pointer;
  font-size: 16px;
}

.ref-add {
  width: 72px;
  height: 72px;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 1px dashed var(--lxp-glass-border);
  border-radius: 8px;
  color: var(--lxp-text-muted);
  font-size: 22px;
  cursor: pointer;
  transition: all 0.2s;
}

.ref-add:hover {
  border-color: var(--lxp-primary);
  color: var(--lxp-primary);
}

.file-input {
  display: none;
}

.option-row {
  display: flex;
  gap: 20px;
}

.option-field :deep(.el-select) {
  width: 140px;
}

.input-area {
  border-top: 1px solid var(--lxp-border);
  padding: 12px;
  flex-shrink: 0;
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
}

.result-title {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 15px;
  font-weight: 600;
  color: var(--lxp-text-primary);
}

.to-studio-btn {
  margin-left: auto;
}

.result-area {
  flex: 1;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 20px;
  min-height: 0;
}

.result-image {
  max-width: 100%;
  max-height: calc(100% - 60px);
  object-fit: contain;
  border-radius: 12px;
  border: 1px solid var(--lxp-glass-border);
}

.result-prompt {
  margin: 12px 0 0;
  font-size: 13px;
  color: var(--lxp-text-secondary);
  line-height: 1.6;
  max-width: 720px;
  word-break: break-all;
}

.result-placeholder {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  color: var(--lxp-text-muted);
}

.result-placeholder .el-icon {
  font-size: 48px;
}

.placeholder-tip {
  font-size: 12px;
}

/* 历史抽屉 */
.history-list {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-height: 200px;
}

.history-item {
  display: flex;
  gap: 12px;
  border: 1px solid var(--lxp-glass-border);
  border-radius: 10px;
  padding: 12px;
  cursor: pointer;
  transition: all 0.2s;
}

.history-item:hover {
  border-color: var(--lxp-primary);
}

.history-thumb {
  width: 64px;
  height: 64px;
  object-fit: cover;
  border-radius: 8px;
  flex-shrink: 0;
}

.history-info {
  flex: 1;
  min-width: 0;
}

.history-item-head {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 6px;
}

.history-prompt {
  font-size: 13px;
  color: var(--lxp-text-secondary);
  line-height: 1.6;
  margin: 0;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.history-time {
  font-size: 12px;
  color: var(--lxp-text-muted);
  margin: 4px 0 0;
}

.history-pagination {
  justify-content: center;
  margin-top: 8px;
}
</style>
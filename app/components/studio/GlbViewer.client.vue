<script setup lang="ts">
/**
 * GLB 3D 预览组件（sculta 建模链路）。
 *
 * 加载 /api/files/... 的 GLB 产物（同源请求自动携带鉴权 cookie），
 * 用 Three.js GLTFLoader 渲染，支持拖拽旋转 / 滚轮缩放。
 *
 * 仅在客户端运行（.client.vue），因为依赖 WebGL / DOM。
 */
import * as THREE from 'three'
import { Loading } from '@element-plus/icons-vue'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'

const props = defineProps<{ url: string | null }>()
const emit = defineEmits<{ (e: 'error', msg: string): void }>()
const isLoading = ref(false)

const container = ref<HTMLDivElement | null>(null)
const canvasEl = ref<HTMLCanvasElement | null>(null)
let initialized = false

let renderer: THREE.WebGLRenderer | null = null
let scene: THREE.Scene | null = null
let camera: THREE.PerspectiveCamera | null = null
let controls: OrbitControls | null = null
let modelGroup: THREE.Group | null = null
let gridHelper: THREE.GridHelper | null = null
let rafId = 0
let resizeObserver: ResizeObserver | null = null
let environmentTarget: THREE.WebGLRenderTarget | null = null
// 加载序号：url 快速切换时丢弃过期结果
let loadToken = 0

const loader = new GLTFLoader()

/** 释放 GLB 带来的几何 / 材质 / 纹理，避免多次生成后显存泄漏。 */
function disposeObject(root: THREE.Object3D) {
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return
    obj.geometry?.dispose()
    const materials = Array.isArray(obj.material) ? obj.material : [obj.material]
    for (const material of materials) {
      if (!material) continue
      for (const value of Object.values(material)) {
        if (value instanceof THREE.Texture) value.dispose()
      }
      material.dispose()
    }
  })
}

function clearModel() {
  if (!modelGroup || !scene) return
  disposeObject(modelGroup)
  scene.remove(modelGroup)
  modelGroup = null
}

function getSize(): { w: number; h: number } {
  const el = container.value
  if (!el) return { w: 600, h: 400 }
  const w = el.clientWidth || el.parentElement?.clientWidth || 600
  const h = el.clientHeight || el.parentElement?.clientHeight || 400
  return { w, h }
}

function onResize() {
  if (!container.value || !renderer || !camera) return
  const { w, h } = getSize()
  if (w === 0 || h === 0) return
  camera.aspect = w / h
  camera.updateProjectionMatrix()
  renderer.setSize(w, h, false)
}

/** 依据模型包围盒自动居中并调整相机 */
function fitCameraToObject(object: THREE.Object3D) {
  const box = new THREE.Box3().setFromObject(object)
  const size = box.getSize(new THREE.Vector3())
  const center = box.getCenter(new THREE.Vector3())
  const maxDim = Math.max(size.x, size.y, size.z) || 10

  object.position.sub(center)

  const dist = maxDim * 2.2
  camera!.position.set(dist * 0.8, dist * 0.7, dist)
  camera!.near = maxDim / 100
  camera!.far = maxDim * 100
  camera!.updateProjectionMatrix()
  controls!.target.set(0, 0, 0)
  controls!.update()

  if (gridHelper && scene) {
    scene.remove(gridHelper)
    gridHelper.dispose()
  }
  const gridSize = Math.max(maxDim * 3, 20)
  gridHelper = new THREE.GridHelper(gridSize, 20, 0x334155, 0x1e293b)
  gridHelper.position.y = -size.y / 2 - maxDim * 0.05
  scene!.add(gridHelper)
}

function initScene() {
  if (!container.value || !canvasEl.value) return
  if (initialized) return
  initialized = true

  scene = new THREE.Scene()
  scene.background = new THREE.Color('#0f172a')

  const { w, h } = getSize()
  camera = new THREE.PerspectiveCamera(45, w / h, 0.1, 100000)
  camera.position.set(60, 50, 80)

  renderer = new THREE.WebGLRenderer({ canvas: canvasEl.value, antialias: true })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
  renderer.setSize(w, h, false)
  renderer.outputColorSpace = THREE.SRGBColorSpace
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.1

  // 本地生成摄影棚环境反射，金属与宝石不依赖远程 HDR 资源。
  const room = new RoomEnvironment()
  const pmrem = new THREE.PMREMGenerator(renderer)
  try {
    environmentTarget = pmrem.fromScene(room, 0.04)
    scene.environment = environmentTarget.texture
  } finally {
    room.dispose()
    pmrem.dispose()
  }

  controls = new OrbitControls(camera, renderer.domElement)
  controls.enableDamping = true
  controls.dampingFactor = 0.08

  scene.add(new THREE.AmbientLight(0xffffff, 0.6))
  const dir1 = new THREE.DirectionalLight(0xffffff, 1.0)
  dir1.position.set(1, 2, 1.5)
  scene.add(dir1)
  const dir2 = new THREE.DirectionalLight(0xffffff, 0.4)
  dir2.position.set(-1.5, -1, -1)
  scene.add(dir2)

  const animate = () => {
    rafId = requestAnimationFrame(animate)
    controls?.update()
    renderer?.render(scene!, camera!)
  }
  animate()

  resizeObserver = new ResizeObserver(() => onResize())
  resizeObserver.observe(container.value)
  onResize()
}

async function loadModel() {
  if (!scene || !camera || !renderer) return
  const token = ++loadToken
  clearModel()
  if (!props.url) return

  isLoading.value = true
  try {
    const gltf = await loader.loadAsync(props.url)
    if (token !== loadToken || !scene) {
      // url 已切换或组件已卸载，释放迟到的结果
      disposeObject(gltf.scene)
      return
    }
    modelGroup = new THREE.Group()
    modelGroup.add(gltf.scene)
    scene.add(modelGroup)
    fitCameraToObject(modelGroup)
    onResize()
    renderer.render(scene, camera)
  } catch (e: any) {
    if (token !== loadToken) return
    console.error('[GlbViewer] GLB 加载失败:', e)
    emit('error', e?.message || 'GLB 模型加载失败，请重新生成')
  } finally {
    if (token === loadToken) isLoading.value = false
  }
}

onMounted(() => {
  initScene()
  loadModel()
})

watch(canvasEl, (el) => {
  if (el && !initialized) {
    initScene()
    loadModel()
  }
})

watch(() => props.url, () => loadModel())

onBeforeUnmount(() => {
  loadToken++
  cancelAnimationFrame(rafId)
  resizeObserver?.disconnect()
  controls?.dispose()
  clearModel()
  gridHelper?.dispose()
  gridHelper = null
  environmentTarget?.dispose()
  environmentTarget = null
  renderer?.dispose()
  renderer = null
  scene = null
  camera = null
  initialized = false
})
</script>

<template>
  <div ref="container" class="glb-viewer">
    <canvas ref="canvasEl" class="viewer-canvas"></canvas>
    <div v-if="isLoading" class="viewer-loading">
      <el-icon class="is-loading"><Loading /></el-icon>
      <span>模型加载中…</span>
    </div>
  </div>
</template>

<style scoped>
.glb-viewer {
  position: absolute;
  inset: 0;
  overflow: hidden;
  border-radius: 12px;
}
.viewer-canvas {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  display: block;
}
.viewer-loading {
  position: absolute;
  top: 16px;
  left: 16px;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 12px;
  border-radius: 8px;
  background: rgba(15, 23, 42, 0.8);
  color: #94a3b8;
  font-size: 13px;
  z-index: 10;
}
</style>
/**
 * 珠宝图片设计预设（前后端共享）。
 * 指令文案移植自 zhubao server/image-service.mjs 的 tools Map，精简为 8 个核心预设。
 * minRefs：该预设要求的最少参考图数量。
 */
export interface ImagePreset {
  id: string
  label: string
  instruction: string
  minRefs: number
}

export const IMAGE_PRESETS: ImagePreset[] = [
  { id: 'design', label: '自由设计', instruction: '根据用户要求设计首饰，呈现清晰的材质、镶嵌与结构细节。', minRefs: 0 },
  { id: 'refine', label: '产品精修', instruction: '精修参考图中的珠宝产品，保留款式和几何结构，改善金属质感、宝石火彩与摄影光线。', minRefs: 1 },
  { id: 'fusion', label: '多图融合', instruction: '按用户要求融合所有参考图的指定元素，生成一个连贯的珠宝设计。', minRefs: 2 },
  { id: 'setting', label: '裸石镶嵌', instruction: '围绕参考裸石设计珠宝镶嵌，保留裸石外形、颜色与切面；展示可信的金属托架和镶爪。', minRefs: 1 },
  { id: 'to-realistic', label: '线稿转写实', instruction: '把设计线稿转换为写实的珠宝产品图，保留原始设计结构。', minRefs: 1 },
  { id: 'to-lineart', label: '写实转线稿', instruction: '把写实图转换为清晰的珠宝设计线稿，保留原始设计结构。', minRefs: 1 },
  { id: 'to-3d-render', label: '图像立体化', instruction: '把参考图中的平面首饰设计转换为具有明确体积、透视、金属反射、宝石切面和可信镶嵌结构的三维渲染效果图，保留原图主体与设计特征。这是立体效果图片，不是网格模型。', minRefs: 1 },
  { id: 'wearing', label: '佩戴/场景', instruction: '按指定场景制作首饰展示或佩戴效果图，保留参考首饰的款式和材质。', minRefs: 1 },
]

export function findImagePreset(id: string): ImagePreset | undefined {
  return IMAGE_PRESETS.find((p) => p.id === id)
}

/** 组装出图提示词（移植 zhubao buildPrompt 的画幅/清晰度约定）。 */
export function buildImagePrompt(preset: ImagePreset, description: string, aspectRatio?: string, imageSize?: string): string {
  return `${preset.instruction}\n用户需求：${description}\n画幅比例：${aspectRatio || '自动'}。请求清晰度：${imageSize || '模型默认'}。实际像素尺寸以模型输出为准。不要添加水印或无关文字。`
}
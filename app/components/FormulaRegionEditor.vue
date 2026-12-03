<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { RecognitionRegion } from '#shared/schemas/recognition-batch'
import {
  clampRegion,
  regionFromPoints,
  rotatedSize,
  sourcePoint,
  type ImagePoint,
} from '#shared/recognition-regions'

const props = defineProps<{
  fileId?: string
  src: string
  width: number
  height: number
  modelValue: RecognitionRegion[]
  disabled?: boolean
}>()
const emit = defineEmits<{ 'update:modelValue': [regions: RecognitionRegion[]] }>()
const canvas = ref<SVGSVGElement>()
const loaded = ref(false)
const loadFailed = ref(false)
const reload = ref(0)
const detecting = ref(false)
const blocked = computed(() => !!props.disabled || !loaded.value || detecting.value)

function applyDetection(regions: RecognitionRegion[]) {
  cancelDrag()
  selected.value = regions.length ? 0 : -1
  adding.value = !regions.length
  emit('update:modelValue', regions)
}

const selected = ref(-1)
const adding = ref(true)
const rotation = ref(0)
const preview = ref<RecognitionRegion>()
let drag:
  | {
      action: 'draw' | 'move' | 'resize'
      start: ImagePoint
      original?: RecognitionRegion
      index: number
    }
  | undefined

const size = computed(() => rotatedSize(props.width, props.height, rotation.value))
const transform = computed(
  () =>
    [
      '',
      'translate(' + props.height + ',0) rotate(90)',
      'translate(' + props.width + ',' + props.height + ') rotate(180)',
      'translate(0,' + props.width + ') rotate(270)',
    ][rotation.value],
)
const active = computed(() => props.modelValue[selected.value])
const handleSize = computed(() => Math.max(props.width, props.height) / 25)

watch(
  () => props.src,
  () => {
    loaded.value = false
    loadFailed.value = false
    selected.value = -1
    adding.value = true
    rotation.value = 0
    drag = undefined
    preview.value = undefined
  },
)

function imageLoaded() {
  loaded.value = true
  loadFailed.value = false
}

function imageFailed() {
  loaded.value = false
  loadFailed.value = true
}

function retryImage() {
  loadFailed.value = false
  loaded.value = false
  reload.value++
}

function point(event: PointerEvent): ImagePoint {
  const bounds = canvas.value!.getBoundingClientRect()
  const matrix = canvas.value?.getScreenCTM?.()

  if (matrix) {
    const point = canvas.value!.createSVGPoint()

    point.x = event.clientX
    point.y = event.clientY

    const view = point.matrixTransform(matrix.inverse())
    const source = sourcePoint(view, props.width, props.height, rotation.value)

    return {
      x: Math.max(0, Math.min(props.width, source.x)),
      y: Math.max(0, Math.min(props.height, source.y)),
    }
  }

  const displayed = {
    x: ((event.clientX - bounds.left) / bounds.width) * size.value.width,
    y: ((event.clientY - bounds.top) / bounds.height) * size.value.height,
  }
  const source = sourcePoint(displayed, props.width, props.height, rotation.value)

  return {
    x: Math.max(0, Math.min(props.width, source.x)),
    y: Math.max(0, Math.min(props.height, source.y)),
  }
}

function begin(event: PointerEvent, index = -1, action: 'draw' | 'move' | 'resize' = 'draw') {
  if (
    blocked.value ||
    event.button !== 0 ||
    (action === 'draw' && (!adding.value || props.modelValue.length >= 20))
  )
    return
  event.preventDefault()
  canvas.value?.setPointerCapture?.(event.pointerId)
  selected.value = index
  drag = { action, start: point(event), index, original: props.modelValue[index] }
  if (action !== 'draw') adding.value = false
}

function move(event: PointerEvent) {
  if (!drag || blocked.value) return

  const end = point(event)

  if (drag.action === 'draw') {
    preview.value = regionFromPoints(drag.start, end, props.width, props.height)
    return
  }

  const original = drag.original!
  const dx = end.x - drag.start.x
  const dy = end.y - drag.start.y
  const region =
    drag.action === 'resize'
      ? clampRegion(
          { ...original, width: original.width + dx, height: original.height + dy },
          props.width,
          props.height,
        )
      : {
          ...original,
          x: Math.round(Math.max(0, Math.min(props.width - original.width, original.x + dx))),
          y: Math.round(Math.max(0, Math.min(props.height - original.height, original.y + dy))),
        }

  replace(drag.index, region)
}

function end(event: PointerEvent) {
  if (!drag) return
  move(event)
  if (
    drag.action === 'draw' &&
    preview.value &&
    preview.value.width >= 3 &&
    preview.value.height >= 3
  ) {
    emit('update:modelValue', [...props.modelValue, preview.value])
    selected.value = props.modelValue.length
    adding.value = false
  }
  preview.value = undefined
  drag = undefined
  if (canvas.value?.hasPointerCapture?.(event.pointerId))
    canvas.value.releasePointerCapture(event.pointerId)
}

function addRegion() {
  adding.value = true
  selected.value = -1
}

function selectRegion(index: number) {
  selected.value = index
  adding.value = false
}

function cancelDrag() {
  drag = undefined
  preview.value = undefined
}

function replace(index: number, region: RecognitionRegion) {
  emit(
    'update:modelValue',
    props.modelValue.map((value, i) => (i === index ? region : value)),
  )
}

function remove(index: number) {
  emit(
    'update:modelValue',
    props.modelValue.filter((_, i) => i !== index),
  )
  selected.value = -1
  adding.value = true
}

function reorder(index: number, delta: number) {
  const target = index + delta

  if (target < 0 || target >= props.modelValue.length) return

  const rows = [...props.modelValue]

  ;[rows[index], rows[target]] = [rows[target]!, rows[index]!]
  selected.value = target
  emit('update:modelValue', rows)
}

function adjust(field: keyof RecognitionRegion, event: Event) {
  if (!active.value || blocked.value) return

  const value = Number((event.target as HTMLInputElement).value)

  if (Number.isFinite(value))
    replace(
      selected.value,
      clampRegion({ ...active.value, [field]: value }, props.width, props.height),
    )
}

function keyboard(event: KeyboardEvent) {
  if (!active.value || blocked.value) return

  const offsets: Record<string, [number, number]> = {
    ArrowLeft: [-1, 0],
    ArrowRight: [1, 0],
    ArrowUp: [0, -1],
    ArrowDown: [0, 1],
  }

  if (event.key === 'Delete' || event.key === 'Backspace') {
    event.preventDefault()
    remove(selected.value)
    return
  }

  const offset = offsets[event.key]

  if (!offset) return
  event.preventDefault()

  const step = event.shiftKey ? 10 : 1
  const origin = sourcePoint({ x: 0, y: 0 }, props.width, props.height, rotation.value)
  const direction = sourcePoint(
    { x: offset[0], y: offset[1] },
    props.width,
    props.height,
    rotation.value,
  )
  const dx = direction.x - origin.x
  const dy = direction.y - origin.y

  replace(
    selected.value,
    clampRegion(
      {
        ...active.value,
        x: Math.max(0, Math.min(props.width - active.value.width, active.value.x + dx * step)),
        y: Math.max(0, Math.min(props.height - active.value.height, active.value.y + dy * step)),
      },
      props.width,
      props.height,
    ),
  )
}
</script>

<template>
  <section class="region-editor" aria-label="选择公式区域">
    <div class="editor-toolbar">
      <FormulaRegionDetection
        v-if="fileId"
        :file-id="fileId"
        :width="width"
        :height="height"
        :disabled="disabled"
        @apply="applyDetection"
        @busy="detecting = $event"
      />
      <button
        type="button"
        class="button button-white"
        :disabled="blocked || modelValue.length >= 20"
        :aria-pressed="adding"
        @click="addRegion"
      >
        添加区域
      </button>
      <button
        type="button"
        class="button button-white"
        :disabled="blocked"
        @click="rotation = (rotation + 1) % 4"
      >
        旋转视图
      </button>
      <span>{{ modelValue.length }}/20</span>
    </div>
    <p class="editor-hint">
      {{ adding ? '在图片上拖动，框出一个公式。' : '拖动选中区域调整位置，拖动圆点调整大小。' }}
    </p>
    <p v-if="loadFailed" class="error-text" role="alert">
      图片加载失败，请重新连接后重试。
      <button type="button" class="text-button" @click="retryImage">重新加载图片</button>
    </p>
    <p v-else-if="!loaded" role="status" class="editor-hint">正在读取原图…</p>
    <svg
      ref="canvas"
      class="region-canvas"
      :viewBox="'0 0 ' + size.width + ' ' + size.height"
      tabindex="0"
      aria-label="公式区域画布，选中区域后可用方向键微调"
      @pointerdown="begin($event)"
      @pointermove="move"
      @pointerup="end"
      @pointercancel="cancelDrag"
      @keydown="keyboard"
    >
      <g :transform="transform">
        <image
          :key="reload"
          :href="src"
          :width="width"
          :height="height"
          @load="imageLoaded"
          @error="imageFailed"
        />
        <g v-for="(region, index) in modelValue" :key="index">
          <rect
            :x="region.x"
            :y="region.y"
            :width="region.width"
            :height="region.height"
            class="region-outline"
            :class="{ active: index === selected }"
            @pointerdown.stop="begin($event, adding ? -1 : index, adding ? 'draw' : 'move')"
          />
          <text
            :x="region.x + handleSize / 3"
            :y="region.y + handleSize"
            :font-size="handleSize"
            class="region-number"
            pointer-events="none"
          >
            {{ index + 1 }}
          </text>
          <circle
            v-if="index === selected"
            :cx="region.x + region.width"
            :cy="region.y + region.height"
            :r="handleSize / 2"
            class="resize-handle"
            @pointerdown.stop="begin($event, index, 'resize')"
          />
        </g>
        <rect v-if="preview" v-bind="preview" class="region-outline active" pointer-events="none" />
      </g>
    </svg>
    <div v-if="active" class="region-fields">
      <label v-for="field in ['x', 'y', 'width', 'height'] as const" :key="field">
        {{ { x: '左', y: '上', width: '宽', height: '高' }[field] }}
        <input
          type="number"
          :aria-label="'区域' + (selected + 1) + field"
          :value="active[field]"
          :min="field === 'width' || field === 'height' ? 1 : 0"
          :disabled="blocked"
          @change="adjust(field, $event)"
        />
      </label>
    </div>
    <ol class="region-list">
      <li v-for="(_, index) in modelValue" :key="index" :class="{ selected: selected === index }">
        <button type="button" class="text-button" :disabled="blocked" @click="selectRegion(index)">
          区域 {{ index + 1 }}
        </button>
        <div>
          <button
            type="button"
            class="text-button"
            :aria-label="'上移区域' + (index + 1)"
            :disabled="blocked || index === 0"
            @click="reorder(index, -1)"
          >
            上移
          </button>
          <button
            type="button"
            class="text-button"
            :aria-label="'下移区域' + (index + 1)"
            :disabled="blocked || index === modelValue.length - 1"
            @click="reorder(index, 1)"
          >
            下移
          </button>
          <button
            type="button"
            class="text-button"
            :aria-label="'删除区域' + (index + 1)"
            :disabled="blocked"
            @click="remove(index)"
          >
            删除
          </button>
        </div>
      </li>
    </ol>
  </section>
</template>

<style scoped>
.region-editor {
  min-width: 0;
}
.editor-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.editor-toolbar :deep(.button) {
  min-width: 0;
  padding-inline: 8px;
  white-space: nowrap;
  font-size: 12px;
}
.editor-toolbar span {
  margin-left: auto;
  color: var(--color-text-secondary);
  font-size: 13px;
}
.editor-hint {
  margin: 12px 0;
  font-size: 13px;
  line-height: 1.8;
  color: var(--color-text-secondary);
}
.region-canvas {
  display: block;
  width: 100%;
  max-height: 65vh;
  background: #f1f1f6;
  border: 1px solid var(--color-border);
  border-radius: 12px;
  touch-action: none;
}
.region-outline {
  fill: #7452ff10;
  stroke: #7452ff;
  stroke-width: 2;
  vector-effect: non-scaling-stroke;
  cursor: move;
}
.region-outline.active {
  fill: #7452ff24;
  stroke-width: 3;
}
.region-number {
  fill: #5126ca;
  paint-order: stroke;
  stroke: white;
  stroke-width: 2;
}
.resize-handle {
  fill: #7452ff;
  stroke: white;
  stroke-width: 2;
  vector-effect: non-scaling-stroke;
  cursor: nwse-resize;
}
.region-fields {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
  margin-top: 12px;
}
.region-fields label {
  display: grid;
  gap: 4px;
  font-size: 12px;
}
.region-fields input {
  min-width: 0;
  width: 100%;
  min-height: 44px;
  border: 1px solid var(--color-border);
  border-radius: 8px;
  padding: 6px;
}
.region-list {
  padding: 0;
  list-style: none;
  margin: 12px 0 0;
}
.region-list li {
  display: flex;
  justify-content: space-between;
  align-items: center;
  border-bottom: 1px solid var(--color-border);
  gap: 4px;
}
.region-list .selected {
  background: var(--color-primary-soft);
  border-radius: 8px;
}
.region-list button {
  min-height: 44px;
  padding: 8px;
  font-size: 12px;
}
</style>

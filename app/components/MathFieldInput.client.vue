<script setup lang="ts">
import 'mathlive/fonts.css'
import { ref, onMounted, onScopeDispose, watch } from 'vue'

const model = defineModel<string>({ required: true })
const props = defineProps<{ disabled?: boolean }>()

interface VisualMathField extends HTMLElement {
  value: string
  readOnly: boolean
  mathVirtualKeyboardPolicy: string
  setValue(value: string, options?: { silenceNotifications: boolean }): void
}

const host = ref<HTMLDivElement>()
let field: VisualMathField | undefined
let disposed = false

onMounted(async () => {
  await import('mathlive')
  if (disposed || !host.value) return

  const constructor = customElements.get('math-field') as typeof HTMLElement & {
    fontsDirectory: string | null
    soundsDirectory: string | null
    locale: string
    strings: Record<string, Record<string, string>>
  }

  constructor.fontsDirectory = null
  constructor.soundsDirectory = null
  constructor.locale = 'zh-cn'
  // MathLive's bundled Chinese dictionary omits the newer insertion submenu.
  constructor.strings = {
    'zh-cn': {
      'menu.insert': '插入',
      'menu.insert.abs': '绝对值',
      'menu.insert.nth-root': 'n次方根',
      'menu.insert.log-base': '以a为底的对数',
      'menu.insert.heading-calculus': '微积分',
      'menu.insert.derivative': '导数',
      'menu.insert.nth-derivative': 'n阶导数',
      'menu.insert.integral': '积分',
      'menu.insert.sum': '求和',
      'menu.insert.product': '连乘',
      'menu.insert.heading-complex-numbers': '复数',
      'menu.insert.modulus': '模',
      'menu.insert.argument': '辐角',
      'menu.insert.real-part': '实部',
      'menu.insert.imaginary-part': '虚部',
      'menu.insert.conjugate': '共轭',
    },
  }
  field = document.createElement('math-field') as VisualMathField
  field.setAttribute('aria-label', '可视化公式编辑器')
  field.mathVirtualKeyboardPolicy = 'manual'
  field.readOnly = !!props.disabled
  field.value = model.value
  field.addEventListener('input', () => {
    if (field) model.value = field.value
  })
  host.value.append(field)
})

watch(model, (value) => {
  if (field && field.value !== value) field.setValue(value, { silenceNotifications: true })
})
watch(
  () => props.disabled,
  (value) => {
    if (field) field.readOnly = !!value
  },
)
onScopeDispose(() => {
  disposed = true
  field?.remove()
})
</script>
<template><div ref="host" class="visual-math-field" /></template>
<style scoped>
.visual-math-field {
  min-width: 0;
  width: 100%;
}
.visual-math-field :deep(math-field) {
  display: block;
  width: 100%;
  min-height: 54px;
  padding: 10px;
  border: 1px solid var(--color-border);
  border-radius: 10px;
  font-size: 20px;
  background: white;
  color: var(--color-text);
}
</style>

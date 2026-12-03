<script setup lang="ts">
import katex from 'katex'
import { ref, onMounted, watch, nextTick } from 'vue'
import { chatSegments } from '#shared/math-content'
import { legacyMathSegments } from '#shared/legacy-math'
import { formulaRenderOptions } from '#shared/formula-validation'
import { mathEditorText } from '~/utils/math-editor'

const model = defineModel<string>({ required: true })
const props = withDefaults(
  defineProps<{
    disabled?: boolean
    readonly?: boolean
    placeholder?: string
    maxlength?: number | string
    rows?: number | string
    required?: boolean
    mathOnly?: boolean
    hideInsert?: boolean
    legacyMath?: boolean
  }>(),
  { maxlength: 6000, rows: 2 },
)
const editor = ref<HTMLDivElement>()
const open = ref(false),
  formula = ref('')
let chosen: HTMLElement | undefined
const composing = ref(false)
let updating = false
const segments = (value: string) =>
  props.legacyMath ? legacyMathSegments(value) : chatSegments(value)

function render(value = model.value) {
  const root = editor.value

  if (!root) return

  const fragment = document.createDocumentFragment()

  for (const part of segments(value)) {
    if (part.kind !== 'math') {
      fragment.append(
        document.createTextNode(
          part.kind === 'code'
            ? '```' + (part.language ?? '') + '\n' + part.content + '\n```'
            : part.content,
        ),
      )
      continue
    }

    const token = document.createElement('span')
    const delimiter = part.display ? '$$' : '$'

    token.dataset.mathSource = delimiter + part.content + delimiter
    token.dataset.latex = part.content
    token.contentEditable = 'false'
    token.tabIndex = 0
    token.className = 'math-token'
    token.setAttribute('role', 'button')
    token.setAttribute('aria-label', '编辑公式')
    try {
      token.innerHTML = katex.renderToString(part.content, {
        ...formulaRenderOptions,
        displayMode: false,
        output: 'htmlAndMathml',
      })
    } catch {
      token.textContent = '未完成的公式'
    }
    fragment.append(token)
  }
  root.replaceChildren(fragment)
}

function offset() {
  const selection = window.getSelection()

  if (!editor.value || !selection?.rangeCount || !editor.value.contains(selection.anchorNode))
    return 0

  const range = selection.getRangeAt(0).cloneRange()

  range.selectNodeContents(editor.value)
  range.setEnd(selection.anchorNode!, selection.anchorOffset)
  return mathEditorText(range.cloneContents()).length
}

function restore(position: number) {
  const root = editor.value

  if (!root) return

  const range = document.createRange()
  let remaining = position

  for (const node of root.childNodes) {
    const length = mathEditorText(node).length

    if (remaining <= length) {
      if (node.nodeType === 3) range.setStart(node, remaining)
      else if (remaining === 0) range.setStartBefore(node)
      else range.setStartAfter(node)
      range.collapse(true)
      window.getSelection()?.removeAllRanges()
      window.getSelection()?.addRange(range)
      return
    }
    remaining -= length
  }
  range.selectNodeContents(root)
  range.collapse(false)
  window.getSelection()?.removeAllRanges()
  window.getSelection()?.addRange(range)
}

function input() {
  if (composing.value || !editor.value || props.disabled || props.readonly) return

  const caret = offset()

  updating = true

  const value = mathEditorText(editor.value).slice(0, Number(props.maxlength))

  model.value = value

  // A complete pasted/typed expression becomes a formula without interrupting Chinese composition.
  const formulas = segments(value)
    .filter((part) => part.kind === 'math')
    .map((part) => part.content)
  const visible = Array.from(
    editor.value.querySelectorAll<HTMLElement>('[data-latex]'),
    (token) => token.dataset.latex,
  )

  if (JSON.stringify(formulas) !== JSON.stringify(visible)) {
    render(value)
    restore(caret)
  }
  void nextTick(() => {
    updating = false
  })
}

function paste(event: ClipboardEvent) {
  event.preventDefault()

  const selection = window.getSelection()

  if (!selection?.rangeCount) return

  const range = selection.getRangeAt(0)

  range.deleteContents()

  const text = document.createTextNode(event.clipboardData?.getData('text/plain') ?? '')

  range.insertNode(text)
  range.setStartAfter(text)
  range.collapse(true)
  selection.removeAllRanges()
  selection.addRange(range)
  input()
}

function endComposition() {
  composing.value = false
  input()
}

function edit(event?: Event) {
  if (props.disabled || props.readonly) return
  chosen =
    (event?.target as Element | undefined)?.closest<HTMLElement>('[data-math-source]') ?? undefined
  formula.value = chosen?.dataset.latex ?? ''
  open.value = true
}

function saveFormula() {
  if (!formula.value.trim() || !editor.value) return

  const source = '$' + formula.value.trim() + '$'

  if (chosen?.isConnected) chosen.dataset.mathSource = source
  else editor.value.append(document.createTextNode(source))

  const value = mathEditorText(editor.value).slice(0, Number(props.maxlength))

  model.value = value
  open.value = false
  render(value)
}

watch(
  model,
  () => {
    if (!updating && !props.mathOnly) render()
  },
  { flush: 'post' },
)
onMounted(() => render())
defineExpose({
  insertFormula: () => edit(),
  get element() {
    return editor.value
  },
  focus: () => editor.value?.focus(),
})
</script>
<template>
  <div class="math-text-editor">
    <ClientOnly v-if="mathOnly">
      <MathFieldInput v-model="model" :disabled="disabled || readonly" />
    </ClientOnly>
    <template v-else>
      <div
        ref="editor"
        class="math-text-input"
        role="textbox"
        aria-multiline="true"
        :aria-label="($attrs['aria-label'] as string) || placeholder || '文字与公式输入'"
        :aria-disabled="disabled"
        :aria-readonly="readonly"
        :contenteditable="!disabled && !readonly"
        :data-placeholder="placeholder"
        :style="{ minHeight: Number(rows) * 24 + 'px' }"
        @input="input"
        @paste="paste"
        @compositionstart="composing = true"
        @compositionend="endComposition"
        @click.stop.prevent="
          ($event.target as Element).closest('[data-math-source]') && edit($event)
        "
        @keydown.enter="
          ($event.target as Element).closest('[data-math-source]') &&
          (edit($event), $event.preventDefault())
        "
      />
      <button
        v-if="!disabled && !readonly && !hideInsert"
        type="button"
        class="text-button insert-math"
        @click="edit()"
      >
        插入公式
      </button>
      <AppModal :open="open" title="编辑公式" @close="open = false" @keydown.stop>
        <ClientOnly v-if="open"><MathFieldInput v-model="formula" /></ClientOnly>
        <button
          type="button"
          class="button button-primary button-block math-save"
          :disabled="!formula.trim()"
          @click="saveFormula"
        >
          保存公式
        </button>
      </AppModal>
    </template>
  </div>
</template>
<style scoped>
.math-text-editor {
  min-width: 0;
  width: 100%;
  box-sizing: border-box;
}
.math-text-input {
  min-width: 0;
  max-height: 320px;
  overflow: auto;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  outline: none;
  line-height: 1.75;
}
.math-text-input:empty::before {
  content: attr(data-placeholder);
  color: var(--color-muted);
  pointer-events: none;
}
.math-text-input :deep(.math-token) {
  display: inline-block;
  vertical-align: middle;
  max-width: 100%;
  overflow-x: auto;
  cursor: pointer;
  padding: 2px 4px;
  border-radius: 5px;
}
.math-text-input :deep(.math-token:focus) {
  outline: 2px solid var(--color-primary);
}
.insert-math {
  display: block;
  margin-left: auto;
  min-height: 28px;
  font-size: 12px;
}
.math-save {
  margin-top: 18px;
}
</style>

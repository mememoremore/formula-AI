<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue'
import katex from 'katex'
import { formulaRenderOptions, formulaSyntaxFeedback } from '#shared/formula-validation'
import { learningMathTokens, learningMathText, wrapLearningFormula } from '~/utils/learning-math'

const model = defineModel<string>({ required: true })
const props = defineProps<{
  label: string
  placeholder: string
  maxlength: number
  disabled: boolean
  currentLatex?: string
}>()

const id = useId()
const field = ref<HTMLDivElement>()
const editor = ref<HTMLDivElement>()
const trigger = ref<HTMLButtonElement>()
const sourceField = ref<HTMLInputElement>()
const menuOpen = ref(false)
const modalOpen = ref(false)
const latex = ref('')
const { showToast } = useToast()
const { showToast: showModalToast } = useToast(id)
let remembered: { start: number; end: number } | undefined
let composing = false

const symbols = [
  { name: '插入分式', label: 'a/b', text: '\\frac{}{}', caret: 6 },
  { name: '插入根号', label: '√', text: '\\sqrt{}', caret: 6 },
  { name: '插入平方', label: 'x²', text: '^2', caret: 2 },
  { name: '插入圆周率', label: 'π', text: '\\pi ', caret: 4 },
] as const

const customSource = computed(() => wrapLearningFormula(latex.value))
const currentSource = computed(() => wrapLearningFormula(props.currentLatex ?? ''))
const invalidFormula = computed(
  () =>
    !!latex.value.trim() && (!customSource.value || !!formulaSyntaxFeedback(latex.value.trim())),
)

function appendText(fragment: DocumentFragment, text: string) {
  for (const [index, line] of text.split('\n').entries()) {
    if (index > 0) fragment.append(document.createElement('br'))
    if (line) fragment.append(line)
  }
}

function render(value: string) {
  const root = editor.value

  if (!root) return

  const fragment = document.createDocumentFragment()
  let offset = 0

  for (const token of learningMathTokens(value)) {
    appendText(fragment, value.slice(offset, token.start))

    const math = document.createElement('span')

    math.contentEditable = 'false'
    math.className = 'learning-math-token'
    math.dataset.mathSource = token.source
    try {
      katex.render(token.latex, math, { ...formulaRenderOptions, strict: 'ignore' })
      fragment.append(math)
    } catch {
      appendText(fragment, token.source)
    }

    offset = token.start + token.source.length
  }
  appendText(fragment, value.slice(offset))

  if (value.endsWith('\n')) {
    // Chromium collapses a lone trailing line break when typing on the next line.
    const trailing = document.createElement('br')

    trailing.dataset.trailingBreak = ''
    fragment.append(trailing)
  }
  root.replaceChildren(fragment)
}

function readSelection() {
  const root = editor.value
  const selection = window.getSelection()

  if (!root || !selection?.rangeCount) return

  const range = selection.getRangeAt(0)

  if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) return

  const prefix = document.createRange()

  prefix.selectNodeContents(root)
  prefix.setEnd(range.startContainer, range.startOffset)

  const start = learningMathText(prefix.cloneContents()).length

  prefix.setEnd(range.endContainer, range.endOffset)

  return { start, end: learningMathText(prefix.cloneContents()).length }
}

function rememberSelection() {
  remembered = readSelection() ?? remembered
}

function placeCaret(position: number) {
  const root = editor.value
  const selection = window.getSelection()

  if (!root || !selection) return

  const range = document.createRange()

  range.selectNodeContents(root)
  range.collapse(false)

  let remaining = position

  for (const node of root.childNodes) {
    const length = learningMathText(node).length

    if (remaining <= length) {
      if (node.nodeType === Node.TEXT_NODE) range.setStart(node, remaining)
      else if (remaining === 0) range.setStartBefore(node)
      else range.setStartAfter(node)
      range.collapse(true)
      break
    }

    remaining -= length
  }

  root.focus()
  selection.removeAllRanges()
  selection.addRange(range)
  rememberSelection()
}

function applyAtCaret(source: string) {
  if (!source || props.disabled) return false

  const value = model.value
  const { start, end } = remembered ?? { start: value.length, end: value.length }
  const next = value.slice(0, start) + source + value.slice(end)

  if (next.length > props.maxlength) {
    const notify = modalOpen.value ? showModalToast : showToast

    notify(props.label + '最多可输入 ' + props.maxlength + ' 字')
    return false
  }

  const position = start + source.length

  model.value = next
  render(next)

  if (modalOpen.value) void closeModal(position)
  else placeCaret(position)

  return true
}

function onInput(event?: InputEvent) {
  const root = editor.value

  if (!root || props.disabled || composing || event?.isComposing) return

  const empty = root.childNodes.length === 1 && root.firstChild?.nodeName === 'BR'
  const value = empty ? '' : learningMathText(root)
  const position = readSelection()?.start ?? value.length

  if (value.length > props.maxlength) {
    render(model.value)
    placeCaret(Math.min(position, model.value.length))
    return
  }

  model.value = value
  rememberSelection()
}

function finishComposition() {
  composing = false
  onInput()
}

function onBeforeInput(event: InputEvent) {
  if (event.inputType !== 'insertParagraph' && event.inputType !== 'insertLineBreak') return

  event.preventDefault()
  rememberSelection()
  applyAtCaret('\n')
}

function paste(event: ClipboardEvent) {
  rememberSelection()
  applyAtCaret(event.clipboardData?.getData('text/plain') ?? '')
}

function finishEditing() {
  rememberSelection()

  if (!composing && editor.value && learningMathTokens(model.value).length) render(model.value)
}

function copy(event: ClipboardEvent) {
  const selection = readSelection()

  if (!event.clipboardData || !selection || selection.start === selection.end) return

  event.preventDefault()
  event.clipboardData.setData('text/plain', model.value.slice(selection.start, selection.end))

  if (event.type === 'cut' && !props.disabled) {
    const next = model.value.slice(0, selection.start) + model.value.slice(selection.end)

    model.value = next
    render(next)
    placeCaret(selection.start)
  }
}

function closeMenu() {
  if (!menuOpen.value) return

  menuOpen.value = false
  trigger.value?.focus()
}

function closeOnOutside(event: PointerEvent) {
  if (event.target instanceof Node && !field.value?.contains(event.target)) menuOpen.value = false
}

function closeOnFocusOut(event: FocusEvent) {
  if (event.relatedTarget instanceof Node && !field.value?.contains(event.relatedTarget))
    menuOpen.value = false
}

function insertCurrent() {
  menuOpen.value = false
  if (!applyAtCaret(currentSource.value)) trigger.value?.focus()
}

async function openModal() {
  menuOpen.value = false
  latex.value = ''
  modalOpen.value = true
  await nextTick()
  sourceField.value?.focus()
}

async function closeModal(position?: number) {
  modalOpen.value = false
  await nextTick()
  if (position === undefined) trigger.value?.focus()
  else placeCaret(position)
}

function insertSymbol(symbol: (typeof symbols)[number]) {
  const input = sourceField.value

  if (!input) return

  const start = input.selectionStart ?? latex.value.length
  const end = input.selectionEnd ?? start
  const next = latex.value.slice(0, start) + symbol.text + latex.value.slice(end)

  if (next.length > 500) return

  latex.value = next
  input.focus()
  void nextTick(() => input.setSelectionRange(start + symbol.caret, start + symbol.caret))
}

function saveFormula() {
  if (!invalidFormula.value) applyAtCaret(customSource.value)
}

watch(model, (value) => {
  const root = editor.value

  if (!root || value === learningMathText(root)) return

  remembered = undefined
  render(value)
})

onMounted(() => {
  render(model.value)
  document.addEventListener('pointerdown', closeOnOutside)
})
onBeforeUnmount(() => document.removeEventListener('pointerdown', closeOnOutside))
</script>

<template>
  <div
    ref="field"
    class="learning-math-field"
    @focusout="closeOnFocusOut"
    @keydown.esc.stop="closeMenu"
  >
    <span :id="id + '-label'" class="field-label">{{ label }}</span>
    <div class="note-box">
      <div
        ref="editor"
        class="note-editor"
        role="textbox"
        aria-multiline="true"
        :aria-labelledby="id + '-label'"
        :aria-disabled="disabled"
        :contenteditable="!disabled"
        :data-placeholder="placeholder"
        @beforeinput="onBeforeInput"
        @input="onInput"
        @blur="finishEditing"
        @paste.prevent="paste"
        @drop.prevent
        @copy="copy"
        @cut="copy"
        @compositionstart="composing = true"
        @compositionend="finishComposition"
      />
      <button
        ref="trigger"
        type="button"
        class="text-button note-insert"
        :aria-expanded="menuOpen"
        :aria-controls="id + '-options'"
        :disabled="disabled"
        @pointerdown="rememberSelection"
        @click="menuOpen = !menuOpen"
      >
        插入公式
      </button>
      <div v-show="menuOpen" :id="id + '-options'" class="note-options">
        <button type="button" :disabled="disabled || !currentSource" @click="insertCurrent">
          插入当前公式
        </button>
        <button type="button" aria-haspopup="dialog" :disabled="disabled" @click="openModal">
          输入新公式
        </button>
      </div>
    </div>
  </div>

  <AppModal :open="modalOpen" title="编辑公式" :close-icon-size="20" @close="closeModal()">
    <div class="formula-editor">
      <div class="formula-live-preview" aria-label="公式预览">
        <MathFormula v-if="latex.trim() && !invalidFormula" :latex="latex.trim()" />
        <span v-else>{{ invalidFormula ? '请补全公式' : '公式预览' }}</span>
      </div>
      <label :for="id + '-source'" class="formula-label">LaTeX</label>
      <input
        :id="id + '-source'"
        ref="sourceField"
        v-model="latex"
        class="input formula-source"
        type="text"
        maxlength="500"
        placeholder="\frac{a}{b}"
        autocomplete="off"
        spellcheck="false"
        :disabled="disabled"
        @keydown.enter.prevent.stop="saveFormula"
      />
      <div class="formula-symbols" aria-label="常用公式符号">
        <button
          v-for="symbol in symbols"
          :key="symbol.name"
          type="button"
          class="button button-white"
          :aria-label="symbol.name"
          :disabled="disabled"
          @click="insertSymbol(symbol)"
        >
          {{ symbol.label }}
        </button>
      </div>
      <button
        type="button"
        class="button button-primary"
        :disabled="disabled || !customSource || invalidFormula"
        @click="saveFormula"
      >
        保存公式
      </button>
    </div>
    <AppToast :scope="id" />
  </AppModal>
</template>

<style scoped>
.learning-math-field {
  min-width: 0;
}
.note-box {
  position: relative;
  display: grid;
  min-width: 0;
  padding: 9px 11px 0;
  border: 1px solid var(--color-border);
  border-radius: 13px;
  background: var(--color-surface);
}
.note-box:focus-within {
  background: #fdfcff;
}
.note-editor {
  min-width: 0;
  min-height: 44px;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  font-size: 12px;
  line-height: 1.7;
}
.note-editor:focus {
  outline: none;
}
.note-editor:empty::before {
  color: var(--color-muted);
  content: attr(data-placeholder);
  pointer-events: none;
}
.note-editor :deep(.learning-math-token) {
  display: inline-block;
  max-width: 100%;
  vertical-align: baseline;
  overflow-x: auto;
}
.note-insert {
  justify-self: end;
  min-height: 44px;
  padding-inline: 4px;
  font-size: 12px;
}
.note-options {
  position: absolute;
  z-index: 5;
  inset-inline-end: 5px;
  top: calc(100% - 3px);
  display: grid;
  min-width: 145px;
  padding: 4px;
  border: 1px solid var(--color-border);
  border-radius: 11px;
  background: var(--color-surface);
  box-shadow: var(--shadow-card);
}
.note-options button {
  min-height: 44px;
  padding: 6px 9px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--color-text);
  font-size: 13px;
  text-align: start;
}
.note-options button:not(:disabled):is(:hover, :focus-visible) {
  background: var(--color-primary-soft);
  color: var(--color-primary);
}
.formula-editor {
  display: grid;
  gap: 8px;
}
.formula-live-preview {
  display: grid;
  align-items: center;
  min-width: 0;
  min-height: 64px;
  padding: 4px 8px;
  border-radius: 10px;
  background: rgb(250, 248, 253);
  color: var(--color-text-secondary);
  font-size: 13px;
  text-align: center;
}
.formula-label {
  color: var(--color-text-secondary);
  font-size: 12px;
}
.formula-source {
  font:
    16px Consolas,
    monospace;
}
.formula-symbols {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 6px;
}
.formula-symbols .button {
  min-height: 44px;
  padding: 0 4px;
  border-radius: 8px;
}
</style>

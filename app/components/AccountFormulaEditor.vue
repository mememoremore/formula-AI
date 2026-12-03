<script setup lang="ts">
import { z } from 'zod'
import { useEditorDraft } from '~/composables/useEditorDraft'
import { useAccountQueryOwner } from '~/composables/useAccountQueryOwner'
import { displayFormulaTitle } from '#shared/formula-title'
import type { SavedFormula } from '#shared/types/workspace'
import { workspaceFeedback } from '~/utils/workspace-feedback'
import { formulaDraftFeedback, formulaDraftChanged } from '~/utils/formula-editor'

const accountFetch = useAccountFetch()
const mutation = useFormulaEditMutation()
const saving = mutation.busy
const props = defineProps<{ open: boolean; formula: SavedFormula }>()
const emit = defineEmits<{
  close: []
  saved: [formula: SavedFormula]
  reloaded: [formula: SavedFormula]
}>()
const title = ref(''),
  latex = ref(''),
  expectedVersionId = ref(''),
  expectedTitle = ref('')
const original = ref({ title: '', latex: '' })
const operation = ref<'reload' | null>(null)
const busy = computed(() => saving.value || operation.value === 'reload')
const feedback = ref('')
const conflicted = ref(false)
const open = toRef(props, 'open')
const dirty = computed(() =>
  formulaDraftChanged({ title: title.value, latex: latex.value }, original.value),
)
const validation = computed(() => formulaDraftFeedback(title.value, latex.value))
const owner = useAccountQueryOwner()
const formulaId = computed(() => props.formula.id)
const local = useEditorDraft(
  owner,
  formulaId,
  'formula',
  z.strictObject({ title: z.string().max(100), latex: z.string().max(5000) }),
  () => {
    if (open.value && !busy.value) void reloadLatest()
  },
)
const { canLeave } = useFormulaDraftGuard(open, dirty, busy, local.persisted)
let base = ''
let filling = false
let controller: AbortController | undefined
let disposed = false

function fill(formula: SavedFormula, restore = true) {
  filling = true
  base = JSON.stringify([formula.title, formula.versions.at(-1)?.id])
  expectedTitle.value = formula.title
  original.value = {
    title: displayFormulaTitle(formula.title, formula.versions[0]?.origin === 'RECOGNITION'),
    latex: formula.versions.at(-1)?.latex ?? '',
  }

  const cached = restore ? local.read(base) : undefined

  title.value = cached?.title ?? original.value.title
  latex.value = cached?.latex ?? original.value.latex
  expectedVersionId.value = formula.versions.at(-1)?.id ?? ''
  feedback.value = ''
  conflicted.value = false
  filling = false
}

watch(
  open,
  (value) => {
    if (!value) return
    fill(props.formula)
    void reloadLatest()
  },
  { immediate: true },
)

watch(
  [title, latex],
  () => {
    if (filling || !open.value) return
    if (dirty.value) local.write(base, { title: title.value, latex: latex.value })
    else local.clear()
  },
  { flush: 'sync' },
)
watch(
  () => JSON.stringify([props.formula.title, props.formula.versions.at(-1)?.id]),
  () => {
    if (open.value) fill(props.formula)
  },
)

function close() {
  if (canLeave()) emit('close')
}

async function save() {
  if (busy.value || conflicted.value || validation.value || !dirty.value) return
  feedback.value = ''

  const id = props.formula.id

  try {
    const formula = await mutation.execute({
      id,
      title: title.value === original.value.title ? expectedTitle.value : title.value,
      latex: latex.value,
      expectedVersionId: expectedVersionId.value,
      expectedTitle: expectedTitle.value,
    })

    if (disposed || props.formula.id !== id) return
    local.clear()
    fill(formula, false)
    local.published()
    emit('saved', formula)
    emit('close')
  } catch (error) {
    if (disposed || isAccountWriteCancelled(error)) return

    const conflict = (error as { statusCode?: number }).statusCode === 409

    if (conflict) {
      conflicted.value = true
      await reloadLatest()
    } else feedback.value = workspaceFeedback(error, '保存失败，草稿已保留，请检查网络后重试。')
  }
}

async function copyDraft() {
  try {
    await navigator.clipboard.writeText(title.value + '\n\n' + latex.value)
    feedback.value = '草稿已复制。重新读取会替换当前编辑内容。'
  } catch {
    feedback.value = '复制不可用，请手动保留名称和 LaTeX；当前草稿未变。'
  }
}

async function reloadLatest() {
  if (busy.value) return
  operation.value = 'reload'

  const id = props.formula.id

  controller = new AbortController()
  try {
    const formula = await accountFetch<SavedFormula>(`/api/account/formulas/${id}`, {
      signal: controller.signal,
      retry: 0,
      timeout: 15_000,
    })

    if (disposed || props.formula.id !== id) return
    fill(formula)
    emit('reloaded', formula)
  } catch (error) {
    if (!disposed) feedback.value = workspaceFeedback(error, '读取失败，当前草稿仍保留，请重试。')
  } finally {
    if (!disposed) operation.value = null
  }
}

onScopeDispose(() => {
  disposed = true
  controller?.abort()
})
</script>
<template>
  <AppModal :open="open" title="编辑公式" sheet @close="close">
    <form class="stack" :aria-busy="busy" @submit.prevent="save">
      <label>
        <span class="field-label">公式名称</span>
        <input v-model="title" class="input" maxlength="100" required :disabled="busy" />
      </label>
      <label>
        <span class="field-label">LaTeX</span>
        <MathTextEditor
          v-model="latex"
          class="input latex-editor"
          maxlength="5000"
          required
          spellcheck="false"
          :disabled="busy"
          :aria-invalid="!!validation"
          :aria-describedby="validation ? 'account-draft-validation' : undefined"
          math-only
        />
      </label>
      <div class="editor-preview">
        <p class="field-label">公式预览</p>
        <MathFormula :latex="latex" tabindex="0" aria-label="编辑预览，可横向滚动" />
      </div>
      <p v-if="validation" id="account-draft-validation" class="error-text" role="status">
        {{ validation }}
      </p>
      <p v-if="feedback" class="error-text" role="alert">{{ feedback }}</p>
      <div v-if="conflicted" class="stack">
        <button class="text-button" type="button" :disabled="busy" @click="copyDraft">
          复制当前草稿
        </button>
        <button class="button button-white" type="button" :disabled="busy" @click="reloadLatest">
          {{ operation === 'reload' ? '正在读取…' : '重新读取最新内容' }}
        </button>
      </div>
      <div class="editor-actions">
        <button class="button button-white" type="button" :disabled="busy" @click="close">
          取消
        </button>
        <button
          class="button button-primary"
          type="submit"
          :disabled="busy || conflicted || !!validation || !dirty"
        >
          {{ saving ? '正在保存…' : '确认并保存' }}
        </button>
      </div>
    </form>
  </AppModal>
</template>
<style scoped>
.latex-editor {
  min-height: 150px;
  font:
    13px/1.8 Consolas,
    monospace;
}
.editor-preview {
  min-width: 0;
  padding: 16px;
  background: var(--color-background);
  border-radius: var(--radius-control);
}
.editor-actions {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: 12px;
}
</style>

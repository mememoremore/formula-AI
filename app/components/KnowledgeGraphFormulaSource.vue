<script setup lang="ts">
import { formulaSyntaxFeedback } from '#shared/formula-validation'
import { workspaceFeedback } from '~/utils/workspace-feedback'

const props = defineProps<{
  formula: { formulaId: string; latex: string; versionId: string; storedTitle: string }
}>()
const emit = defineEmits<{ saved: [] }>()
const { execute, busy } = useFormulaEditMutation()
const baseline = ref<typeof props.formula>()
const draft = ref('')
const feedback = ref('')
const validation = computed(() => formulaSyntaxFeedback(draft.value))
const dirty = computed(() => baseline.value && draft.value.trim() !== baseline.value.latex.trim())

function startEdit() {
  draft.value = props.formula.latex
  feedback.value = ''
  baseline.value = { ...props.formula }
}

async function save() {
  if (!baseline.value || busy.value || validation.value || !dirty.value) return

  const { formulaId, versionId, storedTitle } = baseline.value

  feedback.value = ''
  try {
    await execute({
      id: formulaId,
      latex: draft.value,
      expectedVersionId: versionId,
      expectedTitle: storedTitle,
      title: storedTitle,
    })
    baseline.value = undefined
    feedback.value = '已保存。'
    emit('saved')
  } catch (error) {
    if (!isAccountWriteCancelled(error))
      feedback.value = workspaceFeedback(error, '暂时无法保存公式。')
  }
}
</script>

<template>
  <details class="formula-source">
    <summary>公式内容</summary>
    <form v-if="baseline" class="source-form" @submit.prevent="save">
      <MathTextEditor
        v-model="draft"
        class="input"
        aria-label="LaTeX 源码"
        rows="3"
        maxlength="5000"
        :disabled="busy"
        spellcheck="false"
        math-only
      />
      <div v-if="dirty && !validation" class="source-preview">
        <MathFormula :latex="draft" :display="false" />
      </div>
      <p v-if="validation" role="alert">{{ validation }}</p>
      <div class="source-actions">
        <button
          type="button"
          class="button button-white"
          :disabled="busy"
          @click="baseline = undefined"
        >
          取消
        </button>
        <button
          type="submit"
          class="button button-secondary"
          :disabled="busy || !dirty || Boolean(validation)"
        >
          保存公式
        </button>
      </div>
    </form>
    <button v-else type="button" class="source-code" aria-label="编辑公式" @click="startEdit">
      <MathFormula :latex="formula.latex" :display="false" />
      <AppIcon name="pencil" :size="14" />
    </button>
    <p v-if="feedback" role="status">{{ feedback }}</p>
  </details>
</template>

<style scoped>
.formula-source {
  min-width: 0;
  font-size: 13px;
}
.formula-source summary {
  color: #776487;
  cursor: pointer;
  padding-block: 4px;
}
.source-code,
.source-form {
  margin-top: 6px;
}
.source-code {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  width: 100%;
  padding: 10px;
  color: var(--color-text);
  background: #faf8fd;
  border: 1px solid var(--color-border);
  border-radius: 9px;
  text-align: left;
}
.source-code code {
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}
.source-code .app-icon {
  flex-shrink: 0;
  color: #776487;
}
.source-form {
  display: grid;
  gap: 8px;
}
.source-form textarea {
  width: 100%;
  resize: vertical;
  font-family: monospace;
  font-size: 14px;
}
.source-preview {
  padding: 3px 10px;
  border-radius: 9px;
  background: #f8f6fb;
}
.source-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
.source-actions .button {
  min-height: 36px;
  padding: 5px 10px;
  border-radius: 8px;
  font-size: 13px;
}
.formula-source p {
  margin: 5px 0 0;
  color: var(--color-text-secondary);
}
</style>

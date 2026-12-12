<script setup lang="ts">
import type { ReviewCard } from '#shared/schemas/learning'
import type { ExplanationHistoryPage, SavedConversation } from '#shared/types/tasks'

const props = defineProps<{ card: ReviewCard; ownerId: string }>()
const emit = defineEmits<{ start: [] }>()
const fetcher = useAccountFetch()
const version = computed(() => props.card.learning.currentVersionId)
const key = computed(() =>
  ['review-explanation', props.ownerId, props.card.id, version.value].join(':'),
)
const notes = computed(() => props.card.learning.notes.trim())
const conditions = computed(() => props.card.learning.conditions.trim())

const { data: explanation } = useAsyncData(
  key,
  async (_app, { signal }) => {
    const { card, ownerId } = props
    const versionId = version.value
    const options = { headers: { 'x-account-id': ownerId }, signal, retry: 0, timeout: 15_000 }
    const history = await fetcher<ExplanationHistoryPage>(
      '/api/account/formulas/' + card.id + '/explanations',
      { ...options, query: { versionId } },
    )
    const latest = history.items.find(
      (item) => item.versionId === versionId && item.status === 'COMPLETED',
    )

    if (!latest) return { value: null }

    const saved = await fetcher<SavedConversation>(
      '/api/account/conversations/' + latest.id,
      options,
    )
    const explanation = saved.baseExplanation

    if (!explanation || saved.context?.id !== versionId || saved.context.formulaId !== card.id)
      return { value: null }

    return { value: { summary: explanation.structured.summary, isMock: explanation.isMock } }
  },
  { server: false },
)
</script>

<template>
  <section class="card material-panel" aria-label="公式资料">
    <h2>{{ card.title }}</h2>
    <div class="material-formula"><MathFormula :latex="card.latex" /></div>
    <section v-if="explanation?.value" class="explanation-summary">
      <h3>{{ explanation.value.isMock ? '模拟讲解' : '公式讲解' }}</h3>
      <ChatMessageContent :content="explanation.value.summary" />
    </section>
    <div v-if="conditions" class="material-conditions">
      <h3>适用条件</h3>
      <ChatMessageContent :content="conditions" />
    </div>
  </section>
  <section class="card material-panel material-notes" aria-label="我的笔记">
    <h3>我的笔记</h3>
    <ChatMessageContent v-if="notes" :content="notes" />
    <p v-else>还没有笔记</p>
  </section>
  <button type="button" class="button button-primary" @click="emit('start')">开始做题</button>
</template>

<style scoped>
.material-panel {
  display: grid;
  min-width: 0;
  gap: 12px;
  padding: 16px;
  border: 1px solid var(--color-border);
  border-radius: 18px;
  color: var(--color-text-secondary);
  font-size: 14px;
  overflow-wrap: anywhere;
}
h2 {
  color: var(--color-text);
  font-size: 20px;
}
h3 {
  color: var(--color-text);
  font-size: 14px;
}
.material-formula {
  display: grid;
  align-items: center;
  min-width: 0;
  min-height: 80px;
  padding: 8px;
  border-radius: 12px;
  background: rgb(250, 248, 253);
  color: var(--color-text);
}
.explanation-summary {
  display: grid;
  gap: 4px;
}
.material-conditions {
  display: flex;
  align-items: baseline;
  gap: 8px;
  padding-top: 10px;
  border-top: 1px solid var(--color-border);
  font-size: 13px;
}
.material-conditions h3 {
  flex: none;
  color: #5d418d;
  font-size: inherit;
}
.material-notes {
  gap: 7px;
}
.material-notes h3 {
  padding-inline-start: 8px;
  border-inline-start: 3px solid #9568d4;
  color: #57368c;
}
</style>

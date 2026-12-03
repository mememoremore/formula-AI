<script setup lang="ts">
import { displayFormulaTitle } from '#shared/formula-title'

const props = defineProps<{
  formulaId: string
  ownerId: string
  versionId: string
  hideTrigger?: boolean
}>()
const emit = defineEmits<{ available: [value: boolean] }>()

interface Match {
  id: string
  versionId: string
  title: string
  latex: string
  category: string
  favorite: boolean
  notes: string
  fingerprint: string
}

const fetcher = useAccountFetch()
const invalidate = useFormulaViewsInvalidation()
const matches = ref<Match[]>([]),
  busy = ref(false),
  feedback = ref(''),
  showMatches = ref(false),
  chosen = ref<Match>()
const controller = new AbortController()

watch(
  () => matches.value.length > 0,
  (value) => emit('available', value),
  { immediate: true },
)

defineExpose({
  review: () => {
    if (matches.value.length) showMatches.value = true
  },
})

function choose(match: Match) {
  showMatches.value = false
  chosen.value = match
}

let disposed = false

onScopeDispose(() => {
  disposed = true
  controller.abort()
})

async function load() {
  try {
    const result = await fetcher<{ versionId: string; matches: Match[] }>(
      `/api/account/formulas/${props.formulaId}/duplicate-check`,
      {
        method: 'POST',
        headers: { 'x-account-id': props.ownerId },
        signal: controller.signal,
        retry: 0,
      },
    )

    if (!disposed && result.versionId === props.versionId) {
      matches.value = result.matches
      showMatches.value = result.matches.length > 0
    }
  } catch (error) {
    if (!disposed) feedback.value = workspaceFeedback(error, '同式检查暂时不可用。')
  }
}

async function decide(target?: Match) {
  if (busy.value) return
  busy.value = true
  try {
    const result = await fetcher<{ id: string }>(
      `/api/account/formulas/${props.formulaId}/duplicate-decision`,
      {
        method: 'POST',
        headers: { 'x-account-id': props.ownerId },
        body: target
          ? {
              targetId: target.id,
              targetVersionId: target.versionId,
              expectedVersionId: props.versionId,
              fingerprint: target.fingerprint,
              confirmSharedData: true,
            }
          : { independent: true, expectedVersionId: props.versionId },
        signal: controller.signal,
        retry: 0,
      },
    )

    if (disposed) return
    matches.value = []
    showMatches.value = false
    chosen.value = undefined
    if (target) {
      await invalidate(props.ownerId)
      await navigateTo('/formulas/' + result.id)
    }
  } catch (error) {
    if (!disposed) feedback.value = workspaceFeedback(error, '关联未确认，请重新核对。')
  } finally {
    if (!disposed) busy.value = false
  }
}

watch(() => props.versionId, load)
onMounted(load)
</script>
<template>
  <section v-if="matches.length || feedback" aria-label="疑似同式检测">
    <button
      v-if="!hideTrigger && matches.length && !showMatches && !chosen"
      class="button button-secondary button-block duplicate-review"
      @click="showMatches = true"
    >
      核对疑似同式
    </button>
    <p v-if="feedback && !showMatches && !chosen" role="status">{{ feedback }}</p>
    <AppModal :open="showMatches" title="疑似已有同式" @close="!busy && (showMatches = false)">
      <div v-for="match in matches" :key="match.id" class="stack">
        <h3><ChatMessageContent inline :content="displayFormulaTitle(match.title, false)" /></h3>
        <MathFormula :latex="match.latex" />
        <div class="duplicate-actions">
          <button class="button button-primary" :disabled="busy" @click="choose(match)">
            共用资料
          </button>
          <button class="button button-secondary" :disabled="busy" @click="decide()">
            保持独立
          </button>
        </div>
      </div>
      <p v-if="feedback" role="status">{{ feedback }}</p>
    </AppModal>
    <AppModal :open="!!chosen" title="确认共用资料" @close="!busy && (chosen = undefined)">
      <div v-if="chosen" class="stack">
        <p>
          使用「{{
            chosen.title
          }}」作为主公式，共用其名称、分类、收藏、学习资料与分领域解释。原记录和原版本仍保留。
        </p>
        <p>分类：{{ chosen.category }} · {{ chosen.favorite ? '已收藏' : '未收藏' }}</p>
        <ChatMessageContent :content="chosen.notes || '主公式暂无学习笔记。'" />
        <p v-if="feedback" role="alert">{{ feedback }}</p>
        <button class="button button-primary" :disabled="busy" @click="decide(chosen)">
          确认同式并共用
        </button>
      </div>
    </AppModal>
  </section>
</template>
<style scoped>
.duplicate-review {
  margin-top: 10px;
}
.duplicate-actions {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}
.duplicate-actions .button {
  min-width: 0;
  padding-inline: 8px;
}
</style>

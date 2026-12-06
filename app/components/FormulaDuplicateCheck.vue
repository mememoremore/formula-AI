<script setup lang="ts">
import { displayFormulaTitle } from '#shared/formula-title'

const props = defineProps<{ formulaId: string; ownerId: string; versionId: string }>()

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
  chosen = ref<Match>()
const controller = new AbortController()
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

    if (!disposed && result.versionId === props.versionId) matches.value = result.matches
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
    chosen.value = undefined
    if (target) {
      void invalidate(props.ownerId)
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
  <section
    v-if="matches.length || feedback"
    class="card stack duplicate-check"
    aria-label="疑似同式检测"
  >
    <h2>疑似已有同式</h2>
    <p v-if="matches.length" class="info-note">结构相似仅供核对，请确认符号含义与适用条件。</p>
    <div v-for="match in matches" :key="match.id" class="stack">
      <h3>{{ displayFormulaTitle(match.title, false) }}</h3>
      <MathFormula :latex="match.latex" />
      <button class="text-button" :disabled="busy" @click="chosen = match">核对并共用资料</button>
    </div>
    <button
      v-if="matches.length"
      class="button button-secondary"
      :disabled="busy"
      @click="decide()"
    >
      保持独立
    </button>
    <p v-if="feedback" role="status">{{ feedback }}</p>
    <AppModal :open="!!chosen" title="确认共用资料" @close="!busy && (chosen = undefined)">
      <div v-if="chosen" class="stack">
        <p>
          使用「{{
            chosen.title
          }}」作为主公式，共用其名称、分类、收藏、学习资料与分领域解释。原记录和原版本仍保留。
        </p>
        <p>分类：{{ chosen.category }} · {{ chosen.favorite ? '已收藏' : '未收藏' }}</p>
        <p>{{ chosen.notes || '主公式暂无学习笔记。' }}</p>
        <button class="button button-primary" :disabled="busy" @click="decide(chosen)">
          确认同式并共用
        </button>
      </div>
    </AppModal>
  </section>
</template>
<style scoped>
.duplicate-check {
  padding: 16px;
  margin-bottom: 14px;
}
.duplicate-check h2 {
  font-size: 16px;
}
.duplicate-check h3 {
  font-size: 14px;
}
</style>

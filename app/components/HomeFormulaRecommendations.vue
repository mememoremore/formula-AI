<script setup lang="ts">
import { displayFormulaTitle } from '#shared/formula-title'
import { computed, ref, watch, onMounted } from 'vue'
import { z } from 'zod'

const props = defineProps<{ ownerId: string; formulas: { id: string }[] }>()
const emit = defineEmits<{ saved: [] }>()
const route = useRoute()
const router = useRouter()
const validId = (value: unknown) => z.uuid().safeParse(value).data ?? ''
const sourceId = ref(validId(route.query.recommendationFormula) || props.formulas[0]?.id || '')
const owner = computed(() => (sourceId.value ? props.ownerId : undefined))
const { request, formula } = useAccountFormula(sourceId, owner)
const current = computed(() => formula.value?.versions.at(-1))

function rememberSource(id: string) {
  sourceId.value = id
  if (import.meta.client && route.query.recommendationFormula !== id)
    void router.replace({ query: { ...route.query, recommendationFormula: id }, hash: route.hash })
}

function changeSource() {
  if (props.formulas.length < 2) return
  const index = props.formulas.findIndex((item) => item.id === sourceId.value)
  const next = props.formulas[(index + 1) % props.formulas.length]
  if (next) rememberSource(next.id)
}

watch(
  () => route.query.recommendationFormula,
  (value) => {
    const id = validId(value)

    if (id) sourceId.value = id
  },
)
watch(
  () => props.formulas[0]?.id,
  (id) => {
    if (!sourceId.value && id) rememberSource(id)
  },
)
onMounted(() => {
  if (sourceId.value) rememberSource(sourceId.value)
})
</script>
<template>
  <section class="section home-recommendations" aria-label="为你发现">
    <div class="section-heading">
      <h2>为你发现</h2>
      <button
        class="text-button change-recommendation"
        type="button"
        :disabled="formulas.length < 2"
        aria-label="换一个推荐公式"
        title="查看另一条公式的推荐"
        @click="changeSource"
      >
        <AppIcon name="rotate" :size="14" />
        换一个
      </button>
    </div>
    <template v-if="formula && current && !request.error.value">
      <p class="info-note recommendation-source">
        基于：{{ displayFormulaTitle(formula.title, false) }}
      </p>
      <FormulaRecommendations
        :key="ownerId + ':' + formula.id"
        :formula-id="formula.id"
        :owner-id="ownerId"
        :version-id="current.id"
        :show-heading="false"
        @saved="emit('saved')"
      />
    </template>
    <div v-else class="card recommendation-card">
      <div v-if="request.error.value" class="status-panel">
        <p role="alert">推荐来源暂时不可用，请重试。</p>
        <button class="text-button" @click="request.refresh()">重新读取来源</button>
      </div>
      <p v-else-if="sourceId" class="status-panel" role="status">正在读取推荐来源…</p>
      <div v-else class="discovery-empty">
        <span class="discovery-icon" aria-hidden="true"><AppIcon name="compass" :size="28" /></span>
        <h3>发现新的学习方向</h3>
        <p>识别或保存一条公式，发现相关公式与新的解题思路。</p>
        <NuxtLink class="button button-primary discovery-action" to="/upload">去识别</NuxtLink>
      </div>
    </div>
  </section>
</template>
<style scoped>
.home-recommendations {
  margin-top: 24px;
  min-width: 0;
}
.section-heading {
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 14px;
}
.section-heading h2 {
  font-size: 16px;
}
.change-recommendation {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 13px;
}
.change-recommendation:disabled {
  opacity: 0.45;
}
.recommendation-card {
  min-width: 0;
  overflow: hidden;
}
.recommendation-source {
  margin: 0;
  overflow-wrap: anywhere;
}
.discovery-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 14px;
  padding: 32px 20px 24px;
  text-align: center;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-card);
}
.discovery-icon {
  display: grid;
  place-items: center;
  width: 56px;
  height: 56px;
  border-radius: 18px;
  color: var(--color-primary);
  background: var(--color-primary-soft);
}
.discovery-empty h3 {
  font-size: 18px;
  line-height: 1.5;
}
.discovery-empty p {
  max-width: 34ch;
  color: var(--color-text-secondary);
  font-size: 14px;
  line-height: 1.8;
}
.discovery-action {
  min-width: 156px;
  margin-top: 4px;
}
</style>

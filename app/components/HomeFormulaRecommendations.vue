<script setup lang="ts">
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
  <section class="section home-recommendations" aria-label="相关公式推荐">
    <div class="section-heading">
      <h2>相关公式推荐</h2>
    </div>
    <template v-if="formula && current && !request.error.value">
      <p class="info-note recommendation-source">基于：{{ formula.title }}</p>
      <FormulaRecommendations
        :key="ownerId + ':' + formula.id"
        :formula-id="formula.id"
        :owner-id="ownerId"
        :version-id="current.id"
        :show-heading="false"
        @saved="emit('saved')"
      />
    </template>
    <div v-else class="card status-panel">
      <template v-if="request.error.value">
        <p role="alert">推荐来源暂时不可用，请重试。</p>
        <button class="text-button" @click="request.refresh()">重新读取来源</button>
      </template>
      <p v-else-if="sourceId" role="status">正在读取推荐来源…</p>
      <template v-else>
        <p>保存第一条公式后，可以在这里生成学习推荐。</p>
        <NuxtLink to="/upload" class="text-button">去识别公式</NuxtLink>
      </template>
    </div>
  </section>
</template>
<style scoped>
.home-recommendations {
  margin-top: 20px;
  min-width: 0;
}
.section-heading {
  margin-bottom: 8px;
}
.section-heading h2 {
  font-size: 20px;
}
.recommendation-source {
  margin: 0;
  overflow-wrap: anywhere;
}
</style>

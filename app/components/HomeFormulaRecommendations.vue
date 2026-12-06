<script setup lang="ts">
import { computed, ref, watch, onMounted } from 'vue'
import { z } from 'zod'

const props = defineProps<{ ownerId: string; formulas: { id: string }[] }>()
const emit = defineEmits<{ saved: [] }>()
const route = useRoute()
const router = useRouter()
const validId = (value: unknown) => z.uuid().safeParse(value).data ?? ''
const selectionKey = 'home-recommendation-selection:' + props.ownerId
const selectionSchema = z.object({
  formulaId: z.uuid(),
  taskId: z.uuid(),
  index: z.int().nonnegative(),
})
const selection = useState<z.infer<typeof selectionSchema> | null>(selectionKey, () => null)
const sourceId = ref(
  validId(route.query.recommendationFormula) ||
    selection.value?.formulaId ||
    props.formulas[0]?.id ||
    '',
)
const position = computed({
  get: () => (selection.value?.formulaId === sourceId.value ? selection.value : undefined),
  set: (value: { taskId: string; index: number } | undefined) => {
    if (!value) return
    selection.value = { ...value, formulaId: sourceId.value }
    try {
      sessionStorage.setItem(selectionKey, JSON.stringify(selection.value))
    } catch {
      // 页面内状态仍可在当前客户端导航期间恢复。
    }
  },
})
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
  try {
    const raw = sessionStorage.getItem(selectionKey)

    if (raw) {
      const saved = selectionSchema.safeParse(JSON.parse(raw))

      if (saved.success) selection.value = saved.data
    }
  } catch {
    // 存储不可用时沿用当前页面内的推荐状态。
  }

  const id =
    validId(route.query.recommendationFormula) || selection.value?.formulaId || sourceId.value

  if (id) rememberSource(id)
})
</script>
<template>
  <section class="section home-recommendations" aria-label="为你发现">
    <FormulaRecommendations
      v-if="formula && current && !request.error.value"
      :key="ownerId + ':' + formula.id"
      v-model:position="position"
      :formula-id="formula.id"
      :owner-id="ownerId"
      :version-id="current.id"
      @saved="emit('saved')"
    />
    <template v-else>
      <div class="section-heading">
        <h2>为你发现</h2>
      </div>
      <div class="card status-panel">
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
    </template>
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
</style>

<script setup lang="ts">
import MultiImageBatchForm from '~/components/MultiImageBatchForm.vue'
import SingleImageBatchForm from '~/components/SingleImageBatchForm.vue'

definePageMeta({ middleware: 'auth', contentWidth: 'reading' })
useHead({ title: '批量识别 · 墨析' })

const route = useRoute()
const router = useRouter()
const session = useAccountSession()

await session

const { data: account, error, status } = session
const owner = computed(() =>
  status.value === 'success' && !error.value ? account.value?.user?.id : undefined,
)
const mode = computed(() => (route.query.mode === 'multi' ? 'multi' : 'single'))

function selectMode(value: 'single' | 'multi') {
  if (mode.value === value) return
  return router.replace({ query: { ...route.query, mode: value === 'multi' ? value : undefined } })
}
</script>

<template>
  <PageHeader title="批量识别" back-to="/library?view=recent" class="batch-header" />
  <div class="batch-actions" role="group" aria-label="识别方式">
    <button
      type="button"
      class="batch-action"
      :aria-pressed="mode === 'single'"
      @click="selectMode('single')"
    >
      <AppIcon name="image" :size="18" />
      单图多公式
    </button>
    <button
      type="button"
      class="batch-action"
      :aria-pressed="mode === 'multi'"
      @click="selectMode('multi')"
    >
      <AppIcon name="imagePlus" :size="18" />
      多图批量识别
    </button>
  </div>
  <div v-if="error" class="card status-panel" role="alert">
    <p>暂时无法确认账号。</p>
    <button class="text-button" @click="session.refresh()">重新连接账号</button>
  </div>
  <template v-else-if="owner">
    <KeepAlive :key="owner">
      <component
        :is="mode === 'single' ? SingleImageBatchForm : MultiImageBatchForm"
        :owner-id="owner"
      />
    </KeepAlive>
    <section class="batch-records" aria-labelledby="batch-records-title">
      <h2 id="batch-records-title">最近识别批次</h2>
      <RecognitionBatchHistory :key="owner" :owner-id="owner" />
    </section>
    <details class="batch-usage">
      <summary>查看今日额度</summary>
      <AccountUsage :key="owner" :owner-id="owner" />
    </details>
  </template>
</template>

<style scoped>
.batch-header.page-header {
  margin-bottom: 14px;
}
.batch-actions {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
  margin-bottom: 12px;
}
.batch-action {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  min-width: 0;
  min-height: 44px;
  padding: 8px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-control);
  background: var(--color-surface);
  color: var(--color-text);
  font-size: 14px;
  font-weight: 600;
  text-align: center;
  text-decoration: none;
}
.batch-action svg {
  color: var(--color-primary);
}
.batch-action[aria-pressed='true'] {
  border-color: transparent;
  background: var(--color-primary-soft);
  color: var(--color-primary);
}
.batch-records,
.batch-usage {
  margin-top: 18px;
}
.batch-records h2 {
  margin-bottom: 8px;
}
.batch-usage summary {
  display: list-item;
  padding-block: 10px;
  color: var(--color-text-secondary);
  font-size: 13px;
  cursor: pointer;
}
</style>

<script setup lang="ts">
import { computed } from 'vue'
import { useInfiniteQuery, useQueryClient } from '@tanstack/vue-query'
import type { RecognitionBatchPage } from '#shared/types/recognition-batch'
import { batchQueryKeys } from '~/composables/useRecognitionBatch'
import { currentQueryData, isAccountQueryDenied } from '~/queries/formula-queries'
import { batchStatusLabels } from '~/utils/recognition-batch-state'

const props = defineProps<{ ownerId: string }>()
const owner = useAccountQueryOwner(() => props.ownerId)
const client = useQueryClient()
const fetcher = useAccountFetch()
const options = computed(() => {
  const account = owner.value

  return {
    queryKey: batchQueryKeys.list(account),
    enabled: !!account,
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam, signal }: { pageParam: string | null; signal: AbortSignal }) => {
      if (!account) throw new Error('请先确认账号。')

      const page = await fetcher<RecognitionBatchPage>('/api/account/recognition-batches', {
        query: pageParam ? { cursor: pageParam } : {},
        headers: { 'x-account-id': account },
        signal,
        retry: 0,
        timeout: 15_000,
      })

      signal.throwIfAborted()
      return page
    },
    getNextPageParam: (page: RecognitionBatchPage) => page.nextCursor || undefined,
  }
})
const query = useInfiniteQuery(options, client)
const data = computed(() =>
  owner.value && !isAccountQueryDenied(query.error.value)
    ? currentQueryData(client, options.value.queryKey, query.data.value)
    : undefined,
)
const items = computed(() => data.value?.pages.flatMap((page) => page.items) ?? [])
</script>

<template>
  <div class="batch-history">
    <h2 id="batch-records-title" class="batch-history-title">最近识别批次</h2>
    <p v-if="query.error.value" class="error-text" role="alert">
      批次记录加载失败。
      <button class="text-button" @click="query.refetch()">重试</button>
    </p>
    <p v-else-if="!data" role="status">正在读取批次…</p>
    <div v-else-if="!items.length" class="batch-empty">
      <span class="batch-empty-icon"><AppIcon name="history" :size="22" /></span>
      <h2>暂无识别批次</h2>
    </div>
    <HistoryManagement
      v-if="items.length"
      :owner-id="ownerId"
      kind="batch"
      :items="items"
      @refresh="query.refetch()"
    />
    <NuxtLink
      v-for="batch in items"
      :key="batch.id"
      :to="'/recognition-batches/' + batch.id"
      class="card batch-history-item"
    >
      <div>
        <h2>{{ batch.historyTitle ?? batch.image.name }}</h2>
        <p>{{ batch.imageCount ?? 1 }}张图片 · {{ batch.regionCount }}个公式</p>
      </div>
      <span class="batch-status">{{ batchStatusLabels[batch.status] }}</span>
      <AppIcon class="batch-chevron" name="chevron" :size="15" />
    </NuxtLink>
    <button
      v-if="query.hasNextPage.value"
      class="button button-white button-block"
      :disabled="query.isFetching.value"
      @click="query.fetchNextPage({ cancelRefetch: false })"
    >
      加载更多批次
    </button>
  </div>
</template>

<style scoped>
.batch-history {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 12px;
}
.batch-history > * {
  grid-column: 1 / -1;
}
.batch-history-title {
  grid-column: 1;
  grid-row: 1;
  margin: 0;
}
.batch-history > :deep(.manage-button) {
  grid-column: 2;
  grid-row: 1;
}
.batch-history > :deep(.text-button) {
  justify-self: end;
}
.batch-history-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 14px;
  color: inherit;
  text-decoration: none;
  min-width: 0;
}
.batch-history-item div {
  flex: 1;
  min-width: 0;
}
.batch-history-item h2 {
  font-size: 16px;
  overflow-wrap: anywhere;
}
.batch-history-item p,
.batch-status {
  font-size: 12px;
  line-height: 1.8;
  color: var(--color-text-secondary);
}
.batch-status {
  flex-shrink: 0;
  padding: 3px 8px;
  border-radius: 999px;
  background: var(--color-primary-soft);
  color: var(--color-primary);
}
.batch-chevron {
  flex-shrink: 0;
  color: var(--color-muted);
}
.batch-empty {
  display: grid;
  justify-items: center;
  gap: 10px;
  padding: 30px 16px;
  border: 1px dashed var(--color-border);
  border-radius: var(--radius-control);
  background: var(--color-surface);
  text-align: center;
}
.batch-empty-icon {
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  border-radius: 14px;
  background: var(--color-primary-soft);
  color: var(--color-primary);
}
</style>

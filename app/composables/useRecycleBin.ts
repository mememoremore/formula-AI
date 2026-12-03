import { computed } from 'vue'
import { useInfiniteQuery } from '@tanstack/vue-query'
import { useAccountQueryOwner } from './useAccountQueryOwner'
import { useAccountFetch } from './useAccountFetch'
import { recycleQueryOptions } from '../queries/recycle-queries'
import {
  currentQueryData,
  currentQueryError,
  isAccountQueryDenied,
} from '../queries/formula-queries'
import { workspaceFeedback } from '../utils/workspace-feedback'

export function useRecycleBin() {
  const owner = useAccountQueryOwner()
  const fetcher = useAccountFetch()
  const client = useNuxtApp().$queryClient
  const options = computed(() => recycleQueryOptions(owner.value, fetcher))
  const query = useInfiniteQuery(options, client)
  const data = computed(() =>
    owner.value && !isAccountQueryDenied(query.error.value)
      ? currentQueryData(client, options.value.queryKey, query.data.value)
      : undefined,
  )
  const observedError = computed(() =>
    owner.value ? currentQueryError(client, options.value.queryKey, query.error.value) : null,
  )
  const items = computed(() => [
    ...new Map(
      data.value?.pages.flatMap((page) => page.items).map((item) => [item.id, item]) ?? [],
    ).values(),
  ])

  async function reload() {
    if (!owner.value) return

    const key = options.value.queryKey

    await client.cancelQueries({ queryKey: key, exact: true })
    if (JSON.stringify(key) === JSON.stringify(options.value.queryKey))
      await query.refetch({ cancelRefetch: false })
  }

  async function loadMore() {
    if (owner.value && query.hasNextPage.value && !query.isFetching.value)
      await query.fetchNextPage({ cancelRefetch: false })
  }

  return {
    owner,
    items,
    serverNow: computed(() => data.value?.pages[0]?.serverNow),
    ready: owner.value ? query.suspense().catch(() => undefined) : Promise.resolve(),
    error: computed(() => (!data.value ? observedError.value : null)),
    feedback: computed(() =>
      data.value && observedError.value
        ? workspaceFeedback(observedError.value, '刷新失败，已有内容保留，请重试。')
        : '',
    ),
    pending: computed(() => !!owner.value && !data.value && !observedError.value),
    refreshing: query.isFetching,
    loadingMore: query.isFetchingNextPage,
    nextCursor: computed(() => data.value?.pages.at(-1)?.nextCursor ?? null),
    reload,
    loadMore,
  }
}

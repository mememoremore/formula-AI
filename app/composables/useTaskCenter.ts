import { computed, onMounted, onScopeDispose, ref, watch } from 'vue'
import { useInfiniteQuery, type InfiniteData } from '@tanstack/vue-query'
import { taskCenterKinds, taskCenterViews, type TaskCenterPage } from '#shared/task-center'
import { taskCenterQueryOptions } from '../queries/task-center'
import {
  currentQueryData,
  currentQueryError,
  isAccountQueryDenied,
} from '../queries/formula-queries'
import { useAccountQueryOwner } from './useAccountQueryOwner'
import { useAccountFetch } from './useAccountFetch'
import { workspaceFeedback } from '../utils/workspace-feedback'

/** The account/filter key owns remote pages. Auto-refresh never disturbs historical paging. */
export function useTaskCenter() {
  const owner = useAccountQueryOwner()
  const route = useRoute()
  const fetcher = useAccountFetch()
  const client = useNuxtApp().$queryClient
  const filters = computed(() => ({
    kind: taskCenterKinds.find((value) => value === route.query.kind) ?? 'all',
    state:
      taskCenterViews.find((value) => value !== 'outputs' && value === route.query.state) ?? 'all',
  }))
  const options = computed(() => taskCenterQueryOptions(owner.value, filters.value, fetcher))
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
      data.value?.pages
        .flatMap((page) => page.items)
        .map((item) => [item.kind + ':' + item.id, item]) ?? [],
    ).values(),
  ])
  const hasHistory = computed(() => (data.value?.pages.length ?? 0) > 1)
  const activeCount = computed(() => data.value?.pages[0]?.activeCount ?? 0)
  const attentionCount = computed(() => data.value?.pages[0]?.attentionCount ?? 0)
  const visible = ref(true)
  let mounted = false
  let timer: ReturnType<typeof setTimeout> | undefined

  function schedule() {
    clearTimeout(timer)
    timer = undefined
    if (!mounted || !owner.value || !visible.value || hasHistory.value || query.isFetching.value)
      return
    timer = setTimeout(
      async () => {
        timer = undefined
        await query.refetch({ cancelRefetch: false })
        schedule()
      },
      activeCount.value > 0 ? 5000 : 30000,
    )
  }

  function visibilityChanged() {
    visible.value = document.visibilityState === 'visible'
  }

  watch([owner, filters, visible, hasHistory, activeCount, query.isFetching], schedule, {
    flush: 'sync',
  })
  onMounted(() => {
    mounted = true
    visibilityChanged()
    document.addEventListener('visibilitychange', visibilityChanged)
    schedule()
  })
  onScopeDispose(() => {
    mounted = false
    clearTimeout(timer)
    if (typeof document !== 'undefined')
      document.removeEventListener('visibilitychange', visibilityChanged)
  })

  async function returnLatest() {
    if (!owner.value) return false

    const key = options.value.queryKey

    await client.cancelQueries({ queryKey: key, exact: true })
    if (!owner.value || JSON.stringify(key) !== JSON.stringify(options.value.queryKey)) return false
    // Keep the first page visible while the new first-page request is pending or fails.
    client.setQueryData<InfiniteData<TaskCenterPage, string | null>>(
      key,
      (previous) =>
        previous && {
          pages: previous.pages.slice(0, 1),
          pageParams: previous.pageParams.slice(0, 1),
        },
    )

    const result = await query.refetch({ cancelRefetch: false })

    return !result.isError && JSON.stringify(key) === JSON.stringify(options.value.queryKey)
  }

  async function loadMore() {
    if (owner.value && query.hasNextPage.value && !query.isFetching.value)
      await query.fetchNextPage({ cancelRefetch: false })
  }

  return {
    owner,
    filters,
    items,
    activeCount,
    attentionCount,
    hasHistory,
    error: computed(() => (!data.value ? observedError.value : null)),
    feedback: computed(() =>
      data.value && observedError.value
        ? workspaceFeedback(observedError.value, '任务更新失败，已有内容保留，请重试。')
        : '',
    ),
    pending: computed(() => !!owner.value && !data.value && !observedError.value),
    refreshing: query.isFetching,
    loadingMore: query.isFetchingNextPage,
    nextCursor: computed(() => data.value?.pages.at(-1)?.nextCursor ?? null),
    ready: owner.value ? query.suspense().catch(() => undefined) : Promise.resolve(),
    returnLatest,
    loadMore,
  }
}

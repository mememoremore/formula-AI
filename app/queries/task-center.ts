import { infiniteQueryOptions } from '@tanstack/vue-query'
import type { TaskCenterFilters, TaskCenterPage } from '#shared/task-center'
import { formulaQueryKeys, type AccountQueryFetch } from './formula-queries'

export type TaskCenterView = Pick<TaskCenterFilters, 'kind' | 'state'>

export function taskCenterQueryOptions(
  owner: string | undefined,
  filters: TaskCenterView,
  fetcher: AccountQueryFetch,
) {
  const snapshot = { ...filters }

  return infiniteQueryOptions({
    queryKey: [...formulaQueryKeys.owner(owner), 'task-center', snapshot],
    enabled: !!owner,
    staleTime: 0,
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam, signal }) => {
      if (!owner) throw new Error('账号尚未确认')

      const result = await fetcher<TaskCenterPage>('/api/account/tasks', {
        query: { ...snapshot, ...(pageParam ? { cursor: pageParam } : {}) },
        headers: { 'x-account-id': owner },
        signal,
        retry: 0,
        timeout: 15_000,
      })

      signal.throwIfAborted()
      return result
    },
    getNextPageParam: (page) => page.nextCursor || undefined,
  })
}

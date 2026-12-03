import { infiniteQueryOptions } from '@tanstack/vue-query'
import type { RecycleBinPage } from '#shared/types/formula-management'
import { formulaQueryKeys, type AccountQueryFetch } from './formula-queries'

export function recycleQueryOptions(owner: string | undefined, fetcher: AccountQueryFetch) {
  return infiniteQueryOptions({
    queryKey: [...formulaQueryKeys.owner(owner), 'recycle-bin'],
    enabled: !!owner,
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam, signal }) => {
      if (!owner) throw new Error('账号尚未确认')

      const result = await fetcher<RecycleBinPage>('/api/account/recycle-bin', {
        query: pageParam ? { cursor: pageParam } : {},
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

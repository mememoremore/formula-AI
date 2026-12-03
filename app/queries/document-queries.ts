import { queryOptions } from '@tanstack/vue-query'
import type { DocumentExportView } from '#shared/schemas/document-export'
import { formulaQueryKeys, type AccountQueryFetch } from './formula-queries'

export const documentQueryKeys = {
  detail: (owner: string | undefined, id: string) =>
    [...formulaQueryKeys.owner(owner), 'document-export', id] as const,
}
export function documentQueryOptions(
  owner: string | undefined,
  id: string,
  fetcher: AccountQueryFetch,
) {
  return queryOptions({
    queryKey: documentQueryKeys.detail(owner, id),
    enabled: !!owner && !!id,
    staleTime: 0,
    queryFn: async ({ signal }) => {
      if (!owner) throw new Error('账号尚未确认')

      const value = await fetcher<DocumentExportView>('/api/account/document-exports/' + id, {
        headers: { 'x-account-id': owner },
        signal,
        retry: 0,
        timeout: 15000,
      })

      signal.throwIfAborted()
      if (value.id !== id) throw new Error('任务响应与当前请求不匹配')
      return value
    },
    refetchInterval: (query) =>
      !query.state.error && ['QUEUED', 'PROCESSING'].includes(query.state.data?.status ?? '')
        ? 2000
        : false,
  })
}

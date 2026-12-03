import { infiniteQueryOptions, queryOptions } from '@tanstack/vue-query'
import type {
  FormulaLearningView,
  LearningGenerationView,
  ReviewPage,
} from '#shared/schemas/learning'
import { formulaQueryKeys, type AccountQueryFetch } from './formula-queries'

export function learningQueryOptions(
  owner: string | undefined,
  id: string,
  fetcher: AccountQueryFetch,
) {
  return queryOptions({
    queryKey: formulaQueryKeys.learning(owner, id),
    enabled: !!owner && !!id,
    queryFn: async ({ signal }) => {
      if (!owner) throw new Error('账号尚未确认')

      const value = await fetcher<FormulaLearningView>(`/api/account/formulas/${id}/learning`, {
        headers: { 'x-account-id': owner },
        signal,
        retry: 0,
        timeout: 15_000,
      })

      signal.throwIfAborted()
      return value
    },
  })
}

export function learningGenerationQueryOptions(
  owner: string | undefined,
  id: string,
  fetcher: AccountQueryFetch,
) {
  return queryOptions({
    queryKey: formulaQueryKeys.learningGeneration(owner, id),
    enabled: !!owner && !!id,
    queryFn: async ({ signal }) => {
      if (!owner) throw new Error('账号尚未确认')

      const value = await fetcher<LearningGenerationView | null>(
        `/api/account/formulas/${id}/learning/questions`,
        {
          headers: { 'x-account-id': owner },
          signal,
          retry: 0,
          timeout: 15_000,
        },
      )

      signal.throwIfAborted()
      return value
    },
    refetchInterval: (query) =>
      ['QUEUED', 'PROCESSING'].includes(query.state.data?.status ?? '') ? 2000 : false,
  })
}

export function reviewQueryOptions(
  owner: string | undefined,
  scope: 'due' | 'all',
  fetcher: AccountQueryFetch,
  formulaId?: string,
) {
  return infiniteQueryOptions({
    queryKey: [...formulaQueryKeys.review(owner, scope), ...(formulaId ? [formulaId] : [])],
    enabled: !!owner,
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam, signal }) => {
      if (!owner) throw new Error('账号尚未确认')

      const value = await fetcher<ReviewPage>('/api/account/review', {
        query: {
          scope,
          ...(formulaId ? { formulaId } : {}),
          ...(pageParam ? { cursor: pageParam } : {}),
        },
        headers: { 'x-account-id': owner },
        signal,
        retry: 0,
        timeout: 15_000,
      })

      signal.throwIfAborted()
      return value
    },
    getNextPageParam: (page) => page.nextCursor || undefined,
  })
}

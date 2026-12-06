import { infiniteQueryOptions, queryOptions } from '@tanstack/vue-query'
import type {
  FormulaRelationsView,
  RelationCandidatesView,
} from '#shared/schemas/formula-relations'
import type {
  RecommendationHistoryView,
  RecommendationTaskView,
} from '#shared/schemas/formula-recommendations'
import { formulaQueryKeys, type AccountQueryFetch } from './formula-queries'

export const intelligenceKeys = {
  relations: (owner: string | undefined, id: string) =>
    [...formulaQueryKeys.owner(owner), 'relations', id] as const,
  candidates: (owner: string | undefined, id: string, q?: string) =>
    [
      ...formulaQueryKeys.owner(owner),
      'relation-candidates',
      id,
      ...(q === undefined ? [] : [q]),
    ] as const,
  recommendationHistory: (owner: string | undefined, id: string) =>
    [...formulaQueryKeys.owner(owner), 'recommendation-history', id] as const,
  recommendations: (owner: string | undefined, id: string) =>
    [...formulaQueryKeys.owner(owner), 'recommendations', id] as const,
}

export function relationsQueryOptions(
  owner: string | undefined,
  id: string,
  fetcher: AccountQueryFetch,
) {
  return queryOptions({
    queryKey: intelligenceKeys.relations(owner, id),
    enabled: !!owner && !!id,
    queryFn: async ({ signal }) => {
      if (!owner) throw new Error('账号尚未确认')

      const value = await fetcher<FormulaRelationsView>(`/api/account/formulas/${id}/relations`, {
        headers: { 'x-account-id': owner },
        signal,
        retry: 0,
        timeout: 15000,
      })

      signal.throwIfAborted()
      return value
    },
  })
}

export function relationCandidatesQueryOptions(
  owner: string | undefined,
  id: string,
  q: string,
  enabled: boolean,
  fetcher: AccountQueryFetch,
) {
  return infiniteQueryOptions({
    queryKey: intelligenceKeys.candidates(owner, id, q),
    enabled: !!owner && !!id && enabled,
    initialPageParam: null as string | null,
    queryFn: async ({ signal, pageParam }) => {
      if (!owner) throw new Error('账号尚未确认')

      const value = await fetcher<RelationCandidatesView>(
        `/api/account/formulas/${id}/relations/candidates`,
        {
          query: { ...(q ? { q } : {}), ...(pageParam ? { cursor: pageParam } : {}) },
          headers: { 'x-account-id': owner },
          signal,
          retry: 0,
          timeout: 15000,
        },
      )

      signal.throwIfAborted()
      return value
    },
    getNextPageParam: (page) => page.nextCursor || undefined,
  })
}

export function recommendationHistoryQueryOptions(
  owner: string | undefined,
  id: string,
  enabled: boolean,
  fetcher: AccountQueryFetch,
) {
  return infiniteQueryOptions({
    queryKey: intelligenceKeys.recommendationHistory(owner, id),
    enabled: !!owner && !!id && enabled,
    initialPageParam: null as string | null,
    queryFn: async ({ signal, pageParam }) => {
      if (!owner) throw new Error('账号尚未确认')

      const value = await fetcher<RecommendationHistoryView>(
        `/api/account/formulas/${id}/recommendation-history`,
        {
          query: pageParam ? { cursor: pageParam } : undefined,
          headers: { 'x-account-id': owner },
          signal,
          retry: 0,
          timeout: 15000,
        },
      )

      signal.throwIfAborted()
      return value
    },
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  })
}

export function recommendationsQueryOptions(
  owner: string | undefined,
  id: string,
  fetcher: AccountQueryFetch,
) {
  return queryOptions({
    queryKey: intelligenceKeys.recommendations(owner, id),
    enabled: !!owner && !!id,
    queryFn: async ({ signal }) => {
      if (!owner) throw new Error('账号尚未确认')

      const value = await fetcher<RecommendationTaskView | null>(
        `/api/account/formulas/${id}/recommendations`,
        {
          headers: { 'x-account-id': owner },
          signal,
          retry: 0,
          timeout: 15000,
        },
      )

      signal.throwIfAborted()
      return value
    },
    refetchInterval: (query) =>
      ['QUEUED', 'PROCESSING'].includes(query.state.data?.status ?? '') ? 2000 : false,
  })
}

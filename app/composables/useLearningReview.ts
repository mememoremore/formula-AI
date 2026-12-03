import { computed, ref, watch, type Ref } from 'vue'
import { useInfiniteQuery } from '@tanstack/vue-query'
import type { FormulaLearningView, LearningRating, ReviewCard } from '#shared/schemas/learning'
import { reviewQueryOptions } from '~/queries/learning-queries'
import {
  currentQueryData,
  currentQueryError,
  isAccountQueryDenied,
  formulaQueryKeys,
} from '~/queries/formula-queries'
import { useAccountQueryOwner } from './useAccountQueryOwner'
import { useAccountMutation, isAccountWriteCancelled } from './useAccountMutation'
import { useAccountFetch } from './useAccountFetch'

export function useLearningReview(
  expectedOwner: Ref<string | undefined>,
  formulaId?: Ref<string | undefined>,
) {
  const owner = useAccountQueryOwner(expectedOwner)
  const fetcher = useAccountFetch()
  const client = useNuxtApp().$queryClient
  const scope = ref<'due' | 'all'>('due')
  const options = computed(() =>
    reviewQueryOptions(
      owner.value,
      formulaId?.value ? 'all' : scope.value,
      fetcher,
      formulaId?.value,
    ),
  )
  const query = useInfiniteQuery(options, client)
  const data = computed(() =>
    owner.value && !isAccountQueryDenied(query.error.value)
      ? currentQueryData(client, options.value.queryKey, query.data.value)
      : undefined,
  )
  const error = computed(() => currentQueryError(client, options.value.queryKey, query.error.value))
  const total = computed(() => data.value?.pages[0]?.total ?? 0)
  const dismissed = ref<string[]>([])
  const items = computed(
    () =>
      data.value?.pages
        .flatMap((page) => page.items)
        .filter((card) => !dismissed.value.includes(card.id)) ?? [],
  )
  const pending = ref<{ id: string; body: LearningRating }>()
  const feedback = ref('')
  const nextReviewAt = ref<string | null>(null)
  const mutation = useAccountMutation(
    'learning-review',
    (input: { id: string; body: LearningRating }, { owner, signal }) =>
      fetcher<FormulaLearningView>(`/api/account/formulas/${input.id}/review`, {
        method: 'POST',
        body: input.body,
        headers: { 'x-account-id': owner },
        signal,
        retry: 0,
        timeout: 20_000,
      }),
    (_value, input, account) => {
      void client.invalidateQueries({ queryKey: formulaQueryKeys.learning(account, input.id) })
      if (scope.value === 'due') dismissed.value = [...dismissed.value, input.id]
      void client.invalidateQueries({ queryKey: [...formulaQueryKeys.owner(account), 'review'] })
    },
    owner,
  )

  watch(
    owner,
    () => {
      dismissed.value = []
      pending.value = undefined
      feedback.value = ''
      nextReviewAt.value = null
    },
    { flush: 'sync' },
  )
  watch(scope, () => {
    dismissed.value = []
  })

  async function rate(card?: ReviewCard, rating?: LearningRating['rating']) {
    if (mutation.busy.value || !owner.value) return
    if (!pending.value) {
      if (!card || !rating || card.learning.contentChanged) return
      pending.value = {
        id: card.id,
        body: {
          requestKey: crypto.randomUUID(),
          expectedRevision: card.learning.revision,
          expectedVersionId: card.learning.currentVersionId,
          rating,
        },
      }
    }

    const identity = owner.value
    const input = { id: pending.value.id, body: { ...pending.value.body } }

    feedback.value = ''
    nextReviewAt.value = null
    try {
      const result = await mutation.execute(input)

      if (identity !== owner.value) return
      pending.value = undefined
      feedback.value = '本次复习已记录。'
      nextReviewAt.value = result.nextReviewAt
      return true
    } catch (cause) {
      if (isAccountWriteCancelled(cause) || identity !== owner.value) return

      const status = (cause as { statusCode?: number }).statusCode

      if (status && status >= 400 && status < 500) {
        pending.value = undefined
        feedback.value =
          status === 409
            ? '资料或复习状态已变化，请重新读取后核对。'
            : '评分未被接受，请重新读取或稍后重试。'
        await query.refetch()
      } else {
        feedback.value = '评分回执尚未确认。请确认原评分请求，原自评和请求键保持不变。'
      }
    }
  }

  async function reload() {
    if (pending.value || mutation.busy.value) return
    dismissed.value = []
    await query.refetch()
  }

  return {
    query,
    scope,
    items,
    total,
    error,
    pending,
    feedback,
    nextReviewAt,
    busy: mutation.busy,
    rate,
    reload,
  }
}

import { computed, ref, watch, type Ref } from 'vue'
import { useQuery } from '@tanstack/vue-query'
import type {
  FormulaLearningView,
  LearningGenerationInput,
  LearningGenerationView,
} from '#shared/schemas/learning'
import { learningGenerationQueryOptions } from '~/queries/learning-queries'
import { currentQueryData, isAccountQueryDenied, formulaQueryKeys } from '~/queries/formula-queries'
import { useAccountQueryOwner } from './useAccountQueryOwner'
import { useAccountMutation, isAccountWriteCancelled } from './useAccountMutation'
import { useAccountFetch } from './useAccountFetch'

/** A lost POST receipt is confirmed with the exact original body; reading never creates a task. */
export function useLearningGeneration(
  id: Ref<string>,
  expectedOwner: Ref<string | undefined>,
  learning: Ref<FormulaLearningView | undefined>,
) {
  const owner = useAccountQueryOwner(expectedOwner)
  const fetcher = useAccountFetch()
  const client = useNuxtApp().$queryClient
  const options = computed(() => learningGenerationQueryOptions(owner.value, id.value, fetcher))
  const query = useQuery(options, client)
  const task = computed(() =>
    owner.value && !isAccountQueryDenied(query.error.value)
      ? currentQueryData(client, options.value.queryKey, query.data.value)
      : undefined,
  )
  const pending = ref<LearningGenerationInput>()
  const feedback = ref('')
  const running = computed(() => ['QUEUED', 'PROCESSING'].includes(task.value?.status ?? ''))
  const mutation = useAccountMutation(
    'learning-generate',
    (input: { id: string; body: LearningGenerationInput }, { owner, signal }) =>
      fetcher<LearningGenerationView>(`/api/account/formulas/${input.id}/learning/questions`, {
        method: 'POST',
        body: input.body,
        headers: { 'x-account-id': owner },
        signal,
        retry: 0,
        timeout: 20_000,
      }),
    (value, input, account) =>
      client.setQueryData(formulaQueryKeys.learningGeneration(account, input.id), value),
    owner,
  )

  watch(
    [owner, id],
    () => {
      pending.value = undefined
      feedback.value = ''
    },
    { flush: 'sync' },
  )

  async function generate() {
    if (
      !learning.value ||
      (!pending.value && learning.value.revision === 0) ||
      !owner.value ||
      mutation.busy.value ||
      (!pending.value && running.value)
    )
      return
    pending.value ??= {
      requestKey: crypto.randomUUID(),
      expectedRevision: learning.value.revision,
      expectedVersionId: learning.value.currentVersionId,
    }

    const identity = owner.value + ':' + id.value
    const body = { ...pending.value }

    feedback.value = ''
    try {
      await client.cancelQueries({ queryKey: options.value.queryKey, exact: true })
      if (identity !== owner.value + ':' + id.value) return
      await mutation.execute({ id: id.value, body })
      if (identity !== owner.value + ':' + id.value) return
      pending.value = undefined
    } catch (cause) {
      if (isAccountWriteCancelled(cause) || identity !== owner.value + ':' + id.value) return

      const status = (cause as { statusCode?: number }).statusCode

      if (status && status >= 400 && status < 500) {
        pending.value = undefined
        feedback.value =
          status === 409
            ? '学习资料已变化，请重新读取后生成。'
            : '生成未被接受，请检查额度和账号后重试。'
      } else {
        feedback.value =
          '尚未确认生成请求的回执。请确认原请求；不会创建新的生成请求。也可重新读取最近任务。'
      }
    }
  }

  return { query, task, pending, feedback, running, busy: mutation.busy, generate }
}

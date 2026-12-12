import { computed, ref, watch, onMounted, onScopeDispose, type Ref } from 'vue'
import { useInfiniteQuery, useQuery, type InfiniteData } from '@tanstack/vue-query'
import {
  isFormulaRecommendation,
  recommendationInputSchema,
  type RecommendationHistoryView,
  type RecommendationInput,
  type RecommendationTaskView,
} from '#shared/schemas/formula-recommendations'
import type { FormulaLearningView } from '#shared/schemas/learning'
import { learningQueryOptions } from '~/queries/learning-queries'
import {
  intelligenceKeys,
  recommendationHistoryQueryOptions,
  recommendationsQueryOptions,
} from '~/queries/intelligence-queries'
import { currentQueryData, isAccountQueryDenied, formulaQueryKeys } from '~/queries/formula-queries'
import { useAccountFetch } from './useAccountFetch'
import { useAccountQueryOwner } from './useAccountQueryOwner'
import { workspaceFeedback } from '~/utils/workspace-feedback'
import { usageInvalidated } from '~/utils/account-cache'
import { useFormulaViewsInvalidation } from './useFormulaViewsInvalidation'

/** Read-only polling is separate from the explicit, frozen generation request. */
export function useFormulaRecommendations(
  id: Ref<string>,
  expectedOwner: Ref<string | undefined>,
  version: Ref<string>,
) {
  const owner = useAccountQueryOwner(expectedOwner)
  const fetcher = useAccountFetch()
  const client = useNuxtApp().$queryClient
  const invalidateFormulaViews = useFormulaViewsInvalidation()
  const options = computed(() => recommendationsQueryOptions(owner.value, id.value, fetcher))
  const query = useQuery(options, client)
  const historyOpen = ref(false)
  const historyOptions = computed(() =>
    recommendationHistoryQueryOptions(owner.value, id.value, historyOpen.value, fetcher),
  )
  const historyQuery = useInfiniteQuery(historyOptions, client)
  const history = computed(() =>
    owner.value && !isAccountQueryDenied(historyQuery.error.value)
      ? (currentQueryData(
          client,
          historyOptions.value.queryKey,
          historyQuery.data.value,
        )?.pages.flatMap((page) => page.tasks) ?? [])
      : [],
  )
  const learningOptions = computed(() => learningQueryOptions(owner.value, id.value, fetcher))
  const learningQuery = useQuery(learningOptions, client)
  const learning = computed<FormulaLearningView | undefined>(() =>
    owner.value && !isAccountQueryDenied(learningQuery.error.value)
      ? currentQueryData(client, learningOptions.value.queryKey, learningQuery.data.value)
      : undefined,
  )
  const task = computed(() =>
    owner.value && !isAccountQueryDenied(query.error.value)
      ? currentQueryData(client, options.value.queryKey, query.data.value)
      : undefined,
  )
  const pending = ref<RecommendationInput>()
  const feedback = ref('')
  const busy = ref(false)
  const retryingRead = ref(false)
  const recoveryBlocked = ref(false)
  const running = computed(() => ['QUEUED', 'PROCESSING'].includes(task.value?.status ?? ''))
  let active: AbortController | undefined
  let epoch = 0
  let generating = false

  function storageKey(account: string, formulaId: string) {
    return 'formula-recommendation-receipt:' + account + ':' + formulaId
  }

  function recover() {
    if (!owner.value || typeof sessionStorage === 'undefined') return
    try {
      const raw = sessionStorage.getItem(storageKey(owner.value, id.value))

      pending.value = raw ? recommendationInputSchema.parse(JSON.parse(raw)) : undefined
    } catch {
      recoveryBlocked.value = true
      feedback.value = '无法读取上次请求回执，请先核对任务中心，暂不创建新请求。'
    }
  }

  function cancel() {
    epoch++
    active?.abort()
    active = undefined
    generating = false
    busy.value = false
    retryingRead.value = false
  }

  watch(
    [owner, id],
    () => {
      cancel()
      pending.value = undefined
      historyOpen.value = false
      feedback.value = ''
      recoveryBlocked.value = false
      if (import.meta.client) recover()
    },
    { flush: 'sync' },
  )
  watch(
    [version, () => learning.value?.revision],
    () => {
      if (generating || retryingRead.value) cancel()
    },
    { flush: 'sync' },
  )
  onMounted(recover)
  onScopeDispose(cancel)

  async function generate() {
    if (
      !owner.value ||
      busy.value ||
      recoveryBlocked.value ||
      (!pending.value && (running.value || !learning.value || learning.value.contentChanged))
    )
      return

    const account = owner.value
    const formulaId = id.value
    const current = ++epoch
    const controller = new AbortController()

    pending.value ??= {
      requestKey: crypto.randomUUID(),
      expectedVersionId: version.value,
      expectedLearningRevision: learning.value!.revision,
    }

    const body = recommendationInputSchema.parse(pending.value)

    active = controller
    generating = true
    busy.value = true
    feedback.value = ''

    let dispatched = false

    try {
      sessionStorage.setItem(storageKey(account, formulaId), JSON.stringify(body))
      dispatched = true
      await client.cancelQueries({ queryKey: options.value.queryKey, exact: true })
      if (current !== epoch || controller.signal.aborted) return

      const value = await fetcher<RecommendationTaskView>(
        `/api/account/formulas/${formulaId}/recommendations`,
        {
          method: 'POST',
          body,
          headers: { 'x-account-id': account },
          signal: controller.signal,
          retry: 0,
          timeout: 20000,
        },
      )

      if (current !== epoch || controller.signal.aborted || owner.value !== account) return
      client.setQueryData(intelligenceKeys.recommendations(account, formulaId), value)
      sessionStorage.removeItem(storageKey(account, formulaId))
      pending.value = undefined
      void client.invalidateQueries({ queryKey: historyOptions.value.queryKey, exact: true })
      clearNuxtData(usageInvalidated)
      void client.invalidateQueries({
        queryKey: [...formulaQueryKeys.owner(account), 'task-center'],
      })
    } catch (error) {
      if (current !== epoch || controller.signal.aborted || owner.value !== account) return

      const status = (error as { statusCode?: number }).statusCode

      if (dispatched && status && status >= 400 && status < 500) {
        pending.value = undefined
        try {
          sessionStorage.removeItem(storageKey(account, formulaId))
        } catch {}
        feedback.value = workspaceFeedback(
          error,
          '请求未被接受，请重新读取公式和已保存资料后重试。',
        )
      } else {
        feedback.value = dispatched
          ? '回执尚未确认，请确认原推荐请求；原请求键和资料快照保持不变。'
          : '无法保存请求回执，尚未发送。请检查浏览器存储权限后确认原请求。'
      }
    } finally {
      if (current === epoch) {
        busy.value = false
        generating = false
        active = undefined
      }
    }
  }

  async function retryReadOrGenerate() {
    if (!owner.value || busy.value || retryingRead.value) return
    if (!query.isError.value) return generate()

    const current = epoch

    retryingRead.value = true
    try {
      const result = await query.refetch({ cancelRefetch: false })

      if (current !== epoch || !result.isSuccess) return

      const existing = result.data

      if (
        !pending.value &&
        (running.value ||
          (existing?.status === 'COMPLETED' && existing.items.some(isFormulaRecommendation)))
      )
        return
    } finally {
      if (current === epoch) retryingRead.value = false
    }

    await generate()
  }

  async function save(index: number, selected = task.value) {
    if (
      !owner.value ||
      busy.value ||
      selected?.status !== 'COMPLETED' ||
      selected.formulaId !== id.value ||
      !isFormulaRecommendation(selected.items[index])
    )
      return

    const account = owner.value
    const formulaId = id.value
    const taskId = selected.id
    const current = ++epoch
    const controller = new AbortController()

    active = controller
    busy.value = true
    feedback.value = ''
    try {
      await Promise.all([
        client.cancelQueries({ queryKey: options.value.queryKey, exact: true }),
        client.cancelQueries({ queryKey: historyOptions.value.queryKey, exact: true }),
      ])
      if (current !== epoch || controller.signal.aborted) return

      const result = await fetcher<{ id: string; replayed: boolean }>(
        `/api/account/recommendations/${taskId}/save`,
        {
          method: 'POST',
          body: { index },
          headers: { 'x-account-id': account },
          signal: controller.signal,
          retry: 0,
          timeout: 20000,
        },
      )

      if (current !== epoch || controller.signal.aborted || owner.value !== account) return

      function withSavedCandidate(value: RecommendationTaskView) {
        if (value.id !== taskId) return value
        return {
          ...value,
          savedFormulaIds: value.savedFormulaIds.map((saved, i) =>
            i === index ? result.id : saved,
          ),
        }
      }

      client.setQueryData<RecommendationTaskView | null>(
        intelligenceKeys.recommendations(account, formulaId),
        (value) => value && withSavedCandidate(value),
      )
      client.setQueryData<InfiniteData<RecommendationHistoryView>>(
        intelligenceKeys.recommendationHistory(account, formulaId),
        (value) =>
          value && {
            ...value,
            pages: value.pages.map((page) => ({
              ...page,
              tasks: page.tasks.map(withSavedCandidate),
            })),
          },
      )
      clearNuxtData(
        (key) => key === 'account-profile-stats-' + account || key === 'account-overview',
      )
      void invalidateFormulaViews(account)
      feedback.value = '已保存为独立公式。'
      return result.id
    } catch (error) {
      if (current === epoch && !controller.signal.aborted)
        feedback.value = workspaceFeedback(
          error,
          '保存回执尚未确认，可再次确认保存同一候选，不会重复创建。',
        )
    } finally {
      if (current === epoch) {
        busy.value = false
        active = undefined
      }
    }
  }

  return {
    owner,
    query,
    task,
    learningQuery,
    learning,
    pending,
    feedback,
    busy,
    retryingRead,
    recoveryBlocked,
    running,
    historyOpen,
    historyQuery,
    history,
    generate,
    retryReadOrGenerate,
    save,
  }
}

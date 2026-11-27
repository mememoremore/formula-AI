import { computed, onScopeDispose, ref, toValue, watch, type MaybeRefOrGetter } from 'vue'
import { useQuery, useQueryClient } from '@tanstack/vue-query'
import type { RecognitionBatchState } from '#shared/types/recognition-batch'
import { acceptBatchSnapshot } from '../utils/recognition-batch-state'
import {
  formulaQueryKeys,
  currentQueryData,
  isAccountQueryDenied,
} from '../queries/formula-queries'
import { workspaceFeedback } from '../utils/workspace-feedback'
import { recognitionInvalidates } from '../utils/recognition-state'
import { usageInvalidated } from '../utils/account-cache'
import { useAccountQueryOwner } from './useAccountQueryOwner'
import { useAccountFetch } from './useAccountFetch'

export const batchQueryKeys = {
  list: (owner: string | undefined) =>
    [...formulaQueryKeys.owner(owner), 'recognition-batches', 'list'] as const,
  detail: (owner: string | undefined, id: string) =>
    [...formulaQueryKeys.owner(owner), 'recognition-batches', id] as const,
}

export function useRecognitionBatch(
  id: MaybeRefOrGetter<string>,
  expected: MaybeRefOrGetter<string | undefined>,
) {
  const owner = useAccountQueryOwner(expected)
  const fetcher = useAccountFetch()
  const client = useQueryClient()
  const busy = ref(false)
  const feedback = ref('')
  let command: { path: string; body: Record<string, unknown> } | undefined
  let controller: AbortController | undefined
  let disposed = false
  const options = computed(() => {
    const account = owner.value
    const batchId = toValue(id)
    const key = batchQueryKeys.detail(account, batchId)

    return {
      queryKey: key,
      enabled: !!account && !!batchId,
      staleTime: 0,
      queryFn: async ({ signal }: { signal: AbortSignal }) => {
        if (!account) throw new Error('请先确认账号。')

        const next = await fetcher<RecognitionBatchState>(
          '/api/account/recognition-batches/' + encodeURIComponent(batchId),
          {
            signal,
            retry: 0,
            timeout: 15_000,
            headers: { 'x-account-id': account },
          },
        )

        signal.throwIfAborted()
        return acceptBatchSnapshot(client.getQueryData<RecognitionBatchState>(key), next)
      },
      refetchInterval: (query: { state: { data: RecognitionBatchState | undefined } }) =>
        ['FINISHED', 'PAUSED', 'STOPPED'].includes(query.state.data?.status ?? '') ? false : 2000,
    }
  })
  const query = useQuery(options, client)
  const data = computed(() =>
    owner.value && !isAccountQueryDenied(query.error.value)
      ? currentQueryData(client, options.value.queryKey, query.data.value)
      : undefined,
  )

  function cancel() {
    controller?.abort()
    controller = undefined
    command = undefined
    busy.value = false
    feedback.value = ''
  }

  watch([owner, () => toValue(id)], cancel, { flush: 'sync' })
  onScopeDispose(() => {
    disposed = true
    cancel()
  })
  watch(
    () => data.value?.regions.filter((region) => region.status === 'COMPLETED').length,
    (count, old) => {
      if (count && count !== old && owner.value) {
        clearNuxtData((key) => recognitionInvalidates(key, 'completed') || usageInvalidated(key))
        void client.invalidateQueries({ queryKey: formulaQueryKeys.libraries(owner.value) })
      }
    },
  )

  watch(
    () => data.value?.regions.map((region) => region.taskId ?? '').join(','),
    (tasks, previous) => {
      if (owner.value && tasks && tasks !== previous)
        clearNuxtData((key) => usageInvalidated(key) || key === 'account-overview')
    },
  )

  async function send(path: string, body: Record<string, unknown>) {
    const account = owner.value
    const batchId = toValue(id)

    if (!account || busy.value || !data.value) return

    const active = new AbortController()

    controller = active
    busy.value = true
    feedback.value = ''
    command ??= { path, body }
    try {
      const next = await fetcher<RecognitionBatchState>(
        '/api/account/recognition-batches/' + encodeURIComponent(batchId) + command.path,
        {
          method: 'POST',
          body: command.body,
          signal: active.signal,
          retry: 0,
          timeout: 30_000,
          headers: { 'x-account-id': account },
        },
      )

      active.signal.throwIfAborted()
      if (disposed || account !== owner.value || batchId !== toValue(id)) return

      const key = batchQueryKeys.detail(account, batchId)

      client.setQueryData(
        key,
        acceptBatchSnapshot(client.getQueryData<RecognitionBatchState>(key), next),
      )
      command = undefined
      clearNuxtData((key) => recognitionInvalidates(key, 'submitted'))
      void client.invalidateQueries({ queryKey: batchQueryKeys.list(account) })
    } catch (cause) {
      if (active.signal.aborted || controller !== active) return

      const status = (cause as { statusCode?: number }).statusCode

      if ([400, 401, 403, 404, 409, 422, 429].includes(status ?? 0)) command = undefined
      feedback.value = workspaceFeedback(cause, '操作结果暂未确认，请点击“确认上次操作”。')
      void query.refetch()
    } finally {
      if (controller === active) {
        controller = undefined
        busy.value = false
      }
    }
  }

  return {
    data,
    busy,
    feedback,
    error: query.error,
    refreshing: query.isFetching,
    reload: query.refetch,
    uncertain: computed(() => !!feedback.value && !!command),
    stop: () => data.value && send('/stop', { expectedRevision: data.value.revision }),
    resume: () =>
      data.value &&
      send('/resume', { requestKey: crypto.randomUUID(), expectedRevision: data.value.revision }),
    retry: (regionId: string, attempt: number) =>
      send('/regions/' + encodeURIComponent(regionId) + '/retry', {
        requestKey: crypto.randomUUID(),
        expectedAttempt: attempt,
      }),
    replace: (regionId: string, attempt: number, fileId: string) =>
      send('/regions/' + encodeURIComponent(regionId) + '/replace', {
        requestKey: crypto.randomUUID(),
        expectedAttempt: attempt,
        fileId,
      }),
    confirm: () => command && send(command.path, command.body),
  }
}

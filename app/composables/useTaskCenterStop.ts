import { computed, ref, shallowRef, watch } from 'vue'
import type { TaskCenterItem } from '#shared/task-center'
import { useAccountQueryOwner } from './useAccountQueryOwner'
import { useAccountFetch } from './useAccountFetch'
import { useAccountMutation, isAccountWriteCancelled } from './useAccountMutation'
import { useFormulaViewsInvalidation } from './useFormulaViewsInvalidation'
import { chatSubmissionInvalidated } from '../utils/account-cache'
import { workspaceFeedback } from '../utils/workspace-feedback'

interface StopCommand {
  path: string
  body:
    | { expectedRevision: number }
    | { kind: Exclude<TaskCenterItem['kind'], 'batch' | 'chat'> }
    | Record<string, never>
  conversationId?: string
}

function stopCommand(item: TaskCenterItem): StopCommand | undefined {
  if (item.stop?.kind === 'task')
    return {
      path: '/api/account/tasks/' + encodeURIComponent(item.id) + '/stop',
      body: { kind: item.stop.operation },
    }
  if (item.kind === 'batch' && item.stop?.kind === 'batch')
    return {
      path: '/api/account/recognition-batches/' + encodeURIComponent(item.id) + '/stop',
      body: { expectedRevision: item.stop.revision },
    }
  if (item.kind === 'chat' && item.stop?.kind === 'chat')
    return {
      path:
        '/api/account/conversations/' +
        encodeURIComponent(item.stop.conversationId) +
        '/turns/' +
        encodeURIComponent(item.id) +
        '/cancel',
      body: {},
      conversationId: item.stop.conversationId,
    }
}

/** Freeze the existing business command; a lost response must never invent another stop intent. */
export function useTaskCenterStop() {
  const owner = useAccountQueryOwner()
  const fetcher = useAccountFetch()
  const invalidate = useFormulaViewsInvalidation()
  const target = shallowRef<TaskCenterItem>()
  const command = shallowRef<StopCommand>()
  const open = ref(false)
  const state = ref<'confirm' | 'uncertain' | 'conflict' | 'rejected'>('confirm')
  const feedback = ref('')
  const mutation = useAccountMutation(
    'task-center-stop',
    (input: StopCommand, { owner, signal }) =>
      fetcher(input.path, {
        method: 'POST',
        body: input.body,
        headers: { 'x-account-id': owner },
        signal,
        retry: 0,
        timeout: 20_000,
      }),
    (_result, input, account) => {
      void invalidate(account)
      if (input.conversationId)
        clearNuxtData(
          (key) =>
            chatSubmissionInvalidated(key) ||
            key === 'account-conversation-' + account + '-' + input.conversationId,
        )
    },
  )
  const busy = mutation.busy

  function clear() {
    target.value = undefined
    command.value = undefined
    open.value = false
    state.value = 'confirm'
    feedback.value = ''
  }

  watch(owner, clear, { flush: 'sync' })

  function prepare(item: TaskCenterItem) {
    if (!owner.value || busy.value || command.value) return

    const next = stopCommand(item)

    if (!next) return
    target.value = { ...item, stop: item.stop ? { ...item.stop } : null }
    command.value = next
    feedback.value = ''
    state.value = 'confirm'
    open.value = true
  }

  function close() {
    if (busy.value) return
    if (state.value === 'uncertain') open.value = false
    else clear()
  }

  async function confirm() {
    if (!command.value || busy.value || state.value === 'conflict' || state.value === 'rejected')
      return

    const input = command.value
    const account = owner.value

    try {
      await mutation.execute(input)
      if (account !== owner.value || command.value !== input) return

      const batch = target.value?.kind === 'batch'

      clear()
      feedback.value = batch
        ? '停止操作已确认，已有结果保留；已接受的任务仍可能收尾。'
        : '停止操作已确认，已有内容保留。'
    } catch (error) {
      if (isAccountWriteCancelled(error) || account !== owner.value || command.value !== input)
        return

      const code =
        (error as { statusCode?: number; status?: number }).statusCode ??
        (error as { status?: number }).status

      if (code === 409) {
        state.value = 'conflict'
        feedback.value = '任务状态已变化，请刷新任务状态后再操作。'
      } else if (code && [400, 401, 403, 404, 410, 429].includes(code)) {
        state.value = 'rejected'
        feedback.value = workspaceFeedback(error, '当前无法停止，请刷新任务状态后再操作。')
      } else {
        state.value = 'uncertain'
        feedback.value = '停止结果暂时无法确认。请确认原停止操作，或查看任务详情。'
      }
    }
  }

  return {
    target,
    open,
    state,
    feedback,
    busy,
    locked: computed(() => busy.value || !!command.value),
    hasUncertain: computed(() => state.value === 'uncertain' && !!command.value),
    prepare,
    confirm,
    close,
    clear,
    reopen: () => {
      if (command.value) open.value = true
    },
  }
}

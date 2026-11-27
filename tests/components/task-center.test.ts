import { test, expect, vi, beforeEach, afterEach } from 'vitest'
import { defineComponent, h, reactive, ref } from 'vue'
import { mount, flushPromises } from '@vue/test-utils'
import { VueQueryPlugin } from '@tanstack/vue-query'
import { useTaskCenter } from '../../app/composables/useTaskCenter'
import { useTaskCenterStop } from '../../app/composables/useTaskCenterStop'
import { createAccountQueryClient } from '../../app/queries/formula-queries'
import type { TaskCenterItem, TaskCenterPage } from '../../shared/task-center'

const session = ref<{ user: { id: string } | null }>({ user: { id: 'owner-a' } })
const route = reactive({ query: {} as Record<string, string> })
const transport = vi.fn()
const clearLegacy = vi.fn()
let client: ReturnType<typeof createAccountQueryClient>
function host<T>(setup: () => T) {
  let state!: T
  const wrapper = mount(
    defineComponent({
      setup() {
        state = setup()
        return () => h('div')
      },
    }),
    {
      global: { plugins: [[VueQueryPlugin, { queryClient: client }]] },
    },
  )
  return { state, wrapper }
}
function task(id: string, kind: TaskCenterItem['kind'] = 'recognition'): TaskCenterItem {
  return {
    id,
    kind,
    title: id,
    status: 'running',
    createdAt: '2026-11-10T00:00:00Z',
    errorMessage: null,
    to: '/recognitions/' + id,
    progress: null,
    stop:
      kind === 'batch'
        ? { kind: 'batch', revision: 7 }
        : kind === 'chat'
          ? { kind: 'chat', conversationId: 'conversation' }
          : null,
  }
}
function page(
  items: TaskCenterItem[],
  activeCount = 0,
  nextCursor: string | null = null,
): TaskCenterPage {
  return { items, activeCount, attentionCount: 2, nextCursor }
}

beforeEach(() => {
  client = createAccountQueryClient()
  session.value = { user: { id: 'owner-a' } }
  route.query = {}
  transport.mockReset()
  clearLegacy.mockReset()
  vi.stubGlobal('useNuxtApp', () => ({ $queryClient: client, $accountFetch: transport }))
  vi.stubGlobal('useNuxtData', () => ({ data: session }))
  vi.stubGlobal('useRoute', () => route)
  vi.stubGlobal('clearNuxtData', clearLegacy)
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
})
afterEach(() => {
  client.clear()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

test('task identity includes kind; route filtering hides old items before the new request resolves', async () => {
  transport.mockResolvedValueOnce(page([task('same'), task('same', 'chat')]))
  const { state, wrapper } = host(useTaskCenter)
  await state.ready
  await flushPromises()
  expect(state.items.value).toHaveLength(2)
  let finish!: (value: TaskCenterPage) => void
  transport.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve
    }),
  )
  route.query = { kind: 'chat', state: 'attention' }
  expect(state.items.value).toEqual([])
  await flushPromises()
  expect(transport.mock.calls[1]![1].query).toEqual({ kind: 'chat', state: 'attention' })
  finish(page([task('filtered', 'chat')], 5))
  await flushPromises()
  expect(state.activeCount.value).toBe(5)
  expect(state.attentionCount.value).toBe(2)
  wrapper.unmount()
})

test('owner change aborts and rejects a late list response', async () => {
  let finish!: (value: TaskCenterPage) => void
  transport
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve
      }),
    )
    .mockResolvedValue(page([task('owner-b-item')]))
  const { state, wrapper } = host(useTaskCenter)
  const signal = transport.mock.calls[0]![1].signal as AbortSignal
  session.value = { user: { id: 'owner-b' } }
  expect(state.items.value).toEqual([])
  await flushPromises()
  expect(signal.aborted).toBe(true)
  finish(page([task('private-a')]))
  await flushPromises()
  expect(state.items.value.map((item) => item.id)).toEqual(['owner-b-item'])
  wrapper.unmount()
})

test('visible active tasks refresh at 5 seconds; hidden tabs and unmounted pages do not poll', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  transport.mockResolvedValue(page([task('running')], 1))
  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
  const { state, wrapper } = host(useTaskCenter)
  await state.ready
  await flushPromises()
  await vi.advanceTimersByTimeAsync(4999)
  expect(transport).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(1)
  expect(transport).toHaveBeenCalledTimes(2)
  visibility.mockReturnValue('hidden')
  document.dispatchEvent(new Event('visibilitychange'))
  await vi.advanceTimersByTimeAsync(20000)
  expect(transport).toHaveBeenCalledTimes(2)
  wrapper.unmount()
  await vi.advanceTimersByTimeAsync(20000)
  expect(transport).toHaveBeenCalledTimes(2)
})

test('idle lists refresh at 30 seconds and history paging pauses polling; returning latest preserves the first page on failure', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const first = page([task('first')], 0, 'cursor')
  transport.mockResolvedValue(first)
  const { state, wrapper } = host(useTaskCenter)
  await state.ready
  await flushPromises()
  await vi.advanceTimersByTimeAsync(29999)
  expect(transport).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(1)
  expect(transport).toHaveBeenCalledTimes(2)
  transport.mockResolvedValueOnce(page([task('old')]))
  await state.loadMore()
  await flushPromises()
  expect(state.hasHistory.value).toBe(true)
  const previousCalls = transport.mock.calls.length
  await vi.advanceTimersByTimeAsync(60000)
  expect(transport).toHaveBeenCalledTimes(previousCalls)
  transport.mockRejectedValueOnce(new Error('offline'))
  expect(await state.returnLatest()).toBe(false)
  await flushPromises()
  expect(state.items.value.map((item) => item.id)).toEqual(['first'])
  expect(state.hasHistory.value).toBe(false)
  expect(transport.mock.calls.at(-1)![1].query).toEqual({ kind: 'all', state: 'open' })
  wrapper.unmount()
})

test('lost stop response retains the exact command even if the displayed revision later changes', async () => {
  const { state, wrapper } = host(useTaskCenterStop)
  const item = task('batch-id', 'batch')
  state.prepare(item)
  transport.mockRejectedValueOnce(new Error('lost response'))
  await state.confirm()
  expect(state.hasUncertain.value).toBe(true)
  state.close()
  expect(state.open.value).toBe(false)
  state.prepare(task('other', 'chat'))
  expect(state.target.value?.id).toBe('batch-id')
  item.stop = { kind: 'batch', revision: 99 }
  state.reopen()
  transport.mockResolvedValueOnce({})
  await state.confirm()
  expect(transport).toHaveBeenCalledTimes(2)
  expect(transport.mock.calls[0]![0]).toBe('/api/account/recognition-batches/batch-id/stop')
  expect(transport.mock.calls[1]![1].body).toEqual({ expectedRevision: 7 })
  expect(transport.mock.calls[1]![1].retry).toBe(0)
  expect(state.target.value).toBeUndefined()
  wrapper.unmount()
})

test('409 requires refreshed state rather than retrying an obsolete stop; unsupported task types have no command', async () => {
  const { state, wrapper } = host(useTaskCenterStop)
  state.prepare(task('single'))
  expect(state.target.value).toBeUndefined()
  state.prepare(task('batch', 'batch'))
  transport.mockRejectedValueOnce({ statusCode: 409 })
  await state.confirm()
  expect(state.state.value).toBe('conflict')
  await state.confirm()
  expect(transport).toHaveBeenCalledTimes(1)
  expect(state.feedback.value).toContain('刷新')
  wrapper.unmount()
})

test('chat stopping uses the existing cancel path and invalidates its conversation snapshot', async () => {
  const { state, wrapper } = host(useTaskCenterStop)
  state.prepare(task('turn', 'chat'))
  transport.mockResolvedValueOnce({})
  await state.confirm()
  expect(transport.mock.calls[0]![0]).toBe(
    '/api/account/conversations/conversation/turns/turn/cancel',
  )
  const predicates = clearLegacy.mock.calls
    .map((call) => call[0])
    .filter((value) => typeof value === 'function') as ((key: string) => boolean)[]
  expect(
    predicates.some((predicate) => predicate('account-conversation-owner-a-conversation')),
  ).toBe(true)
  expect(predicates.some((predicate) => predicate('account-conversations-owner-a'))).toBe(true)
  wrapper.unmount()
})

test('a late stop response cannot update another account or leave a pending command', async () => {
  const { state, wrapper } = host(useTaskCenterStop)
  state.prepare(task('batch', 'batch'))
  let finish!: (value: unknown) => void
  transport.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve
    }),
  )
  const run = state.confirm()
  session.value = { user: { id: 'owner-b' } }
  finish({})
  await run
  expect(state.target.value).toBeUndefined()
  expect(state.feedback.value).toBe('')
  expect(clearLegacy).not.toHaveBeenCalled()
  wrapper.unmount()
})

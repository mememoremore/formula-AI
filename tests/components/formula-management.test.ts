import { test, expect, vi, beforeEach, afterEach } from 'vitest'
import { defineComponent, effectScope, h, ref } from 'vue'
import { mount, flushPromises } from '@vue/test-utils'
import { VueQueryPlugin } from '@tanstack/vue-query'
import { useBulkSelection } from '../../app/composables/useBulkSelection'
import { useRecycleBin } from '../../app/composables/useRecycleBin'
import { useFormulaManagementMutations } from '../../app/composables/useFormulaManagementMutations'
import { createAccountQueryClient, formulaQueryKeys } from '../../app/queries/formula-queries'
import { workspaceFeedback } from '../../app/utils/workspace-feedback'
import type { RecycleBinPage } from '../../shared/types/formula-management'

const session = ref<{ user: { id: string } | null }>({ user: { id: 'owner-a' } })
const transport = vi.fn()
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
function recycle(ids: string[], nextCursor: string | null = null): RecycleBinPage {
  return {
    items: ids.map((id) => ({
      id,
      title: id,
      latex: 'x',
      deletedAt: '2026-11-10T00:00:00Z',
      expiresAt: '2026-11-20T00:00:00Z',
    })),
    nextCursor,
    serverNow: '2026-11-10T00:00:00Z',
  }
}

beforeEach(() => {
  client = createAccountQueryClient()
  session.value = { user: { id: 'owner-a' } }
  transport.mockReset()
  vi.stubGlobal('useNuxtApp', () => ({ $queryClient: client, $accountFetch: transport }))
  vi.stubGlobal('useNuxtData', () => ({ data: session }))
  vi.stubGlobal('clearNuxtData', vi.fn())
})
afterEach(() => {
  client.clear()
  vi.unstubAllGlobals()
})

test('selection caps explicit select-all at 100; pagination never selects new rows', () => {
  const scope = effectScope()
  const items = ref(Array.from({ length: 2 }, (_, index) => ({ id: String(index) })))
  const selection = scope.run(() => useBulkSelection(items, 'owner:filter'))!
  selection.selectAll()
  items.value.push({ id: 'extra' })
  expect(selection.selected.value).toEqual(['0', '1'])
  items.value = Array.from({ length: 110 }, (_, index) => ({ id: String(index) }))
  selection.selectAll()
  expect(selection.selected.value).toHaveLength(100)
  selection.toggle('109')
  expect(selection.selected.value).toHaveLength(100)
  scope.stop()
})

test('filter or owner context clears selection synchronously; disappeared rows are pruned', () => {
  const scope = effectScope()
  const items = ref([{ id: 'one' }, { id: 'two' }])
  const context = ref('owner-a:all')
  const selection = scope.run(() => useBulkSelection(items, context))!
  selection.selectAll()
  items.value = [{ id: 'two' }]
  expect(selection.selected.value).toEqual(['two'])
  context.value = 'owner-a:favorites'
  expect(selection.selected.value).toEqual([])
  selection.toggle('two')
  context.value = 'owner-b:favorites'
  expect(selection.selected.value).toEqual([])
  scope.stop()
})

test('locked confirmation does not change selected IDs and rejects invisible IDs', () => {
  const scope = effectScope()
  const locked = ref(false)
  const selection = scope.run(() =>
    useBulkSelection([{ id: 'one' }, { id: 'two' }], 'owner', locked),
  )!
  selection.toggle('one')
  locked.value = true
  selection.toggle('one')
  selection.selectAll()
  expect(selection.selected.value).toEqual(['one'])
  locked.value = false
  selection.toggle('foreign')
  expect(selection.selected.value).toEqual(['one'])
  scope.stop()
})

test('recycle pages merge by ID and use cursor without copying a second remote list', async () => {
  transport
    .mockResolvedValueOnce(recycle(['one'], 'one'))
    .mockResolvedValueOnce(recycle(['one', 'two']))
  const { state, wrapper } = host(useRecycleBin)
  await state.ready
  await flushPromises()
  expect(state.items.value.map((item) => item.id)).toEqual(['one'])
  await state.loadMore()
  await flushPromises()
  expect(state.items.value.map((item) => item.id)).toEqual(['one', 'two'])
  expect(transport.mock.calls[1]![1].query).toEqual({ cursor: 'one' })
  wrapper.unmount()
})

test('switching owner hides old recycle items immediately and rejects the late response', async () => {
  let finish!: (value: RecycleBinPage) => void
  transport
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        }),
    )
    .mockResolvedValue(recycle(['owner-b-item']))
  const { state, wrapper } = host(useRecycleBin)
  const signal = transport.mock.calls[0]![1].signal as AbortSignal
  session.value = { user: { id: 'owner-b' } }
  expect(state.items.value).toEqual([])
  await flushPromises()
  expect(signal.aborted).toBe(true)
  finish(recycle(['private-a']))
  await flushPromises()
  expect(state.items.value.map((item) => item.id)).toEqual(['owner-b-item'])
  wrapper.unmount()
})

test('confirmed management writes invalidate recycle and formula namespaces without automatic retry', async () => {
  const recycleKey = [...formulaQueryKeys.owner('owner-a'), 'recycle-bin']
  const categoryKey = formulaQueryKeys.categories('owner-a')
  client.setQueryData(recycleKey, { pages: [recycle([])], pageParams: [null] })
  client.setQueryData(categoryKey, { items: [], totalCount: 1, uncategorizedCount: 1 })
  transport.mockResolvedValue({ ids: ['one'], changedCount: 1 })
  const { state, wrapper } = host(useFormulaManagementMutations)
  const input = { items: [{ id: 'one', deletedAt: '2026-11-10T00:00:00Z' }] }
  await state.restore.execute(input)
  expect(transport).toHaveBeenCalledTimes(1)
  expect(transport.mock.calls[0]![1].retry).toBe(0)
  expect(transport.mock.calls[0]![1].body).toEqual(input)
  expect(client.getQueryState(recycleKey)?.isInvalidated).toBe(true)
  expect(client.getQueryState(categoryKey)?.isInvalidated).toBe(true)
  wrapper.unmount()
})

test('expired restoration uses the backend-friendly message', () => {
  expect(workspaceFeedback({ statusCode: 410, data: { message: '恢复期限已过。' } })).toBe(
    '恢复期限已过。',
  )
})

test('clear resets deleted pagination anchors, retains later deletions and invalidates only its owner', async () => {
  const key = [...formulaQueryKeys.owner('owner-a'), 'recycle-bin']
  const otherKey = [...formulaQueryKeys.owner('owner-b'), 'recycle-bin']
  const before = '2026-11-10T00:00:00Z'
  const later = { ...recycle(['later']).items[0]!, deletedAt: '2026-11-11T00:00:00Z' }
  client.setQueryData(key, {
    pages: [recycle(['old']), { ...recycle([]), items: [later] }],
    pageParams: [null, 'old'],
  })
  client.setQueryData(otherKey, { pages: [recycle(['private-b'])], pageParams: [null] })
  transport.mockResolvedValue({ changedCount: 1, removedIds: ['old'], blocked: [] })
  const { state, wrapper } = host(useFormulaManagementMutations)
  await state.clear.execute({ before })
  expect(transport.mock.calls[0]![0]).toBe('/api/account/recycle-bin/clear')
  expect(transport.mock.calls[0]![1]).toMatchObject({
    body: { before },
    retry: 0,
    headers: { 'x-account-id': 'owner-a' },
  })
  expect(client.getQueryData(key)).toEqual({
    pages: [{ items: [later], nextCursor: null, serverNow: before }],
    pageParams: [null],
  })
  expect(client.getQueryState(otherKey)?.isInvalidated).toBe(false)
  wrapper.unmount()
})

test('partial clear keeps blocked cache rows and stops tasks only through the explicit action', async () => {
  const key = [...formulaQueryKeys.owner('owner-a'), 'recycle-bin']
  const before = '2026-11-10T00:00:00Z'
  client.setQueryData(key, { pages: [recycle(['ready', 'busy'])], pageParams: [null] })
  transport
    .mockResolvedValueOnce({
      changedCount: 1,
      removedIds: ['ready'],
      blocked: [
        { id: 'busy', title: '公式', deletedAt: before, taskCount: 1, reason: '任务处理中。' },
      ],
    })
    .mockResolvedValueOnce({ changedCount: 1, removedIds: ['busy'], blocked: [] })
  const { state, wrapper } = host(useFormulaManagementMutations)
  const first = await state.clear.execute({ before })
  expect(first.blocked).toHaveLength(1)
  expect(
    client.getQueryData<{ pages: RecycleBinPage[] }>(key)?.pages[0]?.items.map((row) => row.id),
  ).toEqual(['busy'])
  expect(transport).toHaveBeenCalledTimes(1)
  await state.stopAndClear.execute({ before })
  expect(transport.mock.calls[1]![0]).toBe('/api/account/recycle-bin/stop-and-clear')
  expect(client.getQueryData<{ pages: RecycleBinPage[] }>(key)?.pages[0]?.items).toEqual([])
  wrapper.unmount()
})

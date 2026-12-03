import { formulaQueryKeys } from '../../app/queries/formula-queries'
import { afterEach, expect, test, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { ref, watch } from 'vue'
import HistoryManagement from '../../app/components/HistoryManagement.vue'
import BulkSelectionBar from '../../app/components/BulkSelectionBar.vue'
import { useBulkSelection } from '../../app/composables/useBulkSelection'
const mocks = vi.hoisted(() => ({ fetch: vi.fn(), invalidate: vi.fn() }))
vi.mock('@tanstack/vue-query', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/vue-query')>()),
  useQueryClient: () => ({ invalidateQueries: mocks.invalidate }),
}))
afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})
function host() {
  vi.stubGlobal('ref', ref)
  vi.stubGlobal('watch', watch)
  vi.stubGlobal('useBulkSelection', useBulkSelection)
  vi.stubGlobal('useAccountFetch', () => mocks.fetch)
  vi.stubGlobal('refreshNuxtData', vi.fn())
  return mount(HistoryManagement, {
    props: {
      ownerId: 'owner',
      kind: 'recognition',
      items: [{ id: 'a', title: 'first', historyRevision: 2 }],
    },
    global: {
      components: { BulkSelectionBar },
      stubs: { AppModal: { props: ['open'], template: '<div v-if="open"><slot /></div>' } },
    },
  })
}
async function click(wrapper: ReturnType<typeof host>, text: string) {
  const button = wrapper.findAll('button').find((button) => button.text() === text)
  expect(button).toBeTruthy()
  await button!.trigger('click')
}
test('hide confirmation freezes selected revisions across list refresh', async () => {
  const wrapper = host()
  await click(wrapper, '管理历史记录')
  await wrapper.get('input[type="checkbox"]').setValue(true)
  await click(wrapper, '删除所选记录')
  await wrapper.setProps({ items: [{ id: 'a', title: 'changed', historyRevision: 3 }] })
  mocks.fetch.mockResolvedValue({})
  await click(wrapper, '确认')
  await flushPromises()
  expect(mocks.fetch.mock.calls[0]![1].body).toEqual({
    items: [{ kind: 'recognition', id: 'a', historyRevision: 2 }],
  })
  expect(wrapper.emitted('refresh')).toHaveLength(1)
  expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: formulaQueryKeys.owner('owner') })
  expect(vi.mocked(refreshNuxtData)).toHaveBeenCalledWith('home-recent')
  expect(wrapper.text()).toContain('退出管理')
})
test('rename is absent and lost deletion response replays the frozen target', async () => {
  const wrapper = host()
  await click(wrapper, '管理历史记录')
  await wrapper.get('input[type="checkbox"]').setValue(true)
  expect(wrapper.findAll('button').some((button) => button.text() === '改名')).toBe(false)
  await click(wrapper, '删除所选记录')
  mocks.fetch.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({})
  await click(wrapper, '确认')
  await flushPromises()
  await wrapper.setProps({ items: [{ id: 'a', title: 'changed', historyRevision: 3 }] })
  await click(wrapper, '确认')
  await flushPromises()
  expect(mocks.fetch.mock.calls[1]![1].body).toEqual(mocks.fetch.mock.calls[0]![1].body)
  expect(mocks.fetch.mock.calls[1]![0]).toBe('/api/account/history/hide')
})

import { test, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { ref } from 'vue'
import Detection from '../../app/components/FormulaRegionDetection.vue'
const mocks = vi.hoisted(() => ({ fetcher: vi.fn() }))
vi.mock('../../app/composables/useAccountFetch', () => ({ useAccountFetch: () => mocks.fetcher }))
const first = '11111111-1111-4111-8111-111111111111'
const second = '22222222-2222-4222-8222-222222222222'
const session = ref({ user: { id: first } })
beforeEach(() => {
  mocks.fetcher.mockReset()
  session.value.user.id = first
  vi.stubGlobal('useNuxtData', () => ({ data: session }))
  vi.stubGlobal('useNuxtApp', () => ({}))
})
afterEach(() => vi.unstubAllGlobals())
const candidate = { x: 5, y: 5, width: 40, height: 20 }
function host() {
  return mount(Detection, { props: { fileId: first, width: 100, height: 80 } })
}

test('explicit detection immediately applies boxes for manual adjustment', async () => {
  mocks.fetcher.mockImplementation(
    async (_url: string, options: { body: { requestKey: string } }) => ({
      requestId: options.body.requestKey,
      width: 100,
      height: 80,
      regions: [candidate],
      algorithmVersion: 'geometry-v1',
      isMock: false,
    }),
  )
  const wrapper = host()
  expect(mocks.fetcher).not.toHaveBeenCalled()
  await wrapper.get('button').trigger('click')
  await flushPromises()
  expect(wrapper.emitted('apply')?.[0]).toEqual([[candidate]])
  expect(wrapper.findAll('button').some((button) => button.text().startsWith('应用'))).toBe(false)
  expect(wrapper.emitted('busy')?.map((event) => event[0])).toEqual([true, false])
  wrapper.unmount()
})
test('failure or empty candidates never changes existing regions', async () => {
  const wrapper = host()
  mocks.fetcher.mockRejectedValueOnce(new Error('offline'))
  await wrapper.get('button').trigger('click')
  await flushPromises()
  expect(wrapper.text()).toContain('手动框选')
  mocks.fetcher.mockImplementationOnce(
    async (_url: string, options: { body: { requestKey: string } }) => ({
      requestId: options.body.requestKey,
      width: 100,
      height: 80,
      regions: [],
      algorithmVersion: 'geometry-v1',
      isMock: false,
    }),
  )
  await wrapper.get('button').trigger('click')
  await flushPromises()
  expect(wrapper.text()).toContain('未找到可靠区域')
  expect(wrapper.emitted('apply')).toBeUndefined()
  wrapper.unmount()
})
test('owner change aborts and rejects a late candidate response', async () => {
  let resolve!: (value: unknown) => void
  let requestKey = ''
  mocks.fetcher.mockImplementation((_url: string, options: { body: { requestKey: string } }) => {
    requestKey = options.body.requestKey
    return new Promise((done) => {
      resolve = done
    })
  })
  const wrapper = host()
  await wrapper.get('button').trigger('click')
  session.value.user.id = second
  resolve({
    requestId: requestKey,
    width: 100,
    height: 80,
    regions: [candidate],
    algorithmVersion: 'geometry-v1',
    isMock: false,
  })
  await flushPromises()
  expect(wrapper.text()).not.toContain('应用1')
  expect(wrapper.emitted('apply')).toBeUndefined()
  wrapper.unmount()
})

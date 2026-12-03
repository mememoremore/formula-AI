import { beforeEach, afterEach, expect, test, vi } from 'vitest'
import { defineComponent, h, ref } from 'vue'
import { mount, flushPromises } from '@vue/test-utils'
import { useRecognitionBatchSubmission } from '../../app/composables/useRecognitionBatchSubmission'
import { batchReceiptKey } from '../../app/utils/recognition-batch-state'

const mocks = vi.hoisted(() => ({ fetcher: vi.fn() }))
vi.mock('../../app/composables/useAccountFetch', () => ({ useAccountFetch: () => mocks.fetcher }))
const first = '11111111-1111-4111-8111-111111111111'
const second = '22222222-2222-4222-8222-222222222222'
const image = {
  id: first,
  width: 100,
  height: 100,
  name: 'image.png',
  mimeType: 'image/png',
  sizeBytes: 10,
}
const region = { x: 0, y: 0, width: 50, height: 50 }
const navigation = vi.fn()

function host() {
  const owner = ref<string | undefined>(first)
  let flow!: ReturnType<typeof useRecognitionBatchSubmission>
  const wrapper = mount(
    defineComponent({
      setup() {
        flow = useRecognitionBatchSubmission(owner)
        return () => h('div')
      },
    }),
  )
  return { owner, flow, wrapper }
}

beforeEach(() => {
  localStorage.clear()
  mocks.fetcher.mockReset()
  navigation.mockReset()
  vi.stubGlobal('navigateTo', navigation)
  vi.stubGlobal('useNuxtApp', () => ({}))
})
afterEach(() => vi.unstubAllGlobals())

test('a lost reply replays the same persisted body without re-uploading or accepting changed regions', async () => {
  const { flow } = host()
  mocks.fetcher.mockResolvedValueOnce({ image })
  await flow.upload(new File(['image'], 'image.png', { type: 'image/png' }))
  mocks.fetcher.mockRejectedValueOnce(new Error('offline'))
  await flow.submit('printed', [region])
  const original = mocks.fetcher.mock.calls[1]![1].body
  expect(flow.receipt.value).toEqual(original)
  expect(localStorage.getItem(batchReceiptKey(first))).toBe(JSON.stringify(original))
  mocks.fetcher.mockResolvedValueOnce({ id: first })
  await flow.submit('handwritten', [{ ...region, width: 20 }])
  expect(mocks.fetcher.mock.calls[2]![1].body).toEqual(original)
  expect(navigation).toHaveBeenCalledWith('/recognition-batches/' + first)
  expect(localStorage.getItem(batchReceiptKey(first))).toBeNull()
})

test('duplicate click creates only one request and a late upload cannot cross account boundaries', async () => {
  let resolve!: (value: unknown) => void
  mocks.fetcher.mockReturnValueOnce(
    new Promise((done) => {
      resolve = done
    }),
  )
  const { flow, owner } = host()
  const file = new File(['image'], 'image.png', { type: 'image/png' })
  const pending = flow.upload(file)
  await flow.upload(file)
  expect(mocks.fetcher).toHaveBeenCalledTimes(1)
  owner.value = second
  resolve({ image })
  await pending
  await flushPromises()
  expect(flow.image.value).toBeUndefined()
  expect(navigation).not.toHaveBeenCalled()
})

test('restored receipts belong only to their account and require an explicit submit', async () => {
  const body = { requestKey: first, fileId: first, mode: 'printed', regions: [region] }
  localStorage.setItem(batchReceiptKey(first), JSON.stringify(body))
  const { flow, owner } = host()
  expect(flow.receipt.value).toEqual(body)
  expect(mocks.fetcher).not.toHaveBeenCalled()
  owner.value = second
  expect(flow.receipt.value).toBeNull()
  expect(mocks.fetcher).not.toHaveBeenCalled()
})

test('failure to persist a receipt prevents an unrecoverable batch creation', async () => {
  const { flow } = host()
  flow.image.value = image
  vi.stubGlobal('localStorage', {
    getItem: () => null,
    setItem: () => {
      throw new Error('storage full')
    },
    removeItem: vi.fn(),
  })
  await flow.submit('printed', [region])
  expect(mocks.fetcher).not.toHaveBeenCalled()
  expect(flow.error.value).toBeTruthy()
})

test('an uncertain replacement upload cannot submit the previous image', async () => {
  const { flow } = host()
  flow.image.value = image
  mocks.fetcher.mockRejectedValueOnce(new Error('offline'))
  await flow.upload(new File(['replacement'], 'replacement.png', { type: 'image/png' }))
  expect(flow.uploadUncertain.value).toBe(true)
  await flow.submit('printed', [region])
  expect(mocks.fetcher).toHaveBeenCalledTimes(1)
  expect(flow.receipt.value).toBeNull()
})

test('invalid or duplicate regions fail before writing a receipt or sending a request', async () => {
  const { flow } = host()
  flow.image.value = image
  await flow.submit('printed', [region, region])
  await flow.submit('printed', [{ ...region, x: 90 }])
  expect(mocks.fetcher).not.toHaveBeenCalled()
  expect(flow.error.value).toContain('区域')
  expect(flow.receipt.value).toBeNull()
})

test('batch submission passes the existing browser operation trace to the API and closes it', async () => {
  const end = vi.fn()
  const invalidate = vi.fn()
  vi.stubGlobal('useNuxtApp', () => ({
    $traceOperation: () => ({ header: '00-trace-parent', end }),
    $queryClient: { invalidateQueries: invalidate },
  }))
  const { flow } = host()
  flow.image.value = image
  mocks.fetcher.mockResolvedValueOnce({ id: first })
  await flow.submit('printed', [region])
  expect(mocks.fetcher.mock.calls[0]![1].headers.traceparent).toBe('00-trace-parent')
  expect(end).toHaveBeenCalledTimes(1)
  expect(invalidate).toHaveBeenCalledTimes(1)
})

test('routing failure after confirmation cannot create the accepted batch again', async () => {
  const { flow } = host()
  flow.image.value = image
  mocks.fetcher.mockResolvedValueOnce({ id: first })
  navigation.mockRejectedValueOnce(new Error('route interrupted'))
  await flow.submit('printed', [region])
  expect(flow.acceptedId.value).toBe(first)
  expect(flow.image.value).toBeUndefined()
  await flow.submit('printed', [region])
  expect(mocks.fetcher).toHaveBeenCalledTimes(1)
  expect(flow.error.value).toContain('批次已建立')
})

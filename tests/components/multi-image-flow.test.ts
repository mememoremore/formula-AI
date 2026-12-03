import { test, expect, vi, beforeEach, afterEach } from 'vitest'
import { defineComponent, h, ref } from 'vue'
import { mount } from '@vue/test-utils'
import { useBatchImageUploads } from '../../app/composables/useBatchImageUploads'
import { useMultiImageBatchSubmission } from '../../app/composables/useMultiImageBatchSubmission'
const mocks = vi.hoisted(() => ({ fetch: vi.fn() }))
vi.mock('../../app/composables/useAccountFetch', () => ({ useAccountFetch: () => mocks.fetch }))
const ownerId = '11111111-1111-4111-8111-111111111111'
function host() {
  const owner = ref<string | undefined>(ownerId)
  let uploads!: ReturnType<typeof useBatchImageUploads>,
    submission!: ReturnType<typeof useMultiImageBatchSubmission>
  const wrapper = mount(
    defineComponent({
      setup() {
        uploads = useBatchImageUploads(owner)
        submission = useMultiImageBatchSubmission(owner)
        return () => h('div')
      },
    }),
  )
  return { owner, uploads, submission, wrapper }
}
beforeEach(() => {
  localStorage.clear()
  mocks.fetch.mockReset()
  vi.stubGlobal('useNuxtApp', () => ({}))
  vi.stubGlobal('navigateTo', vi.fn())
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})
const file = () => new File(['x'], 'formula.png', { type: 'image/png' })
const image = {
  id: ownerId,
  width: 100,
  height: 100,
  mimeType: 'image/png',
  name: 'formula.png',
  sizeBytes: 1,
}

test('selection is capped and uploads pause on uncertain reply, retaining original key', async () => {
  const { uploads, wrapper } = host()
  uploads.add(Array.from({ length: 11 }, file))
  expect(uploads.items.value).toHaveLength(0)
  uploads.add([file(), file()])
  const key = uploads.items.value[0]!.key
  mocks.fetch.mockRejectedValueOnce(new Error('offline'))
  await uploads.uploadRemaining()
  expect(mocks.fetch).toHaveBeenCalledTimes(1)
  expect(uploads.items.value[0]!.status).toBe('uncertain')
  uploads.remove(uploads.items.value[0]!.id)
  expect(uploads.items.value).toHaveLength(2)
  mocks.fetch.mockResolvedValue({ image })
  await uploads.uploadRemaining()
  expect(mocks.fetch.mock.calls[1]![1].headers['x-upload-key']).toBe(key)
  expect(uploads.complete.value).toBe(true)
  const first = uploads.items.value[0]!.id
  uploads.reorder(first, 1)
  expect(uploads.items.value[1]!.id).toBe(first)
  wrapper.unmount()
})

test('account changes discard a late uploaded image', async () => {
  const { owner, uploads, wrapper } = host()
  uploads.add([file()])
  let finish!: (value: unknown) => void
  mocks.fetch.mockReturnValue(
    new Promise((resolve) => {
      finish = resolve
    }),
  )
  const run = uploads.uploadRemaining()
  owner.value = undefined
  finish({ image })
  await run
  expect(uploads.items.value).toHaveLength(0)
  wrapper.unmount()
})

test('multi submission replay preserves the first image order and processing mode', async () => {
  const { submission, wrapper } = host()
  const input = {
    requestKey: ownerId,
    mode: 'printed' as const,
    processing: 'single' as const,
    images: [{ fileId: ownerId }],
  }
  mocks.fetch.mockRejectedValueOnce(new Error('offline'))
  await submission.submit(input)
  expect(submission.receipt.value).toEqual(input)
  mocks.fetch.mockResolvedValueOnce({ id: ownerId })
  await submission.submit({ ...input, mode: 'handwritten' })
  expect(mocks.fetch.mock.calls[1]![1].body).toEqual(input)
  expect(submission.acceptedId.value).toBe(ownerId)
  wrapper.unmount()
})

const submissionInput = {
  requestKey: ownerId,
  mode: 'printed' as const,
  processing: 'single' as const,
  images: [{ fileId: ownerId }],
}

test('uncertain upload is confirmed first even after reordering, with its unchanged key', async () => {
  const { uploads, wrapper } = host()
  uploads.add([file(), file()])
  mocks.fetch.mockRejectedValueOnce(new Error('offline'))
  await uploads.uploadRemaining()
  const uncertain = uploads.items.value[0]!
  uploads.reorder(uncertain.id, 1)
  mocks.fetch.mockResolvedValue({ image })
  await uploads.uploadRemaining()
  expect(mocks.fetch.mock.calls[1]![1].headers['x-upload-key']).toBe(uncertain.key)
  expect(mocks.fetch.mock.calls[2]![1].headers['x-upload-key']).toBe(uploads.items.value[0]!.key)
  wrapper.unmount()
})

test('invalid extra selection does not retry an existing failed upload', async () => {
  const { uploads, wrapper } = host()
  expect(uploads.add([file()])).toBe(true)
  mocks.fetch.mockRejectedValueOnce({ statusCode: 429 })
  await uploads.uploadRemaining()
  const added = uploads.add(Array.from({ length: 10 }, file))
  if (added) await uploads.uploadRemaining()
  expect(added).toBe(false)
  expect(mocks.fetch).toHaveBeenCalledTimes(1)
  expect(uploads.items.value[0]!.status).toBe('error')
  wrapper.unmount()
})

test('storage failure prevents a multi batch request', async () => {
  const { submission, wrapper } = host()
  vi.stubGlobal('localStorage', {
    getItem: () => null,
    setItem: () => {
      throw new Error('full')
    },
    removeItem: vi.fn(),
  })
  await submission.submit(submissionInput)
  expect(mocks.fetch).not.toHaveBeenCalled()
  expect(submission.receipt.value).toBeNull()
  wrapper.unmount()
})

for (const abandon of ['account', 'dispose'])
  test('late accepted reply cannot navigate after ' + abandon, async () => {
    const { submission, owner, wrapper } = host()
    let finish!: (value: unknown) => void
    mocks.fetch.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve
      }),
    )
    const pending = submission.submit(submissionInput)
    if (abandon === 'account') owner.value = undefined
    else wrapper.unmount()
    finish({ id: ownerId })
    await pending
    expect(submission.acceptedId.value).toBeUndefined()
    expect(vi.mocked(navigateTo)).not.toHaveBeenCalled()
    if (abandon === 'account') wrapper.unmount()
  })

test('routing failure after acceptance cannot create another batch', async () => {
  const { submission, wrapper } = host()
  vi.mocked(navigateTo).mockRejectedValueOnce(new Error('navigation failed'))
  mocks.fetch.mockResolvedValue({ id: ownerId })
  await submission.submit(submissionInput)
  await submission.submit(submissionInput)
  expect(mocks.fetch).toHaveBeenCalledTimes(1)
  expect(submission.acceptedId.value).toBe(ownerId)
  expect(submission.receipt.value).toBeNull()
  wrapper.unmount()
})

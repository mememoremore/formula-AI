import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { computed, defineComponent, h, ref, shallowRef } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import { useRecognitionSubmission } from '../../app/composables/useRecognitionSubmission'
import type { RecognitionReceipt } from '../../app/utils/recognition-state'

const mocks = vi.hoisted(() => ({ recognize: vi.fn(), cancel: vi.fn() }))
vi.mock('../../app/composables/useAccountRecognition', () => ({
  useAccountRecognition: () => flow,
}))

const receipt = ref<RecognitionReceipt>()
const recoveryReady = ref(true)
const flow = {
  receipt,
  recoveryReady,
  uncertain: computed(() => !!receipt.value),
  stage: ref('idle'),
  recognize: mocks.recognize,
  cancel: mocks.cancel,
}
const account = ref<{ user: { id: string } } | null>({ user: { id: 'a' } })
const status = ref('success')
const sessionError = ref<Error>()
const file = shallowRef<File | null>(null)
const navigate = vi.fn()
const clear = vi.fn()
const preview = vi.fn()
let draft: {
  mode: ReturnType<typeof ref<'handwritten' | 'printed'>>
  ownerId: ReturnType<typeof ref<string | null>>
  confirmOwner: ReturnType<typeof vi.fn>
}

function host() {
  const removeImage = vi.fn(() => {
    file.value = null
  })
  const session = { data: account, status, error: sessionError } as Parameters<
    typeof useRecognitionSubmission
  >[0]
  const image = { file, removeImage } satisfies Parameters<typeof useRecognitionSubmission>[1]
  let state!: ReturnType<typeof useRecognitionSubmission>
  const wrapper = mount(
    defineComponent({
      setup() {
        state = useRecognitionSubmission(session, image)
        return () => h('div')
      },
    }),
  )
  return { state, wrapper, removeImage }
}

function deferred() {
  let resolve!: (value: { id: string }) => void
  const promise = new Promise<{ id: string }>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

beforeEach(() => {
  account.value = { user: { id: 'a' } }
  status.value = 'success'
  sessionError.value = undefined
  recoveryReady.value = true
  receipt.value = undefined
  file.value = new File(['image'], 'formula.png', { type: 'image/png' })
  draft = { mode: ref('handwritten'), ownerId: ref<string | null>(null), confirmOwner: vi.fn() }
  for (const mock of [mocks.recognize, mocks.cancel, navigate, clear, preview]) mock.mockReset()
  vi.stubGlobal('useNuxtApp', () => ({ $uploadDraft: draft }))
  vi.stubGlobal('useUploadPreview', () => ({ replacePreview: preview }))
  vi.stubGlobal('clearNuxtData', clear)
  vi.stubGlobal('navigateTo', navigate)
})

afterEach(() => vi.unstubAllGlobals())

test('unconfirmed or failed sessions cannot fall back to a visitor submission', async () => {
  status.value = 'pending'
  const { state } = host()
  await state.recognize()
  status.value = 'success'
  sessionError.value = new Error('offline')
  await state.recognize()
  expect(mocks.recognize).not.toHaveBeenCalled()
  expect(navigate).not.toHaveBeenCalled()
})

test('double click submits once and only a confirmed task clears the image and navigates', async () => {
  const response = deferred()
  mocks.recognize.mockReturnValue(response.promise)
  const { state } = host()
  const first = state.recognize()
  await state.recognize()
  expect(mocks.recognize).toHaveBeenCalledTimes(1)
  expect(file.value).not.toBeNull()
  expect(navigate).not.toHaveBeenCalled()
  response.resolve({ id: 'task-a' })
  await first
  expect(file.value).toBeNull()
  expect(navigate).toHaveBeenCalledExactlyOnceWith('/recognitions/task-a')
  expect(clear).toHaveBeenCalledTimes(1)
})

test('lost reply preserves input and a restored receipt can confirm without a local file', async () => {
  mocks.recognize.mockRejectedValueOnce(new Error('offline'))
  const { state } = host()
  await state.recognize()
  expect(file.value).not.toBeNull()
  expect(preview).not.toHaveBeenCalled()
  expect(navigate).not.toHaveBeenCalled()
  receipt.value = {
    ownerId: 'a',
    requestKey: 'original',
    fileId: 'uploaded',
    mode: 'printed',
    requestedTitle: '恢复的公式',
  } as RecognitionReceipt
  file.value = null
  await flushPromises()
  mocks.recognize.mockResolvedValueOnce({ id: 'confirmed' })
  await state.recognize()
  expect(mocks.recognize).toHaveBeenLastCalledWith(null, 'printed', '恢复的公式')
  expect(navigate).toHaveBeenCalledExactlyOnceWith('/recognitions/confirmed')
})

test('an abort-ignoring late response cannot navigate after account switch or unmount', async () => {
  for (const change of ['owner', 'dispose']) {
    file.value = new File(['image'], 'formula.png', { type: 'image/png' })
    const response = deferred()
    mocks.recognize.mockReturnValueOnce(response.promise)
    const view = host()
    const sending = view.state.recognize()
    if (change === 'owner') account.value = { user: { id: 'b' } }
    else view.wrapper.unmount()
    response.resolve({ id: 'stale' })
    await sending
    expect(navigate).not.toHaveBeenCalled()
    expect(clear).not.toHaveBeenCalled()
    view.wrapper.unmount()
  }
})

test('invalid title and recovery initialization block new submissions', async () => {
  const { state } = host()
  recoveryReady.value = false
  await state.recognize()
  recoveryReady.value = true
  state.requestedTitle.value = 'x'.repeat(101)
  await state.recognize()
  expect(mocks.recognize).not.toHaveBeenCalled()
})

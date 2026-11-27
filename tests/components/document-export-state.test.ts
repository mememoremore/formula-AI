import { beforeEach, afterEach, test, expect, vi } from 'vitest'
import { defineComponent, h, ref, nextTick } from 'vue'
import { mount, flushPromises } from '@vue/test-utils'
import { VueQueryPlugin } from '@tanstack/vue-query'
import { randomUUID, webcrypto } from 'node:crypto'
import { File as NodeFile } from 'node:buffer'
import { createAccountQueryClient } from '../../app/queries/formula-queries'
import { useDocumentExport } from '../../app/composables/useDocumentExport'
import { useDocumentImport } from '../../app/composables/useDocumentImport'
import DocumentExportSelection from '../../app/components/DocumentExportSelection.vue'
import type {
  DocumentSelection,
  DocumentExportInput,
  DocumentExportView,
} from '../../shared/schemas/document-export'

const session = ref({ user: { id: 'a' } })
const owner = ref<string | undefined>('a')
let client: ReturnType<typeof createAccountQueryClient>
const transport =
  vi.fn<
    (
      url: string,
      options: { method?: string; body?: unknown; headers: Record<string, string> },
    ) => Promise<unknown>
  >()
const first = '10000000-0000-4000-8000-000000000001',
  second = '10000000-0000-4000-8000-000000000002'
function selected(id = first): DocumentSelection {
  return {
    id,
    versionId: id,
    updatedAt: '2026-01-01T00:00:00.000Z',
    title: id,
    latex: 'x',
    isMock: false,
    learningRevision: 1,
    contentChanged: false,
  }
}
const options: Omit<DocumentExportInput, 'requestKey' | 'items'> = {
  title: '原文档',
  mode: 'study',
  format: 'editable',
  sections: {
    notes: true,
    conditions: true,
    mastery: true,
    questions: true,
    explanation: false,
    image: false,
  },
}
function task(): DocumentExportView {
  return {
    id: first,
    title: '原文档',
    mode: 'study',
    format: 'editable',
    status: 'QUEUED',
    attemptCount: 0,
    maxAttempts: 3,
    createdAt: '2026-01-01T00:00:00Z',
    errorMessage: null,
    itemCount: 2,
    appended: false,
    downloadUrl: null,
  }
}
function harness<T>(create: () => T) {
  let state!: T
  const wrapper = mount(
    defineComponent({
      setup() {
        state = create()
        return () => h('div')
      },
    }),
    { global: { plugins: [[VueQueryPlugin, { queryClient: client }]] } },
  )
  return { state, wrapper }
}
function file(name = '原文档.docx', content = 'same') {
  return new NodeFile([content], name, {
    type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  }) as unknown as File
}

beforeEach(() => {
  client = createAccountQueryClient()
  session.value = { user: { id: 'a' } }
  owner.value = 'a'
  transport.mockReset()
  sessionStorage.clear()
  vi.stubGlobal('crypto', { randomUUID, subtle: webcrypto.subtle })
  vi.stubGlobal('useNuxtApp', () => ({ $queryClient: client, $accountFetch: transport }))
  vi.stubGlobal('useNuxtData', () => ({ data: session }))
  vi.stubGlobal('clearNuxtData', vi.fn())
})
afterEach(() => {
  client.clear()
  vi.unstubAllGlobals()
})

test('preview is read-only, explicit ordering is frozen across unknown receipt and changes to current selection', async () => {
  transport.mockImplementation(async (url) =>
    url.endsWith('preview')
      ? [selected(), selected(second)]
      : Promise.reject(new Error('response lost')),
  )
  const { state } = harness(() => useDocumentExport())
  await state.prepare([
    { id: first, updatedAt: selected().updatedAt },
    { id: second, updatedAt: selected().updatedAt },
  ])
  expect(transport.mock.calls).toHaveLength(1)
  state.move(1, -1)
  await state.submit(options)
  const sent = structuredClone(transport.mock.calls.at(-1)![1].body)
  expect(state.pending.value?.items.map((item) => item.id)).toEqual([second, first])
  state.selection.value = [selected()]
  transport.mockResolvedValue(task())
  await state.submit({ ...options, title: '改过的表单' })
  expect(transport.mock.calls.at(-1)![1].body).toEqual(sent)
  expect(state.pending.value).toBeUndefined()
  expect(state.accepted.value?.id).toBe(first)
})

test('reload recovers only the original request receipt; another owner does not inherit it', async () => {
  transport.mockResolvedValue([selected()])
  const one = harness(() => useDocumentExport())
  await one.state.prepare([{ id: first, updatedAt: selected().updatedAt }])
  transport.mockRejectedValue(new Error('unknown'))
  await one.state.submit(options)
  const original = JSON.parse(JSON.stringify(one.state.pending.value))
  one.wrapper.unmount()
  const two = harness(() => useDocumentExport())
  await nextTick()
  expect(two.state.pending.value).toEqual(original)
  session.value = { user: { id: 'b' } }
  await nextTick()
  expect(two.state.pending.value).toBeUndefined()
  expect(two.state.selection.value).toEqual([])
  expect(transport.mock.calls).toHaveLength(2)
})

test('late preview from a previous account cannot populate the new account', async () => {
  let finish!: (value: DocumentSelection[]) => void
  transport.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve
      }),
  )
  const { state } = harness(() => useDocumentExport())
  const request = state.prepare([{ id: first, updatedAt: selected().updatedAt }])
  session.value = { user: { id: 'b' } }
  finish([selected()])
  await request
  expect(state.selection.value).toEqual([])
  expect(state.accepted.value).toBeUndefined()
})

test('unknown upload freezes file/key, reload requires identical bytes and uses original upload key', async () => {
  const one = harness(() => useDocumentImport(owner))
  await one.state.choose(file())
  const originalKey = one.state.key.value
  transport.mockRejectedValue(new Error('unknown upload'))
  await one.state.upload()
  expect(one.state.pending.value).toBe(true)
  await one.state.choose(file('other.docx', 'different'))
  expect(one.state.file.value?.name).toBe('原文档.docx')
  one.wrapper.unmount()
  const two = harness(() => useDocumentImport(owner))
  await nextTick()
  expect(two.state.key.value).toBe(originalKey)
  expect(two.state.pending.value).toBe(true)
  expect(two.state.file.value).toBeUndefined()
  await two.state.choose(file('原文档.docx', 'different'))
  expect(two.state.file.value).toBeUndefined()
  await two.state.choose(file())
  transport.mockResolvedValue({
    id: first,
    name: '原文档.docx',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    sizeBytes: 4,
  })
  await two.state.upload()
  expect(transport.mock.calls.at(-1)![1].headers['x-upload-key']).toBe(originalKey)
  expect(two.state.imported.value?.id).toBe(first)
  expect(two.state.pending.value).toBe(false)
})

test('order controls emit explicit movement and disable boundary actions', async () => {
  const wrapper = mount(DocumentExportSelection, {
    props: { items: [selected(), selected(second)], disabled: false },
    global: { stubs: { MathFormula: true } },
  })
  expect(wrapper.get('button[aria-label="上移公式 1"]').attributes('disabled')).toBeDefined()
  await wrapper.get('button[aria-label="上移公式 2"]').trigger('click')
  expect(wrapper.emitted('move')).toEqual([[1, -1]])
  await wrapper.setProps({ disabled: true })
  expect(
    wrapper.findAll('button').every((button) => button.attributes('disabled') !== undefined),
  ).toBe(true)
  await flushPromises()
})

test('failed re-preview clears the prior selection and does not submit an older selection', async () => {
  transport.mockResolvedValue([selected()])
  const { state } = harness(() => useDocumentExport())
  await state.prepare([{ id: first, updatedAt: selected().updatedAt }])
  transport.mockRejectedValue(Object.assign(new Error('changed'), { statusCode: 409 }))
  await state.prepare([{ id: second, updatedAt: selected().updatedAt }])
  expect(state.selection.value).toEqual([])
  const calls = transport.mock.calls.length
  await state.submit(options)
  expect(transport.mock.calls).toHaveLength(calls)
  expect(state.pending.value).toBeUndefined()
  expect(state.feedback.value).toContain('请先核对')
})

test('discarding a changed selection aborts its preview and ignores a late response', async () => {
  let finish!: (value: DocumentSelection[]) => void
  transport.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve
      }),
  )
  const { state } = harness(() => useDocumentExport())
  const request = state.prepare([{ id: first, updatedAt: selected().updatedAt }])
  state.invalidateSelection()
  finish([selected()])
  await request
  expect(state.selection.value).toEqual([])
  expect(state.preparing.value).toBe(false)
})

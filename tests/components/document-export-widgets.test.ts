import { beforeEach, afterEach, test, expect, vi } from 'vitest'
import { ref } from 'vue'
import { mount, flushPromises } from '@vue/test-utils'
import { VueQueryPlugin } from '@tanstack/vue-query'
import { createAccountQueryClient } from '../../app/queries/formula-queries'
import DocumentExportAction from '../../app/components/DocumentExportAction.vue'
import DocumentExportOptions from '../../app/components/DocumentExportOptions.vue'
import DocumentExportSelection from '../../app/components/DocumentExportSelection.vue'
import DocumentExportTask from '../../app/components/DocumentExportTask.vue'
import { documentQueryKeys } from '../../app/queries/document-queries'
import type { DocumentExportView } from '../../shared/schemas/document-export'

const id = '10000000-0000-4000-8000-000000000001'
const session = ref({ user: { id: 'a' } })
const transport = vi.fn()
let client: ReturnType<typeof createAccountQueryClient>
const global = () => ({
  plugins: [[VueQueryPlugin, { queryClient: client }]] as [
    typeof VueQueryPlugin,
    { queryClient: typeof client },
  ][],
  components: { DocumentExportOptions, DocumentExportSelection },
  stubs: {
    MathFormula: true,
    NuxtLink: { template: '<a><slot /></a>' },
    AppModal: {
      props: ['open'],
      template: '<section v-if="open" role="dialog"><slot /></section>',
    },
  },
})
beforeEach(() => {
  client = createAccountQueryClient()
  session.value = { user: { id: 'a' } }
  sessionStorage.clear()
  transport.mockReset()
  vi.stubGlobal('useNuxtApp', () => ({ $queryClient: client, $accountFetch: transport }))
  vi.stubGlobal('useNuxtData', () => ({ data: session }))
  vi.stubGlobal('clearNuxtData', vi.fn())
})
afterEach(() => {
  client.clear()
  vi.unstubAllGlobals()
})

test.each(['image', 'editable'] as const)(
  'single formula export submits selected %s format',
  async (format) => {
    transport.mockImplementation(async (url: string) =>
      url.endsWith('/preview')
        ? [
            {
              id,
              versionId: id,
              updatedAt: '2026-01-01T00:00:00Z',
              title: '公式',
              latex: 'x',
              isMock: false,
              learningRevision: 0,
              contentChanged: false,
            },
          ]
        : {
            id,
            title: '公式',
            mode: 'formulas',
            format,
            status: 'QUEUED',
            attemptCount: 0,
            maxAttempts: 3,
            createdAt: '2026-01-01T00:00:00Z',
            errorMessage: null,
            itemCount: 1,
            appended: false,
            downloadUrl: null,
          },
    )
    const wrapper = mount(DocumentExportAction, {
      props: {
        targets: [{ id, updatedAt: '2026-01-01T00:00:00Z' }],
        formulaOnly: true,
        initialTitle: '公式',
      },
      global: global(),
    })
    await wrapper.get('button').trigger('click')
    await flushPromises()
    expect(wrapper.find('select').exists()).toBe(false)
    expect(wrapper.findAll('input[type="radio"]')).toHaveLength(2)
    await wrapper.get(`input[value="${format}"]`).setValue(true)
    await wrapper
      .findAll('button')
      .find((button) => button.text() === '生成Word文档')!
      .trigger('click')
    await flushPromises()
    const request = transport.mock.calls.find(([url]) => url === '/api/account/document-exports')
    expect(request?.[1].body.format).toBe(format)
    expect(request?.[1].body.items[0].versionId).toBe(id)
    wrapper.unmount()
  },
)

test('study export blocks stale learning content and never auto-saves notes', async () => {
  transport.mockResolvedValue([
    {
      id,
      versionId: id,
      updatedAt: '2026-01-01T00:00:00Z',
      title: '需要核对的公式',
      latex: 'x',
      isMock: false,
      learningRevision: 1,
      contentChanged: true,
    },
  ])
  const wrapper = mount(DocumentExportAction, {
    props: { targets: [{ id, updatedAt: '2026-01-01T00:00:00Z' }], initialMode: 'study' },
    global: global(),
  })
  await wrapper.get('button').trigger('click')
  await flushPromises()
  expect((wrapper.get('select').element as HTMLSelectElement).value).toBe('study')
  const submit = wrapper.findAll('button').find((button) => button.text() === '生成Word文档')!
  expect(submit.attributes('disabled')).toBeDefined()
  expect(wrapper.text()).toContain('请先核对并保存学习资料')
  expect(transport.mock.calls).toHaveLength(1)
  expect(transport.mock.calls[0]![0]).toContain('/preview')
  expect(wrapper.text()).toContain('仅导出已保存内容')
})

test('corrupt pending request never starts a new task and directs user to task center', async () => {
  sessionStorage.setItem('formula-document-pending-request:a', 'broken JSON')
  const wrapper = mount(DocumentExportAction, {
    props: { targets: [{ id, updatedAt: '2026-01-01T00:00:00Z' }] },
    global: global(),
  })
  await wrapper.get('button').trigger('click')
  await flushPromises()
  expect(wrapper.text()).toContain('任务中心核对')
  expect(wrapper.findAll('button').some((button) => button.text() === '生成Word文档')).toBe(false)
  expect(transport).not.toHaveBeenCalled()
})

test('denied task reads hide cached private task information', async () => {
  const value: DocumentExportView = {
    id,
    title: 'private title',
    mode: 'formulas',
    format: 'editable',
    status: 'PROCESSING',
    attemptCount: 1,
    maxAttempts: 3,
    createdAt: '2026-01-01T00:00:00Z',
    errorMessage: null,
    itemCount: 1,
    appended: false,
    downloadUrl: null,
  }
  client.setQueryData(documentQueryKeys.detail('a', id), value)
  transport.mockRejectedValue(Object.assign(new Error('denied'), { statusCode: 403 }))
  const wrapper = mount(DocumentExportTask, { props: { id, ownerId: 'a' }, global: global() })
  await flushPromises()
  await vi.waitFor(() => expect(wrapper.text()).toContain('任务读取失败'))
  expect(wrapper.text()).not.toContain('private title')
})

import { beforeEach, afterEach, test, expect, vi } from 'vitest'
import { defineComponent, h, ref, nextTick } from 'vue'
import { mount, flushPromises } from '@vue/test-utils'
import { VueQueryPlugin } from '@tanstack/vue-query'
import { createAccountQueryClient, formulaQueryKeys } from '../../app/queries/formula-queries'
import AccountFormulaLearning from '../../app/components/AccountFormulaLearning.vue'
import { useFormulaLearning } from '../../app/composables/useFormulaLearning'
import { useLearningGeneration } from '../../app/composables/useLearningGeneration'
import { useLearningReview } from '../../app/composables/useLearningReview'
import type {
  FormulaLearningView,
  LearningGenerationView,
  ReviewCard,
} from '../../shared/schemas/learning'

const formulaId = '10000000-0000-4000-8000-000000000001'
const versionId = '20000000-0000-4000-8000-000000000001'
const owner = ref<string | undefined>('a')
const session = ref({ user: { id: 'a' } })
const id = ref(formulaId)
let client: ReturnType<typeof createAccountQueryClient>
const transport =
  vi.fn<(url: string, options: { method?: string; body?: unknown }) => Promise<unknown>>()
function view(revision = 1): FormulaLearningView {
  return {
    formulaId,
    currentVersionId: versionId,
    boundVersionId: versionId,
    revision,
    contentChanged: false,
    notes: 'saved notes',
    conditions: '',
    conditionsSuggestion: 'x > 0',
    mastery: 'unfamiliar',
    masteryNotes: '',
    questions: [],
    reviewEnabled: true,
    nextReviewAt: null,
    intervalDays: 0,
    lastReviewedAt: null,
  }
}
function task(): LearningGenerationView {
  return {
    id: formulaId,
    formulaId,
    versionId,
    learningRevision: 1,
    applicable: true,
    status: 'QUEUED',
    errorMessage: null,
    questions: [],
    isMock: false,
    modelVersion: null,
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
    {
      global: { plugins: [[VueQueryPlugin, { queryClient: client }]] },
    },
  )
  return { wrapper, state }
}
beforeEach(() => {
  client = createAccountQueryClient()
  owner.value = 'a'
  session.value = { user: { id: 'a' } }
  id.value = formulaId
  transport.mockReset()
  localStorage.clear()
  vi.stubGlobal('useNuxtApp', () => ({ $queryClient: client, $accountFetch: transport }))
  vi.stubGlobal('useNuxtData', () => ({ data: session }))
  vi.stubGlobal('useToast', () => ({ showToast: vi.fn() }))
  vi.stubGlobal('useFormulaDraftGuard', () => ({ canLeave: () => true }))
})
afterEach(() => {
  client.clear()
  vi.unstubAllGlobals()
})

test('first read never writes; newer server revision supersedes draft; account change isolates it', async () => {
  transport.mockImplementation(async (_url, options) => {
    if (options.method === 'PUT') throw Object.assign(new Error('conflict'), { statusCode: 409 })
    return view()
  })
  const { state } = harness(() => useFormulaLearning(id, owner))
  await flushPromises()
  expect(transport).toHaveBeenCalledTimes(1)
  expect(transport.mock.calls[0]?.[1].method).toBeUndefined()
  state.draft.value!.notes = 'private draft'
  await nextTick()
  client.setQueryData(formulaQueryKeys.learning('a', formulaId), {
    ...view(2),
    notes: 'remote edit',
  })
  await flushPromises()
  expect(state.draft.value?.notes).toBe('remote edit')
  expect(state.remoteChanged.value).toBe(false)
  await state.save()
  expect(state.conflict.value).toBe(false)
  expect(state.draft.value?.notes).toBe('saved notes')
  session.value = { user: { id: 'b' } }
  expect(state.draft.value).toBeUndefined()
  expect(state.data.value).toBeUndefined()
  owner.value = 'b'
  await flushPromises()
  expect(state.draft.value?.notes).toBe('saved notes')
})

test('manually clearing conditions does not silently refill from explanation', async () => {
  transport.mockResolvedValue(view())
  const { state } = harness(() => useFormulaLearning(id, owner))
  await flushPromises()
  state.draft.value!.conditions = 'user condition'
  await nextTick()
  state.draft.value!.conditions = ''
  client.setQueryData(formulaQueryKeys.learning('a', formulaId), {
    ...view(),
    conditionsSuggestion: 'new suggestion',
  })
  await flushPromises()
  expect(state.draft.value?.conditions).toBe('')
})

test('unknown AI receipt freezes original request key and revision even when saved learning changes', async () => {
  const bodies: unknown[] = []
  transport.mockImplementation(async (_url, options) => {
    if (!options.method) return null
    bodies.push(structuredClone(options.body))
    if (bodies.length === 1) throw new Error('network response lost')
    return task()
  })
  const learning = ref(view())
  const { state } = harness(() => useLearningGeneration(id, owner, learning))
  await flushPromises()
  expect(bodies).toHaveLength(0)
  await state.generate()
  expect(state.pending.value).toBeTruthy()
  learning.value = view(9)
  await state.generate()
  expect(bodies[1]).toEqual(bodies[0])
  expect(state.pending.value).toBeUndefined()
})

test('review unknown receipt keeps rating/body and removes old card only after confirmed success', async () => {
  const card: ReviewCard = {
    id: formulaId,
    title: 'formula',
    latex: 'x',
    imageId: null,
    learning: view(),
  }
  const bodies: unknown[] = []
  transport.mockImplementation(async (_url, options) => {
    if (!options.method)
      return { items: [card], total: 37, nextCursor: null, serverNow: new Date().toISOString() }
    bodies.push(structuredClone(options.body))
    if (bodies.length === 1) throw new Error('lost receipt')
    return view(2)
  })
  const { state } = harness(() => useLearningReview(owner))
  await flushPromises()
  expect(state.total.value).toBe(37)
  await state.rate(card, 'known')
  expect(state.items.value).toHaveLength(1)
  expect(state.pending.value?.body.rating).toBe('known')
  await state.rate(card, 'again')
  expect(bodies[1]).toEqual(bodies[0])
  await flushPromises()
  expect(state.items.value).toHaveLength(0)
  expect(state.pending.value).toBeUndefined()
})

test('unconfirmed owner hides review cards immediately and clears pending ratings', async () => {
  const card: ReviewCard = {
    id: formulaId,
    title: 'formula',
    latex: 'x',
    imageId: null,
    learning: view(),
  }
  transport.mockImplementation(async (_url, options) => {
    if (options.method) throw new Error('lost')
    return { items: [card], nextCursor: null, serverNow: new Date().toISOString() }
  })
  const { state } = harness(() => useLearningReview(owner))
  await flushPromises()
  await state.rate(card, 'known')
  session.value = { user: { id: 'b' } }
  expect(state.items.value).toEqual([])
  expect(state.pending.value).toBeUndefined()
})

test('initial empty learning can be saved without edits and cannot create AI task before saving', async () => {
  const initial = { ...view(0), notes: '', reviewEnabled: false, boundVersionId: null }
  transport.mockImplementation(async (_url, options) =>
    options.method === 'PUT' ? view(1) : options.method === 'POST' ? task() : initial,
  )
  const { state } = harness(() => useFormulaLearning(id, owner))
  await flushPromises()
  expect(state.dirty.value).toBe(false)
  await state.save()
  expect(state.data.value?.revision).toBe(1)
  const learning = ref(initial)
  const generation = harness(() => useLearningGeneration(id, owner, learning)).state
  await generation.generate()
  expect(transport.mock.calls.filter(([, options]) => options.method === 'POST')).toHaveLength(0)
})

test('initial editor exposes an enabled save button and explains why AI generation is disabled', async () => {
  transport.mockImplementation(async (url) =>
    url.endsWith('/questions')
      ? null
      : { ...view(0), notes: '', reviewEnabled: false, boundVersionId: null },
  )
  const wrapper = mount(AccountFormulaLearning, {
    props: { formulaId, ownerId: 'a' },
    global: {
      plugins: [[VueQueryPlugin, { queryClient: client }]],
      mocks: { $route: { hash: '' } },
      stubs: {
        AppIcon: true,
        NuxtLink: true,
        LearningNotesFields: true,
        LearningReviewFields: true,
        LearningQuestionsEditor: { template: '<div><slot name="actions" /></div>' },
        DocumentExportAction: true,
        LearningCandidates: true,
      },
    },
  })
  await flushPromises()
  expect(
    wrapper
      .findAll('button')
      .find((button) => button.text() === '保存笔记')
      ?.attributes('disabled'),
  ).toBeUndefined()
  expect(
    wrapper
      .findAll('button')
      .find((button) => button.text() === '生成练习')
      ?.attributes('disabled'),
  ).toBeDefined()
  expect(
    wrapper
      .findAll('button')
      .find((button) => button.text() === '生成练习')
      ?.attributes('title'),
  ).toBe('请先保存笔记')
  expect(wrapper.find('details').attributes('open')).toBeUndefined()
  expect(wrapper.text()).not.toContain('每次新生成消耗')
  expect(wrapper.findAll('button').some((button) => button.text() === '重新读取学习资料')).toBe(
    false,
  )
})

test('forbidden review refresh hides previously cached cards', async () => {
  const card: ReviewCard = {
    id: formulaId,
    title: 'formula',
    latex: 'x',
    imageId: null,
    learning: view(),
  }
  transport.mockResolvedValue({
    items: [card],
    nextCursor: null,
    serverNow: new Date().toISOString(),
  })
  const { state } = harness(() => useLearningReview(owner))
  await flushPromises()
  expect(state.items.value).toHaveLength(1)
  transport.mockRejectedValue(Object.assign(new Error('forbidden'), { statusCode: 403 }))
  await state.reload()
  await flushPromises()
  expect(state.items.value).toHaveLength(0)
  expect(state.error.value).toBeTruthy()
})

test('late read from before save cannot overwrite the saved learning snapshot', async () => {
  transport.mockResolvedValue(view())
  const { state } = harness(() => useFormulaLearning(id, owner))
  await flushPromises()
  state.draft.value!.notes = 'new notes'
  let resolveRead!: (value: FormulaLearningView) => void
  transport.mockImplementation(async (_url, options) => {
    if (options.method === 'PUT') return { ...view(2), notes: 'new notes' }
    return new Promise<FormulaLearningView>((resolve) => {
      resolveRead = resolve
    })
  })
  const reading = state.query.refetch()
  await flushPromises()
  await state.save()
  resolveRead(view())
  await reading
  await flushPromises()
  expect(state.data.value?.notes).toBe('new notes')
  expect(state.draft.value?.notes).toBe('new notes')
  expect(state.data.value?.revision).toBe(2)
})

test('unsaved learning restores after remount and empty default questions are excluded from saving', async () => {
  const server = { ...view(), reviewEnabled: false }
  transport.mockImplementation(async (_url, options) =>
    options.method === 'PUT' ? { ...server, ...(options.body as object), revision: 2 } : server,
  )
  const first = harness(() => useFormulaLearning(id, owner))
  await flushPromises()
  expect(first.state.draft.value?.questions).toHaveLength(1)
  first.state.draft.value!.notes = 'not submitted yet'
  await nextTick()
  first.wrapper.unmount()
  const second = harness(() => useFormulaLearning(id, owner))
  await flushPromises()
  expect(second.state.draft.value?.notes).toBe('not submitted yet')
  expect(transport.mock.calls.filter(([, o]) => o.method === 'PUT')).toHaveLength(0)
  expect(await second.state.save()).toBe(true)
  expect(transport.mock.calls.find(([, o]) => o.method === 'PUT')![1].body).toMatchObject({
    notes: 'not submitted yet',
    questions: [],
  })
  expect(
    Object.keys(localStorage).filter((key) => key.startsWith('formula-editor-draft:')),
  ).toEqual([])
})

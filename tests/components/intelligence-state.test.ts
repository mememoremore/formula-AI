import { beforeEach, afterEach, test, expect, vi } from 'vitest'
import { defineComponent, h, ref } from 'vue'
import { mount, flushPromises } from '@vue/test-utils'
import { VueQueryPlugin } from '@tanstack/vue-query'
import { createAccountQueryClient, formulaQueryKeys } from '../../app/queries/formula-queries'
import { intelligenceKeys } from '../../app/queries/intelligence-queries'
import { useFormulaRecommendations } from '../../app/composables/useFormulaRecommendations'
import { useFormulaRelations } from '../../app/composables/useFormulaRelations'
import FormulaRecommendations from '../../app/components/FormulaRecommendations.vue'
import RecommendationCandidate from '../../app/components/RecommendationCandidate.vue'
import AccountFormulaRelations from '../../app/components/AccountFormulaRelations.vue'
import type { RecommendationTaskView } from '../../shared/schemas/formula-recommendations'
import type { FormulaLearningView } from '../../shared/schemas/learning'

const modalStub = {
  props: ['open', 'title'],
  template: `<div v-if="open" role="dialog" :aria-label="title"><slot name="heading-prefix" /><slot /><slot name="footer" /><button @click="$emit('close')">close</button></div>`,
}

const formulaId = '10000000-0000-4000-8000-000000000001'
const versionId = '20000000-0000-4000-8000-000000000001'
const owner = ref<string | undefined>('a')
const session = ref({ user: { id: 'a' } })
const id = ref(formulaId)
const version = ref(versionId)
let client: ReturnType<typeof createAccountQueryClient>
const transport = vi.fn<
  (
    url: string,
    options: {
      method?: string
      body?: unknown
      signal?: AbortSignal
      query?: Record<string, string>
    },
  ) => Promise<unknown>
>()

function learning(revision = 0): FormulaLearningView {
  return {
    formulaId,
    currentVersionId: versionId,
    boundVersionId: revision ? versionId : null,
    revision,
    contentChanged: false,
    notes: '',
    conditions: '',
    conditionsSuggestion: null,
    mastery: 'unfamiliar',
    masteryNotes: '',
    questions: [],
    reviewEnabled: false,
    nextReviewAt: null,
    intervalDays: 0,
    lastReviewedAt: null,
  }
}
function task(): RecommendationTaskView {
  return {
    id: formulaId,
    formulaId,
    versionId,
    learningRevision: 0,
    status: 'COMPLETED',
    attemptCount: 1,
    maxAttempts: 3,
    errorMessage: null,
    createdAt: new Date().toISOString(),
    applicable: true,
    isMock: true,
    modelVersion: 'mock',
    source: { id: formulaId, title: 'source', latex: 'x' },
    items: [],
    savedFormulaIds: [],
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
beforeEach(() => {
  client = createAccountQueryClient()
  owner.value = 'a'
  session.value = { user: { id: 'a' } }
  id.value = formulaId
  version.value = versionId
  sessionStorage.clear()
  transport.mockReset()
  vi.stubGlobal('clearNuxtData', vi.fn())
  vi.stubGlobal('useNuxtApp', () => ({ $queryClient: client, $accountFetch: transport }))
  vi.stubGlobal('useNuxtData', () => ({ data: session }))
})
afterEach(() => {
  client.clear()
  vi.unstubAllGlobals()
})

test('reads never generate, revision zero is allowed and empty recommendations complete successfully', async () => {
  transport.mockImplementation(async (url, options) =>
    url.endsWith('/learning') ? learning() : options.method ? task() : null,
  )
  const { state } = harness(() => useFormulaRecommendations(id, owner, version))
  await flushPromises()
  expect(transport.mock.calls.every(([, options]) => !options.method)).toBe(true)
  await state.generate()
  expect(state.task.value?.status).toBe('COMPLETED')
  expect(state.task.value?.items).toEqual([])
  expect(state.pending.value).toBeUndefined()
  expect(state.task.value?.applicable).toBe(true)
})

test.each(['existing', 'failed', 'empty'] as const)(
  'the error card reads again before generating when the retry is %s',
  async (outcome) => {
    const existing = {
      ...task(),
      items: [
        {
          kind: 'SIMPLIFICATION' as const,
          sourceIds: [formulaId],
          title: '已保存的推荐',
          latex: 'x',
          reason: 'reason',
          conditions: 'condition',
          steps: [{ latex: 'x', explanation: 'check' }],
        },
      ],
      savedFormulaIds: [null],
    }
    let reads = 0
    const operations: string[] = []

    transport.mockImplementation(async (url, options) => {
      if (url.endsWith('/learning')) return learning()

      operations.push(options.method ?? 'GET')
      if (options.method) return task()
      if (++reads === 1 || outcome === 'failed') throw new Error('read failed')
      return outcome === 'existing' ? existing : null
    })
    const wrapper = mount(FormulaRecommendations, {
      props: { formulaId, ownerId: 'a', versionId },
      global: {
        plugins: [[VueQueryPlugin, { queryClient: client }]],
        components: { RecommendationCandidate },
        stubs: { AppIcon: true, AppModal: modalStub, ChatMessageContent: true, MathFormula: true },
      },
    })

    await flushPromises()
    const card = wrapper.get('.recommendation-read-unavailable')
    expect(card.get('[role=status]').text()).toBe('暂时无法读取推荐')
    expect(card.findAll('button').map((button) => button.text())).toEqual(['生成公式推荐'])
    expect(card.text()).not.toContain('发现相关公式')
    await card.get('button').trigger('click')
    await flushPromises()

    expect(operations).toEqual(outcome === 'empty' ? ['GET', 'GET', 'POST'] : ['GET', 'GET'])
    if (outcome === 'existing') expect(wrapper.get('article').text()).toContain('已保存的推荐')
    if (outcome === 'failed') {
      expect(card.get('[role=status]').text()).toBe('暂时无法读取推荐')
      expect(card.get('button').attributes('disabled')).toBeUndefined()
    } else {
      expect(wrapper.find('.recommendation-read-unavailable').exists()).toBe(false)
    }
    wrapper.unmount()
  },
)

test('unknown receipt survives refresh and keeps original body after saved input changes', async () => {
  const bodies: unknown[] = []
  transport.mockImplementation(async (url, options) => {
    if (!options.method) return url.endsWith('/learning') ? learning() : null
    bodies.push(structuredClone(options.body))
    if (bodies.length === 1) throw new Error('lost receipt')
    return task()
  })
  const first = harness(() => useFormulaRecommendations(id, owner, version))
  await flushPromises()
  await first.state.generate()
  expect(first.state.pending.value).toBeTruthy()
  first.wrapper.unmount()
  client.setQueryData(formulaQueryKeys.learning('a', formulaId), learning(9))
  const second = harness(() => useFormulaRecommendations(id, owner, version))
  await flushPromises()
  await second.state.generate()
  expect(bodies[1]).toEqual(bodies[0])
  expect(second.state.pending.value).toBeUndefined()
  expect(sessionStorage.length).toBe(0)
})

test('source changes abort a dispatched request and late receipt cannot populate another formula', async () => {
  let resolve!: (value: RecommendationTaskView) => void
  let signal: AbortSignal | undefined
  transport.mockImplementation(async (url, options) => {
    if (!options.method) return url.endsWith('/learning') ? learning() : null
    signal = options.signal
    return new Promise((done) => {
      resolve = done
    })
  })
  const { state } = harness(() => useFormulaRecommendations(id, owner, version))
  await flushPromises()
  const pending = state.generate()
  await flushPromises()
  version.value = '20000000-0000-4000-8000-000000000002'
  expect(signal?.aborted).toBe(true)
  resolve(task())
  await pending
  expect(state.task.value).toBeNull()
  expect(state.pending.value).toBeTruthy()
})

test('account change hides private recommendation and recovers only its own receipt', async () => {
  transport.mockImplementation(async (url, options) =>
    url.endsWith('/learning')
      ? learning()
      : options.method
        ? Promise.reject(new Error('lost'))
        : task(),
  )
  const { state } = harness(() => useFormulaRecommendations(id, owner, version))
  await flushPromises()
  await state.generate()
  session.value = { user: { id: 'b' } }
  expect(state.task.value).toBeUndefined()
  expect(state.pending.value).toBeUndefined()
  owner.value = 'b'
  await flushPromises()
  expect(state.pending.value).toBeUndefined()
  expect(sessionStorage.length).toBe(1)
})

test('saving uses only the server candidate index after learning changes', async () => {
  const value: RecommendationTaskView = {
    ...task(),
    items: [
      {
        kind: 'SIMPLIFICATION' as const,
        sourceIds: [formulaId],
        title: 'candidate',
        latex: 'x',
        reason: 'reason',
        conditions: 'x>0',
        steps: [{ latex: 'x', explanation: 'check' }],
      },
    ],
    savedFormulaIds: [null],
  }
  transport.mockImplementation(async (url, options) => {
    if (options.method) {
      value.savedFormulaIds[0] = 'saved'
      return { id: 'saved', replayed: false }
    }
    return url.endsWith('/learning') ? learning() : value
  })
  const { state } = harness(() => useFormulaRecommendations(id, owner, version))
  await flushPromises()
  client.setQueryData(formulaQueryKeys.learning('a', formulaId), learning(1))
  await flushPromises()
  expect(await state.save(0)).toBe('saved')
  await flushPromises()
  expect(transport.mock.calls.find(([, options]) => options.method)?.[1].body).toEqual({ index: 0 })
  expect(state.task.value?.savedFormulaIds[0]).toBe('saved')
  const before = transport.mock.calls.length
  await state.save(1)
  expect(transport.mock.calls.length).toBe(before)
})

test('relation removal invalidates just both endpoints and never writes formula content', async () => {
  transport.mockImplementation(async (_url, options) =>
    options.method ? {} : { formulaId, versionId, items: [] },
  )
  const invalidate = vi.spyOn(client, 'invalidateQueries')
  const { state } = harness(() => useFormulaRelations(id, owner, version))
  await flushPromises()
  await state.remove('relation', 'other')
  expect(transport.mock.calls.find(([, options]) => options.method)?.[0]).toBe(
    '/api/account/formulas/' + formulaId + '/relations/relation',
  )
  expect(invalidate).toHaveBeenCalledWith({
    queryKey: intelligenceKeys.relations('a', 'other'),
    exact: true,
  })
  expect(
    transport.mock.calls.some(([url, options]) => options.method && !url.includes('/relations/')),
  ).toBe(false)
})

test('search response is scoped to its original key; selection clears on search and owner change', async () => {
  let resolveOld!: (value: unknown) => void
  transport.mockImplementation(async (url, options) => {
    if (!url.endsWith('/candidates')) return { formulaId, versionId, items: [] }
    if (options.query?.q === 'old')
      return new Promise((done) => {
        resolveOld = done
      })
    return {
      items: [{ id: 'new', title: 'new', latex: 'x', versionId, reason: 'search' }],
      nextCursor: null,
    }
  })
  const { state } = harness(() => useFormulaRelations(id, owner, version))
  state.open.value = true
  state.search.value = 'old'
  await flushPromises()
  state.search.value = 'new'
  await flushPromises()
  resolveOld({ items: [{ id: 'old' }], nextCursor: null })
  await flushPromises()
  expect(state.candidates.value.map((item) => item.id)).toEqual(['new'])
  state.selected.value = state.candidates.value[0]
  state.search.value = 'changed'
  expect(state.selected.value).toBeUndefined()
  session.value = { user: { id: 'b' } }
  expect(state.candidates.value).toEqual([])
})

test('a candidate from recommendation history opens in the sheet, can save, and returns to history', async () => {
  const item = {
    kind: 'SIMPLIFICATION' as const,
    sourceIds: [formulaId],
    title: 'candidate',
    latex: 'x',
    reason: 'reason',
    conditions: 'x>0',
    steps: [{ latex: 'x', explanation: 'check' }],
  }
  const archived: RecommendationTaskView = {
    ...task(),
    id: '20000000-0000-4000-8000-000000000003',
    versionId: '20000000-0000-4000-8000-000000000002',
    items: [item],
    savedFormulaIds: [null],
  }
  transport.mockImplementation(async (url, options) => {
    if (options.method === 'POST') {
      archived.savedFormulaIds = ['saved']
      return { id: 'saved', replayed: false }
    }
    if (url.endsWith('/learning')) return learning()
    if (url.endsWith('/recommendation-history'))
      return { tasks: [structuredClone(archived)], nextCursor: null }
    return task()
  })
  const wrapper = mount(FormulaRecommendations, {
    props: { formulaId, ownerId: 'a', versionId },
    global: {
      plugins: [[VueQueryPlugin, { queryClient: client }]],
      components: { RecommendationCandidate },
      stubs: {
        MathFormula: true,
        AppIcon: true,
        NuxtLink: true,
        ChatMessageContent: true,
        AppModal: modalStub,
      },
    },
  })
  await flushPromises()
  await wrapper.get('.recommendation-history-link').trigger('click')
  await flushPromises()
  const row = wrapper.get('.recommendation-history-row')
  expect(row.text()).toContain('公式化简')
  await row.trigger('click')
  const dialog = wrapper.get('[role=dialog]')
  expect(dialog.attributes('aria-label')).toBe('推荐详情')
  expect(dialog.text()).toContain('适用条件')
  expect(dialog.get('details').attributes('open')).toBeUndefined()
  expect(wrapper.emitted('saved')).toBeUndefined()
  await dialog.get('footer button').trigger('click')
  await flushPromises()
  expect(transport.mock.calls.find(([, options]) => options.method === 'POST')?.[0]).toBe(
    '/api/account/recommendations/' + archived.id + '/save',
  )
  expect(wrapper.emitted('saved')).toHaveLength(1)
  await dialog.get('.recommendation-back').trigger('click')
  expect(dialog.attributes('aria-label')).toBe('推荐记录')
  expect(wrapper.get('.recommendation-history-row').text()).toContain('已保存')
  wrapper.unmount()
})

test('pagination sends cursor under the original search and appends candidates', async () => {
  transport.mockImplementation(async (url, options) => {
    if (!url.endsWith('/candidates')) return { formulaId, versionId, items: [] }
    return options.query?.cursor
      ? {
          items: [{ id: 'second', title: 'second', latex: 'y', versionId, reason: 'search' }],
          nextCursor: null,
        }
      : {
          items: [{ id: 'first', title: 'first', latex: 'x', versionId, reason: 'search' }],
          nextCursor: 'cursor',
        }
  })
  const { state } = harness(() => useFormulaRelations(id, owner, version))
  state.search.value = 'expression'
  state.open.value = true
  await flushPromises()
  expect(state.candidatesQuery.hasNextPage.value).toBe(true)
  await state.candidatesQuery.fetchNextPage()
  await flushPromises()
  expect(state.candidates.value.map((item) => item.id)).toEqual(['first', 'second'])
  expect(transport.mock.calls.at(-1)?.[1].query).toEqual({ q: 'expression', cursor: 'cursor' })
})

test('lost save receipt retries the same task and candidate index without client formula payload', async () => {
  const item = {
    kind: 'SIMPLIFICATION' as const,
    sourceIds: [formulaId],
    title: 'candidate',
    latex: 'x',
    reason: 'reason',
    conditions: 'x>0',
    steps: [{ latex: 'x', explanation: 'check' }],
  }
  const writes: unknown[] = []
  transport.mockImplementation(async (url, options) => {
    if (!options.method)
      return url.endsWith('/learning')
        ? learning()
        : { ...task(), items: [item], savedFormulaIds: [writes.length >= 2 ? 'saved' : null] }
    writes.push([url, structuredClone(options.body)])
    if (writes.length === 1) throw new Error('lost receipt')
    return { id: 'saved', replayed: true }
  })
  const { state } = harness(() => useFormulaRecommendations(id, owner, version))
  await flushPromises()
  await state.save(0)
  expect(state.feedback.value).toContain('回执尚未确认')
  await state.save(0)
  expect(writes[1]).toEqual(writes[0])
  expect(state.task.value?.savedFormulaIds[0]).toBe('saved')
})

test('changed relation confirmation submits latest versions without editing either formula', async () => {
  const target = {
    id: '30000000-0000-4000-8000-000000000001',
    title: 'target',
    latex: 'y',
    versionId: '40000000-0000-4000-8000-000000000001',
  }
  let changed = true
  const writes: unknown[] = []
  transport.mockImplementation(async (_url, options) => {
    if (options.method) {
      writes.push(structuredClone(options.body))
      changed = false
    }
    return {
      formulaId,
      versionId,
      items: [
        { id: 'edge', formula: target, contentChanged: changed, createdAt: '2026-11-13T00:00:00Z' },
      ],
    }
  })
  const wrapper = mount(AccountFormulaRelations, {
    props: { formulaId, ownerId: 'a', versionId },
    global: {
      plugins: [[VueQueryPlugin, { queryClient: client }]],
      stubs: { MathFormula: true, NuxtLink: true, RelatedFormulaPicker: true },
    },
  })
  await flushPromises()
  const button = wrapper.findAll('button').find((x) => x.text() === '重新核对关联')
  expect(button).toBeDefined()
  await button!.trigger('click')
  await flushPromises()
  expect(writes).toEqual([
    {
      targetId: target.id,
      expectedVersionId: versionId,
      expectedTargetVersionId: target.versionId,
    },
  ])
  expect(transport.mock.calls.filter(([, options]) => options.method).map(([url]) => url)).toEqual([
    '/api/account/formulas/' + formulaId + '/relations',
  ])
  expect(wrapper.text()).not.toContain('公式内容已变化，请重新核对关联。')
  wrapper.unmount()
})

test('recommendations skip legacy learning items on home and still open them from history', async () => {
  const value = task()
  value.items = [0, 1, 2].map((index) => ({
    kind: 'STRUCTURAL',
    sourceIds: [formulaId],
    title: 'candidate-' + index,
    latex: 'x_' + index,
    reason: 'reason',
    conditions: 'condition',
    steps: [{ latex: 'x', explanation: 'step' }],
  }))
  value.items[1] = {
    kind: 'PRACTICE',
    sourceIds: [formulaId],
    title: 'candidate-1',
    prompt: 'question',
    answer: 'answer',
    explanation: 'explanation',
  }
  value.savedFormulaIds = [null, null, null]
  transport.mockImplementation(async (url, options) => {
    if (url.endsWith('/learning')) return learning()
    if (url.endsWith('/recommendation-history')) return { tasks: [value], nextCursor: null }
    return options.method ? { ...value, id: 'new-task' } : value
  })
  const wrapper = mount(FormulaRecommendations, {
    props: { formulaId, ownerId: 'a', versionId, position: { taskId: value.id, index: 1 } },
    global: {
      plugins: [[VueQueryPlugin, { queryClient: client }]],
      components: { RecommendationCandidate },
      stubs: {
        MathFormula: true,
        AppModal: modalStub,
        ChatMessageContent: true,
        NuxtLink: { template: '<a><slot /></a>' },
      },
    },
  })
  await flushPromises()
  expect(wrapper.findAll('article')).toHaveLength(1)
  expect(wrapper.text()).toContain('candidate-0')
  expect(wrapper.find('[role=dialog]').exists()).toBe(false)
  expect(wrapper.text()).toContain('适用条件')
  expect(wrapper.text()).not.toContain('生成公式推荐')
  expect(wrapper.findAll('.recommendation-heading button').map((button) => button.text())).toEqual([
    '推荐记录',
    '换一个',
  ])
  expect(wrapper.text()).not.toContain('重新生成')
  expect(wrapper.text()).not.toContain('消耗 AI 对话额度')
  expect(wrapper.text()).not.toContain('candidate-1')
  expect(transport.mock.calls.every(([, options]) => !options.method)).toBe(true)

  client.setQueryData(intelligenceKeys.recommendations('a', formulaId), {
    ...value,
    applicable: false,
  })
  await flushPromises()
  const replace = wrapper.get('.recommendation-replace')
  expect(replace.text()).toBe('换一个')
  expect(wrapper.find('.recommendation-footer').exists()).toBe(false)
  await replace.trigger('click')
  await flushPromises()
  expect(transport.mock.calls.filter(([, options]) => options.method === 'POST')).toHaveLength(0)
  expect(wrapper.emitted('update:position')).toEqual([[{ taskId: value.id, index: 2 }]])
  await wrapper.setProps({ position: { taskId: value.id, index: 2 } })
  expect(wrapper.get('article').text()).toContain('candidate-2')
  expect(wrapper.get('article').text()).not.toContain('查看解析')
  await wrapper.get('.recommendation-history-link').trigger('click')
  await flushPromises()
  const archived = wrapper
    .findAll('.recommendation-history-row')
    .find((row) => row.text().includes('candidate-1'))
  await archived!.trigger('click')
  const analysis = wrapper.get('[role=dialog]')
  expect(analysis.attributes('aria-label')).toBe('答案解析')
  expect(analysis.text()).toContain('candidate-1')
  await analysis.findAll('button').at(-1)!.trigger('click')
  const refreshed = wrapper.get('.recommendation-replace')
  expect(refreshed.text()).toBe('换一个')
  expect(refreshed.attributes('disabled')).toBeUndefined()
  await refreshed.trigger('click')
  await flushPromises()
  expect(transport.mock.calls.filter(([, options]) => options.method === 'POST')).toHaveLength(1)
  expect(wrapper.text()).toContain('candidate-0')
  wrapper.unmount()
})

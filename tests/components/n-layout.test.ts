import { afterEach, test, expect, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { computed, h, reactive, ref, Suspense, useId, watch } from 'vue'
import LibraryPage from '../../app/pages/library.vue'
import LibrarySearch from '../../app/components/LibrarySearch.vue'
import { useLibraryFilters } from '../../app/composables/useLibraryFilters'
import BatchResultActions from '../../app/components/BatchResultActions.vue'
import HomeFormulaRecommendations from '../../app/components/HomeFormulaRecommendations.vue'
import type { RecognitionBatchRegion } from '../../shared/types/recognition-batch'

const id = '10000000-0000-4000-8000-000000000001'
const other = '10000000-0000-4000-8000-000000000002'
function region(
  formulaId: string,
  position: number,
  status: RecognitionBatchRegion['status'] = 'COMPLETED',
): RecognitionBatchRegion {
  return {
    id: formulaId + position,
    formulaId,
    position,
    status,
    latex: 'x_' + position,
    x: 0,
    y: 0,
    width: 10,
    height: 10,
    currentAttempt: 1,
    cropFileId: null,
    taskId: null,
    errorMessage: null,
  }
}
const stubs = {
  MathFormula: true,
  NuxtLink: { template: '<a><slot /></a>' },
  FormulaCopyAction: {
    name: 'FormulaCopyAction',
    props: ['formulas', 'disabled'],
    template: '<button>copy</button>',
  },
  DocumentExportAction: {
    name: 'DocumentExportAction',
    props: ['formulaIds', 'initialMode', 'disabled'],
    template: '<button>export</button>',
  },
}
afterEach(() => vi.unstubAllGlobals())

test('library retains its search field and draft while the login guard revalidates a tab change', async () => {
  const route = reactive({ query: { view: undefined as string | undefined } })
  const session = {
    data: ref<{ user: { id: string } | null }>(),
    error: ref<Error>(),
    refresh: vi.fn(),
    status: ref('pending'),
  }
  const push = vi.fn()

  vi.stubGlobal('computed', computed)
  vi.stubGlobal('ref', ref)
  vi.stubGlobal('useId', useId)
  vi.stubGlobal('watch', watch)
  vi.stubGlobal('definePageMeta', vi.fn())
  vi.stubGlobal('useHead', vi.fn())
  vi.stubGlobal('useRoute', () => route)
  vi.stubGlobal('useRouter', () => ({ push }))
  vi.stubGlobal('useLibraryFilters', useLibraryFilters)
  vi.stubGlobal('useAccountSession', () => session)

  const wrapper = mount(
    {
      render: () => h(Suspense, null, { default: () => h(LibraryPage) }),
    },
    {
      global: {
        components: { LibrarySearch },
        stubs: {
          ...stubs,
          AppBrand: true,
          AppIcon: true,
          KnowledgeGraphEntry: true,
          LibraryViews: true,
          AccountHistory: true,
          AccountLibrary: { props: ['kind'], template: '<div>{{ kind }}</div>' },
        },
      },
    },
  )

  await flushPromises()
  expect(wrapper.text()).toContain('正在确认公式空间')
  expect(wrapper.find('input[type=search]').exists()).toBe(false)

  session.data.value = { user: { id } }
  session.status.value = 'success'
  await flushPromises()
  const search = wrapper.get<HTMLInputElement>('input[type=search]')

  search.element.value = '未提交的关键词'
  await search.trigger('input')
  push.mockClear()
  session.status.value = 'pending'
  await flushPromises()
  expect(wrapper.get('input[type=search]').element).toBe(search.element)
  expect(wrapper.text()).not.toContain('正在确认公式空间')

  session.status.value = 'success'
  route.query.view = 'favorites'
  await flushPromises()
  expect(wrapper.text()).toContain('favorites')
  expect(wrapper.get('input[type=search]').element).toBe(search.element)

  route.query.view = 'recent'
  await flushPromises()
  expect(wrapper.find('account-history-stub').exists()).toBe(true)
  expect(wrapper.get('input[type=search]').element).toBe(search.element)
  expect(search.element.value).toBe('未提交的关键词')
  expect(push).not.toHaveBeenCalled()

  session.data.value = { user: null }
  await flushPromises()
  expect(wrapper.find('input[type=search]').exists()).toBe(false)
})

test('batch actions select only completed unique results in displayed order and clear on batch change', async () => {
  const wrapper = mount(BatchResultActions, {
    props: {
      batchId: id,
      regions: [region(id, 0), region(other, 1), region('failed', 2, 'FAILED'), region(id, 3)],
    },
    global: { stubs },
  })
  await wrapper
    .findAll('button')
    .find((b) => b.text() === '全选结果')!
    .trigger('click')
  expect(wrapper.findComponent({ name: 'FormulaCopyAction' }).props('formulas')).toEqual([
    'x_0',
    'x_1',
  ])
  const exports = wrapper.findAllComponents({ name: 'DocumentExportAction' })
  expect(exports[0]!.props('formulaIds')).toEqual([id, other])
  expect(exports[1]!.props('initialMode')).toBe('study')
  await wrapper.setProps({ batchId: other })
  expect(exports[0]!.props('formulaIds')).toEqual([])
  wrapper.unmount()
})

test('batch copy and export are disabled above the existing twenty item limit', async () => {
  const wrapper = mount(BatchResultActions, {
    props: {
      batchId: id,
      regions: Array.from({ length: 21 }, (_, i) => region('formula-' + i, i)),
    },
    global: { stubs },
  })
  await wrapper
    .findAll('button')
    .find((b) => b.text() === '全选结果')!
    .trigger('click')
  expect(wrapper.findComponent({ name: 'FormulaCopyAction' }).props('disabled')).toBe(true)
  expect(
    wrapper.findAllComponents({ name: 'DocumentExportAction' }).every((w) => w.props('disabled')),
  ).toBe(true)
  wrapper.unmount()
})

test('home source survives URL selection, exposes unavailable sources safely and does not substitute another formula', async () => {
  const route = reactive({ query: { recommendationFormula: id }, hash: '' })
  const replace = vi.fn()
  const request = { error: computed(() => undefined), refresh: vi.fn() }
  vi.stubGlobal('useRoute', () => route)
  vi.stubGlobal('useRouter', () => ({ replace }))
  vi.stubGlobal('useState', (_key: string, init: () => null) => ref(init()))
  vi.stubGlobal('useAccountFormula', (source: { value: string }, owner: { value: string }) => ({
    request,
    formula: computed(() =>
      source.value === id && owner.value === 'owner'
        ? { id, title: 'source', versions: [{ id: other, latex: 'x' }] }
        : undefined,
    ),
  }))
  const wrapper = mount(HomeFormulaRecommendations, {
    props: { ownerId: 'owner', formulas: [{ id: other }] },
    global: {
      stubs: {
        ...stubs,
        FormulaRecommendations: {
          name: 'FormulaRecommendations',
          props: ['formulaId', 'ownerId', 'versionId'],
          template: '<div>recommendations</div>',
        },
        FormulaContextPicker: {
          name: 'FormulaContextPicker',
          props: ['title'],
          template: '<div>picker</div>',
        },
      },
    },
  })
  expect(wrapper.findComponent({ name: 'FormulaRecommendations' }).props('formulaId')).toBe(id)
  wrapper.findComponent({ name: 'FormulaRecommendations' }).vm.$emit('saved')
  expect(wrapper.emitted('saved')).toHaveLength(1)
  expect(wrapper.text()).not.toContain('更换来源')
  route.query.recommendationFormula = other
  await flushPromises()
  expect(wrapper.findComponent({ name: 'FormulaRecommendations' }).exists()).toBe(false)
  expect(wrapper.text()).toContain('正在读取推荐来源')
  wrapper.unmount()
})

import { beforeEach, expect, test, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import Canvas from '../../app/components/KnowledgeGraphCanvas.client.vue'
import { knowledgeAutoLayout } from '../../app/utils/knowledge-layout'
import { downloadKnowledgeGraph } from '../../app/utils/knowledge-export'
import type { GraphView } from '../../shared/schemas/knowledge-graph'

vi.mock('@xyflow/vue', async () => {
  const { defineComponent, h } = await import('vue')
  return {
    MarkerType: { ArrowClosed: 'arrowclosed' },
    VueFlow: defineComponent({
      name: 'VueFlow',
      props: ['nodes', 'edges'],
      setup: () => () => h('div'),
    }),
  }
})
vi.mock('../../app/utils/knowledge-layout', async (original) => ({
  ...(await original<typeof import('../../app/utils/knowledge-layout')>()),
  knowledgeAutoLayout: vi.fn(),
}))

function graph(saved = false): GraphView {
  return {
    scope: 'categories',
    categories: [],
    relations: [],
    nodes: ['a', 'b'].map((id, index) => ({
      id,
      kind: 'category',
      scope: id,
      label: id,
      count: 0,
      revision: null,
      attributes: [],
      position: saved ? { x: index * 200, y: 40 } : null,
    })),
  } as GraphView
}
function canvas(value = graph()) {
  return mount(Canvas, {
    props: { graph: value, editing: true, connecting: false, source: null, busy: false },
    global: {
      stubs: { KnowledgeGraphFlowNode: true, KnowledgeGraphFlowEdge: true, AppIcon: true },
    },
  })
}
const auto = vi.mocked(knowledgeAutoLayout)
beforeEach(() => {
  auto.mockReset().mockResolvedValue(
    new Map([
      ['a', { x: 100, y: 200 }],
      ['b', { x: 300, y: 200 }],
    ]),
  )
})

test('only first unpositioned graph is arranged; refetch, filtering, edits and connection mode preserve positions', async () => {
  const wrapper = canvas()
  await flushPromises()
  expect(auto).toHaveBeenCalledTimes(1)
  expect(wrapper.emitted('move')).toHaveLength(1)
  const points = () =>
    wrapper
      .getComponent({ name: 'VueFlow' })
      .props('nodes')
      .map((node: { position: unknown }) => node.position)
  const initial = points()
  await wrapper.setProps({ graph: graph(), connecting: true, source: 'a' })
  await flushPromises()
  expect(points()).toEqual(initial)
  const filtered = graph()
  filtered.nodes = filtered.nodes.slice(0, 1)
  await wrapper.setProps({ graph: filtered })
  await wrapper.setProps({ graph: graph() })
  await flushPromises()
  expect(points()).toEqual(initial)
  expect(auto).toHaveBeenCalledTimes(1)
})

test('saved graphs are not automatically arranged; explicit reset invokes the rule once', async () => {
  const wrapper = canvas(graph(true))
  await flushPromises()
  expect(auto).not.toHaveBeenCalled()
  await wrapper.setProps({ graph: graph() })
  await flushPromises()
  expect(auto).not.toHaveBeenCalled()
  await (wrapper.vm as unknown as { relayout: () => Promise<void> }).relayout()
  expect(auto).toHaveBeenCalledTimes(1)
})

test('empty graph waits for its first generation and dragging cancels a pending layout', async () => {
  let finish!: (value: Map<string, { x: number; y: number }>) => void
  auto.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve
      }),
  )
  const empty = graph()
  empty.nodes = []
  const wrapper = canvas(empty)
  expect(auto).not.toHaveBeenCalled()
  await wrapper.setProps({ graph: graph() })
  expect(auto).toHaveBeenCalledTimes(1)
  wrapper
    .getComponent({ name: 'VueFlow' })
    .vm.$emit('nodeDragStop', { nodes: [{ id: 'a', position: { x: 900, y: 900 } }] })
  finish(new Map([['a', { x: 10, y: 10 }]]))
  await flushPromises()
  expect(wrapper.emitted('move')).toHaveLength(1)
})

test('export uses current positions without invoking automatic layout', async () => {
  vi.stubGlobal('URL', { createObjectURL: () => 'blob:test', revokeObjectURL: vi.fn() })
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  try {
    await downloadKnowledgeGraph(graph(true), '图谱', new Map([['a', { x: 500, y: 600 }]]))
    expect(auto).not.toHaveBeenCalled()
  } finally {
    click.mockRestore()
    vi.unstubAllGlobals()
  }
})

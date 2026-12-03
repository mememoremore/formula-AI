<script setup lang="ts">
import { computed, ref, shallowRef, watch, onScopeDispose, nextTick } from 'vue'
import {
  MarkerType,
  VueFlow,
  type Connection,
  type Edge,
  type EdgeMouseEvent,
  type Node,
  type NodeDragEvent,
  type NodeMouseEvent,
  type VueFlowInstance,
} from '@xyflow/vue'
import '@xyflow/vue/dist/style.css'
import type { GraphNode, GraphPosition, GraphView } from '#shared/schemas/knowledge-graph'
import { knowledgeLayout, knowledgeAutoLayout } from '~/utils/knowledge-layout'
import { knowledgeLabels } from '~/utils/knowledge-labels'

type FlowNode = Node<{ model: GraphNode; editing: boolean; source: boolean }, 'knowledge'>

const props = defineProps<{
  graph: GraphView
  editing: boolean
  connecting: boolean
  source: string | null
  busy: boolean
}>()
const emit = defineEmits<{
  node: [id: string]
  relation: [id: string]
  connect: [source: string, target: string]
  move: [positions: { node: string; position: GraphPosition }[]]
  reset: []
}>()
const instance = shallowRef<VueFlowInstance<FlowNode, Edge>>()
const expanded = ref(false)
const zoomPercent = ref(100)
const flowNodes = shallowRef<FlowNode[]>([])
const layout = computed(() => knowledgeLayout(props.graph.nodes, props.graph.relations))
const positions = new Map<string, GraphPosition>()
let initialized = false
let layoutGeneration = 0

onScopeDispose(() => {
  layoutGeneration++
})

async function relayout(graph = props.graph) {
  const generation = ++layoutGeneration

  try {
    const result = await knowledgeAutoLayout(graph.nodes, graph.relations)

    if (generation !== layoutGeneration) return
    for (const [id, point] of result) positions.set(id, point)
    flowNodes.value = flowNodes.value.map((node) => ({
      ...node,
      position: positions.get(node.id) ?? node.position,
    }))
    // Save automatic positions too, so revisiting the page does not arrange it again.
    emit(
      'move',
      [...result].map(([node, position]) => ({ node, position })),
    )
    await nextTick()
    fit()
  } catch {
    /* Keep existing positions if automatic layout cannot finish. */
  }
}

const marker = { type: MarkerType.ArrowClosed, color: '#aa97de' }
const labels = computed(() =>
  knowledgeLabels(
    props.graph.nodes,
    props.graph.relations,
    new Map(flowNodes.value.map((node) => [node.id, node.position])),
  ),
)
const flowEdges = computed<Edge[]>(() =>
  props.graph.relations.map((edge) => ({
    id: edge.id,
    source: edge.from,
    target: edge.to,
    label: edge.name,
    ariaLabel: '查看关系：' + edge.name,
    type: 'knowledge',
    data: {
      labelBox: labels.value.edgeLabels.get(edge.id),
      onInspect: () => emit('relation', edge.id),
    },
    interactionWidth: 34,
    style: { stroke: '#aa97de', strokeWidth: 2 },

    markerEnd: edge.direction === 'none' ? undefined : marker,
    markerStart: edge.direction === 'both' ? marker : undefined,
  })),
)

watch(
  [() => props.graph, () => props.connecting, () => props.source],
  ([graph, editing, source]) => {
    flowNodes.value = graph.nodes.map((node) => ({
      id: node.id,
      type: 'knowledge',
      position: node.position ?? positions.get(node.id) ?? layout.value.get(node.id)!,
      ariaLabel: node.label,
      data: { model: node, editing, source: source === node.id },
    }))
    for (const node of flowNodes.value) positions.set(node.id, node.position)
    if (!initialized && graph.nodes.length) {
      initialized = true
      if (!graph.nodes.some((node) => node.position)) void relayout()
    }
  },
  { immediate: true },
)

function fit() {
  const boxes = [
    ...labels.value.nodeLabels.values(),
    ...labels.value.edgeLabels.values(),
    ...flowNodes.value.map((node) => ({ ...node.position, width: 48, height: 32 })),
  ]

  if (!boxes.length) return

  const x = Math.min(...boxes.map((box) => box.x)),
    y = Math.min(...boxes.map((box) => box.y))

  void instance.value?.fitBounds(
    {
      x,
      y,
      width: Math.max(...boxes.map((box) => box.x + box.width)) - x,
      height: Math.max(...boxes.map((box) => box.y + box.height)) - y,
    },
    { padding: 0.12 },
  )
}

function initialize(view: VueFlowInstance<FlowNode, Edge>) {
  instance.value = view
  fit()
}

function connect({ source, target }: Connection) {
  if (source && target && source !== target) emit('connect', source, target)
}

function moved(event: NodeDragEvent<FlowNode>) {
  layoutGeneration++
  for (const node of event.nodes) positions.set(node.id, node.position)
  emit(
    'move',
    event.nodes.map((node) => ({ node: node.id, position: node.position })),
  )
}

function pickNode({ node }: NodeMouseEvent<FlowNode>) {
  emit('node', node.id)
}

function pickEdge({ edge }: EdgeMouseEvent) {
  emit('relation', edge.id)
}

async function toggleExpand() {
  expanded.value = !expanded.value
  await nextTick()
  // 等待 ResizeObserver 更新画布尺寸，再按新尺寸居中。
  await new Promise<void>((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
  )
  fit()
}

defineExpose({ fit, toggleExpand, relayout, positions: () => new Map(positions) })
</script>

<template>
  <div class="graph-canvas-body" :class="{ expanded }" @keydown.esc="expanded && toggleExpand()">
    <div v-if="graph.nodes.length" class="graph-viewport" aria-label="知识图谱画布">
      <VueFlow
        v-model:nodes="flowNodes"
        :edges="flowEdges"
        :nodes-draggable="editing && !busy"
        :nodes-connectable="connecting && !busy"
        :edges-reconnectable="false"
        :delete-key-code="null"
        :connection-radius="30"
        :node-click-distance="6"
        :selection-on-drag="false"
        :zoom-on-pinch="true"
        :zoom-on-scroll="true"
        :min-zoom="0.15"
        :max-zoom="2.5"
        :fit-view="true"
        :fit-view-options="{ padding: 0.19, maxZoom: 1 }"
        :only-render-visible-elements="graph.nodes.length > 150"
        :pro-options="{ hideAttribution: true }"
        @init="initialize"
        @connect="connect"
        @node-click="pickNode"
        @edge-click="pickEdge"
        @node-drag-stop="moved"
        @viewport-change="zoomPercent = Math.round($event.zoom * 100)"
      >
        <template #node-knowledge="node">
          <KnowledgeGraphFlowNode v-bind="node" :label-box="labels.nodeLabels.get(node.id)" />
        </template>
        <template #edge-knowledge="edge"><KnowledgeGraphFlowEdge v-bind="edge" /></template>
      </VueFlow>
    </div>
    <p v-else class="graph-empty">
      此{{ graph.scope === 'categories' ? '图谱' : '分类' }}暂无已保存的公式。
    </p>
    <div v-if="graph.nodes.length" class="graph-zoom" role="group" aria-label="画布缩放">
      <button type="button" aria-label="缩小" @click="instance?.zoomOut()">−</button>
      <button type="button" aria-label="适应画布" @click="fit">适应画布</button>
      <button type="button" :disabled="busy" aria-label="重新布局" @click="emit('reset')">
        重新布局
      </button>
      <span class="zoom-percent" aria-live="polite">{{ zoomPercent }}%</span>
      <button type="button" aria-label="放大" @click="instance?.zoomIn()">＋</button>
      <button v-if="expanded" type="button" aria-label="退出大图" @click="toggleExpand">
        <AppIcon name="collapse" :size="16" />
      </button>
    </div>
  </div>
</template>

<style scoped>
.graph-canvas-body {
  position: relative;
  min-width: 0;
}
.zoom-percent {
  padding: 0 4px;
  font-size: 11px;
  color: var(--color-text-secondary);
}
.graph-viewport,
.graph-empty {
  height: var(--graph-content-height);
  margin: 0;
  border-block: 1px solid var(--color-border);
  background: #fcfaff;
}
.graph-viewport {
  padding-bottom: 39px;
}
.graph-empty {
  display: grid;
  place-items: center;
  color: var(--color-text-secondary);
  font-size: 13px;
}
.graph-zoom {
  position: absolute;
  right: 8px;
  bottom: 7px;
  display: flex;
  align-items: center;
  padding-inline: 2px;
  border: 1px solid var(--color-border);
  border-radius: 10px;
  background: var(--color-surface);
  box-shadow: var(--shadow-card);
}
.graph-zoom button {
  display: grid;
  min-width: 40px;
  min-height: 40px;
  place-items: center;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--color-text-secondary);
  font: inherit;
  font-size: 14px;
}
.expanded {
  position: fixed;
  inset: 0;
  z-index: 90;
  display: flex;
  flex-direction: column;
  background: var(--color-surface);
}
.expanded .graph-viewport {
  flex: 1;
}
.expanded .graph-zoom {
  bottom: max(7px, var(--safe-area-bottom));
}
.graph-viewport {
  padding-bottom: 0;
  background: white;
  border: 0;
}
.graph-empty {
  background: white;
  border: 0;
}
.graph-zoom {
  position: static;
  width: fit-content;
  max-width: 100%;
  margin: 18px auto 10px;
  padding: 0;
  border: 0;
  box-shadow: none;
  background: transparent;
  flex-wrap: wrap;
  justify-content: center;
  gap: 6px;
}
.graph-zoom button {
  background: #f0eafd;
  border-radius: 12px;
  padding: 8px 10px;
  color: #8764ca;
  font-size: 12px;
  min-width: 32px;
  min-height: 42px;
}
.zoom-percent {
  color: #aa96c5;
  font-size: 12px;
}
</style>

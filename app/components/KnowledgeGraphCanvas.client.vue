<script setup lang="ts">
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
import { knowledgeLayout } from '~/utils/knowledge-layout'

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
const marker = { type: MarkerType.ArrowClosed, color: '#aa97de' }
const flowEdges = computed<Edge[]>(() =>
  props.graph.relations.map((edge) => ({
    id: edge.id,
    source: edge.from,
    target: edge.to,
    label: edge.name,
    ariaLabel: '查看关系：' + edge.name,
    type: 'knowledge',
    interactionWidth: 34,
    style: { stroke: '#aa97de', strokeWidth: 2 },

    markerEnd: edge.direction === 'none' ? undefined : marker,
    markerStart: edge.direction === 'both' ? marker : undefined,
  })),
)

watch(
  [() => props.graph, () => props.connecting, () => props.source],
  ([graph, editing, source], [previous]) => {
    const positions = new Map(flowNodes.value.map((node) => [node.id, node.position]))

    flowNodes.value = graph.nodes.map((node) => ({
      id: node.id,
      type: 'knowledge',
      position:
        (graph === previous ? positions.get(node.id) : node.position) ?? layout.value.get(node.id)!,
      ariaLabel: node.label,
      data: { model: node, editing, source: source === node.id },
    }))
  },
  { immediate: true },
)

watch(
  () => props.graph,
  (current, previous) => {
    if (
      previous.nodes.some((node) => node.position) &&
      !current.nodes.some((node) => node.position)
    )
      void nextTick(fit)
  },
)

function fit() {
  void instance.value?.fitView({ padding: 0.19, maxZoom: 1 })
}

function initialize(view: VueFlowInstance<FlowNode, Edge>) {
  instance.value = view
  fit()
}

function connect({ source, target }: Connection) {
  if (source && target && source !== target) emit('connect', source, target)
}

function moved(event: NodeDragEvent<FlowNode>) {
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

defineExpose({ fit, toggleExpand })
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
        <template #node-knowledge="node"><KnowledgeGraphFlowNode v-bind="node" /></template>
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
  flex: none;
  inline-size: 6ch;
  text-align: center;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  color: #aa96c5;
}
</style>

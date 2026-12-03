<script setup lang="ts">
import { Ellipsis } from '@lucide/vue'
import { useQuery } from '@tanstack/vue-query'
import { downloadKnowledgeGraph } from '~/utils/knowledge-export'
import { normalizeFormulaSearch, visibleFormulaText } from '#shared/formula-search'
import type {
  GraphCommand,
  GraphNode,
  GraphPosition,
  GraphRelation,
  GraphScope,
  GraphView,
} from '#shared/schemas/knowledge-graph'

const props = defineProps<{ ownerId: string }>()
const queryClient = useNuxtApp().$queryClient
const scope = ref<GraphScope>('categories')
const mode = ref<'map' | 'list'>('map')
const search = ref('')
const editing = ref(false)
const connecting = ref(false)
const managing = ref(false)
const toolsMenu = ref<HTMLDetailsElement>()
const canvas = useTemplateRef('canvas')
const aiPanel = useTemplateRef('aiPanel')
const source = ref<string | null>(null)
const panel = ref<{ kind: 'node'; node: string } | { kind: 'relation'; from: string; to: string }>()
const feedback = ref('')
const categoryOptions = ref<GraphView['categories']>([])
const key = (owner: string, selected: GraphScope) => ['knowledge-graph', owner, selected]
const endpoint = '/api/account/knowledge-graph'

const graphQuery = useQuery(
  {
    queryKey: computed(() => key(props.ownerId, scope.value)),
    queryFn: ({ signal }) =>
      $fetch<GraphView>(endpoint, {
        query: { scope: scope.value },
        headers: { 'x-account-id': props.ownerId },
        signal,
      }),
    retry: false,
  },
  queryClient,
)

const graph = computed(() => graphQuery.data.value)
const filteredGraph = computed(() => {
  const value = graph.value,
    query = normalizeFormulaSearch(search.value.trim())

  if (!value || !query) return value

  const matchingEdges = value.relations.filter((edge) =>
    normalizeFormulaSearch(edge.name + edge.basis).includes(query),
  )
  const ids = new Set(matchingEdges.flatMap((edge) => [edge.from, edge.to]))

  for (const node of value.nodes) {
    if (
      normalizeFormulaSearch(
        node.label + (node.kind === 'formula' ? visibleFormulaText(node.latex) : ''),
      ).includes(query)
    )
      ids.add(node.id)
  }
  return {
    ...value,
    nodes: value.nodes.filter((node) => ids.has(node.id)),
    relations: value.relations.filter((edge) => ids.has(edge.from) && ids.has(edge.to)),
  }
})

watch(
  graph,
  (value) => {
    if (value) categoryOptions.value = value.categories
  },
  { immediate: true },
)

const options = computed(() => [
  { value: 'categories', label: '全部分类' },
  ...categoryOptions.value.map((category) => ({ value: category.id, label: category.label })),
])

const { execute, busy } = useAccountMutation<
  { scope: GraphScope; command: GraphCommand },
  GraphView
>(
  'knowledge-graph',
  (request, { owner, signal }) =>
    $fetch<GraphView>(endpoint, {
      method: 'POST',
      query: { scope: request.scope },
      headers: { 'x-account-id': owner },
      body: request.command,
      signal,
    }),
  (result, request, owner) => queryClient.setQueryData(key(owner, request.scope), result),
  () => props.ownerId,
)

const shownNode = computed(() => {
  const value = panel.value

  return value?.kind === 'node'
    ? graph.value?.nodes.find((node) => node.id === value.node)
    : undefined
})

const shownRelation = computed(() => {
  const value = panel.value

  if (value?.kind !== 'relation') return undefined

  return graph.value?.relations.find(
    (edge) =>
      (edge.from === value.from && edge.to === value.to) ||
      (edge.from === value.to && edge.to === value.from),
  )
})

watch(scope, () => {
  search.value = ''
  editing.value = false
  managing.value = false
  connecting.value = false
  mode.value = 'map'
  source.value = null
  panel.value = undefined
  feedback.value = ''
})

async function exportGraph() {
  const value = graph.value

  if (!value) return

  const name = value.categories.find((category) => category.id === value.scope)?.label ?? '全部分类'

  closeTools()
  try {
    await downloadKnowledgeGraph(value, name + '知识图谱', canvas.value?.positions())
  } catch {
    feedback.value = '图谱导出未完成，请重试。'
  }
}

function openCategory(node: GraphNode) {
  if (node.kind === 'category') scope.value = node.scope
}

function cancelConnection() {
  connecting.value = false
  source.value = null
}

function setMode(next: 'map' | 'list') {
  mode.value = next
  editing.value = false
  managing.value = false
  cancelConnection()
  if (next === 'list')
    void nextTick(() =>
      document
        .getElementById('graph-relations')
        ?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
    )
}

function closeTools() {
  if (toolsMenu.value) toolsMenu.value.open = false
}

function showBuildHistory() {
  closeTools()
  aiPanel.value?.showHistory()
}

function startLayout() {
  closeTools()
  setMode('map')
  editing.value = true
}

async function resetLayout() {
  closeTools()

  const wasEditing = editing.value

  setMode('map')
  editing.value = wasEditing
  if (!(await submit({ kind: 'reset-layout' }))) return
  await nextTick()
  await canvas.value?.relayout(graph.value)
}

async function expandCanvas() {
  closeTools()
  setMode('map')
  await nextTick()
  await canvas.value?.toggleExpand()
}

function nodeClick(id: string) {
  if (busy.value) return

  if (connecting.value) {
    if (source.value && source.value !== id) connect(source.value, id)
    else source.value = source.value === id ? null : id
    return
  }

  const node = graph.value?.nodes.find((item) => item.id === id)

  if (node) panel.value = { kind: 'node', node: id }
}

function closePanel() {
  panel.value = undefined
  feedback.value = ''
}

function armNode(id?: string) {
  setMode('map')
  connecting.value = true
  source.value = id ?? null
  panel.value = undefined
}

function connect(from: string, to: string) {
  if (from === to || busy.value) return
  cancelConnection()
  panel.value = { kind: 'relation', from, to }
}

function inspectRelation(id: string) {
  const edge = graph.value?.relations.find((item) => item.id === id)

  if (edge) connect(edge.from, edge.to)
}

async function submit(command: GraphCommand) {
  const selectedScope = scope.value

  feedback.value = ''
  try {
    await execute({ scope: selectedScope, command })
    if (
      scope.value === selectedScope &&
      (command.kind === 'relation' || command.kind === 'attributes')
    )
      panel.value = undefined
    return true
  } catch (error) {
    if (isAccountWriteCancelled(error)) return

    const status = (error as { statusCode?: number }).statusCode

    if (status === 409) {
      feedback.value = '图谱已变化，请关闭详情后重试。'
      await graphQuery.refetch()
    } else {
      feedback.value = '无法保存图谱，请重试。'
    }
  }
}

function savePositions(positions: { node: string; position: GraphPosition }[]) {
  if (positions.length) void submit({ kind: 'layout', positions })
}

function relationNodes(edge?: GraphRelation) {
  const value = panel.value

  if (value?.kind !== 'relation') return []

  const nodes = graph.value?.nodes ?? []

  return [edge?.from ?? value.from, edge?.to ?? value.to].map((id) =>
    nodes.find((node) => node.id === id),
  )
}
</script>

<template>
  <section class="graph-workspace" aria-label="图谱工作区">
    <PageHeader
      title=""
      :back-to="scope === 'categories' ? '/library' : undefined"
      class="graph-title"
    >
      <button
        v-if="scope !== 'categories'"
        type="button"
        class="icon-button graph-back"
        aria-label="返回全部分类"
        @click="scope = 'categories'"
      >
        <AppIcon name="chevronLeft" :size="20" />
      </button>
      <details v-if="graph" ref="toolsMenu" class="graph-tools" @keydown.esc.stop="closeTools">
        <summary class="icon-button" aria-label="图谱工具"><Ellipsis :size="20" /></summary>
        <div class="graph-tool-menu">
          <button type="button" :disabled="busy || !graph.nodes.length" @click="startLayout">
            <AppIcon name="pencil" :size="15" />
            调整节点位置
          </button>
          <button type="button" :disabled="busy || !graph.nodes.length" @click="resetLayout">
            <AppIcon name="rotate" :size="15" />
            重新布局
          </button>
          <button type="button" :disabled="busy || !graph.nodes.length" @click="expandCanvas">
            <AppIcon name="expand" :size="15" />
            展开大图
          </button>
          <button type="button" :disabled="busy || !graph.nodes.length" @click="exportGraph">
            <AppIcon name="download" :size="15" />
            导出图谱
          </button>
          <button type="button" @click="showBuildHistory">
            <AppIcon name="sparkles" :size="15" />
            AI 构建记录
          </button>
        </div>
      </details>
    </PageHeader>
    <LearningSpaceHero
      title="知识图谱"
      description="把公式连成知识，把关系说明白。"
      icon="share"
      knowledge
    />
    <section class="graph-card" aria-label="图谱内容">
      <p v-if="graphQuery.isPending.value" class="graph-feedback" role="status">正在读取图谱…</p>
      <div v-else-if="graphQuery.isError.value" class="graph-feedback" role="alert">
        图谱加载失败。
        <button type="button" class="text-button" @click="graphQuery.refetch()">重试</button>
      </div>

      <template v-if="graph">
        <div class="graph-overview">
          <div class="graph-scope-summary">
            <AppSelect
              v-model="scope"
              class="graph-scope"
              label="图谱分类"
              :options="options"
              :disabled="busy"
            />
            <span>
              {{ graph.nodes.length }} {{ scope === 'categories' ? '个分类' : '条公式' }} ·
              {{ graph.relations.length }} 条关系
            </span>
          </div>
          <button class="text-button" :disabled="!graph.nodes.length" @click="expandCanvas">
            展开大图
          </button>
        </div>
        <KnowledgeGraphCanvas
          v-if="filteredGraph"
          ref="canvas"
          :key="scope"
          :graph="filteredGraph"
          :editing="true"
          :connecting="connecting"
          :source="source"
          :busy="busy"
          @node="nodeClick"
          @relation="inspectRelation"
          @connect="connect"
          @move="savePositions"
          @reset="resetLayout"
        />
        <p class="graph-legend">● {{ scope === 'categories' ? '分类' : '公式' }} ── 关系</p>
        <p class="graph-gesture-hint">拖动公式调整位置；点击查看属性，拖动空白平移，双指缩放。</p>
      </template>
    </section>

    <div v-if="graph" class="graph-actions">
      <button v-if="connecting" type="button" class="button graph-cancel" @click="cancelConnection">
        取消连线
      </button>
      <button
        v-else-if="editing"
        type="button"
        class="button button-primary"
        :disabled="busy"
        @click="editing = false"
      >
        完成布局
      </button>
      <button
        v-else
        type="button"
        class="button graph-add"
        :disabled="graph.nodes.length < 2 || busy"
        @click="armNode()"
      >
        <AppIcon name="plus" :size="17" />
        添加关系
      </button>
      <KnowledgeGraphAi ref="aiPanel" :owner-id="ownerId" @changed="graphQuery.refetch()" />
    </div>

    <section v-if="graph" class="card graph-relations-section">
      <div id="graph-relations" class="graph-list">
        <h2>关系列表</h2>
        <KnowledgeGraphDetails
          :key="scope"
          kind="list"
          :graph="filteredGraph ?? graph"
          :owner-id="ownerId"
          :endpoints="[]"
          :editing="true"
          :busy="busy"
          feedback=""
          @inspect="inspectRelation"
          @save="submit"
        />
      </div>
    </section>
    <p v-if="feedback && !panel" class="graph-feedback" role="alert">{{ feedback }}</p>
    <KnowledgeGraphDetails
      v-if="panel && graph"
      :key="JSON.stringify(panel)"
      :kind="panel.kind"
      :graph="graph"
      :owner-id="ownerId"
      :node="shownNode"
      :relation="shownRelation"
      :endpoints="relationNodes(shownRelation)"
      editing
      :busy="busy"
      :feedback="feedback"
      @close="closePanel"
      @formula-saved="graphQuery.refetch()"
      @category="openCategory"
      @arm="armNode"
      @inspect="inspectRelation"
      @save="submit"
    />
  </section>
</template>

<style scoped>
.graph-workspace,
.graph-card,
.graph-actions,
.graph-relations-section {
  min-width: 0;
  max-width: 100%;
}
.graph-heading,
.graph-status,
.graph-legend {
  flex-wrap: wrap;
  overflow-wrap: anywhere;
}
.graph-relations-section {
  padding: 12px;
}
.graph-actions :deep(.graph-suggestions) {
  width: 100%;
  box-sizing: border-box;
}

.graph-workspace {
  display: grid;
  gap: 10px;
  padding-bottom: 16px;
}
.graph-intro {
  padding: 4px 2px 12px;
}
.graph-intro h2 {
  font-size: 20px;
  line-height: 1.5;
}
.graph-intro p,
.graph-legend {
  color: var(--color-text-secondary);
  font-size: 13px;
  line-height: 1.7;
}
.graph-search {
  display: block;
  margin: 4px 12px 10px;
}
.graph-legend {
  padding: 0 12px;
}
.graph-list h2 {
  font-size: 16px;
  padding: 12px 0;
}
.graph-title {
  margin-bottom: 0;
}
.graph-back {
  order: -1;
  margin-left: -12px;
}
.graph-tools {
  position: relative;
  margin-left: auto;
}
.graph-tools summary {
  list-style: none;
  border: 1px solid var(--color-border);
  background: var(--color-surface);
  cursor: pointer;
}
.graph-tools summary::-webkit-details-marker {
  display: none;
}
.graph-tool-menu {
  position: absolute;
  z-index: 8;
  right: 0;
  top: calc(100% + 6px);
  display: grid;
  min-width: 145px;
  padding: 5px;
  border: 1px solid var(--color-border);
  border-radius: 11px;
  background: var(--color-surface);
  box-shadow: var(--shadow-card);
}
.graph-tool-menu button {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 40px;
  padding: 0 9px;
  border: 0;
  border-radius: 7px;
  color: var(--color-text);
  background: transparent;
  font: inherit;
  font-size: 13px;
  white-space: nowrap;
}
.graph-tool-menu button:hover {
  background: var(--color-primary-soft);
}
.graph-tool-menu button:disabled {
  opacity: 0.5;
}
.graph-heading,
.graph-status {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.graph-heading {
  padding: 4px 8px 4px 12px;
}
.graph-heading :deep(.select-select) {
  max-width: 59%;
  min-width: 0;
}
.graph-heading :deep(.select-trigger) {
  min-height: 38px;
  padding: 2px 6px 2px 0;
  border: 0;
  background: transparent;
  font-weight: 650;
}
.graph-heading :deep(.select-trigger .app-icon) {
  flex-shrink: 0;
  transform: rotate(0);
  transition: transform 160ms ease;
}
.graph-heading :deep(.select-trigger[aria-expanded='true'] .app-icon) {
  transform: rotate(90deg);
}
.graph-heading :deep(.select-menu) {
  right: auto;
  width: max-content;
  min-width: 9rem;
  max-width: 14rem;
}
.graph-heading :deep(.select-menu li span) {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.graph-heading :deep(.select-menu li .app-icon) {
  flex-shrink: 0;
}
@media (prefers-reduced-motion: reduce) {
  .graph-heading :deep(.select-trigger .app-icon) {
    transition: none;
  }
}
.graph-switch {
  display: flex;
  padding: 2px;
  border-radius: 9px;
  background: var(--color-background);
}
.graph-switch button {
  min-height: 32px;
  padding: 0 9px;
  border: 0;
  border-radius: 7px;
  color: var(--color-muted);
  background: transparent;
  font: inherit;
  font-size: 12px;
  white-space: nowrap;
}
.graph-switch button[aria-pressed='true'] {
  color: var(--color-primary);
  background: var(--color-surface);
  font-weight: 700;
  box-shadow: 0 1px 4px rgb(46 35 90 / 8%);
}
.graph-card {
  --graph-content-height: clamp(284px, 41svh, 384px);

  min-width: 0;
  border: 1px solid #e8e2f3;
  border-radius: 17px;
  background: var(--color-surface);
  box-shadow: var(--shadow-card);
}
.graph-status,
.graph-feedback {
  margin: 0;
  color: var(--color-muted);
  font-size: 12px;
}
.graph-status {
  flex-wrap: wrap;
  min-height: 39px;
  padding: 7px 12px;
}
.graph-feedback {
  padding: 8px 12px;
}
.graph-list {
  min-width: 0;
  height: auto;
  padding: 10px 12px;
  border-block: 1px solid var(--color-border);
}
.graph-manage {
  display: block;
  margin-left: auto;
  min-height: 40px;
}
.graph-actions {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}
.graph-add {
  color: #7a63bf;
  background: #efe9fa;
}
.graph-actions > .button,
.graph-actions :deep(.graph-ai-trigger) {
  gap: 5px;
  min-width: 0;
  min-height: 40px;
  padding: 4px 8px;
  border-radius: 10px;
  font-size: 13px;
  font-weight: 600;
}
.graph-actions :deep(.graph-ai-trigger) {
  background: #947ce1;
  box-shadow: none;
}
.graph-actions :deep(.graph-ai-trigger:hover:not(:disabled)) {
  background: #9d88e6;
}
.graph-cancel {
  background: var(--color-surface);
}
.graph-overview {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px;
  padding: 8px 18px 12px;
  color: #a69ab9;
  font-size: 13px;
}
.graph-search {
  margin-top: 10px;
}
.graph-search input {
  min-height: 36px;
  font-size: 12px;
}
.graph-card {
  background: white;
  padding: 12px 0 22px;
  border-radius: 20px;
  --graph-content-height: clamp(320px, 45vh, 460px);
}
.graph-legend,
.graph-gesture-hint {
  text-align: center;
  font-size: 13px;
  color: #aa99c2;
  line-height: 1.8;
  padding: 0 16px;
}
.graph-legend {
  color: #9576c7;
}
.graph-relations-section {
  border: 0;
  padding: 0;
  background: transparent;
  box-shadow: none;
}
.graph-list {
  padding: 0;
  border: 0;
}
.graph-list > h2 {
  font-size: 14px;
  color: #a58bc7;
}
.graph-actions :deep(.graph-ai-trigger) {
  background: var(--gradient-primary);
  box-shadow: 0 6px 16px #6257e51c;
  border-radius: 15px;
}
</style>

<style scoped>
.graph-heading {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}
.graph-heading .graph-search {
  flex: 1;
  min-width: 0;
  margin: 0;
}
.graph-heading :deep(.select) {
  flex-shrink: 0;
}
</style>

<style scoped>
.graph-scope-summary {
  display: flex;
  align-items: center;
  gap: 14px;
  flex-wrap: wrap;
  min-width: 0;
}
.graph-scope :deep(.select-trigger) {
  color: var(--color-primary);
  border: 0;
  background: transparent;
  box-shadow: none;
  font-size: 13px;
  min-height: 36px;
  padding: 4px 0;
}
.graph-scope :deep(.select-menu) {
  min-width: 10rem;
  width: max-content;
  max-width: min(16rem, 80vw);
  left: 0;
  right: auto;
}
.graph-overview {
  gap: 12px;
  flex-wrap: wrap;
}
</style>

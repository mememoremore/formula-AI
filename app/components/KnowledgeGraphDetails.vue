<script setup lang="ts">
import { ChevronDown, FolderOpen, GitBranch, Network } from '@lucide/vue'
import { useQuery } from '@tanstack/vue-query'
import AppModal from './AppModal.vue'
import {
  graphCommandSchema,
  type GraphAttribute,
  type GraphCommand,
  type GraphDirection,
  type GraphNode,
  type GraphRelation,
  type GraphView,
} from '#shared/schemas/knowledge-graph'

const props = defineProps<{
  kind: 'node' | 'relation' | 'list'
  graph: GraphView
  ownerId: string
  node?: GraphNode
  relation?: GraphRelation
  endpoints: (GraphNode | undefined)[]
  editing: boolean
  busy: boolean
  feedback: string
}>()
const emit = defineEmits<{
  close: []
  formulaSaved: []
  category: [node: GraphNode]
  arm: [id: string]
  inspect: [id: string]
  save: [command: GraphCommand]
}>()

const editFields = ref(props.kind === 'relation' && !props.relation)
const fieldsRevision = props.relation?.revision ?? props.node?.revision ?? null
const attributes = ref<GraphAttribute[]>(
  (props.relation?.attributes ?? props.node?.attributes ?? []).map((item) => ({ ...item })),
)
const name = ref(props.relation?.name ?? '')
const basis = ref(props.relation?.basis ?? '')
const direction = ref<GraphDirection>(props.relation?.direction ?? 'forward')
const reverse = ref(false)
const dirty = computed(() => {
  if (props.kind === 'relation' && !props.relation)
    return !!name.value.trim() && !!basis.value.trim()

  const original = props.relation?.attributes ?? props.node?.attributes ?? []

  return (
    JSON.stringify(attributes.value) !== JSON.stringify(original) ||
    (!!props.relation &&
      (name.value !== props.relation.name ||
        basis.value !== props.relation.basis ||
        direction.value !== props.relation.direction ||
        reverse.value ||
        props.relation.contentChanged))
  )
})
const selected = ref<string[]>([])
const confirmingRemove = ref(false)
const fieldError = ref('')
const directions = [
  { value: 'forward', label: '单向' },
  { value: 'both', label: '双向' },
  { value: 'none', label: '无方向' },
] as const
const title = computed(() => {
  if (props.kind === 'list') return '图谱关系'
  if (props.kind === 'relation') return props.relation ? '关系详情' : '添加关系'
  return props.node?.kind === 'category' ? '分类详情' : '公式属性'
})
const formulaNode = computed(() =>
  props.kind === 'node' && props.node?.kind === 'formula' ? props.node : undefined,
)
const categoryNode = computed(() =>
  props.kind === 'node' && props.node?.kind === 'category' ? props.node : undefined,
)
const formulaOverview = ref<HTMLElement>()
const attributeEditor = ref<HTMLElement>()
const overviewHeight = ref<number>()

watch(
  formulaOverview,
  (element, _, onCleanup) => {
    if (!element) return

    const measure = () => {
      overviewHeight.value = element.offsetHeight
    }
    const observer = new ResizeObserver(measure)

    measure()
    observer.observe(element)
    onCleanup(() => observer.disconnect())
  },
  { flush: 'post' },
)

async function openAttributeEditor() {
  editFields.value = true
  await nextTick()
  attributeEditor.value?.scrollIntoView({ block: 'start' })
}

const memberScope = computed(() => (props.node?.kind === 'category' ? props.node.scope : undefined))
const memberQuery = useQuery(
  {
    queryKey: computed(() => ['knowledge-graph', props.ownerId, memberScope.value]),
    enabled: computed(() => !!memberScope.value),
    queryFn: ({ signal }) =>
      $fetch<GraphView>('/api/account/knowledge-graph', {
        query: { scope: memberScope.value },
        headers: { 'x-account-id': props.ownerId },
        signal,
      }),
    retry: false,
  },
  useNuxtApp().$queryClient,
)

const members = computed(() =>
  (memberQuery.data.value?.nodes ?? []).filter((node) => node.kind === 'formula'),
)
const conditions = computed(() => [
  ...new Set(members.value.map((node) => node.conditions.trim()).filter(Boolean)),
])
const masteryLabels: Record<string, string> = {
  unfamiliar: '不熟悉',
  familiar: '较熟悉',
  mastered: '已掌握',
}

const nodesById = computed(() => new Map(props.graph.nodes.map((node) => [node.id, node.label])))
const removable = computed(() =>
  props.graph.relations.filter((edge) => selected.value.includes(edge.id)).slice(0, 100),
)
const first = computed(() => props.endpoints[reverse.value ? 1 : 0])
const second = computed(() => props.endpoints[reverse.value ? 0 : 1])

watch(
  () => props.graph.relations,
  (edges) => {
    const ids = new Set(edges.map((edge) => edge.id))

    selected.value = selected.value.filter((id) => ids.has(id))
    if (!selected.value.length) confirmingRemove.value = false
  },
)

function emitSave() {
  const item = props.node
  const command =
    props.kind === 'relation' && first.value && second.value
      ? {
          kind: 'relation',
          from: first.value.id,
          to: second.value.id,
          revision: fieldsRevision,
          name: name.value,
          basis: basis.value,
          direction: direction.value,
          attributes: attributes.value,
        }
      : item && {
          kind: 'attributes',
          node: item.id,
          revision: fieldsRevision,
          attributes: attributes.value,
        }
  const parsed = graphCommandSchema.safeParse(command)

  fieldError.value = parsed.success ? '' : '请填写关系名称、依据和完整且不重复的属性。'
  if (parsed.success) emit('save', parsed.data)
}

function toggleAll(event: Event) {
  const checked = (event.target as HTMLInputElement).checked

  selected.value = checked ? props.graph.relations.slice(0, 100).map((edge) => edge.id) : []
  confirmingRemove.value = false
}

function removeSelected() {
  if (!confirmingRemove.value) {
    confirmingRemove.value = true
    return
  }
  emit('save', {
    kind: 'remove-relations',
    relations: removable.value.map(({ id, revision }) => ({ id, revision })),
  })
}
</script>

<template>
  <component
    :is="kind === 'list' ? 'div' : AppModal"
    v-bind="
      kind === 'list'
        ? {}
        : {
            open: true,
            sheet: true,
            containedScroll: true,
            title,
            class: {
              'formula-attributes-sheet': formulaNode,
              'category-details-sheet': categoryNode,
            },
            style: overviewHeight
              ? { '--formula-overview-height': overviewHeight + 'px' }
              : undefined,
          }
    "
    @close="!busy && emit('close')"
  >
    <div class="graph-details">
      <template v-if="kind === 'list'">
        <p v-if="!graph.relations.length" class="detail-muted">暂无关系</p>
        <div v-if="editing && graph.relations.length" class="graph-selection">
          <label class="graph-select-all">
            <input
              type="checkbox"
              :indeterminate.prop="
                selected.length > 0 && selected.length < Math.min(graph.relations.length, 100)
              "
              :checked="selected.length === Math.min(graph.relations.length, 100)"
              :disabled="busy"
              @change="toggleAll"
            />
            全选
          </label>
          <span class="graph-selection-count" aria-live="polite">
            已选 {{ selected.length }} 条
          </span>
          <button
            class="graph-selection-delete"
            :aria-label="confirmingRemove ? '确认删除' : '删除所选'"
            type="button"
            :disabled="busy || !removable.length"
            @click="removeSelected"
          >
            {{ confirmingRemove ? '确认删除' : '删除' }}
          </button>
        </div>
        <div
          v-for="edge in graph.relations"
          :key="edge.id"
          class="graph-list-row relation-list-row"
        >
          <label v-if="editing" class="graph-row-check">
            <input
              v-model="selected"
              type="checkbox"
              :value="edge.id"
              :disabled="busy || (selected.length >= 100 && !selected.includes(edge.id))"
              :aria-label="'选择' + edge.name"
              @change="confirmingRemove = false"
            />
          </label>
          <button type="button" class="graph-row-content" @click="emit('inspect', edge.id)">
            <span>{{ nodesById.get(edge.from) }}</span>
            <span class="graph-row-relation relation-list-label">
              <span aria-hidden="true">↓</span>
              {{ edge.name }}
            </span>
            <span>{{ nodesById.get(edge.to) }}</span>
            <span class="relation-inspect">查看关系属性 ›</span>
          </button>
        </div>
      </template>

      <template v-else-if="kind === 'node' && node">
        <div v-if="node.kind === 'formula'" ref="formulaOverview" class="formula-overview">
          <h3>{{ node.label }}</h3>
          <div class="formula-inset"><MathFormula :latex="node.latex" :display="false" /></div>
          <KnowledgeGraphFormulaSource :formula="node" @saved="emit('formulaSaved')" />
          <dl class="detail-fields">
            <div>
              <dt>所属分类</dt>
              <dd>{{ node.category }}</dd>
            </div>
            <div>
              <dt>适用条件</dt>
              <dd><ChatMessageContent :content="node.conditions || '尚未填写'" /></dd>
            </div>
            <div>
              <dt>学习笔记</dt>
              <dd><ChatMessageContent :content="node.notes || '尚未填写'" /></dd>
            </div>
            <div>
              <dt>掌握情况</dt>
              <dd>{{ masteryLabels[node.mastery] ?? '不熟悉' }}</dd>
            </div>
          </dl>
        </div>
        <template v-else>
          <div class="category-summary">
            <span class="category-icon"><FolderOpen :size="17" aria-hidden="true" /></span>
            <h3>{{ node.label }}</h3>
            <span class="category-count">{{ node.count }} 条公式</span>
          </div>
          <p v-if="memberQuery.isPending.value" class="detail-muted" role="status">
            正在读取成员公式…
          </p>
          <p v-else-if="memberQuery.isError.value" class="detail-muted">
            读取成员公式失败
            <button class="text-button" type="button" @click="memberQuery.refetch()">重试</button>
          </p>
          <template v-else>
            <p v-if="!members.length" class="detail-muted">暂无成员公式</p>
            <details v-else class="member-details category-members" open>
              <summary>
                成员公式
                <ChevronDown :size="16" aria-hidden="true" />
              </summary>
              <div v-for="member in members" :key="member.id" class="member-row">
                <NuxtLink
                  :to="'/formulas/' + member.formulaId"
                  class="category-member-link"
                  :aria-label="member.label"
                >
                  <div>
                    <strong>{{ member.label }}</strong>
                    <MathFormula :latex="member.latex" :display="false" />
                  </div>
                  <AppIcon name="chevron" :size="15" />
                </NuxtLink>
                <dl v-if="member.attributes.length" class="detail-fields">
                  <div v-for="item in member.attributes" :key="item.name">
                    <dt>
                      {{ item.name }}
                      <small
                        v-if="
                          node?.aiAttributeKeys?.includes(item.name.normalize('NFC').toLowerCase())
                        "
                      >
                        · AI 生成
                      </small>
                    </dt>
                    <dd><ChatMessageContent :content="item.value" /></dd>
                  </div>
                </dl>
              </div>
            </details>
            <details v-if="conditions.length" class="member-details">
              <summary>适用条件</summary>
              <ChatMessageContent
                v-for="condition in conditions"
                :key="condition"
                :content="condition"
              />
            </details>
          </template>
        </template>
      </template>

      <template v-else-if="kind === 'relation'">
        <div class="detail-pair">
          <strong>{{ first?.label }}</strong>
          <span aria-hidden="true">
            {{ direction === 'both' ? '↔' : direction === 'forward' ? '→' : '·' }}
          </span>
          <strong>{{ second?.label }}</strong>
          <button
            v-if="editFields && direction === 'forward'"
            class="text-button"
            type="button"
            @click="reverse = !reverse"
          >
            反转
          </button>
        </div>
        <template v-if="editFields">
          <label>
            关系名称
            <input v-model="name" class="input" maxlength="80" placeholder="例如：用于推导" />
          </label>
          <label>
            关联依据
            <textarea v-model="basis" class="input" maxlength="2000" rows="3" />
          </label>
          <div>
            <span>方向</span>
            <AppSelect
              v-model="direction"
              label="关系方向"
              :disabled="busy"
              :options="directions"
            />
          </div>
        </template>
        <dl v-else-if="relation" class="detail-fields">
          <div>
            <dt>关系名称</dt>
            <dd>{{ relation.name }}</dd>
          </div>
          <div>
            <dt>关联依据</dt>
            <dd><ChatMessageContent :content="relation.basis" /></dd>
          </div>
          <div>
            <dt>来源</dt>
            <dd>{{ relation.origin === 'ai' ? 'AI 生成，建议核对' : '手动建立' }}</dd>
          </div>
          <div v-if="relation.contentChanged">
            <dt>核对状态</dt>
            <dd>关联内容已变化，请核对依据。</dd>
          </div>
        </dl>
      </template>

      <template v-if="kind !== 'list'">
        <div v-if="editFields" ref="attributeEditor" class="attribute-editor">
          <div v-for="(_, index) in attributes" :key="index" class="custom-property">
            <input
              v-model="attributes[index]!.name"
              class="input"
              aria-label="属性名称"
              placeholder="属性名称"
              maxlength="40"
            />
            <textarea
              v-model="attributes[index]!.value"
              class="input"
              aria-label="属性内容"
              placeholder="属性内容"
              rows="2"
              maxlength="6000"
            />
            <button type="button" class="text-button" @click="attributes.splice(index, 1)">
              删除属性
            </button>
          </div>
          <button
            type="button"
            class="text-button"
            :disabled="attributes.length >= 40"
            @click="attributes.push({ name: '', value: '' })"
          >
            ＋ 添加属性
          </button>
        </div>
        <section v-else-if="formulaNode && attributes.length" class="formula-knowledge">
          <h4>知识点</h4>
          <dl>
            <div v-for="item in attributes" :key="item.name">
              <dt>{{ item.name }}</dt>
              <dd><ChatMessageContent :content="item.value" /></dd>
            </div>
          </dl>
        </section>
        <dl v-else-if="attributes.length" class="detail-fields">
          <div v-for="item in attributes" :key="item.name">
            <dt>
              {{ item.name }}
              <small
                v-if="node?.aiAttributeKeys?.includes(item.name.normalize('NFC').toLowerCase())"
              >
                · AI 生成
              </small>
            </dt>
            <dd><ChatMessageContent :content="item.value" /></dd>
          </div>
        </dl>
        <div v-if="kind === 'relation'" class="detail-actions">
          <button
            v-if="editing && !editFields"
            type="button"
            class="detail-button"
            @click="editFields = true"
          >
            编辑属性
          </button>
          <button
            v-if="editFields"
            type="button"
            class="detail-button primary"
            :disabled="busy || !dirty"
            @click="emitSave"
          >
            保存
          </button>
        </div>
      </template>

      <p v-if="fieldError || feedback" role="alert" class="detail-muted">
        {{ fieldError || feedback }}
      </p>
    </div>
    <template v-if="formulaNode" #footer>
      <div class="formula-sheet-actions">
        <template v-if="!editFields">
          <button v-if="editing" type="button" class="detail-button" @click="openAttributeEditor">
            编辑属性
          </button>
          <NuxtLink class="detail-button primary" :to="'/formulas/' + formulaNode.formulaId">
            公式与学习笔记
          </NuxtLink>
        </template>
        <button
          v-else
          type="button"
          class="detail-button primary"
          :disabled="busy || !dirty"
          @click="emitSave"
        >
          保存
        </button>
      </div>
    </template>
    <template v-else-if="categoryNode" #footer>
      <div class="category-sheet-actions">
        <template v-if="!editFields">
          <button
            type="button"
            class="detail-button primary"
            @click="emit('category', categoryNode)"
          >
            <Network :size="16" aria-hidden="true" />
            查看分类图谱
          </button>
          <button
            v-if="editing"
            type="button"
            class="detail-button"
            :disabled="busy"
            @click="emit('arm', categoryNode.id)"
          >
            <GitBranch :size="16" aria-hidden="true" />
            选作起点
          </button>
          <button
            v-if="editing"
            type="button"
            class="detail-button"
            :disabled="busy"
            @click="openAttributeEditor"
          >
            <AppIcon name="pencil" :size="16" />
            编辑属性
          </button>
        </template>
        <button
          v-else
          type="button"
          class="detail-button primary"
          :disabled="busy || !dirty"
          @click="emitSave"
        >
          保存
        </button>
      </div>
    </template>
  </component>
</template>

<style scoped>
dialog.category-details-sheet[open] {
  height: auto;
  max-height: min(86dvh, 680px);
  padding: 0 0 env(safe-area-inset-bottom);
}
.category-details-sheet :deep(.modal-heading) {
  margin: 0;
  padding: 5px 14px 5px 17px;
  border-bottom: 1px solid var(--color-border);
}
.category-details-sheet :deep(.modal-body) {
  flex: 1 1 auto;
  overflow-y: auto;
  overscroll-behavior: contain;
}
.category-details-sheet .graph-details {
  padding: 14px 16px 12px;
}
.category-summary {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  min-width: 0;
  gap: 9px;
  padding: 11px;
  border: 1px solid #e9e0f5;
  border-radius: 13px;
  background: #f0eafb;
}
.category-summary h3 {
  font-size: 20px;
  line-height: 1.35;
  overflow-wrap: anywhere;
}
.category-icon,
.category-count {
  border-radius: 9px;
  color: var(--color-primary);
  background: var(--color-surface);
}
.category-icon {
  display: grid;
  place-items: center;
  width: 38px;
  height: 38px;
}
.category-count {
  padding: 2px 7px;
  font-size: 12px;
  white-space: nowrap;
}
.member-details.category-members {
  padding-top: 0;
  border-top: 0;
}
.category-members > summary {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  min-height: 40px;
  list-style: none;
  font-weight: 650;
  cursor: pointer;
}
.category-members > summary::-webkit-details-marker {
  display: none;
}
.category-members > summary svg {
  color: var(--color-muted);
  transform: rotate(-90deg);
}
.category-members[open] > summary svg {
  transform: none;
}
.category-members .member-row {
  min-width: 0;
  padding: 0;
}
.category-members .member-row + .member-row {
  margin-top: 8px;
}
.category-member-link {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 10px;
  min-width: 0;
  padding: 10px;
  border: 1px solid #e9e0f5;
  border-radius: 10px;
  color: var(--color-text);
  text-decoration: none;
  overflow-wrap: anywhere;
}
.category-member-link > svg {
  color: var(--color-muted);
}
.category-member-link :deep(.math-formula) {
  padding: 4px 0 0;
}
.category-sheet-actions {
  display: grid;
  flex-shrink: 0;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 7px;
  padding: 10px 16px 14px;
  border-top: 1px solid var(--color-border);
}
.category-sheet-actions .detail-button {
  justify-content: center;
  gap: 6px;
  min-height: 42px;
  padding: 5px 7px;
  font-size: 13px;
  font-weight: 600;
  line-height: 1.35;
}
.category-sheet-actions .detail-button.primary {
  grid-column: 1 / -1;
  border: 0;
  background: linear-gradient(112deg, #6844ec, #5d36d9);
  font-size: 14px;
}

dialog.formula-attributes-sheet[open] {
  height: min(
    78dvh,
    calc(var(--formula-overview-height, 320px) + 125px + env(safe-area-inset-bottom))
  );
  padding: 14px 16px calc(18px + env(safe-area-inset-bottom));
  border-radius: 20px 20px 0 0;
}
.formula-attributes-sheet :deep(.modal-heading) {
  margin-bottom: 2px;
}
.formula-attributes-sheet :deep(.modal-heading h2) {
  color: #776487;
  font-size: 13px;
  font-weight: 600;
}
.formula-attributes-sheet :deep(.modal-heading .icon-button) {
  width: 34px;
  min-width: 34px;
  min-height: 34px;
  height: 34px;
  border-radius: 50%;
  background: #f4f0fa;
  color: #776487;
}
.formula-attributes-sheet :deep(.modal-body) {
  overflow-y: auto;
  overscroll-behavior: contain;
}
.formula-attributes-sheet .graph-details {
  padding-bottom: 10px;
}
.formula-attributes-sheet .graph-details h3 {
  font-size: 18px;
}
.formula-attributes-sheet .detail-fields > div {
  padding-block: 12px;
}
.formula-attributes-sheet .detail-fields dt {
  color: #776487;
  font-weight: 600;
}
.formula-attributes-sheet .detail-fields dd {
  margin-top: 5px;
  font-size: 14px;
}
.formula-overview,
.attribute-editor {
  display: grid;
  gap: 12px;
}
.formula-overview {
  min-width: 0;
}
.formula-knowledge h4 {
  margin: 0 0 8px;
  font-size: 14px;
}
.formula-knowledge dl {
  display: grid;
  gap: 6px;
  margin: 0;
}
.formula-knowledge dl > div {
  min-width: 0;
  padding: 8px 10px;
  border: 1px solid #eee9f5;
  border-radius: 9px;
  background: #faf8fd;
}
.formula-knowledge dt {
  color: #776487;
  font-size: 13px;
  font-weight: 600;
}
.formula-knowledge dd {
  margin: 3px 0 0;
  font-size: 14px;
  overflow-wrap: anywhere;
}
.formula-sheet-actions {
  display: grid;
  flex-shrink: 0;
  grid-auto-flow: column;
  grid-auto-columns: 1fr;
  gap: 8px;
  padding-top: 10px;
  border-top: 1px solid #eee9f5;
}
.formula-sheet-actions .detail-button {
  justify-content: center;
  border: 0;
  background: #efe9fa;
  color: #7a63bf;
  font-size: 13px;
  font-weight: 600;
}
.formula-sheet-actions .detail-button.primary {
  background: #947ce1;
  color: #fff;
}
.formula-attributes-sheet .formula-inset {
  padding: 8px 10px;
  background: #f8f6fb;
  text-align: left;
}
.graph-details {
  display: grid;
  gap: 12px;
}
.graph-details h3,
.graph-details p,
.detail-fields,
.detail-fields dd {
  margin: 0;
}
.detail-fields > div {
  padding: 10px 0;
  border-bottom: 1px solid #eee9f5;
}
.detail-fields dt,
.detail-muted {
  color: var(--color-muted);
  font-size: 13px;
}
.detail-fields dd {
  margin-top: 3px;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.formula-inset,
.detail-pair {
  border-radius: 12px;
  padding: 10px;
  background: #f5f2fd;
}
.detail-pair {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.detail-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.detail-button {
  display: inline-flex;
  align-items: center;
  min-height: 40px;
  padding: 0 12px;
  border-radius: 9px;
  border: 1px solid #e5def1;
  background: white;
  color: var(--color-primary);
  font: inherit;
  font-size: 14px;
  text-decoration: none;
}
.detail-button.primary {
  color: white;
  background: #6844ec;
  border-color: #6844ec;
}
.detail-button.danger {
  color: #ac4057;
}
.detail-button:disabled {
  opacity: 0.5;
}
.graph-details label,
.custom-property {
  display: grid;
  gap: 6px;
}
.graph-details .input {
  width: 100%;
}
.relation-list-row button {
  grid-column: 2;
  width: 100%;
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.member-details {
  border-top: 1px solid #eee9f5;
  padding-top: 9px;
}
.member-row {
  display: grid;
  padding: 7px 0;
  gap: 4px;
}
.relation-inspect {
  color: #777087;
  font-size: 13px;
}
</style>

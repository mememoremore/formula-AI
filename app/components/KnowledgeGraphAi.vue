<script setup lang="ts">
import { useQuery } from '@tanstack/vue-query'
import type {
  KnowledgeAiCommand,
  KnowledgeAiView,
  KnowledgeCandidate,
  KnowledgeReviewItem,
  KnowledgeReviewSkips,
} from '#shared/schemas/knowledge-ai'
import { workspaceFeedback } from '~/utils/workspace-feedback'

const props = defineProps<{ ownerId: string }>()
const emit = defineEmits<{ changed: [] }>()
const route = useRoute()
const auditBuild = ref<string>()
const selected = computed(
  () =>
    (auditBuild.value ?? (typeof route.query.build === 'string' ? route.query.build : '')) ||
    undefined,
)
const endpoint = '/api/account/knowledge-graph/ai'

const open = ref(Boolean(selected.value))

defineExpose({
  showHistory: () => {
    open.value = true
  },
})

const message = ref('')
const checked = ref<string[]>([])
const batchBusy = ref(false)
const loadingSnapshot = ref(false)
const reviewSnapshot = ref<KnowledgeReviewItem[]>()
const extra = ref<KnowledgeAiView['suggestions']>([])
const pageCursor = ref<string | null>()
const loadingPage = ref(false)
const confirmUndo = ref<string>()
const pendingStart = ref<Extract<KnowledgeAiCommand, { action: 'start' }>>()
const buildStatus = {
  QUEUED: '等待执行',
  PROCESSING: '构建中',
  COMPLETED: '已完成',
  FAILED: '未完成',
  CANCELLED: '已停止',
}

const changeStatus: Record<string, string> = {
  APPLIED: '已写入',
  REJECTED: '保留原内容',
  STALE: '已过期',
  UNDONE: '已撤销',
  KEPT: '保留后续修改',
}

const query = useQuery({
  queryKey: computed(() => ['account-knowledge-ai', props.ownerId]),
  queryFn: ({ signal }) => readBuilds(signal),
  retry: false,
  refetchInterval: (query) =>
    query.state.data?.builds.some((build) => active(build.status)) ? 2000 : false,
})
const audit = useQuery({
  queryKey: computed(() => ['account-knowledge-ai-audit', props.ownerId, selected.value]),
  enabled: computed(() => open.value && Boolean(selected.value)),
  queryFn: ({ signal }) => readBuilds(signal, selected.value),
  retry: false,
})
const data = query.data
const running = computed(() => data.value?.builds.find((build) => active(build.status)))
const ready = computed(() => Boolean(data.value))
const canGenerate = computed(() => !busy.value && !batchBusy.value && ready.value && !running.value)
const builds = computed(() => data.value?.builds ?? [])
const history = computed(() => {
  const selectedBuild = audit.data.value?.builds.find((build) => build.id === selected.value)

  if (!selectedBuild || builds.value.some((build) => build.id === selectedBuild.id))
    return builds.value
  return [...builds.value, selectedBuild]
})
const suggestions = computed(() => [
  ...new Map(
    [...(data.value?.suggestions ?? []), ...extra.value].map((item) => [item.id, item]),
  ).values(),
])
const nextCursor = computed(() =>
  pageCursor.value === undefined ? data.value?.nextSuggestionCursor : pageCursor.value,
)
const selectedSuggestions = computed(() =>
  suggestions.value.filter((item) => checked.value.includes(item.id)),
)
const allChecked = computed(
  () =>
    suggestions.value.length > 0 && selectedSuggestions.value.length === suggestions.value.length,
)
const progress = computed(() =>
  builds.value
    .map((build) => [build.id, build.status, build.completed, build.added].join(':'))
    .join('|'),
)

const { busy, execute } = useAccountMutation<KnowledgeAiCommand, KnowledgeAiView>(
  'knowledge-ai',
  (command, { owner, signal }) =>
    $fetch<KnowledgeAiView>(endpoint, {
      method: 'POST',
      headers: { 'x-account-id': owner },
      body: command,
      signal,
    }),
  undefined,
  () => props.ownerId,
)

watch(suggestions, (items) => {
  const available = new Set(items.map((item) => item.id))

  checked.value = checked.value.filter((id) => available.has(id))
})
watch(
  () => props.ownerId,
  () => {
    reviewSnapshot.value = undefined
    extra.value = []
    pageCursor.value = undefined
    checked.value = []
  },
)
watch(progress, (value, previous) => {
  if (previous && value !== previous) emit('changed')
})
watch(selected, (id) => {
  if (id) open.value = true
})

function readBuilds(signal?: AbortSignal, build?: string, cursor?: string) {
  return $fetch<KnowledgeAiView>(endpoint, {
    headers: { 'x-account-id': props.ownerId },
    query: { build, cursor },
    signal,
  })
}

function active(status: string) {
  return status === 'QUEUED' || status === 'PROCESSING'
}

async function submit(command: KnowledgeAiCommand) {
  if (busy.value || batchBusy.value) return
  message.value = ''
  try {
    const result = await execute(command)

    if (result.noChanges) message.value = '没有新增或变化的公式与分类。'
    else if (command.action === 'undo' && result.processed !== undefined) {
      message.value =
        '已撤销 ' + result.processed + ' 项，保留 ' + (result.skipped ?? 0) + ' 项后续修改。'
    } else if (command.action === 'review' && result.processed !== undefined) {
      const verb = command.decision === 'accept' ? '已采纳 ' : '已保留原内容 '

      message.value = verb + result.processed + ' 项。' + describeSkips(result.reviewSkips)
    }
    if (command.action === 'start') pendingStart.value = undefined
    confirmUndo.value = undefined
    emit('changed')
    await refreshReview()
  } catch (error) {
    if (!isAccountWriteCancelled(error))
      message.value = workspaceFeedback(error, '暂时无法完成操作，请重试。')
  }
}

function start(mode: 'auto' | 'full') {
  if (!canGenerate.value) return
  if (pendingStart.value?.mode !== mode) {
    pendingStart.value = { action: 'start', mode, requestKey: crypto.randomUUID() }
  }
  return submit(pendingStart.value)
}

function review(
  buildId: string,
  decision: 'accept' | 'reject',
  items: { id: string; revision: number }[],
) {
  return submit({
    action: 'review',
    id: buildId,
    decision,
    items: items.map(({ id, revision }) => ({ id, revision })),
  })
}

function toggleAll() {
  checked.value = allChecked.value ? [] : suggestions.value.map(({ id }) => id)
}

async function refreshReview() {
  extra.value = []
  pageCursor.value = undefined
  await query.refetch()
  if (open.value && selected.value) void audit.refetch()
}

function describeSkips(skips?: KnowledgeReviewSkips) {
  if (!skips) return ''

  const details = [
    skips.unavailable ? '已处理或移除 ' + skips.unavailable + ' 项' : '',
    skips.revised ? '建议版本变化 ' + skips.revised + ' 项' : '',
    skips.stale ? '原内容或关联对象变化 ' + skips.stale + ' 项' : '',
  ].filter(Boolean)

  return details.length ? '跳过：' + details.join('、') + '。' : ''
}

async function loadSuggestions() {
  const cursor = nextCursor.value

  if (!cursor || loadingPage.value) return

  const owner = props.ownerId

  loadingPage.value = true
  try {
    const result = await readBuilds(undefined, undefined, cursor)

    if (props.ownerId !== owner || nextCursor.value !== cursor) return
    extra.value.push(...result.suggestions)
    pageCursor.value = result.nextSuggestionCursor
  } catch (error) {
    message.value = workspaceFeedback(error, '暂时无法加载更多建议。')
  } finally {
    loadingPage.value = false
  }
}

async function prepareReview() {
  if (busy.value || batchBusy.value || loadingSnapshot.value) return

  const owner = props.ownerId

  loadingSnapshot.value = true
  try {
    const snapshot = await $fetch<KnowledgeReviewItem[]>(endpoint + '/review-snapshot', {
      headers: { 'x-account-id': owner },
    })

    if (props.ownerId !== owner) return
    if (snapshot.length) reviewSnapshot.value = snapshot
    else await refreshReview()
  } catch (error) {
    message.value = workspaceFeedback(error, '暂时无法读取待确认建议。')
  } finally {
    loadingSnapshot.value = false
  }
}

async function reviewBatch(items: KnowledgeReviewItem[], decision: 'accept' | 'reject') {
  if (busy.value || batchBusy.value || !items.length) return

  const owner = props.ownerId
  const builds = new Set(items.map((item) => item.buildId))
  const skips: KnowledgeReviewSkips = { unavailable: 0, revised: 0, stale: 0 }
  const verb = decision === 'accept' ? '已采纳 ' : '已删除 '
  let processed = 0
  let completed = 0

  batchBusy.value = true
  message.value = ''
  reviewSnapshot.value = undefined
  try {
    for (const id of builds) {
      const group = items
        .filter((item) => item.buildId === id)
        .map(({ id, revision }) => ({ id, revision }))

      for (let offset = 0; offset < group.length; offset += 200) {
        if (props.ownerId !== owner) return

        const batch = group.slice(offset, offset + 200)
        const result = await execute({ action: 'review', id, decision, items: batch })

        processed += result.processed ?? 0
        skips.unavailable += result.reviewSkips?.unavailable ?? 0
        skips.revised += result.reviewSkips?.revised ?? 0
        skips.stale += result.reviewSkips?.stale ?? 0
        completed += batch.length
      }
    }
    message.value = verb + processed + ' 条建议。' + describeSkips(skips)
  } catch (error) {
    if (!isAccountWriteCancelled(error)) {
      const failure = workspaceFeedback(error, '暂时无法处理剩余建议，请重试。')

      message.value = completed
        ? verb +
          processed +
          ' 条建议。' +
          describeSkips(skips) +
          '还有 ' +
          (items.length - completed) +
          ' 条未确认处理结果。' +
          failure
        : failure
    }
  } finally {
    if (decision === 'accept' && processed) emit('changed')
    await refreshReview()
    batchBusy.value = false
  }
}

function description(candidate: KnowledgeCandidate) {
  return candidate.kind === 'attribute'
    ? candidate.name + ' · ' + candidate.value
    : candidate.name + ' · ' + candidate.basis
}
</script>

<template>
  <button
    type="button"
    class="button button-primary graph-ai-trigger"
    :disabled="query.isPending.value"
    @click="canGenerate ? start('auto') : (open = true)"
  >
    {{ running ? '查看构建进度' : data?.hasCheckpoint ? 'AI 补充关联' : 'AI 一键构建' }}
  </button>
  <section class="knowledge-ai graph-suggestions" aria-label="待确认建议">
    <p v-if="data?.estimatedCalls !== undefined" class="suggestions-scan-note">
      按新增或变动的资料增量补充，已有内容需确认后修改；预计 {{ data.estimatedCalls }} 次 AI 调用。
    </p>
    <header class="suggestions-heading">
      <h3>
        待确认建议
        <span v-if="data?.pendingTotal">{{ data.pendingTotal }}</span>
      </h3>
      <button type="button" class="text-button" @click="open = true">构建记录</button>
    </header>
    <p v-if="running" role="status">
      {{ buildStatus[running.status] }} · {{ running.completed }}/{{ running.total }} 批
    </p>
    <template v-if="!open">
      <p v-if="message" role="status">{{ message }}</p>
      <p v-else-if="builds[0]?.errorMessage" role="alert">{{ builds[0].errorMessage }}</p>
    </template>
    <div v-if="suggestions.length" class="suggestions-toolbar">
      <label class="suggestions-select">
        <input
          type="checkbox"
          :checked="allChecked"
          :indeterminate.prop="!allChecked && selectedSuggestions.length > 0"
          :disabled="busy || batchBusy"
          @change="toggleAll"
        />
        全选
      </label>
      <span class="selection-count">已选 {{ selectedSuggestions.length }} 条</span>
      <button
        type="button"
        class="suggestions-delete"
        :disabled="busy || batchBusy || !selectedSuggestions.length"
        @click="reviewBatch(selectedSuggestions, 'reject')"
      >
        删除
      </button>
    </div>
    <p v-if="ready && !running && !suggestions.length">暂无待确认建议</p>
    <article v-for="item in suggestions" :key="item.id" class="suggestion-card">
      <input
        v-model="checked"
        type="checkbox"
        :value="item.id"
        :aria-label="'选择建议：' + item.labels.join('、') + '，' + item.after.name"
        :disabled="busy || batchBusy"
      />
      <div class="suggestion-content">
        <strong>{{ item.labels[0] }}</strong>
        <template v-if="item.after.kind === 'relation'">
          <span class="suggestion-type">
            <span aria-hidden="true">
              {{
                item.after.direction === 'both' ? '↕' : item.after.direction === 'none' ? '·' : '↓'
              }}
            </span>
            {{ item.after.name }}
          </span>
          <strong>{{ item.labels[1] }}</strong>
        </template>
        <span v-else class="suggestion-type">{{ item.after.name }}</span>
        <details>
          <summary>
            {{ item.after.kind === 'relation' ? '点击查看关系属性' : '点击查看属性建议' }}
            <span aria-hidden="true">›</span>
          </summary>
          <p>现有：{{ description(item.before) }}</p>
          <p>AI 建议：{{ description(item.after) }}</p>
          <div class="suggestion-actions">
            <button
              type="button"
              class="text-button"
              :disabled="busy || batchBusy"
              @click="review(item.buildId, 'reject', [item])"
            >
              保留原内容
            </button>
            <button
              type="button"
              class="text-button"
              :disabled="busy || batchBusy"
              @click="review(item.buildId, 'accept', [item])"
            >
              采纳此修改
            </button>
          </div>
        </details>
      </div>
    </article>
    <button
      v-if="nextCursor"
      type="button"
      class="text-button"
      :disabled="loadingPage || batchBusy"
      @click="loadSuggestions"
    >
      {{ loadingPage ? '加载中…' : '加载更多建议' }}
    </button>
  </section>
  <Teleport to="#teleports">
    <AppModal
      :open="open"
      class="knowledge-history"
      sheet
      contained-scroll
      title="AI 图谱构建"
      @close="open = false"
    >
      <div class="knowledge-ai">
        <p v-if="query.isError.value" role="alert">暂时无法读取构建记录。</p>
        <p v-if="message" role="status">{{ message }}</p>
        <button
          v-if="query.isError.value"
          type="button"
          class="text-button"
          @click="query.refetch()"
        >
          重试读取
        </button>
        <button
          v-if="data?.hasCheckpoint"
          type="button"
          class="text-button"
          :disabled="!canGenerate"
          @click="start('full')"
        >
          重新扫描全部
        </button>
        <section v-for="build in history" :key="build.id" class="build-item">
          <h3>{{ buildStatus[build.status] }} · {{ build.completed }}/{{ build.total }} 批</h3>
          <p>
            {{ new Date(build.createdAt).toLocaleString() }}
          </p>
          <p>
            写入 {{ build.relations }} 条关系、{{ build.attributes }} 项属性 · 待确认
            {{ build.pending }} 项 · 跳过 {{ build.skipped }} 项
          </p>
          <p v-if="build.errorMessage" role="alert">{{ build.errorMessage }}</p>
          <button
            v-if="active(build.status)"
            type="button"
            class="text-button"
            :disabled="busy || batchBusy"
            @click="submit({ action: 'stop', id: build.id })"
          >
            停止构建
          </button>
          <button
            v-else-if="!build.undone && (build.added || build.pending)"
            type="button"
            class="text-button"
            :disabled="busy || batchBusy"
            @click="
              confirmUndo === build.id
                ? submit({ action: 'undo', id: build.id })
                : (confirmUndo = build.id)
            "
          >
            {{ confirmUndo === build.id ? '确认撤销这次构建' : '撤销这次构建' }}
          </button>
          <p v-if="build.undone">已撤销</p>
          <button
            v-if="build.completed && (build.added || build.pending || build.undone)"
            type="button"
            class="text-button"
            :aria-expanded="selected === build.id"
            @click="auditBuild = selected === build.id ? '' : build.id"
          >
            {{ selected === build.id ? '收起变更记录' : '查看变更记录' }}
          </button>
          <template v-if="selected === build.id">
            <p v-if="audit.isError.value" role="alert">暂时无法读取变更记录。</p>
            <article
              v-for="record in audit.data.value?.records"
              :key="record.id"
              class="build-suggestion"
            >
              <strong>{{ record.labels.join(' · ') }}</strong>
              <p>AI · {{ changeStatus[record.status] }}</p>
              <p v-if="record.before">原内容：{{ description(record.before) }}</p>
              <p>建议内容：{{ description(record.after) }}</p>
            </article>
          </template>
        </section>
        <p v-if="ready && !builds.length && !message">暂无构建记录</p>
      </div>
      <template #footer>
        <div v-if="data?.pendingTotal || batchBusy" class="bulk-review">
          <template v-if="reviewSnapshot">
            <button type="button" class="text-button" @click="reviewSnapshot = undefined">
              取消
            </button>
            <button
              type="button"
              class="button button-primary"
              @click="reviewBatch(reviewSnapshot, 'accept')"
            >
              确认采纳 {{ reviewSnapshot.length }} 项
            </button>
          </template>
          <button
            v-else
            type="button"
            class="button button-secondary"
            :disabled="busy || batchBusy || loadingSnapshot"
            @click="prepareReview"
          >
            {{ batchBusy ? '处理中…' : '采纳全部建议 · ' + data?.pendingTotal + ' 项' }}
          </button>
        </div>
      </template>
    </AppModal>
  </Teleport>
</template>

<style scoped>
.knowledge-ai {
  display: grid;
  gap: 12px;
}
.knowledge-ai p,
.knowledge-ai h3 {
  margin: 0;
  overflow-wrap: anywhere;
}
.knowledge-ai h3 {
  font-size: 14px;
}
.knowledge-ai p {
  color: var(--color-text-secondary);
  font-size: 13px;
}
.knowledge-history :deep(.modal-body) {
  overflow-y: auto;
}
.build-item {
  display: grid;
  gap: 6px;
  padding: 10px 0;
  border-top: 1px solid var(--color-border);
}
.build-suggestion {
  display: grid;
  gap: 5px;
  padding: 10px;
  border: 1px solid var(--color-border);
  border-radius: 10px;
}
.suggestion-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
}
.graph-suggestions {
  grid-column: 1 / -1;
  min-width: 0;
  margin-top: 4px;
}
.graph-suggestions .suggestions-scan-note {
  color: #776487;
  text-align: center;
  font-size: 12px;
}
.suggestions-heading,
.suggestions-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.suggestions-heading h3,
.suggestion-type,
.suggestion-card summary {
  color: #7a63bf;
}
.suggestions-heading h3 span {
  margin-inline-start: 4px;
  font-variant-numeric: tabular-nums;
}
.suggestion-card,
.suggestions-toolbar {
  border: 1px solid #eee9f5;
  background: var(--color-surface);
}
.suggestions-toolbar {
  justify-content: flex-start;
  min-height: 46px;
  padding: 5px 10px;
  border-radius: 12px;
}
.suggestions-select {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  min-height: 36px;
  color: #7a63bf;
  font-size: 14px;
}
.selection-count {
  color: var(--color-muted);
  font-size: 12px;
}
.suggestions-delete {
  min-height: 30px;
  margin-inline-start: auto;
  padding-inline: 10px;
  border: 0;
  border-radius: 10px;
  background: var(--color-danger-soft);
  color: var(--color-danger);
  font: inherit;
  font-size: 13px;
}
.suggestions-delete:disabled {
  background: #f5f4f7;
  color: var(--color-muted);
}
.suggestion-card {
  display: grid;
  grid-template-columns: 18px minmax(0, 1fr);
  align-items: start;
  gap: 10px;
  padding: 15px 14px;
  border-radius: 16px;
  box-shadow: var(--shadow-card);
}
.suggestions-toolbar input,
.suggestion-card input {
  width: 18px;
  height: 18px;
  margin: 0;
  accent-color: #947ce1;
}
.suggestion-card input {
  margin-top: 3px;
}
.suggestion-content {
  display: grid;
  gap: 8px;
}
.suggestion-content strong {
  color: #51445e;
  font-size: 15px;
  font-weight: 500;
  overflow-wrap: anywhere;
}
.bulk-review {
  display: flex;
  flex-shrink: 0;
  justify-content: flex-end;
  gap: 10px;
  padding-top: 8px;
}
.suggestion-type,
.suggestion-card summary {
  font-size: 13px;
}
.suggestion-type span {
  margin-inline-end: 4px;
}
.suggestion-card summary {
  padding-block: 5px;
  color: #776487;
  cursor: pointer;
  list-style: none;
}
.suggestion-card summary::-webkit-details-marker {
  display: none;
}
.suggestion-card details p + p {
  margin-top: 4px;
}
.suggestion-card .suggestion-actions .text-button {
  min-height: 36px;
  font-size: 13px;
}
.bulk-review .button {
  min-height: 40px;
  padding: 6px 14px;
  border-radius: 10px;
  font-size: 13px;
}
.build-item > button {
  justify-self: start;
}
</style>

<script setup lang="ts">
import { computed } from 'vue'
import { taskNeedsAttention, type TaskCenterItem } from '#shared/task-center'
import { useTaskCenter } from '~/composables/useTaskCenter'
import { useTaskCenterStop } from '~/composables/useTaskCenterStop'

definePageMeta({ middleware: 'auth', contentWidth: 'workspace' })
useHead({ title: '任务中心 · 墨析' })
await useAccountSession()

const route = useRoute()
const listing = useTaskCenter()
const stop = useTaskCenterStop()
const selectedRecords = ref<string[]>([])
const hidingRecords = ref(false)
const hideFeedback = ref('')
const taskFetch = useAccountFetch()
let disposed = false
const hideController = new AbortController()

onScopeDispose(() => {
  disposed = true
  hideController.abort()
})
watch(
  [listing.owner, listing.filters],
  () => {
    selectedRecords.value = []
    hideFeedback.value = ''
  },
  { flush: 'sync' },
)
watch(listing.items, (items) => {
  const keys = new Set(items.map((item) => item.kind + ':' + item.id))

  selectedRecords.value = selectedRecords.value.filter((key) => keys.has(key))
})

async function hideSelectedRecords() {
  const owner = listing.owner.value

  if (!owner || hidingRecords.value || !selectedRecords.value.length) return
  if (!window.confirm('仅隐藏选中的任务记录；正在执行的任务继续运行，公式和识别结果保留。')) return

  hidingRecords.value = true
  hideFeedback.value = ''
  try {
    const entries = listing.items.value
      .filter((item) => selectedRecords.value.includes(item.kind + ':' + item.id))
      .map(({ id, kind }) => ({ id, kind }))

    if (!entries.length) return
    await taskFetch('/api/account/tasks/batch-hide', {
      method: 'POST',
      body: { items: entries },
      headers: { 'x-account-id': owner },
      signal: hideController.signal,
      retry: 0,
    })
    if (disposed || owner !== listing.owner.value) return
    selectedRecords.value = []
    await listing.returnLatest()
  } catch {
    if (!disposed && owner === listing.owner.value)
      hideFeedback.value = '隐藏结果未确认，请刷新核对后重试。'
  } finally {
    if (!disposed) hidingRecords.value = false
  }
}

const {
  items,
  filters,
  pending,
  error,
  refreshing,
  loadingMore,
  nextCursor,
  activeCount,
  attentionCount,
  hasHistory,
} = listing
const showingOutputs = computed(() => filters.value.state === 'outputs')
const groups = computed(() => {
  if (showingOutputs.value) return [{ title: '导出结果', count: undefined, items: items.value }]

  const attention: TaskCenterItem[] = []
  const active: TaskCenterItem[] = []
  const other: TaskCenterItem[] = []

  for (const item of items.value) {
    if (taskNeedsAttention(item)) attention.push(item)
    else if (['queued', 'running', 'stopping'].includes(item.status)) active.push(item)
    else other.push(item)
  }

  return [
    { title: '待处理', count: attentionCount.value, items: attention },
    { title: '进行中', count: activeCount.value, items: active },
    { title: '其他记录', count: undefined, items: other },
  ].filter((group) => group.items.length > 0)
})

function selectView(state: 'open' | 'outputs' | 'all') {
  void navigateTo(
    {
      path: '/tasks',
      query: {
        ...route.query,
        kind: undefined,
        state,
        cursor: undefined,
      },
    },
    { replace: true },
  )
}

async function refreshStopped() {
  if (await listing.returnLatest()) stop.clear()
}

await listing.ready
</script>
<template>
  <PageHeader class="tasks-header" title="" back-to="/profile" />
  <LearningSpaceHero
    class="tasks-hero"
    title="任务中心"
    description="识别、问答与导出，进度都在这里。"
    icon="tasks"
  />
  <section class="task-center-summary">
    <div>
      <p>正在等待或处理</p>
      <strong>{{ activeCount }}</strong>
      个任务
    </div>
    <p>
      已加载记录
      <br />
      {{ items.length }} 个任务
    </p>
  </section>
  <div class="task-filter-row" role="group" aria-label="任务范围">
    <label class="workspace-filter">
      <input
        type="checkbox"
        :checked="filters.state === 'open'"
        @change="selectView(filters.state === 'open' ? 'all' : 'open')"
      />
      只看待处理
    </label>
    <button
      type="button"
      class="text-button"
      :aria-pressed="showingOutputs"
      @click="selectView(showingOutputs ? 'all' : 'outputs')"
    >
      {{ showingOutputs ? '查看全部' : '导出结果' }}
    </button>
  </div>
  <div v-if="items.length" class="workspace-selection">
    <label>
      <input
        type="checkbox"
        :checked="selectedRecords.length === Math.min(items.length, 100)"
        :disabled="hidingRecords"
        @change="
          selectedRecords =
            selectedRecords.length === Math.min(items.length, 100)
              ? []
              : items.slice(0, 100).map((item) => item.kind + ':' + item.id)
        "
      />
      全选
      <small aria-live="polite">已选 {{ selectedRecords.length }} 条</small>
    </label>
    <button
      type="button"
      class="text-button"
      :disabled="hidingRecords || !selectedRecords.length"
      @click="hideSelectedRecords"
    >
      删除
    </button>
  </div>
  <p v-if="hideFeedback" class="error-text" role="alert">{{ hideFeedback }}</p>
  <div v-if="hasHistory" class="history-note">
    <p>正在查看历史，已暂停自动更新。</p>
    <button class="text-button" :disabled="refreshing" @click="listing.returnLatest">
      返回最新并刷新
    </button>
  </div>
  <section
    v-if="stop.hasUncertain.value && !stop.open.value"
    class="card task-message"
    role="status"
  >
    <p>上次停止操作结果未确认。</p>
    <button class="text-button" @click="stop.reopen">继续确认停止操作</button>
    <NuxtLink v-if="stop.target.value" :to="stop.target.value.to" class="text-button">
      查看任务详情
    </NuxtLink>
  </section>
  <p
    v-if="stop.feedback.value && !stop.open.value && !stop.hasUncertain.value"
    class="task-note"
    role="status"
  >
    {{ stop.feedback.value }}
  </p>
  <div v-if="error" class="card task-message" role="alert">
    <p>任务暂时无法读取。</p>
    <button class="text-button" :disabled="refreshing" @click="listing.returnLatest">
      重新加载
    </button>
  </div>
  <div v-else-if="pending" class="card task-message" role="status">正在读取任务…</div>
  <template v-else>
    <div v-if="items.length" class="task-list">
      <section v-for="group in groups" :key="group.title">
        <div class="sr-only">
          <h2>{{ group.title }}</h2>
          <span v-if="group.count !== undefined">{{ group.count }} 项</span>
        </div>
        <div class="task-group">
          <div
            v-for="item in group.items"
            :key="item.kind + ':' + item.id"
            class="workspace-task-record"
          >
            <label class="task-record-selection">
              <input
                v-model="selectedRecords"
                type="checkbox"
                :value="item.kind + ':' + item.id"
                :disabled="
                  hidingRecords ||
                  (selectedRecords.length >= 100 &&
                    !selectedRecords.includes(item.kind + ':' + item.id))
                "
              />
              选择这条记录
            </label>
            <TaskCenterCard :item="item" :stop-locked="stop.locked.value" @stop="stop.prepare" />
          </div>
        </div>
      </section>
    </div>
    <div v-else class="card task-empty">
      <h2>
        {{
          showingOutputs
            ? '暂无已完成的导出'
            : filters.state === 'all'
              ? '暂无任务记录'
              : '暂无进行中或待处理的任务'
        }}
      </h2>
    </div>
    <p v-if="listing.feedback.value" class="task-note error-text" role="alert">
      {{ listing.feedback.value }}
    </p>
    <button
      v-if="nextCursor"
      class="button button-secondary button-block load-more"
      :disabled="loadingMore || refreshing"
      @click="listing.loadMore"
    >
      {{ loadingMore ? '正在加载…' : '加载更多任务' }}
    </button>
  </template>
  <TaskCenterStopDialog :controller="stop" @refresh="refreshStopped" />
</template>
<style scoped>
.tasks-header.page-header {
  margin-bottom: 4px;
}
.tasks-hero.learning-space-hero {
  padding-block: 4px 10px;
}
.task-filter-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 14px;
}
.task-filter-row .workspace-filter {
  flex: 1;
  margin: 0;
}
.task-filter-row .text-button {
  flex-shrink: 0;
  min-height: 44px;
  font-size: 13px;
}
.task-list {
  display: grid;
  gap: 16px;
}
.task-group-heading,
.history-note {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.task-group-heading {
  margin-bottom: 6px;
}
.task-group-heading h2,
.task-empty h2 {
  font-size: 14px;
}
.task-group-heading span,
.history-note {
  color: var(--color-text-secondary);
  font-size: 12px;
}
.history-note {
  margin-bottom: 8px;
}
.task-group {
  display: grid;
  gap: 14px;
  border: 0;
  border-radius: 0;
  background: transparent;
}
.task-empty {
  padding: 20px 14px;
  text-align: center;
}
.task-note {
  margin: 12px 0;
  font-size: 12px;
  color: var(--color-text-secondary);
  line-height: 1.9;
}
.task-message {
  padding: 20px;
  margin-bottom: 16px;
  font-size: 13px;
  line-height: 1.9;
}
.task-message .text-button {
  display: inline-flex;
  align-items: center;
  min-height: 44px;
  margin-right: 16px;
}
.load-more {
  margin-top: 18px;
}
</style>

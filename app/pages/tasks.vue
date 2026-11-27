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

function selectView(state: 'open' | 'outputs') {
  void navigateTo(
    {
      path: '/tasks',
      query: {
        ...route.query,
        kind: undefined,
        state: state === 'open' ? undefined : state,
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
  <PageHeader title="任务中心" back-to="/profile" />
  <div class="task-views" role="group" aria-label="任务范围">
    <button type="button" :aria-pressed="!showingOutputs" @click="selectView('open')">
      进行中与待处理
    </button>
    <button type="button" :aria-pressed="showingOutputs" @click="selectView('outputs')">
      已完成
    </button>
  </div>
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
        <div class="task-group-heading">
          <h2>{{ group.title }}</h2>
          <span v-if="group.count !== undefined">{{ group.count }} 项</span>
        </div>
        <div class="task-group">
          <TaskCenterCard
            v-for="item in group.items"
            :key="item.kind + ':' + item.id"
            :item="item"
            :stop-locked="stop.locked.value"
            @stop="stop.prepare"
          />
        </div>
      </section>
    </div>
    <div v-else class="card task-empty">
      <h2>{{ showingOutputs ? '暂无已完成的导出' : '暂无进行中或待处理的任务' }}</h2>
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
.task-views {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  margin-bottom: 14px;
  border-bottom: 1px solid var(--color-border);
}
.task-views button {
  position: relative;
  min-height: 44px;
  border: 0;
  padding: 6px 4px;
  background: transparent;
  font-size: 13px;
  color: var(--color-text-secondary);
}
.task-views button[aria-pressed='true'] {
  color: var(--color-primary);
  font-weight: 600;
}
.task-views button[aria-pressed='true']::after {
  content: '';
  position: absolute;
  inset: auto 0 -1px;
  width: 22px;
  height: 3px;
  margin-inline: auto;
  border-radius: var(--radius-pill);
  background: currentColor;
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
  border: 1px solid var(--color-border);
  border-radius: var(--radius-control);
  background: var(--color-surface);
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

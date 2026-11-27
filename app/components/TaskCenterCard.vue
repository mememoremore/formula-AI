<script setup lang="ts">
import {
  taskCenterKindLabels,
  taskCenterStatusLabels,
  taskNeedsAttention,
} from '#shared/task-center'
import type { TaskCenterItem } from '#shared/task-center'

defineProps<{ item: TaskCenterItem; stopLocked: boolean }>()
defineEmits<{ stop: [item: TaskCenterItem] }>()

const time = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
})
</script>

<template>
  <article class="task-card">
    <NuxtLink :to="item.to" class="task-link">
      <div class="task-copy">
        <h3>{{ item.title }}</h3>
        <p class="task-meta">
          {{ taskCenterKindLabels[item.kind] }} ·
          <span v-if="item.progress">
            {{ item.progress.completed }}/{{ item.progress.total }} 完成
          </span>
          <time v-else :datetime="item.createdAt">{{ time.format(new Date(item.createdAt)) }}</time>
        </p>
      </div>
      <span class="task-status" :class="{ attention: taskNeedsAttention(item) }">
        {{
          item.status === 'partial' && item.progress
            ? item.progress.failed + ' 项失败'
            : taskCenterStatusLabels[item.status]
        }}
      </span>
      <AppIcon name="chevron" :size="14" class="task-chevron" />
    </NuxtLink>
    <button
      v-if="item.stop"
      type="button"
      class="text-button stop-action"
      :disabled="stopLocked"
      @click="$emit('stop', item)"
    >
      {{ item.kind === 'batch' ? '停止后续处理' : '停止回答' }}
    </button>
  </article>
</template>

<style scoped>
.task-card + .task-card {
  border-top: 1px solid var(--color-border);
}
.task-link {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto auto;
  align-items: center;
  gap: 8px;
  min-height: 60px;
  padding: 10px 12px;
  color: var(--color-text);
}
.task-link:focus-visible {
  outline-offset: -3px;
}
.task-copy h3 {
  font-size: 14px;
  line-height: 1.45;
  overflow-wrap: anywhere;
}
.task-meta {
  margin-top: 3px;
  color: var(--color-text-secondary);
  font-size: 12px;
  line-height: 1.5;
}
.task-status {
  padding: 3px 7px;
  border-radius: var(--radius-pill);
  background: var(--color-primary-soft);
  color: var(--color-primary);
  font-size: 11px;
  line-height: 1.4;
}
.task-status.attention {
  background: var(--color-warning-soft);
  color: var(--color-warning);
}
.task-chevron {
  color: var(--color-muted);
}
.stop-action {
  margin: 0 12px;
}
</style>

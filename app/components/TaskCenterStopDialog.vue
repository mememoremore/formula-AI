<script setup lang="ts">
import { displayFormulaTitle } from '#shared/formula-title'
import type { useTaskCenterStop } from '~/composables/useTaskCenterStop'

const props = defineProps<{ controller: ReturnType<typeof useTaskCenterStop> }>()
const emit = defineEmits<{ refresh: [] }>()
const { target, open, state, feedback, busy } = props.controller
</script>
<template>
  <AppModal :open="open" title="停止任务" @close="controller.close">
    <p class="stop-target">{{ displayFormulaTitle(target?.title ?? '', false) }}</p>
    <p class="stop-note">
      {{
        target?.kind === 'batch'
          ? '只停止后续处理，已接受的任务仍可能收尾。已有结果会保留。'
          : target?.kind === 'chat'
            ? '停止当前回答，已收到的内容会保留。'
            : '停止尚未完成的任务，已完成的结果保留。'
      }}已使用的额度不会退还。
    </p>
    <p v-if="feedback" class="stop-note" role="alert">{{ feedback }}</p>
    <div class="stop-actions">
      <button class="text-button" :disabled="busy" @click="controller.close">
        {{ state === 'uncertain' ? '稍后确认' : '取消' }}
      </button>
      <button
        v-if="state === 'conflict' || state === 'rejected'"
        class="button button-primary"
        :disabled="busy"
        @click="emit('refresh')"
      >
        刷新任务状态
      </button>
      <button v-else class="button button-primary" :disabled="busy" @click="controller.confirm">
        {{ busy ? '正在提交…' : state === 'uncertain' ? '确认原停止操作' : '确认停止' }}
      </button>
    </div>
  </AppModal>
</template>
<style scoped>
.stop-target {
  font-size: 14px;
  overflow-wrap: anywhere;
  margin-bottom: 12px;
}
.stop-note {
  font-size: 12px;
  line-height: 1.9;
  color: var(--color-text-secondary);
  margin-bottom: 14px;
}
.stop-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 12px;
}
.stop-actions .text-button {
  min-height: 44px;
}
</style>

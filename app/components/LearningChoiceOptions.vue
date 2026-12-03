<script setup lang="ts">
import ChatMessageContent from './ChatMessageContent.vue'
import type { LearningQuestion } from '#shared/schemas/learning'

defineProps<{ choice: NonNullable<LearningQuestion['choice']> }>()
</script>

<template>
  <ol class="choice-options" role="list">
    <li v-for="(option, index) in choice.options" :key="index">
      <div class="choice-row">
        <span class="choice-number" aria-hidden="true">{{ index + 1 }}.</span>
        <ChatMessageContent legacy-math :content="option.text" />
        <span v-if="index === choice.correctIndex" class="correct-choice">
          <AppIcon name="check" :size="11" />
          正确选项
        </span>
      </div>
    </li>
  </ol>
</template>

<style scoped>
.choice-options {
  min-width: 0;
  margin: 0;
  padding: 0;
  list-style: none;
}
.choice-options li + li {
  margin-top: 4px;
}
.choice-row {
  display: grid;
  grid-template-columns: 1.4em minmax(0, 1fr) auto;
  align-items: center;
  gap: 6px;
}
.choice-number {
  color: var(--color-text-secondary);
  font-variant-numeric: tabular-nums;
  text-align: end;
}
.choice-row :deep(.message-content) {
  line-height: 1.6;
}
.choice-row :deep(.math-inline) {
  display: inline;
  padding: 0;
  vertical-align: baseline;
  overflow: visible;
}
.choice-row :deep(.math-inline > div) {
  display: inline;
}
.correct-choice {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 2px 5px;
  border: 1px solid color-mix(in srgb, var(--color-success) 18%, transparent);
  border-radius: 6px;
  background: var(--color-success-soft);
  color: var(--color-success);
  font-size: 11px;
  font-weight: 500;
  line-height: 1.3;
  white-space: nowrap;
}
</style>

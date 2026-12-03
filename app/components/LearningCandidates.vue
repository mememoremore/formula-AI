<script setup lang="ts">
import ChatMessageContent from './ChatMessageContent.vue'
import type { LearningGenerationView } from '#shared/schemas/learning'

defineProps<{
  task: LearningGenerationView | null | undefined
  disabled: boolean
  applicable: boolean
  overLimit: boolean
}>()

const emit = defineEmits<{ save: [] }>()
</script>
<template>
  <section v-if="task" class="stack" aria-label="AI问答候选">
    <p
      v-if="task.status === 'QUEUED' || task.status === 'PROCESSING'"
      class="generation-note"
      role="status"
    >
      正在生成问答，可离开页面后回来查看。
    </p>
    <p v-else-if="task.status === 'FAILED'" class="generation-note" role="alert">
      {{ task.errorMessage || '生成失败，可主动重新生成。' }}
    </p>
    <template v-else-if="task.status === 'COMPLETED'">
      <p v-if="task.isMock" class="info-note">模拟问答，请核对后使用。</p>
      <article v-for="(item, index) in task.questions" :key="item.id" class="candidate">
        <strong class="candidate-number">第 {{ index + 1 }} 题</strong>
        <ChatMessageContent :content="item.question" />
        <LearningChoiceOptions v-if="item.choice" :choice="item.choice" class="candidate-choices" />
        <ChatMessageContent v-if="!item.choice" class="candidate-answer" :content="item.answer" />
        <ChatMessageContent
          v-if="item.explanation"
          class="candidate-explanation"
          :content="item.explanation"
        />
      </article>
      <p v-if="!applicable" role="status">公式或资料已更新，请重新生成练习。</p>
      <p v-else-if="overLimit" role="status">题库最多 20 道，请先整理已有问答，再生成练习。</p>
      <div class="candidate-actions">
        <button
          type="button"
          class="button button-primary practice-action"
          :disabled="disabled || !applicable || overLimit"
          @click="emit('save')"
        >
          保存到复习
        </button>
      </div>
    </template>
  </section>
</template>
<style scoped>
.generation-note {
  color: var(--color-text-secondary);
  font-size: 12px;
}
.candidate {
  overflow-wrap: anywhere;
  padding: 12px;
  background: var(--color-background);
  border-radius: 10px;
}
.candidate-number {
  display: block;
  margin-bottom: 4px;
  color: var(--color-primary);
  font-size: 12px;
}
.candidate-choices {
  margin-top: 6px;
}
.candidate-explanation {
  margin-top: 8px;
  padding-top: 7px;
  border-top: 1px solid var(--color-border);
  color: var(--color-text-secondary);
}
.candidate-answer {
  white-space: pre-wrap;
  margin-top: 8px;
}
.candidate-actions {
  display: flex;
  justify-content: flex-end;
}
.practice-action {
  min-height: 38px;
  padding: 5px 10px;
  border-radius: 8px;
  font-size: 13px;
  box-shadow: none;
}
</style>

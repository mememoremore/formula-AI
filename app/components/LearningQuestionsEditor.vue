<script setup lang="ts">
import type { LearningQuestion } from '#shared/schemas/learning'

const model = defineModel<LearningQuestion[]>({ required: true })

defineProps<{ disabled: boolean }>()

function add() {
  if (model.value.length >= 20) return
  model.value = [
    ...model.value,
    { id: crypto.randomUUID(), question: '', answer: '', source: 'manual' },
  ]
}
</script>
<template>
  <fieldset class="stack" :disabled="disabled">
    <legend class="sr-only">自测问答</legend>
    <LearningQuestionCard
      v-for="(item, index) in model"
      :key="item.id"
      v-model="model[index]!"
      :index="index"
      :disabled="disabled"
      @remove="model = model.filter((question) => question.id !== item.id)"
    />
    <div class="question-actions">
      <button
        type="button"
        class="button button-white add-question"
        :disabled="model.length >= 20"
        @click="add"
      >
        <AppIcon name="plus" :size="14" />
        添加问题
      </button>
      <slot name="actions" />
    </div>
  </fieldset>
</template>
<style scoped>
.add-question {
  align-self: flex-start;
  min-height: 36px;
  padding: 5px 8px;
  border-radius: 6px;
  font-size: 12px;
  color: var(--color-primary);
}
.question-actions {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
fieldset {
  border: 0;
  min-width: 0;
  padding: 0;
}
fieldset.stack {
  gap: 8px;
}
</style>

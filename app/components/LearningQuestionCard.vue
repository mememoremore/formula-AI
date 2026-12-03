<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { LearningQuestion } from '#shared/schemas/learning'

const item = defineModel<LearningQuestion>({ required: true })

defineProps<{ index: number; disabled: boolean }>()

const emit = defineEmits<{ remove: [] }>()

const editing = ref(!item.value.question.trim())
const choiceOptions = computed(
  () =>
    item.value.choice?.options.map((_, index) => ({
      value: index,
      label: '选项 ' + (index + 1),
    })) ?? [],
)

watch(
  () => {
    const choice = item.value.choice

    return choice?.options[choice.correctIndex]?.text
  },
  (answer) => {
    if (answer !== undefined) item.value.answer = answer
  },
)
</script>

<template>
  <article class="question">
    <header class="question-header">
      <h3>问题 {{ index + 1 }}</h3>
      <div class="question-actions">
        <button
          v-if="!editing || item.question.trim()"
          type="button"
          class="button button-white"
          :disabled="disabled"
          :aria-label="(editing ? '完成编辑问题 ' : '编辑问题 ') + (index + 1)"
          @click="editing = !editing"
        >
          <AppIcon v-if="!editing" name="pencil" :size="13" />
          {{ editing ? '完成' : '编辑' }}
        </button>
        <button
          type="button"
          class="button button-white remove-question"
          :disabled="disabled"
          :aria-label="'删除问题 ' + (index + 1)"
          @click="emit('remove')"
        >
          <AppIcon name="trash" :size="14" />
          删除
        </button>
      </div>
    </header>

    <div v-if="editing" class="question-fields">
      <label>
        <span class="sr-only">问题 {{ index + 1 }}</span>
        <MathTextEditor
          v-model="item.question"
          legacy-math
          class="input"
          maxlength="600"
          rows="2"
          placeholder="输入问题"
          :required="!!item.answer.trim()"
          :disabled="disabled"
        />
      </label>
      <template v-if="item.choice">
        <label v-for="(option, position) in item.choice.options" :key="position">
          <span class="field-label">选项 {{ position + 1 }}</span>
          <MathTextEditor
            v-model="option.text"
            legacy-math
            class="input"
            maxlength="300"
            required
            :rows="1"
            :disabled="disabled"
          />
        </label>
        <div class="correct-row">
          <span class="field-label">正确选项</span>
          <AppSelect
            v-model="item.choice.correctIndex"
            class="correct-select"
            label="正确选项"
            :options="choiceOptions"
            :disabled="disabled"
          />
        </div>
        <details class="hints">
          <summary>
            错因提示
            <AppIcon name="chevron" :size="14" />
          </summary>
          <div class="question-fields">
            <label v-for="(option, position) in item.choice.options" :key="position">
              <span class="field-label">选项 {{ position + 1 }} 的提示</span>
              <MathTextEditor
                :model-value="option.hint ?? ''"
                legacy-math
                class="input"
                maxlength="600"
                :rows="1"
                :disabled="disabled"
                @update:model-value="option.hint = $event"
              />
            </label>
          </div>
        </details>
      </template>
      <label v-else>
        <span class="sr-only">答案 {{ index + 1 }}</span>
        <MathTextEditor
          v-model="item.answer"
          legacy-math
          class="input"
          maxlength="2000"
          rows="2"
          placeholder="输入答案"
          :disabled="disabled"
        />
      </label>
      <label v-if="item.explanation !== undefined">
        <span class="field-label">解析</span>
        <MathTextEditor
          v-model="item.explanation"
          legacy-math
          class="input"
          maxlength="1200"
          rows="2"
          required
          :disabled="disabled"
        />
      </label>
    </div>

    <div v-else class="question-preview">
      <ChatMessageContent legacy-math :content="item.question" />
      <LearningChoiceOptions v-if="item.choice" :choice="item.choice" />
      <ChatMessageContent
        v-else-if="item.answer"
        legacy-math
        class="question-answer"
        :content="item.answer"
      />
      <ChatMessageContent
        v-if="item.explanation"
        legacy-math
        class="question-answer"
        :content="item.explanation"
      />
    </div>
  </article>
</template>

<style scoped>
.question {
  display: grid;
  gap: 6px;
  min-width: 0;
  padding: 10px;
  border: 1px solid var(--color-border);
  border-radius: 10px;
}
.question-header,
.question-actions,
.correct-row,
.hints summary {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}
.question-header h3 {
  margin: 0;
  font-size: 14px;
}
.question-actions .button {
  min-height: 32px;
  padding: 4px 7px;
  gap: 4px;
  border-radius: 6px;
  font-size: 12px;
  box-shadow: none;
}
.remove-question {
  color: var(--color-danger);
}
.remove-question:hover:not(:disabled) {
  background: var(--color-danger-soft);
}
.question-fields {
  display: grid;
  gap: 8px;
}
.question-fields .field-label {
  margin-bottom: 4px;
  font-size: 13px;
}
.question-fields .input {
  min-height: 42px;
  padding: 8px 10px;
  border-radius: 9px;
}
.question-fields textarea {
  width: 100%;
  min-height: 52px;
  box-sizing: border-box;
  display: block;
}
.correct-row .field-label {
  margin: 0;
}
.correct-select {
  width: min(150px, 65%);
}
.hints summary {
  min-height: 40px;
  cursor: pointer;
  list-style: none;
  font-size: 13px;
}
.hints summary::-webkit-details-marker {
  display: none;
}
.hints[open] summary .app-icon {
  transform: rotate(90deg);
}
.question-preview {
  display: grid;
  min-width: 0;
  gap: 5px;
  font-size: 14px;
}
.question-preview :deep(.message-content) {
  line-height: 1.6;
}
.question-answer {
  padding-top: 5px;
  border-top: 1px solid var(--color-border);
  color: var(--color-text-secondary);
}
</style>

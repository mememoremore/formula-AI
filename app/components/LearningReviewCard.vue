<script setup lang="ts">
import { computed, ref, useId } from 'vue'
import {
  reviewIntervalDays,
  type LearningQuestion,
  type LearningRating,
  type ReviewCard,
} from '#shared/schemas/learning'
import { reviewableLearningQuestions } from '~/utils/learning-draft'
import ChatMessageContent from './ChatMessageContent.vue'

const props = defineProps<{ card: ReviewCard; busy: boolean; unresolved: boolean }>()
const emit = defineEmits<{ rate: [rating: LearningRating['rating']]; confirm: [] }>()
const groupId = useId()
const index = ref(0)
const selected = ref<number>()
const revealed = ref(false)
const finished = ref(false)
const correctCount = ref(0)

const savedQuestions = computed(() => reviewableLearningQuestions(props.card.learning.questions))
const questions = computed<
  Pick<LearningQuestion, 'question' | 'answer' | 'choice' | 'explanation'>[]
>(() =>
  savedQuestions.value.length
    ? savedQuestions.value
    : [{ question: '先回想这条公式的完整写法。', answer: '' }],
)
const question = computed(() => questions.value[index.value]!)
const choice = computed(() => question.value.choice)
const correct = computed(() => selected.value === choice.value?.correctIndex)
const correction = computed(() =>
  choice.value && selected.value !== undefined && !correct.value
    ? choice.value.options[selected.value]?.hint
    : undefined,
)
const additionalAnswer = computed(() =>
  choice.value?.options[choice.value.correctIndex]?.text === question.value.answer
    ? ''
    : question.value.answer,
)
const ratings = computed(
  () =>
    [
      { value: 'again', title: '没想起来', next: '10 分钟后' },
      { value: 'hard', title: '还有卡点', next: '1 天后' },
      {
        value: 'known',
        title: '都掌握了',
        next: reviewIntervalDays('known', props.card.learning.intervalDays) + ' 天后',
      },
    ] as const,
)
const studyNote = computed(() => props.card.learning.notes.trim())
const choiceCount = computed(() => savedQuestions.value.filter((item) => item.choice).length)

function advance() {
  if (choice.value && correct.value) correctCount.value += 1

  if (index.value === questions.value.length - 1) {
    finished.value = true
    return
  }

  index.value += 1
  selected.value = undefined
  revealed.value = false
}
</script>

<template>
  <article class="review-card" aria-label="复习卡片">
    <div class="review-heading">
      <h2>{{ card.title }}</h2>
      <span
        v-if="savedQuestions.length && !card.learning.contentChanged && !unresolved && !finished"
        role="status"
      >
        {{ index + 1 }} / {{ questions.length }}
      </span>
    </div>
    <div v-if="unresolved" class="card review-panel">
      <button type="button" class="button button-primary" :disabled="busy" @click="emit('confirm')">
        确认原评分请求
      </button>
    </div>
    <div v-else-if="card.learning.contentChanged" class="card review-panel">
      <p class="error-text" role="alert">公式已更新，请先核对学习资料。</p>
      <NuxtLink :to="'/formulas/' + card.id + '#learning'" class="button button-secondary">
        核对学习资料
      </NuxtLink>
    </div>
    <section v-else-if="finished" class="card review-panel">
      <h3>这轮复习完成</h3>
      <p v-if="choiceCount" class="review-outcome">
        单选题答对 {{ correctCount }} 道，答错 {{ choiceCount - correctCount }} 道
      </p>
      <p class="review-prompt">你对这条公式掌握得怎么样？</p>
      <div class="rating-actions" role="group" aria-label="本次复习评分">
        <button
          v-for="rating in ratings"
          :key="rating.value"
          type="button"
          class="button button-white"
          :disabled="busy"
          @click="emit('rate', rating.value)"
        >
          {{ rating.title }}
          <small>{{ rating.next }}</small>
        </button>
      </div>
    </section>
    <template v-else>
      <section class="card review-panel" aria-label="题目">
        <ChatMessageContent :content="question.question" class="review-prompt" />
        <div v-if="choice" class="review-options" role="group" aria-label="答题选项">
          <div
            v-for="(option, position) in choice.options"
            :key="position"
            class="review-option"
            :class="{
              selected: !revealed && position === selected,
              correct: revealed && position === choice.correctIndex,
              wrong: revealed && position === selected && !correct,
            }"
          >
            <input
              v-model="selected"
              :name="groupId"
              type="radio"
              :value="position"
              :disabled="revealed"
              :aria-labelledby="groupId + '-' + position"
            />
            <ChatMessageContent :id="groupId + '-' + position" :content="option.text" />
            <small v-if="revealed && position === selected">
              {{ correct ? '答对了' : '你的选择' }}
            </small>
            <small v-else-if="revealed && position === choice.correctIndex">正确选项</small>
          </div>
        </div>
        <button
          v-if="!revealed"
          type="button"
          class="button button-secondary"
          :disabled="!!choice && selected === undefined"
          @click="revealed = true"
        >
          {{ choice ? '核对答案' : savedQuestions.length ? '查看参考答案' : '查看公式' }}
        </button>
      </section>
      <template v-if="revealed">
        <section
          v-if="!choice || additionalAnswer || question.explanation || correction"
          class="card review-panel review-answer"
          aria-label="答案解析"
          aria-live="polite"
        >
          <h3>{{ choice ? '答案解析' : question.answer ? '参考答案' : '原公式' }}</h3>
          <ChatMessageContent
            v-if="additionalAnswer"
            :content="additionalAnswer"
            class="result-answer"
          />
          <MathFormula v-else-if="!choice" :latex="card.latex" />
          <ChatMessageContent v-if="question.explanation" :content="question.explanation" />
          <div v-if="correction" class="correction">
            <strong>易错点</strong>
            <ChatMessageContent :content="correction" />
          </div>
        </section>
        <button type="button" class="button button-primary" @click="advance">
          {{ index === questions.length - 1 ? '完成这一轮' : '下一题' }}
        </button>
        <section v-if="studyNote" class="review-note" aria-label="学习笔记">
          <h3>学习笔记</h3>
          <ChatMessageContent :content="studyNote" />
        </section>
        <NuxtLink
          v-if="!savedQuestions.length"
          :to="'/formulas/' + card.id + '#learning-questions'"
          class="text-button generate-practice"
        >
          去生成练习
        </NuxtLink>
      </template>
    </template>
  </article>
</template>

<style scoped>
.review-card,
.review-panel,
.review-options {
  display: grid;
  gap: 9px;
  min-width: 0;
}
.review-heading {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  gap: 8px;
}
h2,
.review-prompt {
  font-size: 16px;
  overflow-wrap: anywhere;
}
h3 {
  font-size: 14px;
}
.review-heading span,
small {
  flex-shrink: 0;
  font-size: 12px;
  color: var(--color-text-secondary);
}
.review-card :deep(.message-content .math-inline) {
  display: inline;
  padding: 0;
  vertical-align: baseline;
  overflow: visible;
}
.review-card :deep(.message-content .math-inline > div) {
  display: inline;
}
.review-panel {
  padding: 13px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-control);
}
.review-option {
  position: relative;
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 7px;
  min-height: 44px;
  padding: 6px 10px;
  border: 1px solid var(--color-border);
  border-radius: 10px;
}
.review-option input {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  margin: 0;
  opacity: 0;
  cursor: pointer;
}
.review-option input:disabled {
  pointer-events: none;
}
.review-option:has(input:focus-visible) {
  outline: 2px solid var(--color-focus);
  outline-offset: 2px;
}
.review-option.selected {
  background: var(--color-primary-soft);
  border-color: var(--color-primary);
  color: var(--color-primary);
}
.review-option.correct {
  background: var(--color-success-soft);
  border-color: color-mix(in srgb, var(--color-success) 26%, var(--color-success-soft));
  color: var(--color-success);
}
.review-option.correct small {
  color: var(--color-success);
}
.review-option.wrong {
  background: var(--color-danger-soft);
  border-color: color-mix(in srgb, var(--color-danger) 25%, var(--color-danger-soft));
}
.review-option :deep(.message-content) {
  line-height: 1.6;
}
.review-option small {
  white-space: nowrap;
}
.review-answer {
  gap: 7px;
  background: var(--color-surface);
  font-size: 14px;
  overflow-wrap: anywhere;
}
.result-answer {
  font-weight: 650;
}
.correction {
  min-width: 0;
  padding: 6px 8px;
  border-radius: 6px;
  background: var(--color-background);
  color: var(--color-text-secondary);
}
.correction > strong {
  margin-inline-end: 6px;
  color: var(--color-text);
}
.correction > :deep(.message-content) {
  display: inline;
}
.review-note {
  display: grid;
  gap: 4px;
  padding: 8px 4px 0;
  color: var(--color-text-secondary);
  font-size: 13px;
}
.review-note h3 {
  color: var(--color-text);
}
.review-outcome {
  color: var(--color-text-secondary);
  font-size: 13px;
}
.rating-actions {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 6px;
}
.rating-actions .button {
  flex-direction: column;
  gap: 3px;
  padding: 6px 3px;
  font-size: 12px;
}
.generate-practice {
  justify-self: start;
  margin-left: 4px;
}
</style>

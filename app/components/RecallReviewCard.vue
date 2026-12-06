<script setup lang="ts">
import { computed, ref } from 'vue'
import { displayFormulaTitle } from '#shared/formula-title'
import type { LearningRating, ReviewCard } from '#shared/schemas/learning'
import ChatMessageContent from './ChatMessageContent.vue'

const props = defineProps<{
  card: ReviewCard
  busy: boolean
  unresolved: boolean
}>()
const emit = defineEmits<{ rate: [rating: LearningRating['rating']]; confirm: [] }>()
const revealed = ref(false)

const questions = computed(() =>
  props.card.learning.questions
    .filter((question) => question.question.trim() && (question.choice || question.answer.trim()))
    .map((question) => {
      const choice = question.choice?.options[question.choice.correctIndex]?.text
      const answer = [choice, question.answer.trim()].filter(Boolean)

      return {
        id: question.id,
        question: question.question,
        answer: [...new Set(answer)].join('\n'),
        explanation: question.explanation,
      }
    }),
)
const ratings = [
  { value: 'again', title: '还不会', hint: '再次练习' },
  { value: 'hard', title: '有点模糊', hint: '继续巩固' },
  { value: 'known', title: '已熟练', hint: '保持记忆' },
] as const
</script>

<template>
  <article class="card recall-card stack" aria-label="回忆练习">
    <h2 class="recall-caption">
      回忆练习 ·
      <br />
      {{ displayFormulaTitle(card.title, false) }}
    </h2>
    <div class="space-formula-stage"><MathFormula :latex="card.latex" /></div>
    <p class="info-note">想一想：这条公式的适用条件是什么？</p>
    <ChatMessageContent
      v-for="question in questions"
      :key="question.id"
      :content="question.question"
    />
    <button
      v-if="unresolved"
      type="button"
      class="button button-primary"
      :disabled="busy"
      @click="emit('confirm')"
    >
      确认原评分请求
    </button>
    <NuxtLink
      v-else-if="card.learning.contentChanged"
      :to="'/formulas/' + card.id + '#learning'"
      class="button button-secondary"
    >
      公式已更新，核对学习资料
    </NuxtLink>
    <button
      v-else-if="!revealed"
      type="button"
      class="button button-primary reveal-answer"
      :disabled="busy"
      @click="revealed = true"
    >
      想好了，查看答案
    </button>
    <template v-else>
      <section v-for="question in questions" :key="question.id" class="answer-box">
        <h3>参考答案</h3>
        <ChatMessageContent :content="question.answer" />
        <ChatMessageContent v-if="question.explanation" :content="question.explanation" />
      </section>
      <section v-if="card.learning.conditions" class="answer-box">
        <h3>适用条件</h3>
        <ChatMessageContent :content="card.learning.conditions" />
      </section>
      <section v-if="card.learning.notes">
        <h3>我的笔记</h3>
        <ChatMessageContent :content="card.learning.notes" />
      </section>
      <p class="info-note">这次回忆得怎么样？</p>
      <div class="recall-ratings" role="group" aria-label="本次复习评分">
        <button
          v-for="rating in ratings"
          :key="rating.value"
          type="button"
          class="button"
          :class="rating.value === 'known' ? 'button-primary' : 'button-secondary'"
          :disabled="busy"
          @click="emit('rate', rating.value)"
        >
          {{ rating.title }}
          <small>{{ rating.hint }}</small>
        </button>
      </div>
    </template>
  </article>
</template>

<style scoped>
.recall-card {
  padding: 24px;
  min-width: 0;
}
h2 {
  font-size: 16px;
  overflow-wrap: anywhere;
}
h3 {
  font-size: 13px;
  margin-bottom: 8px;
}
.space-formula-stage {
  min-width: 0;
  padding: 12px;
  border-radius: 14px;
  background: #faf8fd;
  overflow: hidden;
}
.answer-box {
  padding: 16px;
  border-radius: 14px;
  background: var(--color-primary-soft);
}
.recall-ratings {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
}
.recall-ratings button {
  flex-direction: column;
  min-width: 0;
  padding: 12px 4px;
  font-size: 13px;
}
small {
  font-size: 11px;
  font-weight: normal;
}
.recall-caption {
  color: #a198b4;
  font-size: 13px;
  font-weight: 400;
  border-bottom: 1px solid #eeebf6;
  padding-bottom: 16px;
  line-height: 1.7;
}
.reveal-answer {
  align-self: center;
  justify-self: center;
  min-width: min(100%, 200px);
  padding: 12px 22px;
}
</style>

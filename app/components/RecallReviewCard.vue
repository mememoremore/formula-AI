<script setup lang="ts">
import { displayFormulaTitle } from '#shared/formula-title'
import type { ReviewCard, LearningRating } from '#shared/schemas/learning'

defineProps<{ card: ReviewCard; busy: boolean; unresolved: boolean }>()
defineEmits<{ rate: [value: LearningRating['rating']]; confirm: [] }>()

const revealed = ref(false)
</script>
<template>
  <article class="card recall-card stack">
    <h2 class="recall-caption">
      回忆练习 ·
      <br />
      {{ displayFormulaTitle(card.title, false) }}
    </h2>
    <div class="space-formula-stage"><MathFormula :latex="card.latex" /></div>
    <p class="info-note">想一想：这条公式的适用条件是什么？</p>
    <ChatMessageContent
      v-for="(question, index) in card.learning.questions"
      :key="index"
      legacy-math
      :content="question.question"
    />
    <template v-if="unresolved">
      <button class="button button-primary" :disabled="busy" @click="$emit('confirm')">
        确认原评分请求
      </button>
    </template>
    <NuxtLink
      v-else-if="card.learning.contentChanged"
      :to="'/formulas/' + card.id + '#learning'"
      class="button button-secondary"
    >
      公式已更新，核对学习资料
    </NuxtLink>
    <button
      v-else-if="!revealed"
      class="button button-primary reveal-answer"
      @click="revealed = true"
    >
      想好了，查看答案
    </button>
    <template v-else>
      <section v-for="(question, index) in card.learning.questions" :key="index" class="answer-box">
        <h3>参考答案</h3>
        <ChatMessageContent legacy-math :content="question.answer" />
      </section>
      <section v-if="card.learning.conditions" class="answer-box">
        <h3>适用条件</h3>
        <ChatMessageContent legacy-math :content="card.learning.conditions" />
      </section>
      <section v-if="card.learning.notes">
        <h3>我的笔记</h3>
        <ChatMessageContent legacy-math :content="card.learning.notes" />
      </section>
      <p class="info-note">这次回忆得怎么样？</p>
      <div class="recall-ratings">
        <button class="button button-secondary" :disabled="busy" @click="$emit('rate', 'again')">
          还不会
          <small>再次练习</small>
        </button>
        <button class="button button-secondary" :disabled="busy" @click="$emit('rate', 'hard')">
          有点模糊
          <small>继续巩固</small>
        </button>
        <button class="button button-primary" :disabled="busy" @click="$emit('rate', 'known')">
          已熟练
          <small>保持记忆</small>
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

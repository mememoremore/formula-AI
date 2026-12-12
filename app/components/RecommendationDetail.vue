<script setup lang="ts">
import { computed } from 'vue'
import ChatMessageContent from './ChatMessageContent.vue'
import {
  isFormulaRecommendation,
  type RecommendationItem,
  type RecommendationTaskView,
} from '#shared/schemas/formula-recommendations'
import { recommendationKindLabels } from '~/utils/recommendation-labels'

const props = defineProps<{
  item: RecommendationItem
  source: RecommendationTaskView['source']
  sourceChanged: boolean
}>()

const formula = computed(() => (isFormulaRecommendation(props.item) ? props.item : undefined))
const exercise = computed(() => (isFormulaRecommendation(props.item) ? undefined : props.item))
</script>

<template>
  <div class="recommendation-detail">
    <header class="detail-heading">
      <span>{{ recommendationKindLabels[item.kind] }}</span>
      <h3>{{ item.title }}</h3>
    </header>
    <template v-if="formula">
      <div class="detail-formula"><MathFormula :latex="formula.latex" /></div>
      <section class="detail-section">
        <h4>为什么推荐</h4>
        <ChatMessageContent :content="formula.reason" />
      </section>

      <section class="detail-condition">
        <h4>适用条件</h4>
        <ChatMessageContent :content="formula.conditions" />
      </section>
      <section class="detail-section">
        <h4>{{ formula.kind === 'DERIVATION' ? '推导过程' : '公式说明' }}</h4>
        <ol class="detail-steps">
          <li v-for="(step, index) in formula.steps" :key="index">
            <ChatMessageContent :content="step.explanation" />
            <MathFormula :latex="step.latex" :display="false" />
          </li>
        </ol>
      </section>
    </template>
    <template v-else-if="exercise">
      <div class="detail-formula"><ChatMessageContent :content="exercise.prompt" /></div>
      <section class="detail-section">
        <h4>{{ exercise.kind === 'PITFALL' ? '正确写法' : '参考答案' }}</h4>
        <ChatMessageContent :content="exercise.answer" />
      </section>
      <section class="detail-section">
        <h4>{{ exercise.kind === 'PITFALL' ? '错因' : '解题过程' }}</h4>
        <ChatMessageContent :content="exercise.explanation" />
      </section>
    </template>
    <details v-if="item.sourceIds.length" class="detail-source">
      <summary>
        <AppIcon name="book" :size="16" />
        <span>生成时的来源公式</span>
        <AppIcon class="detail-chevron" name="chevron" :size="14" />
      </summary>
      <div>
        <NuxtLink :to="'/formulas/' + source.id">{{ source.title }}</NuxtLink>
        <p v-if="sourceChanged" class="muted">来源公式已更新。</p>
        <MathFormula :latex="source.latex" :display="false" />
      </div>
    </details>
  </div>
</template>

<style scoped>
.recommendation-detail {
  display: grid;
  gap: 14px;
  padding: 16px 18px 4px;
  min-width: 0;
  font-size: 14px;
  overflow-wrap: anywhere;
}
.detail-heading,
.detail-section {
  display: grid;
  gap: 5px;
  min-width: 0;
}
.detail-heading span {
  justify-self: start;
  padding: 2px 7px;
  border-radius: 6px;
  background: var(--color-primary-soft);
  color: var(--color-primary-hover);
  font-size: 12px;
}
.detail-heading h3 {
  font-size: 19px;
  line-height: 1.4;
}
.recommendation-detail h4 {
  margin: 0;
  font-size: 14px;
}
.detail-formula {
  min-width: 0;
  padding: 8px 12px;
  border-radius: 12px;
  background: var(--color-primary-soft);
}
.detail-formula :deep(.math-formula) {
  padding-block: 3px;
}
.detail-condition {
  display: grid;
  grid-template-columns: max-content minmax(0, 1fr);
  align-items: baseline;
  gap: 9px;
  padding: 9px 11px;
  border-radius: 9px;
  background: var(--color-background);
  color: var(--color-text-secondary);
  font-size: 13px;
}
.detail-condition h4 {
  color: var(--color-text);
  font-size: inherit;
}
.detail-steps {
  display: grid;
  gap: 6px;
  margin: 0;
  padding-inline-start: 22px;
  list-style: decimal;
}
.detail-steps li {
  min-width: 0;
  padding-inline-start: 2px;
}
.detail-steps li::marker {
  color: var(--color-primary-hover);
  font-weight: 650;
}
.detail-steps :deep(.math-formula) {
  padding-block: 1px;
}
.detail-source {
  border-top: 1px solid var(--color-border);
}
.detail-source summary {
  display: grid;
  grid-template-columns: 16px minmax(0, 1fr) 14px;
  align-items: center;
  gap: 8px;
  min-height: 44px;
  color: var(--color-text-secondary);
  font-size: 13px;
  list-style: none;
  cursor: pointer;
}
.detail-source summary::-webkit-details-marker {
  display: none;
}
.detail-source > div {
  padding: 0 0 10px 24px;
}
.detail-source a {
  color: var(--color-primary-hover);
}
.detail-chevron {
  transition: transform 160ms ease;
}
.detail-source[open] .detail-chevron {
  transform: rotate(90deg);
}
@media (prefers-reduced-motion: reduce) {
  .detail-chevron {
    transition: none;
  }
}
</style>

<script setup lang="ts">
import { computed } from 'vue'
import ChatMessageContent from './ChatMessageContent.vue'
import {
  isFormulaRecommendation,
  type RecommendationItem,
} from '#shared/schemas/formula-recommendations'
import { recommendationKindLabels } from '~/utils/recommendation-labels'

const props = defineProps<{
  item: RecommendationItem
  index: number
  busy: boolean
  savedId?: string | null
}>()

const emit = defineEmits<{ detail: [] }>()
const formula = computed(() => (isFormulaRecommendation(props.item) ? props.item : undefined))
const exercise = computed(() => (isFormulaRecommendation(props.item) ? undefined : props.item))
</script>
<template>
  <article class="candidate" :aria-label="'推荐候选 ' + (index + 1)">
    <div class="candidate-heading">
      <h3>{{ item.title }}</h3>
      <span class="candidate-kind">{{ recommendationKindLabels[item.kind] }}</span>
    </div>
    <template v-if="formula">
      <div class="candidate-formula"><MathFormula :latex="formula.latex" /></div>
      <dl class="candidate-notes">
        <div>
          <dt>为什么推荐</dt>
          <dd><ChatMessageContent :content="formula.reason" /></dd>
        </div>
        <div>
          <dt>适用条件</dt>
          <dd><ChatMessageContent :content="formula.conditions" /></dd>
        </div>
      </dl>
    </template>
    <div v-else-if="exercise" class="candidate-prompt">
      <ChatMessageContent :content="exercise.prompt" />
    </div>
    <div class="candidate-actions" :class="{ 'candidate-actions-paired': formula && !savedId }">
      <button
        type="button"
        :class="formula && !savedId ? 'button button-secondary' : 'text-button'"
        @click="emit('detail')"
      >
        {{ formula ? '查看详情' : '查看解析' }}
      </button>
      <NuxtLink v-if="savedId" :to="'/formulas/' + savedId" class="text-button">
        查看已保存公式
      </NuxtLink>
      <button
        v-else-if="formula"
        type="button"
        class="button button-primary"
        :disabled="busy"
        @click="emit('detail')"
      >
        加入公式库
      </button>
    </div>
  </article>
</template>
<style scoped>
.candidate {
  display: grid;
  gap: 10px;
  overflow-wrap: anywhere;
  min-width: 0;
}
.candidate-heading {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}
.candidate-heading h3 {
  min-width: 0;
  color: var(--color-text-secondary);
  font-size: 13px;
  line-height: 1.5;
}
.candidate-kind {
  flex-shrink: 0;
  padding: 4px 8px;
  border-radius: 8px;
  background: var(--color-background);
  color: var(--color-text-secondary);
  font-size: 11px;
}
.candidate-formula {
  min-width: 0;
  padding: 8px;
  border-radius: 14px;
  background: #f9f7fd;
}
.candidate-prompt {
  min-width: 0;
  padding: 10px 12px;
  border-radius: 10px;
  background: var(--color-background);
  font-size: 14px;
  line-height: 1.7;
}
.candidate-notes {
  margin: 0;
}
.candidate-notes > div {
  display: grid;
  grid-template-columns: 65px minmax(0, 1fr);
  align-items: first baseline;
  gap: 8px;
  padding: 8px 0;
  font-size: 13px;
  line-height: 1.6;
}
.candidate-notes dt {
  font-weight: 600;
}
.candidate-notes dd {
  display: -webkit-box;
  margin: 0;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  color: var(--color-text-secondary);
}
.candidate-notes dd :deep(.message-content) {
  line-height: inherit;
}
.candidate-actions {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
}
.candidate-actions-paired {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  align-items: stretch;
  gap: 8px;
}
.candidate-actions-paired .button {
  min-height: 40px;
  padding: 0 6px;
  border-radius: 11px;
  font-size: 13px;
}
</style>

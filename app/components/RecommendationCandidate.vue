<script setup lang="ts">
import { displayFormulaTitle } from '#shared/formula-title'
import { ref } from 'vue'
import ChatMessageContent from './ChatMessageContent.vue'
import type { RecommendationItem } from '#shared/schemas/formula-recommendations'

defineProps<{
  source?: { id: string; title: string; latex: string }
  item: RecommendationItem
  index: number
  applicable: boolean
  busy: boolean
  savedId?: string | null
  feedback?: string
}>()

const emit = defineEmits<{ save: [] }>()
const detailsOpen = ref(false)
const kinds = {
  DERIVATION: '推导拓展',
  STRUCTURAL: '结构关联',
  SEMANTIC: '含义相关',
  SIMPLIFICATION: '公式化简',
}
</script>
<template>
  <article class="candidate" :aria-label="'推荐候选 ' + (index + 1)">
    <div class="candidate-heading">
      <h3>{{ displayFormulaTitle(item.title, false) }}</h3>
      <span class="candidate-kind">{{ kinds[item.kind] }}</span>
    </div>
    <div class="candidate-formula"><MathFormula :latex="item.latex" /></div>
    <div class="candidate-reason"><ChatMessageContent :content="item.reason" /></div>
    <div class="candidate-actions">
      <button type="button" class="text-button" @click="detailsOpen = true">查看详情</button>
      <NuxtLink v-if="savedId" :to="'/formulas/' + savedId" class="text-button">
        查看已保存公式
      </NuxtLink>
      <button
        v-else
        type="button"
        class="button button-primary candidate-save"
        :disabled="busy || !applicable"
        @click="detailsOpen = true"
      >
        加入公式库
      </button>
    </div>
    <AppModal :open="detailsOpen" title="推荐详情" sheet @close="detailsOpen = false">
      <div class="stack candidate-detail">
        <h3>{{ displayFormulaTitle(item.title, false) }}</h3>
        <MathFormula :latex="item.latex" />
        <ChatMessageContent :content="item.reason" />
        <section class="stack">
          <h4>适用条件</h4>
          <ChatMessageContent :content="item.conditions" />
        </section>
        <section v-if="source" class="stack">
          <h4>来源公式</h4>
          <NuxtLink :to="'/formulas/' + source.id">
            {{ displayFormulaTitle(source.title, false) }}
          </NuxtLink>
          <MathFormula :latex="source.latex" />
        </section>
        <section class="stack">
          <h4>推导与说明</h4>
          <ol class="stack">
            <li v-for="(step, stepIndex) in item.steps" :key="stepIndex">
              <MathFormula :latex="step.latex" />
              <ChatMessageContent :content="step.explanation" />
            </li>
          </ol>
        </section>
        <p class="info-note">AI 推荐仅供参考，请核对条件与推导后保存。</p>
        <p v-if="feedback" role="status">{{ feedback }}</p>
        <NuxtLink v-if="savedId" :to="'/formulas/' + savedId" class="button button-primary">
          查看已保存公式
        </NuxtLink>
        <button
          v-else
          type="button"
          class="button button-primary"
          :disabled="busy || !applicable"
          @click="emit('save')"
        >
          {{ busy ? '正在保存…' : '确认保存候选' }}
        </button>
      </div>
    </AppModal>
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
  font-size: 17px;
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
  background: var(--color-background);
}
.candidate-reason {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  color: var(--color-text-secondary);
  font-size: 13px;
  line-height: 1.7;
}
.candidate-actions {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
}
.candidate-save {
  min-height: 42px;
  padding: 8px 16px;
  font-size: 14px;
}
.candidate-detail {
  min-width: 0;
  font-size: 14px;
  overflow-wrap: anywhere;
}
ol {
  padding-left: 22px;
}
</style>

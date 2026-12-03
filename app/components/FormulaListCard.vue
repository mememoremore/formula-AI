<script setup lang="ts">
import { displayFormulaTitle } from '#shared/formula-title'

withDefaults(
  defineProps<{
    title: string
    latex: string
    to: string
    category?: string
    favorite: boolean
    createdAt: string
    imageSrc?: string
    sourceLabel?: string
    sample?: boolean
    busy?: boolean
    editableCategory?: boolean
    compact?: boolean
    selection?: { checked: boolean; disabled: boolean }
  }>(),
  { category: '未分类', sourceLabel: '已保存公式' },
)

const emit = defineEmits<{ favorite: []; category: []; select: [] }>()

function date(value: string) {
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(value))
}
</script>
<template>
  <article
    class="card formula-list-card"
    :class="{ compact, selectable: selection, selected: selection?.checked }"
  >
    <label v-if="selection" class="formula-selection">
      <input
        type="checkbox"
        :checked="selection.checked"
        :disabled="selection.disabled"
        :aria-label="'选择公式：' + title"
        @change="emit('select')"
      />
    </label>
    <div class="formula-card-heading">
      <div class="formula-card-details">
        <NuxtLink v-if="!selection" :to="to" :aria-label="'查看' + title" class="formula-card-body">
          <h3><ChatMessageContent inline :content="displayFormulaTitle(title, false)" /></h3>
        </NuxtLink>
        <h3 v-else><ChatMessageContent inline :content="displayFormulaTitle(title, false)" /></h3>
        <div class="formula-card-meta">
          <button
            v-if="editableCategory && !selection"
            type="button"
            class="category-tag"
            :aria-label="'修改' + title + '的分类'"
            @click="emit('category')"
          >
            {{ category }}
          </button>
          <span v-else class="category-tag">{{ category }}</span>
          <time :datetime="createdAt">{{ date(createdAt) }}</time>
        </div>
        <p v-if="sourceLabel" class="formula-source">{{ sourceLabel }}</p>
      </div>
      <FavoriteButton
        v-if="!selection"
        :active="favorite"
        :label="(favorite ? '取消收藏' : '收藏') + title"
        :disabled="busy"
        @toggle="emit('favorite')"
      />
    </div>
    <MathFormula
      class="card-latex"
      :latex="latex"
      :tabindex="selection ? undefined : 0"
      role="group"
      :aria-label="title + '，公式预览可滚动'"
      @click="selection && !selection.disabled && emit('select')"
    />
  </article>
</template>
<style scoped>
.formula-list-card {
  display: grid;
  grid-template-rows: auto minmax(0, 1fr);
  height: 150px;
  min-width: 0;
  padding: 8px 16px 10px;
  border: 1px solid #eeebf4;
}
.formula-list-card.selectable {
  position: relative;
  padding-inline-start: 48px;
}
.formula-list-card.selected {
  border-color: var(--color-primary);
  background: color-mix(in srgb, var(--color-primary-soft) 35%, var(--color-surface));
}
.formula-selection {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  padding-inline-start: 15px;
  border-radius: inherit;
  cursor: pointer;
}
.formula-selection:has(input:focus-visible) {
  outline: 2px solid var(--color-focus);
  outline-offset: 2px;
}
.formula-selection:has(input:disabled) {
  cursor: default;
}
.formula-selection input {
  width: 17px;
  height: 17px;
  margin: 0;
  accent-color: var(--color-primary);
}
.formula-card-heading {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 3px;
}
.formula-card-details {
  flex: 1;
  min-width: 0;
  padding-top: 4px;
}
.category-tag {
  min-width: 0;
  max-width: 100%;
  padding: 0;
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  text-align: start;
}
button.category-tag {
  min-height: 24px;
  cursor: pointer;
}
button.category-tag:hover,
button.category-tag:focus-visible {
  color: var(--color-primary);
  text-decoration: underline;
  text-underline-offset: 2px;
}
.card-latex:focus-visible {
  outline: 3px solid var(--color-focus);
  outline-offset: 2px;
}
h3 {
  font-size: 15px;
  line-height: 1.7;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.formula-card-body {
  display: block;
  min-width: 0;
}
.card-latex {
  position: relative;
  display: flex;
  align-items: safe center;
  overflow: auto;
  padding: 2px 0;
}
.card-latex > :deep(div) {
  flex: none;
  width: max-content;
  margin-inline: auto;
}
.selectable .card-latex {
  cursor: pointer;
}
.formula-card-meta {
  display: flex;
  align-items: baseline;
  gap: 0 6px;
}
.formula-card-meta,
.formula-source {
  font-size: 12px;
  line-height: 1.5;
  color: var(--color-text-secondary);
}
time {
  flex-shrink: 0;
  white-space: nowrap;
}
time::before {
  content: '·';
  margin-inline-end: 6px;
}
.compact {
  padding: 14px 18px;
}
.compact .formula-card-meta {
  display: none;
}
.compact .formula-card-body :deep(.card-latex) {
  padding-block: 12px;
}
.card-latex :deep(.katex-display) {
  margin: 0.35em 0;
}
</style>

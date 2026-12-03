<script setup lang="ts">
import { displayFormulaTitle } from '#shared/formula-title'
import type { RelationCandidate } from '#shared/schemas/formula-relations'

defineProps<{
  items: RelationCandidate[]
  selected?: RelationCandidate
  search: string
  busy: boolean
  loading: boolean
  hasNext: boolean
  error: boolean
}>()

const emit = defineEmits<{
  'update:search': [value: string]
  select: [item: RelationCandidate]
  confirm: []
  more: []
  reload: []
  close: []
}>()
const reasons = {
  same_expression: '源文本相同，请核对含义',
  same_category: '同分类候选',
  search: '搜索结果',
}
</script>
<template>
  <div class="stack relation-picker" aria-label="查找关联公式">
    <div class="search-row">
      <label>
        <span class="sr-only">搜索自己的公式库</span>
        <input
          class="input"
          :value="search"
          type="search"
          placeholder="搜索公式名称或 LaTeX"
          maxlength="100"
          aria-label="搜索关联公式"
          @input="emit('update:search', ($event.target as HTMLInputElement).value)"
        />
      </label>
      <button type="button" class="text-button" @click="emit('close')">收起</button>
    </div>
    <p v-if="loading" role="status">正在查找…</p>
    <p v-else-if="error" role="alert">
      暂时无法查找。
      <button class="text-button" @click="emit('reload')">重试查找</button>
    </p>
    <article v-for="item in items" :key="item.id" class="candidate stack">
      <strong>{{ displayFormulaTitle(item.title, false) }}</strong>
      <MathFormula :latex="item.latex" />
      <span class="muted">{{ reasons[item.reason] }}</span>
      <button type="button" class="text-button" :disabled="busy" @click="emit('select', item)">
        {{ selected?.id === item.id ? '已选择' : '选择此公式' }}
      </button>
    </article>
    <button v-if="hasNext" class="text-button" :disabled="loading || busy" @click="emit('more')">
      更多关联候选
    </button>
    <div v-if="selected" class="stack" role="status">
      <p>关联“{{ displayFormulaTitle(selected.title, false) }}”？</p>
      <button class="button button-primary" :disabled="busy" @click="emit('confirm')">
        {{ busy ? '正在添加…' : '确认添加关联' }}
      </button>
    </div>
  </div>
</template>
<style scoped>
.search-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 14px;
}
.candidate {
  padding: 12px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-control);
  overflow-wrap: anywhere;
}
input {
  width: 100%;
  margin-top: 0;
  min-height: 44px;
  padding: 10px 12px;
  font-size: 14px;
}
.relation-picker {
  gap: 10px;
  font-size: 14px;
}
</style>

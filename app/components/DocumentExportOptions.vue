<script setup lang="ts">
import type { DocumentExportInput } from '#shared/schemas/document-export'

export type DocumentOptions = Omit<DocumentExportInput, 'requestKey' | 'items' | 'inputDocxId'>

const model = defineModel<DocumentOptions>({ required: true })

defineProps<{ disabled: boolean; compact?: boolean }>()

const sections = [
  ['notes', '学习笔记'],
  ['conditions', '适用条件'],
  ['mastery', '熟练度与备注'],
  ['questions', '自测问答'],
  ['explanation', 'AI解释'],
  ['image', '原图'],
] as const
</script>
<template>
  <fieldset class="stack document-options" :class="{ compact }" :disabled="disabled">
    <label>
      <span class="field-label">文档标题</span>
      <input v-model="model.title" class="input" maxlength="100" />
    </label>
    <label>
      <span class="field-label">文档内容</span>
      <select v-model="model.mode" class="input" aria-label="文档内容">
        <option value="formulas">公式合集</option>
        <option value="study">学习清单</option>
      </select>
    </label>
    <label>
      <span class="field-label">公式格式</span>
      <select v-model="model.format" class="input" aria-label="公式格式">
        <option value="editable">可编辑公式</option>
        <option value="image">公式图片</option>
      </select>
    </label>
    <div v-if="model.mode === 'study'" class="study-options" aria-label="学习清单包含内容">
      <label v-for="[key, label] in sections" :key="key">
        <input v-model="model.sections[key]" type="checkbox" />
        {{ label }}
      </label>
    </div>
  </fieldset>
</template>
<style scoped>
.document-options {
  border: 0;
  padding: 0;
  min-width: 0;
}
.study-options {
  display: grid;
  gap: 8px;
}
.study-options label {
  display: flex;
  gap: 10px;
  align-items: center;
  min-height: 44px;
}
.input {
  width: 100%;
  box-sizing: border-box;
}
select.input {
  appearance: none;
  padding-right: 38px;
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='18' height='18' fill='none' stroke='%23666380' stroke-width='1.8' viewBox='0 0 24 24'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E");
  background-repeat: no-repeat;
  background-position: right 14px center;
}
.compact {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}
.compact > label:first-child,
.compact .study-options {
  grid-column: 1 / -1;
}
.compact .field-label {
  font-size: 13px;
  margin-bottom: 4px;
}
.compact .input {
  min-height: 44px;
  padding: 8px 10px;
  font-size: 13px;
}
.compact .study-options {
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0 8px;
}
.compact .study-options label {
  gap: 6px;
  font-size: 13px;
}
.compact input[type='checkbox'] {
  accent-color: var(--color-primary);
}
</style>

<script setup lang="ts">
import { displayFormulaTitle } from '#shared/formula-title'
import type { DocumentSelection } from '#shared/schemas/document-export'

defineProps<{ items: DocumentSelection[]; disabled: boolean }>()
defineEmits<{ move: [index: number, direction: -1 | 1] }>()
</script>
<template>
  <ol class="document-selection" aria-label="导出公式顺序">
    <li v-for="(item, index) in items" :key="item.id" class="selection-item">
      <div>
        <strong>
          {{ index + 1 }}.
          <ChatMessageContent inline :content="displayFormulaTitle(item.title, false)" />
        </strong>
        <MathFormula :latex="item.latex" tabindex="0" aria-label="导出公式预览，可横向滚动" />
      </div>
      <div v-if="items.length > 1" class="order-controls">
        <button
          type="button"
          class="text-button"
          :disabled="disabled || index === 0"
          :aria-label="'上移公式 ' + (index + 1)"
          @click="$emit('move', index, -1)"
        >
          上移
        </button>
        <button
          type="button"
          class="text-button"
          :disabled="disabled || index === items.length - 1"
          :aria-label="'下移公式 ' + (index + 1)"
          @click="$emit('move', index, 1)"
        >
          下移
        </button>
      </div>
    </li>
  </ol>
</template>
<style scoped>
.document-selection {
  padding: 0;
  list-style: none;
  display: grid;
  gap: 8px;
  margin: 0;
  max-height: 220px;
  overflow: auto;
}
.selection-item {
  border: 1px solid var(--color-border);
  border-radius: 12px;
  padding: 8px 10px;
  min-width: 0;
}
.selection-item strong {
  font-size: 13px;
  overflow-wrap: anywhere;
}
.order-controls {
  display: flex;
  justify-content: flex-end;
  gap: 16px;
}
button {
  min-height: 44px;
}
</style>

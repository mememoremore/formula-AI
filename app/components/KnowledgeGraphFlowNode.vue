<script setup lang="ts">
import { Handle, Position } from '@xyflow/vue'
import type { GraphNode } from '#shared/schemas/knowledge-graph'
import { knowledgeNodeWidth } from '~/utils/knowledge-layout'

const cardWidth = knowledgeNodeWidth + 'px'

defineProps<{ data: { model: GraphNode; editing: boolean; source: boolean }; selected?: boolean }>()
</script>

<template>
  <div class="flow-node" :class="{ selected: selected || data.source }">
    <Handle
      type="target"
      :position="Position.Left"
      :connectable="data.editing"
      class="target-port"
    />
    <strong>{{ data.model.label }}</strong>
    <small v-if="data.model.kind === 'category'">{{ data.model.count }} 条公式</small>
    <small v-else>{{ data.model.category }}</small>
    <Handle
      type="source"
      :position="Position.Right"
      :connectable="data.editing"
      class="source-port"
      :class="{ 'visible-port': data.editing && (selected || data.source) }"
    />
  </div>
</template>

<style scoped>
.flow-node {
  display: grid;
  width: v-bind(cardWidth);
  min-height: 52px;
  align-content: center;
  justify-items: start;
  gap: 2px;
  padding: 7px 10px;
  text-align: start;
  border: 1px solid var(--color-border);
  border-radius: 11px;
  background: var(--color-surface);
  box-shadow: var(--shadow-card);
}
.selected {
  border-color: var(--color-primary);
  background: var(--color-primary-soft);
}
strong,
small {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 100px;
}
strong {
  font-size: 13px;
}
small {
  font-size: 11px;
  color: var(--color-text-secondary);
}
small::before {
  display: inline-block;
  width: 5px;
  height: 5px;
  margin-right: 4px;
  border-radius: 50%;
  background: var(--color-primary);
  vertical-align: 1px;
  opacity: 0.55;
  content: '';
}
.flow-node :deep(.target-port),
.flow-node :deep(.source-port) {
  width: 30px;
  height: 32px;
  border: 0;
  background: transparent;
}
.flow-node :deep(.source-port:not(.visible-port)) {
  opacity: 0;
  pointer-events: none;
}
.source-port::after {
  content: '';
  position: absolute;
  inset: 11px 10px;
  border-radius: 50%;
  background: var(--color-primary);
  box-shadow: 0 0 0 3px var(--color-surface);
  pointer-events: none;
}
</style>

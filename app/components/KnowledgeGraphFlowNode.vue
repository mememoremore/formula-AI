<script setup lang="ts">
import { Handle, Position } from '@xyflow/vue'
import type { GraphNode } from '#shared/schemas/knowledge-graph'
import { knowledgeNodeWidth } from '~/utils/knowledge-layout'

const cardWidth = knowledgeNodeWidth + 'px'

defineProps<{
  data: { model: GraphNode; editing: boolean; source: boolean }
  selected?: boolean
  labelBox?: { x: number; y: number; width: number }
  positionAbsoluteX?: number
  positionAbsoluteY?: number
}>()
</script>

<template>
  <div class="flow-node" :class="{ selected: selected || data.source }">
    <Handle
      type="target"
      :position="Position.Left"
      :connectable="data.editing"
      class="target-port"
    />
    <span class="node-dot">{{ data.model.kind === 'category' ? '类' : '式' }}</span>
    <strong
      :style="
        labelBox
          ? {
              left: labelBox.x - (positionAbsoluteX ?? 0) + 'px',
              top: labelBox.y - (positionAbsoluteY ?? 0) + 'px',
              width: labelBox.width + 'px',
            }
          : undefined
      "
    >
      {{ data.model.label }}
    </strong>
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
.flow-node {
  width: 48px;
  min-height: 32px;
  height: 32px;
  padding: 0;
  border: 0;
  background: transparent;
  box-shadow: none;
  justify-items: center;
  position: relative;
}
.node-dot {
  display: grid;
  place-items: center;
  width: 30px;
  height: 30px;
  border-radius: 50%;
  color: white;
  background: #9978d8;
  font-size: 12px;
  border: 2px solid transparent;
}
.selected .node-dot {
  border-color: #6249bf;
}
.flow-node strong {
  position: absolute;
  top: 35px;
  left: -46px;
  width: 140px;
  max-width: 180px;
  text-align: center;
  font-size: 10px;
  color: #94869f;
  font-weight: 400;
  white-space: normal;
  overflow: visible;
  overflow-wrap: anywhere;
  line-height: 16px;
  padding: 4px 6px;
  box-sizing: border-box;
  background: #ffffffed;
  border-radius: 5px;
}
</style>

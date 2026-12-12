<script setup lang="ts">
defineProps<{ heading: string; count?: number }>()
</script>

<template>
  <div class="management-heading">
    <h2 v-if="count !== undefined" aria-live="polite">已选 {{ count }} 项</h2>
    <h2 v-else>{{ heading }}</h2>
    <div v-if="$slots.default" class="management-controls"><slot /></div>
  </div>
</template>

<style scoped>
.management-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  min-height: var(--control-hit-area);
  margin-bottom: 4px;
}
.management-heading h2 {
  min-width: 0;
  overflow-wrap: anywhere;
  font-size: 14px;
  color: #554c66;
}
.management-controls {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-inline-start: auto;
}
.management-controls > :slotted(button) {
  white-space: nowrap;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-height: 44px;
  font-size: 12px;
}
</style>

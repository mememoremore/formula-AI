<script setup lang="ts">
// Adapted from N's independent selection bar; selection and commands remain owned by callers.
defineProps<{ count: number; busy: boolean; available: number; removeLabel?: string }>()
defineEmits<{ remove: []; selectAll: [] }>()
</script>
<template>
  <div class="bulk-selection-bar" aria-label="批量选择操作">
    <span aria-live="polite">
      已选
      <strong>{{ count }}</strong>
      条
    </span>
    <div class="bulk-actions">
      <button
        type="button"
        class="text-button"
        :disabled="busy || !available"
        @click="$emit('selectAll')"
      >
        全选已加载（最多100条）
      </button>
      <slot name="actions" />
      <button
        v-if="removeLabel"
        type="button"
        class="text-button danger"
        :disabled="busy || !count"
        @click="$emit('remove')"
      >
        {{ removeLabel }}
      </button>
    </div>
  </div>
</template>
<style scoped>
.bulk-selection-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
  padding: 12px;
  margin-bottom: 14px;
  border: 1px solid var(--color-border);
  border-radius: 14px;
  font-size: 12px;
  background: var(--color-surface);
}
.bulk-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px 12px;
}
.bulk-actions :deep(button) {
  min-height: 44px;
  font-size: 12px;
}
.danger {
  color: #b42318;
}
</style>

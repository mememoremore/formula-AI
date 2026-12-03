<script setup lang="ts">
defineProps<{ label: string; action: string; disabled?: boolean }>()

const emit = defineEmits<{ action: [] }>()
</script>

<template>
  <div class="selection-bar-space">
    <div class="selection-bar" role="group" :aria-label="label">
      <button
        type="button"
        class="button button-white selection-trash"
        :disabled="disabled"
        @click="emit('action')"
      >
        <AppIcon name="trash" :size="15" />
        {{ action }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.selection-bar-space {
  height: 58px;
}
.selection-bar {
  position: fixed;
  z-index: 39;
  inset-inline: 0;
  bottom: calc(var(--nav-height) + var(--safe-area-bottom) + 6px);
  margin-inline: auto;
  width: min(calc(100% - 2 * var(--page-padding)), 456px);
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px;
  border: 1px solid var(--color-border);
  border-radius: 12px;
  background: var(--color-surface);
  box-shadow: var(--shadow-dialog);
}
.selection-bar > button {
  flex: 1;
}
.selection-bar .button {
  min-height: 40px;
  gap: 4px;
  padding: 4px 7px;
  border-radius: 7px;
  font-size: 12px;
  white-space: nowrap;
}
.selection-trash {
  color: var(--color-danger);
}
</style>

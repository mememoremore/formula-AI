<script setup lang="ts">
const props = defineProps<{
  open: boolean
  title: string
  description?: string
  sheet?: boolean
  fullScreen?: boolean
  containedScroll?: boolean
  closeIconSize?: number
}>()
const emit = defineEmits<{ close: [] }>()
const dialog = ref<HTMLDialogElement>()
const titleId = useId()
const descriptionId = useId()

watch(
  () => props.open,
  (open) => {
    if (open) dialog.value?.showModal()
    else dialog.value?.close()
  },
  { flush: 'post' },
)
onMounted(() => {
  if (props.open) dialog.value?.showModal()
})
</script>

<template>
  <dialog
    ref="dialog"
    class="app-modal"
    :class="{ 'app-sheet': sheet, 'app-fullscreen': fullScreen, 'app-contained': containedScroll }"
    :aria-labelledby="titleId"
    :aria-describedby="description ? descriptionId : undefined"
    @cancel.prevent="emit('close')"
    @click="$event.target === dialog && emit('close')"
  >
    <div class="modal-heading">
      <slot name="heading-prefix" />
      <div v-if="description" class="modal-title-group">
        <h2 :id="titleId">{{ title }}</h2>
        <p :id="descriptionId" class="modal-description">{{ description }}</p>
      </div>
      <h2 v-else :id="titleId">{{ title }}</h2>
      <button type="button" class="icon-button" aria-label="关闭弹窗" @click="emit('close')">
        <AppIcon name="close" :size="closeIconSize" />
      </button>
    </div>
    <div v-if="containedScroll" class="modal-body"><slot /></div>
    <slot v-else />
    <slot name="footer" />
  </dialog>
</template>

<style scoped>
.app-modal {
  overflow: auto;
  overscroll-behavior: contain;
  width: min(calc(100% - 24px), 456px);
  max-height: 88dvh;
  padding: 24px 24px 30px;
  border: 0;
  border-radius: var(--radius-dialog);
  color: var(--color-text);
  box-shadow: var(--shadow-dialog);
}
.app-modal::backdrop {
  background: var(--color-overlay);
  backdrop-filter: blur(3px);
}
.app-sheet {
  inset: auto 0 0;
  width: min(100%, 480px);
  margin: 0 auto;
  border-radius: 26px 26px 0 0;
  padding-bottom: calc(28px + env(safe-area-inset-bottom));
}
.modal-heading {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 16px;
}
.modal-title-group {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 2px 8px;
  min-width: 0;
  padding-inline-end: 4px;
}
.modal-description {
  color: var(--color-text-secondary);
  font-size: 12px;
  line-height: 1.4;
}
.app-fullscreen {
  inset: 0;
  width: min(100%, 480px);
  height: 100dvh;
  max-height: 100dvh;
  margin: 0 auto;
  border-radius: 0;
  padding: calc(20px + env(safe-area-inset-top)) 24px calc(24px + env(safe-area-inset-bottom));
}
.app-contained.app-sheet {
  max-width: 100%;
}
.app-contained[open] {
  display: flex;
  flex-direction: column;
  height: min(82dvh, 720px);
  overflow: hidden;
}
.app-contained .modal-heading {
  flex-shrink: 0;
}
.modal-body {
  flex: 1;
  min-height: 0;
}
@media (min-width: 900px) {
  .app-contained.app-sheet {
    inset: 0;
    margin: auto;
    width: 456px;
    border-radius: var(--radius-dialog);
  }
}
</style>

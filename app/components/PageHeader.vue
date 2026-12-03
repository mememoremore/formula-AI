<script setup lang="ts">
const props = defineProps<{ title: string; backTo?: string; subtitle?: string }>()
const { destination, goBack } = usePageReturn(() => props.backTo ?? '/')

function back(event: MouseEvent) {
  if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
  event.preventDefault()
  return goBack()
}
</script>
<template>
  <header :class="['page-header', { 'back-only': !title }]">
    <div class="row">
      <a
        v-if="backTo"
        :href="destination"
        class="icon-button back-link"
        aria-label="返回上一页"
        @click="back"
      >
        <AppIcon name="chevronLeft" :size="20" />
      </a>
      <h1 v-if="title"><ChatMessageContent inline :content="title" /></h1>
      <slot />
    </div>
    <p v-if="subtitle" class="header-subtitle">{{ subtitle }}</p>
  </header>
</template>
<style scoped>
.page-header {
  margin-bottom: var(--space-4);
}
.back-only {
  margin-bottom: 0;
}
.back-link {
  margin-left: -12px;
  flex-shrink: 0;
}
h1 {
  min-width: 0;
  overflow-wrap: anywhere;
  font-size: 21px;
}
.header-subtitle {
  margin-top: 7px;
  font-size: 13px;
  line-height: 1.7;
  color: var(--color-muted);
}
</style>

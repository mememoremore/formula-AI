<script setup lang="ts">
import { libraryView } from '#shared/navigation'

const route = useRoute()

defineProps<{ filterable?: boolean; filtered?: boolean }>()
defineEmits<{ filter: [] }>()

const options = [
  { id: 'all', label: '全部' },
  { id: 'favorites', label: '收藏' },
  { id: 'recent', label: '最近识别' },
] as const
</script>
<template>
  <nav class="library-views" aria-label="公式库视图">
    <NuxtLink
      v-for="view in options"
      :key="view.id"
      :to="{
        path: '/library',
        query: {
          ...route.query,
          ...(view.id === 'recent' ? { category: undefined } : {}),
          view: view.id === 'all' ? undefined : view.id,
        },
      }"
      :aria-current="libraryView(route.query.view) === view.id ? 'page' : undefined"
    >
      {{ view.label }}
    </NuxtLink>
    <button
      v-if="filterable"
      class="filter-button"
      :class="{ filtered }"
      aria-label="筛选与管理分类"
      @click="$emit('filter')"
    >
      <AppIcon name="filter" :size="21" />
    </button>
  </nav>
</template>
<style scoped>
.library-views {
  display: flex;
  margin: 5px 0 8px;
  border-bottom: 1px solid var(--color-border);
}
a {
  position: relative;
  min-width: 0;
  padding: 8px 4px;
  text-align: center;
  display: flex;
  justify-content: center;
  align-items: center;
  flex: 1;
  min-height: 44px;
  font-size: 14px;
  color: var(--color-text-secondary);
}
.filter-button {
  display: grid;
  place-items: center;
  flex: 0 0 42px;
  height: 44px;
  margin-left: 8px;
  border: 0;
  border-radius: 14px;
  background: white;
  color: #66638d;
  box-shadow: 0 3px 14px #6257e507;
}
.filter-button.filtered {
  background: #e9e2ff;
  color: var(--color-primary);
}
a[aria-current='page'] {
  color: var(--color-primary);
  font-weight: 600;
}
a[aria-current='page']::after {
  content: '';
  position: absolute;
  inset: auto 0 -1px;
  width: 22px;
  height: 3px;
  margin-inline: auto;
  border-radius: var(--radius-pill);
  background: currentColor;
}
</style>

<script setup lang="ts">
withDefaults(
  defineProps<{
    title: string
    description: string
    icon: 'pencil' | 'book' | 'notes' | 'review' | 'tasks' | 'trash' | 'share'
    knowledge?: boolean
  }>(),
  { knowledge: false },
)
</script>
<template>
  <header class="learning-space-hero">
    <div>
      <p class="space-eyebrow">墨析 · {{ knowledge ? '知识关联' : '学习空间' }}</p>
      <h1>{{ title }}</h1>
      <p class="space-description">{{ description }}</p>
    </div>
    <span class="space-emblem" aria-hidden="true">
      <AppIcon :name="knowledge ? 'graph' : icon" :size="28" />
    </span>
  </header>
</template>
<style scoped>
.learning-space-hero {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 64px;
  gap: 20px;
  align-items: center;
  padding: 6px 2px 20px;
}
.space-eyebrow {
  color: #a69aba;
  font-size: 11px;
  letter-spacing: 1.5px;
  font-weight: 600;
  margin: 0 0 10px;
}
h1 {
  font-size: 25px;
  line-height: 1.4;
  margin: 0 0 10px;
  color: #29283c;
}
.space-description {
  color: #9892aa;
  font-size: 14px;
  line-height: 1.8;
  margin: 0;
}
.space-emblem {
  display: grid;
  place-items: center;
  width: 60px;
  height: 60px;
  border: 1px solid white;
  border-radius: 20px;
  background: linear-gradient(135deg, #ede6ff, #f5efff);
  color: #6c59e9;
  transform: rotate(6deg);
}
.space-emblem :deep(svg) {
  transform: rotate(-6deg);
}
</style>

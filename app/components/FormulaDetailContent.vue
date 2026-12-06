<script setup lang="ts">
defineProps<{
  title: string
  latex: string
  badge?: string
  needsName?: boolean
  deletable?: boolean
  repairable?: boolean
}>()

const emit = defineEmits<{ edit: []; remove: []; repair: [] }>()
</script>
<template>
  <article class="formula-detail">
    <header class="detail-title">
      <div class="detail-title-row">
        <div class="detail-heading">
          <h2>{{ title }}</h2>
          <button
            v-if="needsName"
            type="button"
            class="text-button"
            aria-label="命名公式"
            @click="emit('edit')"
          >
            <AppIcon name="pencil" :size="15" />
            命名
          </button>
        </div>
        <button
          v-if="deletable"
          type="button"
          class="delete-icon"
          aria-label="删除公式"
          title="移入回收站"
          @click="emit('remove')"
        >
          <AppIcon name="trash" :size="19" />
        </button>
      </div>
      <div v-if="badge" class="detail-meta">
        <span v-if="badge" class="detail-badge">{{ badge }}</span>
      </div>
      <slot name="organization" />
    </header>
    <section class="detail-reading" aria-label="公式预览">
      <div class="paper-preview detail-paper">
        <MathFormula :latex="latex" tabindex="0" role="group" aria-label="数学公式，可横向滚动" />
      </div>
    </section>
    <section class="detail-tools" aria-label="公式操作">
      <div class="detail-toolbar">
        <button
          class="button button-white"
          :disabled="!repairable"
          :title="repairable ? undefined : '该公式没有可用于纠错的原图'"
          @click="emit('repair')"
        >
          <AppIcon name="rotate" :size="16" />
          纠错
        </button>
        <button class="button button-white" @click="emit('edit')">
          <AppIcon name="pencil" :size="16" />
          编辑公式
        </button>
        <FormulaCopyAction :formulas="[latex]" label="复制" />
        <div class="detail-actions"><slot name="actions" /></div>
      </div>
      <div v-if="$slots.note" class="info-note detail-note"><slot name="note" /></div>
    </section>
    <slot name="primary" />
  </article>
</template>
<style scoped>
.formula-detail,
.detail-reading,
.detail-tools {
  min-width: 0;
}
.detail-title {
  margin-bottom: 6px;
}
.detail-title h2 {
  font-size: 24px;
  line-height: 1.45;
  overflow-wrap: anywhere;
  letter-spacing: -0.6px;
}
.detail-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  margin-top: 4px;
}
.detail-badge {
  font-size: 12px;
  color: var(--color-text-secondary);
}
.detail-paper {
  display: grid;
  place-items: center;
  box-sizing: border-box;
  min-height: 100px;
  padding: 10px;
  min-width: 0;
}
.detail-tools {
  margin-top: 9px;
}
.detail-note {
  margin-top: 20px;
  line-height: 1.9;
  color: var(--color-text-secondary);
}
@media (min-width: 900px) {
  .detail-paper {
    min-height: 132px;
  }
}
.detail-heading {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 12px;
  justify-content: space-between;
}
.detail-heading h2 {
  min-width: 0;
}
.detail-heading > button {
  flex-shrink: 0;
}
.detail-toolbar {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 5px;
  align-items: stretch;
}
.detail-toolbar > *,
.detail-actions {
  min-width: 0;
  margin: 0;
}
.detail-toolbar > .button,
.detail-toolbar > :deep(.formula-copy-action > .text-button),
.detail-actions > :deep(.export-trigger) {
  min-height: 36px;
  width: 100%;
  padding: 5px 4px;
  gap: 4px;
  font-size: 12px;
  border: 1px solid var(--color-border);
  background: var(--color-surface);
  border-radius: 9px;
  color: var(--color-text);
  margin: 0;
  white-space: nowrap;
}
@media (max-width: 480px) {
  .detail-toolbar {
    gap: 4px;
  }
  .detail-toolbar > .button,
  .detail-toolbar > :deep(.formula-copy-action > .text-button),
  .detail-actions > :deep(.export-trigger) {
    font-size: 11px;
    padding-inline: 2px;
    gap: 2px;
  }
  .detail-toolbar :deep(.app-icon) {
    flex: none;
    width: 12px;
    height: 12px;
  }
}
.detail-toolbar > :has(.copy-fallback) {
  grid-column: 1 / -1;
}
.detail-note {
  font-size: 12px;
  margin-top: 8px;
}
.detail-title-row {
  display: flex;
  align-items: center;
  gap: 8px;
}
.delete-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: 44px;
  height: 44px;
  padding: 0;
  border: 0;
  border-radius: 12px;
  background: transparent;
  color: #b45a68;
}
.delete-icon:hover {
  color: var(--color-danger);
  background: var(--color-danger-soft);
}
</style>

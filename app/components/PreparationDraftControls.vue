<script setup lang="ts">
import { ref } from 'vue'
import type { usePreparationDraft } from '~/composables/usePreparationDraft'

const props = defineProps<{
  controller: ReturnType<typeof usePreparationDraft>
  disabled?: boolean
  canSave: boolean
  hasCurrent: boolean
  restoreBlocked?: boolean
}>()
const { busy, hasSaved, feedback, canRestore, otherPage } = props.controller
const confirmation = ref<'save' | 'restore' | 'discard'>()

function request(action: 'save' | 'restore' | 'discard') {
  if (
    (action === 'save' && hasSaved.value) ||
    (action === 'restore' && props.hasCurrent) ||
    action === 'discard'
  )
    confirmation.value = action
  else run(action)
}

function run(action: 'save' | 'restore' | 'discard') {
  confirmation.value = undefined
  if (action === 'save') void props.controller.save()
  else if (action === 'restore') props.controller.restore()
  else void props.controller.discard()
}
</script>
<template>
  <section
    v-if="hasCurrent || hasSaved || feedback"
    class="preparation-draft"
    aria-label="本机准备草稿"
  >
    <p>本机草稿保留 7 天。</p>
    <div class="draft-actions">
      <button
        type="button"
        class="text-button"
        :disabled="disabled || busy || !canSave"
        @click="request('save')"
      >
        保存本机草稿
      </button>
      <button
        v-if="hasSaved && canRestore"
        type="button"
        class="text-button"
        :disabled="disabled || busy || restoreBlocked"
        @click="request('restore')"
      >
        恢复草稿
      </button>
      <NuxtLink v-if="otherPage" :to="otherPage" class="text-button">前往草稿对应页面</NuxtLink>
      <button
        v-if="hasSaved"
        type="button"
        class="text-button"
        :disabled="disabled || busy"
        @click="request('discard')"
      >
        丢弃草稿
      </button>
    </div>
    <div v-if="confirmation" class="draft-confirm" role="group" aria-label="确认草稿操作">
      <p>
        {{
          confirmation === 'save'
            ? '保存将覆盖此账号已有草稿。'
            : confirmation === 'restore'
              ? '恢复将替换当前准备内容，不会自动上传或识别。'
              : '只删除本机草稿，已提交的任务和当前页面内容不变。'
        }}
      </p>
      <button
        type="button"
        class="text-button"
        :disabled="disabled || busy"
        @click="run(confirmation)"
      >
        {{
          confirmation === 'save'
            ? '确认覆盖草稿'
            : confirmation === 'restore'
              ? '确认恢复草稿'
              : '确认丢弃草稿'
        }}
      </button>
      <button type="button" class="text-button" :disabled="busy" @click="confirmation = undefined">
        取消
      </button>
    </div>
    <p v-if="busy" role="status">正在处理本机草稿…</p>
    <p v-if="feedback" role="status">{{ feedback }}</p>
  </section>
</template>
<style scoped>
.preparation-draft {
  padding: 16px;
  border: 1px solid var(--color-border);
  border-radius: 14px;
  margin-top: 16px;
}
.preparation-draft p {
  font-size: 12px;
  line-height: 1.8;
  color: var(--color-text-secondary);
}
.draft-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 12px;
}
.draft-actions button,
.draft-confirm button {
  min-height: 44px;
}
.draft-confirm {
  margin-top: 8px;
  padding-top: 8px;
  border-top: 1px solid var(--color-border);
}
</style>

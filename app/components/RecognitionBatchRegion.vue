<script setup lang="ts">
import type { RecognitionBatchRegion } from '#shared/types/recognition-batch'

const props = defineProps<{
  region: RecognitionBatchRegion
  retryAllowed: boolean
  sourceLabel?: string
  busy: boolean
}>()
const emit = defineEmits<{ retry: [] }>()
const labels = {
  WAITING: '等待处理',
  PREPARING: '正在准备图片',
  ACTIVE: '正在识别',
  COMPLETED: '识别完成',
  FAILED: '识别失败',
  SKIPPED: '尚未处理',
}
</script>

<template>
  <article class="card batch-region">
    <header>
      <h2>
        <span v-if="sourceLabel">{{ sourceLabel }} ·</span>
        公式 {{ props.region.position + 1 }}
      </h2>
      <span :class="{ failed: region.status === 'FAILED' }">{{ labels[region.status] }}</span>
    </header>
    <img
      v-if="region.cropFileId"
      :src="'/api/account/files/' + region.cropFileId + '/content'"
      :alt="'公式' + (region.position + 1) + '的实际识别输入'"
      class="input-crop"
      loading="lazy"
    />
    <p v-if="region.replaced" class="missing-note">已更换识别输入</p>
    <MathFormula v-if="region.latex" :latex="region.latex" />
    <p v-if="region.errorMessage" class="error-text">{{ region.errorMessage }}</p>
    <NuxtLink v-if="region.formulaId" class="text-button" :to="'/formulas/' + region.formulaId">
      查看与编辑公式
    </NuxtLink>
    <p v-else-if="region.status === 'COMPLETED'" class="missing-note">
      识别已完成，公式记录当前不可用。
    </p>
    <button
      v-if="retryAllowed && region.status === 'FAILED'"
      class="button button-white"
      :disabled="busy"
      @click="emit('retry')"
    >
      重试这个公式
    </button>
    <slot name="replacement" />
  </article>
</template>

<style scoped>
.batch-region {
  min-width: 0;
  padding: 20px;
  display: grid;
  gap: 12px;
}
.batch-region header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.batch-region h2 {
  font-size: 17px;
}
.batch-region header span,
.missing-note {
  font-size: 12px;
  color: var(--color-text-secondary);
}
.batch-region header .failed {
  color: var(--color-error, #b42318);
}
.input-crop {
  display: block;
  max-width: 100%;
  max-height: 180px;
  object-fit: contain;
  width: auto;
  margin-inline: auto;
  border: 1px solid var(--color-border);
  border-radius: 8px;
}
.batch-region p {
  line-height: 1.8;
  overflow-wrap: anywhere;
}
</style>

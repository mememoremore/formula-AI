<script setup lang="ts">
import type { RecognitionRegion } from '#shared/schemas/recognition-batch'
import { restoredDraftFile } from '~/utils/preparation-draft'
import { usePreparationDraft } from '~/composables/usePreparationDraft'
import { useRecognitionBatchSubmission } from '~/composables/useRecognitionBatchSubmission'

const props = defineProps<{ ownerId: string }>()
const owner = computed(() => props.ownerId)
const flow = useRecognitionBatchSubmission(owner)
const { image, receipt, pending, ready, error, uploadUncertain, locked, acceptedId } = flow
const regions = ref<RecognitionRegion[]>([])
const mode = ref<'handwritten' | 'printed'>('handwritten')
const fileInput = ref<HTMLInputElement>()
const restoredRegions = ref<RecognitionRegion[]>()

watch(
  [owner, () => image.value?.id],
  () => {
    if (image.value && restoredRegions.value) {
      regions.value = restoredRegions.value
      restoredRegions.value = undefined
    } else regions.value = []
    if (!owner.value) restoredRegions.value = undefined
  },
  { flush: 'sync' },
)

const preparationDraft = usePreparationDraft(
  owner,
  'single',
  () => {
    const source = flow.source.value

    if (!source) throw new Error('请先选择一张原图。')
    return {
      kind: 'single',
      mode: mode.value,
      processing: 'multiple',
      items: [
        {
          id: source.key,
          key: source.key,
          file: source.file,
          name: source.file.name,
          lastModified: source.file.lastModified,
          regions: (restoredRegions.value ?? regions.value).map((region) => ({ ...region })),
          uncertain: uploadUncertain.value,
        },
      ],
    }
  },
  (draft) => {
    const item = draft.items[0]!

    if (!flow.restorePreparation(restoredDraftFile(item), item.key, item.uncertain))
      throw new Error('请先确认当前上传或提交结果，再恢复草稿。')
    mode.value = draft.mode
    restoredRegions.value = item.regions.map((region) => ({ ...region }))
  },
)

async function choose(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]

  input.value = ''
  if (file) {
    restoredRegions.value = undefined
    await flow.upload(file)
  }
}

function beforeUnload(event: BeforeUnloadEvent) {
  if (!regions.value.length && !pending.value && !receipt.value) return
  event.preventDefault()
  event.returnValue = ''
}

onMounted(() => window.addEventListener('beforeunload', beforeUnload))
onScopeDispose(() => {
  if (import.meta.client) window.removeEventListener('beforeunload', beforeUnload)
})
</script>

<template>
  <div>
    <section class="batch-prepare">
      <input
        ref="fileInput"
        class="sr-only"
        type="file"
        accept="image/jpeg,image/png"
        aria-label="选择多公式图片"
        :disabled="locked"
        @change="choose"
      />
      <template v-if="!receipt && !image">
        <UploadImageCard
          :preview="null"
          :checking="pending"
          :disabled="locked"
          source="image"
          selection-label="选择一张图片"
          hide-tip
          @choose="fileInput?.click()"
        />
      </template>
      <template v-if="receipt">
        <h2>确认上次批次提交</h2>
        <p>已保留{{ receipt.regions.length }}个区域的提交信息，确认后继续查看原批次。</p>
      </template>
      <template v-else>
        <button
          v-if="image"
          class="button button-white button-block"
          :disabled="locked"
          @click="fileInput?.click()"
        >
          更换图片
        </button>
        <button
          v-if="uploadUncertain"
          class="button button-white button-block"
          :disabled="pending"
          @click="flow.confirmUpload()"
        >
          重新确认原图片上传
        </button>
        <button
          v-if="flow.source.value && !image && !uploadUncertain"
          class="button button-white button-block"
          :disabled="pending"
          @click="flow.confirmUpload()"
        >
          上传草稿原图
        </button>
        <FormulaRegionEditor
          v-if="image"
          v-model="regions"
          :file-id="image.id"
          :src="'/api/account/files/' + image.id + '/content'"
          :width="image.width"
          :height="image.height"
          :disabled="locked"
        />
        <fieldset class="mode-options" :disabled="locked">
          <legend>识别模式</legend>
          <label :class="{ selected: mode === 'handwritten' }">
            <input v-model="mode" type="radio" value="handwritten" />
            手写公式
          </label>
          <label :class="{ selected: mode === 'printed' }">
            <input v-model="mode" type="radio" value="printed" />
            印刷公式
          </label>
        </fieldset>
        <p v-if="regions.length" class="count-note">
          已选{{ regions.length }}个公式。每接受一个识别任务使用一次额度。
        </p>
      </template>
      <p v-if="error" class="error-text" role="alert">{{ error }}</p>
      <p v-if="pending" role="status">{{ image || receipt ? '正在确认批次…' : '正在上传图片…' }}</p>
      <button
        class="button button-primary button-block"
        :disabled="pending || !owner || !ready || (!receipt && (!regions.length || locked))"
        @click="flow.submit(mode, regions)"
      >
        {{ receipt ? '确认原批次' : '开始识别' }}
      </button>
      <NuxtLink v-if="acceptedId" :to="'/recognition-batches/' + acceptedId" class="text-button">
        打开已建立的批次
      </NuxtLink>
    </section>
    <PreparationDraftControls
      v-if="owner"
      :controller="preparationDraft"
      :disabled="pending || !!receipt || !!acceptedId || !ready"
      :can-save="!!flow.source.value"
      :has-current="!!flow.source.value"
      :restore-blocked="uploadUncertain"
    />
  </div>
</template>

<style scoped>
.batch-prepare {
  display: grid;
  gap: 12px;
  min-width: 0;
}
.batch-prepare h2 {
  font-size: 20px;
}
.batch-prepare p {
  line-height: 1.8;
}
.mode-options {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
  min-width: 0;
  border: 0;
  padding: 0;
  margin: 0;
}
.mode-options legend {
  font-size: 14px;
  font-weight: 600;
  margin-bottom: 8px;
}
.mode-options label {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  min-height: 44px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-control);
  background: var(--color-surface);
  font-size: 13px;
  cursor: pointer;
}
.mode-options label.selected {
  border-color: var(--color-primary);
  background: var(--color-primary-soft);
  color: var(--color-primary);
}
.mode-options input {
  accent-color: var(--color-primary);
}
.count-note {
  font-size: 13px;
  color: var(--color-text-secondary);
}
</style>

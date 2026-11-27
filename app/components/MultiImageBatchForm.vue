<script setup lang="ts">
import { regionFits } from '#shared/recognition-regions'
import type { MultiImageBatchInput } from '#shared/schemas/recognition-batch'
import { useBatchImageUploads } from '~/composables/useBatchImageUploads'
import { usePreparationDraft } from '~/composables/usePreparationDraft'
import { useMultiImageBatchSubmission } from '~/composables/useMultiImageBatchSubmission'

const props = defineProps<{ ownerId: string }>()
const owner = computed(() => props.ownerId)
const uploads = useBatchImageUploads(owner),
  flow = useMultiImageBatchSubmission(owner)
const { items, pending: uploading } = uploads
const { receipt, pending, ready, error, acceptedId } = flow
const selected = ref(''),
  processing = ref<'single' | 'multiple'>('single'),
  mode = ref<'handwritten' | 'printed'>('handwritten')
const input = ref<HTMLInputElement>()
const locked = computed(
  () => uploading.value || pending.value || !!receipt.value || !!acceptedId.value,
)
const active = computed(
  () => items.value.find((item) => item.id === selected.value) ?? items.value[0],
)
const total = computed(() =>
  processing.value === 'single'
    ? items.value.length
    : items.value.reduce((sum, item) => sum + item.regions.length, 0),
)
const canSubmit = computed(
  () =>
    ready.value &&
    owner.value &&
    !locked.value &&
    uploads.complete.value &&
    (processing.value === 'single' ||
      items.value.every(
        (item) =>
          item.regions.length > 0 &&
          item.regions.every((region) => regionFits(region, item.image!.width, item.image!.height)),
      )),
)

async function choose(event: Event) {
  const field = event.target as HTMLInputElement

  const added = uploads.add(Array.from(field.files ?? []))

  field.value = ''
  if (added) await uploads.uploadRemaining()
}

const preparationDraft = usePreparationDraft(
  owner,
  'multi',
  () => ({
    kind: 'multi',
    mode: mode.value,
    processing: processing.value,
    items: items.value.map((item) => ({
      id: item.id,
      key: item.key,
      file: item.file,
      name: item.file.name,
      lastModified: item.file.lastModified,
      regions: item.regions.map((region) => ({ ...region })),
      uncertain: item.status === 'uncertain',
    })),
  }),
  (draft) => {
    if (locked.value || !uploads.restorePreparation(draft.items))
      throw new Error('请先确认当前上传结果，再恢复草稿。')
    mode.value = draft.mode
    processing.value = draft.processing
    selected.value = draft.items[0]!.id
  },
)

function submit() {
  if (receipt.value) return flow.submit()
  if (!canSubmit.value) return

  const base = { requestKey: crypto.randomUUID(), mode: mode.value }
  const body: MultiImageBatchInput =
    processing.value === 'single'
      ? {
          ...base,
          processing: 'single',
          images: items.value.map((item) => ({ fileId: item.image!.id })),
        }
      : {
          ...base,
          processing: 'multiple',
          images: items.value.map((item) => ({ fileId: item.image!.id, regions: item.regions })),
        }

  return flow.submit(body)
}

function leaving(event: BeforeUnloadEvent) {
  if (!items.value.length && !receipt.value) return
  event.preventDefault()
  event.returnValue = ''
}

onMounted(() => window.addEventListener('beforeunload', leaving))
onScopeDispose(() => {
  if (import.meta.client) window.removeEventListener('beforeunload', leaving)
})
</script>
<template>
  <div>
    <section class="prepare">
      <template v-if="receipt">
        <h2>确认上次多图提交</h2>
        <p>已保留{{ receipt.images.length }}张图片的原请求，确认后查看同一批次。</p>
      </template>
      <template v-else-if="!acceptedId">
        <input
          ref="input"
          type="file"
          multiple
          accept="image/jpeg,image/png"
          class="sr-only"
          aria-label="选择批量图片"
          :disabled="locked || !ready"
          @change="choose"
        />
        <UploadImageCard
          v-if="!items.length"
          :preview="null"
          :checking="uploading"
          :disabled="locked || !ready"
          source="image"
          selection-label="选择多张图片"
          selection-hint="JPG / PNG · 最多 10 张"
          hide-tip
          @choose="input?.click()"
        />
        <button
          v-else
          class="button button-white button-block"
          :disabled="locked || !ready || items.length >= 10"
          @click="input?.click()"
        >
          添加图片（{{ items.length }}/10）
        </button>
        <p v-if="uploads.error.value" class="error-text" role="alert">{{ uploads.error.value }}</p>
        <ol class="images">
          <li
            v-for="(item, index) in items"
            :key="item.id"
            :class="{ selected: active?.id === item.id }"
          >
            <button class="image-select" :disabled="locked" @click="selected = item.id">
              {{ index + 1 }}. {{ item.file.name }}
            </button>
            <span>
              {{
                {
                  selected: '等待上传',
                  uploading: '正在上传',
                  ready: '已上传',
                  error: '上传失败',
                  uncertain: '待确认',
                }[item.status]
              }}
            </span>
            <div class="actions">
              <button
                :disabled="locked || index === 0"
                :aria-label="'上移图片' + (index + 1)"
                @click="uploads.reorder(item.id, -1)"
              >
                上移
              </button>
              <button
                :disabled="locked || index === items.length - 1"
                :aria-label="'下移图片' + (index + 1)"
                @click="uploads.reorder(item.id, 1)"
              >
                下移
              </button>
              <button
                :disabled="locked || item.status === 'uncertain'"
                :aria-label="'移除图片' + (index + 1)"
                @click="uploads.remove(item.id)"
              >
                移除
              </button>
            </div>
            <p v-if="item.error" class="error-text" role="alert">{{ item.error }}</p>
          </li>
        </ol>
        <button
          v-if="items.some((item) => !item.image)"
          class="button button-white"
          :disabled="locked"
          @click="uploads.uploadRemaining()"
        >
          继续上传或确认原上传
        </button>
        <fieldset :disabled="locked">
          <legend>处理方式</legend>
          <label>
            <input v-model="processing" type="radio" value="single" />
            每图一个公式
          </label>
          <label>
            <input v-model="processing" type="radio" value="multiple" />
            每图框选多个公式
          </label>
        </fieldset>
        <template v-if="active?.image">
          <h2>图片 {{ items.indexOf(active) + 1 }}：{{ active.image.name }}</h2>
          <FormulaRegionEditor
            v-if="processing === 'multiple'"
            :key="active.id"
            :file-id="active.image.id"
            :src="'/api/account/files/' + active.image.id + '/content'"
            :width="active.image.width"
            :height="active.image.height"
            :model-value="active.regions"
            :disabled="locked"
            @update:model-value="uploads.patch(active.id, { regions: $event })"
          />
          <img
            v-else
            :src="'/api/account/files/' + active.image.id + '/content'"
            class="preview"
            alt="当前待识别图片"
          />
        </template>
        <fieldset :disabled="locked">
          <legend>识别模式</legend>
          <label>
            <input v-model="mode" type="radio" value="handwritten" />
            手写公式
          </label>
          <label>
            <input v-model="mode" type="radio" value="printed" />
            印刷公式
          </label>
        </fieldset>
        <p>共{{ items.length }}张图片，{{ total }}个公式。接受一个识别任务使用一次额度。</p>
      </template>
      <p v-if="uploading" role="status">正在依次上传图片…</p>
      <p v-if="error" class="error-text" role="alert">{{ error }}</p>
      <button
        v-if="!acceptedId"
        class="button button-primary button-block"
        :disabled="pending || uploading || (!receipt && !canSubmit)"
        @click="submit"
      >
        {{ receipt ? '确认原批次' : '开始批量识别' }}
      </button>
      <NuxtLink
        v-if="acceptedId"
        :to="'/recognition-batches/' + acceptedId"
        class="button button-primary"
      >
        查看已建立批次
      </NuxtLink>
    </section>
    <PreparationDraftControls
      v-if="owner"
      :controller="preparationDraft"
      :disabled="locked || !ready"
      :can-save="items.length > 0"
      :has-current="items.length > 0"
      :restore-blocked="items.some((item) => item.status === 'uncertain')"
    />
  </div>
</template>
<style scoped>
.prepare {
  display: grid;
  gap: 12px;
  min-width: 0;
}
h2 {
  font-size: 17px;
  overflow-wrap: anywhere;
}
p {
  line-height: 1.8;
  font-size: 13px;
}
.images {
  list-style: none;
  padding: 0;
  margin: 0;
  display: grid;
  gap: 8px;
}
.images li {
  padding: 12px;
  border: 1px solid var(--color-border);
  border-radius: 12px;
  min-width: 0;
  font-size: 12px;
}
.images li.selected {
  background: var(--color-primary-soft);
}
.image-select {
  text-align: left;
  overflow-wrap: anywhere;
  min-height: 44px;
  width: 100%;
  background: transparent;
  border: 0;
}
.actions {
  display: flex;
  gap: 12px;
  flex-wrap: wrap;
}
.actions button {
  min-height: 44px;
  background: transparent;
  border: 0;
  color: var(--color-primary);
}
fieldset {
  border: 0;
  padding: 0;
  margin: 0;
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
}
legend {
  font-size: 14px;
  font-weight: 600;
  margin-bottom: 8px;
}
label {
  display: flex;
  align-items: center;
  gap: 6px;
  min-height: 44px;
  font-size: 13px;
}
.preview {
  max-width: 100%;
  max-height: 55vh;
  object-fit: contain;
  margin: auto;
  display: block;
}
</style>

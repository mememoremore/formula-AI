<script setup lang="ts">
import { IMAGE_UPLOAD_HINT } from '#shared/image-upload'
import { useBatchImageUploads } from '~/composables/useBatchImageUploads'

const props = defineProps<{ ownerId: string | undefined; position: number; disabled: boolean }>()
const emit = defineEmits<{ replace: [fileId: string] }>()
const owner = computed(() => props.ownerId)
const uploads = useBatchImageUploads(owner)
const input = ref<HTMLInputElement>()
const cropping = shallowRef<File>()
const item = computed(() => uploads.items.value[0])
const locked = computed(
  () => props.disabled || uploads.pending.value || item.value?.status === 'uncertain',
)

watch(owner, () => {
  cropping.value = undefined
})

async function choose(event: Event) {
  const field = event.target as HTMLInputElement
  const file = field.files?.[0]

  field.value = ''
  if (!file || locked.value) return
  if (item.value) uploads.remove(item.value.id)
  if (uploads.add([file])) await uploads.uploadRemaining()
}

async function cropped(file: File) {
  cropping.value = undefined
  if (item.value) uploads.remove(item.value.id)
  if (uploads.add([file])) await uploads.uploadRemaining()
}
</script>
<template>
  <details class="replace-input">
    <summary>更换图片并重试</summary>
    <p>只替换这个失败项，原输入与其他结果会保留。</p>
    <input
      ref="input"
      type="file"
      class="sr-only"
      accept="image/jpeg,image/png"
      :aria-label="'选择公式' + (position + 1) + '的替换图片'"
      :disabled="locked"
      @change="choose"
    />
    <button class="button button-white" :disabled="locked" @click="input?.click()">
      选择替换图片
    </button>
    <p class="upload-hint">{{ IMAGE_UPLOAD_HINT }}</p>
    <p v-if="uploads.error.value || item?.error" class="error-text" role="alert">
      {{ uploads.error.value || item?.error }}
    </p>
    <p v-if="uploads.pending.value" role="status">正在上传新图片…</p>
    <button
      v-if="item && !item.image"
      class="text-button"
      :disabled="disabled || uploads.pending.value"
      @click="uploads.uploadRemaining()"
    >
      确认新图片上传
    </button>
    <template v-if="item?.image">
      <img
        class="replacement-preview"
        :src="'/api/account/files/' + item.image.id + '/content'"
        alt="新的识别输入"
      />
      <button class="text-button" :disabled="locked" @click="cropping = item.file">
        裁剪新图片
      </button>
      <button
        class="button button-primary"
        :disabled="locked"
        @click="emit('replace', item.image.id)"
      >
        更换并重试
      </button>
    </template>
    <FormulaImageCropper
      v-if="cropping"
      :file="cropping"
      @close="cropping = undefined"
      @selected="cropped"
    />
  </details>
</template>
<style scoped>
.replace-input {
  border-top: 1px solid var(--color-border);
  padding-top: 8px;
  min-width: 0;
}
summary {
  min-height: 44px;
  display: flex;
  align-items: center;
  color: var(--color-primary);
  cursor: pointer;
  font-size: 13px;
}
p {
  font-size: 12px;
  line-height: 1.8;
  margin-bottom: 12px;
}
.replacement-preview {
  display: block;
  max-width: 100%;
  max-height: 180px;
  object-fit: contain;
  margin: 12px auto;
  border: 1px solid var(--color-border);
  border-radius: 8px;
}
</style>

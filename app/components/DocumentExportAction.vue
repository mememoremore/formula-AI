<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useDocumentExport, type DocumentTarget } from '~/composables/useDocumentExport'
import { useDocumentImport } from '~/composables/useDocumentImport'
import type { DocumentOptions } from './DocumentExportOptions.vue'

const props = defineProps<{
  targets?: DocumentTarget[]
  formulaIds?: string[]
  disabled?: boolean
  label?: string
  initialMode?: DocumentOptions['mode']
  formulaOnly?: boolean
  initialTitle?: string
  filled?: boolean
}>()
const flow = useDocumentExport()
const { owner, selection, busy, pending, accepted, feedback, recoveryBlocked } = flow
const imported = useDocumentImport(owner)
const {
  file,
  imported: inputDocument,
  pending: uploadPending,
  busy: uploading,
  feedback: uploadFeedback,
} = imported
const open = ref(false)
const append = ref(false)
const options = ref<DocumentOptions>({
  title:
    props.initialTitle || (props.initialMode === 'study' ? '我的公式学习清单' : '我的公式文档'),
  mode: props.initialMode ?? 'formulas',
  format: 'editable',
  sections: {
    notes: true,
    conditions: true,
    mastery: true,
    questions: true,
    explanation: false,
    image: false,
  },
})
const count = computed(() => props.targets?.length || props.formulaIds?.length || 0)
const locked = computed(
  () => busy.value || uploading.value || !!pending.value || uploadPending.value,
)
const changed = computed(
  () => options.value.mode === 'study' && selection.value.some((item) => item.contentChanged),
)
const submitDisabled = computed(
  () =>
    busy.value ||
    uploading.value ||
    recoveryBlocked.value ||
    (!pending.value &&
      (!selection.value.length ||
        !options.value.title.trim() ||
        changed.value ||
        (append.value && !inputDocument.value))),
)

watch(
  uploadPending,
  (value) => {
    if (value) append.value = true
  },
  { immediate: true },
)

watch(
  owner,
  () => {
    open.value = false
    append.value = false
  },
  { flush: 'sync' },
)
watch(
  () => JSON.stringify([props.targets, props.formulaIds]),
  () => {
    if (!pending.value) {
      open.value = false
      flow.invalidateSelection()
    }
  },
)

async function show() {
  if (props.disabled || busy.value || uploading.value) return
  open.value = true
  if (pending.value || recoveryBlocked.value) return
  await flow.prepare(props.targets ?? [], props.formulaIds ?? [])
}

function choose(event: Event) {
  const input = event.target as HTMLInputElement

  imported.choose(input.files?.[0])
  input.value = ''
}

async function submit() {
  if (submitDisabled.value) return
  await flow.submit({
    ...options.value,
    ...(append.value && inputDocument.value ? { inputDocxId: inputDocument.value.id } : {}),
  })
}
</script>
<template>
  <button
    type="button"
    class="text-button"
    :class="{ 'button button-secondary': filled }"
    :disabled="disabled || busy || !owner || (!pending && (!count || count > 20))"
    @click="show"
  >
    <AppIcon v-if="formulaOnly" name="download" :size="16" />
    {{ pending ? '确认上次文档导出' : label || '导出文档' }}
  </button>
  <AppModal :open="open" title="导出文档" @close="!busy && !uploading && (open = false)">
    <div
      class="stack document-form"
      :class="{ 'compact-export': initialMode === 'study' }"
      :aria-busy="busy || uploading"
    >
      <p v-if="!formulaOnly" class="info-note">仅导出已保存内容 · 1次导出额度</p>
      <p v-if="flow.preparing.value" role="status">正在核对所选公式…</p>
      <template v-if="!pending && selection.length">
        <DocumentExportSelection :items="selection" :disabled="locked" @move="flow.move" />
        <fieldset v-if="formulaOnly" class="formula-format-options" :disabled="locked">
          <legend>选择公式导出形式</legend>
          <label>
            <input v-model="options.format" type="radio" value="image" />
            图片公式
          </label>
          <label>
            <input v-model="options.format" type="radio" value="editable" />
            可编辑公式
          </label>
        </fieldset>
        <DocumentExportOptions
          v-else
          v-model="options"
          :disabled="locked"
          :compact="initialMode === 'study'"
        />
        <div v-if="changed" class="error-text" role="alert">
          部分公式已更新，请先核对并保存学习资料：
          <NuxtLink
            v-for="item in selection.filter((value) => value.contentChanged)"
            :key="item.id"
            :to="'/formulas/' + item.id + '#learning'"
          >
            {{ item.title }}
          </NuxtLink>
        </div>
        <label class="append-toggle">
          <input v-model="append" type="checkbox" :disabled="locked" />
          追加到已有 Word
        </label>
        <section v-if="append" class="stack" aria-label="已有Word文档">
          <p class="info-note">
            选择不超过5MiB的DOCX。内容将追加到末尾，下载为新文件，原文件保留。
          </p>
          <label>
            选择DOCX文件
            <input
              type="file"
              accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
              :disabled="busy || uploading || !!pending || (uploadPending && !!file)"
              @change="choose"
            />
          </label>
          <p v-if="file">{{ file.name }}</p>
          <button
            v-if="file && !inputDocument"
            type="button"
            class="button button-white"
            :disabled="uploading || busy"
            @click="imported.upload"
          >
            {{ uploadPending ? '确认原上传' : '上传文档' }}
          </button>
          <p v-if="inputDocument" role="status">原文档已准备好。</p>
          <p v-if="uploadFeedback" role="alert">{{ uploadFeedback }}</p>
        </section>
      </template>
      <button
        v-if="feedback && !pending && !accepted && !recoveryBlocked"
        type="button"
        class="text-button"
        :disabled="busy || uploading"
        @click="flow.prepare([], targets?.map((item) => item.id) ?? formulaIds ?? [])"
      >
        重新读取所选公式
      </button>
      <p v-if="pending" role="status">
        原请求：{{ pending.title }} · {{ pending.items.length }}条公式。
        上次请求回执待确认。将使用原来的顺序、选项和请求键，不重复创建或扣额。
      </p>
      <p v-if="feedback" role="status">{{ feedback }}</p>
      <div class="document-actions">
        <button
          v-if="!accepted && !recoveryBlocked"
          type="button"
          class="button button-primary"
          :disabled="submitDisabled"
          @click="submit"
        >
          {{ busy ? '正在提交…' : pending ? '确认原导出请求' : '生成Word文档' }}
        </button>
        <NuxtLink
          v-if="accepted"
          :to="'/document-exports/' + accepted.id"
          class="button button-primary"
        >
          查看文档任务
        </NuxtLink>
        <NuxtLink v-if="recoveryBlocked" to="/tasks" class="text-button">前往任务中心核对</NuxtLink>
      </div>
    </div>
  </AppModal>
</template>
<style scoped>
.document-form {
  gap: 16px;
  min-width: 0;
}
.formula-format-options {
  display: grid;
  gap: 10px;
  padding: 0;
  border: 0;
}
.formula-format-options legend {
  font-weight: 600;
  margin-bottom: 12px;
}
.formula-format-options label {
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: 48px;
  padding: 12px;
  border-radius: 12px;
  background: var(--color-primary-soft);
}
.formula-format-options input {
  accent-color: var(--color-primary);
}
.append-toggle {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 44px;
  font-size: 14px;
  line-height: 1.5;
}
input[type='file'] {
  display: block;
  max-width: 100%;
  margin-top: 8px;
}
.error-text a {
  display: block;
  min-height: 44px;
  overflow-wrap: anywhere;
}
button {
  min-height: 44px;
}
.document-actions {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 8px;
}
.document-form > .info-note:first-child {
  margin: -8px 0 0;
}
.document-actions > .button {
  width: 100%;
}
.document-actions > .text-button:last-child {
  order: -1;
}
.compact-export {
  gap: 8px;
}
.compact-export .append-toggle {
  gap: 6px;
  font-size: 13px;
}
.compact-export .info-note {
  font-size: 12px;
}
.compact-export .document-actions > .button {
  min-height: 44px;
  padding: 8px 14px;
  font-size: 13px;
}
</style>

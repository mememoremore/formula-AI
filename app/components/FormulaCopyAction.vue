<script setup lang="ts">
import { computed, onScopeDispose, ref, useId, watch } from 'vue'
import {
  formulaClipboardContent,
  copyFormulaText,
  copyFormulaPng,
  type FormulaCopyFormat,
} from '~/utils/formula-clipboard'
import { useAccountQueryOwner } from '~/composables/useAccountQueryOwner'
import { useAccountFetch } from '~/composables/useAccountFetch'
import { workspaceFeedback } from '~/utils/workspace-feedback'

const props = defineProps<{
  formulas: string[]
  quick?: boolean
  disabled?: boolean
  label?: string
}>()
const owner = useAccountQueryOwner()
const fetcher = useAccountFetch()
const { showToast } = useToast()
const toastScope = 'formula-copy-' + useId()
const { showToast: showCopyError } = useToast(toastScope)
const open = ref(false)
const busy = ref(false)
const manual = ref('')
const valid = computed(
  () =>
    props.formulas.length > 0 &&
    props.formulas.length <= 20 &&
    props.formulas.reduce((sum, value) => sum + value.length, 0) <= 20000,
)
let epoch = 0
let active: AbortController | undefined
const urls = new Set<string>()

watch(
  [owner, () => props.formulas.join('\n')],
  () => {
    epoch++
    active?.abort()
    open.value = false
    busy.value = false
    manual.value = ''
  },
  { flush: 'sync' },
)
onScopeDispose(() => {
  epoch++
  active?.abort()
  urls.forEach((url) => URL.revokeObjectURL(url))
})

async function png(formulas: string[], account: string, signal: AbortSignal) {
  return fetcher<Blob>('/api/account/math/image', {
    method: 'POST',
    body: { formulas },
    headers: { 'x-account-id': account },
    signal,
    retry: 0,
    timeout: 30000,
    responseType: 'blob',
  })
}

async function copy(format: FormulaCopyFormat, download = false) {
  if (busy.value || !valid.value || props.disabled) return

  const current = ++epoch
  const formulas = [...props.formulas]
  const account = owner.value

  active = new AbortController()

  const signal = active.signal

  busy.value = true
  manual.value = ''
  try {
    if (format === 'image') {
      if (!account) throw new Error('请先确认账号。')
      if (download) {
        const blob = await png(formulas, account, signal)

        if (current !== epoch || signal.aborted || owner.value !== account) return

        const url = URL.createObjectURL(blob)

        urls.add(url)

        const link = document.createElement('a')

        link.href = url
        link.download = '公式.png'
        link.click()
      } else await copyFormulaPng(() => png(formulas, account, signal))
    } else {
      const content = formulaClipboardContent(formulas)

      manual.value = content[format]
      await copyFormulaText(manual.value)
      if (current !== epoch) return
      manual.value = ''
    }
    if (current !== epoch || signal.aborted) return

    open.value = false
    showToast(download ? 'PNG 已开始下载。' : '内容已复制。')
  } catch (error) {
    if (current !== epoch || signal.aborted) return

    const message = download
      ? 'PNG 下载失败。'
      : format === 'image'
        ? '图片复制失败，请下载 PNG 后使用。'
        : '自动复制失败，请手动复制下方内容。'

    showCopyError(workspaceFeedback(error, message))
  } finally {
    if (current === epoch) busy.value = false
  }
}
</script>
<template>
  <div class="formula-copy-action">
    <TextCopyAction
      v-if="quick"
      :text="formulas.join('\n')"
      label="复制 LaTeX"
      success-message="LaTeX 已复制。"
    />
    <button
      type="button"
      class="text-button"
      :disabled="disabled || !valid || busy"
      @click="open = true"
    >
      {{ quick ? '更多复制格式' : (label ?? '复制所选公式') }}
    </button>
    <AppModal
      :open="open"
      title="复制公式"
      description="请选择想要复制的格式"
      class="copy-format-modal"
      :close-icon-size="28"
      @close="!busy && (open = false)"
    >
      <div class="stack copy-options" :aria-busy="busy">
        <p v-if="formulas.length > 1" class="info-note">
          已选择 {{ formulas.length }} 条公式，按当前顺序复制。
        </p>
        <div class="copy-format-grid" role="group" aria-label="复制格式">
          <button type="button" aria-label="复制LaTeX源码" :disabled="busy" @click="copy('latex')">
            <strong>LaTeX</strong>
            <span>公式源码</span>
          </button>
          <button type="button" aria-label="复制纯文本" :disabled="busy" @click="copy('text')">
            <strong>纯文本</strong>
            <span>粘贴到聊天或笔记</span>
          </button>
          <button type="button" aria-label="复制MathML" :disabled="busy" @click="copy('mathml')">
            <strong>MathML</strong>
            <span>用于支持的编辑器</span>
          </button>
          <button
            type="button"
            aria-label="复制公式图片"
            :disabled="busy || !owner"
            @click="copy('image')"
          >
            <strong>公式图片</strong>
            <span>保留公式排版</span>
          </button>
        </div>
        <div class="copy-option-footer">
          <button
            type="button"
            class="text-button"
            :disabled="busy || !owner"
            @click="copy('image', true)"
          >
            <AppIcon name="download" :size="16" />
            下载 PNG
          </button>
        </div>
        <label v-if="manual">
          手动复制内容
          <textarea
            class="input"
            :value="manual"
            readonly
            rows="6"
            @focus="($event.target as HTMLTextAreaElement).select()"
          />
        </label>
      </div>
      <AppToast :scope="toastScope" />
    </AppModal>
  </div>
</template>
<style scoped>
.formula-copy-action {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
  min-width: 0;
}
.copy-format-modal {
  width: min(calc(100% - 24px), 390px);
  padding: 15px 16px 12px;
}
.copy-format-modal :deep(.modal-heading) {
  margin-bottom: 10px;
}
.copy-format-modal :deep(.modal-heading h2) {
  flex-shrink: 0;
  font-size: 20px;
}
.copy-options {
  gap: 12px;
}
.copy-format-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 9px;
}
.copy-format-grid button {
  display: grid;
  align-content: center;
  justify-items: start;
  gap: 4px;
  min-width: 0;
  min-height: 75px;
  padding: 10px 12px;
  border: 1px solid #e9e4f3;
  border-radius: 13px;
  background: #faf9fd;
  color: var(--color-text);
  text-align: start;
}
.copy-format-grid button:hover:not(:disabled),
.copy-format-grid button:focus-visible {
  border-color: #cdbcf4;
  background: #f0eafa;
}
.copy-format-grid strong {
  font-size: 15px;
  font-weight: 640;
  line-height: 1.4;
}
.copy-format-grid span {
  color: var(--color-text-secondary);
  font-size: 12px;
  line-height: 1.45;
}
.copy-option-footer {
  display: flex;
  align-items: center;
  min-height: 48px;
  border-top: 1px solid var(--color-border);
}
textarea {
  width: 100%;
  box-sizing: border-box;
}
</style>

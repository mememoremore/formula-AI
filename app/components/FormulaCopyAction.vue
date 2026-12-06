<script setup lang="ts">
import { computed, onScopeDispose, ref, watch } from 'vue'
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
const open = ref(false)
const busy = ref(false)
const feedback = ref('')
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
    feedback.value = ''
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
  feedback.value = ''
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
        feedback.value = 'PNG已生成并开始下载。'
      } else await copyFormulaPng(() => png(formulas, account, signal))
    } else {
      const content = formulaClipboardContent(formulas)

      manual.value = content[format]
      await copyFormulaText(manual.value)
      if (current !== epoch) return
      manual.value = ''
    }
    if (current === epoch && !download) feedback.value = '内容已复制。'
  } catch (error) {
    if (current === epoch && !signal.aborted)
      feedback.value = workspaceFeedback(
        error,
        format === 'image'
          ? '图片复制失败，请下载PNG后使用。'
          : '自动复制失败，请手动复制下方内容。',
      )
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
    <AppModal :open="open" title="复制公式" @close="!busy && (open = false)">
      <div class="stack copy-options" :aria-busy="busy">
        <p>已选择{{ formulas.length }}条公式，按当前顺序复制。</p>
        <button type="button" class="button button-white" :disabled="busy" @click="copy('latex')">
          复制LaTeX源码
        </button>
        <button type="button" class="button button-white" :disabled="busy" @click="copy('text')">
          复制普通文本
        </button>
        <button type="button" class="button button-white" :disabled="busy" @click="copy('mathml')">
          复制MathML
        </button>
        <p class="info-note">
          MathML能否粘贴为可编辑公式取决于接收软件。需要可编辑Word时请使用导出。
        </p>
        <button
          type="button"
          class="button button-white"
          :disabled="busy || !owner"
          @click="copy('image')"
        >
          复制公式图片
        </button>
        <button
          type="button"
          class="text-button"
          :disabled="busy || !owner"
          @click="copy('image', true)"
        >
          下载PNG
        </button>
        <p v-if="feedback" role="status">{{ feedback }}</p>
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
.copy-options button {
  min-height: 44px;
}
textarea {
  width: 100%;
  box-sizing: border-box;
}
</style>

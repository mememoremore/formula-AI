<script setup lang="ts">
const props = defineProps<{
  text: string
  label: string
  ariaLabel?: string
  successMessage?: string
  iconOnly?: boolean
  share?: boolean
}>()
const { showToast } = useToast()
const busy = ref(false),
  fallback = ref<string | null>(null),
  field = ref<HTMLTextAreaElement>()
let generation = 0

watch(
  () => props.text,
  () => {
    generation++
    fallback.value = null
    busy.value = false
  },
)
onScopeDispose(() => {
  generation++
})

async function activate() {
  if (busy.value) return

  const current = ++generation,
    text = props.text

  busy.value = true
  try {
    if (props.share && typeof navigator.share === 'function') {
      try {
        await navigator.share({ text })
        if (current === generation) fallback.value = null
        return
      } catch (error) {
        if (current !== generation || (error instanceof Error && error.name === 'AbortError'))
          return
      }
    }
    if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable')
    await navigator.clipboard.writeText(text)
    if (current !== generation) return
    fallback.value = null
    showToast(props.successMessage || '内容已复制。')
  } catch {
    if (current !== generation) return
    fallback.value = text
    showToast('自动复制失败，请选择下方内容后手动复制。')
  } finally {
    if (current === generation) busy.value = false
  }
}

function select() {
  field.value?.focus()
  field.value?.select()
}
</script>
<template>
  <div class="text-copy-action">
    <button
      type="button"
      class="text-button"
      :class="{ 'icon-only': iconOnly }"
      :title="iconOnly ? ariaLabel || label : undefined"
      :aria-label="ariaLabel || label"
      :disabled="busy"
      @click="activate"
    >
      <AppIcon :name="share ? 'share' : 'copy'" :size="iconOnly ? 17 : 15" />
      <span v-if="!iconOnly">{{ busy ? '正在复制…' : label }}</span>
    </button>
    <div v-if="fallback !== null" class="copy-fallback">
      <p role="status" class="info-note">自动复制失败。请选择以下内容，使用系统的复制操作。</p>
      <textarea
        ref="field"
        class="input"
        readonly
        :aria-label="label + '：手动复制内容'"
        :value="fallback"
      />
      <button type="button" class="text-button" @click="select">选择全部内容</button>
    </div>
  </div>
</template>
<style scoped>
.text-copy-action,
.copy-fallback {
  min-width: 0;
}
.icon-only {
  position: relative;
  isolation: isolate;
  display: inline-grid;
  place-items: center;
  width: 44px;
  min-height: 44px;
  padding: 0;
  color: var(--color-primary);
}
.icon-only::before {
  content: '';
  position: absolute;
  z-index: -1;
  inset: 6px;
  border-radius: 10px;
  background: var(--color-primary-soft);
}
.copy-fallback {
  margin-block: 8px;
}
.copy-fallback textarea {
  display: block;
  width: 100%;
  min-height: 144px;
  margin-block: 8px;
  resize: vertical;
  font-family: monospace;
}
</style>

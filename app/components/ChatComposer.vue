<script setup lang="ts">
import { ref, useId, watch, nextTick, onMounted, onScopeDispose } from 'vue'
import MathTextEditor from './MathTextEditor.vue'

const draft = defineModel<string>({ required: true })
const props = withDefaults(
  defineProps<{
    busy?: boolean
    stopping?: boolean
    disabled?: boolean
    readonly?: boolean
    placeholder?: string
  }>(),
  { placeholder: '输入你的问题…' },
)
const emit = defineEmits<{ send: []; stop: [] }>()
const composing = ref(false)
const expanded = ref(false)
const canExpand = ref(false)
const input = ref<InstanceType<typeof MathTextEditor>>(),
  container = ref<HTMLDialogElement>(),
  inputId = useId()
let observer: ResizeObserver | undefined,
  frame = 0,
  disposed = false,
  lastWidth = 0

function resize() {
  const field = input.value?.element

  if (!field || disposed || expanded.value) return

  field.style.height = 'auto'

  const height = field.scrollHeight

  canExpand.value = !!draft.value.trim() && height > 68
  field.style.height = Math.min(height, 92) + 'px'
}

function viewport() {
  cancelAnimationFrame(frame)
  frame = requestAnimationFrame(() => {
    if (disposed) return

    const vv = window.visualViewport,
      offset = vv && vv.scale === 1 ? Math.max(0, window.innerHeight - vv.height - vv.offsetTop) : 0

    document.documentElement.style.setProperty('--chat-keyboard-offset', offset + 'px')
  })
}

onMounted(() => {
  observer = new ResizeObserver(() => {
    const panel = container.value

    if (!panel || expanded.value) return
    if (panel.clientWidth !== lastWidth) {
      lastWidth = panel.clientWidth
      resize()
    }
    document.documentElement.style.setProperty('--chat-composer-height', panel.offsetHeight + 'px')
  })
  if (container.value) observer.observe(container.value)
  window.visualViewport?.addEventListener('resize', viewport)
  window.visualViewport?.addEventListener('scroll', viewport)
  window.addEventListener('resize', viewport)
  resize()
  viewport()
})
onScopeDispose(() => {
  disposed = true
  observer?.disconnect()
  if (import.meta.client) {
    cancelAnimationFrame(frame)
    window.visualViewport?.removeEventListener('resize', viewport)
    window.visualViewport?.removeEventListener('scroll', viewport)
    window.removeEventListener('resize', viewport)
    document.documentElement.style.removeProperty('--chat-composer-height')
    document.documentElement.style.removeProperty('--chat-keyboard-offset')
  }
})
watch(draft, async () => {
  await nextTick()
  resize()
})

function setExpanded(value: boolean, focus = true) {
  const panel = container.value
  const field = input.value?.element

  if (!panel || !field || expanded.value === value) return

  const selection = window.getSelection()
  const range = selection?.rangeCount ? selection.getRangeAt(0).cloneRange() : undefined

  panel.close()
  expanded.value = value
  if (value) {
    field.style.height = ''
    panel.showModal()
  } else panel.show()

  if (focus) {
    field.focus({ preventScroll: true })
    if (range) {
      selection?.removeAllRanges()
      selection?.addRange(range)
    }
  } else field.blur()
  void nextTick(resize)
}

function send() {
  if (props.busy || props.disabled || composing.value || !draft.value.trim()) return

  setExpanded(false, false)
  emit('send')
}

function enter(event: KeyboardEvent) {
  if (
    !expanded.value &&
    event.key === 'Enter' &&
    !event.shiftKey &&
    !event.isComposing &&
    !composing.value &&
    event.keyCode !== 229
  ) {
    event.preventDefault()
    send()
  }
}
</script>
<template>
  <dialog
    ref="container"
    open
    class="chat-composer"
    :class="{ 'is-expanded': expanded }"
    :role="expanded ? undefined : 'presentation'"
    :aria-label="expanded ? '提问编辑器' : undefined"
    @cancel.prevent="setExpanded(false)"
  >
    <form @submit.prevent="send">
      <label :for="inputId" class="sr-only">输入提问，Shift 加回车换行</label>
      <MathTextEditor
        :id="inputId"
        ref="input"
        v-model="draft"
        rows="1"
        hide-insert
        :placeholder="placeholder"
        maxlength="2000"
        :disabled="disabled"
        :readonly="readonly"
        @compositionstart="composing = true"
        @compositionend="composing = false"
        @keydown="enter"
      />
      <div class="composer-tools">
        <button
          type="button"
          class="text-button composer-insert"
          :disabled="disabled || readonly"
          @click="input?.insertFormula()"
        >
          插入公式
        </button>
        <button
          v-if="expanded || canExpand"
          type="button"
          class="composer-resize"
          :aria-label="expanded ? '收起输入框' : '展开输入框'"
          :aria-expanded="expanded"
          @pointerdown.prevent
          @click="setExpanded(!expanded)"
        >
          <AppIcon :name="expanded ? 'collapse' : 'expand'" :size="16" />
        </button>
        <button
          v-if="busy"
          type="button"
          class="composer-action"
          :disabled="stopping || disabled"
          :aria-label="stopping ? '正在停止生成' : '停止生成'"
          @click="emit('stop')"
        >
          <AppIcon name="stop" :size="15" />
        </button>
        <button
          v-else
          type="submit"
          class="composer-action"
          :disabled="disabled || !draft.trim()"
          aria-label="发送提问"
        >
          <AppIcon name="send" :size="16" />
        </button>
      </div>
    </form>
  </dialog>
</template>
<style scoped>
.chat-composer {
  position: fixed;
  z-index: 21;
  inset: auto;
  margin: 0;
  max-width: none;
  max-height: none;
  overflow: visible;
  bottom: calc(
    var(--bottom-nav-offset) + var(--safe-area-bottom) + var(--chat-keyboard-offset, 0px) + 12px
  );
  left: 50%;
  transform: translateX(-50%);
  width: min(calc(100% - 32px), calc(var(--app-width) - 48px));
  padding: 4px 5px 4px 12px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-card);
  background: #fffffff5;
  backdrop-filter: blur(16px);
  box-shadow: var(--shadow-card);
}
.chat-composer form {
  display: flex;
  align-items: flex-end;
  gap: 4px;
  height: 100%;
}
.chat-composer.is-expanded {
  top: calc(var(--safe-area-top) + 12px);
  bottom: calc(var(--safe-area-bottom) + var(--chat-keyboard-offset, 0px) + 12px);
  width: min(calc(100% - 24px), var(--app-width));
  height: auto;
  padding: 12px 8px 12px 16px;
  background: var(--color-surface);
}
.chat-composer::backdrop {
  background: var(--color-overlay);
}
.is-expanded :deep(.math-text-input) {
  align-self: stretch;
  height: 100%;
  max-height: none;
}
.is-expanded .composer-tools {
  align-self: stretch;
  justify-content: space-between;
}
.chat-composer:focus-within {
  border-color: var(--color-focus);
}
.chat-composer :deep(.math-text-editor) {
  flex: 1;
  min-width: 0;
}
.chat-composer :deep(.math-text-input) {
  width: 100%;
  min-width: 0;
  min-height: 44px;
  max-height: 92px;
  resize: none;
  border: 0;
  outline: none;
  padding: 10px 0;
  background: transparent;
  font-size: 16px;
  line-height: 24px;
  color: var(--color-text);
}
.chat-composer :deep(.math-text-input:focus-visible) {
  outline: none;
}
.chat-composer :deep(.math-text-input:empty::before) {
  font-size: 14px;
  color: var(--color-muted);
}
.composer-tools {
  display: flex;
  flex: none;
  align-items: center;
  align-self: flex-end;
  gap: 4px;
}
.composer-insert {
  height: 44px;
  white-space: nowrap;
  font-size: 12px;
}
.composer-action,
.composer-resize {
  position: relative;
  isolation: isolate;
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  border: 0;
  border-radius: 50%;
  background: transparent;
  color: var(--color-text-secondary);
}
.composer-action {
  color: white;
}
.composer-action::before,
.composer-resize::before {
  content: '';
  position: absolute;
  z-index: -1;
  inset: 6px;
}
.composer-resize {
  color: var(--color-primary);
}
.composer-resize::before {
  border-radius: 10px;
  background: var(--color-primary-soft);
}
.composer-action::before {
  border-radius: 50%;
  background: var(--gradient-primary);
}
</style>

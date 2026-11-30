<script setup lang="ts" generic="T extends string | number">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue'

const model = defineModel<T>({ required: true })
const props = defineProps<{
  label: string
  disabled: boolean
  options: readonly { value: T; label: string }[]
}>()

const picker = ref<HTMLElement>()
const trigger = ref<HTMLButtonElement>()
const open = ref(false)
const activeIndex = ref(0)
const listId = useId()
const selectedIndex = computed(() =>
  props.options.findIndex((option) => option.value === model.value),
)

function show() {
  if (props.disabled) return
  activeIndex.value = selectedIndex.value
  open.value = true
}

async function choose(index: number) {
  if (props.disabled) return
  model.value = props.options[index]!.value
  open.value = false
  await nextTick()
  trigger.value?.focus()
}

function onKeydown(event: KeyboardEvent) {
  if (props.disabled) return
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault()
    if (!open.value) show()
    else
      activeIndex.value =
        (activeIndex.value + (event.key === 'ArrowDown' ? 1 : -1) + props.options.length) %
        props.options.length
  } else if (event.key === 'Home' || event.key === 'End') {
    event.preventDefault()
    show()
    activeIndex.value = event.key === 'Home' ? 0 : props.options.length - 1
  } else if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault()
    if (open.value) void choose(activeIndex.value)
    else show()
  } else if (event.key === 'Escape' && open.value) {
    event.preventDefault()
    event.stopPropagation()
    open.value = false
  } else if (event.key === 'Tab') open.value = false
}

function closeOutside(event: PointerEvent) {
  if (event.target instanceof Node && !picker.value?.contains(event.target)) open.value = false
}

function closeOnBlur(event: FocusEvent) {
  if (!(event.relatedTarget instanceof Node) || !picker.value?.contains(event.relatedTarget))
    open.value = false
}

watch(
  () => props.disabled,
  (disabled) => {
    if (disabled) open.value = false
  },
)
onMounted(() => document.addEventListener('pointerdown', closeOutside))
onBeforeUnmount(() => document.removeEventListener('pointerdown', closeOutside))
</script>
<template>
  <div ref="picker" class="select-select" @focusout="closeOnBlur">
    <button
      ref="trigger"
      type="button"
      class="select-trigger"
      role="combobox"
      :aria-label="label"
      aria-haspopup="listbox"
      :aria-expanded="open"
      :aria-controls="open ? listId : undefined"
      :aria-activedescendant="open ? listId + '-' + activeIndex : undefined"
      :disabled="disabled"
      @keydown="onKeydown"
      @click="open ? (open = false) : show()"
    >
      {{ options[selectedIndex]!.label }}
      <AppIcon name="chevron" :size="15" />
    </button>
    <ul v-if="open" :id="listId" role="listbox" :aria-label="label" class="select-menu">
      <li
        v-for="(option, index) in options"
        :id="listId + '-' + index"
        :key="option.value"
        role="option"
        :aria-selected="model === option.value"
        :class="{ active: activeIndex === index }"
        @pointermove="activeIndex = index"
        @pointerdown.prevent
        @click="choose(index)"
      >
        <span>{{ option.label }}</span>
        <AppIcon v-if="model === option.value" name="check" :size="15" />
      </li>
    </ul>
  </div>
</template>
<style scoped>
.select-select {
  position: relative;
}
.select-trigger {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  width: 100%;
  min-height: 38px;
  padding: 6px 10px;
  border: 1px solid var(--color-border);
  border-radius: 8px;
  background: #fff;
  color: var(--color-text);
  font-size: 14px;
}
.select-trigger .app-icon {
  color: var(--color-text-secondary);
  transform: rotate(90deg);
}
.select-trigger[aria-expanded='true'] {
  border-color: var(--color-primary);
}
.select-trigger:focus-visible {
  outline: 2px solid var(--color-focus);
  outline-offset: 2px;
}
.select-menu {
  position: absolute;
  top: calc(100% + 6px);
  left: 0;
  right: 0;
  z-index: 20;
  padding: 4px;
  margin: 0;
  border: 1px solid var(--color-border);
  border-radius: 8px;
  background: #fff;
  box-shadow:
    var(--shadow-card),
    0 8px 24px #29204a14;
  list-style: none;
}
.select-menu li {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: 38px;
  padding: 6px 8px;
  border-radius: 5px;
  font-size: 14px;
  cursor: pointer;
}
.select-menu li.active {
  background: var(--color-primary-soft);
}
.select-menu li[aria-selected='true'] {
  color: var(--color-primary);
  font-weight: 500;
}
</style>

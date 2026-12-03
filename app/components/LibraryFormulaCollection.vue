<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { FormulaLibraryItem } from '#shared/types/library'
import type { FormulaManagementInput } from '#shared/schemas/formula-management'
import { useBulkSelection } from '~/composables/useBulkSelection'
import { useFormulaManagementMutations } from '~/composables/useFormulaManagementMutations'
import { isAccountWriteCancelled } from '~/composables/useAccountMutation'
import { workspaceFeedback } from '~/utils/workspace-feedback'

const props = defineProps<{
  heading: string
  items: FormulaLibraryItem[]
  context: string
  disabled?: boolean
}>()

defineEmits<{ categorize: [formula: FormulaLibraryItem] }>()

const commands = useFormulaManagementMutations()
const managing = ref(false)
const confirmingTrash = ref(false)
const frozen = ref<FormulaManagementInput['items']>([])
const feedback = ref('')
const busy = commands.trash.busy
const locked = computed(() => busy.value || confirmingTrash.value || !!props.disabled)
const selectable = computed(() => props.items.filter((item) => !!item.updatedAt))
const selection = useBulkSelection(selectable, () => props.context, locked)
const { selected, selectedItems } = selection

const { startHold, moveHold, cancelHold, preventHoldClick } = useSelectionHold()

watch(
  () => props.context,
  () => {
    cancelHold()
    managing.value = false
    confirmingTrash.value = false
    frozen.value = []
    feedback.value = ''
  },
  { flush: 'sync' },
)

function finishSelection() {
  if (busy.value) return
  managing.value = false
  selection.clear()
  feedback.value = ''
}

function beginSelection(id: string) {
  if (managing.value || locked.value) return false

  selection.toggle(id)
  if (!selected.value.length) return false

  managing.value = true
  feedback.value = ''
  return true
}

function prepareTrash() {
  if (locked.value || !selectedItems.value.length) return
  frozen.value = selectedItems.value.map((item) => ({ id: item.id, updatedAt: item.updatedAt! }))
  confirmingTrash.value = true
  feedback.value = ''
}

async function confirm() {
  if (!confirmingTrash.value || busy.value) return

  const context = props.context
  const items = frozen.value.map((item) => ({ ...item }))

  try {
    await commands.trash.execute({ items })
    if (props.context !== context) return
    confirmingTrash.value = false
    frozen.value = []
    selection.clear()
    feedback.value = '已移入回收站，可在10天内恢复。'
  } catch (error) {
    if (props.context === context && !isAccountWriteCancelled(error))
      feedback.value = workspaceFeedback(error, '暂时无法确认结果，请刷新后重试。')
  }
}
</script>
<template>
  <div class="management-heading">
    <h2 v-if="managing" aria-live="polite">已选 {{ selected.length }} 项</h2>
    <h2 v-else>{{ heading }}</h2>
    <div class="management-controls">
      <template v-if="managing">
        <button
          type="button"
          class="text-button selection-heading-action"
          :disabled="locked || !selectable.length"
          @click="selection.selectAll"
        >
          全选
        </button>
        <button
          type="button"
          class="text-button selection-heading-action"
          :disabled="busy"
          @click="finishSelection"
        >
          完成
        </button>
      </template>
      <slot v-else name="category-filter" />
    </div>
  </div>
  <p v-if="managing && selectable.length < items.length" class="management-note">
    部分记录需刷新后才能管理。
  </p>
  <p v-if="feedback && !confirmingTrash" class="management-note" role="status">{{ feedback }}</p>
  <LibraryGrid v-if="items.length" @click.capture="preventHoldClick">
    <AccountFormulaCard
      v-for="formula in items"
      :key="formula.id"
      :formula="formula"
      :selection="
        managing
          ? {
              checked: selected.includes(formula.id),
              disabled:
                locked ||
                !formula.updatedAt ||
                (selected.length >= 100 && !selected.includes(formula.id)),
            }
          : undefined
      "
      :class="{ 'hold-selectable': !managing && !locked && formula.updatedAt }"
      @pointerdown="
        startHold(
          $event,
          managing || locked || !formula.updatedAt ? undefined : () => beginSelection(formula.id),
        )
      "
      @pointermove="moveHold"
      @pointerup="cancelHold"
      @pointercancel="cancelHold"
      @pointerleave="cancelHold"
      @contextmenu="!managing && !locked && formula.updatedAt && $event.preventDefault()"
      @keydown.shift.f10.prevent="beginSelection(formula.id)"
      @select="selection.toggle(formula.id)"
      @categorize="$emit('categorize', $event)"
    />
  </LibraryGrid>
  <slot />
  <SelectionActionBar
    v-if="managing && selected.length"
    label="所选公式操作"
    action="移入回收站"
    :disabled="locked"
    @action="prepareTrash"
  />
  <AppModal :open="confirmingTrash" title="移入回收站" @close="!busy && (confirmingTrash = false)">
    <form class="stack" @submit.prevent="confirm">
      <p class="management-note">已选择{{ frozen.length }}条公式。10天内可恢复。</p>
      <p v-if="feedback" class="error-text" role="alert">{{ feedback }}</p>
      <div class="management-actions">
        <button type="button" class="text-button" :disabled="busy" @click="confirmingTrash = false">
          取消
        </button>
        <button type="submit" class="button button-primary" :disabled="busy">
          {{ busy ? '正在保存…' : '确认移入回收站' }}
        </button>
      </div>
    </form>
  </AppModal>
</template>
<style scoped>
.management-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 4px;
}
.management-heading h2 {
  min-width: 0;
  overflow-wrap: anywhere;
  font-size: 14px;
  color: #554c66;
}
.management-controls {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-inline-start: auto;
}
.management-controls > button {
  white-space: nowrap;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-height: 44px;
  font-size: 12px;
}
.hold-selectable {
  -webkit-touch-callout: none;
  user-select: none;
}
.selection-heading-action {
  padding-inline: 8px;
  font-weight: 600;
}
.management-note {
  font-size: 12px;
  line-height: 1.9;
  margin: 8px 0 12px;
  color: var(--color-text-secondary);
}
.management-actions {
  display: flex;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 12px;
}
</style>

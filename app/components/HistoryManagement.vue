<script setup lang="ts">
import { computed } from 'vue'
import type { HistoryTarget } from '#shared/schemas/history-management'
import { useQueryClient } from '@tanstack/vue-query'
import { formulaQueryKeys } from '~/queries/formula-queries'
import { accountReadKeys } from '~/utils/account-cache'
import { workspaceFeedback } from '~/utils/workspace-feedback'
import LibraryCollectionHeading from './LibraryCollectionHeading.vue'
import SelectionActionBar from './SelectionActionBar.vue'

type Item = {
  id: string
  title?: string
  historyTitle?: string | null
  historyRevision?: number
  status?: string
  image?: { name: string }
}

const props = defineProps<{
  ownerId: string
  kind: HistoryTarget['kind']
  items: Item[]
  heading?: string
}>()
const emit = defineEmits<{ refresh: []; removed: [ids: string[]] }>()
const fetcher = useAccountFetch()
const client = useQueryClient()
const managing = ref(false)
const busy = ref(false)
const pending = ref<{
  action: 'rename' | 'hide'
  targets: HistoryTarget[]
  label: string
  submittedTitle?: string
} | null>(null)
const title = ref('')
const feedback = ref('')
const locked = computed(() => busy.value || !!pending.value)
const selectable = computed(() =>
  props.heading && props.kind === 'recognition'
    ? props.items.filter((item) => item.status === 'COMPLETED' || item.status === 'FAILED')
    : props.items,
)
const selection = useBulkSelection(selectable, () => props.ownerId + ':' + props.kind, locked)
const { selected, selectedItems } = selection

function canSelect(id: string) {
  return selectable.value.some((item) => item.id === id)
}

function beginSelection(id: string) {
  if (locked.value || managing.value || !canSelect(id)) return false

  selection.toggle(id)
  managing.value = true
  return true
}

function toggleManagement() {
  managing.value = !managing.value
  selection.clear()
}

function target(item: Item): HistoryTarget {
  return { kind: props.kind, id: item.id, historyRevision: item.historyRevision ?? 0 }
}

function rename() {
  const item = selection.selectedItems.value[0]

  if (!item) return
  title.value = item.historyTitle ?? item.title ?? item.image?.name ?? ''
  feedback.value = ''
  pending.value = { action: 'rename', targets: [target(item)], label: title.value }
}

function hide() {
  if (locked.value || !selectedItems.value.length) return

  feedback.value = ''
  pending.value = {
    action: 'hide',
    targets: selection.selectedItems.value.map(target),
    label: selection.selectedItems.value.length + '条记录',
  }
}

function close() {
  if (!busy.value) pending.value = null
}

async function confirm() {
  const command = pending.value

  if (!command || busy.value) return

  const account = props.ownerId

  command.submittedTitle ??= title.value
  busy.value = true
  feedback.value = ''
  try {
    await fetcher('/api/account/history/' + command.action, {
      method: 'POST',
      headers: { 'x-account-id': account },
      retry: 0,
      timeout: 15000,
      body:
        command.action === 'rename'
          ? { ...command.targets[0], title: command.submittedTitle }
          : { items: command.targets },
    })
    if (props.ownerId !== account) return

    pending.value = null
    selection.clear()
    if (props.heading && command.action === 'hide') {
      managing.value = false
      emit(
        'removed',
        command.targets.map(({ id }) => id),
      )
    }
    // Keep the account session and other owners untouched; the parent reloads this history window.
    await Promise.all([
      refreshNuxtData(accountReadKeys.home),
      client.invalidateQueries({ queryKey: formulaQueryKeys.owner(account) }),
    ])
    emit('refresh')
  } catch (error) {
    if (props.ownerId !== account) return

    feedback.value = workspaceFeedback(error, '操作未确认，请重试原操作或刷新记录。')
  } finally {
    busy.value = false
  }
}

watch(
  () => props.ownerId,
  () => {
    pending.value = null
    managing.value = false
  },
)
</script>
<template>
  <template v-if="heading">
    <LibraryCollectionHeading :heading="heading" :count="managing ? selected.length : undefined">
      <template v-if="managing">
        <button
          type="button"
          class="text-button history-selection-action"
          :disabled="locked || !selectable.length"
          @click="selection.selectAll"
        >
          全选
        </button>
        <button
          type="button"
          class="text-button history-selection-action"
          :disabled="busy"
          @click="toggleManagement"
        >
          完成
        </button>
      </template>
    </LibraryCollectionHeading>
    <slot
      :managing="managing"
      :locked="locked"
      :selected="selected"
      :can-select="canSelect"
      :begin-selection="beginSelection"
      :toggle="selection.toggle"
    />
    <SelectionActionBar
      v-if="managing && selected.length"
      label="所选识别记录操作"
      action="删除记录"
      :disabled="locked"
      @action="hide"
    />
  </template>
  <button v-else class="text-button" :disabled="busy || !!pending" @click="toggleManagement">
    {{ managing ? '退出管理' : '管理历史记录' }}
  </button>
  <template v-if="!heading && managing">
    <BulkSelectionBar
      :count="selected.length"
      :busy="busy || !!pending"
      :available="items.length"
      remove-label="隐藏所选记录"
      @select-all="selection.selectAll"
      @remove="hide"
    >
      <template #actions>
        <button
          class="text-button"
          :disabled="selected.length !== 1 || busy || !!pending"
          @click="rename"
        >
          改名
        </button>
      </template>
    </BulkSelectionBar>
    <div class="history-choices">
      <label v-for="item in items" :key="item.id">
        <input
          type="checkbox"
          :checked="selected.includes(item.id)"
          :disabled="busy || !!pending"
          @change="selection.toggle(item.id)"
        />
        {{ item.historyTitle ?? item.title ?? item.image?.name }}
      </label>
    </div>
  </template>
  <AppModal
    :open="!!pending"
    :title="
      heading ? '删除识别记录' : pending?.action === 'rename' ? '修改历史名称' : '隐藏历史记录'
    "
    @close="close"
  >
    <p>{{ pending?.label }}</p>
    <label v-if="pending?.action === 'rename'">
      新名称
      <input
        v-model="title"
        maxlength="100"
        :disabled="busy || pending.submittedTitle !== undefined"
      />
    </label>
    <p v-else-if="heading">已保存的公式仍可在公式库查看。</p>
    <p v-else>仅隐藏历史入口，公式和原图会保留。运行中或暂停的任务需先完成或停止。</p>
    <p v-if="feedback" role="alert">{{ feedback }}</p>
    <button class="text-button" :disabled="busy" @click="close">取消</button>
    <button
      class="button button-primary"
      :disabled="busy || (pending?.action === 'rename' && !title.trim())"
      @click="confirm"
    >
      {{ busy ? '提交中…' : '确认' }}
    </button>
  </AppModal>
</template>
<style scoped>
.history-selection-action {
  padding-inline: 8px;
  font-weight: 600;
}
.history-choices {
  display: grid;
  gap: 12px;
  margin-bottom: 16px;
}
.history-choices label {
  display: flex;
  gap: 10px;
  overflow-wrap: anywhere;
  align-items: center;
  min-height: 44px;
}
input:not([type='checkbox']) {
  display: block;
  width: 100%;
  margin: 12px 0;
}
p {
  margin-bottom: 12px;
  overflow-wrap: anywhere;
}
</style>

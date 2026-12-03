<script setup lang="ts">
import { displayFormulaTitle } from '#shared/formula-title'
import type { HistoryTarget } from '#shared/schemas/history-management'
import { useQueryClient } from '@tanstack/vue-query'
import { formulaQueryKeys } from '~/queries/formula-queries'
import { accountReadKeys } from '~/utils/account-cache'
import { workspaceFeedback } from '~/utils/workspace-feedback'

type Item = {
  id: string
  title?: string
  historyTitle?: string | null
  historyRevision?: number
  image?: { name: string }
}

const props = defineProps<{ ownerId: string; kind: HistoryTarget['kind']; items: Item[] }>()
const emit = defineEmits<{ refresh: [] }>()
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
const selection = useBulkSelection(
  () => props.items,
  () => props.ownerId + ':' + props.kind,
  () => busy.value || !!pending.value,
)
const selected = selection.selected

function toggleManagement() {
  managing.value = !managing.value
  selection.clear()
}

function target(item: Item): HistoryTarget {
  return { kind: props.kind, id: item.id, historyRevision: item.historyRevision ?? 0 }
}

function hide() {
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
  <button class="text-button manage-button" :disabled="busy || !!pending" @click="toggleManagement">
    <AppIcon :name="managing ? 'close' : 'pencil'" :size="13" />
    {{ managing ? '退出管理' : '管理历史记录' }}
  </button>
  <template v-if="managing">
    <BulkSelectionBar
      :count="selected.length"
      :busy="busy || !!pending"
      :available="items.length"
      remove-label="删除所选记录"
      @select-all="selection.selectAll"
      @remove="hide"
    />
    <div class="history-choices">
      <label v-for="item in items" :key="item.id">
        <input
          type="checkbox"
          :checked="selected.includes(item.id)"
          :disabled="busy || !!pending"
          @change="selection.toggle(item.id)"
        />
        {{ displayFormulaTitle(item.historyTitle ?? item.title ?? item.image?.name ?? '', false) }}
      </label>
    </div>
  </template>
  <AppModal
    :open="!!pending"
    :title="pending?.action === 'rename' ? '修改历史名称' : '删除历史记录'"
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
    <p v-else>仅删除所选历史入口，公式和原图保留。运行中的任务继续处理，可在任务中心查看。</p>
    <p v-if="feedback" role="alert">{{ feedback }}</p>
    <div class="history-confirm-actions">
      <button class="button button-white" :disabled="busy" @click="close">取消</button>
      <button
        class="button button-primary"
        :disabled="busy || (pending?.action === 'rename' && !title.trim())"
        @click="confirm"
      >
        {{ busy ? '提交中…' : '确认' }}
      </button>
    </div>
  </AppModal>
</template>
<style scoped>
.manage-button {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 11px;
  color: var(--color-text-secondary);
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

<style scoped>
.history-confirm-actions {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 24px;
  margin-top: 20px;
}
.history-confirm-actions .button {
  min-width: 0;
  width: 100%;
}
</style>

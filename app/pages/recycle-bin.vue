<script setup lang="ts">
import { useRecycleBin } from '~/composables/useRecycleBin'
import { useBulkSelection } from '~/composables/useBulkSelection'
import { useFormulaManagementMutations } from '~/composables/useFormulaManagementMutations'
import { isAccountWriteCancelled } from '~/composables/useAccountMutation'
import { workspaceFeedback } from '~/utils/workspace-feedback'
import type { RecycleClearInput } from '#shared/schemas/formula-management'
import { displayFormulaTitle } from '#shared/formula-title'

definePageMeta({ middleware: 'auth', contentWidth: 'workspace' })
useHead({ title: '回收站 · 墨析' })
await useAccountSession()

const listing = useRecycleBin()
const { items, error, pending, refreshing, loadingMore, nextCursor, owner } = listing
const commands = useFormulaManagementMutations()
const restoring = commands.restore.busy
const clearing = commands.clear.busy
const feedback = ref('')
const frozen = ref<{ id: string; deletedAt: string }[]>()
const clearInput = ref<RecycleClearInput>()
const busy = computed(() => restoring.value || clearing.value)
const locked = computed(() => busy.value || !!frozen.value || !!clearInput.value)
const selection = useBulkSelection(items, () => owner.value ?? '', locked)
const { selected, selectedItems } = selection

watch(
  owner,
  () => {
    feedback.value = ''
    frozen.value = undefined
    clearInput.value = undefined
  },
  { flush: 'sync' },
)

function prepareRestore() {
  if (locked.value || !selectedItems.value.length) return
  frozen.value = selectedItems.value.map((item) => ({ id: item.id, deletedAt: item.deletedAt }))
  feedback.value = ''
}

async function restore() {
  if (!frozen.value || restoring.value) return

  const expectedOwner = owner.value
  const request = frozen.value.map((item) => ({ ...item }))

  try {
    await commands.restore.execute({ items: request })
    if (owner.value !== expectedOwner) return
    frozen.value = undefined
    selection.clear()
    feedback.value = '已恢复。'
  } catch (error) {
    if (owner.value === expectedOwner && !isAccountWriteCancelled(error))
      feedback.value = workspaceFeedback(error, '暂时无法确认结果，请刷新后重试。')
  }
}

function prepareClear() {
  if (locked.value || !items.value.length || !listing.serverNow.value) return
  clearInput.value = { before: listing.serverNow.value }
  feedback.value = ''
}

async function clear() {
  if (busy.value || !clearInput.value) return

  const expectedOwner = owner.value

  try {
    await commands.clear.execute({ ...clearInput.value })
    if (owner.value !== expectedOwner) return
    clearInput.value = undefined
    selection.clear()
    feedback.value = ''
  } catch (error) {
    if (owner.value === expectedOwner && !isAccountWriteCancelled(error))
      feedback.value = workspaceFeedback(error, '暂时无法确认结果，请重试。')
  }
}

function date(value: string) {
  return new Date(value).toLocaleDateString('zh-CN')
}

await listing.ready
</script>
<template>
  <PageHeader title="回收站" back-to="/library" class="recycle-header" />
  <div class="recycle-toolbar">
    <p class="recycle-note">删除的公式保留10天。</p>
    <button
      v-if="!error && items.length"
      type="button"
      class="text-button danger"
      :disabled="locked || refreshing"
      @click="prepareClear"
    >
      清空
    </button>
  </div>
  <div v-if="error" class="card recycle-state" role="alert">
    <p>回收站暂时无法读取。</p>
    <button class="text-button" :disabled="refreshing" @click="listing.reload">重新加载</button>
  </div>
  <div v-else-if="pending" class="card recycle-state" role="status">正在读取回收站…</div>
  <template v-else>
    <div v-if="items.length" class="recycle-selection">
      <button
        type="button"
        class="button button-white"
        :disabled="locked"
        @click="selection.selectAll"
      >
        全选
      </button>
      <button
        type="button"
        class="button button-primary"
        :disabled="locked || !selected.length"
        @click="prepareRestore"
      >
        恢复
      </button>
    </div>
    <p v-if="feedback && !frozen && !clearInput" class="recycle-note" role="status">
      {{ feedback }}
    </p>
    <LibraryGrid v-if="items.length">
      <label
        v-for="item in items"
        :key="item.id"
        class="card recycle-item"
        :class="{ selected: selected.includes(item.id) }"
      >
        <input
          type="checkbox"
          :checked="selected.includes(item.id)"
          :disabled="locked || (!selected.includes(item.id) && selected.length >= 100)"
          :aria-label="'选择恢复：' + item.title"
          @change="selection.toggle(item.id)"
        />
        <div class="recycle-content">
          <h2>{{ displayFormulaTitle(item.title, false) }}</h2>
          <MathFormula :latex="item.latex" />
          <p>{{ date(item.deletedAt) }}移入</p>
        </div>
      </label>
    </LibraryGrid>
    <EmptyState v-else title="回收站为空" action-label="返回公式库" action-to="/library" />
    <p v-if="listing.feedback.value" class="error-text recycle-note" role="alert">
      {{ listing.feedback.value }}
    </p>
    <button
      v-if="nextCursor"
      class="button button-secondary button-block"
      :disabled="loadingMore || locked"
      @click="listing.loadMore"
    >
      {{ loadingMore ? '正在加载…' : '加载更多' }}
    </button>
  </template>
  <AppModal :open="!!clearInput" title="清空回收站" @close="!busy && (clearInput = undefined)">
    <p class="recycle-note">清空后无法恢复，是否继续？</p>
    <p v-if="feedback" class="error-text" role="alert">{{ feedback }}</p>
    <div class="recycle-actions">
      <button type="button" class="text-button" :disabled="busy" @click="clearInput = undefined">
        取消
      </button>
      <button
        type="button"
        class="button button-primary clear-confirm"
        :disabled="busy"
        @click="clear"
      >
        {{ clearing ? '正在清空…' : '确认清空' }}
      </button>
    </div>
  </AppModal>
  <AppModal :open="!!frozen" title="恢复公式" @close="!restoring && (frozen = undefined)">
    <p class="recycle-note">将恢复{{ frozen?.length }}条公式。</p>
    <p v-if="feedback" class="error-text" role="alert">{{ feedback }}</p>
    <div class="recycle-actions">
      <button class="text-button" :disabled="restoring" @click="frozen = undefined">取消</button>
      <button class="button button-primary" :disabled="restoring" @click="restore">
        {{ restoring ? '正在恢复…' : '确认恢复' }}
      </button>
    </div>
  </AppModal>
</template>
<style scoped>
.recycle-header.page-header {
  margin-bottom: 8px;
}
.recycle-selection {
  display: flex;
  gap: 8px;
  margin-bottom: 10px;
}
.recycle-selection .button {
  min-height: 44px;
}
.recycle-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 12px;
}
.recycle-toolbar .recycle-note {
  margin: 0;
}
.recycle-toolbar button {
  min-height: 44px;
}
.danger {
  color: #b42318;
}
.clear-confirm {
  background: #b42318;
}
.recycle-note {
  font-size: 12px;
  color: var(--color-text-secondary);
  line-height: 1.9;
  margin: 12px 0 20px;
}
.recycle-state {
  padding: 24px;
  font-size: 13px;
}
.recycle-state button {
  min-height: 44px;
}
.recycle-item {
  display: flex;
  align-items: center;
  min-width: 0;
  padding: 18px;
  gap: 14px;
  border: 1px solid var(--color-border);
  cursor: pointer;
}
.recycle-item.selected {
  outline: 2px solid var(--color-primary);
}
.recycle-item input {
  width: 20px;
  height: 20px;
  flex-shrink: 0;
  accent-color: var(--color-primary);
}
.recycle-content {
  min-width: 0;
  flex: 1;
  overflow: hidden;
}
.recycle-content h2 {
  font-size: 14px;
  overflow-wrap: anywhere;
}
.recycle-content p {
  font-size: 11px;
  color: var(--color-text-secondary);
  line-height: 1.8;
}
.recycle-actions {
  display: flex;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 12px;
  margin-top: 18px;
}
</style>

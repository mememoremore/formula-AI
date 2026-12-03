<script setup lang="ts">
import { useRecycleBin } from '~/composables/useRecycleBin'
import { useBulkSelection } from '~/composables/useBulkSelection'
import { useFormulaManagementMutations } from '~/composables/useFormulaManagementMutations'
import { isAccountWriteCancelled } from '~/composables/useAccountMutation'
import { workspaceFeedback } from '~/utils/workspace-feedback'
import type { RecycleClearInput } from '#shared/schemas/formula-management'
import { displayFormulaTitle } from '#shared/formula-title'
import type { RecycleClearResult } from '#shared/types/formula-management'

definePageMeta({ middleware: 'auth', contentWidth: 'reading' })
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
const remaining = ref<{ input: RecycleClearInput; items: RecycleClearResult['blocked'] }>()
const confirmStop = ref(false)
const busy = computed(() => restoring.value || clearing.value || commands.stopAndClear.busy.value)
const locked = computed(
  () => busy.value || !!frozen.value || !!clearInput.value || confirmStop.value,
)
const selection = useBulkSelection(items, () => owner.value ?? '', locked)
const { selected, selectedItems } = selection

watch(
  owner,
  () => {
    feedback.value = ''
    frozen.value = undefined
    clearInput.value = undefined
    remaining.value = undefined
    confirmStop.value = false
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

async function clear(stopTasks = false) {
  const input = stopTasks ? remaining.value?.input : clearInput.value

  if (busy.value || !input) return

  const expectedOwner = owner.value

  try {
    const result = await (stopTasks ? commands.stopAndClear : commands.clear).execute({ ...input })

    if (owner.value !== expectedOwner) return
    clearInput.value = undefined
    confirmStop.value = false
    remaining.value = result.blocked.length ? { input, items: result.blocked } : undefined
    selection.clear()
    feedback.value =
      `已清理 ${result.changedCount} 条公式。` +
      (result.blocked.length ? `还有 ${result.blocked.length} 组资料待处理。` : '')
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
  <PageHeader title="" back-to="/profile" />
  <LearningSpaceHero
    title="公式回收站"
    description="给误删的公式，一次重新找回的机会。"
    icon="trash"
  />
  <div class="recycle-toolbar">
    <p class="recycle-note">删除的公式可在 10 天内恢复；清空回收站后无法恢复。</p>
  </div>
  <div v-if="error" class="card recycle-state" role="alert">
    <p>回收站暂时无法读取。</p>
    <button class="text-button" :disabled="refreshing" @click="listing.reload">重新加载</button>
  </div>
  <div v-else-if="pending" class="card recycle-state" role="status">正在读取回收站…</div>
  <template v-else>
    <div class="recycle-selection workspace-selection">
      <label>
        <input
          type="checkbox"
          :checked="items.length > 0 && selected.length === Math.min(items.length, 100)"
          :disabled="locked || !items.length"
          @change="
            selected.length === Math.min(items.length, 100)
              ? selection.clear()
              : selection.selectAll()
          "
        />
        全选
        <span>已选 {{ selected.length }} 条</span>
      </label>
      <div class="recycle-selection-actions">
        <button
          type="button"
          class="button button-primary"
          :disabled="locked || !selected.length"
          @click="prepareRestore"
        >
          恢复
        </button>
        <button
          type="button"
          class="button button-secondary danger"
          :disabled="locked || refreshing || !items.length"
          @click="prepareClear"
        >
          清空
        </button>
      </div>
    </div>
    <p v-if="feedback && !frozen && !clearInput" class="recycle-note" role="status">
      {{ feedback }}
    </p>
    <section v-if="remaining" class="card recycle-state" aria-label="待处理的回收站项目">
      <h2>以下资料仍有任务，暂未清理</h2>
      <ul>
        <li v-for="item in remaining.items" :key="item.id">
          {{ displayFormulaTitle(item.title, false) }} · {{ item.taskCount }} 个任务 ·
          {{ item.reason }}
        </li>
      </ul>
      <button class="button button-primary" :disabled="busy" @click="confirmStop = true">
        停止相关任务并继续清理
      </button>
      <button class="text-button" :disabled="busy" @click="prepareClear">稍后重新清理</button>
    </section>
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
          <h2><ChatMessageContent inline :content="displayFormulaTitle(item.title, false)" /></h2>
          <MathFormula :latex="item.latex" />
          <p>删除于 {{ date(item.deletedAt) }}</p>
          <p>可恢复至 {{ date(item.expiresAt) }}</p>
        </div>
      </label>
    </LibraryGrid>
    <div v-else class="card workspace-empty">
      <span class="space-empty-icon"><AppIcon name="trash" :size="30" /></span>
      <h2>回收站空空的</h2>
      <p>删除的公式会暂存于此，方便你及时找回。</p>
    </div>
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
      <button
        type="button"
        class="button button-primary button-block clear-confirm"
        :disabled="busy"
        @click="clear()"
      >
        {{ clearing ? '正在清空…' : '确认清空' }}
      </button>
    </div>
  </AppModal>
  <AppModal :open="confirmStop" title="停止任务并清理" @close="!busy && (confirmStop = false)">
    <p class="recycle-note">
      将停止以上资料关联的任务并永久清理资料。独立的识别记录和原图会保留。此操作无法恢复。
    </p>
    <p v-if="feedback" role="status">{{ feedback }}</p>
    <div class="recycle-actions">
      <button class="text-button" :disabled="busy" @click="confirmStop = false">取消</button>
      <button class="button button-primary" :disabled="busy" @click="clear(true)">
        {{ busy ? '正在处理…' : '确认停止并清理' }}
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
:deep(.library-grid) {
  grid-template-columns: minmax(0, 1fr);
}
.recycle-toolbar,
.recycle-selection {
  flex-wrap: wrap;
}
.recycle-content {
  min-width: 0;
}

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
.recycle-selection-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 12px;
  margin-left: auto;
}
.recycle-selection button:disabled {
  opacity: 0.35;
}
.recycle-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 14px;
  background: #f0eafa;
  border-radius: 16px;
  padding: 16px;
}
.recycle-toolbar .recycle-note {
  margin: 0;
  color: #9c86b9;
  font-size: 14px;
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

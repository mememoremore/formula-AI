<script setup lang="ts">
import { formulaQueryKeys } from '~/queries/formula-queries'
import { workspaceFeedback } from '~/utils/workspace-feedback'

const props = defineProps<{ ownerId: string }>()
const route = useRoute(),
  router = useRouter()
const listing = useConversationListing(props.ownerId)
const { items, cursor, loading, feedback } = listing
const { error, status, refresh } = listing.request
const query = ref(listing.query.value)
let searches = 0

const managing = ref(false)
const pendingDelete = ref<string[]>([])
const deleteError = ref('')
const fetcher = useAccountFetch()
const { showToast } = useToast()
const queryClient = useNuxtApp().$queryClient
const ConversationLink = resolveComponent('NuxtLink')
const { startHold, moveHold, cancelHold, preventHoldClick } = useSelectionHold()

const deletion = useAccountMutation(
  'delete-conversation',
  async (ids: string[], { owner, signal }) => {
    const removed: string[] = []
    const failed: string[] = []

    for (const id of ids) {
      signal.throwIfAborted()
      try {
        await fetcher('/api/account/conversations/' + id, {
          method: 'DELETE',
          headers: { 'x-account-id': owner },
          signal,
          retry: 0,
          timeout: 15_000,
        })
      } catch (error) {
        signal.throwIfAborted()
        if ((error as { statusCode?: number }).statusCode !== 404) {
          failed.push(id)
          continue
        }
      }

      removed.push(id)
    }

    return { removed, failed }
  },
  ({ removed }, _ids, owner) => {
    if (!removed.length) return

    listing.remove(removed)
    clearNuxtData('account-profile-stats-' + owner)
    void queryClient.invalidateQueries({
      queryKey: [...formulaQueryKeys.owner(owner), 'task-center'],
    })
  },
  () => props.ownerId,
)
const deleting = deletion.busy
const locked = computed(() => deleting.value || pendingDelete.value.length > 0)
const selection = useBulkSelection(items, listing.query, locked)
const { selected } = selection

function finishSelection() {
  cancelHold()
  managing.value = false
  selection.clear()
  pendingDelete.value = []
  deleteError.value = ''
}

function beginSelection(id: string) {
  if (managing.value || locked.value) return false

  selection.toggle(id)
  if (!selected.value.length) return false

  managing.value = true
  return true
}

function selectAllConversations() {
  selection.selectAll()
  managing.value = selected.value.length > 0
}

function closeDelete() {
  if (deleting.value) return

  pendingDelete.value = []
  deleteError.value = ''
}

async function deleteSelected() {
  if (!pendingDelete.value.length || deleting.value) return

  const currentQuery = listing.query.value

  deleteError.value = ''
  try {
    const { removed, failed } = await deletion.execute([...pendingDelete.value])

    if (listing.query.value !== currentQuery) return

    if (failed.length) {
      pendingDelete.value = failed
      deleteError.value = removed.length
        ? '已删除 ' + removed.length + ' 条，剩余 ' + failed.length + ' 条未能删除。'
        : '暂时无法删除所选对话，请重试。'
      return
    }

    finishSelection()
    showToast('已删除')
  } catch (error) {
    if (listing.query.value === currentQuery && !isAccountWriteCancelled(error))
      deleteError.value = workspaceFeedback(error, '暂时无法删除对话，请重试。')
  }
}

watch(listing.query, finishSelection, { flush: 'sync' })
watch(listing.query, (value) => {
  if (!searches) query.value = value
})

const conversationDate = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})

async function search() {
  searches++
  try {
    await router.replace({ query: { ...route.query, q: query.value.trim() || undefined } })
  } finally {
    searches--
  }
}

function resetEmptySearch() {
  if (!query.value.trim() && listing.query.value) void search()
}

await listing.request
</script>
<template>
  <div class="conversation-tools">
    <form class="search-field section" role="search" @submit.prevent="search">
      <label class="sr-only" for="conversation-search">搜索对话或公式</label>
      <input
        id="conversation-search"
        v-model="query"
        type="search"
        maxlength="100"
        placeholder="搜索对话或公式"
        @blur="resetEmptySearch"
      />
      <button class="icon-button" type="submit" aria-label="搜索对话">
        <AppIcon name="search" :size="19" />
      </button>
    </form>
    <NuxtLink to="/ai/new" class="button button-primary create-conversation">
      <AppIcon name="plus" :size="17" />
      新对话
    </NuxtLink>
  </div>
  <BulkSelectionBar
    :count="selected.length"
    :available="items.length"
    :busy="locked || status === 'pending' || !!error"
    @select-all="selectAllConversations"
    @remove="pendingDelete = [...selected]"
  >
    <template #actions>
      <button
        v-if="managing"
        type="button"
        class="button button-secondary"
        :disabled="locked"
        @click="finishSelection"
      >
        取消选择
      </button>
    </template>
  </BulkSelectionBar>
  <div v-if="error" class="status-panel section" role="alert">
    <p>对话记录暂时无法读取。</p>
    <button class="text-button" @click="refresh()">重新加载</button>
  </div>
  <p v-else-if="status === 'pending'" class="status-panel" role="status">正在查找对话…</p>
  <section
    v-else-if="items.length"
    class="conversation-list"
    aria-label="对话列表"
    @click.capture="preventHoldClick"
  >
    <component
      :is="managing ? 'label' : ConversationLink"
      v-for="item in items"
      :key="item.id"
      v-bind="managing ? {} : { to: '/ai/' + item.id, 'aria-keyshortcuts': 'Shift+F10' }"
      class="card conversation-item"
      :class="{ selected: selected.includes(item.id) }"
      @pointerdown="
        startHold($event, managing || locked ? undefined : () => beginSelection(item.id))
      "
      @pointermove="moveHold"
      @pointerup="cancelHold"
      @pointercancel="cancelHold"
      @pointerleave="cancelHold"
      @contextmenu="!managing && $event.preventDefault()"
      @keydown.shift.f10.prevent="beginSelection(item.id)"
    >
      <input
        v-if="managing"
        type="checkbox"
        :checked="selected.includes(item.id)"
        :disabled="locked || (selected.length >= 100 && !selected.includes(item.id))"
        :aria-label="'选择对话：' + item.title"
        @change="selection.toggle(item.id)"
      />
      <span v-else class="soft-icon">
        <AppIcon name="sparkles" :size="20" />
      </span>
      <div>
        <div class="conversation-heading">
          <div class="row">
            <h3><ChatMessageContent inline :content="item.title" /></h3>
            <ConversationNameAction
              v-if="!managing"
              :id="item.id"
              :owner-id="ownerId"
              :title="item.title"
              @updated="refresh()"
            />
          </div>
          <time :datetime="item.createdAt">
            {{ conversationDate.format(new Date(item.createdAt)) }}
          </time>
        </div>
        <MathFormula v-if="item.latex" :latex="item.latex" :display="false" />
        <p v-else-if="item.preview">{{ item.preview }}</p>
      </div>
    </component>
  </section>
  <EmptyState
    v-else
    :title="listing.query.value ? '没有找到匹配的对话' : '开始第一段思考'"
    :description="
      listing.query.value
        ? '换一个关键词试试，也可以搜索你曾经提问的内容。'
        : '直接提问，或从公式详情带入你想讨论的公式。'
    "
  />
  <p v-if="feedback" class="error-text section" role="alert">{{ feedback }}</p>
  <button
    v-if="cursor && !error"
    class="button button-secondary button-block section"
    :disabled="loading"
    @click="listing.more"
  >
    {{ loading ? '正在加载…' : '加载更多' }}
  </button>
  <AppModal
    class="conversation-modal"
    :open="pendingDelete.length > 0"
    title="删除对话？"
    @close="closeDelete"
  >
    <div class="conversation-dialog">
      <p>将删除所选对话；领域解释按同式、同领域一起删除。正在生成的回答将停止，原公式保留。</p>
      <p v-if="deleteError" class="error-text" role="alert">{{ deleteError }}</p>
      <div class="conversation-actions">
        <button type="button" class="button button-white" :disabled="deleting" @click="closeDelete">
          取消
        </button>
        <button
          type="button"
          class="button delete-conversation"
          :disabled="deleting"
          @click="deleteSelected"
        >
          {{ deleting ? '正在删除…' : '确认删除' }}
        </button>
      </div>
    </div>
  </AppModal>
</template>
<style scoped>
.conversation-tools {
  display: flex;
  align-items: center;
  gap: 12px;
  margin: 16px 0;
  min-width: 0;
}
.conversation-tools .search-field {
  flex: 1;
  min-width: 0;
  margin: 0;
}
.create-conversation {
  flex-shrink: 0;
  min-height: 48px;
  padding: 10px 16px;
  white-space: nowrap;
}

.conversation-list {
  display: grid;
  gap: 8px;
  margin-top: 10px;
}
.new-conversation {
  min-height: 44px;
  padding: 6px 12px;
  border-radius: 12px;
}
.conversation-item {
  -webkit-touch-callout: none;
  user-select: none;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 9px 11px;
  border-radius: 12px;
  min-height: 57px;
}
.conversation-selection-heading {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
}
.conversation-selection-heading h2 {
  font-size: 14px;
  color: var(--color-text-secondary);
}
.conversation-selection-heading .text-button {
  min-height: 44px;
  padding-inline: 8px;
  font-size: 12px;
  font-weight: 600;
}
.conversation-item.selected {
  outline: 1px solid var(--color-primary);
  background: color-mix(in srgb, var(--color-primary-soft) 35%, var(--color-surface));
}
label.conversation-item {
  cursor: pointer;
}
.conversation-item > input {
  flex: none;
  width: 17px;
  height: 17px;
  margin: 0 9px;
  accent-color: var(--color-primary);
}
.conversation-item > div {
  flex: 1;
  min-width: 0;
}
.conversation-item .soft-icon {
  width: 36px;
  height: 36px;
  border-radius: 9px;
  flex-shrink: 0;
}
.conversation-heading {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 6px;
}
.conversation-heading > .row {
  gap: 2px;
  align-items: center;
}
.conversation-heading :deep(.icon-button) {
  width: 30px;
  height: 30px;
  min-width: 30px;
  min-height: 30px;
  padding: 4px;
}
.conversation-heading time {
  flex-shrink: 0;
  font-size: 11px;
  color: var(--color-text-secondary);
  font-variant-numeric: tabular-nums;
}
h3 {
  min-width: 0;
  font-size: 14px;
  line-height: 1.7;
  overflow-wrap: anywhere;
}
p {
  font-size: 12px;
  color: var(--color-muted);
  margin-top: 2px;
  line-height: 1.7;
  overflow: hidden;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
}
.conversation-item :deep(.math-inline) {
  margin-top: 2px;
  padding-block: 1px;
  color: #858099;
  font-size: 13px;
}
.search-field {
  margin-top: 9px;
  padding-right: 3px;
  border-radius: 12px;
}
.conversation-modal {
  position: fixed;
  inset: 0;
  margin: auto;
}
.conversation-dialog {
  display: grid;
  gap: 10px;
}
.conversation-dialog > p {
  margin: 0;
  font-size: 14px;
}
.conversation-actions {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}
.conversation-actions .button {
  padding-inline: 8px;
}
.delete-conversation {
  color: var(--color-danger);
  background: var(--color-danger-soft);
}
</style>

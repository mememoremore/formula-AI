<script setup lang="ts">
import { recognitionHistoryTitle, recognitionResultPresentation } from '#shared/recognition-result'

const props = defineProps<{ ownerId: string; query: string }>()
const {
  request,
  items,
  loadingMore: loading,
  feedback,
  more,
  reload,
} = useAccountHistory(props.ownerId, props.query)
const removed = ref<string[]>([])
const visibleItems = computed(() =>
  items.value.filter((item) => item.resultState !== 'deleted' && !removed.value.includes(item.id)),
)
const historyLink = resolveComponent('NuxtLink')
const { showToast } = useToast()
const { startHold, moveHold, cancelHold, preventHoldClick } = useSelectionHold()
const { error, status } = request
const cursor = computed(() => request.data.value?.nextCursor ?? null)
const labels = { QUEUED: '排队中', PROCESSING: '识别中', COMPLETED: '已完成', FAILED: '识别失败' }

function removeRecords(ids: string[]) {
  removed.value = [...removed.value, ...ids]
  showToast('已删除识别记录')
}

await request
</script>
<template>
  <HistoryManagement
    :owner-id="ownerId"
    :items="visibleItems"
    kind="recognition"
    heading="识别记录"
    @removed="removeRecords"
    @refresh="reload"
  >
    <template #default="{ managing, locked, selected, canSelect, beginSelection, toggle }">
      <div
        v-if="status === 'pending' && !visibleItems.length"
        class="card status-panel"
        role="status"
      >
        正在读取识别记录…
      </div>
      <div v-if="error" class="status-panel card" role="alert">
        <p>暂时无法读取识别记录。</p>
        <button class="text-button" :disabled="status === 'pending' || loading" @click="reload">
          重新加载
        </button>
      </div>
      <LibraryGrid v-if="visibleItems.length" @click.capture="preventHoldClick">
        <component
          :is="managing ? 'label' : historyLink"
          v-for="item in visibleItems"
          :key="item.id"
          v-bind="
            managing
              ? {}
              : {
                  to:
                    item.formulaId && item.status === 'COMPLETED'
                      ? '/formulas/' + item.formulaId
                      : '/recognitions/' + item.id,
                  'aria-keyshortcuts': canSelect(item.id) ? 'Shift+F10' : undefined,
                }
          "
          class="card history-item"
          :class="{
            'hold-selectable': !managing && canSelect(item.id),
            selected: selected.includes(item.id),
          }"
          @pointerdown="
            startHold(
              $event,
              !managing && !locked && canSelect(item.id)
                ? () => beginSelection(item.id)
                : undefined,
            )
          "
          @pointermove="moveHold"
          @pointerup="cancelHold"
          @pointercancel="cancelHold"
          @pointerleave="cancelHold"
          @contextmenu="!managing && canSelect(item.id) && $event.preventDefault()"
          @keydown.shift.f10.prevent="beginSelection(item.id)"
        >
          <div class="row between">
            <h3>{{ recognitionHistoryTitle(item) }}</h3>
            <input
              v-if="managing"
              type="checkbox"
              :checked="selected.includes(item.id)"
              :disabled="
                locked ||
                !canSelect(item.id) ||
                (selected.length >= 100 && !selected.includes(item.id))
              "
              :aria-label="'选择记录：' + recognitionHistoryTitle(item)"
              @change="toggle(item.id)"
            />
            <AppIcon v-else name="chevron" :size="16" />
          </div>
          <MathFormula v-if="item.latex" :latex="item.latex" :display="false" />
          <p v-if="item.status === 'FAILED'" class="error-text">
            {{ item.errorMessage || '请打开任务查看原因并重试。' }}
          </p>
          <div class="history-meta">
            <span :class="{ failed: item.status === 'FAILED' }">
              {{ recognitionResultPresentation(item)?.label || labels[item.status] }}
            </span>
            <span>{{ item.createdAt.slice(0, 10) }}</span>
          </div>
        </component>
      </LibraryGrid>
      <button
        v-if="cursor"
        class="button button-secondary button-block section"
        :disabled="loading || status === 'pending'"
        @click="more"
      >
        {{ loading ? '正在加载…' : '加载更多' }}
      </button>
      <EmptyState
        v-if="!visibleItems.length && !cursor && !error && status !== 'pending'"
        :title="query ? '没有找到匹配的识别记录' : '等待第一张公式图片'"
        :description="query ? '试试其他关键词。' : '识别中的任务、完成结果与失败记录都会留在这里。'"
        :action-label="query ? undefined : '上传公式图片'"
        :action-to="query ? undefined : '/upload'"
      />
      <p v-if="feedback" class="error-text section" role="alert">{{ feedback }}</p>
    </template>
  </HistoryManagement>
</template>
<style scoped>
.history-item {
  display: block;
  padding: 16px;
}
.hold-selectable {
  -webkit-touch-callout: none;
  user-select: none;
}
.history-item.selected {
  outline: 1px solid var(--color-primary);
}
.history-item input {
  width: 16px;
  height: 16px;
  flex: none;
  accent-color: var(--color-primary);
}
h3 {
  font-size: 14px;
  overflow-wrap: anywhere;
}
.history-item :deep(.math-formula) {
  margin-top: 15px;
}
.history-meta {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  font-size: 12px;
  color: var(--color-muted);
  margin-top: 16px;
}
.history-meta > span:first-child {
  color: #8b75ba;
}
.history-meta > span.failed {
  color: var(--color-danger);
}
.history-item .error-text {
  margin-top: 14px;
}
</style>

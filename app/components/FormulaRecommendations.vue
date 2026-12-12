<script setup lang="ts">
import { computed, nextTick, ref, toRef, useTemplateRef, watch } from 'vue'
import { isFormulaRecommendation } from '#shared/schemas/formula-recommendations'
import RecommendationDetail from './RecommendationDetail.vue'
import { useFormulaRecommendations } from '~/composables/useFormulaRecommendations'
import { recommendationKindLabels } from '~/utils/recommendation-labels'

const emit = defineEmits<{ saved: [] }>()
const props = defineProps<{ formulaId: string; ownerId: string; versionId: string }>()
const recommendations = useFormulaRecommendations(
  toRef(props, 'formulaId'),
  toRef(props, 'ownerId'),
  toRef(props, 'versionId'),
)
const {
  query,
  task,
  learning,
  learningQuery,
  pending,
  feedback,
  busy,
  retryingRead,
  recoveryBlocked,
  running,
  historyOpen,
  historyQuery,
  history,
} = recommendations

const position = defineModel<{ taskId: string; index: number }>('position')
const detailOpen = ref(false)
const archived = ref<{ taskId: string; index: number }>()
const backButton = useTemplateRef<HTMLButtonElement>('backButton')
let historyTrigger: HTMLButtonElement | undefined

const currentIndex = computed(() => {
  const selection = position.value
  const currentTask = task.value

  if (
    selection &&
    currentTask?.id === selection.taskId &&
    isFormulaRecommendation(currentTask.items[selection.index])
  ) {
    return selection.index
  }
  return currentTask?.items.findIndex(isFormulaRecommendation) ?? -1
})
const visibleItem = computed(() => task.value?.items[currentIndex.value])
const readUnavailable = computed(() => retryingRead.value || query.isError.value)
const detailTask = computed(() => {
  const selected = archived.value

  return selected ? history.value.find((entry) => entry.id === selected.taskId) : task.value
})
const detailIndex = computed(() => archived.value?.index ?? currentIndex.value)
const detailItem = computed(() => detailTask.value?.items[detailIndex.value])
const savedDetailId = computed(() => detailTask.value?.savedFormulaIds[detailIndex.value])
const showDetail = computed(() => !!detailItem.value && (detailOpen.value || !!archived.value))
const sheetTitle = computed(() =>
  showDetail.value
    ? isFormulaRecommendation(detailItem.value)
      ? '推荐详情'
      : '答案解析'
    : '推荐记录',
)
const historyDate = new Intl.DateTimeFormat('zh-CN', {
  dateStyle: 'long',
  timeZone: 'Asia/Shanghai',
})
const historyTime = new Intl.DateTimeFormat('zh-CN', {
  timeStyle: 'short',
  timeZone: 'Asia/Shanghai',
})
const nextIndex = computed(
  () =>
    task.value?.items.findIndex(
      (item, index) => index > currentIndex.value && isFormulaRecommendation(item),
    ) ?? -1,
)
const hasNext = computed(() => nextIndex.value >= 0)
const showReplace = computed(
  () =>
    !readUnavailable.value &&
    task.value?.status === 'COMPLETED' &&
    !!visibleItem.value &&
    !pending.value &&
    (hasNext.value || !learning.value?.contentChanged),
)

watch(
  () => task.value?.id,
  () => {
    detailOpen.value = false
  },
)
watch([recommendations.owner, () => props.formulaId], closeSheet, { flush: 'sync' })

function replaceCandidate() {
  const currentTask = task.value

  if (currentTask && hasNext.value) {
    feedback.value = ''
    position.value = { taskId: currentTask.id, index: nextIndex.value }
  } else {
    void recommendations.generate()
  }
}

function openLatestDetail() {
  feedback.value = ''
  detailOpen.value = true
}

function closeSheet() {
  detailOpen.value = false
  historyOpen.value = false
  archived.value = undefined
  historyTrigger = undefined
  feedback.value = ''
}

async function selectHistory(event: MouseEvent, taskId: string, index: number) {
  historyTrigger = event.currentTarget as HTMLButtonElement
  feedback.value = ''
  archived.value = { taskId, index }
  await nextTick()
  backButton.value?.focus({ preventScroll: true })
}

async function returnToHistory() {
  archived.value = undefined
  feedback.value = ''
  await nextTick()
  historyTrigger?.focus({ preventScroll: true })
}

async function saveCandidate() {
  if (detailTask.value && (await recommendations.save(detailIndex.value, detailTask.value)))
    emit('saved')
}
</script>
<template>
  <section id="recommendations" class="intelligence-section" aria-label="公式推荐">
    <header class="recommendation-heading">
      <h2>为你发现</h2>
      <div v-if="task || showReplace" class="recommendation-actions">
        <button
          v-if="task"
          type="button"
          class="text-button recommendation-history-link"
          aria-haspopup="dialog"
          :disabled="busy"
          @click="historyOpen = true"
        >
          推荐记录
        </button>
        <button
          v-if="showReplace"
          type="button"
          class="text-button recommendation-replace"
          :disabled="busy || (!hasNext && (recoveryBlocked || !learning))"
          @click="replaceCandidate"
        >
          <AppIcon name="rotate" :size="13" />
          换一个
        </button>
      </div>
    </header>
    <div
      class="card stack recommendation-body"
      :class="{ 'recommendation-read-unavailable': readUnavailable }"
    >
      <p v-if="readUnavailable" class="recommendation-read-message" role="status">
        {{ retryingRead ? '正在读取推荐…' : '暂时无法读取推荐' }}
      </p>
      <template v-else>
        <p
          v-if="!running && !pending && !task && !learning?.contentChanged"
          class="muted recommendation-intro"
        >
          发现相关公式和新的数学主题。
        </p>
        <p v-if="learningQuery.error.value" role="alert">
          无法读取已保存资料。
          <button class="text-button" @click="learningQuery.refetch()">重新读取资料</button>
        </p>
        <p v-if="feedback" class="info-note" role="status">{{ feedback }}</p>
        <template v-if="task">
          <p v-if="running" class="info-note" role="status">生成后会保留结果，可以稍后回来查看。</p>
          <p v-else-if="task.status === 'FAILED'" role="alert">
            {{ task.errorMessage || '本次生成失败，可主动重新生成。' }}
          </p>
          <template v-else-if="task.status === 'COMPLETED'">
            <p v-if="!visibleItem" role="status">这次没有找到合适的推荐。</p>
            <RecommendationCandidate
              v-if="visibleItem"
              :key="task.id + ':' + currentIndex"
              :item="visibleItem"
              :index="currentIndex"
              :busy="busy"
              :saved-id="task.savedFormulaIds[currentIndex]"
              @detail="openLatestDetail"
            />
            <p v-if="task.isMock" class="info-note generation-note">
              模拟推荐，请勿作为真实数学结论使用。
            </p>
          </template>
        </template>
      </template>
      <div v-if="!showReplace" class="recommendation-footer">
        <NuxtLink
          v-if="!readUnavailable && learning?.contentChanged && !pending"
          :to="'/formulas/' + formulaId + '#learning'"
          class="button button-secondary"
        >
          核对学习笔记
        </NuxtLink>
        <button
          v-else
          class="button button-primary"
          :disabled="
            busy ||
            retryingRead ||
            (!readUnavailable &&
              (recoveryBlocked || (!pending && (running || !learning || learning.contentChanged))))
          "
          @click="recommendations.retryReadOrGenerate()"
        >
          {{
            readUnavailable
              ? '生成公式推荐'
              : busy
                ? '正在确认…'
                : pending
                  ? '确认原推荐请求'
                  : running
                    ? '正在生成推荐…'
                    : '生成公式推荐'
          }}
        </button>
      </div>
    </div>
    <AppModal
      :open="historyOpen || showDetail"
      :title="sheetTitle"
      sheet
      contained-scroll
      class="recommendation-sheet"
      :class="{ 'recommendation-detail-sheet': showDetail }"
      @close="closeSheet"
    >
      <template #heading-prefix>
        <button
          v-if="archived && showDetail"
          ref="backButton"
          type="button"
          class="text-button recommendation-back"
          :disabled="busy"
          @click="returnToHistory"
        >
          <AppIcon name="chevronLeft" :size="16" />
          推荐记录
        </button>
      </template>
      <div
        v-if="historyOpen"
        v-show="!showDetail"
        class="recommendation-history recommendation-sheet-scroll"
      >
        <p v-if="historyQuery.isPending.value">正在读取…</p>
        <p v-else-if="historyQuery.error.value" role="alert">
          暂时无法读取推荐记录。
          <button type="button" class="text-button" @click="historyQuery.refetch()">重试</button>
        </p>
        <p v-else-if="!history.some((entry) => entry.items.length)">暂无推荐记录。</p>
        <template v-for="entry in history" :key="entry.id">
          <div v-if="entry.items.length" class="recommendation-history-group">
            <time :datetime="entry.createdAt">
              <strong>{{ historyDate.format(new Date(entry.createdAt)) }}</strong>
              <span>{{ historyTime.format(new Date(entry.createdAt)) }}</span>
            </time>
            <button
              v-for="(item, index) in entry.items"
              :key="index"
              type="button"
              class="recommendation-history-row"
              @click="selectHistory($event, entry.id, index)"
            >
              <span class="recommendation-history-label">
                <strong>{{ item.title }}</strong>
                <span>{{ recommendationKindLabels[item.kind] }}</span>
              </span>
              <span v-if="entry.savedFormulaIds[index]" class="recommendation-history-saved">
                已保存
              </span>
              <AppIcon name="chevron" :size="14" />
            </button>
          </div>
        </template>
        <button
          v-if="historyQuery.hasNextPage.value"
          type="button"
          class="text-button"
          :disabled="historyQuery.isFetchingNextPage.value"
          @click="historyQuery.fetchNextPage()"
        >
          加载更早记录
        </button>
      </div>
      <div v-if="showDetail && detailTask && detailItem" class="recommendation-sheet-scroll">
        <RecommendationDetail
          :key="detailTask.id + ':' + detailIndex"
          :item="detailItem"
          :source="detailTask.source"
          :source-changed="detailTask.versionId !== versionId"
        />
      </div>
      <template #footer>
        <footer
          v-if="showDetail && isFormulaRecommendation(detailItem)"
          class="recommendation-sheet-footer"
        >
          <NuxtLink
            v-if="savedDetailId"
            :to="'/formulas/' + savedDetailId"
            class="button button-primary"
          >
            查看已保存公式
          </NuxtLink>
          <button
            v-else
            type="button"
            class="button button-primary"
            :disabled="busy"
            @click="saveCandidate"
          >
            <AppIcon v-if="!busy" name="plus" :size="16" />
            {{ busy ? '正在保存…' : '加入公式库' }}
          </button>
          <p v-if="feedback" class="muted" role="status">{{ feedback }}</p>
        </footer>
      </template>
    </AppModal>
  </section>
</template>
<style scoped>
.intelligence-section {
  min-width: 0;
}
.recommendation-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 0 8px;
  margin-bottom: 12px;
}
.recommendation-actions {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-inline-start: auto;
}
.recommendation-history-link,
.recommendation-replace {
  flex-shrink: 0;
  font-size: 13px;
  font-weight: 600;
  white-space: nowrap;
}
.recommendation-body {
  padding: 16px;
  gap: 10px;
  overflow-wrap: anywhere;
  min-width: 0;
}
.recommendation-read-unavailable {
  display: grid;
  grid-template-rows: minmax(0, 1fr) auto;
  min-height: 172px;
}
.recommendation-read-message {
  place-self: center;
  color: var(--color-text-secondary);
  text-align: center;
  font-size: 14px;
  font-weight: 500;
}
.recommendation-intro {
  font-size: 14px;
  line-height: 1.7;
}
.recommendation-footer {
  display: grid;
}
.recommendation-footer:not(:first-child) {
  margin-top: 2px;
}
.recommendation-sheet.app-contained[open] {
  height: auto;
  max-height: min(88dvh, 720px);
  padding: 0 0 env(safe-area-inset-bottom);
}
.recommendation-sheet.recommendation-detail-sheet.app-contained[open] {
  height: min(88dvh, 720px);
}
.recommendation-sheet :deep(.modal-heading) {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
  min-height: 56px;
  margin: 0;
  padding: 4px 14px;
  border-bottom: 1px solid var(--color-border);
  gap: 8px;
}
.recommendation-detail-sheet :deep(.modal-heading) {
  border-bottom: 0;
}
.recommendation-sheet :deep(.modal-heading h2) {
  grid-area: 1 / 2;
  margin: 0;
  text-align: center;
  font-size: 16px;
}
.recommendation-sheet :deep(.modal-heading > .icon-button) {
  grid-area: 1 / 3;
  justify-self: end;
}
.recommendation-sheet :deep(.modal-body) {
  display: grid;
  flex: 1 1 auto;
  overflow: hidden;
}
.recommendation-sheet-scroll {
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
}
.recommendation-back {
  grid-area: 1 / 1;
  justify-self: start;
  min-height: 44px;
  white-space: nowrap;
  font-size: 13px;
}
.recommendation-sheet-footer {
  display: grid;
  flex-shrink: 0;
  gap: 5px;
  border-top: 1px solid var(--color-border);
  padding: 10px 18px 12px;
  text-align: center;
}
.recommendation-sheet-footer .button {
  min-height: 44px;
  padding-block: 7px;
  border-radius: 10px;
  font-size: 14px;
}
.recommendation-sheet-footer p {
  font-size: 12px;
}
.recommendation-history {
  padding: 14px 18px 16px;
  display: grid;
  gap: 14px;
}
.recommendation-history-group time {
  display: flex;
  align-items: baseline;
  gap: 8px;
  padding-bottom: 5px;
  font-size: 12px;
  color: var(--color-text-secondary);
}
.recommendation-history-group time strong {
  color: var(--color-text);
  font-size: 13px;
}
.recommendation-history-row {
  display: flex;
  width: 100%;
  align-items: center;
  gap: 8px;
  padding: 8px 2px;
  min-height: 52px;
  border: 0;
  border-top: 1px solid var(--color-border);
  background: none;
  color: var(--color-text);
  text-align: left;
  font: inherit;
  cursor: pointer;
}
.recommendation-history-row:hover {
  background: var(--color-background);
}
.recommendation-history-row .app-icon {
  flex: none;
  color: var(--color-text-secondary);
}
.recommendation-history-label {
  flex: 1;
  min-width: 0;
  display: grid;
  gap: 2px;
  overflow-wrap: anywhere;
}
.recommendation-history-label strong {
  font-size: 14px;
  line-height: 1.4;
}
.recommendation-history-label > span {
  font-size: 12px;
  color: var(--color-text-secondary);
}
.recommendation-history-saved {
  flex: none;
  padding: 2px 5px;
  border-radius: 5px;
  background: var(--color-success-soft);
  color: var(--color-success);
  font-size: 12px;
}
.generation-note {
  margin: 0;
  font-size: 11px;
}
</style>

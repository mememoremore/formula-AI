<script setup lang="ts">
import type { FormulaLibraryItem } from '#shared/types/library'

const props = defineProps<{ kind: 'library' | 'favorites'; ownerId: string }>()
const route = useRoute()
const favoritesOnly = props.kind === 'favorites'
const listing = useAccountLibrary(props.kind, props.ownerId)
const { items, error, status, nextCursor, loadingMore, refreshing, feedback } = listing
const categoryRequest = useAccountCategories(toRef(props, 'ownerId'))
const { data: categories, error: categoryError } = categoryRequest
const { activeCategory, selectCategory } = useLibraryFilters()
const showManager = ref(false)
const categoryMenu = ref<HTMLDetailsElement>()
const categoryTrigger = ref<HTMLElement>()
const selectedFormula = ref<FormulaLibraryItem | null>(null)
const categoryFilters = computed(() => [
  { id: '', name: '全部分类', count: categories.value?.totalCount ?? 0 },
  { id: 'uncategorized', name: '未分类', count: categories.value?.uncategorizedCount ?? 0 },
  ...(categories.value?.items.map((item) => ({
    id: item.id,
    name: item.name,
    count: item.formulaCount,
  })) ?? []),
])
const heading = favoritesOnly ? '已收藏的公式' : '已保存的公式'
const categoryLabel = computed(
  () => categoryFilters.value.find((item) => item.id === activeCategory.value)?.name ?? '全部分类',
)

watch(
  () => categories.value?.items,
  () => {
    ensureActiveCategory()
  },
)

function ensureActiveCategory() {
  if (
    !categoryRequest.error.value &&
    categories.value &&
    activeCategory.value &&
    activeCategory.value !== 'uncategorized' &&
    !categories.value?.items.some((item) => item.id === activeCategory.value)
  )
    void selectCategory('')
}

function closeCategoryMenu(restoreFocus = false) {
  if (categoryMenu.value) categoryMenu.value.open = false
  if (restoreFocus) categoryTrigger.value?.focus()
}

function onCategoryFocusOut(event: FocusEvent) {
  if (event.relatedTarget instanceof Node && categoryMenu.value?.contains(event.relatedTarget))
    return
  closeCategoryMenu()
}

function filterByCategory(id: string) {
  closeCategoryMenu(true)
  void selectCategory(id)
}

function openCategoryManager() {
  closeCategoryMenu(true)
  showManager.value = true
}

async function closeCategoryManager() {
  showManager.value = false
  await nextTick()
  categoryTrigger.value?.focus()
}

await Promise.all([listing.ready, categoryRequest.ready])
</script>

<template>
  <section :aria-busy="status === 'pending' || refreshing">
    <LibraryFormulaCollection
      :items="error || status === 'pending' ? [] : items"
      :heading="heading"
      :context="JSON.stringify([ownerId, kind, route.query.q, activeCategory])"
      :disabled="refreshing || !!categoryError"
      @categorize="selectedFormula = $event"
    >
      <template #category-filter>
        <details
          ref="categoryMenu"
          class="category-menu"
          @focusout="onCategoryFocusOut"
          @keydown.esc.prevent.stop="closeCategoryMenu(true)"
        >
          <summary ref="categoryTrigger" class="category-trigger" aria-label="筛选分类">
            <span>{{ categoryLabel }}</span>
            <AppIcon name="chevron" :size="14" />
          </summary>
          <div class="category-panel">
            <div v-if="categoryError" class="category-error" role="alert">
              <p>分类暂时无法读取。</p>
              <button type="button" class="text-button" @click="categoryRequest.refresh()">
                重新加载分类
              </button>
            </div>
            <template v-else>
              <div class="category-filters" role="group" aria-label="筛选分类">
                <button
                  v-for="category in categoryFilters"
                  :key="category.id"
                  type="button"
                  :aria-pressed="activeCategory === category.id"
                  @click="filterByCategory(category.id)"
                >
                  <span>{{ category.name }}</span>
                  <small>{{ category.count }}</small>
                </button>
              </div>
              <div class="category-menu-actions">
                <button type="button" @click="openCategoryManager">
                  <AppIcon name="pencil" :size="14" />
                  管理分类
                </button>
              </div>
            </template>
          </div>
        </details>
      </template>
      <div v-if="error" class="card library-error" role="alert">
        <p>暂时无法读取公式，请重试或重新选择分类。</p>
        <div class="row">
          <button
            class="text-button"
            :disabled="status === 'pending' || loadingMore"
            @click="listing.reload"
          >
            重新加载
          </button>
        </div>
      </div>
      <div v-else-if="status === 'pending'" class="card library-loading" role="status">
        正在查找你的公式…
      </div>
      <template v-else>
        <EmptyState
          v-if="!items.length"
          :title="
            nextCursor
              ? '当前页已整理完成'
              : route.query.q || activeCategory
                ? '没有找到匹配的公式'
                : favoritesOnly
                  ? '还没有收藏公式'
                  : '从第一条公式开始'
          "
          :description="
            nextCursor
              ? '还有其他公式，可以继续加载。'
              : route.query.q || activeCategory
                ? '试试其他关键词，或切换到全部分类。'
                : favoritesOnly
                  ? '点击公式旁的爱心，常用公式就会留在这里。'
                  : '上传一张公式图片，把识别结果保存到你的账号。'
          "
          :action-label="nextCursor ? undefined : favoritesOnly ? '浏览公式库' : '上传公式图片'"
          :action-to="nextCursor ? undefined : favoritesOnly ? '/library' : '/upload'"
          :action-variant="favoritesOnly ? 'primary' : 'secondary'"
        />
        <p v-if="feedback" class="error-text section" role="alert">{{ feedback }}</p>
        <button
          v-if="nextCursor"
          class="button button-secondary button-block section"
          :disabled="loadingMore"
          @click="listing.loadMore"
        >
          {{ loadingMore ? '正在加载…' : '加载更多' }}
        </button>
      </template>
    </LibraryFormulaCollection>
  </section>
  <AccountCategoryManager
    v-if="showManager"
    :categories="categories?.items ?? []"
    @close="closeCategoryManager"
  />
  <AccountCategoryPicker
    v-if="selectedFormula"
    :formula-id="selectedFormula.id"
    :current-category-id="selectedFormula.category?.id ?? null"
    @close="selectedFormula = null"
  />
</template>

<style scoped>
.section {
  margin-top: 6px;
}
.category-menu {
  position: relative;
  min-width: 0;
}
.category-trigger {
  display: flex;
  align-items: center;
  gap: 4px;
  min-height: 44px;
  padding-inline: 7px;
  border-radius: 7px;
  color: var(--color-primary);
  font-size: 13px;
  list-style: none;
  cursor: pointer;
}
.category-trigger span {
  min-width: 0;
  max-width: clamp(76px, 27vw, 140px);
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.category-trigger::-webkit-details-marker {
  display: none;
}
.category-trigger .app-icon {
  flex-shrink: 0;
  transform: rotate(0deg);
  transition: transform 160ms ease;
}
.category-menu[open] .category-trigger {
  background: var(--color-primary-soft);
}
.category-menu[open] .category-trigger .app-icon {
  transform: rotate(90deg);
}
@media (prefers-reduced-motion: reduce) {
  .category-trigger .app-icon {
    transition: none;
  }
}
.category-panel {
  position: absolute;
  z-index: 5;
  inset-inline-end: 0;
  top: calc(100% + 4px);
  width: min(148px, 50vw);
  padding: 3px;
  border: 1px solid var(--color-border);
  border-radius: 9px;
  background: var(--color-surface);
  box-shadow: var(--shadow-card);
}
.category-filters {
  max-height: min(240px, 32dvh);
  overflow-y: auto;
}
.category-panel button:not(.text-button) {
  display: flex;
  align-items: center;
  gap: 6px;
  min-height: 38px;
  width: 100%;
  padding: 4px 8px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--color-text);
  font: inherit;
  font-size: 13px;
  text-align: start;
}
.category-filters button span {
  flex: 1;
  overflow-wrap: anywhere;
}
.category-filters small {
  color: var(--color-text-secondary);
}
.category-panel button:hover,
.category-panel button[aria-pressed='true'] {
  background: var(--color-primary-soft);
  color: var(--color-primary);
}
.category-menu-actions {
  margin-top: 3px;
  padding-top: 2px;
  border-top: 1px solid var(--color-border);
}
.category-menu-actions .app-icon {
  color: var(--color-primary);
}
.category-error {
  padding: 6px 8px;
  font-size: 13px;
}
.library-loading,
.library-error {
  padding: 24px 20px;
  font-size: 12px;
  line-height: 1.9;
  color: var(--color-muted);
}
.library-error .row {
  margin-top: 14px;
}
</style>

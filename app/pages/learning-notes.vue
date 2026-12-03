<script setup lang="ts">
import { displayFormulaTitle } from '#shared/formula-title'
import { workspaceFeedback } from '~/utils/workspace-feedback'

definePageMeta({ middleware: 'auth', contentWidth: 'reading' })
useHead({ title: '学习笔记 · 墨析' })

const account = await useAccountSession()
const owner = computed(() => account.data.value?.user?.id)
const fetcher = useAccountFetch()
const search = ref(''),
  category = ref(''),
  favorites = ref(false)
const categories = ref<{ id: string; name: string; count: number }[]>([])
const total = ref(0)

type Page = {
  items: {
    id: string
    title: string
    latex: string
    notes: string
    conditions: string
    categoryName: string
    favorite: boolean
  }[]
  categories: { id: string; name: string; count: number }[]
  total: number
  nextCursor: string | null
}

const rows = ref<Page['items']>([]),
  cursor = ref<string | null>(null),
  selected = ref<string[]>([]),
  busy = ref(false),
  feedback = ref('')
let disposed = false
const controller = new AbortController()

function selectCategory(id: string) {
  category.value = id
  void load()
}

onScopeDispose(() => {
  disposed = true
  controller.abort()
})
watch(owner, () => {
  rows.value = []
  selected.value = []
  cursor.value = null
})

async function load(more = false) {
  if (!owner.value || busy.value) return

  const expected = owner.value

  busy.value = true
  feedback.value = ''
  try {
    const page = await fetcher<Page>('/api/account/learning-notes', {
      query: {
        ...(more && cursor.value ? { cursor: cursor.value } : {}),
        q: search.value.trim() || undefined,
        category: category.value || undefined,
        favorites: String(favorites.value),
      },
      headers: { 'x-account-id': expected },
      signal: controller.signal,
      retry: 0,
    })

    if (disposed || owner.value !== expected) return
    rows.value = more ? [...rows.value, ...page.items] : page.items
    cursor.value = page.nextCursor
    categories.value = page.categories
    total.value = page.total
    selected.value = selected.value.filter((id) => rows.value.some((row) => row.id === id))
  } catch (error) {
    if (!disposed) feedback.value = workspaceFeedback(error, '学习笔记读取失败。')
  } finally {
    if (!disposed) busy.value = false
  }
}

async function hide() {
  if (!owner.value || busy.value || !selected.value.length) return
  if (
    !window.confirm(
      '仅从学习笔记列表移除选中条目；公式、笔记内容、收藏、识别和复习记录保留。再次保存笔记会重新显示。',
    )
  )
    return
  busy.value = true

  const expected = owner.value
  let hidden = false

  try {
    const ids = selected.value.filter((id) => rows.value.some((row) => row.id === id))

    await fetcher('/api/account/learning-notes/batch-hide', {
      method: 'POST',
      body: { ids },
      headers: { 'x-account-id': expected },
      signal: controller.signal,
      retry: 0,
    })
    if (disposed || owner.value !== expected) return
    rows.value = rows.value.filter((row) => !ids.includes(row.id))
    selected.value = []
    hidden = true
  } catch (error) {
    if (!disposed) feedback.value = workspaceFeedback(error, '移除结果未确认，请刷新核对。')
  } finally {
    if (!disposed) busy.value = false
  }
  if (hidden && !disposed && owner.value === expected) await load()
}

async function favorite(row: Page['items'][number]) {
  if (!owner.value || busy.value) return
  busy.value = true
  try {
    await fetcher('/api/account/formulas/' + row.id + '/favorite', {
      method: 'PUT',
      body: { favorite: !row.favorite },
      headers: { 'x-account-id': owner.value },
      signal: controller.signal,
      retry: 0,
    })
    if (!disposed) row.favorite = !row.favorite
  } catch (error) {
    if (!disposed) feedback.value = workspaceFeedback(error, '收藏未确认，请重新读取。')
  } finally {
    if (!disposed) busy.value = false
  }
}

onMounted(() => load())
</script>
<template>
  <PageHeader title="" back-to="/profile" />
  <LearningSpaceHero
    title="学习笔记"
    description="集中整理公式，让知识积累井井有条。"
    icon="notes"
  />
  <form class="space-search" @submit.prevent="load()">
    <button class="icon-button" aria-label="搜索学习笔记">
      <AppIcon name="search" :size="20" />
    </button>
    <input v-model="search" placeholder="搜索公式/名称/笔记" maxlength="100" :disabled="busy" />
  </form>
  <div class="space-category-chips" aria-label="笔记分类">
    <button :class="{ active: !category }" :disabled="busy" @click="selectCategory('')">
      全部 {{ total }}
    </button>
    <button
      v-for="item in categories"
      :key="item.id"
      :class="{ active: category === item.id }"
      :disabled="busy"
      @click="selectCategory(item.id)"
    >
      {{ item.name }} {{ item.count }}
    </button>
  </div>
  <div class="workspace-selection">
    <label>
      <input
        type="checkbox"
        :checked="!!rows.length && selected.length === Math.min(rows.length, 100)"
        :disabled="busy || !rows.length"
        @change="
          selected =
            selected.length === Math.min(rows.length, 100)
              ? []
              : rows.slice(0, 100).map((row) => row.id)
        "
      />
      全选
      <small>已选 {{ selected.length }} 条</small>
    </label>
    <div class="row note-actions">
      <DocumentExportAction
        :formula-ids="selected"
        :disabled="busy"
        initial-mode="study"
        initial-title="我的学习笔记"
        label="导出学习笔记"
        filled
      />
      <button class="button button-secondary" :disabled="busy || !selected.length" @click="hide">
        移除
      </button>
    </div>
  </div>
  <p v-if="feedback" class="error-text" role="alert">{{ feedback }}</p>
  <div class="stack">
    <article v-for="row in rows" :key="row.id" class="card note-card stack">
      <div class="note-heading">
        <input
          v-model="selected"
          type="checkbox"
          :value="row.id"
          :disabled="busy || (selected.length >= 100 && !selected.includes(row.id))"
          :aria-label="'选择' + row.title"
        />
        <div>
          <h2><ChatMessageContent inline :content="displayFormulaTitle(row.title, false)" /></h2>
          <p>{{ row.categoryName }}</p>
        </div>
        <button
          class="note-favorite icon-button"
          :class="{ saved: row.favorite }"
          :disabled="busy"
          :aria-label="row.favorite ? '取消收藏' : '收藏公式'"
          @click="favorite(row)"
        >
          <AppIcon name="heart" :size="22" />
        </button>
      </div>
      <div class="space-formula-stage"><MathFormula :latex="row.latex" /></div>
      <NuxtLink :to="'/formulas/' + row.id + '#learning'" class="text-button note-footer">
        查看公式与学习笔记
        <AppIcon name="chevron" :size="15" />
      </NuxtLink>
    </article>
    <EmptyState
      v-if="!busy && !rows.length && !feedback"
      primary
      icon="notes"
      title="暂无学习笔记"
      action-label="去公式库"
      action-to="/library"
    />
  </div>
  <button
    v-if="cursor"
    class="button button-secondary section"
    :disabled="busy"
    @click="load(true)"
  >
    加载更多
  </button>
  <button v-if="feedback" class="text-button section" :disabled="busy" @click="load()">
    重新读取
  </button>
</template>
<style scoped>
.note-actions {
  flex-wrap: wrap;
  justify-content: flex-end;
}
.notes-filters {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(90px, 140px) auto;
  gap: 8px;
  margin-bottom: 12px;
}
@media (max-width: 480px) {
  .notes-filters {
    grid-template-columns: minmax(0, 1fr) auto;
  }
  .notes-filters > input {
    grid-column: 1 / -1;
  }
}
.note-card {
  padding: 20px;
}
.note-heading {
  display: flex;
  align-items: center;
  gap: 12px;
}
.note-heading > div {
  flex: 1;
  min-width: 0;
}
.note-heading h2 {
  font-size: 15px;
  line-height: 1.6;
  overflow-wrap: anywhere;
}
.note-heading p {
  font-size: 12px;
  color: #aba2bc;
  margin-top: 5px;
}
.note-favorite {
  color: #fa665e;
}
.note-favorite.saved :deep(svg) {
  fill: #fa665e;
}
.note-footer {
  display: flex;
  justify-content: space-between;
  border-top: 1px solid #efecf6;
  padding-top: 14px;
  color: #a594b9;
  font-size: 13px;
}
</style>

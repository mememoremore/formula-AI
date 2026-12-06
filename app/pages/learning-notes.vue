<script setup lang="ts">
import { displayFormulaTitle } from '#shared/formula-title'
import { workspaceFeedback } from '~/utils/workspace-feedback'

definePageMeta({ middleware: 'auth', contentWidth: 'reading' })
useHead({ title: '学习笔记 · 墨析' })
await useAccountSession()

const owner = useAccountQueryOwner()
const fetcher = useAccountFetch()
const invalidate = useFormulaViewsInvalidation()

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

const search = ref('')
const category = ref('')
const categories = ref<Page['categories']>([])
const total = ref(0)
const rows = ref<Page['items']>([])
const cursor = ref<string | null>(null)
const selected = ref<string[]>([])
const busy = ref(false)
const feedback = ref('')
let mounted = false
let controller = new AbortController()

function selectCategory(id: string) {
  category.value = id
  void load()
}

watch(
  owner,
  () => {
    controller.abort()
    controller = new AbortController()
    rows.value = []
    categories.value = []
    selected.value = []
    cursor.value = null
    total.value = 0
    category.value = ''
    feedback.value = ''
    busy.value = false
    if (mounted) void load()
  },
  { flush: 'sync' },
)

async function load(more = false) {
  if (!owner.value || busy.value) return

  const expected = owner.value
  const { signal } = controller

  busy.value = true
  feedback.value = ''
  try {
    const page = await fetcher<Page>('/api/account/learning-notes', {
      query: {
        ...(more && cursor.value ? { cursor: cursor.value } : {}),
        q: search.value.trim() || undefined,
        category: category.value || undefined,
      },
      headers: { 'x-account-id': expected },
      signal,
      retry: 0,
    })

    if (signal.aborted || owner.value !== expected) return
    rows.value = more ? [...rows.value, ...page.items] : page.items
    cursor.value = page.nextCursor
    categories.value = page.categories
    total.value = page.total
    selected.value = selected.value.filter((id) => rows.value.some((row) => row.id === id))
  } catch (error) {
    if (!signal.aborted) feedback.value = workspaceFeedback(error, '学习笔记读取失败。')
  } finally {
    if (!signal.aborted) busy.value = false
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
  const { signal } = controller
  let hidden = false

  try {
    const ids = selected.value.filter((id) => rows.value.some((row) => row.id === id))

    await fetcher('/api/account/learning-notes/batch-hide', {
      method: 'POST',
      body: { ids },
      headers: { 'x-account-id': expected },
      signal,
      retry: 0,
    })
    if (signal.aborted || owner.value !== expected) return
    rows.value = rows.value.filter((row) => !ids.includes(row.id))
    selected.value = []
    hidden = true
  } catch (error) {
    if (!signal.aborted) feedback.value = workspaceFeedback(error, '移除结果未确认，请刷新核对。')
  } finally {
    if (!signal.aborted) busy.value = false
  }
  if (hidden && !signal.aborted && owner.value === expected) await load()
}

async function favorite(row: Page['items'][number]) {
  const account = owner.value

  if (!account || busy.value) return

  const { signal } = controller

  busy.value = true
  feedback.value = ''
  try {
    await fetcher('/api/account/formulas/' + row.id + '/favorite', {
      method: 'PUT',
      body: { favorite: !row.favorite },
      headers: { 'x-account-id': account },
      signal,
      retry: 0,
    })
    if (!signal.aborted && owner.value === account) {
      row.favorite = !row.favorite
      void invalidate(account)
    }
  } catch (error) {
    if (!signal.aborted) feedback.value = workspaceFeedback(error, '收藏未确认，请重新读取。')
  } finally {
    if (!signal.aborted) busy.value = false
  }
}

onMounted(() => {
  mounted = true
  void load()
})
onScopeDispose(() => controller.abort())
</script>
<template>
  <PageHeader class="learning-notes-header" title="" back-to="/profile" />
  <LearningSpaceHero
    class="learning-notes-hero"
    title="学习笔记"
    description="集中整理公式，让知识积累井井有条。"
    icon="pencil"
  />
  <form class="space-search" @submit.prevent="load()">
    <button class="icon-button" aria-label="搜索学习笔记">
      <AppIcon name="search" :size="20" />
    </button>
    <input
      v-model="search"
      aria-label="搜索公式、名称或笔记"
      placeholder="搜索公式/名称/笔记"
      maxlength="100"
      :disabled="busy"
    />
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
    <button
      type="button"
      class="text-button"
      :class="{ 'note-remove-hidden': !selected.length }"
      :disabled="busy || !selected.length"
      @click="hide"
    >
      移除
    </button>
  </div>
  <p v-if="feedback" class="error-text" role="alert">{{ feedback }}</p>
  <p v-else-if="busy && !rows.length" class="note-loading" role="status">正在读取学习笔记…</p>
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
          <h2>{{ displayFormulaTitle(row.title, false) }}</h2>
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
.learning-notes-header.page-header {
  margin-bottom: 4px;
}
.learning-notes-hero.learning-space-hero {
  padding-block: 4px 10px;
}
.note-remove-hidden {
  visibility: hidden;
}
.note-loading {
  margin: 12px 0;
  color: var(--color-text-secondary);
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

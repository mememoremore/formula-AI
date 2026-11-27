<script setup lang="ts">
import { computed, ref, toRef } from 'vue'
import { resourceIdPattern } from '#shared/resource-id'
import type { LearningRating, ReviewCard } from '#shared/schemas/learning'
import { useLearningReview } from '~/composables/useLearningReview'

const props = defineProps<{ ownerId: string }>()
const route = useRoute()
const router = useRouter()
const focused = computed(() =>
  typeof route.query.formulaId === 'string' && resourceIdPattern.test(route.query.formulaId)
    ? route.query.formulaId.toLowerCase()
    : undefined,
)
const review = useLearningReview(toRef(props, 'ownerId'), focused)
const { scope, items, error, pending, feedback, busy, nextReviewAt } = review
const activeId = ref<string>()
const active = computed(() =>
  items.value.find((card) => card.id === (focused.value ?? activeId.value)),
)
const formatter = new Intl.DateTimeFormat('zh-CN', {
  month: 'numeric',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
  timeZone: 'Asia/Shanghai',
})

async function finish(card?: ReviewCard, rating?: LearningRating['rating']) {
  if (await review.rate(card, rating)) await closeReview()
}

async function closeReview() {
  activeId.value = undefined
  if (focused.value) await router.replace('/review')
}

function changeScope(value: 'due' | 'all') {
  activeId.value = undefined
  scope.value = value
}
</script>
<template>
  <div class="stack review-list">
    <div v-if="!active && !focused" class="review-toolbar" role="group" aria-label="复习范围">
      <button
        type="button"
        class="review-scope"
        :class="{ active: scope === 'due' }"
        :aria-pressed="scope === 'due'"
        :disabled="busy || !!pending"
        @click="changeScope('due')"
      >
        待复习
      </button>
      <button
        type="button"
        class="review-scope"
        :class="{ active: scope === 'all' }"
        :aria-pressed="scope === 'all'"
        :disabled="busy || !!pending"
        @click="changeScope('all')"
      >
        已安排
      </button>
    </div>
    <p v-if="feedback" class="info-note" role="status">
      {{ feedback }}
      <template v-if="nextReviewAt">
        下次复习 · {{ formatter.format(new Date(nextReviewAt)) }}
      </template>
    </p>
    <div v-if="error" class="card review-empty">
      <p role="alert">复习列表读取失败</p>
      <button
        type="button"
        class="text-button"
        :disabled="busy || !!pending || review.query.isFetching.value"
        @click="review.reload"
      >
        重试
      </button>
    </div>
    <p v-if="review.query.isPending.value" class="info-note" role="status">正在读取复习列表…</p>
    <LearningReviewCard
      v-if="active"
      :key="active.id + ':' + active.learning.revision"
      :card="active"
      :busy="busy"
      :unresolved="pending?.id === active.id"
      @rate="finish(active, $event)"
      @confirm="finish()"
      @close="closeReview"
    />
    <template v-else>
      <article v-for="card in items" :key="card.id" class="card review-entry">
        <div>
          <h2>{{ card.title }}</h2>
          <p v-if="scope === 'all' && card.learning.nextReviewAt">
            下次复习 · {{ formatter.format(new Date(card.learning.nextReviewAt)) }}
          </p>
        </div>
        <button type="button" class="button button-secondary" @click="activeId = card.id">
          {{ scope === 'due' ? '开始复习' : '去复习' }}
        </button>
      </article>
    </template>
    <div v-if="!items.length && !error && !review.query.isPending.value" class="card review-empty">
      <div class="review-empty-icon"><AppIcon name="book" :size="22" /></div>
      <h2>
        {{
          focused
            ? '这条公式暂不可复习'
            : scope === 'due'
              ? '暂无待复习的公式'
              : '还没有加入复习的公式'
        }}
      </h2>
      <NuxtLink v-if="focused" to="/review" class="button button-secondary">返回复习列表</NuxtLink>
      <button
        v-else-if="scope === 'due'"
        type="button"
        class="button button-secondary"
        :disabled="busy || !!pending"
        @click="changeScope('all')"
      >
        查看已安排
      </button>
      <NuxtLink v-else to="/library?space=account" class="button button-secondary">
        去公式库
      </NuxtLink>
    </div>
    <button
      v-if="!active && review.query.hasNextPage.value"
      type="button"
      class="button button-white"
      :disabled="busy || !!pending || review.query.isFetchingNextPage.value"
      @click="review.query.fetchNextPage()"
    >
      {{ review.query.isFetchingNextPage.value ? '正在加载…' : '加载更多' }}
    </button>
  </div>
</template>
<style scoped>
.review-entry {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  padding: 12px 14px;
}
.review-entry h2 {
  font-size: 15px;
  overflow-wrap: anywhere;
}
.review-entry p {
  color: var(--color-text-secondary);
  font-size: 12px;
}
.review-entry button {
  flex-shrink: 0;
  min-height: 44px;
}
.review-list {
  gap: 12px;
}
.review-toolbar {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 4px;
  padding: 4px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-control);
  background: var(--color-surface);
}
.review-scope {
  min-height: 44px;
  padding: 6px 8px;
  border: 0;
  border-radius: 11px;
  background: transparent;
  color: var(--color-text-secondary);
  font-size: 14px;
  font-weight: 600;
}
.review-scope.active {
  background: var(--color-primary-soft);
  color: var(--color-primary);
}
.review-empty {
  display: grid;
  justify-items: center;
  gap: 10px;
  padding: 24px 16px;
  text-align: center;
}
.review-empty-icon {
  display: grid;
  place-items: center;
  width: 42px;
  height: 42px;
  border-radius: 12px;
  background: var(--color-primary-soft);
  color: var(--color-primary);
}
.review-empty .button {
  min-height: 44px;
  padding: 8px 14px;
}
</style>

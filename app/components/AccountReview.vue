<script setup lang="ts">
import { computed, toRef } from 'vue'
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
const { scope, items, error, pending, feedback, busy } = review
const active = computed(() => items.value.find((card) => card.id === focused.value))

async function closeReview() {
  await router.replace('/review')
}

async function finish(card?: ReviewCard, rating?: LearningRating['rating']) {
  if (await review.rate(card, rating)) await closeReview()
}

function changeScope(event: Event) {
  scope.value = (event.target as HTMLInputElement).checked ? 'all' : 'due'
}
</script>

<template>
  <div class="stack review-list">
    <section class="workspace-summary">
      <div>
        <p>{{ scope === 'all' ? '可复习卡片' : '待复习卡片' }}</p>
        <strong>{{ items.length }}</strong>
        张
        <span v-if="review.query.hasNextPage.value">以上</span>
      </div>
      <p>
        先回忆，再看答案
        <br />
        每次专注一条公式
      </p>
    </section>
    <label v-if="!focused" class="workspace-filter">
      <input
        type="checkbox"
        role="switch"
        :checked="scope === 'all'"
        :disabled="busy || !!pending"
        @change="changeScope"
      />
      提前复习未到期卡片
    </label>
    <p v-if="feedback" class="info-note" role="status">{{ feedback }}</p>
    <button
      v-if="pending && !items.some((card) => card.id === pending?.id)"
      type="button"
      class="button button-primary"
      :disabled="busy"
      @click="focused ? finish() : review.rate()"
    >
      确认原评分请求
    </button>
    <p v-if="error" class="card status-panel" role="alert">
      复习列表读取失败。
      <button
        type="button"
        class="text-button"
        :disabled="busy || !!pending"
        @click="review.reload"
      >
        重新读取
      </button>
    </p>
    <p v-else-if="review.query.isPending.value" class="info-note" role="status">
      正在读取复习卡片…
    </p>
    <LearningReviewCard
      v-else-if="active"
      :key="active.id + ':' + active.learning.revision"
      :card="active"
      :busy="busy"
      :unresolved="pending?.id === active.id"
      @rate="finish(active, $event)"
      @confirm="finish()"
      @close="closeReview"
    />
    <template v-else-if="!focused">
      <RecallReviewCard
        v-for="card in items"
        :key="card.id + ':' + card.learning.revision"
        :card="card"
        :busy="busy || (!!pending && pending.id !== card.id)"
        :unresolved="pending?.id === card.id"
        @rate="review.rate(card, $event)"
        @confirm="review.rate()"
      />
    </template>

    <EmptyState
      v-if="!items.length && !error && !review.query.isPending.value && !pending"
      :title="focused ? '这条公式暂不可复习' : '暂无待复习卡片'"
      :description="focused ? undefined : '在公式的学习资料中开启复习安排。'"
      :action-label="focused ? '返回复习列表' : '去公式库'"
      :action-to="focused ? '/review' : '/library'"
    />
    <button
      v-if="!focused && review.query.hasNextPage.value"
      type="button"
      class="button button-secondary"
      :disabled="busy || !!pending || review.query.isFetchingNextPage.value"
      @click="review.query.fetchNextPage()"
    >
      加载更多
    </button>
  </div>
</template>

<style scoped>
.review-list {
  gap: 12px;
  min-width: 0;
}
.workspace-summary {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 16px;
  padding: 20px;
  color: #8974b9;
  background: linear-gradient(110deg, #ede7fb, #f5effd);
  border-radius: var(--radius-card);
}
.workspace-summary p {
  margin: 0;
  color: var(--color-text-secondary);
  font-size: 13px;
  line-height: 1.8;
}
.workspace-summary strong {
  margin-right: 6px;
  color: #7d63b1;
  font-size: 32px;
  font-weight: 650;
}
.workspace-summary > p {
  padding-left: 18px;
  border-left: 1px solid #ded3f0;
  color: #9b88b4;
}
.workspace-filter {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 46px;
  padding: 10px 14px;
  border-radius: 14px;
  background: var(--color-surface);
  color: #837991;
  font-size: 13px;
}
.workspace-filter input {
  appearance: none;
  accent-color: var(--color-primary);
  width: 36px;
  height: 22px;
  background: #e5e5e8;
  border-radius: 99px;
  position: relative;
  transition: background 0.15s;
  flex-shrink: 0;
}
.workspace-filter input::after {
  content: '';
  position: absolute;
  width: 18px;
  height: 18px;
  top: 2px;
  left: 2px;
  background: white;
  border-radius: 50%;
  box-shadow: 0 1px 3px #0002;
  transition: transform 0.15s;
}
.workspace-filter input:checked {
  background: #9d85df;
}
.workspace-filter input:checked::after {
  transform: translateX(14px);
}
</style>

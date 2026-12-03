<script setup lang="ts">
import { resourceIdPattern } from '#shared/resource-id'

const props = defineProps<{ ownerId: string }>()
const route = useRoute()
const focused = computed(() =>
  typeof route.query.formulaId === 'string' && resourceIdPattern.test(route.query.formulaId)
    ? route.query.formulaId
    : undefined,
)
const review = useLearningReview(toRef(props, 'ownerId'), focused)
const { scope, items, error, pending, feedback, busy } = review
</script>
<template>
  <div class="stack review-list">
    <section class="workspace-summary">
      <div>
        <p>{{ scope === 'all' ? '可复习卡片' : '待复习卡片' }}</p>
        <strong>{{ review.total.value }}</strong>
        张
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
        :checked="scope === 'all'"
        :disabled="busy || !!pending"
        @change="scope = scope === 'all' ? 'due' : 'all'"
      />
      提前复习未到期卡片
    </label>
    <p v-if="feedback" class="info-note" role="status">{{ feedback }}</p>
    <p v-if="error" class="card status-panel" role="alert">
      复习列表读取失败。
      <button class="text-button" @click="review.reload">重新读取</button>
    </p>
    <p v-else-if="review.query.isPending.value" class="info-note">正在读取复习卡片…</p>
    <RecallReviewCard
      v-for="card in items"
      :key="card.id + ':' + card.learning.revision"
      :card="card"
      :busy="busy || !!pending"
      :unresolved="pending?.id === card.id"
      @rate="review.rate(card, $event)"
      @confirm="review.rate()"
    />
    <EmptyState
      v-if="!items.length && !error && !review.query.isPending.value"
      primary
      icon="review"
      title="暂无待复习卡片"
      description="在公式的学习资料中开启复习安排。"
      action-label="去公式库"
      action-to="/library"
    />
    <button
      v-if="review.query.hasNextPage.value"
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
  gap: 16px;
  min-width: 0;
}
</style>

<script setup lang="ts">
import { computed, toRef, watch } from 'vue'
import type { LearningRating, ReviewCard } from '#shared/schemas/learning'
import { useLearningReview } from '~/composables/useLearningReview'
import { reviewableLearningQuestions } from '~/utils/learning-draft'

const props = defineProps<{ ownerId: string; formulaId?: string }>()
const doing = defineModel<boolean>('doing', { required: true })
const router = useRouter()
const { showToast } = useToast()
const focused = toRef(props, 'formulaId')
const review = useLearningReview(toRef(props, 'ownerId'), focused)
const { scope, items, error, pending, feedback, busy } = review
const active = computed(() => items.value.find((card) => card.id === focused.value))
const activeKey = computed(() =>
  active.value ? active.value.id + ':' + active.value.learning.revision : '',
)

watch(activeKey, () => {
  doing.value = false
})

const listHeading = computed(() => (scope.value === 'all' ? '可复习公式' : '待复习公式'))
const cardOptions = computed(() =>
  items.value.map((card) => {
    const questionCount = reviewableLearningQuestions(card.learning.questions).length

    return {
      id: card.id,
      title: card.title,
      description: card.learning.contentChanged
        ? '学习资料待核对'
        : questionCount
          ? questionCount + ' 道自测题'
          : '回忆公式',
      symbol: card.latex.includes('\\int') ? '∫' : 'ƒ(x)',
    }
  }),
)

async function closeReview() {
  if (router.options.history.state.back === '/review') router.back()
  else await router.replace('/review')
}

async function finish(card?: ReviewCard, rating?: LearningRating['rating']) {
  if (!(await review.rate(card, rating))) return

  const next = review.nextReviewAt.value

  if (next) {
    const time = new Date(next).toLocaleString('zh-CN', {
      month: 'numeric',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    })

    feedback.value = ''
    showToast('已安排下次复习 · ' + time)
  }
  await closeReview()
}

function changeScope(event: Event) {
  scope.value = (event.target as HTMLInputElement).checked ? 'all' : 'due'
}
</script>

<template>
  <div class="stack review-list">
    <section v-if="!focused" class="workspace-summary">
      <div>
        <p>{{ scope === 'all' ? '可复习公式' : '待复习公式' }}</p>
        <strong>{{ items.length }}</strong>
        条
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
      v-if="pending && pending.id !== active?.id"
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
    <LearningReviewMaterials
      v-else-if="active && !doing && pending?.id !== active.id && !active.learning.contentChanged"
      :key="activeKey + ':' + active.learning.currentVersionId"
      :card="active"
      :owner-id="ownerId"
      @start="doing = true"
    />
    <LearningReviewCard
      v-else-if="active"
      :key="activeKey"
      :card="active"
      :busy="busy"
      :unresolved="pending?.id === active.id"
      @rate="finish(active, $event)"
      @confirm="finish()"
    />
    <section
      v-else-if="!focused && cardOptions.length"
      class="review-card-list"
      :aria-label="listHeading"
      :inert="busy || !!pending"
    >
      <h2>{{ listHeading }}</h2>
      <NuxtLink
        v-for="card in cardOptions"
        :key="card.id"
        :to="{ path: '/review', query: { formulaId: card.id } }"
        class="review-card-link"
      >
        <span class="review-card-mark" aria-hidden="true">{{ card.symbol }}</span>
        <span class="review-card-copy">
          <strong>{{ card.title }}</strong>
          <small>{{ card.description }}</small>
        </span>
        <span class="review-card-action">开始复习</span>
      </NuxtLink>
    </section>

    <EmptyState
      v-if="!items.length && !error && !review.query.isPending.value && !pending"
      :title="focused ? '这条公式暂不可复习' : '暂无待复习卡片'"
      :description="focused ? undefined : '在公式的学习资料中开启复习安排。'"
      :action-label="focused ? undefined : '去公式库'"
      :action-to="focused ? undefined : '/library'"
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
.review-card-list {
  display: grid;
  gap: 9px;
  min-width: 0;
}
.review-card-list h2 {
  margin: 0 0 2px 1px;
  font-size: 16px;
  font-weight: 670;
}
.review-card-link {
  display: grid;
  grid-template-columns: 35px minmax(0, 1fr) auto;
  align-items: center;
  gap: 9px;
  min-height: 66px;
  padding: 8px 11px;
  border: 1px solid #ebe5f1;
  border-radius: 15px;
  background: var(--color-surface);
  color: var(--color-text);
  box-shadow: 0 4px 13px rgb(54 36 82 / 4%);
}
.review-card-mark {
  display: grid;
  height: 35px;
  place-items: center;
  border-radius: 9px;
  background: #f1ebfa;
  color: #7554b2;
  font:
    italic 17px/1 Cambria,
    Georgia,
    serif;
}
.review-card-copy {
  min-width: 0;
  overflow-wrap: anywhere;
}
.review-card-copy strong {
  display: block;
  font-size: 14px;
  font-weight: 680;
  line-height: 1.35;
}
.review-card-copy small {
  display: block;
  margin-top: 3px;
  color: #716781;
  font-size: 12px;
  line-height: 1.4;
}
.review-card-action {
  padding: 5px 9px;
  border-radius: 8px;
  background: #f4effb;
  color: #6545ac;
  font-size: 12px;
  font-weight: 590;
  white-space: nowrap;
}
@media (hover: hover) {
  .review-card-link:hover {
    border-color: #d8c9ef;
  }
  .review-card-link:hover .review-card-action {
    background: #eae1f8;
  }
}
</style>

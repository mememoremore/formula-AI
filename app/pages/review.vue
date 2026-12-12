<script setup lang="ts">
import { resourceIdPattern } from '#shared/resource-id'

definePageMeta({ contentWidth: 'reading' })
useHead({ title: '公式复习 · 墨析' })

const route = useRoute()
const focused = computed(() =>
  typeof route.query.formulaId === 'string' && resourceIdPattern.test(route.query.formulaId)
    ? route.query.formulaId.toLowerCase()
    : undefined,
)

const doing = ref(false)

watch(focused, () => {
  doing.value = false
})

const session = useAccountSession()

await session

const { data: account, status, error, refresh } = session
</script>
<template>
  <PageHeader
    :title="focused ? (doing ? '复习安排' : '复习资料') : ''"
    :back-to="focused ? '/review' : '/library?space=account'"
    :back-label="focused ? '返回复习列表' : undefined"
    :exact-back="!!focused"
    class="review-header"
    :class="{ 'review-task-header': focused }"
  />
  <div v-if="!focused" class="review-intro">
    <div>
      <p class="review-eyebrow">墨析 · 学习空间</p>
      <h1 class="review-title">公式复习</h1>
      <p class="review-description">把学过的公式，慢慢变成真正掌握的知识。</p>
    </div>
    <span class="review-emblem" aria-hidden="true"><AppIcon name="review" :size="28" /></span>
  </div>
  <p v-if="status === 'pending'" class="card status-panel" role="status">正在确认账号…</p>
  <div v-else-if="error" class="card status-panel" role="alert">
    <p>暂时无法确认账号，私有复习资料已隐藏。</p>
    <button class="text-button" @click="refresh()">重新连接账号</button>
  </div>
  <AccountReview
    v-else-if="account?.user"
    :key="account.user.id"
    v-model:doing="doing"
    :owner-id="account.user.id"
    :formula-id="focused"
  />
  <NuxtLink v-else to="/login?redirect=/review" class="button button-primary">登录后复习</NuxtLink>
</template>

<style scoped>
.page-header.review-header {
  margin-bottom: 4px;
}
.page-header.review-task-header {
  margin-bottom: 14px;
}
.review-intro {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 64px;
  align-items: center;
  gap: 20px;
  padding: 6px 2px 10px;
}
.review-eyebrow {
  margin-bottom: 6px;
  color: #a69aba;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 1.5px;
}
.review-title {
  margin: 0 0 10px;
  color: #29283c;
  font-size: 25px;
  line-height: 1.4;
}
.review-description {
  color: #9892aa;
  font-size: 14px;
  line-height: 1.8;
}
.review-emblem {
  display: grid;
  place-items: center;
  width: 60px;
  height: 60px;
  border: 1px solid white;
  border-radius: 20px;
  background: linear-gradient(135deg, #ede6ff, #f5efff);
  color: #6c59e9;
  transform: rotate(6deg);
}
.review-emblem :deep(svg) {
  transform: rotate(-6deg);
}
</style>

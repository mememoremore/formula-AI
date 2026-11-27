<script setup lang="ts">
definePageMeta({ middleware: 'auth', contentWidth: 'reading' })
useHead({ title: '复习安排 · 墨析' })

const session = useAccountSession()

await session

const { data: account, status, error, refresh } = session
</script>
<template>
  <PageHeader class="review-header" title="复习安排" back-to="/library?space=account" />
  <p v-if="status === 'pending'" class="card status-panel" role="status">正在确认账号…</p>
  <div v-else-if="error" class="card status-panel" role="alert">
    <p>暂时无法确认账号，私有复习资料已隐藏。</p>
    <button class="text-button" @click="refresh()">重新连接账号</button>
  </div>
  <AccountReview v-else-if="account?.user" :key="account.user.id" :owner-id="account.user.id" />
  <NuxtLink v-else to="/login?redirect=/review" class="button button-primary">登录后复习</NuxtLink>
</template>

<style scoped>
.review-header {
  margin-bottom: 14px;
}
</style>

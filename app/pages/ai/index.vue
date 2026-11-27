<script setup lang="ts">
definePageMeta({
  middleware: 'auth',
  contentWidth: 'reading',
  alias: '/account/conversations',
})
useHead({ title: 'AI 助手 · 墨析' })

const session = useAccountSession()

await session

const ownerId = computed(() =>
  session.status.value === 'success' && !session.error.value
    ? session.data.value?.user?.id
    : undefined,
)
const intents = useNuxtApp().$chatDraft

watch(
  [session.status, () => session.data.value?.user?.id],
  ([status, id]) => {
    if (status === 'success') intents.confirmOwner(id ?? null)
  },
  { immediate: true, flush: 'sync' },
)
</script>
<template>
  <div class="ai-page">
    <AppBrand :account-user="session.data.value?.user ?? null" />
    <header class="ai-intro">
      <h1>AI 助手</h1>
      <span class="ai-star" aria-hidden="true">✧</span>
    </header>
    <div v-if="session.status.value === 'pending'" class="status-panel" role="status">
      正在确认账号…
    </div>
    <div v-else-if="session.error.value" class="status-panel" role="alert">
      <p>暂时无法连接账号服务。</p>
      <button class="text-button" @click="session.refresh()">重新连接</button>
    </div>
    <AccountConversations v-else-if="ownerId" :key="ownerId" :owner-id="ownerId" />
  </div>
</template>
<style scoped>
.ai-intro {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 3px 0 8px;
}
.ai-intro h1 {
  font-size: 26px;
  line-height: 1.4;
  margin: 2px 0;
}
.ai-star {
  font-size: 26px;
  line-height: 1;
  color: var(--color-primary);
}
</style>

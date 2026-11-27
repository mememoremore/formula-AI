<script setup lang="ts">
import { libraryView } from '#shared/navigation'

definePageMeta({
  contentWidth: 'workspace',
  middleware: 'auth',
  alias: ['/account/library', '/account/favorites', '/account/history', '/favorites', '/history'],
})
useHead({ title: '我的公式库 · 墨析' })

const route = useRoute()
const { query, search } = useLibraryFilters()
const { data: account, error, refresh, status } = useAccountSession()

await useAccountSession()
</script>
<template>
  <div class="library-brand"><AppBrand :account-user="account?.user ?? null" /></div>
  <header class="library-hero">
    <h1>我的公式库</h1>
    <div class="library-actions">
      <NuxtLink class="text-button" to="/review">复习</NuxtLink>
      <NuxtLink class="text-button library-create-link" to="/formulas/new">
        <AppIcon name="plus" :size="16" />
        创建公式
      </NuxtLink>
    </div>
  </header>
  <div v-if="error" class="card status-panel" role="alert">
    <p>账号状态暂时无法读取。</p>
    <button class="text-button" :disabled="status === 'pending'" @click="refresh()">
      重新连接账号
    </button>
  </div>
  <div v-else-if="status === 'pending'" class="card status-panel" role="status">
    正在确认公式空间…
  </div>
  <template v-else-if="account?.user">
    <LibrarySearch v-model="query" @search="search" />
    <KnowledgeGraphEntry />
    <LibraryViews />
    <template v-if="libraryView(route.query.view) === 'recent'">
      <NuxtLink to="/recognition-batches" class="text-button">查看多公式识别批次</NuxtLink>
      <AccountHistory
        :key="account.user.id + ':' + String(route.query.q || '')"
        :owner-id="account.user.id"
        :query="typeof route.query.q === 'string' ? route.query.q : ''"
      />
    </template>
    <AccountLibrary
      v-else
      :key="account.user.id + ':' + libraryView(route.query.view)"
      :kind="libraryView(route.query.view) === 'favorites' ? 'favorites' : 'library'"
      :owner-id="account.user.id"
    />
  </template>
</template>
<style scoped>
.library-brand :deep(a) {
  min-height: var(--control-hit-area);
}
.library-brand :deep(a[aria-label='查看我的资料']) {
  min-width: var(--control-hit-area);
  display: grid;
  place-items: center;
}
.library-hero {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 12px;
  margin: 0 0 10px;
}
.library-actions {
  display: flex;
  gap: 10px;
}
.library-create-link {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-height: 44px;
}
.library-create {
  margin-bottom: 8px;
}
h1 {
  font-size: 26px;
  letter-spacing: -1px;
  line-height: 1.25;
}
.library-hero p {
  font-size: 13px;
  line-height: 1.8;
  color: var(--color-text-secondary);
  margin-top: 6px;
}
.library-hero .library-kicker {
  color: var(--color-primary);
  font-size: 10px;
  letter-spacing: 0.5px;
  margin: 0 0 6px;
}
.library-hero img {
  display: block;
  width: 100%;
  height: auto;
}
@media (min-width: 390px) {
  .library-hero {
    grid-template-columns: minmax(0, 1fr) auto;
  }
  h1 {
    font-size: 28px;
  }
}
</style>

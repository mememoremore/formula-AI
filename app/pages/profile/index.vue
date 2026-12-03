<script setup lang="ts">
definePageMeta({ middleware: 'auth', contentWidth: 'reading', alias: '/account' })
useHead({ title: '我的 · 墨析' })

const session = useAccountSession()

await session

const { data: account, error, status, refresh } = session
const menus = [
  { to: '/learning-notes', label: '学习笔记', icon: 'notes' },
  { to: '/tasks', label: '任务中心', icon: 'tasks' },
  { to: '/recycle-bin', label: '回收站', icon: 'trash' },
  { to: '/settings', label: '设置', icon: 'settings' },
  { to: '/help', label: '使用帮助', icon: 'help' },
  { to: '/feedback', label: '意见反馈', icon: 'message' },
  { to: '/about', label: '关于项目', icon: 'info' },
] as const
const fetcher = useRequestFetch()
const { data: stats, error: statsError } = await useAsyncData(
  computed(() => 'account-profile-stats-' + (account.value?.user?.id ?? 'none')),
  () =>
    account.value?.user
      ? fetcher<{
          ownerId: string
          formulas: number
          favorites: number
          conversations: number
          dueReviews: number
        }>('/api/account/profile-stats', { retry: 0, timeout: 12000 })
      : Promise.resolve(null),
  { getCachedData: () => undefined },
)

const dueReviews = computed(() =>
  !statsError.value && stats.value?.ownerId === account.value?.user?.id
    ? stats.value?.dueReviews
    : undefined,
)

function count(key: 'formulas' | 'favorites' | 'conversations') {
  return !statsError.value && stats.value?.ownerId === account.value?.user?.id
    ? stats.value?.[key] + ' 条'
    : '—'
}

const personal = [
  { to: '/library?space=account', label: '我的公式', count: 'formulas', icon: 'book' },
  {
    to: '/library?space=account&view=favorites',
    label: '我的收藏',
    count: 'favorites',
    icon: 'heart',
  },
  { to: '/ai?space=account', label: '学习对话', count: 'conversations', icon: 'sparkles' },
] as const
</script>
<template>
  <div class="profile-page">
    <div class="profile-brand">
      <AppBrand :avatar="false" :account-user="account?.user ?? null" />
    </div>
    <div v-if="status === 'pending'" class="card status-panel" role="status">正在确认账号…</div>
    <div v-else-if="error" class="card status-panel" role="alert">
      <h1>暂时无法确认账号</h1>
      <p>私有资料已隐藏，请重新连接；这里不会切换成游客资料。</p>
      <button class="text-button" @click="refresh()">重新加载账号</button>
    </div>
    <section v-else class="profile-hero" aria-label="个人资料">
      <UserAvatar :user="account?.user" :size="56" />
      <div class="profile-identity">
        <h1>{{ account?.user?.name || '保持好奇，探索公式' }}</h1>
        <p v-if="account?.user?.email" class="profile-email">{{ account.user.email }}</p>
      </div>
      <div v-if="account?.user" class="profile-actions">
        <span class="profile-decoration" aria-hidden="true">✧</span>
        <NuxtLink to="/profile/edit" class="edit-profile"><span>编辑资料</span></NuxtLink>
      </div>
      <NuxtLink v-else to="/login?redirect=/profile" class="button button-primary sign-in-profile">
        登录，开启公式空间
      </NuxtLink>
    </section>
    <section class="review-entry" aria-label="间隔复习">
      <div class="review-copy">
        <h2>
          <AppIcon name="review" :size="17" />
          间隔复习
        </h2>
        <p v-if="dueReviews !== undefined" class="review-summary">
          <template v-if="dueReviews > 0">
            今天有
            <strong>{{ dueReviews }}</strong>
            条公式待复习
          </template>
          <template v-else>今天没有待复习的公式，继续积累吧！</template>
        </p>
      </div>
      <NuxtLink to="/review" class="review-button">
        <span class="button button-primary">{{ dueReviews ? '查看待复习' : '进入复习' }}</span>
      </NuxtLink>
    </section>
    <section
      v-if="status !== 'pending' && !error && account?.user"
      class="profile-shortcuts"
      aria-label="我的学习记录"
    >
      <NuxtLink v-for="item in personal" :key="item.to" :to="item.to" class="card shortcut">
        <AppIcon :name="item.icon" :size="22" />
        <strong>{{ item.label }}</strong>
        <span>{{ count(item.count) }}</span>
      </NuxtLink>
    </section>
    <div class="card menu-list section">
      <NuxtLink v-for="item in menus" :key="item.to" :to="item.to" class="menu-item">
        <AppIcon :name="item.icon" :size="20" />
        <span>{{ item.label }}</span>
        <AppIcon name="chevron" :size="17" class="menu-chevron" />
      </NuxtLink>
    </div>
  </div>
</template>
<style scoped>
.review-entry {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 76px;
  align-items: center;
  gap: 16px;
  padding: 24px;
  margin-block: 20px;
}
.review-copy {
  min-width: 0;
  display: grid;
  gap: 12px;
}
.review-copy h2 {
  display: flex;
  align-items: center;
  gap: 8px;
}
.review-copy .review-summary {
  margin: 0;
  font-size: 13px;
}
.review-button {
  justify-self: start;
}
.review-button .button {
  min-height: 44px;
  padding: 10px 20px;
}
.review-art {
  max-width: 76px;
  overflow: hidden;
}

.profile-brand {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 14px;
}
.profile-brand :deep(.app-brand) {
  margin-bottom: 0;
}
.profile-settings {
  color: var(--color-text-secondary);
}
.profile-hero {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  gap: 10px;
  margin-bottom: 14px;
}
.profile-identity {
  min-width: 0;
}
.profile-hero h1 {
  font-size: 19px;
  line-height: 1.35;
  overflow-wrap: anywhere;
}
.profile-email {
  margin-top: 3px;
  color: var(--color-text-secondary);
  font-size: 12px;
  line-height: 1.55;
  overflow-wrap: anywhere;
}
.profile-actions {
  display: flex;
  align-items: center;
  gap: 5px;
}
.profile-decoration {
  color: #baa8ff;
  font-size: 22px;
  line-height: 1;
}
.edit-profile {
  display: inline-flex;
  align-items: center;
  min-height: 44px;
  border-radius: 8px;
  color: var(--color-primary);
  font-size: 12px;
  white-space: nowrap;
}
.edit-profile span {
  padding: 5px 8px;
  border: 1px solid #dcd2ff;
  border-radius: 8px;
  background: #ffffff90;
}
.sign-in-profile {
  grid-column: 2 / -1;
  justify-self: start;
}
.review-entry {
  --review-accent: #7854d1;

  display: grid;
  grid-template-columns: minmax(0, 1fr) 76px;
  align-items: center;
  gap: 14px;
  min-height: 128px;
  margin-bottom: 11px;
  padding: 24px;
  border: 1px solid #e3daf5;
  border-radius: 16px;
  background: var(--gradient-feature-card);
  box-shadow: 0 3px 9px #4329810d;
}
.review-copy {
  display: grid;
  justify-items: start;
}
.review-copy h2 {
  display: flex;
  align-items: center;
  gap: 7px;
  font-size: 17px;
  line-height: var(--line-height-heading);
}
.review-copy h2 .app-icon,
.review-art {
  color: var(--review-accent);
}
.review-summary {
  margin: 5px 0;
  font-size: 13px;
  color: var(--color-text-secondary);
  line-height: 1.55;
}
.review-summary strong {
  color: var(--color-text);
  font-weight: 650;
}
.review-button {
  display: inline-flex;
  align-items: center;
  min-height: var(--control-hit-area);
  border-radius: 9px;
}
.review-button > .button {
  min-height: 44px;
  padding: 8px 18px;
  border-radius: 9px;
  font-size: var(--font-size-caption);
  font-weight: 650;
}
.review-art {
  display: grid;
  justify-items: center;
  gap: 6px;
  min-width: 76px;
  margin-right: 5px;
}
.review-mark {
  padding: 1px 0;
  font-size: 31px;
}
.review-marks {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 51px;
  height: 9px;
}
.review-marks::before {
  content: '';
  position: absolute;
  inset: 4px 0 auto;
  border-top: 1px solid currentColor;
  opacity: 0.26;
}
.review-marks span {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: currentColor;
  opacity: 0.34;
}
.review-marks span:nth-child(2) {
  opacity: 0.68;
}
.profile-shortcuts {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
}
.shortcut {
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  gap: 6px;
  padding: 10px 4px;
  color: var(--color-primary);
}
.shortcut strong {
  font-size: 14px;
  color: var(--color-text);
}
.shortcut span {
  font-size: 12px;
  color: var(--color-text-secondary);
}
.menu-item {
  min-height: 48px;
  padding: 8px 12px;
}
.profile-page > .menu-list.section {
  margin-top: 12px;
  border-radius: 12px;
}
.status-panel h1 {
  font-size: 22px;
}
.status-panel p {
  line-height: 1.8;
}
.review-entry {
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 18px;
  padding: 22px;
  min-height: 120px;
}
.review-entry > .review-button {
  align-self: center;
  justify-self: end;
}
.review-entry .review-button > .button {
  min-height: 46px;
  border-radius: 15px;
  font-size: 14px;
  font-weight: 500;
  padding: 10px 20px;
}
@media (max-width: 420px) {
  .review-entry {
    gap: 12px;
    padding: 18px;
  }
  .review-entry .review-button > .button {
    padding-inline: 14px;
  }
}
</style>

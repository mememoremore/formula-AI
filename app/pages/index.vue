<script setup lang="ts">
import { recognitionHistoryTitle, recognitionResultPresentation } from '#shared/recognition-result'

const workspace = useAccountSession()
const route = useRoute()

await useAccountSession()

const home = useHomeOverview(workspace)
const { recent, loading } = home
const labels = { QUEUED: '排队中', PROCESSING: '识别中', COMPLETED: '已完成', FAILED: '识别失败' }
const { error: sessionError, status: sessionStatus } = home.session

await home.request
</script>
<template>
  <div class="home-brand">
    <AppBrand :account-user="home.session.data.value?.user ?? null" />
  </div>
  <HomeHero :camera-to="home.cameraTo" />
  <HomePersonalRecommendations
    v-if="!sessionError && home.session.data.value?.user && !route.query.recommendationFormula"
    :key="home.session.data.value.user.id"
    :owner-id="home.session.data.value.user.id"
    @saved="home.retryRecent"
  />
  <HomeFormulaRecommendations
    v-if="!sessionError && home.session.data.value?.user && route.query.recommendationFormula"
    :key="home.session.data.value.user.id + ':legacy'"
    :owner-id="home.session.data.value.user.id"
    :formulas="recent.formulas"
    @saved="home.retryRecent"
  />
  <section class="home-recents" aria-labelledby="home-recents-title" :aria-busy="loading">
    <div class="section-heading">
      <div>
        <h2 id="home-recents-title">最近识别</h2>
      </div>
      <NuxtLink to="/library?view=recent" class="text-button">
        全部记录
        <AppIcon name="arrowRight" :size="14" />
      </NuxtLink>
    </div>
    <div v-if="sessionError" class="card status-panel home-feedback" role="alert">
      <h3>账号状态暂时无法确认</h3>
      <p>请重新连接后读取你的记录。</p>
      <button
        class="text-button"
        :disabled="sessionStatus === 'pending'"
        @click="home.retrySession"
      >
        重新连接账号
      </button>
    </div>
    <div v-else-if="loading" class="stack home-loading" role="status" aria-label="正在读取首页记录">
      <div v-for="index in 2" :key="index" class="card loading-card" aria-hidden="true">
        <div class="skeleton" />
        <div class="skeleton" />
        <div class="skeleton" />
      </div>
      <span class="sr-only">正在读取你的记录</span>
    </div>
    <div v-else class="stack home-records">
      <div
        v-if="recent.failed.includes('recognitions') || home.request.error.value"
        class="card status-panel home-feedback"
        role="alert"
      >
        <h3>最近识别暂时未能读取</h3>
        <p>请重试，已有识别记录仍保存在账号中。</p>
        <button class="text-button" @click="home.retryRecent">重试最近记录</button>
      </div>
      <RecentEntryCard
        v-for="item in recent.recognitions"
        :key="item.id"
        label=""
        :title="recognitionHistoryTitle(item)"
        :subtitle="
          item.createdAt.slice(0, 10) +
          ' · ' +
          (recognitionResultPresentation(item)?.label || labels[item.status])
        "
        formula
        :latex="item.latex ?? undefined"
        :to="
          item.formulaId && item.status === 'COMPLETED'
            ? '/formulas/' + item.formulaId
            : '/recognitions/' + item.id
        "
      />
      <div
        v-if="
          !recent.failed.includes('recognitions') &&
          !home.request.error.value &&
          !recent.recognitions.length
        "
        class="card"
      >
        <EmptyState
          title="还没有识别记录，快去体验吧~"
          description="拍照或上传公式图片，最近10条识别记录会显示在这里。"
          action-label="去识别"
          :action-to="home.uploadTo"
        />
      </div>
    </div>
  </section>
</template>
<style scoped>
.home-recents :deep(.empty-state .button) {
  min-width: 156px;
  min-height: 50px;
  color: white;
  background: var(--gradient-primary);
  box-shadow: var(--shadow-button);
}
.home-recents :deep(.empty-state p) {
  font-size: 13px;
}

.home-brand :deep(a) {
  min-height: var(--control-hit-area);
}
.home-brand :deep(a[aria-label='查看我的资料']) {
  display: grid;
  place-items: center;
  min-width: var(--control-hit-area);
}
.home-recents {
  margin-top: 20px;
}
.section-heading {
  align-items: center;
}
.home-recents .section-heading {
  min-height: 44px;
}
.home-recents .section-heading > .text-button {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  white-space: nowrap;
}
.section-heading h2 {
  font-size: 16px;
}
.home-records {
  gap: 16px;
}
.home-feedback {
  border: 1px solid var(--color-border);
  color: var(--color-text-secondary);
  padding: 20px;
}
.home-feedback h3 {
  color: var(--color-text);
  margin-bottom: 6px;
}
.loading-card {
  padding: 24px;
  display: grid;
  gap: 16px;
  min-height: 150px;
}
.loading-card .skeleton:first-child {
  width: 40%;
}
.loading-card .skeleton:last-child {
  width: 65%;
}
.home-note {
  margin: 24px 0 0;
  color: var(--color-text-secondary);
  font-size: 11px;
  text-align: center;
  line-height: 1.8;
}
</style>

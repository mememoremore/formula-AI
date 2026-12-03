<script setup lang="ts">
definePageMeta({ middleware: 'auth', contentWidth: 'reading' })
useHead({ title: '知识图谱 · 墨析' })

const { data: account, status, error, refresh } = await useAccountSession()
</script>

<template>
  <PageHeader v-if="!account?.user || error" title="知识图谱" back-to="/library" />
  <div v-if="error" class="card status-panel" role="alert">
    <p>账号状态暂时无法读取。</p>
    <button type="button" class="text-button" @click="refresh()">重新连接账号</button>
  </div>
  <KnowledgeGraphWorkspace
    v-else-if="account?.user"
    :key="account.user.id"
    :owner-id="account.user.id"
  />
  <p v-else-if="status === 'pending'" role="status">正在确认账号…</p>
</template>

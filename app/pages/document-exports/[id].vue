<script setup lang="ts">
definePageMeta({ middleware: 'auth', bottomNav: false, contentWidth: 'reading' })
useHead({ title: '文档导出 · 墨析' })

const route = useRoute()
const session = useAccountSession()

await session

const owner = computed(() =>
  session.status.value === 'success' && !session.error.value
    ? session.data.value?.user?.id
    : undefined,
)
const id = computed(() => String(route.params.id))
</script>
<template>
  <PageHeader title="文档导出" back-to="/tasks" />
  <DocumentExportTask v-if="owner" :id="id" :key="owner + ':' + id" :owner-id="owner" />
  <div v-else class="card status-panel" role="alert">
    <p>暂时无法确认账号，私有文档已隐藏。</p>
    <button type="button" class="text-button" @click="session.refresh()">重新连接账号</button>
  </div>
</template>

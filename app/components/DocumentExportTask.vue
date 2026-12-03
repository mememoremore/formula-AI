<script setup lang="ts">
import { displayFormulaTitle } from '#shared/formula-title'
import { computed, onScopeDispose, ref, toRef } from 'vue'
import { useQuery } from '@tanstack/vue-query'
import { documentQueryOptions } from '~/queries/document-queries'
import { currentQueryData, isAccountQueryDenied } from '~/queries/formula-queries'
import { useAccountQueryOwner } from '~/composables/useAccountQueryOwner'
import { useAccountFetch } from '~/composables/useAccountFetch'
import { workspaceFeedback } from '~/utils/workspace-feedback'

const props = defineProps<{ id: string; ownerId: string }>()
const owner = useAccountQueryOwner(toRef(props, 'ownerId'))
const fetcher = useAccountFetch()
const client = useNuxtApp().$queryClient
const options = computed(() => documentQueryOptions(owner.value, props.id, fetcher))
const query = useQuery(options, client)
const task = computed(() =>
  owner.value && !isAccountQueryDenied(query.error.value)
    ? currentQueryData(client, options.value.queryKey, query.data.value)
    : undefined,
)
const downloading = ref(false)
const feedback = ref('')
const labels = {
  QUEUED: '等待生成',
  PROCESSING: '正在生成',
  COMPLETED: '文档已生成',
  FAILED: '生成失败',
}
let active: AbortController | undefined
let disposed = false
const urls = new Set<string>()

onScopeDispose(() => {
  disposed = true
  active?.abort()
  urls.forEach((url) => URL.revokeObjectURL(url))
})

async function download() {
  if (!owner.value || !task.value || task.value.status !== 'COMPLETED' || downloading.value) return

  const account = owner.value
  const id = props.id

  active = new AbortController()
  downloading.value = true
  feedback.value = ''
  try {
    const blob = await fetcher<Blob>('/api/account/document-exports/' + id + '/download', {
      headers: { 'x-account-id': account },
      signal: active.signal,
      responseType: 'blob',
      retry: 0,
      timeout: 30000,
    })

    if (disposed || account !== owner.value || id !== props.id) return

    const url = URL.createObjectURL(blob)

    urls.add(url)

    const link = document.createElement('a')

    link.href = url
    link.download =
      task.value.title
        .replaceAll(String.fromCharCode(92), '-')
        .replace(/[:*?"<>|/]/g, '-')
        .slice(0, 100) + '.docx'
    link.click()
  } catch (error) {
    if (!disposed && account === owner.value)
      feedback.value = workspaceFeedback(error, '下载失败，文档已保留，可以重新下载。')
  } finally {
    if (!disposed) downloading.value = false
  }
}
</script>
<template>
  <section class="card stack document-task" aria-label="文档导出任务">
    <p v-if="query.isPending.value" role="status">正在读取文档任务…</p>
    <p v-if="query.error.value" class="error-text" role="alert">
      任务读取失败，已隐藏未确认的数据。
    </p>
    <template v-if="task && !query.error.value">
      <h2>{{ displayFormulaTitle(task.title, false) }}</h2>
      <h3>{{ labels[task.status] }}</h3>
      <p>
        {{ task.itemCount }}条公式 · {{ task.mode === 'study' ? '学习清单' : '公式合集' }} ·
        {{ task.format === 'editable' ? '可编辑公式' : '公式图片' }}
      </p>
      <p v-if="task.appended" class="info-note">内容追加至原文档末尾，下载为新文件。</p>
      <p v-if="task.status === 'QUEUED' || task.status === 'PROCESSING'" role="status">
        可以离开页面，稍后从任务中心回来查看。
      </p>
      <p v-if="task.errorMessage" role="alert">{{ task.errorMessage }}</p>
      <button
        v-if="task.status === 'COMPLETED'"
        type="button"
        class="button button-primary"
        :disabled="downloading"
        @click="download"
      >
        {{ downloading ? '正在下载…' : '下载Word文档' }}
      </button>
      <NuxtLink v-if="task.status === 'FAILED'" to="/library" class="text-button">
        重新选择公式后导出
      </NuxtLink>
    </template>
    <p v-if="feedback" role="status">{{ feedback }}</p>
    <div class="task-footer">
      <button
        type="button"
        class="text-button"
        :disabled="query.isFetching.value"
        @click="query.refetch()"
      >
        刷新任务状态
      </button>
      <NuxtLink to="/tasks" class="text-button">返回任务中心</NuxtLink>
    </div>
  </section>
</template>
<style scoped>
.document-task {
  padding: 24px;
  gap: 16px;
  min-width: 0;
}
.task-footer {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 16px;
}
h2,
p {
  overflow-wrap: anywhere;
}
h2 {
  font-size: 22px;
}
h3 {
  font-size: 18px;
}
button {
  min-height: 44px;
}
</style>

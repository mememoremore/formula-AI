<script setup lang="ts">
import type { LearningProfile } from '#shared/schemas/learning-profile'
import { workspaceFeedback } from '~/utils/workspace-feedback'

const props = defineProps<{ ownerId: string }>()
const fetcher = useAccountFetch()
const grade = ref(''),
  purpose = ref(''),
  revision = ref(0),
  busy = ref(false),
  feedback = ref('')
const loaded = ref(false)
let disposed = false
const controller = new AbortController()

onScopeDispose(() => {
  disposed = true
  controller.abort()
})

async function load() {
  busy.value = true
  feedback.value = ''
  try {
    const value = await fetcher<LearningProfile>('/api/account/learning-profile', {
      signal: controller.signal,
      retry: 0,
      headers: { 'x-account-id': props.ownerId },
    })

    if (disposed) return
    grade.value = value.grade
    purpose.value = value.learningPurpose
    revision.value = value.revision
    loaded.value = true
  } catch (error) {
    if (!disposed) feedback.value = workspaceFeedback(error, '学习资料读取失败，请重试。')
  } finally {
    if (!disposed) busy.value = false
  }
}

async function save() {
  if (busy.value || !loaded.value) return
  busy.value = true
  feedback.value = ''
  try {
    const result = await fetcher<LearningProfile>('/api/account/learning-profile', {
      method: 'PUT',
      body: {
        grade: grade.value,
        learningPurpose: purpose.value,
        expectedRevision: revision.value,
      },
      headers: { 'x-account-id': props.ownerId },
      signal: controller.signal,
      retry: 0,
    })

    if (disposed) return
    revision.value = result.revision
    feedback.value = '已保存'
  } catch (error) {
    if (!disposed) feedback.value = workspaceFeedback(error, '保存未确认，输入已保留，请重新核对。')
  } finally {
    if (!disposed) busy.value = false
  }
}

onMounted(load)
</script>
<template>
  <section class="card learning-profile stack">
    <h2>学习资料与目的</h2>
    <form class="stack" @submit.prevent="save">
      <label>
        <span class="field-label">所在年级（选填）</span>
        <input
          v-model="grade"
          class="input"
          maxlength="80"
          placeholder="例如：大一、高三"
          :disabled="busy || !loaded"
        />
      </label>
      <label>
        <span class="field-label">学习目的（选填）</span>
        <MathTextEditor
          v-model="purpose"
          hide-insert
          class="input"
          maxlength="2000"
          rows="3"
          placeholder="例如：巩固高等数学，准备考研"
          :disabled="busy || !loaded"
        />
      </label>
      <p v-if="feedback" class="info-note" role="status">{{ feedback }}</p>
      <button class="button button-primary" :disabled="busy || !loaded">
        {{ busy ? '正在处理…' : '保存学习资料' }}
      </button>
      <button v-if="feedback" class="text-button" type="button" :disabled="busy" @click="load">
        重新读取
      </button>
    </form>
  </section>
</template>
<style scoped>
.learning-profile {
  padding: 20px;
  margin-top: 20px;
}
</style>

<script setup lang="ts">
import { displayFormulaTitle } from '#shared/formula-title'
import type { PersonalRecommendationView } from '#shared/schemas/personal-recommendations'
import { workspaceFeedback } from '~/utils/workspace-feedback'

const props = defineProps<{ ownerId: string }>()
const emit = defineEmits<{ saved: [] }>()
const fetcher = useAccountFetch()
const invalidate = useFormulaViewsInvalidation()
const { showToast } = useToast()
let observedTaskId: string | undefined
const value = ref<PersonalRecommendationView>(),
  busy = ref(false),
  feedback = ref(''),
  details = ref(false)
const pending = ref<{ requestKey: string; fingerprint: string; excludeLatex: string } | null>(null)
const storageKey = 'personal-recommendation-' + props.ownerId
const running = computed(() => ['QUEUED', 'PROCESSING'].includes(value.value?.task?.status ?? ''))
const candidate = computed(() => value.value?.task?.candidate)
let disposed = false,
  timer: ReturnType<typeof setTimeout> | undefined
const controller = new AbortController()

onScopeDispose(() => {
  disposed = true
  controller.abort()
  clearTimeout(timer)
})

async function read() {
  try {
    const result = await fetcher<PersonalRecommendationView>(
      '/api/account/personal-recommendations',
      { headers: { 'x-account-id': props.ownerId }, signal: controller.signal, retry: 0 },
    )

    if (disposed) return
    if (result.task?.status === 'FAILED' && result.task.id === observedTaskId) {
      showToast(result.task.errorMessage || '本次推荐未完成，请重试或到任务中心查看原因。')
      observedTaskId = undefined
    }
    value.value = result
    if (running.value) observedTaskId = result.task?.id
    if (running.value) timer = setTimeout(read, 1500)
  } catch (error) {
    if (!disposed) feedback.value = workspaceFeedback(error, '推荐读取失败，请重新读取。')
  }
}

async function generate() {
  if (busy.value || running.value) return
  busy.value = true
  feedback.value = ''
  try {
    if (!value.value) await read()
    if (!value.value) return
    pending.value ??= {
      requestKey: crypto.randomUUID(),
      fingerprint: value.value.fingerprint,
      excludeLatex: candidate.value?.latex ?? '',
    }
    sessionStorage.setItem(storageKey, JSON.stringify(pending.value))

    const result = await fetcher<PersonalRecommendationView>(
      '/api/account/personal-recommendations',
      {
        method: 'POST',
        body: pending.value,
        headers: { 'x-account-id': props.ownerId },
        signal: controller.signal,
        retry: 0,
        timeout: 20000,
      },
    )

    if (disposed) return
    value.value = result
    observedTaskId = result.task?.id
    pending.value = null
    sessionStorage.removeItem(storageKey)
    details.value = false
    clearTimeout(timer)
    timer = setTimeout(read, 1000)
  } catch (error) {
    if (!disposed) {
      feedback.value = workspaceFeedback(error, '请求结果未确认，点击确认原请求。')

      const status =
        (error as { statusCode?: number; status?: number }).statusCode ??
        (error as { status?: number }).status

      if (status && status >= 400 && status < 500 && status !== 408) {
        pending.value = null
        sessionStorage.removeItem(storageKey)
        await read()
      }
    }
  } finally {
    if (!disposed) busy.value = false
  }
}

async function save() {
  const task = value.value?.task

  if (!task || !candidate.value || busy.value) return
  busy.value = true
  try {
    const result = await fetcher<{ id: string }>(
      '/api/account/personal-recommendations/' + task.id + '/save',
      {
        method: 'POST',
        headers: { 'x-account-id': props.ownerId },
        signal: controller.signal,
        retry: 0,
      },
    )

    if (disposed) return
    task.savedId = result.id
    await invalidate(props.ownerId)
    emit('saved')
    await navigateTo('/formulas/' + result.id)
  } catch (error) {
    if (!disposed) feedback.value = workspaceFeedback(error, '保存未确认，请重试核对。')
  } finally {
    if (!disposed) busy.value = false
  }
}

onMounted(async () => {
  try {
    const raw = sessionStorage.getItem(storageKey)

    if (raw) {
      const parsed = await import('#shared/schemas/personal-recommendations')
      const recovered = parsed.personalInputSchema.safeParse(JSON.parse(raw))

      if (recovered.success) pending.value = recovered.data
      else sessionStorage.removeItem(storageKey)
    }
  } catch {
    feedback.value = '无法读取上次提交，请先核对任务中心。'
  }
  await read()
})
</script>
<template>
  <section id="recommendations" class="section personal-recommendations" aria-label="为你发现">
    <div class="section-heading"><h2>为你发现</h2></div>
    <article class="card recommendation-card stack" aria-live="polite">
      <template v-if="candidate">
        <span class="recommendation-badge">
          {{ value?.task?.isMock ? '模拟推荐 · 请核对' : 'AI推荐 · 请核对' }}
        </span>
        <h3>
          <ChatMessageContent :content="candidate.title.replace(/[（(]由[\s\S]*$/u, '').trim()" />
        </h3>
        <div class="recommendation-formula"><MathFormula :latex="candidate.latex" /></div>
        <h4>为什么推荐</h4>
        <ChatMessageContent :content="candidate.reason" />
        <template v-if="candidate.conditions">
          <h4>适用条件</h4>
          <ChatMessageContent :content="candidate.conditions" />
        </template>
        <button
          v-if="candidate.steps.length || value?.task?.sources.length"
          class="text-button recommendation-details"
          :aria-expanded="details"
          @click="details = !details"
        >
          {{ details ? '收起来源与推导 −' : '查看来源与推导 +' }}
        </button>
        <div v-if="details" class="stack">
          <NuxtLink
            v-for="source in value?.task?.sources"
            :key="source.id"
            :to="'/formulas/' + source.id"
            class="text-button"
          >
            来源 · {{ displayFormulaTitle(source.title, false) }}
          </NuxtLink>
          <div v-for="(step, index) in candidate.steps" :key="index">
            <MathFormula :latex="step.latex" />
            <ChatMessageContent :content="step.explanation" />
          </div>
        </div>
        <p v-if="value?.task && !value.task.applicable && !value.task.savedId" class="info-note">
          学习资料或公式已更新，请重新推荐后保存。
        </p>
        <div class="candidate-actions">
          <button class="button button-secondary" :disabled="busy || running" @click="generate">
            {{ pending ? '确认原请求' : '换一个' }}
          </button>
          <NuxtLink
            v-if="value?.task?.savedId"
            :to="'/formulas/' + value.task.savedId"
            class="button button-primary"
          >
            查看已保存公式
          </NuxtLink>
          <button
            v-else
            class="button button-primary"
            :disabled="busy || running || !value?.task?.applicable"
            @click="save"
          >
            加入公式库
          </button>
        </div>
      </template>
      <div v-else class="discovery-empty">
        <span class="discovery-icon"><AppIcon name="compass" :size="28" /></span>
        <h3>发现新的学习方向</h3>
        <p>结合你的年级、学习目的与已有公式，推荐下一条值得学习的公式。</p>
        <button
          class="button button-primary"
          :disabled="busy || running || (!value && !pending)"
          @click="generate"
        >
          {{ busy ? '正在确认…' : running ? '正在推荐…' : pending ? '确认原推荐请求' : '一键推荐' }}
        </button>
      </div>
      <p v-if="feedback" class="info-note" role="status">
        {{ feedback }}
      </p>
      <button v-if="feedback" class="text-button" :disabled="busy" @click="read">
        重新读取推荐
      </button>
    </article>
  </section>
</template>
<style scoped>
.discovery-empty p {
  font-size: 13px;
}
.discovery-empty > .button {
  min-width: 156px;
  min-height: 50px;
}
.recommendation-card :deep(.message-content) {
  color: var(--color-text-secondary);
  font-size: 13px;
}

.personal-recommendations {
  margin-top: 24px;
}
.section-heading h2 {
  font-size: 16px;
}
.recommendation-card {
  padding: 24px 20px;
}
.recommendation-badge {
  align-self: flex-start;
  width: fit-content;
  padding: 6px 10px;
  border-radius: 9px;
  background: var(--color-primary-soft);
  color: var(--color-primary);
  font-size: 12px;
}
.recommendation-card h3 {
  font-size: 17px;
  line-height: 1.6;
}
.recommendation-card h4 {
  margin: 0;
  font-size: 12px;
  font-weight: 500;
  color: var(--color-text-secondary);
}
.recommendation-formula {
  min-width: 0;
  padding: 16px 12px;
  border-radius: 14px;
  background: #f9f7fd;
  overflow-x: auto;
}
.recommendation-details {
  border-top: 1px solid var(--color-border);
  padding-top: 14px;
  text-align: left;
}
.discovery-empty {
  display: flex;
  align-items: center;
  flex-direction: column;
  gap: 18px;
  text-align: center;
  padding: 10px 0;
}
.discovery-empty p {
  color: var(--color-text-secondary);
  line-height: 1.8;
}
.discovery-icon {
  display: grid;
  place-items: center;
  width: 56px;
  height: 56px;
  border-radius: 18px;
  background: var(--color-primary-soft);
  color: var(--color-primary);
}
.candidate-actions {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}
</style>

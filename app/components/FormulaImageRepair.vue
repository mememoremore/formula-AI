<script setup lang="ts">
import type { SavedFormula } from '#shared/types/workspace'
import type { RepairTaskView } from '#shared/schemas/formula-repair'
import { repairInputSchema } from '#shared/schemas/formula-repair'

const props = defineProps<{ formula: SavedFormula; ownerId: string }>()
const emit = defineEmits<{ saved: [] }>()
const fetcher = useAccountFetch()
const toastScope = 'formula-repair'
const { showToast } = useToast(toastScope)
const endpoint = `/api/account/formulas/${props.formula.id}/repair`
const storageKey = `formula-repair-${props.ownerId}-${props.formula.id}`
const task = ref<RepairTaskView | null>(null),
  domain = ref(''),
  busy = ref(false),
  readFailed = ref(false),
  ready = ref(false)
const pending = ref<{ requestKey: string; expectedVersionId: string; domain: string } | null>(null)
const current = computed(() => props.formula.versions.at(-1)!)
const running = computed(
  () => task.value?.status === 'QUEUED' || task.value?.status === 'PROCESSING',
)
const controller = new AbortController()
let disposed = false,
  timer: ReturnType<typeof setTimeout> | undefined

onScopeDispose(() => {
  disposed = true
  controller.abort()
  clearTimeout(timer)
})

async function read() {
  try {
    const result = await fetcher<RepairTaskView | null>(endpoint, {
      headers: { 'x-account-id': props.ownerId },
      signal: controller.signal,
      retry: 0,
      timeout: 12000,
    })

    if (disposed) return

    const newError =
      result?.id !== task.value?.id || result?.errorMessage !== task.value?.errorMessage

    task.value = result
    readFailed.value = false
    if (newError && result?.errorMessage) showToast(result.errorMessage)

    clearTimeout(timer)
    if (running.value) timer = setTimeout(read, 1500)
  } catch (error) {
    if (!disposed) {
      readFailed.value = true
      showToast(workspaceFeedback(error, '纠错记录读取失败。'))
    }
  }
}

async function propose() {
  if (busy.value || running.value || !ready.value) return
  clearTimeout(timer)
  if (!pending.value && !domain.value.trim()) {
    showToast('请输入公式所属领域。')
    return
  }
  busy.value = true
  try {
    pending.value ??= {
      requestKey: crypto.randomUUID(),
      expectedVersionId: current.value.id,
      domain: domain.value.trim(),
    }
    sessionStorage.setItem(storageKey, JSON.stringify(pending.value))

    const result = await fetcher<RepairTaskView>(endpoint, {
      method: 'POST',
      body: pending.value,
      headers: { 'x-account-id': props.ownerId },
      signal: controller.signal,
      retry: 0,
      timeout: 20000,
    })

    if (disposed) return
    task.value = result
    pending.value = null
    sessionStorage.removeItem(storageKey)
    timer = setTimeout(read, 1000)
  } catch (error) {
    if (!disposed) {
      showToast(workspaceFeedback(error, '请求结果待确认，请确认原请求。'))

      const status =
        (error as { statusCode?: number; status?: number }).statusCode ??
        (error as { status?: number }).status

      if (status && status >= 400 && status < 500 && status !== 408) {
        pending.value = null
        sessionStorage.removeItem(storageKey)
      }
    }
  } finally {
    if (!disposed) busy.value = false
  }
}

async function confirm() {
  if (busy.value || !task.value) return
  busy.value = true
  try {
    await fetcher(endpoint + '/confirm', {
      method: 'POST',
      body: { taskId: task.value.id },
      headers: { 'x-account-id': props.ownerId },
      signal: controller.signal,
      retry: 0,
      timeout: 12000,
    })
    if (!disposed) {
      emit('saved')
      await read()
    }
  } catch (error) {
    if (!disposed) showToast(workspaceFeedback(error, '确认未完成，请核对最新公式。'))
  } finally {
    if (!disposed) busy.value = false
  }
}

onMounted(async () => {
  try {
    const raw = sessionStorage.getItem(storageKey)

    if (raw) {
      const parsed = repairInputSchema.safeParse(JSON.parse(raw))

      if (parsed.success) {
        pending.value = parsed.data
        domain.value = parsed.data.domain
      } else sessionStorage.removeItem(storageKey)
    }
    ready.value = true
  } catch {
    showToast('请求存储不可用，请先核对任务中心。')
  }
  await read()
})
</script>
<template>
  <section v-if="formula.image" id="image-repair" class="stack" aria-label="AI看图纠错">
    <label>
      <span class="field-label">公式所属领域</span>
      <input
        v-model="domain"
        class="input"
        maxlength="60"
        placeholder="例如：数学·概率论"
        :disabled="busy || running || !!pending"
      />
    </label>
    <button class="button button-secondary" :disabled="busy || running || !ready" @click="propose">
      {{ running ? '正在核对原图…' : pending ? '确认原纠错请求' : 'AI 看图纠错' }}
    </button>
    <template v-if="task?.result">
      <p class="info-note">
        {{ task.domain }} ·
        {{
          task.result.status === 'candidate'
            ? '待确认候选'
            : task.result.status === 'unchanged'
              ? '无需修改'
              : '暂无法确定'
        }}
      </p>
      <p>{{ task.result.reason }}</p>
      <template v-if="task.result.status === 'candidate' && task.result.latex">
        <h3>原识别结果</h3>
        <MathFormula :latex="task.originalLatex" />
        <h3>纠错候选</h3>
        <MathFormula :latex="task.result.latex" />
        <p v-if="task.confirmedVersionId" role="status">已确认，原版本仍保留。</p>
        <p v-else-if="task.expiresAt && Date.parse(task.expiresAt) <= Date.now()" role="status">
          候选已过期，可重新纠错。
        </p>
        <button
          v-else
          class="button button-primary"
          :disabled="busy || task.versionId !== current.id"
          @click="confirm"
        >
          确认并保存新版本
        </button>
      </template>
    </template>
    <AppToast :scope="toastScope" />
    <button v-if="readFailed" class="text-button" :disabled="busy" @click="read">
      重新读取纠错记录
    </button>
  </section>
</template>
<style scoped>
.field-label {
  margin-bottom: 10px;
}
</style>

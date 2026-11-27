<script setup lang="ts">
import { computed, onScopeDispose, ref, watch } from 'vue'
import {
  regionDetectionResultSchema,
  type RegionDetectionResult,
} from '#shared/schemas/region-detection'
import { regionFits } from '#shared/recognition-regions'
import type { RecognitionRegion } from '#shared/schemas/recognition-batch'
import { useAccountQueryOwner } from '~/composables/useAccountQueryOwner'
import { useAccountFetch } from '~/composables/useAccountFetch'
import { workspaceFeedback } from '~/utils/workspace-feedback'

const props = defineProps<{ fileId: string; width: number; height: number; disabled?: boolean }>()
const emit = defineEmits<{ apply: [regions: RecognitionRegion[]] }>()
const owner = useAccountQueryOwner()
const fetcher = useAccountFetch(),
  app = useNuxtApp()
const pending = ref(false),
  error = ref(''),
  result = ref<RegionDetectionResult>()
let controller: AbortController | undefined,
  disposed = false
const available = computed(() => !!owner.value && !props.disabled)

function cancel() {
  controller?.abort()
  controller = undefined
  pending.value = false
}

watch(
  [owner, () => props.fileId],
  () => {
    cancel()
    result.value = undefined
    error.value = ''
  },
  { flush: 'sync' },
)
onScopeDispose(() => {
  disposed = true
  cancel()
})

async function detect() {
  if (!available.value || pending.value) return

  const account = owner.value!,
    file = props.fileId,
    active = new AbortController(),
    requestKey = crypto.randomUUID()
  const operation = app.$traceOperation?.('recognition.submit')

  controller = active
  pending.value = true
  result.value = undefined
  error.value = ''
  try {
    const raw = await fetcher('/api/account/files/' + encodeURIComponent(file) + '/regions', {
      method: 'POST',
      body: { requestKey },
      retry: 0,
      timeout: 15000,
      signal: active.signal,
      headers: { 'x-account-id': account, ...(operation ? { traceparent: operation.header } : {}) },
    })

    active.signal.throwIfAborted()
    if (disposed || controller !== active || account !== owner.value || file !== props.fileId)
      return

    const parsed = regionDetectionResultSchema.parse(raw)

    if (
      parsed.requestId !== requestKey ||
      parsed.width !== props.width ||
      parsed.height !== props.height ||
      parsed.regions.some((region) => !regionFits(region, props.width, props.height))
    )
      throw new Error('检测结果与原图不匹配。')
    if (!parsed.regions.length) error.value = '未找到可靠区域，可继续手动框选。'
    else result.value = parsed
  } catch (cause) {
    if (controller === active && !active.signal.aborted)
      error.value = workspaceFeedback(cause, '自动框选暂时不可用，可继续手动框选。')
  } finally {
    operation?.end()
    if (controller === active) {
      controller = undefined
      pending.value = false
    }
  }
}

function apply() {
  if (!available.value || !result.value) return
  emit(
    'apply',
    result.value.regions.map((region) => ({ ...region })),
  )
  result.value = undefined
}
</script>
<template>
  <section class="region-detection" aria-label="自动框选公式">
    <button
      type="button"
      class="button button-white"
      :disabled="!available || pending"
      @click="detect"
    >
      自动框选
    </button>
    <button v-if="pending" type="button" class="text-button" @click="cancel">取消检测</button>
    <span v-if="pending" role="status">正在检测候选区域…</span>
    <p v-if="error" role="status">{{ error }}</p>
    <div v-if="result" class="candidates">
      <p>找到{{ result.regions.length }}个候选区域。应用后替换当前框选，仍可调整。</p>
      <svg
        class="candidate-preview"
        :viewBox="'0 0 ' + width + ' ' + height"
        role="img"
        aria-label="自动检测候选区域预览"
      >
        <image
          :href="'/api/account/files/' + fileId + '/content'"
          :width="width"
          :height="height"
        />
        <rect v-for="(region, index) in result.regions" :key="index" v-bind="region" />
      </svg>
      <p v-if="result.isMock">当前为模拟检测结果，仅供流程体验。</p>
      <button type="button" class="button button-white" :disabled="!available" @click="apply">
        应用{{ result.regions.length }}个候选区域
      </button>
      <button type="button" class="text-button" @click="result = undefined">保留当前框选</button>
    </div>
  </section>
</template>
<style scoped>
.region-detection {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-bottom: 12px;
}
.region-detection p,
.region-detection span {
  font-size: 12px;
  line-height: 1.8;
  color: var(--color-text-secondary);
}
.candidates {
  width: 100%;
  padding: 12px;
  border: 1px solid var(--color-border);
  border-radius: 12px;
  background: var(--color-primary-soft);
}
.candidate-preview {
  display: block;
  width: 100%;
  max-height: 240px;
  margin-bottom: 8px;
}
.candidate-preview rect {
  fill: #7452ff15;
  stroke: #7452ff;
  stroke-width: 2;
  vector-effect: non-scaling-stroke;
}
.candidates p {
  margin-bottom: 8px;
}
</style>

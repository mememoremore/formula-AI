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
const emit = defineEmits<{ apply: [regions: RecognitionRegion[]]; busy: [value: boolean] }>()
const owner = useAccountQueryOwner()
const fetcher = useAccountFetch(),
  app = useNuxtApp()
const pending = ref(false),
  error = ref(''),
  result = ref<RegionDetectionResult>()
let controller: AbortController | undefined,
  disposed = false
const available = computed(() => !!owner.value && !props.disabled)
watch(pending, (value) => emit('busy', value), { flush: 'sync' })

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
      timeout: 35000,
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
    else {
      result.value = parsed
      emit(
        'apply',
        parsed.regions.map((region) => ({ ...region })),
      )
    }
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
    <button v-if="pending" type="button" class="text-button cancel-detection" @click="cancel">
      取消检测
    </button>
    <span v-if="pending" role="status">正在检测候选区域…</span>
    <p v-if="error" role="status">{{ error }}</p>
    <p v-if="result?.isMock" role="status">当前为模拟检测结果，仅供流程体验。</p>
  </section>
</template>
<style scoped>
.region-detection {
  display: contents;
}
.region-detection p,
.region-detection span {
  flex-basis: 100%;
  order: 2;
  font-size: 12px;
  line-height: 1.8;
  color: var(--color-text-secondary);
}
.cancel-detection {
  order: 2;
}
</style>

<script setup lang="ts">
import { useRecognitionBatch } from '~/composables/useRecognitionBatch'
import { batchStatusLabels } from '~/utils/recognition-batch-state'

definePageMeta({ middleware: 'auth', contentWidth: 'reading' })
useHead({ title: '多公式识别结果 · 墨析' })

const route = useRoute()
const session = useAccountSession()

await session

const owner = computed(() =>
  session.status.value === 'success' && !session.error.value
    ? session.data.value?.user?.id
    : undefined,
)
const flow = useRecognitionBatch(() => String(route.params.id), owner)
const { data: batch, busy, feedback, error, uncertain } = flow
const completed = computed(
  () => batch.value?.regions.filter((region) => region.status === 'COMPLETED').length ?? 0,
)
const failed = computed(
  () => batch.value?.regions.filter((region) => region.status === 'FAILED').length ?? 0,
)
const sourceIndex = ref(0)

watch(
  () => String(route.params.id),
  () => {
    sourceIndex.value = 0
  },
  { flush: 'sync' },
)

const sources = computed(() =>
  batch.value?.images?.length
    ? batch.value.images
    : batch.value
      ? [{ id: '', fileId: batch.value.fileId, position: 0, ...batch.value.image }]
      : [],
)

watch(
  () => sources.value.length,
  (length) => {
    if (sourceIndex.value >= length) sourceIndex.value = 0
  },
)

const reason = computed(() => {
  const code = batch.value?.blockedCode

  if (!code) return ''
  if (code.includes('QUOTA') || code.includes('USAGE'))
    return '今日识别额度不足，请在额度恢复后继续。'
  if (code.includes('CAPACITY')) return '存储容量不足，请处理容量问题后继续。'
  if (code.includes('BUSY')) return '服务繁忙，已保留进度，可以稍后继续。'
  return '当前处理已暂停，请确认资源和连接正常后继续；待核对的图片写入需要先完成核对。'
})
</script>

<template>
  <PageHeader title="多公式识别" back-to="/recognition-batches" />
  <div v-if="session.error.value" class="card status-panel" role="alert">
    <p>暂时无法确认账号。</p>
    <button class="text-button" @click="session.refresh()">重新连接账号</button>
  </div>
  <div v-else-if="!batch" class="card status-panel" :role="error ? 'alert' : 'status'">
    <p>{{ error ? '暂时无法读取这个批次。' : '正在读取批次…' }}</p>
    <button v-if="error" class="text-button" @click="flow.reload()">重新加载</button>
  </div>
  <template v-else>
    <section class="card batch-summary">
      <div class="batch-heading">
        <h2>{{ batchStatusLabels[batch.status] }}</h2>
        <p>
          共{{ batch.regions.length }}个公式 · 已完成{{ completed }}个
          <span v-if="failed">· 失败{{ failed }}个</span>
        </p>
      </div>
      <div class="batch-source">
        <div class="source-toolbar">
          <select v-if="sources.length > 1" v-model="sourceIndex" aria-label="查看原图图片">
            <option v-for="(source, index) in sources" :key="source.id" :value="index">
              图片 {{ index + 1 }}：{{ source.name }}
            </option>
          </select>
          <span v-else>{{ sources[sourceIndex]?.name }}</span>
          <button class="text-button" :disabled="busy" @click="flow.reload()">刷新</button>
        </div>
        <img
          v-if="sources[sourceIndex]"
          :src="'/api/account/files/' + sources[sourceIndex]!.fileId + '/content'"
          alt="本批次原图"
          class="original-image"
        />
      </div>
      <p v-if="reason" role="status">{{ reason }}</p>
      <p v-if="batch.status === 'STOPPING'" class="mode-note">
        不再提交后续公式，已接受的任务仍可能完成。
      </p>
      <p v-if="batch.status === 'STOPPED'" class="mode-note">
        继续后将处理尚未开始的区域，失败项仍需单独重试。
      </p>
      <div class="batch-actions">
        <button
          v-if="['WAITING', 'RUNNING', 'PAUSED'].includes(batch.status) && !uncertain"
          class="button button-white"
          :disabled="busy"
          @click="flow.stop()"
        >
          停止
        </button>
        <button
          v-if="['PAUSED', 'STOPPED'].includes(batch.status) && !uncertain"
          class="button button-primary"
          :disabled="busy"
          @click="flow.resume()"
        >
          继续处理
        </button>
      </div>
      <p v-if="feedback" class="error-text" role="alert">{{ feedback }}</p>
      <button v-if="uncertain" class="button button-white" :disabled="busy" @click="flow.confirm()">
        确认上次操作
      </button>
    </section>
    <div v-if="batch.regions.some((region) => !!region.formulaId)" class="batch-export-actions">
      <DocumentExportAction
        :formula-ids="
          batch.regions.flatMap((region) => (region.formulaId ? [region.formulaId] : []))
        "
        :disabled="busy"
        label="导出识别结果"
      />
    </div>
    <BatchResultActions
      :key="owner + ':' + batch.id"
      :batch-id="batch.id"
      :regions="batch.regions"
      :disabled="busy || uncertain"
    />
    <div class="batch-results">
      <RecognitionBatchRegion
        v-for="region in batch.regions"
        :key="region.id"
        :region="region"
        :source-label="sources.length > 1 ? '图片 ' + ((region.imagePosition ?? 0) + 1) : undefined"
        :retry-allowed="!['STOPPED', 'STOPPING', 'PAUSED'].includes(batch.status) && !uncertain"
        :busy="busy"
        @retry="flow.retry(region.id, region.currentAttempt)"
      >
        <template #replacement>
          <RecognitionReplacement
            v-if="
              region.status === 'FAILED' &&
              !['STOPPED', 'STOPPING', 'PAUSED'].includes(batch.status) &&
              !uncertain
            "
            :owner-id="owner"
            :position="region.position"
            :disabled="busy"
            @replace="flow.replace(region.id, region.currentAttempt, $event)"
          />
        </template>
      </RecognitionBatchRegion>
    </div>
    <NuxtLink to="/library?view=recent" class="text-button library-link">返回最近识别</NuxtLink>
  </template>
</template>

<style scoped>
.batch-summary {
  padding: 20px;
  display: grid;
  gap: 12px;
  grid-template-columns: minmax(0, 1fr) auto;
}
.batch-heading {
  grid-column: 1;
  grid-row: 1;
}
.batch-source {
  grid-column: 1 / -1;
  min-width: 0;
}
.source-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}
.source-toolbar select,
.source-toolbar span {
  min-width: 0;
  max-width: calc(100% - 60px);
  overflow: hidden;
  text-overflow: ellipsis;
}
.batch-summary > p,
.batch-summary > button {
  grid-column: 1 / -1;
}
.batch-summary h2 {
  font-size: 23px;
}
.batch-summary p {
  line-height: 1.8;
  font-size: 14px;
}
.batch-summary .mode-note {
  font-size: 12px;
  color: var(--color-text-secondary);
}
.original-image {
  display: block;
  max-width: 100%;
  max-height: 400px;
  object-fit: contain;
  margin: 8px auto;
}
.batch-actions {
  grid-column: 2;
  grid-row: 1;
  display: flex;
  flex-direction: column;
  gap: 8px;
  align-items: stretch;
}
.batch-actions .button {
  padding: 10px 14px;
}
.batch-results {
  display: grid;
  gap: 16px;
  margin-top: 16px;
}
.library-link {
  margin-top: 16px;
}
</style>

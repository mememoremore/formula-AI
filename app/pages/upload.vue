<script setup lang="ts">
definePageMeta({ bottomNav: false, middleware: 'auth', contentWidth: 'reading' })
useHead({ title: '公式识别 · 墨析' })

const route = useRoute()
const fileInput = ref<HTMLInputElement>()
const cameraInput = ref<HTMLInputElement>()
const session = useAccountSession()
const selection = useImageSelection()
const { file, originalFile, checking, selectionError, selectImage, removeImage, applyCrop } =
  selection
const { preview } = useUploadPreview()

await session

const { error: sessionError, status: sessionStatus, refresh: refreshSession } = session
const submission = useRecognitionSubmission(session, selection)
const {
  ownerId,
  flow,
  mode,
  draft,
  requestedTitle,
  titleFeedback,
  pending,
  error,
  buttonLabel,
  recognize,
} = submission
const source = ref<'camera' | 'image'>(route.query.source === 'camera' ? 'camera' : 'image')

// Crop UI owns only the temporary dialog; submission owns the account request lifecycle.
const cropping = ref(false)
const recropping = ref(false)
const feedback = computed(() => selectionError.value || error.value)
const blocked = computed(() => submission.blocked.value || cropping.value || checking.value)
const selectionLocked = computed(() => blocked.value || flow.uncertain.value)

watch(originalFile, (value) => {
  recropping.value = false
  cropping.value = !!value
})

function cropped(value: File) {
  applyCrop(value)
  cropping.value = false
  recropping.value = false
}

function cancelCrop() {
  if (!recropping.value) removeImage()
  cropping.value = false
  recropping.value = false
}

function recrop() {
  recropping.value = true
  cropping.value = true
}

function choose(value: 'camera' | 'image') {
  if (selectionLocked.value) return
  source.value = value
  ;(value === 'camera' ? cameraInput : fileInput).value?.click()
}

function beforeUnload(event: BeforeUnloadEvent) {
  if (pending.value || file.value || flow.receipt.value) {
    event.preventDefault()
    event.returnValue = ''
  }
}

onMounted(() => window.addEventListener('beforeunload', beforeUnload))
onScopeDispose(() => {
  if (import.meta.client) window.removeEventListener('beforeunload', beforeUnload)
})
</script>
<template>
  <PageHeader title="公式识别" back-to="/" class="upload-header" />
  <FormulaImageCropper
    v-if="cropping && originalFile"
    :file="originalFile"
    @close="cancelCrop"
    @selected="cropped"
  />
  <header class="upload-intro">
    <div>
      <h2>让公式清晰起来</h2>
      <p>拍照或选择图片，整理成可编辑的数学公式。</p>
    </div>
    <img src="/images/home-paper.svg" alt="" width="100" height="120" />
  </header>
  <div v-if="sessionError" class="card status-panel" role="alert">
    <h2>暂时无法确认账号</h2>
    <p>请先重新连接，图片不会自动改为游客提交。</p>
    <button class="text-button" @click="refreshSession()">重新连接账号</button>
  </div>
  <p v-else-if="sessionStatus === 'pending'" class="info-note" role="status">正在确认公式空间…</p>
  <input
    ref="fileInput"
    type="file"
    accept="image/jpeg,image/png"
    class="sr-only"
    tabindex="-1"
    aria-label="选择公式图片"
    :disabled="selectionLocked"
    @change="selectImage"
  />
  <input
    ref="cameraInput"
    type="file"
    accept="image/jpeg,image/png"
    capture="environment"
    class="sr-only"
    tabindex="-1"
    aria-label="拍摄公式图片"
    :disabled="selectionLocked"
    @change="selectImage"
  />
  <div class="upload-workspace">
    <div class="upload-picture">
      <UploadImageCard
        :preview="sessionStatus === 'success' && !sessionError ? preview : null"
        :checking="checking"
        :disabled="selectionLocked"
        :source="source"
        @choose="choose(source)"
        @remove="removeImage"
      />
      <button
        v-if="preview && originalFile"
        class="button button-white button-block alternate-source"
        :disabled="selectionLocked"
        @click="recrop"
      >
        重新裁剪图片
      </button>
      <div class="source-actions">
        <button
          type="button"
          class="button button-white"
          :disabled="selectionLocked"
          @click="choose('image')"
        >
          <AppIcon name="image" :size="18" />
          从相册或文件选择
        </button>
        <button
          type="button"
          class="button button-white"
          :disabled="selectionLocked"
          @click="choose('camera')"
        >
          <AppIcon name="camera" :size="18" />
          拍照
        </button>
      </div>
    </div>
    <section class="upload-controls" aria-label="识别设置与提交">
      <div class="card upload-settings">
        <label class="name-field">
          <span class="field-label">
            公式名称
            <small>选填</small>
          </span>
          <input
            v-model="requestedTitle"
            class="input"
            maxlength="100"
            placeholder="例如：三角恒等式"
            :disabled="selectionLocked"
          />
          <span v-if="titleFeedback" class="error-text">{{ titleFeedback }}</span>
        </label>
        <section class="mode-card" aria-labelledby="recognition-mode-title">
          <h2 id="recognition-mode-title">识别模式</h2>
          <div class="mode-options">
            <label :class="{ selected: mode === 'handwritten' }">
              <input
                v-model="mode"
                class="sr-only"
                type="radio"
                value="handwritten"
                :disabled="selectionLocked"
              />
              手写公式
            </label>
            <label :class="{ selected: mode === 'printed' }">
              <input
                v-model="mode"
                class="sr-only"
                type="radio"
                value="printed"
                :disabled="selectionLocked"
              />
              印刷公式
            </label>
          </div>
        </section>
      </div>
      <div v-if="pending" class="submission-status" role="status" aria-live="polite">
        <span class="busy-indicator" />
        {{ buttonLabel }}
        <p>
          {{
            flow.stage.value === 'uploading'
              ? '上传完成后才会提交后台任务。'
              : '请勿重复操作，任务提交后可离开等待页。'
          }}
        </p>
      </div>
      <p v-if="flow.uncertain.value && !pending" class="info-note recovery-note">
        上次提交结果尚未确认，将沿用原图片和请求继续确认。为避免重复任务，暂时不能更换图片或模式。
      </p>
      <p
        v-if="draft.recoveryWarning.value && draft.recoveryWarning.value !== feedback"
        class="error-text"
        role="alert"
      >
        {{ draft.recoveryWarning.value }}
      </p>
      <p v-if="feedback" class="error-text upload-error" role="alert">{{ feedback }}</p>
      <div class="recognize-action" :class="{ 'crop-active': cropping }">
        <button
          class="button button-primary button-block recognize-button"
          :disabled="blocked || (!file && !flow.receipt.value)"
          :aria-busy="pending"
          @click="recognize"
        >
          {{ buttonLabel }}
        </button>
      </div>
      <NuxtLink to="/library?view=recent" class="text-button recent-link">查看最近识别</NuxtLink>
    </section>
  </div>
  <details v-if="ownerId" class="upload-usage">
    <summary>
      查看今日额度
      <AppIcon name="chevron" :size="15" />
    </summary>
    <AccountUsage :key="ownerId" :owner-id="ownerId" />
  </details>
  <div class="mobile-action-spacer" aria-hidden="true" />
</template>
<style scoped>
.upload-header.page-header {
  margin-bottom: 12px;
}
.upload-intro {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 82px;
  align-items: center;
  gap: 10px;
  margin-bottom: 16px;
}
.upload-intro h2 {
  font-size: 24px;
  line-height: 1.5;
  letter-spacing: -0.7px;
  overflow-wrap: anywhere;
}
.upload-intro p {
  font-size: 13px;
  line-height: 1.8;
  color: var(--color-text-secondary);
  margin-top: 8px;
}
.upload-intro img {
  display: block;
  width: 100%;
  height: auto;
}
.upload-space {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 14px;
  border-radius: var(--radius-control);
  background: var(--color-primary-soft);
  font-size: 12px;
  line-height: 1.8;
  margin-bottom: 20px;
  color: var(--color-text-secondary);
}
.upload-workspace {
  display: grid;
  gap: 16px;
}
.upload-picture,
.upload-controls {
  min-width: 0;
}
.alternate-source {
  margin-top: 14px;
}
.source-actions {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
  margin-top: 14px;
}
.source-actions .button {
  min-width: 0;
  padding-inline: 8px;
}
.name-field,
.mode-card {
  display: block;
  min-width: 0;
  margin: 0;
  padding: 0;
  border: 0;
}
.name-field small {
  color: var(--color-text-secondary);
  font-size: 11px;
  font-weight: 400;
}
.name-field .input {
  margin-top: 8px;
}
.name-field .error-text {
  display: block;
  margin-top: 8px;
}
.mode-card {
  margin-top: 14px;
}
.mode-card h2 {
  font-size: 14px;
  font-weight: 600;
}
.mode-options {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
  margin-top: 12px;
}
.mode-options label {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 48px;
  border: 1px solid var(--color-border);
  border-radius: 14px;
  font-size: 13px;
  cursor: pointer;
}
.mode-options .selected {
  background: var(--color-primary-soft);
  color: var(--color-primary);
  border-color: var(--color-primary);
}
.recognize-button {
  margin-top: 20px;
}
.upload-error,
.recovery-note,
.upload-note {
  margin-top: 16px;
  line-height: 1.9;
  overflow-wrap: anywhere;
}
.recent-link {
  margin-top: 8px;
}
.submission-status {
  margin-top: 16px;
  padding: 16px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-control);
  font-size: 14px;
  color: var(--color-primary);
}
.submission-status p {
  font-size: 12px;
  line-height: 1.9;
  color: var(--color-text-secondary);
  margin-top: 8px;
}
.mobile-action-spacer {
  display: none;
}
@media (max-width: 899px) {
  .recognize-action {
    position: fixed;
    z-index: 30;
    left: 0;
    right: 0;
    bottom: 0;
    padding: 12px 16px calc(12px + env(safe-area-inset-bottom, 0px));
    background: #f6f7fc;
    border-top: 1px solid var(--color-border);
  }
  .recognize-action .recognize-button {
    width: 100%;
    margin: 0;
    min-height: 52px;
  }
  .recognize-action.crop-active {
    visibility: hidden;
  }
  .mobile-action-spacer {
    display: block;
    height: calc(88px + env(safe-area-inset-bottom, 0px));
  }
}
@media (min-width: 900px) {
  .upload-workspace {
    grid-template-columns: minmax(0, 1.1fr) minmax(0, 1fr);
    align-items: start;
  }
  .upload-intro {
    grid-template-columns: minmax(0, 1fr) 110px;
  }
}
.upload-settings {
  padding: 16px;
  border: 1px solid var(--color-border);
}
.mode-card {
  margin-top: 16px;
  padding-top: 14px;
  border-top: 1px solid var(--color-border);
}
.mode-options {
  margin-top: 8px;
}
.upload-usage {
  margin-top: 16px;
}
.upload-usage summary {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 44px;
  cursor: pointer;
  list-style: none;
  color: var(--color-text-secondary);
  font-size: 13px;
}
.upload-usage[open] summary .app-icon {
  transform: rotate(90deg);
}
</style>

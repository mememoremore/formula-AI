<script setup lang="ts">
import { IMAGE_UPLOAD_HINT } from '#shared/image-upload'
import type { AccountUser } from '#shared/types/account'
import type { LearningProfile } from '#shared/schemas/learning-profile'
import { profileInputSchema } from '#shared/schemas/profile-input'
import { workspaceFeedback } from '~/utils/workspace-feedback'

const accountFetch = useAccountFetch()
const props = defineProps<{ user: AccountUser; learningFields?: boolean }>()
const grade = ref('')
const purpose = ref('')
const learningProfile = ref<LearningProfile>()
const emit = defineEmits<{ saved: []; expired: []; reload: [] }>()
const name = ref(props.user.name),
  baseName = ref(props.user.name),
  avatar = ref<string | null | undefined>(),
  showOptions = ref(false),
  file = shallowRef<File>(),
  fileInput = ref<HTMLInputElement>(),
  busy = ref(false),
  feedback = ref('')
const learningLoaded = computed(() => !props.learningFields || !!learningProfile.value)
const learningDirty = computed(
  () =>
    !!learningProfile.value &&
    (grade.value.trim() !== learningProfile.value.grade ||
      purpose.value.trim() !== learningProfile.value.learningPurpose),
)
const dirty = computed(
  () =>
    learningDirty.value ||
    !!file.value ||
    name.value.trim() !== baseName.value ||
    (avatar.value === null ? !!props.user.image : avatar.value !== undefined),
)
const previewUser = computed(() =>
  avatar.value === null ? { ...props.user, image: null } : props.user,
)
let disposed = false,
  sequence = 0,
  controller: AbortController | undefined

function canLeave() {
  if (
    (dirty.value || busy.value) &&
    !window.confirm(
      busy.value
        ? '资料正在保存，离开不能撤销已提交的写入。确定离开吗？'
        : '资料尚未保存，确定离开并放弃修改吗？',
    )
  )
    return false
  sequence++
  controller?.abort()
}

onBeforeRouteLeave(canLeave)

function unload(event: BeforeUnloadEvent) {
  if (dirty.value || busy.value) {
    event.preventDefault()
    event.returnValue = ''
  }
}

onMounted(async () => {
  window.addEventListener('beforeunload', unload)
  if (!props.learningFields) return

  const active = new AbortController()

  controller = active

  try {
    const result = await accountFetch<LearningProfile>('/api/account/learning-profile', {
      headers: { 'x-account-id': props.user.id },
      signal: active.signal,
      retry: 0,
      timeout: 12000,
    })

    if (disposed || active.signal.aborted) return

    learningProfile.value = result
    grade.value = result.grade
    purpose.value = result.learningPurpose
  } catch (error) {
    if (disposed || active.signal.aborted) return

    feedback.value = workspaceFeedback(error, '学习资料读取失败，请重新读取。')
    if ([401, 403].includes((error as { statusCode?: number }).statusCode ?? 0)) emit('expired')
  }
})
onScopeDispose(() => {
  disposed = true
  sequence++
  controller?.abort()
  file.value = undefined
  avatar.value = undefined
  if (import.meta.client) window.removeEventListener('beforeunload', unload)
})

function restoreDefault() {
  if (busy.value) return
  avatar.value = null
  showOptions.value = false
}

function choose(event: Event) {
  if (busy.value) return

  const input = event.target as HTMLInputElement

  file.value = input.files?.[0]
  showOptions.value = false
  input.value = ''
}

function cropped(value: string) {
  avatar.value = value
  file.value = undefined
  feedback.value = ''
}

function reload() {
  if (!dirty.value || window.confirm('重新读取将放弃当前草稿，确定继续吗？')) emit('reload')
}

async function save() {
  if (busy.value || file.value || !dirty.value || !learningLoaded.value) return

  const input = profileInputSchema.safeParse({
    name: name.value,
    avatar: avatar.value,
    ...(learningDirty.value && learningProfile.value
      ? {
          learning: {
            grade: grade.value,
            learningPurpose: purpose.value,
            expectedRevision: learningProfile.value.revision,
          },
        }
      : {}),
  })

  if (!input.success) {
    feedback.value = input.error.issues[0]?.message ?? '资料格式无效。'
    return
  }

  const current = ++sequence,
    active = new AbortController(),
    submitted = input.data.name

  controller = active
  busy.value = true
  feedback.value = ''
  try {
    const result = await accountFetch<{ learningRevision?: number }>('/api/account/profile', {
      method: 'PATCH',
      body: input.data,
      headers: { 'x-account-id': props.user.id },
      signal: active.signal,
      retry: 0,
      timeout: 25000,
    })

    if (disposed || current !== sequence) return
    baseName.value = submitted
    name.value = submitted
    avatar.value = undefined
    if (input.data.learning && result.learningRevision !== undefined) {
      const { grade: savedGrade, learningPurpose } = input.data.learning

      learningProfile.value = {
        grade: savedGrade,
        learningPurpose,
        revision: result.learningRevision,
      }
      grade.value = savedGrade
      purpose.value = learningPurpose
    }
    emit('saved')
  } catch (error) {
    if (disposed || current !== sequence) return
    feedback.value = workspaceFeedback(
      error,
      '保存结果暂时未能确认，草稿已保留；请先核对最新资料，再决定是否重试。',
    )
    if ([401, 403].includes((error as { statusCode?: number }).statusCode ?? 0)) emit('expired')
  } finally {
    if (!disposed && current === sequence) busy.value = false
  }
}
</script>
<template>
  <div class="profile-editor">
    <form class="profile-form" :aria-busy="busy" @submit.prevent="save">
      <section class="card avatar-editor">
        <button
          type="button"
          class="avatar-button"
          :disabled="busy"
          aria-label="更换头像"
          @click="showOptions = true"
        >
          <UserAvatar :user="previewUser" :preview="avatar || undefined" :size="100" />
          <span><AppIcon name="camera" :size="17" /></span>
        </button>
        <div>
          <h2>个人头像</h2>
        </div>
      </section>
      <section class="card fields-card">
        <label>
          <span class="field-label">昵称</span>
          <input
            v-model="name"
            class="input"
            maxlength="100"
            required
            autocomplete="nickname"
            :disabled="busy"
            placeholder="希望我们如何称呼你"
          />
        </label>
        <label>
          <span class="field-label">邮箱</span>
          <input class="input readonly" :value="user.email" readonly />
          <span class="info-note">邮箱用于登录，在此不可修改。</span>
        </label>
        <template v-if="learningFields">
          <label>
            <span class="field-label">所在年级（选填）</span>
            <input
              v-model="grade"
              class="input"
              maxlength="80"
              placeholder="例如：大一、高三"
              :disabled="busy || !learningLoaded"
            />
          </label>
          <label>
            <span class="field-label">学习目的（选填）</span>
            <textarea
              v-model="purpose"
              class="input learning-purpose-input"
              rows="3"
              maxlength="2000"
              placeholder="例如：巩固高等数学，准备考研"
              :disabled="busy || !learningLoaded"
            />
          </label>
        </template>
      </section>
      <p v-if="feedback" class="error-text" role="alert">{{ feedback }}</p>
      <button
        class="button button-primary button-block"
        type="submit"
        :disabled="busy || !dirty || !name.trim() || !learningLoaded"
      >
        {{ busy ? '正在保存…' : '保存资料' }}
      </button>
      <button v-if="feedback" type="button" class="text-button" :disabled="busy" @click="reload">
        重新读取最新资料
      </button>
    </form>
    <input
      ref="fileInput"
      type="file"
      accept="image/jpeg,image/png"
      class="sr-only"
      tabindex="-1"
      aria-label="选择头像图片"
      @change="choose"
    />
    <AppModal :open="showOptions" title="更换头像" sheet @close="showOptions = false">
      <div class="stack">
        <button class="button button-white" :disabled="busy" @click="fileInput?.click()">
          <AppIcon name="image" :size="18" />
          选择图片
        </button>
        <p class="info-note">{{ IMAGE_UPLOAD_HINT }}</p>
        <button class="button button-secondary" :disabled="busy" @click="restoreDefault">
          恢复默认头像
        </button>
        <button class="text-button" @click="showOptions = false">取消</button>
      </div>
    </AppModal>
    <AvatarCropper v-if="file" :file="file" @close="file = undefined" @selected="cropped" />
  </div>
</template>
<style scoped>
.profile-editor {
  min-width: 0;
}
.profile-form {
  display: flex;
  flex-direction: column;
  gap: 24px;
}
.avatar-editor {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 16px;
  padding: 20px;
  text-align: center;
}
.avatar-editor h2 {
  font-size: 18px;
}
.avatar-editor p {
  font-size: 14px;
  margin: 10px 0;
  color: var(--color-text-secondary);
  line-height: 1.8;
}
.avatar-editor small {
  font-size: 12px;
  color: var(--color-text-secondary);
}
.avatar-button {
  position: relative;
  border: 0;
  padding: 0;
  border-radius: 50%;
  background: transparent;
}
.avatar-button > span:last-child {
  position: absolute;
  right: -2px;
  bottom: 0;
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  border: 3px solid var(--color-background);
  border-radius: 50%;
  background: var(--color-primary);
  color: white;
}
.fields-card {
  display: flex;
  flex-direction: column;
  gap: 24px;
  padding: 24px;
}
.input {
  font-size: 16px;
}
.learning-purpose-input {
  field-sizing: content;
  display: block;
  min-height: 72px;
  max-height: 320px;
  line-height: 1.75;
  resize: none;
}
.readonly {
  color: var(--color-text-secondary);
  background: var(--color-background);
}
.fields-card .info-note {
  display: block;
  margin-top: 10px;
  line-height: 1.8;
}
.privacy-note {
  line-height: 1.8;
  text-align: center;
}
.error-text {
  line-height: 1.8;
  overflow-wrap: anywhere;
}
@media (min-width: 900px) {
  .avatar-editor {
    flex-direction: row;
    text-align: left;
    padding: 28px;
  }
}
</style>

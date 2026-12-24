<script setup lang="ts">
import { authClient } from '~/utils/auth-client'
import { authenticationError, accountRedirect } from '~/utils/auth-feedback'

definePageMeta({ bottomNav: false })
useHead({ title: '登录 · 墨析' })

const route = useRoute(),
  session = useAccountSession(),
  boundary = useNuxtApp().$accountBoundary

if (session.status.value === 'idle') await session.refresh()

const { data: account, error: sessionError, status: sessionStatus } = session
const mode = ref<'login' | 'register'>('login'),
  email = ref(''),
  password = ref(''),
  name = ref(''),
  showPassword = ref(false),
  feedback = ref(''),
  acknowledged = ref(false),
  busy = ref(false),
  composing = ref(false)
const registrationPending = ref(false),
  otp = ref(''),
  resendWait = ref(0)
let resendTimer: ReturnType<typeof setInterval> | undefined

function startResendWait() {
  resendWait.value = 60
  if (resendTimer) clearInterval(resendTimer)
  resendTimer = setInterval(() => {
    if (--resendWait.value <= 0 && resendTimer) clearInterval(resendTimer)
  }, 1000)
}

const isRegister = computed(() => mode.value === 'register')
const sessionNotice = computed(() => {
  if (acknowledged.value) {
    return sessionError.value
      ? '认证请求已成功，但账号状态暂时无法读取。请重新确认账号，不要重复注册。'
      : '登录状态尚未确认。请确认浏览器允许本站 Cookie 后重试。'
  }
  return sessionError.value ? '暂时无法确认登录状态' : ''
})
const loginFeedback = computed(() => (sessionNotice.value ? '' : feedback.value))

let controller: AbortController | undefined,
  disposed = false,
  sequence = 0

onBeforeRouteLeave(() => {
  sequence++
  controller?.abort()
})
onScopeDispose(() => {
  disposed = true
  controller?.abort()
  if (resendTimer) clearInterval(resendTimer)
})

function returnToLogin() {
  registrationPending.value = false
  mode.value = 'login'
  feedback.value = ''
}

function changeMode() {
  if (busy.value || acknowledged.value) return
  mode.value = isRegister.value ? 'login' : 'register'
  password.value = ''
  showPassword.value = false
  feedback.value = ''
}

async function confirmSession() {
  const expected = sequence

  await session.refresh()
  if (disposed || sequence !== expected) return false
  if (session.error.value) return false
  if (session.data.value?.user) {
    boundary.clearPrivate()
    await navigateTo(accountRedirect(route.query.redirect), { replace: true })
    return true
  }

  return false
}

async function retrySession() {
  if (busy.value) return
  busy.value = true
  try {
    await confirmSession()
    if (!session.error.value && !acknowledged.value) feedback.value = ''
  } finally {
    if (!disposed) busy.value = false
  }
}

async function submit() {
  if (
    busy.value ||
    composing.value ||
    acknowledged.value ||
    sessionError.value ||
    sessionStatus.value !== 'success'
  )
    return
  if (!email.value.trim() || !password.value || (isRegister.value && !name.value.trim())) {
    feedback.value = '请填写邮箱、密码和有效昵称。'
    return
  }

  const current = ++sequence,
    active = new AbortController()

  controller = active
  busy.value = true
  feedback.value = ''
  try {
    const credentials = { email: email.value.trim().toLowerCase(), password: password.value }
    const options = { signal: active.signal, retry: 0, timeout: 20000 }
    const result = isRegister.value
      ? await authClient.signUp.email({ ...credentials, name: name.value.trim() }, options)
      : await authClient.signIn.email(credentials, options)

    if (disposed || current !== sequence) return
    if (result.error) {
      feedback.value = authenticationError(result.error.code, result.error.status)
      if (!isRegister.value && result.error.status === 403) {
        registrationPending.value = true
        feedback.value = '如果账号尚未验证，请重新发送验证码。'
      } else if (
        isRegister.value &&
        result.error.status !== 503 &&
        (!result.error.status || result.error.status >= 500)
      ) {
        registrationPending.value = true
        feedback.value = '注册结果或邮件发送状态未确认。若没有收到验证码，请稍后重发。'
      } else if (!result.error.status || result.error.status >= 500) await confirmSession()
      return
    }
    if (isRegister.value) {
      registrationPending.value = true
      startResendWait()
      feedback.value = ''
      return
    }
    acknowledged.value = true
    password.value = ''
    boundary.clearPrivate()
    await confirmSession()
  } catch {
    if (disposed || current !== sequence) return
    feedback.value = '请求结果尚未确认，正在核对账号状态。'

    const confirmed = await confirmSession()

    if (!confirmed && !session.error.value && !acknowledged.value)
      feedback.value = '尚未确认登录，请核对网络后重试。若注册已完成，可切换到登录。'
  } finally {
    if (!disposed && current === sequence) busy.value = false
  }
}

async function resendCode() {
  if (busy.value || resendWait.value > 0) return
  busy.value = true
  feedback.value = ''
  try {
    const result = await authClient.emailOtp.sendVerificationOtp({
      email: email.value.trim().toLowerCase(),
      type: 'email-verification',
    })

    if (result.error) feedback.value = '验证码发送失败，请稍后重试。'
    else {
      feedback.value = '如果账号已创建，验证码将发送到该邮箱。'
      startResendWait()
    }
  } catch {
    feedback.value = '验证码发送状态未确认，请稍后重试。'
  } finally {
    if (!disposed) busy.value = false
  }
}

async function verifyRegistration() {
  if (busy.value || !/^[0-9]{6}$/.test(otp.value)) {
    feedback.value = '请输入 6 位邮箱验证码。'
    return
  }
  busy.value = true
  feedback.value = ''
  try {
    const address = email.value.trim().toLowerCase()
    const verified = await authClient.emailOtp.verifyEmail({ email: address, otp: otp.value })

    if (verified.error) {
      feedback.value = '验证码错误、已过期或尝试次数过多，请检查或重新发送。'
      return
    }

    const signedIn = await authClient.signIn.email({ email: address, password: password.value })

    if (signedIn.error) {
      password.value = ''
      registrationPending.value = false
      mode.value = 'login'
      feedback.value = '邮箱验证完成，请使用邮箱和密码登录。'
      return
    }
    acknowledged.value = true
    password.value = ''
    boundary.clearPrivate()
    await confirmSession()
  } catch {
    feedback.value = '验证结果暂未确认，请稍后重试或尝试登录。'
  } finally {
    if (!disposed) busy.value = false
  }
}

if (account.value?.user && !sessionError.value) {
  await navigateTo(accountRedirect(route.query.redirect), { replace: true })
}
</script>
<template>
  <div class="login-page">
    <AppBrand :avatar="false" />
    <section v-if="sessionStatus === 'pending' && !busy" class="card status-panel" role="status">
      正在确认账号…
    </section>
    <template v-else-if="!account?.user || sessionError">
      <header class="login-intro">
        <div class="login-intro-copy">
          <h1 id="login-title">{{ isRegister ? '创建账号' : '账号登录' }}</h1>
          <p class="info-note">
            {{ isRegister ? '使用邮箱创建你的墨析账号。' : '继续查看你的公式和学习记录。' }}
          </p>
        </div>
        <div class="login-art" aria-hidden="true">
          <MathFormula latex="\int_0^\pi \sin x\,\mathrm{d}x" :display="false" />
          <svg class="login-integral-plot" viewBox="0 0 152 71" focusable="false">
            <defs>
              <linearGradient id="login-integral-fill" x2="0" y2="1">
                <stop stop-color="currentColor" stop-opacity=".32" />
                <stop offset="1" stop-color="currentColor" stop-opacity=".08" />
              </linearGradient>
            </defs>
            <path
              d="M24 55 C41.5 37.7 59 22 76.5 22 S111.5 37.7 129 55 Z"
              fill="url(#login-integral-fill)"
            />
            <path class="login-integral-axes" d="M10 55 H144 M24 12 V63" />
            <path
              class="login-integral-line"
              d="M24 55 C41.5 37.7 59 22 76.5 22 S111.5 37.7 129 55"
            />
            <circle cx="24" cy="55" r="2" fill="currentColor" />
            <circle cx="129" cy="55" r="2" fill="currentColor" />
          </svg>
        </div>
      </header>
      <div v-if="sessionNotice" class="session-notice">
        <p role="alert">{{ sessionNotice }}</p>
        <button type="button" class="text-button" :disabled="busy" @click="retrySession">
          {{ busy ? '正在确认…' : '重新确认账号' }}
        </button>
      </div>
      <section class="card login-card" aria-labelledby="login-title">
        <form
          v-if="!registrationPending"
          class="stack login-fields"
          :aria-busy="busy"
          :aria-describedby="loginFeedback ? 'login-feedback' : undefined"
          @submit.prevent="submit"
          @compositionstart="composing = true"
          @compositionend="composing = false"
        >
          <label v-if="isRegister">
            <span class="field-label">昵称</span>
            <input
              v-model="name"
              class="input"
              required
              minlength="1"
              maxlength="100"
              autocomplete="nickname"
              placeholder="希望我们如何称呼你"
              :disabled="busy || acknowledged"
            />
          </label>
          <label>
            <span class="field-label">邮箱</span>
            <input
              v-model="email"
              class="input"
              type="email"
              required
              maxlength="320"
              autocomplete="username"
              inputmode="email"
              autocapitalize="none"
              placeholder="请输入邮箱"
              :disabled="busy || acknowledged"
            />
          </label>
          <label>
            <span class="field-label">密码</span>
            <div class="password-field">
              <input
                v-model="password"
                class="input"
                :type="showPassword ? 'text' : 'password'"
                required
                :minlength="isRegister ? 10 : undefined"
                maxlength="128"
                :autocomplete="isRegister ? 'new-password' : 'current-password'"
                :placeholder="isRegister ? '至少 10 个字符' : '请输入密码'"
                :disabled="busy || acknowledged"
              />
              <button
                type="button"
                class="icon-button"
                :aria-label="showPassword ? '隐藏密码' : '显示密码'"
                :aria-pressed="showPassword"
                :disabled="busy || acknowledged"
                @click="showPassword = !showPassword"
              >
                <AppIcon :name="showPassword ? 'eye' : 'eyeOff'" :size="18" />
              </button>
            </div>
          </label>

          <button
            class="button button-primary"
            type="submit"
            :disabled="busy || !!sessionError || sessionStatus !== 'success' || acknowledged"
          >
            {{ busy ? '正在确认…' : isRegister ? '创建账号' : '登录' }}
          </button>
          <p v-if="loginFeedback" id="login-feedback" class="form-feedback" role="alert">
            {{ loginFeedback }}
          </p>
        </form>
        <form v-else class="stack login-fields" @submit.prevent="verifyRegistration">
          <p class="info-note">请查收 Formula AI 的验证码，有效期为 5 分钟。</p>
          <div>
            <label class="field-label" for="registration-code">邮箱验证码</label>
            <div class="code-field">
              <input
                id="registration-code"
                v-model.trim="otp"
                class="input"
                inputmode="numeric"
                autocomplete="one-time-code"
                maxlength="6"
                required
                placeholder="请输入 6 位验证码"
                :disabled="busy"
              />
              <button
                class="text-button"
                type="button"
                :disabled="busy || resendWait > 0"
                @click="resendCode"
              >
                {{ resendWait > 0 ? resendWait + ' 秒后重发' : '重新发送' }}
              </button>
            </div>
          </div>
          <p v-if="feedback" class="form-feedback" role="status">{{ feedback }}</p>
          <button class="button button-primary" type="submit" :disabled="busy">
            {{ busy ? '正在确认…' : '验证并登录' }}
          </button>
          <button class="text-button" type="button" :disabled="busy" @click="returnToLogin">
            返回登录
          </button>
        </form>
        <div v-if="!registrationPending" class="switch-mode">
          <button
            type="button"
            class="text-button"
            :disabled="busy || acknowledged"
            @click="changeMode"
          >
            {{ isRegister ? '已有账号？去登录' : '还没有账号？创建一个' }}
          </button>
        </div>
      </section>
    </template>
  </div>
</template>
<style scoped>
:global(.app-shell:has(.login-page)) {
  background:
    radial-gradient(ellipse at 100% 24%, #ede4ff, transparent 60%),
    linear-gradient(162deg, var(--color-background) 35%, #f2eaf9);
}
.login-page {
  max-width: 400px;
  margin-inline: auto;
}

.login-page :deep(.app-brand) {
  margin-bottom: 0;
}
.login-intro {
  display: grid;
  grid-template-columns: minmax(0, 1fr) clamp(96px, 39%, 146px);
  align-items: center;
  gap: 10px;
  min-height: 152px;
  padding: 16px 0 20px;
}
.login-intro-copy {
  padding-top: 21px;
}
.login-intro h1 {
  font-size: clamp(24px, 7.5vw, 29px);
  line-height: 1.3;
}
.login-intro .info-note {
  margin-top: 8px;
}
.login-art {
  min-width: 0;
  color: #8460ce;
}
.login-art :deep(.math-formula) {
  padding: 0 4px 0 0;
  overflow: visible;
  text-align: right;
  font-size: clamp(17px, 5vw, 24px);
}
.login-integral-plot {
  display: block;
  width: 100%;
  height: auto;
  margin-top: 4px;
  background: radial-gradient(circle, #a98ae952 1px, transparent 1.5px) 4px 2px / 10px 10px;
  mask-image: linear-gradient(100deg, transparent, #000 12%, #000 93%, transparent);
}
.login-integral-axes,
.login-integral-line {
  fill: none;
  stroke: currentColor;
}
.login-integral-axes {
  stroke-width: 0.8;
  opacity: 0.55;
}
.login-integral-line {
  stroke-width: 1.4;
}
.login-card {
  min-width: 0;
  padding: 18px;
  border: 1px solid var(--color-border);
  border-radius: 18px;
}
.login-fields {
  margin-top: 0;
}
.session-notice {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 12px;
  padding: 2px 12px;
  border: 1px solid var(--color-border);
  border-radius: 12px;
  background: var(--color-surface);
}
.session-notice p {
  min-width: 0;
  color: var(--color-text-secondary);
  font-size: 13px;
  line-height: 1.5;
}
.session-notice .text-button {
  flex-shrink: 0;
}
.login-card .button {
  min-height: var(--control-hit-area);
  padding-block: 10px;
  border-radius: 11px;
}
.password-field {
  position: relative;
}
.password-field .input::-ms-reveal,
.password-field .input::-ms-clear {
  display: none;
}
.password-field .input {
  padding-right: 54px;
}
.password-field .icon-button {
  position: absolute;
  right: 2px;
  top: 50%;
  color: var(--color-muted);
  transform: translateY(-50%);
}
.code-field {
  position: relative;
}
.code-field .input {
  padding-right: 104px;
}
.code-field .text-button {
  position: absolute;
  inset: 0 0 0 auto;
  width: 94px;
}
.code-field .text-button::before {
  content: '';
  position: absolute;
  left: 0;
  height: 18px;
  border-left: 1px solid var(--color-border);
}
.switch-mode {
  margin-top: 12px;
  padding-top: 3px;
  border-top: 1px solid var(--color-border);
  text-align: center;
}
.form-feedback {
  color: var(--color-danger);
  font-size: 14px;
  line-height: 1.75;
  overflow-wrap: anywhere;
}

.input {
  min-height: var(--control-hit-area);
  padding: 9px 12px;
  border-radius: 10px;
  background: #fbf9fe;
  font-size: 16px;
}
.input::placeholder {
  font-size: 14px;
}
.status-panel {
  text-align: left;
}
@media (max-width: 599px) {
  :global(.page-content:has(> .login-page)) {
    padding-top: max(12px, var(--safe-area-top));
  }
  .login-intro {
    min-height: 0;
    padding: 6px 0 14px;
  }
  .login-intro-copy {
    align-self: start;
    padding-top: 6px;
  }
}
@media (min-width: 768px) {
  .login-card {
    padding: 24px;
  }
}
</style>

<script setup lang="ts">
import { displayFormulaTitle, isRandomFormulaName } from '#shared/formula-title'
import type { SavedFormula } from '#shared/types/workspace'
import FormulaDuplicateCheck from '~/components/FormulaDuplicateCheck.vue'

definePageMeta({
  middleware: 'auth',
  bottomNav: false,
  contentWidth: 'reading',
  alias: '/account/formulas/:id',
})
useHead({ title: '公式详情 · 墨析' })

const route = useRoute()
const id = computed(() => String(route.params.id))

// URL fragments are available after hydration, not during server rendering.
onMounted(() => {
  watch(
    () => route.hash,
    (hash) => {
      if (hash === '#image-repair') showRepair.value = true
      if (hash === '#recommendations')
        void navigateTo(
          { path: '/', query: { recommendationFormula: id.value }, hash: '#recommendations' },
          { replace: true },
        )
    },
    { immediate: true },
  )
})

const session = useAccountSession()
const deletion = useFormulaDeleteMutation()

await session

const ownerId = computed(() =>
  session.status.value === 'success' ? session.data.value?.user?.id : undefined,
)
const { request, formula, update } = useAccountFormula(id, ownerId)

await request

const manual = computed(() => formula.value?.versions[0]?.origin === 'MANUAL')
const current = computed(() => formula.value?.versions.at(-1))
const showEditor = ref(false),
  showRepair = ref(false),
  showDelete = ref(false),
  deleting = deletion.busy,
  deleteError = ref('')
const duplicateCheck = ref<InstanceType<typeof FormulaDuplicateCheck>>()
const duplicateAvailable = ref(false)
const identity = computed(() => id.value + ':' + (ownerId.value ?? 'unconfirmed'))

watch(identity, () => {
  duplicateAvailable.value = false
  showEditor.value = false
  showRepair.value = false
  showDelete.value = false
})

const { showToast } = useToast()

function saved(value: SavedFormula) {
  update(value)
  showToast('已保存')
}

async function removeFormula() {
  if (deleting.value || !ownerId.value) return
  deleteError.value = ''
  try {
    await deletion.execute(formula.value?.id ?? id.value)
    showToast('已移入回收站，可在10天内恢复。')
    await navigateTo('/library?space=account')
  } catch (error) {
    if (isAccountWriteCancelled(error)) return
    deleteError.value = workspaceFeedback(error, '暂时无法移入回收站，请稍后重试。')
  }
}

const errorCode = computed(
  () => (request.error.value as { statusCode?: number } | null)?.statusCode,
)
</script>
<template>
  <PageHeader class="formula-page-header" title="公式详情" back-to="/library?space=account" />
  <div
    v-if="session.status.value === 'pending' || request.status.value === 'pending'"
    class="card status-panel"
    role="status"
  >
    正在读取公式…
  </div>
  <div v-else-if="session.error.value" class="card status-panel" role="alert">
    <h2>暂时无法确认账号</h2>
    <p>已隐藏私有公式，请重新连接。</p>
    <button class="text-button" @click="session.refresh()">重新连接账号</button>
  </div>
  <div v-else-if="!ownerId" class="card status-panel" role="alert">
    <h2>请登录后查看</h2>
    <p>请重新连接账号后读取公式。</p>
    <NuxtLink
      :to="{ path: '/login', query: { redirect: route.fullPath } }"
      class="button button-primary"
    >
      前往登录
    </NuxtLink>
  </div>
  <template v-else-if="formula && current && !request.error.value">
    <FormulaDetailContent
      :key="identity"
      :title="displayFormulaTitle(formula.title, formula.versions[0]?.origin === 'RECOGNITION')"
      :needs-name="
        formula.versions[0]?.origin === 'RECOGNITION' &&
        (isRandomFormulaName(formula.title) || formula.title === '未命名公式')
      "
      :latex="current.latex"
      :badge="!manual && current.isMock ? '模拟结果' : undefined"
      :repairable="!!formula.image"
      deletable
      @repair="showRepair = true"
      @edit="showEditor = true"
      @remove="showDelete = true"
    >
      <template #source>
        <section v-if="formula.image" class="card formula-source" aria-label="原图">
          <h3>原图</h3>
          <img :src="'/api/account/files/' + formula.image.id + '/content'" alt="公式原图" />
        </section>
      </template>
      <template #organization>
        <AccountFormulaOrganization :formula="formula" @saved="update" />
      </template>
      <template #primary>
        <FormulaDuplicateCheck
          :key="formula.id + current.id"
          ref="duplicateCheck"
          :formula-id="formula.id"
          :owner-id="ownerId"
          :version-id="current.id"
          hide-trigger
          @available="duplicateAvailable = $event"
        />
        <AccountFormulaRelations
          :key="identity + ':relations'"
          :formula-id="formula.id"
          :owner-id="ownerId"
          :version-id="current.id"
          :duplicate-available="duplicateAvailable"
          @review="duplicateCheck?.review()"
        />
        <AccountFormulaExplanations
          :key="identity + ':explanations'"
          :formula="formula"
          :owner-id="ownerId"
        />
      </template>
      <template #actions>
        <AccountExport :formula="formula" />
      </template>
    </FormulaDetailContent>
    <AccountFormulaLearning
      :key="identity + ':learning'"
      :formula-id="formula.id"
      :owner-id="ownerId"
    />
    <AppModal :open="showRepair" title="重新生成" @close="showRepair = false">
      <FormulaImageRepair
        v-if="showRepair"
        :key="identity + ':repair'"
        :formula="formula"
        :owner-id="ownerId"
        @saved="request.refresh()"
      />
    </AppModal>
    <AccountFormulaEditor
      :key="identity + ':editor'"
      :open="showEditor"
      :formula="formula"
      @close="showEditor = false"
      @saved="saved"
      @reloaded="update"
    />
    <AppModal :open="showDelete" title="移入回收站" @close="!deleting && (showDelete = false)">
      <div class="stack">
        <p>移入后10天内可在回收站恢复。已有对话和导出记录会保留。</p>
        <p v-if="deleteError" class="error-text" role="alert">{{ deleteError }}</p>
        <div class="delete-actions">
          <button class="button button-white" :disabled="deleting" @click="showDelete = false">
            取消
          </button>
          <button class="button delete-button" :disabled="deleting" @click="removeFormula">
            {{ deleting ? '正在移入…' : '确认移入回收站' }}
          </button>
        </div>
      </div>
    </AppModal>
  </template>
  <div v-else class="status-panel card" role="alert">
    <h2>{{ errorCode === 404 ? '未找到这条公式' : '暂时无法打开这条公式' }}</h2>
    <p>
      {{
        errorCode === 404
          ? '记录不存在，或当前账号无权访问。'
          : errorCode === 401
            ? '登录已过期，请重新登录。'
            : '连接暂时失败，请重试。不会影响已保存的内容。'
      }}
    </p>
    <button v-if="errorCode !== 404" class="text-button" @click="request.refresh()">
      重新加载
    </button>
    <NuxtLink to="/library?space=account" class="text-button">返回公式库</NuxtLink>
  </div>
</template>

<style scoped>
.formula-page-header {
  margin-bottom: 10px;
}
.formula-source {
  padding: 16px;
  margin: 12px 0;
}
.formula-source h3 {
  font-size: 14px;
  margin-bottom: 12px;
}
.formula-source img {
  display: block;
  max-width: 100%;
  max-height: 320px;
  object-fit: contain;
  margin-inline: auto;
}
.delete-actions {
  display: flex;
  gap: 10px;
}
.delete-actions .button {
  flex: 1;
}
.delete-button {
  color: #fff;
  background: var(--color-danger);
}
</style>

<script setup lang="ts">
import { computed, ref, toRef } from 'vue'
import type { SavedFormulaVersion } from '#shared/types/workspace'
import { useFormulaLearning } from '~/composables/useFormulaLearning'
import { useLearningGeneration } from '~/composables/useLearningGeneration'

import { filledLearningQuestions, prependPracticeQuestions } from '~/utils/learning-draft'

const props = defineProps<{
  formulaId: string
  ownerId: string
  currentVersion?: Pick<SavedFormulaVersion, 'id' | 'latex'>
}>()
const { showToast } = useToast()
const choosingReview = ref(false)
const questionEditorKey = ref(0)
const learning = useFormulaLearning(toRef(props, 'formulaId'), toRef(props, 'ownerId'))
const { data, draft, dirty, feedback, conflict, remoteChanged, error, saving, validation } =
  learning
const generation = useLearningGeneration(toRef(props, 'formulaId'), toRef(props, 'ownerId'), data)
const { task, pending, running, busy: generating, feedback: generationFeedback } = generation
const canApply = computed(
  () =>
    !!task.value?.applicable &&
    !!data.value &&
    task.value.versionId === data.value.currentVersionId &&
    task.value.learningRevision === data.value.revision,
)
const currentLatex = computed(() =>
  props.currentVersion?.id === data.value?.currentVersionId
    ? props.currentVersion?.latex
    : undefined,
)
const blocked = computed(() => saving.value || conflict.value || remoteChanged.value)
const savedPractice = computed(
  () =>
    task.value?.status === 'COMPLETED' &&
    task.value.questions.every((item) =>
      data.value?.questions.some((saved) => saved.id === item.id),
    ),
)
const practiceOverLimit = computed(() => {
  const generated = task.value?.questions ?? []

  return [data.value?.questions ?? [], draft.value?.questions ?? []].some(
    (existing) => prependPracticeQuestions(generated, existing).length > 20,
  )
})

useFormulaDraftGuard(
  computed(() => true),
  dirty,
  saving,
  learning.persisted,
)

async function save() {
  if (await learning.save()) {
    questionEditorKey.value++
    showToast('已保存')
  }
}

async function scheduleReview(at: 'now' | 'tomorrow' | 'pause') {
  if (await learning.changeReview(at)) {
    choosingReview.value = false
    showToast(at === 'pause' ? '已暂停复习' : '已加入复习')
  }
}

async function savePractice() {
  if (
    !draft.value ||
    !canApply.value ||
    blocked.value ||
    savedPractice.value ||
    practiceOverLimit.value ||
    !task.value
  )
    return

  if (await learning.save(task.value.questions)) showToast('已保存到复习')
}
</script>
<template>
  <section id="learning" class="card learning-section stack" aria-label="学习笔记">
    <header class="learning-header">
      <h2>学习笔记</h2>
    </header>
    <p v-if="!draft && !error" role="status">正在读取学习资料…</p>
    <p v-if="error" class="error-text" role="alert">读取失败。当前草稿如有修改仍保留。</p>
    <form v-if="draft && data" class="stack" :aria-busy="saving" @submit.prevent="save">
      <p v-if="data.contentChanged" role="status" class="info-note">
        公式内容已更新，请核对笔记和问答。点击保存即确认按当前公式继续学习与复习。
      </p>
      <p v-if="remoteChanged" role="alert" class="error-text">
        远端资料已更新，当前草稿未被覆盖。请先复制草稿，再重新读取核对。
      </p>
      <LearningNotesFields v-model="draft" :disabled="saving" :current-latex="currentLatex" />
      <details
        id="learning-questions"
        class="learning-fold"
        :open="$route.hash === '#learning-questions' || undefined"
      >
        <summary>
          自测问答
          <span class="question-count">
            {{ filledLearningQuestions(draft.questions).length }}组
          </span>
          <AppIcon name="chevron" :size="16" />
        </summary>
        <div class="fold-content stack">
          <div class="practice-toolbar">
            <NuxtLink
              v-if="data.reviewEnabled"
              :to="{ path: '/review', query: { formulaId } }"
              class="button button-primary generate-practice start-review"
            >
              <AppIcon name="book" :size="16" />
              开始复习
            </NuxtLink>
          </div>
          <section
            v-if="generationFeedback || generation.query.error.value || (task && !savedPractice)"
            class="stack"
            aria-label="生成学习问答"
          >
            <p v-if="generationFeedback" class="generation-note" role="alert">
              {{ generationFeedback }}
            </p>
            <p v-if="generation.query.error.value" class="generation-note" role="alert">
              最近生成任务读取失败，请重新读取。
            </p>
            <button
              v-if="generation.query.error.value"
              type="button"
              class="text-button"
              :disabled="generation.query.isFetching.value"
              @click="generation.query.refetch()"
            >
              重新读取最近任务
            </button>
            <LearningCandidates
              v-if="!savedPractice"
              :task="task"
              :disabled="blocked"
              :applicable="canApply"
              :over-limit="practiceOverLimit"
              @save="savePractice"
            />
          </section>
          <LearningQuestionsEditor
            :key="questionEditorKey"
            v-model="draft.questions"
            :disabled="saving"
          >
            <template #actions>
              <button
                type="button"
                :aria-label="pending ? '确认原生成请求' : running ? '正在生成…' : '生成练习'"
                class="button button-secondary generate-practice"
                :disabled="
                  saving ||
                  generating ||
                  (!pending &&
                    (data.revision === 0 || running || dirty || conflict || remoteChanged))
                "
                :title="
                  pending || running
                    ? undefined
                    : data.revision === 0 || dirty
                      ? '请先保存笔记'
                      : undefined
                "
                @click="generation.generate"
              >
                <AppIcon name="sparkles" :size="16" />
                {{ pending ? '确认原生成请求' : running ? '正在生成…' : '生成练习' }}
              </button>
            </template>
          </LearningQuestionsEditor>
        </div>
      </details>
      <LearningReviewFields v-model="draft" :disabled="saving" />
      <p v-if="validation && !validation.success" class="error-text" role="status">
        请检查字数、问题内容及数量（最多20组），再保存。
      </p>
      <p v-if="feedback" role="status">{{ feedback }}</p>
      <div class="learning-actions">
        <div class="review-controls">
          <button
            v-if="data.reviewEnabled"
            type="button"
            class="button button-white pause-review"
            :disabled="saving || data.contentChanged || conflict || remoteChanged"
            @click="scheduleReview('pause')"
          >
            暂停复习
          </button>
          <template v-else-if="choosingReview">
            <span class="sr-only">首次复习</span>
            <button
              type="button"
              class="button button-secondary"
              :disabled="saving || data.contentChanged || conflict || remoteChanged"
              @click="scheduleReview('now')"
            >
              现在
            </button>
            <button
              type="button"
              class="button button-white"
              :disabled="saving || data.contentChanged || conflict || remoteChanged"
              @click="scheduleReview('tomorrow')"
            >
              明天
            </button>
          </template>
          <button
            v-else
            type="button"
            class="button button-white join-review"
            :disabled="saving || data.contentChanged || conflict || remoteChanged"
            @click="choosingReview = true"
          >
            加入复习
          </button>
        </div>
        <button
          type="submit"
          class="button button-primary save-note"
          :disabled="
            saving ||
            conflict ||
            remoteChanged ||
            !validation?.success ||
            (!dirty && !data.contentChanged && data.revision > 0)
          "
        >
          {{ saving ? '正在保存…' : '保存笔记' }}
        </button>
      </div>
      <button
        v-if="conflict || remoteChanged"
        type="button"
        class="text-button"
        :disabled="saving"
        @click="learning.copyDraft"
      >
        复制当前草稿
      </button>
      <div class="learning-export">
        <DocumentExportAction
          :formula-ids="[formulaId]"
          initial-mode="study"
          label="导出学习清单"
          :disabled="
            saving ||
            dirty ||
            conflict ||
            remoteChanged ||
            data.contentChanged ||
            data.revision === 0
          "
        />
      </div>
    </form>
    <button
      v-if="error || conflict || remoteChanged"
      type="button"
      class="text-button"
      :disabled="saving || learning.query.isFetching.value"
      @click="learning.reload"
    >
      重新读取学习资料
    </button>
  </section>
</template>
<style scoped>
.generation-note {
  color: var(--color-text-secondary);
  font-size: 12px;
}
.learning-section {
  margin-top: 12px;
  padding: 14px;
  border-radius: 14px;
  min-width: 0;
}
.learning-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
h2 {
  font-size: 20px;
}
.stack {
  gap: 8px;
}

.learning-section :deep(.learning-fold) {
  min-width: 0;
  border-top: 1px solid var(--color-border);
}
.learning-section :deep(.learning-fold > summary) {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 44px;
  cursor: pointer;
  list-style: none;
  font-size: 14px;
  font-weight: 500;
}
.learning-section :deep(.learning-fold > summary::-webkit-details-marker) {
  display: none;
}
.learning-section :deep(.learning-fold > summary > svg:last-child) {
  margin-left: auto;
  transition: transform 0.15s;
}
.learning-section :deep(.learning-fold[open] > summary > svg:last-child) {
  transform: rotate(90deg);
}
.learning-section :deep(.fold-content) {
  display: block;
  padding: 2px 0 4px;
}
.learning-section :deep(.fold-content.stack) {
  display: flex;
}
.learning-section :deep(.question-count) {
  color: var(--color-text-secondary);
  font-size: 12px;
  font-weight: 400;
}
.learning-section :deep(.field-label) {
  font-size: 14px;
}

.save-note,
.review-controls .button {
  min-height: 36px;
  padding: 5px 10px;
  border-radius: 6px;
  font-size: 12px;
  box-shadow: none;
}
.save-note {
  flex-shrink: 0;
  margin-left: auto;
  border-radius: 8px;
}
.join-review {
  color: var(--color-primary);
}
.learning-export {
  border-top: 1px solid var(--color-border);
  padding-top: 4px;
}
.learning-export :deep(.text-button) {
  min-height: 36px;
  font-size: 12px;
}
.generate-practice {
  min-height: 38px;
  padding: 6px 10px;
  border-radius: 8px;
  font-size: 13px;
  font-weight: 600;
  box-shadow: none;
}
.start-review {
  margin-inline-start: auto;
}
.practice-toolbar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}
.pause-review {
  color: var(--color-text-secondary);
}
.review-controls {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  font-size: 13px;
}
</style>

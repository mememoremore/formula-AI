<script setup lang="ts">
import { toRef, computed } from 'vue'
import { useFormulaRecommendations } from '~/composables/useFormulaRecommendations'

const emit = defineEmits<{ saved: [] }>()
const props = withDefaults(
  defineProps<{ formulaId: string; ownerId: string; versionId: string; showHeading?: boolean }>(),
  { showHeading: true },
)
const recommendations = useFormulaRecommendations(
  toRef(props, 'formulaId'),
  toRef(props, 'ownerId'),
  toRef(props, 'versionId'),
)
const {
  query,
  task,
  learning,
  learningQuery,
  pending,
  feedback,
  busy,
  recoveryBlocked,
  running,
  applicable,
} = recommendations
const visibleItem = computed(() => task.value?.items[0])

async function saveCandidate(index: number) {
  if (await recommendations.save(index)) emit('saved')
}
</script>
<template>
  <section id="recommendations" class="card stack intelligence-section" aria-label="公式推荐">
    <h2 v-if="showHeading">相关公式推荐</h2>
    <p
      v-if="!running && !pending && !task && !learning?.contentChanged"
      class="muted recommendation-intro"
    >
      从这条公式出发，发现相关公式与新的解题思路。
    </p>
    <p v-if="learningQuery.error.value" role="alert">
      无法读取已保存资料。
      <button class="text-button" @click="learningQuery.refetch()">重新读取资料</button>
    </p>
    <p v-if="query.error.value" role="alert">
      暂时无法读取推荐。
      <button class="text-button" @click="query.refetch()">重新读取推荐</button>
    </p>
    <p v-if="feedback" class="info-note" role="status">{{ feedback }}</p>
    <template v-if="task">
      <p v-if="running" class="info-note" role="status">生成后会保留结果，可以稍后回来查看。</p>
      <p v-else-if="task.status === 'FAILED'" role="alert">
        {{ task.errorMessage || '本次生成失败，可主动重新生成。' }}
      </p>
      <template v-else-if="task.status === 'COMPLETED'">
        <p v-if="!task.items.length" role="status">暂时没有合适的相关公式。</p>
        <RecommendationCandidate
          v-if="visibleItem"
          :key="task.id"
          :item="visibleItem"
          :index="0"
          :source="task.source"
          :applicable="applicable"
          :busy="busy"
          :saved-id="task.savedFormulaIds[0]"
          :feedback="feedback"
          @save="saveCandidate(0)"
        />
        <p v-if="task.isMock" class="info-note generation-note">
          模拟推荐，请勿作为真实数学结论使用。
        </p>
      </template>
    </template>
    <div
      v-if="pending || learning?.contentChanged || !visibleItem || !applicable"
      class="recommendation-footer"
    >
      <NuxtLink
        v-if="learning?.contentChanged && !pending"
        :to="'/formulas/' + formulaId + '#learning'"
        class="button button-secondary"
      >
        核对学习笔记
      </NuxtLink>
      <button
        v-else
        class="button button-primary"
        :disabled="
          busy || recoveryBlocked || (!pending && (running || !learning || learning.contentChanged))
        "
        @click="recommendations.generate()"
      >
        {{
          busy
            ? '正在确认…'
            : pending
              ? '确认原推荐请求'
              : running
                ? '正在生成推荐…'
                : visibleItem
                  ? '更新推荐'
                  : '生成公式推荐'
        }}
      </button>
    </div>
  </section>
</template>
<style scoped>
.intelligence-section {
  margin-top: 12px;
  padding: 16px;
  gap: 10px;
  overflow-wrap: anywhere;
  min-width: 0;
}
.recommendation-intro {
  font-size: 14px;
  line-height: 1.7;
}
.recommendation-footer {
  display: grid;
}
.recommendation-footer:not(:first-child) {
  margin-top: 2px;
}
.generation-note {
  margin: 0;
  font-size: 11px;
}
</style>

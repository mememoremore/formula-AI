<script setup lang="ts">
import { displayFormulaTitle } from '#shared/formula-title'
import { toRef } from 'vue'
import { useFormulaRelations } from '~/composables/useFormulaRelations'
import type { RelationFormula } from '#shared/schemas/formula-relations'

const props = defineProps<{
  formulaId: string
  ownerId: string
  versionId: string
  duplicateAvailable?: boolean
}>()
const emit = defineEmits<{ review: [] }>()
const relations = useFormulaRelations(
  toRef(props, 'formulaId'),
  toRef(props, 'ownerId'),
  toRef(props, 'versionId'),
)
const { data, query, open, search, selected, candidates, candidatesQuery, feedback, busy } =
  relations

async function reconfirm(formula: RelationFormula) {
  selected.value = { ...formula, reason: 'search' }
  await relations.add()
}
</script>
<template>
  <section class="card stack intelligence-section" aria-label="关联公式">
    <details>
      <summary>
        <span>
          关联公式
          <template v-if="data?.items.length">· {{ data.items.length }}</template>
        </span>
        <AppIcon class="relation-chevron" name="chevron" :size="16" />
      </summary>
      <div class="relations-body stack">
        <p v-if="query.isPending.value" role="status">正在读取关联…</p>
        <p v-if="query.error.value" role="alert">
          暂时无法读取关联。
          <button class="text-button" @click="query.refetch()">重新读取关联</button>
        </p>
        <article v-for="item in data?.items ?? []" :key="item.id" class="stack relation-item">
          <NuxtLink :to="'/formulas/' + item.formula.id">
            <ChatMessageContent
              inline
              :content="
                displayFormulaTitle(item.formula.title, false) +
                (item.kind === 'shared' ? '（同式共用资料）' : '（手动关联）')
              "
            />
          </NuxtLink>
          <MathFormula :latex="item.formula.latex" />
          <p v-if="item.contentChanged" role="status">公式内容已变化，请重新核对关联。</p>
          <button
            v-if="item.contentChanged"
            class="text-button"
            :disabled="busy"
            @click="reconfirm(item.formula)"
          >
            重新核对关联
          </button>
          <button
            v-if="item.kind !== 'shared'"
            class="text-button"
            :disabled="busy"
            @click="relations.remove(item.id, item.formula.id)"
          >
            移除关联
          </button>
        </article>
        <div v-if="!open" class="stack relation-search-entry">
          <p v-if="data && !data.items.length" class="muted relation-empty">暂无关联公式</p>
          <div class="relation-find-actions" :class="{ 'with-review': duplicateAvailable }">
            <button
              v-if="duplicateAvailable"
              class="button button-secondary"
              @click="emit('review')"
            >
              核对疑似同式
            </button>
            <button
              class="button button-secondary button-block"
              :disabled="
                busy || !data || data.items.filter((item) => item.kind !== 'shared').length >= 20
              "
              @click="open = !open"
            >
              查找并关联公式
            </button>
          </div>
        </div>
        <RelatedFormulaPicker
          v-if="open"
          v-model:search="search"
          :items="candidates"
          :selected="selected"
          :busy="busy"
          :loading="candidatesQuery.isFetching.value"
          :has-next="candidatesQuery.hasNextPage.value"
          :error="!!candidatesQuery.error.value"
          @select="selected = $event"
          @confirm="relations.add()"
          @more="candidatesQuery.fetchNextPage()"
          @reload="candidatesQuery.refetch()"
          @close="open = false"
        />
        <p v-if="feedback" role="status">{{ feedback }}</p>
      </div>
    </details>
  </section>
  <p class="info-note relation-hint">
    “查找并关联公式”只连接公式关系，资料各自保留；“核对疑似同式”共用公式资料
  </p>
</template>
<style scoped>
.relation-hint {
  margin: 8px 4px 0;
}
.intelligence-section {
  margin-top: 12px;
  padding: 4px 14px;
}
summary {
  cursor: pointer;
  min-height: 44px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  list-style: none;
  font-weight: 600;
}
summary::-webkit-details-marker {
  display: none;
}
.relation-chevron {
  flex-shrink: 0;
  color: var(--color-text-secondary);
  transition: transform 160ms ease;
}
details[open] .relation-chevron {
  transform: rotate(90deg);
}
@media (prefers-reduced-motion: reduce) {
  .relation-chevron {
    transition: none;
  }
}
.relation-item {
  padding-block: 12px;
  border-bottom: 1px solid var(--color-border);
  overflow-wrap: anywhere;
}
.relations-body {
  gap: 10px;
  padding: 4px 0 10px;
  font-size: 14px;
}
.relation-search-entry {
  gap: 20px;
}
.relation-find-actions {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 10px;
}
.relation-find-actions.with-review {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}
.relation-find-actions > .button {
  min-width: 0;
  width: 100%;
  padding-inline: 6px;
}
.relation-empty {
  margin: 0;
  text-align: center;
}
.relations-body > .button {
  align-self: flex-start;
  min-height: 44px;
  padding: 8px 12px;
  font-size: 13px;
}
</style>

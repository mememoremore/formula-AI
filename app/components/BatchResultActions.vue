<script setup lang="ts">
import { computed } from 'vue'
import type { RecognitionBatchRegion } from '#shared/types/recognition-batch'
import { useBulkSelection } from '~/composables/useBulkSelection'

const props = defineProps<{
  batchId: string
  regions: RecognitionBatchRegion[]
  disabled?: boolean
}>()
const formulas = computed(() => {
  const rows = props.regions.flatMap((region) =>
    region.status === 'COMPLETED' && region.formulaId && region.latex
      ? [{ id: region.formulaId, latex: region.latex, position: region.position }]
      : [],
  )
  const unique = new Map<string, (typeof rows)[number]>()

  for (const row of rows) {
    if (!unique.has(row.id)) unique.set(row.id, row)
  }
  return [...unique.values()]
})
const selection = useBulkSelection(
  formulas,
  () => props.batchId,
  () => !!props.disabled,
)
const { selected, selectedItems } = selection
const exportBlocked = computed(() => !!props.disabled || selected.value.length > 20)
</script>
<template>
  <section v-if="formulas.length" class="card stack batch-actions" aria-label="批量结果操作">
    <h2>结果批量操作</h2>
    <div class="actions-heading">
      <span>已选择 {{ selected.length }} 条</span>
      <button type="button" class="text-button" :disabled="disabled" @click="selection.selectAll">
        全选结果
      </button>
      <button type="button" class="text-button" :disabled="disabled" @click="selection.clear">
        清除选择
      </button>
    </div>
    <details>
      <summary>选择要操作的公式</summary>
      <label v-for="formula in formulas" :key="formula.id" class="formula-choice">
        <input
          type="checkbox"
          :checked="selected.includes(formula.id)"
          :disabled="disabled"
          :aria-label="'选择结果公式 ' + (formula.position + 1)"
          @change="selection.toggle(formula.id)"
        />
        <MathFormula :latex="formula.latex" :display="false" />
      </label>
    </details>
    <div class="actions-heading">
      <FormulaCopyAction
        :formulas="selectedItems.map((item) => item.latex)"
        :disabled="exportBlocked"
      />
      <DocumentExportAction
        :formula-ids="selected"
        label="导出所选Word"
        :disabled="exportBlocked"
      />
      <DocumentExportAction
        :formula-ids="selected"
        initial-mode="study"
        label="生成学习清单"
        :disabled="exportBlocked"
      />
    </div>
    <p v-if="selected.length > 20" class="info-note">每次最多复制或导出20条公式，请减少选择。</p>
  </section>
</template>
<style scoped>
.batch-actions {
  padding: 20px;
  min-width: 0;
}
h2 {
  font-size: 18px;
}
.actions-heading {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 16px;
}
summary {
  min-height: 44px;
  cursor: pointer;
  display: flex;
  align-items: center;
}
.formula-choice {
  display: flex;
  gap: 12px;
  align-items: center;
  min-height: 44px;
  min-width: 0;
}
.formula-choice :deep(.math-formula) {
  min-width: 0;
  overflow-x: auto;
}
</style>

<script setup lang="ts">
import type { SavedFormula } from '#shared/types/workspace'
import { displayFormulaTitle } from '#shared/formula-title'

defineProps<{ formula: SavedFormula }>()
</script>
<template>
  <DocumentExportAction
    :targets="[{ id: formula.id, updatedAt: formula.updatedAt }]"
    :initial-title="displayFormulaTitle(formula.title, !!formula.image)"
    formula-only
    label="导出 Word"
  />
</template>

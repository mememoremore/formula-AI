<script setup lang="ts">
import { displayFormulaTitle } from '#shared/formula-title'
import type { FormulaLibraryItem } from '#shared/types/library'

const props = defineProps<{
  formula: FormulaLibraryItem
  selection?: { checked: boolean; disabled: boolean }
}>()
const emit = defineEmits<{
  categorize: [formula: FormulaLibraryItem]
  select: []
}>()
const { busy, setFavorite } = useAccountFavorite()

async function toggle() {
  await setFavorite(props.formula.id, !props.formula.favorite)
}
</script>
<template>
  <FormulaListCard
    :title="displayFormulaTitle(formula.title, !!formula.imageId)"
    :latex="formula.latex"
    :to="'/formulas/' + formula.id"
    :category="formula.category?.name"
    :favorite="formula.favorite"
    :created-at="formula.createdAt"
    :image-src="formula.imageId ? '/api/account/files/' + formula.imageId + '/content' : undefined"
    :source-label="formula.isMock ? '模拟识别结果' : ''"
    :busy="busy"
    :selection="selection"
    editable-category
    @favorite="toggle"
    @select="emit('select')"
    @category="emit('categorize', formula)"
  />
</template>

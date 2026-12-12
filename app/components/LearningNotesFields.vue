<script setup lang="ts">
import type { LearningInput } from '#shared/schemas/learning'

const model = defineModel<LearningInput>({ required: true })

defineProps<{ disabled: boolean; currentLatex?: string }>()
</script>

<template>
  <fieldset class="stack" :disabled="disabled">
    <div v-if="currentLatex" class="learning-current-formula">
      <MathFormula :latex="currentLatex" aria-label="当前公式" />
    </div>
    <LearningMathField
      v-model="model.conditions"
      label="适用条件"
      placeholder="记录公式成立的前提与使用范围"
      :maxlength="2000"
      :disabled="disabled"
      :current-latex="currentLatex"
    />
    <LearningMathField
      v-model="model.notes"
      label="笔记"
      placeholder="记下你的理解、易错点……"
      :maxlength="6000"
      :disabled="disabled"
      :current-latex="currentLatex"
    />
  </fieldset>
</template>

<style scoped>
fieldset {
  border: 0;
  min-width: 0;
  padding: 0;
  gap: 12px;
}
.learning-current-formula {
  min-width: 0;
  padding: 4px 8px;
  border-radius: 12px;
  background: rgb(250, 248, 253);
}
</style>

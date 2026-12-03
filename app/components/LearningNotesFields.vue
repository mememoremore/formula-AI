<script setup lang="ts">
import type { LearningInput } from '#shared/schemas/learning'

const model = defineModel<LearningInput>({ required: true })

defineProps<{ disabled: boolean }>()
</script>
<template>
  <fieldset class="stack" :disabled="disabled">
    <label>
      <span class="field-label">适用条件</span>
      <MathTextEditor
        v-model="model.conditions"
        legacy-math
        class="input"
        maxlength="2000"
        rows="2"
        placeholder="记录公式成立的前提与使用范围"
        :disabled="disabled"
      />
    </label>
    <label>
      <span class="field-label">笔记</span>
      <MathTextEditor
        v-model="model.notes"
        legacy-math
        class="input"
        maxlength="6000"
        rows="2"
        placeholder="记下你的理解、易错点……"
        :disabled="disabled"
      />
    </label>
  </fieldset>
</template>
<style scoped>
fieldset {
  border: 0;
  min-width: 0;
  padding: 0;
}
textarea {
  min-height: 108px;
  padding: 10px 12px;
  border-radius: 8px;
  width: 100%;
  box-sizing: border-box;
}
</style>

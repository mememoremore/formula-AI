<script setup lang="ts">
import type { LearningInput } from '#shared/schemas/learning'

const model = defineModel<LearningInput>({ required: true })

defineProps<{ disabled: boolean }>()

const options = [
  { value: 'unfamiliar', label: '不熟悉' },
  { value: 'mastered', label: '已掌握' },
] as const
</script>
<template>
  <fieldset class="stack" :disabled="disabled">
    <legend class="sr-only">熟练度与备注</legend>
    <div class="mastery-row">
      <span class="field-label">熟练度</span>
      <AppSelect
        v-model="model.mastery"
        class="mastery-picker"
        label="熟练度"
        :options="options"
        :disabled="disabled"
      />
    </div>
    <details class="learning-fold">
      <summary>
        掌握备注
        <AppIcon name="chevron" :size="16" />
      </summary>
      <label class="fold-content">
        <span class="sr-only">掌握备注</span>
        <textarea v-model="model.masteryNotes" class="input" maxlength="2000" rows="2" />
      </label>
    </details>
  </fieldset>
</template>
<style scoped>
fieldset {
  border: 0;
  min-width: 0;
  padding: 0;
}
textarea {
  width: 100%;
  min-height: 76px;
  border-radius: 8px;
  box-sizing: border-box;
}
.mastery-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.mastery-row .field-label {
  margin: 0;
}
.mastery-picker {
  width: min(150px, 65%);
}
.mastery-picker :deep(.select-trigger .app-icon) {
  transform: rotate(0);
}
.mastery-picker :deep(.select-trigger[aria-expanded='true'] .app-icon) {
  transform: rotate(90deg);
}
</style>

<script setup lang="ts">
const props = defineProps<{ formulaId: string; ownerId: string }>()
const { request, formula } = useAccountFormula(
  computed(() => props.formulaId),
  computed(() => props.ownerId),
)
const current = computed(() => formula.value?.versions.at(-1))
</script>
<template>
  <template v-if="formula && current && !request.error.value">
    <FormulaDuplicateCheck
      :key="formula.id + current.id"
      :formula-id="formula.id"
      :owner-id="ownerId"
      :version-id="current.id"
    />
  </template>
</template>

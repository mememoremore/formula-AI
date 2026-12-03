<script setup lang="ts">
import katex from 'katex'
import { formulaRenderOptions } from '#shared/formula-validation'

const props = withDefaults(defineProps<{ latex: string; display?: boolean }>(), { display: true })
const rendered = computed(() => {
  try {
    return {
      html: katex.renderToString(props.latex, {
        displayMode: props.display,
        ...formulaRenderOptions,
        output: 'htmlAndMathml',
      }),
      error: false,
    }
  } catch {
    return { html: '', error: true }
  }
})
</script>

<template>
  <component
    :is="display ? 'div' : 'span'"
    class="math-formula"
    :class="{ 'math-inline': !display }"
  >
    <template v-if="rendered.error">
      <span class="error-text">公式尚未完整，请继续编辑。</span>
    </template>
    <!-- KaTeX sanitizes its output with trust:false; raw user HTML is never rendered. -->
    <!-- eslint-disable-next-line vue/no-v-html -- Only bounded KaTeX output with trust:false reaches this sink. -->
    <span v-else v-html="rendered.html" />
  </component>
</template>

<style scoped>
.math-formula {
  min-width: 0;
  max-width: 100%;
  overflow-x: auto;
  overflow-y: hidden;
  padding: 7px 2px;
  scrollbar-width: thin;
}
.math-formula :deep(.katex-display) {
  margin: 0.5em 0;
}
.math-formula :deep(.katex) {
  font-size: 1.25em;
}
.math-inline :deep(.katex) {
  font-size: 1.08em;
}
code {
  overflow-wrap: anywhere;
  font-size: 12px;
}
</style>

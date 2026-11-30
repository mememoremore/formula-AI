<script setup lang="ts">
import { BaseEdge, getStraightPath, type EdgeProps } from '@xyflow/vue'
import { knowledgeNodeWidth } from '~/utils/knowledge-layout'

const props = defineProps<EdgeProps>()
const geometry = computed(() => {
  const reversed = props.sourceX - knowledgeNodeWidth > props.targetX
  const sourceX = reversed ? props.sourceX - knowledgeNodeWidth : props.sourceX
  const targetX = reversed ? props.targetX + knowledgeNodeWidth : props.targetX
  const gap = reversed ? sourceX - targetX : targetX - sourceX
  const [path, x, y] = getStraightPath({
    sourceX,
    sourceY: props.sourceY,
    targetX,
    targetY: props.targetY,
  })

  return { path, x, y, gap }
})

const visibleLabel = computed(() => {
  const maxCharacters = Math.min(10, Math.floor((geometry.value.gap - 16) / 12))

  if (maxCharacters < 3 || typeof props.label !== 'string') return undefined

  const characters = Array.from(props.label)

  return characters.length <= maxCharacters
    ? props.label
    : characters.slice(0, maxCharacters - 1).join('') + '…'
})
</script>

<template>
  <BaseEdge
    :id="id"
    :path="geometry.path"
    :label-x="geometry.x"
    :label-y="geometry.y - 13"
    :label="visibleLabel"
    :marker-start="markerStart"
    :marker-end="markerEnd"
    :interaction-width="interactionWidth"
    :style="style"
    :label-style="{ fill: '#61469e', fontSize: 12 }"
    label-show-bg
    :label-bg-style="{ fill: '#f2ecfc' }"
    :label-bg-padding="[5, 3]"
    :label-bg-border-radius="5"
  />
</template>

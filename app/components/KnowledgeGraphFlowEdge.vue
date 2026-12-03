<script setup lang="ts">
import {
  BaseEdge,
  EdgeLabelRenderer,
  getStraightPath,
  useInternalNode,
  type EdgeProps,
} from '@xyflow/vue'
import { knowledgeNodeWidth } from '~/utils/knowledge-layout'
import { knowledgeEdgeEndpoints } from '~/utils/knowledge-edge'

const props = defineProps<EdgeProps>()
const sourceNode = useInternalNode(() => props.source)
const targetNode = useInternalNode(() => props.target)
const geometry = computed(() => {
  const source = sourceNode.value?.internals.positionAbsolute
  const target = targetNode.value?.internals.positionAbsolute
  const points = knowledgeEdgeEndpoints(
    source
      ? { x: source.x + knowledgeNodeWidth / 2, y: source.y + 16 }
      : { x: props.sourceX, y: props.sourceY },
    target
      ? { x: target.x + knowledgeNodeWidth / 2, y: target.y + 16 }
      : { x: props.targetX, y: props.targetY },
  )
  const gap = Math.hypot(points.targetX - points.sourceX, points.targetY - points.sourceY)
  const [path, x, y] = getStraightPath(points)

  return { path, x, y, gap }
})

const labelBox = computed(
  () => props.data?.labelBox as { x: number; y: number; width: number } | undefined,
)

function inspect() {
  if (typeof props.data?.onInspect === 'function') props.data.onInspect()
}
</script>

<template>
  <BaseEdge
    :id="id"
    :path="geometry.path"
    :label-x="geometry.x"
    :label-y="geometry.y - 13"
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
  <EdgeLabelRenderer>
    <button
      v-if="labelBox"
      type="button"
      class="relation-label nodrag nopan"
      :style="{
        transform: `translate(${labelBox.x}px, ${labelBox.y}px)`,
        width: labelBox.width + 'px',
      }"
      :aria-label="'查看关系：' + label"
      @click.stop="inspect"
    >
      {{ label }}
    </button>
  </EdgeLabelRenderer>
</template>
<style scoped>
.relation-label {
  position: absolute;
  pointer-events: all;
  padding: 4px 6px;
  min-height: 0;
  border: 0;
  border-radius: 5px;
  color: #61469e;
  background: #f2ecfc;
  font-size: 11px;
  line-height: 16px;
  white-space: normal;
  overflow-wrap: anywhere;
  text-align: center;
  box-sizing: border-box;
}
</style>

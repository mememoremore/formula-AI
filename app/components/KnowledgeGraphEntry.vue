<script setup lang="ts">
const gradientId = useId()
const curve = 'M9 59C19 58 25 54 34 50C48 43 51 36 68 30C83 25 95 29 108 22C116 18 122 12 135 8'
</script>

<template>
  <NuxtLink to="/knowledge-graph" class="graph-entry">
    <span class="graph-entry-copy">
      <strong>知识图谱</strong>
      <small>按分类查看公式关系</small>
    </span>
    <svg class="graph-entry-mark" viewBox="0 0 144 72" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient :id="gradientId" x1="0%" x2="0%" y1="0%" y2="100%">
          <stop offset="0" stop-opacity=".27" />
          <stop offset="1" stop-opacity="0" />
        </linearGradient>
      </defs>
      <path
        class="graph-entry-grid"
        d="M34 15H137M14 33H137M24 51H137M46 9V61M70 9V61M94 9V61M118 9V61"
        fill="none"
        stroke="currentColor"
      />
      <path :d="curve + 'V61H9Z'" :fill="'url(#' + gradientId + ')'" />
      <path
        class="graph-entry-branch"
        d="M68 30C85 35 89 51 113 48C122 47 129 43 135 40"
        fill="none"
        stroke="currentColor"
      />
      <path :d="curve" fill="none" stroke="currentColor" stroke-width="1.7" />
      <g fill="var(--color-surface)" stroke="currentColor" stroke-width="1.35">
        <circle cx="34" cy="50" r="3.3" />
        <circle cx="108" cy="22" r="3.3" />
        <circle cx="113" cy="48" r="2.8" opacity=".65" />
      </g>
      <circle cx="68" cy="30" r="8.7" fill="currentColor" opacity=".13" />
      <circle
        cx="68"
        cy="30"
        r="4.8"
        fill="currentColor"
        stroke="var(--color-surface)"
        stroke-width="1.65"
      />
    </svg>
  </NuxtLink>
</template>

<style scoped>
.graph-entry {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  min-height: 94px;
  gap: 9px;
  margin-top: 11px;
  padding: 10px 13px 10px 15px;
  border: 1px solid #e3daf5;
  border-radius: 16px;
  color: var(--color-text);
  background: linear-gradient(100deg, var(--color-surface) 32%, #f3eeff);
  box-shadow: 0 3px 9px #43298109;
  transition:
    border-color var(--motion-fast) var(--motion-easing),
    box-shadow var(--motion-fast) var(--motion-easing);
}
.graph-entry:hover,
.graph-entry:focus-visible {
  border-color: #c8b6ef;
}
.graph-entry:focus-visible {
  outline: 2px solid var(--color-focus);
  outline-offset: 2px;
}
.graph-entry:active {
  box-shadow: inset 0 0 0 1px #e4d9fa;
}
.graph-entry-copy {
  display: grid;
  gap: 5px;
  min-width: 0;
}
strong {
  font-size: 17px;
  line-height: var(--line-height-heading);
}
small {
  color: var(--color-text-secondary);
  font-size: var(--font-size-caption);
  line-height: 1.5;
}
.graph-entry-mark {
  display: block;
  width: clamp(108px, 36vw, 144px);
  height: auto;
  color: #7954d3;
  stroke-linecap: round;
}
.graph-entry-mark stop {
  stop-color: #bc9dfc;
}
.graph-entry-grid {
  opacity: 0.12;
  stroke-width: 0.6;
}
.graph-entry-branch {
  opacity: 0.48;
  stroke-width: 1.05;
  stroke-dasharray: 2 3;
}
@media (prefers-reduced-motion: reduce) {
  .graph-entry {
    transition: none;
  }
}
</style>

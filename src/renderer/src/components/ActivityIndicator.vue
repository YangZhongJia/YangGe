<script setup lang="ts">
import { computed } from 'vue'
import { tr } from '../utils/i18n'

const props = defineProps<{
  active: boolean
  kind: 'update' | 'external'
  label: string
  detail?: string
  progress?: number | null
  iconUrl: string
}>()

const percent = computed(() => {
  if (props.progress === null || props.progress === undefined || !Number.isFinite(props.progress)) return null
  return Math.max(0, Math.min(100, Math.round(props.progress)))
})
</script>

<template>
  <Transition name="activity">
    <aside v-if="active" class="activity-toast" :class="kind" role="status" aria-live="polite">
      <span class="activity-icon" aria-hidden="true">
        <img :src="iconUrl" alt="" draggable="false" />
        <span class="activity-orbit"></span>
      </span>
      <span class="activity-copy">
        <strong>{{ label }}</strong>
        <small>{{ detail || (kind === 'update' ? tr('正在接收安装包') : tr('正在同步消息')) }}</small>
      </span>
      <span class="activity-progress" :class="{ waiting: percent === null }">
        <i :style="percent === null ? undefined : { width: `${percent}%` }"></i>
      </span>
      <span v-if="percent !== null" class="activity-percent">{{ percent }}%</span>
    </aside>
  </Transition>
</template>

<style scoped>
.activity-toast {
  position: fixed;
  right: 18px;
  bottom: 18px;
  z-index: 3200;
  width: 286px;
  box-sizing: border-box;
  display: grid;
  grid-template-columns: 34px minmax(0, 1fr) auto;
  grid-template-rows: auto 4px;
  align-items: center;
  column-gap: 10px;
  row-gap: 9px;
  padding: 10px 12px 9px;
  border: 1px solid var(--line);
  border-radius: 12px;
  background: var(--material-strong);
  box-shadow: var(--shadow-float);
  color: var(--text-1);
  pointer-events: none;
}
.activity-icon {
  grid-row: 1;
  position: relative;
  width: 34px;
  height: 34px;
  display: grid;
  place-items: center;
  border-radius: 10px;
  background: var(--primary-weak);
}
.activity-icon img {
  width: 24px;
  height: 24px;
  object-fit: contain;
  animation: activity-breathe 1.8s ease-in-out infinite;
}
.activity-orbit {
  position: absolute;
  inset: 3px;
  border: 1px solid transparent;
  border-top-color: var(--primary);
  border-right-color: rgba(var(--primary-rgb), .35);
  border-radius: 50%;
  animation: activity-spin 1.25s linear infinite;
}
.activity-copy {
  grid-row: 1;
  min-width: 0;
  display: grid;
  gap: 2px;
}
.activity-copy strong,
.activity-copy small {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.activity-copy strong { font-size: 12px; font-weight: 650; }
.activity-copy small { color: var(--text-3); font-size: 10.5px; }
.activity-percent {
  grid-row: 1;
  color: var(--primary);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
}
.activity-progress {
  grid-column: 1 / -1;
  grid-row: 2;
  position: relative;
  height: 4px;
  overflow: hidden;
  border-radius: 99px;
  background: var(--surface-selected);
}
.activity-progress i {
  display: block;
  height: 100%;
  min-width: 8px;
  border-radius: inherit;
  background: var(--primary);
  transition: width 220ms ease-out;
}
.activity-progress.waiting i {
  width: 38%;
  animation: activity-sweep 1.35s ease-in-out infinite;
}
@keyframes activity-spin { to { transform: rotate(360deg); } }
@keyframes activity-breathe { 0%, 100% { transform: scale(1); } 50% { transform: scale(1.08); } }
@keyframes activity-sweep { 0% { transform: translateX(-100%); } 100% { transform: translateX(300%); } }
.activity-enter-active, .activity-leave-active { transition: opacity 160ms ease, transform 160ms ease; }
.activity-enter-from, .activity-leave-to { opacity: 0; transform: translateY(6px); }
@media (prefers-reduced-motion: reduce) {
  .activity-icon img, .activity-orbit, .activity-progress.waiting i { animation: none; }
}
</style>

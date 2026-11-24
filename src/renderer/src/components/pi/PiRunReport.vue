<script setup lang="ts">
import PantryIcon from '../PantryIcon.vue'
import { tr } from '../../utils/i18n'
import { formatDuration, type PiErrorSummary, type PiToolStats } from '../../utils/pi-tools'

defineProps<{
  stats: PiToolStats
  error: PiErrorSummary | null
  running: boolean
  elapsedMs: number
}>()

const emit = defineEmits<{ locate: [id: number] }>()
</script>

<template>
  <section class="run-report" :class="{ failed: stats.failed > 0, running }" :aria-label="tr('本次任务执行报告')">
    <header class="report-head">
      <div class="report-title">
        <span class="report-mark" aria-hidden="true">
          <PantryIcon :name="stats.failed > 0 ? 'warning' : stats.running > 0 || running ? 'loader' : 'check'" :size="15" />
        </span>
        <strong>{{ tr('本次任务执行报告') }}</strong>
        <span v-if="running" class="report-live">{{ tr('执行中') }}</span>
      </div>
      <span class="report-time">{{ elapsedMs > 0 ? formatDuration(elapsedMs) : running ? tr('进行中') : tr('已结束') }}</span>
    </header>

    <div class="report-counts">
      <span class="report-count failed" :class="{ zero: stats.failed === 0 }">
        <strong>{{ stats.failed }}</strong>{{ tr('失败调用') }}
      </span>
      <span class="report-count success" :class="{ zero: stats.success === 0 }">
        <strong>{{ stats.success }}</strong>{{ tr('成功调用') }}
      </span>
      <span class="report-count running" :class="{ zero: stats.running === 0 }">
        <strong>{{ stats.running }}</strong>{{ tr('正在执行') }}
      </span>
      <span v-if="stats.cancelled" class="report-count cancelled">
        <strong>{{ stats.cancelled }}</strong>{{ tr('已取消') }}
      </span>
      <span class="report-total">{{ tr('共 {0} 次工具调用', { 0: stats.total }) }}</span>
    </div>

    <button v-if="error" class="report-error" type="button" @click="emit('locate', error.toolId)">
      <span class="error-copy">
        <span class="error-label">{{ tr('主要异常') }} · {{ error.toolName }}</span>
        <span class="error-summary">{{ error.summary }}</span>
      </span>
      <span class="error-locate">{{ tr('定位') }}<PantryIcon name="chevron-right" :size="13" /></span>
    </button>
    <p v-else-if="stats.total > 0 && !running" class="report-clear">
      <PantryIcon name="check" :size="13" />{{ tr('本次任务未发现失败的工具调用。') }}
    </p>
    <p v-else-if="stats.total > 0" class="report-clear running">
      <span class="pulse-dot" aria-hidden="true"></span>{{ tr('工具仍在执行，失败统计会实时更新。') }}
    </p>
  </section>
</template>

<style scoped>
.run-report {
  width: 100%;
  max-width: 960px;
  box-sizing: border-box;
  padding: 9px 11px;
  border: 1px solid var(--line);
  border-radius: 10px;
  background: var(--bg-window);
  box-shadow: var(--shadow-soft);
  color: var(--text-2);
}
.run-report.failed { border-color: color-mix(in srgb, var(--danger) 28%, var(--line)); }
.run-report.running { border-color: color-mix(in srgb, var(--primary) 28%, var(--line)); }
.report-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; min-width: 0; }
.report-title { display: flex; align-items: center; gap: 7px; min-width: 0; color: var(--text-1); font-size: var(--font-xs); }
.report-title strong { font-weight: 650; }
.report-mark { display: grid; place-items: center; width: 22px; height: 22px; flex: 0 0 22px; border-radius: 6px; background: var(--bg-list); color: var(--text-3); }
.run-report.failed .report-mark { color: var(--danger); background: color-mix(in srgb, var(--danger) 8%, var(--bg-list)); }
.run-report.running .report-mark { color: var(--primary); background: var(--primary-weak); }
.run-report.running .report-mark .pantry-icon { animation: report-spin 1.2s linear infinite; }
.report-live { padding: 1px 6px; border-radius: 99px; background: var(--primary-weak); color: var(--primary); font-size: 10px; font-weight: 600; }
.report-time { flex: 0 0 auto; color: var(--text-3); font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size: 10px; font-variant-numeric: tabular-nums; }
.report-counts { display: flex; align-items: center; flex-wrap: wrap; gap: 11px; margin-top: 7px; padding-left: 29px; color: var(--text-3); font-size: 11px; }
.report-count strong { margin-right: 3px; color: var(--text-2); font-size: 13px; font-variant-numeric: tabular-nums; }
.report-count.failed:not(.zero) strong { color: var(--danger); }
.report-count.success:not(.zero) strong { color: var(--success, #0f9f72); }
.report-count.running:not(.zero) strong { color: var(--primary); }
.report-total { margin-left: auto; color: var(--text-3); font-size: 10px; }
.report-error { display: flex; align-items: center; gap: 12px; width: 100%; margin-top: 8px; padding: 7px 8px; border: 1px solid color-mix(in srgb, var(--danger) 22%, var(--line)); border-radius: 7px; background: color-mix(in srgb, var(--danger) 6%, var(--bg-list)); color: var(--text-2); text-align: left; cursor: pointer; }
.report-error:hover { background: color-mix(in srgb, var(--danger) 9%, var(--bg-list)); }
.error-copy { display: flex; flex-direction: column; gap: 2px; min-width: 0; flex: 1; }
.error-label { color: var(--danger); font-size: 10px; font-weight: 600; }
.error-summary { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--text-2); font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size: 11px; }
.error-locate { display: inline-flex; align-items: center; gap: 2px; flex: 0 0 auto; color: var(--text-3); font-size: 10px; }
.report-clear { display: flex; align-items: center; gap: 5px; margin: 7px 0 0 29px; color: var(--success, #0f9f72); font-size: 11px; }
.report-clear.running { color: var(--text-3); }
.pulse-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--primary); animation: report-pulse 1.1s ease-in-out infinite; }
@keyframes report-spin { to { transform: rotate(360deg); } }
@keyframes report-pulse { 0%, 100% { opacity: .35; } 50% { opacity: 1; } }
@media (prefers-reduced-motion: reduce) {
  .run-report.running .report-mark .pantry-icon, .pulse-dot { animation: none; }
}
</style>

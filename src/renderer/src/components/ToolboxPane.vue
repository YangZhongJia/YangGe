<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { tr } from '../utils/i18n'
import type { RecordingView } from '../../../shared/ipc'
import { useCabinetStore } from '../stores/cabinet'

// 工具箱首页：只做入口分发，不放业务状态。
// 录屏与文件柜从这里进入二级页；导航栏只保留「工具箱」一个入口。

const emit = defineEmits<{ open: [page: 'record' | 'cabinet' | 'remote-pc'] }>()

const cabinet = useCabinetStore()
const recordings = ref<RecordingView[]>([])
const loadingRecordings = ref(false)
const remotePcStatus = ref<{ enabled: boolean; running: boolean; port: number } | null>(null)

const recordingCount = computed(() => recordings.value.length)
const remotePcLabel = computed(() => {
  if (!remotePcStatus.value) return tr('正在读取…')
  if (remotePcStatus.value.running) return tr('运行中 · 端口 {0}', { 0: remotePcStatus.value.port })
  return remotePcStatus.value.enabled ? tr('已启用 · 未运行') : tr('未启用')
})

const cabinetStatus = computed(() => {
  if (!cabinet.shareRoot) return tr('未开启共享')
  return cabinet.shareMode === 'write' ? tr('可读可传') : tr('只读共享')
})

async function loadRecordings(): Promise<void> {
  loadingRecordings.value = true
  try {
    recordings.value = await window.pantry.listRecordings()
  } catch {
    recordings.value = []
  } finally {
    loadingRecordings.value = false
  }
}

onMounted(() => {
  void loadRecordings()
  void cabinet.init()
  void window.pantry.getRemotePcStatus().then((status) => {
    remotePcStatus.value = { enabled: status.enabled, running: status.running, port: status.port }
  }).catch(() => {
    remotePcStatus.value = null
  })
})
</script>

<template>
  <section class="toolbox">
    <header class="toolbox-head">
      <span class="toolbox-mark" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
          <rect x="3.6" y="8.4" width="16.8" height="11" rx="2.2" />
          <path d="M3.6 12.2h16.8" />
          <path d="M9.4 8.4V6.6c0-.7.6-1.3 1.3-1.3h2.6c.7 0 1.3.6 1.3 1.3v1.8" />
          <path d="M11.2 12.2v2.6h1.6v-2.6" />
        </svg>
      </span>
      <div class="toolbox-title">
        <h1>{{ tr('工具箱') }}</h1>
        <p>{{ tr('录屏、文件柜与远程电脑都收在这里，只在本机与内网使用。') }}</p>
      </div>
    </header>

    <div class="tool-grid">
      <button type="button" class="tool-card" @click="emit('open', 'record')">
        <span class="tool-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
            <rect x="3" y="5" width="18" height="13" rx="2" />
            <circle cx="12" cy="11.5" r="3" />
            <path d="M8 21h8" />
          </svg>
        </span>
        <span class="tool-copy">
          <strong>{{ tr('录屏') }}</strong>
          <span>{{ tr('录制屏幕或窗口，自动转成 MP4，只保存在本机。') }}</span>
          <small>{{ loadingRecordings ? tr('正在读取…') : tr('最近 {0} 个录像', { 0: recordingCount }) }}</small>
        </span>
        <svg class="tool-chevron" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="m9.5 6 6 6-6 6" />
        </svg>
      </button>

      <button type="button" class="tool-card" @click="emit('open', 'remote-pc')">
        <span class="tool-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
            <rect x="3.2" y="4.6" width="17.6" height="11.6" rx="2" />
            <path d="M8.4 20h7.2" />
            <path d="M12 16.2V20" />
            <path d="M8.2 9.4h2.1l1.7 2.2 1.7-2.2h2.1" />
          </svg>
        </span>
        <span class="tool-copy">
          <strong>{{ tr('远程电脑') }}</strong>
          <span>{{ tr('让本机 AI 通过 MCP 远程执行命令、读写文件、管理进程与截屏；仅限内网。') }}</span>
          <small>{{ remotePcLabel }}</small>
        </span>
        <svg class="tool-chevron" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="m9.5 6 6 6-6 6" />
        </svg>
      </button>

      <button type="button" class="tool-card" @click="emit('open', 'cabinet')">
        <span class="tool-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
            <rect x="4" y="4.6" width="16" height="14.8" rx="2.2" />
            <path d="M4 12h16" />
            <path d="M10.2 8.4h3.6" />
            <path d="M10.2 15.6h3.6" />
          </svg>
        </span>
        <span class="tool-copy">
          <strong>{{ tr('文件柜') }}</strong>
          <span>{{ tr('共享本机文件夹，也可以浏览同事公开的文件柜。') }}</span>
          <small>{{ cabinetStatus }}</small>
        </span>
        <svg class="tool-chevron" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="m9.5 6 6 6-6 6" />
        </svg>
      </button>
    </div>

    <p class="toolbox-note">
      <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <circle cx="12" cy="12" r="8.4" />
        <path d="M12 11v5.2" />
        <path d="M12 7.9h.01" />
      </svg>
      <span>{{ tr('这些工具不会访问外网；文件、录像与远程连接都留在本机与内网。') }}</span>
    </p>
  </section>
</template>

<style scoped>
.toolbox {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  overflow-y: auto;
  padding: 22px 26px 26px;
  background: var(--bg-window);
  color: var(--text-1);
  box-sizing: border-box;
}
.toolbox-head {
  display: flex;
  align-items: center;
  gap: 12px;
  padding-bottom: 16px;
  border-bottom: 1px solid var(--line);
}
.toolbox-mark {
  display: grid;
  place-items: center;
  width: 40px;
  height: 40px;
  flex: 0 0 40px;
  border-radius: 11px;
  background: var(--primary-weak);
  color: var(--primary);
}
.toolbox-title h1 {
  margin: 0;
  font-size: 18px;
  font-weight: 700;
  line-height: 1.3;
}
.toolbox-title p {
  margin: 3px 0 0;
  color: var(--text-3);
  font-size: 11px;
}
.tool-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
  gap: 10px;
  margin-top: 16px;
}
.tool-card {
  display: flex;
  align-items: flex-start;
  gap: 11px;
  min-width: 0;
  padding: 13px 13px;
  border: 1px solid var(--line);
  border-radius: 10px;
  background: var(--bg-window);
  color: var(--text-1);
  font: inherit;
  text-align: left;
  cursor: pointer;
  transition: border-color 140ms ease, background 140ms ease;
}
.tool-card:hover {
  border-color: color-mix(in srgb, var(--primary) 34%, var(--line));
  background: color-mix(in srgb, var(--primary) 3%, var(--bg-window));
}
.tool-card:focus-visible {
  outline: 2px solid var(--primary);
  outline-offset: 2px;
}
.tool-icon {
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  flex: 0 0 34px;
  border-radius: 9px;
  border: 1px solid var(--line);
  background: var(--bg-list);
  color: var(--primary);
}
.tool-copy {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}
.tool-copy strong {
  font-size: 13px;
  font-weight: 650;
}
.tool-copy span {
  color: var(--text-3);
  font-size: 11px;
  line-height: 1.55;
}
.tool-copy small {
  color: var(--text-3);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
}
.tool-chevron {
  flex: 0 0 auto;
  margin-top: 8px;
  color: var(--text-3);
}
.toolbox-note {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 16px 0 0;
  color: var(--text-3);
  font-size: 10px;
}
@media (max-width: 900px) {
  .toolbox { padding: 18px 16px 20px; }
}
</style>

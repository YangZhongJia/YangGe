<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import type { PiProjectFileView, PiSessionView, PiUsageView } from '../../../../shared/ipc'
import { formatBytes, formatDuration, relativeTime, TOOL_KIND_ORDER, type PiToolKind, type PiToolStats } from '../../utils/pi-tools'
import { tr } from '../../utils/i18n'

const props = defineProps<{
  projectName: string
  projectPath: string
  files: PiProjectFileView[]
  session: PiSessionView | null
  currentModelName: string
  currentModelMeta: string
  thinkingLevel: string
  usage: PiUsageView | null
  stats: PiToolStats
  running: boolean
  now: number
}>()

const emit = defineEmits<{ close: [] }>()

type TabId = 'project' | 'session' | 'tools'

const TABS: ReadonlyArray<{ id: TabId; label: string }> = [
  { id: 'project', label: '项目' },
  { id: 'session', label: '会话' },
  { id: 'tools', label: '工具' }
]

const KIND_LABELS: Record<PiToolKind, string> = {
  bash: 'Bash',
  python: 'Python',
  file: '文件',
  network: '网络',
  search: '搜索',
  other: '其他'
}

const activeTab = ref<TabId>('project')
const copiedKey = ref('')
let copyTimer: number | undefined

async function copyText(text: string | null | undefined, key: string): Promise<void> {
  const value = (text ?? '').trim()
  if (!value) return
  try {
    await navigator.clipboard.writeText(value)
    copiedKey.value = key
    if (copyTimer !== undefined) window.clearTimeout(copyTimer)
    copyTimer = window.setTimeout(() => {
      copiedKey.value = ''
      copyTimer = undefined
    }, 1400)
  } catch {
    // 剪贴板不可用时静默失败，面板其余信息保持可用。
  }
}

onBeforeUnmount(() => {
  if (copyTimer !== undefined) window.clearTimeout(copyTimer)
})

function onTabKeydown(event: KeyboardEvent): void {
  const currentIndex = TABS.findIndex((item) => item.id === activeTab.value)
  let nextIndex = currentIndex
  if (event.key === 'ArrowRight') nextIndex = (currentIndex + 1) % TABS.length
  else if (event.key === 'ArrowLeft') nextIndex = (currentIndex - 1 + TABS.length) % TABS.length
  else if (event.key === 'Home') nextIndex = 0
  else if (event.key === 'End') nextIndex = TABS.length - 1
  else return
  const next = TABS[nextIndex]
  if (!next) return
  event.preventDefault()
  activeTab.value = next.id
  const buttons = (event.currentTarget as HTMLElement | null)?.querySelectorAll<HTMLButtonElement>('[role="tab"]')
  buttons?.[nextIndex]?.focus()
}

const sessionCreatedAt = computed(() => {
  const value = props.session?.createdAt ?? 0
  return Number.isFinite(value) && value > 0 ? value : 0
})

const createdAtText = computed(() => (sessionCreatedAt.value ? new Date(sessionCreatedAt.value).toLocaleString() : ''))

const sessionDurationText = computed(() => {
  if (!sessionCreatedAt.value) return ''
  if (!Number.isFinite(props.now) || props.now <= 0) return ''
  return formatDuration(Math.max(0, props.now - sessionCreatedAt.value))
})

const hasContext = computed(
  () => props.usage !== null && Number.isFinite(props.usage.contextWindow) && props.usage.contextWindow > 0
)

const usagePercent = computed(() => {
  const usage = props.usage
  if (!usage || !Number.isFinite(usage.contextWindow) || usage.contextWindow <= 0) return 0
  const tokens = Number.isFinite(usage.totalTokens) ? usage.totalTokens : 0
  return Math.min(100, Math.max(0, (tokens / usage.contextWindow) * 100))
})

const usagePercentText = computed(() => `${Math.round(usagePercent.value)}%`)

const costText = computed(() => {
  const cost = props.usage?.cost
  return cost !== undefined && Number.isFinite(cost) ? `$${cost.toFixed(4)}` : ''
})

const toolRows = computed(() =>
  TOOL_KIND_ORDER.map((kind) => ({
    kind,
    label: tr(KIND_LABELS[kind]),
    count: Math.max(0, props.stats.byKind[kind] ?? 0)
  }))
)

const maxKindCount = computed(() => toolRows.value.reduce((max, row) => Math.max(max, row.count), 0))

function kindWidth(count: number): string {
  const max = maxKindCount.value
  if (max <= 0) return '0%'
  return `${Math.round((count / max) * 100)}%`
}

function tokenText(value: number): string {
  return Number.isFinite(value) ? value.toLocaleString() : '—'
}

function fileModifiedText(modifiedAt: number): string {
  const value = relativeTime(modifiedAt, props.now)
  if (!value) return ''
  return tr(value.source, value.params)
}
</script>

<template>
  <aside class="inspector" :aria-label="tr('详情')">
    <header class="head">
      <h2 class="head-title">{{ tr('详情') }}</h2>
      <button class="icon-btn" type="button" :title="tr('收起详情')" :aria-label="tr('收起详情')" @click="emit('close')">
        <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" />
        </svg>
      </button>
    </header>

    <div class="tabs" role="tablist" :aria-label="tr('详情分类')" @keydown="onTabKeydown">
      <button
        v-for="item in TABS"
        :id="`pi-inspector-tab-${item.id}`"
        :key="item.id"
        class="tab"
        :class="{ active: activeTab === item.id }"
        type="button"
        role="tab"
        :aria-selected="activeTab === item.id"
        :aria-controls="`pi-inspector-panel-${item.id}`"
        :tabindex="activeTab === item.id ? 0 : -1"
        @click="activeTab = item.id"
      >
        {{ tr(item.label) }}
      </button>
    </div>

    <div class="body">
      <section
        v-show="activeTab === 'project'"
        id="pi-inspector-panel-project"
        class="panel"
        role="tabpanel"
        aria-labelledby="pi-inspector-tab-project"
        tabindex="0"
      >
        <div class="summary">
          <p class="project-name" :title="projectName">{{ projectName || tr('未命名项目') }}</p>
          <div class="path-row">
            <span class="path-text" :title="projectPath">{{ projectPath || tr('未提供项目路径') }}</span>
            <button
              class="copy-btn"
              :class="{ copied: copiedKey === 'path' }"
              type="button"
              :title="tr('复制路径')"
              :aria-label="tr('复制路径')"
              :disabled="!projectPath"
              @click="copyText(projectPath, 'path')"
            >
              {{ copiedKey === 'path' ? tr('已复制') : tr('复制') }}
            </button>
          </div>
        </div>

        <div class="section-head">
          <h3 class="section-title">{{ tr('项目文件') }}</h3>
          <span class="section-count">{{ files.length }}</span>
        </div>

        <div v-if="files.length" class="file-list">
          <div v-for="file in files" :key="file.path" class="file-row" :title="file.path">
            <svg v-if="file.isDirectory" class="file-icon dir" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path
                d="M2 4.6c0-.9.7-1.6 1.6-1.6h2.1c.4 0 .8.2 1.1.5l.8.8h4.8c.9 0 1.6.7 1.6 1.6v5.5c0 .9-.7 1.6-1.6 1.6H3.6c-.9 0-1.6-.7-1.6-1.6V4.6Z"
                stroke="currentColor"
                stroke-width="1.2"
                stroke-linejoin="round"
              />
            </svg>
            <svg v-else class="file-icon" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path d="M4 1.8h4.7L12.2 5v9.2H4V1.8Z" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round" />
              <path d="M8.6 1.9V5h3.5" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round" />
            </svg>
            <span class="file-name">{{ file.name }}</span>
            <span class="file-meta">
              <span v-if="!file.isDirectory" class="file-size">{{ formatBytes(file.size) }}</span>
              <span v-if="fileModifiedText(file.modifiedAt)" class="file-time">{{ fileModifiedText(file.modifiedAt) }}</span>
            </span>
          </div>
        </div>
        <p v-else class="empty">{{ tr('Pi 未返回项目文件') }}</p>
      </section>

      <section
        v-show="activeTab === 'session'"
        id="pi-inspector-panel-session"
        class="panel"
        role="tabpanel"
        aria-labelledby="pi-inspector-tab-session"
        tabindex="0"
      >
        <div class="run-card">
          <span class="status-dot" :class="{ running }" aria-hidden="true"></span>
          <span class="run-label">{{ running ? tr('运行中') : tr('空闲') }}</span>
          <span v-if="sessionDurationText" class="run-duration">{{ tr('会话时长') }} {{ sessionDurationText }}</span>
        </div>

        <div v-if="session" class="card">
          <div class="field">
            <span class="field-label">{{ tr('会话 ID') }}</span>
            <div class="field-row">
              <span class="field-value mono ellipsis" :title="session.id">{{ session.id }}</span>
              <button
                class="copy-btn"
                :class="{ copied: copiedKey === 'session' }"
                type="button"
                :title="tr('复制会话 ID')"
                :aria-label="tr('复制会话 ID')"
                @click="copyText(session.id, 'session')"
              >
                {{ copiedKey === 'session' ? tr('已复制') : tr('复制') }}
              </button>
            </div>
          </div>
          <div v-if="createdAtText" class="field">
            <span class="field-label">{{ tr('创建时间') }}</span>
            <span class="field-value">{{ createdAtText }}</span>
          </div>
          <div v-if="session.title" class="field">
            <span class="field-label">{{ tr('会话标题') }}</span>
            <span class="field-value">{{ session.title }}</span>
          </div>
        </div>
        <p v-else class="empty">{{ tr('暂无活动会话') }}</p>

        <div class="card">
          <div class="field">
            <span class="field-label">{{ tr('模型') }}</span>
            <span class="field-value">{{ currentModelName || tr('未选择模型') }}</span>
            <span v-if="currentModelMeta" class="field-hint">{{ currentModelMeta }}</span>
          </div>
          <div class="field">
            <span class="field-label">{{ tr('思考等级') }}</span>
            <span class="field-value">{{ thinkingLevel || tr('未设置') }}</span>
          </div>
        </div>

        <div v-if="usage" class="card">
          <div class="usage-head">
            <span class="field-label">{{ tr('令牌用量') }}</span>
            <span v-if="hasContext" class="usage-percent">{{ usagePercentText }}</span>
          </div>
          <div
            v-if="hasContext"
            class="meter"
            role="progressbar"
            :aria-valuenow="Math.round(usagePercent)"
            aria-valuemin="0"
            aria-valuemax="100"
            :aria-label="tr('上下文占用')"
          >
            <i class="meter-fill" :style="{ width: `${usagePercent}%` }"></i>
          </div>
          <div class="usage-total">
            {{ tokenText(usage.totalTokens) }}<template v-if="hasContext"> / {{ tokenText(usage.contextWindow) }}</template>
          </div>
          <div class="usage-grid">
            <span class="usage-item"><span>{{ tr('输入') }}</span><b>{{ tokenText(usage.input) }}</b></span>
            <span class="usage-item"><span>{{ tr('输出') }}</span><b>{{ tokenText(usage.output) }}</b></span>
            <span class="usage-item"><span>{{ tr('缓存读') }}</span><b>{{ tokenText(usage.cacheRead) }}</b></span>
            <span class="usage-item"><span>{{ tr('缓存写') }}</span><b>{{ tokenText(usage.cacheWrite) }}</b></span>
          </div>
          <div v-if="costText" class="usage-cost">
            <span>{{ tr('费用') }}</span><b>{{ costText }}</b>
          </div>
        </div>
        <p v-else class="empty">{{ tr('暂无用量数据') }}</p>
      </section>

      <section
        v-show="activeTab === 'tools'"
        id="pi-inspector-panel-tools"
        class="panel"
        role="tabpanel"
        aria-labelledby="pi-inspector-tab-tools"
        tabindex="0"
      >
        <div class="stat-grid">
          <div class="stat">
            <span class="stat-label">{{ tr('总数') }}</span>
            <b class="stat-value">{{ stats.total }}</b>
          </div>
          <div class="stat">
            <span class="stat-label">{{ tr('成功') }}</span>
            <b class="stat-value success">{{ stats.success }}</b>
          </div>
          <div class="stat">
            <span class="stat-label">{{ tr('失败') }}</span>
            <b class="stat-value failed">{{ stats.failed }}</b>
          </div>
          <div class="stat">
            <span class="stat-label">{{ tr('运行中') }}</span>
            <b class="stat-value running">{{ stats.running }}</b>
          </div>
          <div class="stat">
            <span class="stat-label">{{ tr('已取消') }}</span>
            <b class="stat-value cancelled">{{ stats.cancelled }}</b>
          </div>
        </div>

        <template v-if="stats.total > 0">
          <div class="section-head">
            <h3 class="section-title">{{ tr('按类型') }}</h3>
          </div>
          <div class="kind-list">
            <div v-for="row in toolRows" :key="row.kind" class="kind-row">
              <span class="kind-name">{{ row.label }}</span>
              <span class="kind-track"><i class="kind-fill" :style="{ width: kindWidth(row.count) }"></i></span>
              <span class="kind-count">{{ row.count }}</span>
            </div>
          </div>
        </template>
        <p v-else class="empty">{{ tr('暂无工具调用') }}</p>
      </section>
    </div>
  </aside>
</template>

<style scoped>
.inspector {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  box-sizing: border-box;
  border-left: 1px solid var(--line);
  background: var(--bg-window);
  color: var(--text-1);
  font-size: var(--font-xs);
}

.head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex: 0 0 auto;
  min-height: 44px;
  padding: 8px 8px 8px 12px;
  border-bottom: 1px solid var(--line);
}

.head-title {
  margin: 0;
  font-size: var(--font-sm);
  font-weight: 600;
  line-height: 1.3;
  white-space: nowrap;
}

.icon-btn {
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 0;
  border-radius: var(--radius-control);
  background: none;
  color: var(--text-3);
  cursor: pointer;
  transition: background 150ms ease, color 150ms ease;
}
.icon-btn:hover {
  background: var(--bg-list);
  color: var(--text-1);
}
.icon-btn:focus-visible {
  outline: 2px solid var(--primary);
  outline-offset: 1px;
}
.icon-btn svg {
  width: 14px;
  height: 14px;
}

.tabs {
  display: flex;
  gap: 2px;
  flex: 0 0 auto;
  padding: 6px 8px 0;
  border-bottom: 1px solid var(--line);
  background: var(--bg-window);
}

.tab {
  position: relative;
  flex: 1 1 0;
  min-width: 0;
  height: 30px;
  padding: 0 4px;
  border: 0;
  border-radius: var(--radius-control) var(--radius-control) 0 0;
  background: none;
  color: var(--text-3);
  font: inherit;
  font-size: var(--font-xs);
  cursor: pointer;
  transition: background 150ms ease, color 150ms ease;
}
.tab:hover {
  background: var(--bg-list);
  color: var(--text-1);
}
.tab.active {
  color: var(--text-1);
  font-weight: 600;
}
.tab.active::after {
  content: '';
  position: absolute;
  left: 6px;
  right: 6px;
  bottom: -1px;
  height: 2px;
  border-radius: 2px 2px 0 0;
  background: var(--primary);
}
.tab:focus-visible {
  outline: 2px solid var(--primary);
  outline-offset: -2px;
}

.body {
  flex: 1 1 auto;
  min-height: 0;
  overflow-x: hidden;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
  scrollbar-color: var(--line) transparent;
}
.body::-webkit-scrollbar {
  width: 6px;
}
.body::-webkit-scrollbar-thumb {
  border-radius: 6px;
  background: var(--line);
}

.panel {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 8px;
}
.panel:focus-visible {
  outline: 2px solid var(--primary);
  outline-offset: -2px;
}

.summary {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
  padding: 8px;
  border: 1px solid var(--line);
  border-radius: var(--radius-control);
  background: var(--bg-list);
}

.project-name {
  margin: 0;
  overflow: hidden;
  color: var(--text-1);
  font-size: var(--font-sm);
  font-weight: 600;
  line-height: 1.35;
  text-overflow: ellipsis;
  white-space: nowrap;
  user-select: text;
}

.path-row,
.field-row {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
}

.path-text {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  color: var(--text-3);
  font-family: ui-monospace, SFMono-Regular, Consolas, 'Liberation Mono', monospace;
  font-size: 11px;
  line-height: 1.4;
  text-overflow: ellipsis;
  white-space: nowrap;
  user-select: text;
}

.copy-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  height: 22px;
  min-width: 48px;
  padding: 0 6px;
  border: 1px solid var(--line);
  border-radius: 6px;
  background: var(--bg-window);
  color: var(--text-3);
  font: inherit;
  font-size: 11px;
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
  transition: background 150ms ease, border-color 150ms ease, color 150ms ease;
}
.copy-btn:hover:not(:disabled) {
  border-color: var(--text-3);
  color: var(--text-1);
}
.copy-btn:disabled {
  opacity: 0.5;
  cursor: default;
}
.copy-btn:focus-visible {
  outline: 2px solid var(--primary);
  outline-offset: 1px;
}
.copy-btn.copied {
  border-color: var(--online);
  background: var(--online-weak);
  color: var(--online);
}

.section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 0 2px;
}

.section-title {
  margin: 0;
  color: var(--text-3);
  font-size: 11px;
  font-weight: 600;
  line-height: 1.4;
}

.section-count {
  color: var(--text-3);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
}

.file-list {
  max-height: 360px;
  overflow-y: auto;
  border: 1px solid var(--line);
  border-radius: var(--radius-control);
  background: var(--bg-window);
  scrollbar-width: thin;
  scrollbar-color: var(--line) transparent;
}
.file-list::-webkit-scrollbar {
  width: 6px;
}
.file-list::-webkit-scrollbar-thumb {
  border-radius: 6px;
  background: var(--line);
}

.file-row {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  padding: 5px 8px;
}
.file-row + .file-row {
  border-top: 1px solid var(--line);
}
.file-row:hover {
  background: var(--bg-list);
}

.file-icon {
  flex: 0 0 14px;
  width: 14px;
  height: 14px;
  color: var(--text-3);
}
.file-icon.dir {
  color: var(--text-2);
}

.file-name {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  color: var(--text-1);
  font-size: 12px;
  line-height: 1.35;
  text-overflow: ellipsis;
  white-space: nowrap;
  user-select: text;
}

.file-meta {
  display: flex;
  flex: 0 0 auto;
  flex-direction: column;
  align-items: flex-end;
  gap: 1px;
  max-width: 42%;
  color: var(--text-3);
  font-size: 10px;
  line-height: 1.25;
  font-variant-numeric: tabular-nums;
}
.file-size,
.file-time {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.empty {
  margin: 0;
  padding: 16px 12px;
  border: 1px dashed var(--line);
  border-radius: var(--radius-control);
  background: var(--bg-list);
  color: var(--text-3);
  font-size: var(--font-xs);
  line-height: 1.6;
  text-align: center;
}

.run-card {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  padding: 7px 8px;
  border: 1px solid var(--line);
  border-radius: var(--radius-control);
  background: var(--bg-list);
  color: var(--text-2);
  font-size: var(--font-xs);
}

.status-dot {
  flex: 0 0 6px;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--offline);
}
.status-dot.running {
  background: var(--primary);
  box-shadow: 0 0 0 3px var(--primary-weak);
  animation: inspector-pulse 1.4s ease-in-out infinite;
}

.run-label {
  color: var(--text-1);
  font-weight: 500;
}

.run-duration {
  flex: 0 0 auto;
  margin-left: auto;
  color: var(--text-3);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

@keyframes inspector-pulse {
  0%,
  100% {
    opacity: 0.55;
  }
  50% {
    opacity: 1;
  }
}

.card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
  padding: 8px;
  border: 1px solid var(--line);
  border-radius: var(--radius-control);
  background: var(--bg-list);
}

.field {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.field-label {
  color: var(--text-3);
  font-size: 10px;
  line-height: 1.4;
}

.field-value {
  min-width: 0;
  color: var(--text-1);
  font-size: 12px;
  line-height: 1.45;
  overflow-wrap: anywhere;
  user-select: text;
}

.field-row .field-value {
  flex: 1 1 auto;
}

.mono {
  font-family: ui-monospace, SFMono-Regular, Consolas, 'Liberation Mono', monospace;
  font-size: 11px;
}

.ellipsis {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.field-hint {
  color: var(--text-3);
  font-size: 10px;
  line-height: 1.4;
  overflow-wrap: anywhere;
}

.usage-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
}

.usage-percent {
  color: var(--text-2);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.meter {
  height: 4px;
  overflow: hidden;
  border-radius: 999px;
  background: var(--line);
}

.meter-fill {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: var(--primary);
  transition: width 200ms ease;
}

.usage-total {
  color: var(--text-1);
  font-family: ui-monospace, SFMono-Regular, Consolas, 'Liberation Mono', monospace;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.usage-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 4px 10px;
}

.usage-item {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 6px;
  min-width: 0;
  color: var(--text-3);
  font-size: 10px;
}
.usage-item b {
  color: var(--text-2);
  font-size: 11px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
}

.usage-cost {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  padding-top: 6px;
  border-top: 1px solid var(--line);
  color: var(--text-3);
  font-size: 11px;
}
.usage-cost b {
  color: var(--text-1);
  font-size: 11px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.stat-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 6px;
}

.stat {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
  padding: 6px 8px;
  border: 1px solid var(--line);
  border-radius: var(--radius-control);
  background: var(--bg-list);
}

.stat-label {
  overflow: hidden;
  color: var(--text-3);
  font-size: 10px;
  line-height: 1.4;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.stat-value {
  color: var(--text-1);
  font-size: var(--font-sm);
  font-weight: 600;
  line-height: 1.3;
  font-variant-numeric: tabular-nums;
}
.stat-value.success {
  color: var(--online);
}
.stat-value.failed {
  color: var(--danger);
}
.stat-value.running {
  color: var(--primary);
}
.stat-value.cancelled {
  color: var(--text-3);
}

.kind-list {
  display: flex;
  flex-direction: column;
  gap: 7px;
  padding: 2px;
}

.kind-row {
  display: grid;
  grid-template-columns: 44px minmax(0, 1fr) 22px;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.kind-name {
  overflow: hidden;
  color: var(--text-2);
  font-size: 11px;
  line-height: 1.3;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.kind-track {
  height: 4px;
  overflow: hidden;
  border-radius: 999px;
  background: var(--line);
}

.kind-fill {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: var(--primary);
  opacity: 0.6;
  transition: width 200ms ease;
}

.kind-count {
  color: var(--text-2);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  text-align: right;
}

@media (prefers-reduced-motion: reduce) {
  .status-dot.running {
    animation: none;
  }
  .meter-fill,
  .kind-fill {
    transition: none;
  }
}
</style>

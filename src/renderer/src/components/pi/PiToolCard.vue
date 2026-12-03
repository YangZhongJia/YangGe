<script setup lang="ts">
import { computed, onBeforeUnmount, ref, useId } from 'vue'
import PiCodeBlock from './PiCodeBlock.vue'
import {
  codeLanguage,
  formatDuration,
  summarizeToolError,
  toolDescription,
  toolEditPreview,
  toolKind,
  type PiToolKind,
  type PiToolLike,
  type PiToolState
} from '../../utils/pi-tools'
import { tr } from '../../utils/i18n'

const props = defineProps<{
  entry: PiToolLike & { toolCallId: string }
  expanded: boolean
  now: number
}>()
const emit = defineEmits<{ toggle: [id: number] }>()

const uiId = useId()
const bodyId = computed(() => `pi-tool-body-${uiId}`)

const KIND_META: Record<PiToolKind, { glyph: string; label: string }> = {
  bash: { glyph: '>_', label: 'Bash' },
  python: { glyph: 'py', label: 'Python' },
  file: { glyph: '{}', label: '文件操作' },
  network: { glyph: '↗', label: '网络请求' },
  search: { glyph: '⌕', label: '搜索' },
  other: { glyph: '›_', label: '工具' }
}

const STATE_META: Record<PiToolState, { label: string; icon: string }> = {
  running: { label: '运行中', icon: '●' },
  done: { label: '成功', icon: '✓' },
  error: { label: '失败', icon: '✕' },
  cancelled: { label: '已取消', icon: '–' }
}

const kind = computed(() => toolKind(props.entry.toolName))
const kindMeta = computed(() => KIND_META[kind.value])
const toolLabel = computed(() => tr(kindMeta.value.label))

const stateMeta = computed(() => STATE_META[props.entry.state])
const stateLabel = computed(() => tr(stateMeta.value.label))

const description = computed(() => toolDescription(props.entry) || props.entry.toolName)
const isError = computed(() => props.entry.state === 'error')
const argsText = computed(() => props.entry.args ?? '')
const hasArgs = computed(() => argsText.value.trim().length > 0)
const resultText = computed(() => props.entry.result ?? '')
const hasResult = computed(() => resultText.value.trim().length > 0)

const argsLanguage = computed<'bash' | 'python' | 'json' | 'text'>(() => {
  if (kind.value === 'bash' || kind.value === 'python') return codeLanguage(kind.value)
  const head = argsText.value.trim()
  if (head.startsWith('{') || head.startsWith('[')) return 'json'
  return codeLanguage(kind.value)
})

const resultIsLong = computed(() => {
  const text = resultText.value
  return text.length > 1200 || text.split('\n').length > 20
})

const elapsedMs = computed(() => {
  const { state, startedAt, durationMs } = props.entry
  if (state === 'running' && startedAt !== undefined) return Math.max(0, props.now - startedAt)
  return durationMs
})
const durationText = computed(() => formatDuration(elapsedMs.value))

// summarizeToolError 返回中文源串（可能是固定提示，也可能是工具原始日志）；
// 固定提示走 tr()，原始日志没有译文时 tr() 原样返回。
const errorSummary = computed(() => (isError.value ? tr(summarizeToolError(props.entry.result)) : ''))

// 编辑类工具把「旧文本 → 新文本」渲染成行级差异：
// 直接读参数里的成对字段，不推测命令意图；取不到就退回原始参数视图。
const editPreview = computed(() => toolEditPreview(props.entry))
/** 单侧最多渲染的行数：整文件重写可能上万行，全量建 DOM 会卡住渲染进程。 */
const EDIT_LINE_LIMIT = 400
const editLines = computed(() => {
  const preview = editPreview.value
  if (!preview) return []
  const lines: Array<{ kind: 'del' | 'add'; text: string }> = []
  const push = (text: string, kind: 'del' | 'add') => {
    if (lines.length >= EDIT_LINE_LIMIT) return
    lines.push({ kind, text })
  }
  for (const line of preview.oldText.split('\n')) push(line, 'del')
  for (const line of preview.newText.split('\n')) push(line, 'add')
  return lines
})
/** 被截断的行数；为 0 时不显示提示。 */
const editTruncated = computed(() => {
  const preview = editPreview.value
  if (!preview) return 0
  const total =
    (preview.oldText ? preview.oldText.split('\n').length : 0) +
    (preview.newText ? preview.newText.split('\n').length : 0)
  return Math.max(0, total - editLines.value.length)
})
const editStats = computed(() => {
  const preview = editPreview.value
  if (!preview) return { additions: 0, deletions: 0 }
  return {
    additions: preview.newText ? preview.newText.split('\n').length : 0,
    deletions: preview.oldText ? preview.oldText.split('\n').length : 0
  }
})

const emptyOutputText = computed(() => {
  if (props.entry.state === 'running') return tr('工具运行中，暂无输出')
  if (props.entry.state === 'cancelled') return tr('已取消，无输出')
  if (props.entry.state === 'error') return tr('工具没有返回输出')
  return tr('无输出')
})

const copied = ref(false)
let copiedTimer: ReturnType<typeof setTimeout> | undefined

function markCopied(): void {
  copied.value = true
  if (copiedTimer) clearTimeout(copiedTimer)
  copiedTimer = setTimeout(() => {
    copied.value = false
    copiedTimer = undefined
  }, 1600)
}

async function copyResult(): Promise<void> {
  const text = props.entry.result ?? ''
  if (!text) return
  try {
    await navigator.clipboard.writeText(text)
  } catch {
    const area = document.createElement('textarea')
    area.value = text
    area.setAttribute('readonly', '')
    area.style.position = 'fixed'
    area.style.top = '0'
    area.style.left = '0'
    area.style.opacity = '0'
    document.body.appendChild(area)
    area.select()
    try {
      document.execCommand('copy')
    } catch {
      /* 复制失败时不反馈成功 */
    } finally {
      area.remove()
    }
  }
  markCopied()
}

function toggle(): void {
  emit('toggle', props.entry.id)
}

onBeforeUnmount(() => {
  if (copiedTimer) clearTimeout(copiedTimer)
})
</script>

<template>
  <article class="pi-tool-card" :class="{ 'is-error': isError, 'is-running': entry.state === 'running' }">
    <div class="card-head">
      <button
        type="button"
        class="head-toggle"
        :aria-expanded="expanded"
        :aria-controls="expanded ? bodyId : undefined"
        @click="toggle"
      >
        <span class="kind-glyph" aria-hidden="true">{{ kindMeta.glyph }}</span>
        <span class="head-main">
          <span class="head-title">
            <span class="tool-label">{{ toolLabel }}</span>
            <span class="state-chip" :class="`state-${entry.state}`">
              <span class="state-icon" aria-hidden="true">{{ stateMeta.icon }}</span>
              <span>{{ stateLabel }}</span>
            </span>
            <span v-if="durationText" class="duration">{{ durationText }}</span>
          </span>
          <span class="description" :title="description">{{ description }}</span>
        </span>
        <span class="chevron" :class="{ 'is-open': expanded }" aria-hidden="true">
          <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
            <path d="M6 4l4 4-4 4" />
          </svg>
        </span>
      </button>

      <button
        v-if="hasResult"
        type="button"
        class="head-copy"
        :class="{ 'is-copied': copied }"
        :aria-label="copied ? tr('已复制输出') : tr('复制输出')"
        :title="copied ? tr('已复制输出') : tr('复制输出')"
        @click="copyResult"
      >
        <svg v-if="!copied" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <rect x="5.5" y="5.5" width="8" height="8" rx="1.5" />
          <path d="M10.5 5.5V3.5A1 1 0 0 0 9.5 2.5h-6a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2" />
        </svg>
        <svg v-else viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M3 8.5l3.2 3L13 4.5" />
        </svg>
      </button>
    </div>

    <div v-if="expanded" :id="bodyId" class="card-body">
      <div v-if="isError" class="error-summary">
        <div class="error-summary-head">
          <span class="error-summary-title">{{ tr('错误摘要') }}</span>
          <span class="error-summary-note">{{ tr('来自工具原始输出') }}</span>
        </div>
        <p class="error-summary-text">{{ errorSummary }}</p>
      </div>

      <section v-if="editPreview" class="block">
        <div class="block-head">
          <span>{{ tr('改动内容') }}</span>
          <span class="edit-counts">
            <b class="add">+{{ editStats.additions }}</b>
            <b class="del">−{{ editStats.deletions }}</b>
          </span>
        </div>
        <p v-if="editPreview.path" class="edit-path" :title="editPreview.path">{{ editPreview.path }}</p>
        <div class="edit-diff">
          <div v-for="(line, index) in editLines" :key="index" class="edit-line" :class="line.kind">
            <span class="edit-sign" aria-hidden="true">{{ line.kind === 'add' ? '+' : '−' }}</span>
            <span class="edit-text">{{ line.text || ' ' }}</span>
          </div>
          <p v-if="editTruncated" class="edit-more">
            {{ tr('另有 {0} 行未展开，可看下方输入参数', { 0: editTruncated }) }}
          </p>
        </div>
      </section>

      <section class="block">
        <div class="block-head">{{ tr('输入参数') }}</div>
        <PiCodeBlock v-if="hasArgs" :code="argsText" :language="argsLanguage" :maxLines="12" />
        <p v-else class="empty-output">{{ tr('无输入参数') }}</p>
      </section>

      <section class="block">
        <div class="block-head">{{ tr('执行输出') }}</div>
        <PiCodeBlock
          v-if="hasResult"
          :code="resultText"
          language="text"
          :maxLines="16"
          :searchable="resultIsLong"
          :tone="isError ? 'error' : 'default'"
        />
        <p v-else class="empty-output">{{ emptyOutputText }}</p>
      </section>
    </div>
  </article>
</template>

<style scoped>
.pi-tool-card {
  max-width: 100%;
  border: 1px solid var(--line);
  border-radius: 10px;
  background: var(--bg-window);
  box-shadow: var(--shadow-soft), inset 0 1px 0 rgba(255, 255, 255, 0.6);
  overflow: hidden;
  --pi-mono: ui-monospace, SFMono-Regular, 'Cascadia Mono', Consolas, 'Liberation Mono', monospace;
}

.pi-tool-card.is-running {
  border-color: var(--primary-border);
  /* 运行时顶缘亮一条主色，比只换边框更容易一眼看到「还在跑」。 */
  box-shadow: var(--shadow-soft), inset 0 2px 0 var(--primary), 0 0 0 3px var(--primary-weak);
}

.pi-tool-card.is-error {
  border-left: 2px solid var(--danger);
}

.card-head {
  display: flex;
  align-items: stretch;
  min-width: 0;
  background: linear-gradient(180deg, var(--bg-window), var(--bg-list));
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.8);
}

.pi-tool-card.is-error .card-head {
  background: var(--danger-weak);
}

.head-toggle {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 4px 7px 10px;
  border: 0;
  background: transparent;
  color: inherit;
  text-align: left;
  font: inherit;
  cursor: pointer;
}

.head-toggle:hover {
  background: var(--surface-hover);
}

.head-toggle:focus-visible {
  outline: 2px solid var(--primary);
  outline-offset: -2px;
}

.kind-glyph {
  flex: none;
  display: grid;
  place-items: center;
  width: 22px;
  height: 22px;
  border: 1px solid var(--line);
  border-radius: 6px;
  background: var(--bg-input);
  color: var(--text-2);
  font-family: var(--pi-mono);
  font-size: 11px;
  line-height: 1;
}

.head-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.head-title {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  line-height: 1.3;
}

.tool-label {
  flex: none;
  font-size: var(--font-sm);
  font-weight: 600;
  color: var(--text-1);
}

.state-chip {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 0 6px;
  border-radius: var(--radius-pill);
  font-size: var(--font-xs);
  line-height: 18px;
  white-space: nowrap;
}

.state-chip .state-icon {
  font-size: 10px;
  line-height: 1;
}

.state-running {
  color: var(--primary);
  background: var(--primary-weak);
}

.state-done {
  color: var(--online);
  background: rgba(16, 185, 129, 0.12);
}

.state-error {
  color: var(--danger);
  background: rgba(229, 72, 77, 0.1);
}

.state-cancelled {
  color: var(--text-3);
  background: var(--surface-hover);
}

.duration {
  flex: none;
  color: var(--text-3);
  font-family: var(--pi-mono);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.description {
  display: block;
  min-width: 0;
  overflow: hidden;
  color: var(--text-3);
  font-family: var(--pi-mono);
  font-size: var(--font-xs);
  line-height: 1.4;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.chevron {
  flex: none;
  display: grid;
  place-items: center;
  width: 18px;
  color: var(--text-3);
}

.chevron svg {
  transition: transform 120ms ease;
}

.chevron.is-open svg {
  transform: rotate(90deg);
}

.head-copy {
  flex: none;
  align-self: center;
  display: grid;
  place-items: center;
  width: 26px;
  height: 26px;
  margin-right: 6px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--text-3);
  cursor: pointer;
}

.head-copy:hover {
  background: var(--surface-hover);
  color: var(--text-1);
}

.head-copy:focus-visible {
  outline: 2px solid var(--primary);
  outline-offset: -1px;
}

.head-copy.is-copied {
  color: var(--online);
}

.card-body {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 8px 10px 10px;
  border-top: 1px solid var(--line);
  background: var(--bg-window);
}

.block-head {
  margin-bottom: 4px;
  color: var(--text-2);
  font-size: var(--font-xs);
  font-weight: 600;
  line-height: 1.4;
}

/* ---------- 编辑类工具的行级改动 ---------- */
.block-head .edit-counts {
  display: inline-flex;
  gap: 6px;
  margin-left: 8px;
  font-variant-numeric: tabular-nums;
}

.edit-counts .add { color: var(--online); }
.edit-counts .del { color: var(--danger); }

.edit-path {
  margin: 0 0 4px;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  color: var(--text-3);
  font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
  font-size: 10px;
}

.edit-diff {
  max-height: 260px;
  overflow: auto;
  border: 1px solid var(--line);
  border-radius: 6px;
  background: var(--bg-list);
}

.edit-line {
  display: flex;
  align-items: flex-start;
  font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
  font-size: 11px;
  line-height: 1.55;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.edit-line.del { background: var(--danger-weak); }
.edit-line.add { background: var(--online-weak); }

.edit-sign {
  flex: 0 0 14px;
  text-align: center;
  user-select: none;
  color: var(--text-3);
}

.edit-line.del .edit-sign { color: var(--danger); }
.edit-line.add .edit-sign { color: var(--online); }

.edit-text {
  flex: 1;
  min-width: 0;
  padding-right: 8px;
  color: var(--text-1);
}

.edit-more {
  margin: 0;
  padding: 5px 8px;
  border-top: 1px solid var(--line);
  color: var(--text-3);
  font-size: 10px;
  text-align: center;
}

.error-summary {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 6px 8px;
  border: 1px solid var(--danger-weak);
  border-radius: 6px;
  background: rgba(229, 72, 77, 0.06);
}

.error-summary-head {
  display: flex;
  align-items: baseline;
  gap: 6px;
  min-width: 0;
}

.error-summary-title {
  flex: none;
  color: var(--danger);
  font-size: var(--font-xs);
  font-weight: 600;
}

.error-summary-note {
  color: var(--text-3);
  font-size: 11px;
}

.error-summary-text {
  margin: 0;
  color: var(--text-1);
  font-family: var(--pi-mono);
  font-size: var(--font-xs);
  line-height: 1.5;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}

.empty-output {
  margin: 0;
  padding: 6px 8px;
  border: 1px dashed var(--line);
  border-radius: 6px;
  color: var(--text-3);
  font-size: var(--font-xs);
  line-height: 1.5;
}

@media (prefers-reduced-motion: no-preference) {
  .state-running .state-icon {
    animation: pi-tool-pulse 1.6s ease-in-out infinite;
  }

  @keyframes pi-tool-pulse {
    0%,
    100% {
      opacity: 1;
    }
    50% {
      opacity: 0.35;
    }
  }
}

@media (prefers-reduced-motion: reduce) {
  .chevron svg {
    transition: none;
  }
}
</style>

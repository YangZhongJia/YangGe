<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import PantryIcon from './PantryIcon.vue'
import PiMarkdown from './PiMarkdown.vue'
import PiInspector from './pi/PiInspector.vue'
import PiRunReport from './pi/PiRunReport.vue'
import PiToolCard from './pi/PiToolCard.vue'
import type {
  PiEvent,
  PiHistoryEntry,
  PiImageAttachment,
  PiConfigSuggestion,
  PiModelView,
  PiProjectFileView,
  PiRouterView,
  PiRuntimeStatus,
  PiSessionView,
  PiStateView,
  PiUsageView
} from '../../../shared/ipc'
import {
  activeTool,
  latestToolRun,
  primaryError,
  relativeTime,
  toolEditPreview,
  toolStats,
  type PiToolState,
  type ToolEditPreview
} from '../utils/pi-tools'
import { tr } from '../utils/i18n'

const PROJECTS_KEY = 'yangge.pi.projects'
const PROJECT_META_KEY = 'yangge.pi.project-meta'
const ACTIVE_KEY = 'yangge.pi.active'
const ROUTER_KEY = 'yangge.pi.router'
const ROUTER_SETUP_KEY = 'yangge.pi.router-setup'
const SIDEBAR_KEY = 'yangge.pi.sidebar-collapsed'
const INSPECTOR_KEY = 'yangge.pi.inspector-open'
const APPEND_MODE_KEY = 'yangge.pi.append-mode'
const COMPOSER_HEIGHT_KEY = 'yangge.pi.composer-height-v2'

interface ProjectMeta {
  alias?: string
  lastOpenedAt?: number
}

interface EntryUser {
  kind: 'user'
  id: number
  text: string
  appendMode?: 'steer' | 'followUp'
  images?: PiImageAttachment[]
}

type Entry =
  | EntryUser
  | { kind: 'assistant'; id: number; text: string }
  | {
      kind: 'tool'
      id: number
      toolCallId: string
      toolName: string
      args: string
      result?: string
      durationMs?: number
      startedAt?: number
      state: PiToolState
      /** 截断前算好的差异预览；args 截断后 JSON 不可解析，必须提前算。 */
      editPreview?: ToolEditPreview
    }
  | { kind: 'thinking'; id: number; text: string; startedAt: number; durationMs?: number; done: boolean }
  | { kind: 'notice'; id: number; text: string; error: boolean }
const DEFAULT_ROUTER: PiRouterView = {
  mode: 'pi',
  name: 'Pi',
  api: 'openai-completions',
  baseUrl: 'http://127.0.0.1:3425/v1',
  apiKey: 'magpie',
  modelId: '',
  models: []
}
const THINKING_LABEL_KEYS: Record<string, string> = {
  off: '关闭思考',
  minimal: '极低',
  low: '低',
  medium: '中',
  high: '高',
  xhigh: '极高',
  max: '最高'
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function normalizePath(path: string): string {
  return path.replace(/[\\/]+$/, '').toLowerCase()
}

function pathName(path: string): string {
  const parts = path.split(/[\\/]/).filter(Boolean)
  return parts[parts.length - 1] ?? path
}

function projectLabel(path: string): string {
  return projectMeta.value[normalizePath(path)]?.alias?.trim() || pathName(path)
}

function isToolEntry(entry: Entry): entry is Extract<Entry, { kind: 'tool' }> {
  return entry.kind === 'tool'
}

function entrySearchText(entry: Entry): string {
  if (entry.kind === 'user' || entry.kind === 'assistant' || entry.kind === 'thinking' || entry.kind === 'notice') {
    return entry.text
  }
  return `${entry.toolName}\n${entry.args}\n${entry.result ?? ''}`
}

function loadProjects(): string[] {
  try {
    const raw = localStorage.getItem(PROJECTS_KEY)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    const seen = new Set<string>()
    const result: string[] = []
    for (const item of parsed) {
      if (typeof item !== 'string' || !item.trim()) continue
      const key = normalizePath(item)
      if (seen.has(key)) continue
      seen.add(key)
      result.push(item)
    }
    return result
  } catch {
    return []
  }
}

function loadProjectMeta(): Record<string, ProjectMeta> {
  try {
    const raw = localStorage.getItem(PROJECT_META_KEY)
    if (!raw) return {}
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const result: Record<string, ProjectMeta> = {}
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (!value || typeof value !== 'object' || Array.isArray(value)) continue
      const rawMeta = value as Record<string, unknown>
      result[key] = {
        alias: typeof rawMeta.alias === 'string' && rawMeta.alias.trim() ? rawMeta.alias.trim().slice(0, 120) : undefined,
        lastOpenedAt:
          typeof rawMeta.lastOpenedAt === 'number' && Number.isFinite(rawMeta.lastOpenedAt)
            ? rawMeta.lastOpenedAt
            : undefined
      }
    }
    return result
  } catch {
    return {}
  }
}

function saveProjectMeta(): void {
  try {
    localStorage.setItem(PROJECT_META_KEY, JSON.stringify(projectMeta.value))
  } catch {
    /* localStorage 不可用时只保留内存状态 */
  }
}

function loadRouter(): PiRouterView {
  try {
    const raw = localStorage.getItem(ROUTER_KEY)
    if (!raw) return { ...DEFAULT_ROUTER }
    const parsed = JSON.parse(raw) as Partial<PiRouterView>
    return {
      mode: parsed.mode === 'magpie' || parsed.mode === 'custom' ? parsed.mode : 'pi',
      name: typeof parsed.name === 'string' ? parsed.name : DEFAULT_ROUTER.name,
      api: parsed.api === 'anthropic-messages' ? 'anthropic-messages' : 'openai-completions',
      baseUrl: typeof parsed.baseUrl === 'string' && parsed.baseUrl ? parsed.baseUrl : DEFAULT_ROUTER.baseUrl,
      apiKey: typeof parsed.apiKey === 'string' ? parsed.apiKey : DEFAULT_ROUTER.apiKey,
      modelId: typeof parsed.modelId === 'string' ? parsed.modelId : '',
      models: Array.isArray(parsed.models)
        ? [...new Set(parsed.models.filter((item): item is string => typeof item === 'string' && item.trim().length > 0))]
        : []
    }
  } catch {
    return { ...DEFAULT_ROUTER }
  }
}

function saveProjects(): void {
  try {
    localStorage.setItem(PROJECTS_KEY, JSON.stringify(projects.value))
  } catch {
    /* localStorage 不可用时只保留内存状态 */
  }
}

function loadActivePath(): string {
  try {
    const saved = localStorage.getItem(ACTIVE_KEY)
    if (!saved) return ''
    return projects.value.find((item) => normalizePath(item) === normalizePath(saved)) ?? ''
  } catch {
    return ''
  }
}

function saveActivePath(path: string): void {
  try {
    localStorage.setItem(ACTIVE_KEY, path)
  } catch {
    /* localStorage 不可用时只保留内存状态 */
  }
}

function saveRouter(next: PiRouterView): boolean {
  try {
    localStorage.setItem(ROUTER_KEY, JSON.stringify(next))
    localStorage.setItem(ROUTER_SETUP_KEY, '1')
    savedRouter.value = next
    routerConfigured.value = true
    return true
  } catch {
    return false
  }
}

function syncCustomModelsText(): void {
  customModelsText.value = router.models.join('\n')
}

function parseModelsText(value: string): string[] {
  return [...new Set(value.split(/\r?\n|,/).map((item) => item.trim()).filter(Boolean))]
}

async function refreshRuntime(): Promise<void> {
  try {
    runtime.value = await window.pantry.getPiRuntimeStatus()
  } catch {
    runtime.value = null
  }
}

async function scanConfigs(): Promise<void> {
  if (scanning.value) return
  scanning.value = true
  try {
    suggestions.value = await window.pantry.scanPiConfigs()
  } catch {
    suggestions.value = []
  } finally {
    scanning.value = false
  }
}

async function installRuntime(): Promise<void> {
  if (installBusy.value) return
  installBusy.value = true
  try {
    const result = await window.pantry.installPiRuntime()
    runtime.value = result.status
    if (!result.ok) showError(result.error || tr('Pi 安装失败'))
    else headerStatus.value = tr('Pi 已安装')
  } catch (error) {
    showError(errorText(error))
  } finally {
    installBusy.value = false
  }
}

function useSuggestion(suggestion: PiConfigSuggestion): void {
  Object.assign(router, suggestion.router)
  syncCustomModelsText()
  routerError.value = ''
  void applyRouter()
}

function historyEntries(history: PiHistoryEntry[]): Entry[] {
  return history.map((item) => {
    const id = nextId()
    if (item.kind === 'thinking') {
      return { kind: 'thinking', id, text: item.text, startedAt: 0, done: true }
    }
    if (item.kind === 'tool') {
      return {
        kind: 'tool',
        id,
        toolCallId: item.toolCallId,
        toolName: item.toolName,
        args: item.args,
        result: item.result,
        durationMs: item.durationMs,
        state: item.state,
        editPreview: item.editPreview
      }
    }
    return { kind: item.kind, id, text: item.text }
  })
}

const projects = ref<string[]>(loadProjects())
const projectMeta = ref<Record<string, ProjectMeta>>(loadProjectMeta())
const projectQuery = ref('')
const sidebarCollapsed = ref(localStorage.getItem(SIDEBAR_KEY) === '1')
const inspectorOpen = ref(localStorage.getItem(INSPECTOR_KEY) !== '0')
const projectRenamePath = ref('')
const projectRenameDraft = ref('')
const projectDeleteTarget = ref('')
const sessionList = ref<PiSessionView[]>([])
const sessionsLoading = ref(false)
const timelineQuery = ref('')
const searchOpen = ref(false)
const atBottom = ref(true)
const appendMode = ref<'steer' | 'followUp'>(localStorage.getItem(APPEND_MODE_KEY) === 'steer' ? 'steer' : 'followUp')
const turnStartedAt = ref(0)
const lastTurnDuration = ref(0)
const composerEl = ref<HTMLTextAreaElement | null>(null)
const pendingImages = ref<PiImageAttachment[]>([])
const composerHeight = ref(
  (() => {
    const saved = Number(localStorage.getItem(COMPOSER_HEIGHT_KEY))
    return Number.isFinite(saved) && saved >= 110 ? Math.min(saved, 620) : 0
  })()
)
const resizingComposer = ref(false)
let resizeStartY = 0
let resizeStartHeight = 0
const sessionConfirmOpen = ref(false)
const sessionBusy = ref(false)
const stopping = ref(false)
const savedRouter = ref<PiRouterView>(loadRouter())
const router = reactive<PiRouterView>({ ...savedRouter.value })
const routerConfigured = ref(Boolean(localStorage.getItem(ROUTER_SETUP_KEY)))
const showRouter = ref(false)
const routerError = ref('')
const applying = ref(false)
const scanning = ref(false)
const installBusy = ref(false)
const suggestions = ref<PiConfigSuggestion[]>([])
const runtime = ref<PiRuntimeStatus | null>(null)
const customModelsText = ref('')

const activePath = ref('')
const state = ref<PiStateView | null>(null)
const entries = ref<Entry[]>([])
const draft = ref('')
const busy = ref(false)
const starting = ref(false)
const headerStatus = ref('')
const headerTone = ref<'info' | 'error'>('info')
const currentAssistantId = ref<number | null>(null)
const transcriptEl = ref<HTMLElement | null>(null)
const modelSelection = ref('')
const thinkingSelection = ref('')
const modelMenuOpen = ref(false)
const usageOpen = ref(false)
const modelSearch = ref('')
const modelSearchEl = ref<HTMLInputElement | null>(null)
const modelActive = ref(0)
const modelBusy = ref(false)
const thinkingBusy = ref(false)
const magpieModels = ref<PiModelView[]>([])
const magpieBusy = ref(false)
const magpieError = ref('')
let seq = 0
let composing = false
const expandedTools = ref<Set<number>>(new Set())
const expandedThinking = ref<Set<number>>(new Set())
const nowTick = ref(Date.now())
let uiTicker: ReturnType<typeof setInterval> | null = null
let unsubscribe: (() => void) | null = null

const models = computed(() => state.value?.models ?? [])
const session = computed<PiSessionView | null>(() => state.value?.session ?? null)
const projectFiles = computed<PiProjectFileView[]>(() => state.value?.files ?? [])
const currentProjectLabel = computed(() => (activePath.value ? projectLabel(activePath.value) : tr('未选择项目')))
const filteredProjects = computed(() => {
  const query = projectQuery.value.trim().toLowerCase()
  if (!query) return projects.value
  return projects.value.filter((path) => {
    const label = projectLabel(path)
    return `${label} ${path}`.toLowerCase().includes(query)
  })
})
const filteredSessions = computed(() => {
  const query = projectQuery.value.trim().toLowerCase()
  if (!query) return sessionList.value
  return sessionList.value.filter((item) => `${item.title} ${item.id}`.toLowerCase().includes(query))
})
const canAppend = computed(
  () =>
    Boolean(activePath.value) &&
    Boolean(state.value?.running) &&
    busy.value &&
    !starting.value &&
    draft.value.trim().length > 0
)
const selectedModel = computed(() =>
  models.value.find((item) => modelKey(item) === modelSelection.value) ?? state.value?.currentModel ?? null
)
const currentModel = computed(() => selectedModel.value)
const selectedModelMeta = computed(() => (selectedModel.value ? `${selectedModel.value.provider}/${selectedModel.value.id}` : ''))
const filteredModels = computed(() => {
  const query = modelSearch.value.trim().toLowerCase()
  if (!query) return models.value
  return models.value.filter((model) => {
    const haystack = `${model.name} ${model.provider}/${model.id}`.toLowerCase()
    return haystack.includes(query)
  })
})
const thinkingLevels = computed(() => {
  const levels = [...(state.value?.thinkingLevels ?? [])]
  const current = state.value?.thinkingLevel
  if (current && !levels.includes(current)) levels.unshift(current)
  return levels
})
const magpieOptions = computed(() => {
  const options = magpieModels.value.map((model) => ({
    value: model.id,
    label: model.name && model.name !== model.id ? `${model.name} · ${model.id}` : model.id
  }))
  if (router.modelId && !options.some((option) => option.value === router.modelId)) {
    options.push({ value: router.modelId, label: router.modelId })
  }
  return options
})
const canSend = computed(
  () =>
    Boolean(activePath.value) &&
    Boolean(state.value?.running) &&
    !busy.value &&
    !modelBusy.value &&
    !thinkingBusy.value &&
    !starting.value &&
    draft.value.trim().length > 0
)
const usage = computed<PiUsageView | null>(() => state.value?.usage ?? null)
const contextWindow = computed(() => state.value?.currentModel?.contextWindow || usage.value?.contextWindow || 0)
function relativeTimeLabel(timestamp: number): string {
  const value = relativeTime(timestamp, nowTick.value)
  if (!value) return ''
  return tr(value.source, value.params)
}

const contextPercent = computed(() => {
  if (!usage.value || contextWindow.value <= 0) return null
  return Math.max(0, Math.min(100, Math.round((usage.value.totalTokens / contextWindow.value) * 100)))
})
function tokenLabel(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(value % 1_000_000 ? 1 : 0)}M`
  if (value >= 1000) return `${(value / 1000).toFixed(value % 1000 ? 1 : 0)}k`
  return String(value)
}
const contextUsedLabel = computed(() => usage.value ? tokenLabel(usage.value.totalTokens) : '--')
const contextWindowLabel = computed(() => contextWindow.value > 0 ? tokenLabel(contextWindow.value) : '--')
/** 试管浮窗里的分段占比（相对上下文窗口）。 */
const usageSegments = computed(() => {
  const u = usage.value
  if (!u || contextWindow.value <= 0) return null
  const window = contextWindow.value
  const clamp = (value: number) => Math.max(0, Math.min(1, value / window))
  return {
    input: clamp(u.input),
    output: clamp(u.output),
    cacheRead: clamp(u.cacheRead),
    cacheWrite: clamp(u.cacheWrite),
    free: Math.max(0, 1 - clamp(u.totalTokens))
  }
})
/** 缓存命中率：读缓存占全部缓存读写 token 的比例。 */
const cacheHitRate = computed(() => {
  const u = usage.value
  if (!u) return null
  const total = u.cacheRead + u.cacheWrite
  if (total <= 0) return null
  return Math.round((u.cacheRead / total) * 100)
})
const contextRemainingLabel = computed(() => {
  if (!usage.value || contextWindow.value <= 0) return '--'
  return tokenLabel(Math.max(0, contextWindow.value - usage.value.totalTokens))
})
const usageCostLabel = computed(() => {
  const cost = usage.value?.cost
  if (cost === undefined || !Number.isFinite(cost)) return null
  if (cost === 0) return '$0'
  return cost < 0.01 ? `$${cost.toFixed(4)}` : `$${cost.toFixed(2)}`
})
const runningThinking = computed(() => [...entries.value].reverse().find((entry): entry is Extract<Entry, { kind: 'thinking' }> => entry.kind === 'thinking' && !entry.done) ?? null)
const allTools = computed(() => entries.value.filter(isToolEntry))
const currentTurnToolsList = computed(() => latestToolRun(entries.value, isToolEntry))
const currentTurnStats = computed(() => toolStats(currentTurnToolsList.value))
const sessionToolStats = computed(() => toolStats(allTools.value))
const currentTurnError = computed(() => primaryError(currentTurnToolsList.value))
const activeToolNow = computed(() => activeTool(allTools.value))
const taskRunning = computed(
  () => busy.value || Boolean(runningThinking.value) || allTools.value.some((tool) => tool.state === 'running')
)
const taskElapsed = computed(() => {
  if (taskRunning.value && turnStartedAt.value) return Math.max(0, nowTick.value - turnStartedAt.value)
  return lastTurnDuration.value
})
const showRunReport = computed(() => currentTurnToolsList.value.length > 0 || Boolean(currentTurnError.value))
const visibleEntries = computed(() => {
  const query = timelineQuery.value.trim().toLowerCase()
  if (!query) return entries.value
  return entries.value.filter((entry) => entrySearchText(entry).toLowerCase().includes(query))
})
const statusTone = computed<'idle' | 'running' | 'error'>(() => {
  if (headerTone.value === 'error') return 'error'
  if (busy.value || taskRunning.value || starting.value) return 'running'
  return 'idle'
})


const statusText = computed(() => {
  if (starting.value) return tr('启动中')
  if (busy.value && !headerStatus.value) return tr('处理中')
  if (headerStatus.value) return headerStatus.value
  if (!activePath.value) return ''
  if (state.value?.running) return tr('就绪')
  return tr('未运行')
})

function modelKey(model: PiModelView | null): string {
  return model ? `${model.provider}::${model.id}` : ''
}

function thinkingLabel(level: string): string {
  return tr(THINKING_LABEL_KEYS[level] ?? level)
}

function modelLabel(model: PiModelView | null): string {
  if (!model) return tr('暂无可用模型')
  return model.name && model.name !== model.id ? model.name : model.id
}

function modelMeta(model: PiModelView): string {
  return `${model.provider}/${model.id}`
}

/** 滑块位置：当前生效档位（拖动过程中用本地选择，避免等待 IPC 回来才动）。 */
const thinkingIndex = computed(() => {
  const level = thinkingSelection.value || state.value?.thinkingLevel || ''
  const index = thinkingLevels.value.indexOf(level)
  return index >= 0 ? index : 0
})
const thinkingFillPercent = computed(() => {
  const max = thinkingLevels.value.length - 1
  return max <= 0 ? 0 : (thinkingIndex.value / max) * 100
})
/** 拖动只改本地选择，松手（change）才提交，避免每移动一格都打一次 IPC。 */
function onThinkingSlide(event: Event): void {
  const input = event.target
  if (!(input instanceof HTMLInputElement)) return
  const level = thinkingLevels.value[Number(input.value)]
  if (!level) return
  thinkingSelection.value = level
  // 提交期间不再 disabled（否则会丢焦点），改为忽略重复提交。
  if (event.type === 'change' && !thinkingBusy.value) applyThinking(level)
}

function closePickers(): void {
  modelMenuOpen.value = false
  usageOpen.value = false
}

async function openModelMenu(): Promise<void> {
  if (!models.value.length || !state.value?.running || busy.value || modelBusy.value || starting.value) return
  // 键盘激活不会触发 pointerdown，必须显式互斥，否则两个浮层会叠在一起。
  usageOpen.value = false
  modelMenuOpen.value = true
  modelSearch.value = ''
  const current = filteredModels.value.findIndex((model) => modelKey(model) === modelKey(state.value?.currentModel ?? null))
  modelActive.value = Math.max(0, current)
  await nextTick()
  modelSearchEl.value?.focus()
}

function toggleModelMenu(): void {
  if (modelMenuOpen.value) modelMenuOpen.value = false
  else void openModelMenu()
}

function moveModel(delta: number): void {
  if (!modelMenuOpen.value || !filteredModels.value.length) return
  const size = filteredModels.value.length
  modelActive.value = (modelActive.value + delta + size) % size
  void nextTick(() => {
    document.querySelector('.model-menu .picker-option.active')?.scrollIntoView({ block: 'nearest' })
  })
}

function chooseActiveModel(): void {
  const model = filteredModels.value[modelActive.value]
  if (model) applyModel(model)
}

function applyModel(model: PiModelView): void {
  modelSelection.value = modelKey(model)
  closePickers()
  void changeModel()
}

function applyThinking(level: string): void {
  thinkingSelection.value = level
  closePickers()
  void changeThinking()
}

function onPickerPointerDown(event: PointerEvent): void {
  const target = event.target
  if (!(target instanceof Element)) return
  if (!target.closest('.model-picker')) modelMenuOpen.value = false
  if (!target.closest('.usage-picker')) usageOpen.value = false
}

function nextId(): number {
  seq += 1
  return seq
}

function clearTranscript(): void {
  entries.value = []
  pendingImages.value = []
  currentAssistantId.value = null
  atBottom.value = true
  searchOpen.value = false
  timelineQuery.value = ''
}

function scrollToBottom(): void {
  const el = transcriptEl.value
  if (!el) return
  el.scrollTop = el.scrollHeight
  atBottom.value = true
}

function autoScrollIfAtBottom(): void {
  if (!atBottom.value) return
  void nextTick(() => {
    if (atBottom.value) scrollToBottom()
  })
}

function settleScrollToBottom(): void {
  void nextTick(() => {
    scrollToBottom()
    requestAnimationFrame(() => {
      scrollToBottom()
      requestAnimationFrame(scrollToBottom)
    })
  })
}

function onTranscriptScroll(): void {
  const el = transcriptEl.value
  if (!el) return
  atBottom.value = el.scrollHeight - el.scrollTop - el.clientHeight < 72
}

function scrollToEntry(id: number): void {
  const next = new Set(expandedTools.value)
  next.add(id)
  expandedTools.value = next
  void nextTick(() => {
    const target = transcriptEl.value?.querySelector<HTMLElement>(`[data-entry-id="${id}"]`)
    target?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  })
}

function toggleSidebar(): void {
  sidebarCollapsed.value = !sidebarCollapsed.value
  localStorage.setItem(SIDEBAR_KEY, sidebarCollapsed.value ? '1' : '0')
}

function toggleInspector(): void {
  inspectorOpen.value = !inspectorOpen.value
  localStorage.setItem(INSPECTOR_KEY, inspectorOpen.value ? '1' : '0')
}

function toggleSearch(): void {
  searchOpen.value = !searchOpen.value
  if (!searchOpen.value) timelineQuery.value = ''
  else void nextTick(() => document.querySelector<HTMLInputElement>('.session-search input')?.focus())
}

function clearSearch(): void {
  timelineQuery.value = ''
  searchOpen.value = false
}

function setAppendMode(mode: 'steer' | 'followUp'): void {
  appendMode.value = mode
  localStorage.setItem(APPEND_MODE_KEY, mode)
}

function touchProject(path: string): void {
  const key = normalizePath(path)
  projectMeta.value = {
    ...projectMeta.value,
    [key]: { ...projectMeta.value[key], lastOpenedAt: Date.now() }
  }
  const current = projects.value.find((item) => normalizePath(item) === key)
  if (current) projects.value = [current, ...projects.value.filter((item) => normalizePath(item) !== key)]
  saveProjectMeta()
  saveProjects()
}

function beginRename(path: string): void {
  projectRenamePath.value = path
  projectRenameDraft.value = projectLabel(path)
  void nextTick(() => document.querySelector<HTMLInputElement>('.project-rename input')?.focus())
}

function commitRename(): void {
  const path = projectRenamePath.value
  if (!path) return
  const key = normalizePath(path)
  const nextAlias = projectRenameDraft.value.trim()
  const current = projectMeta.value[key] ?? {}
  const fallback = pathName(path)
  projectMeta.value = {
    ...projectMeta.value,
    [key]: {
      ...current,
      alias: nextAlias && nextAlias !== fallback ? nextAlias.slice(0, 120) : undefined
    }
  }
  saveProjectMeta()
  projectRenamePath.value = ''
  projectRenameDraft.value = ''
}

function cancelRename(): void {
  projectRenamePath.value = ''
  projectRenameDraft.value = ''
}

function requestDelete(path: string): void {
  if (starting.value || busy.value) return
  projectDeleteTarget.value = path
}

function confirmDeleteProject(): void {
  const path = projectDeleteTarget.value
  projectDeleteTarget.value = ''
  if (!path) return
  const key = normalizePath(path)
  projects.value = projects.value.filter((item) => normalizePath(item) !== key)
  const nextMeta = { ...projectMeta.value }
  delete nextMeta[key]
  projectMeta.value = nextMeta
  saveProjectMeta()
  saveProjects()
  if (normalizePath(activePath.value) === key) {
    void window.pantry.stopPi()
    activePath.value = ''
    state.value = null
    sessionList.value = []
    clearTranscript()
    saveActivePath('')
    headerStatus.value = ''
    headerTone.value = 'info'
  }
}

async function refreshSessions(): Promise<void> {
  if (!activePath.value || !state.value?.running) {
    sessionList.value = []
    return
  }
  sessionsLoading.value = true
  try {
    sessionList.value = await window.pantry.listPiSessions()
  } catch {
    sessionList.value = []
  } finally {
    sessionsLoading.value = false
  }
}

function toggleUsageCard(): void {
  if (!usageOpen.value) modelMenuOpen.value = false
  usageOpen.value = !usageOpen.value
}

function applyPiState(next: PiStateView): void {
  // 换项目/会话会整体替换 state；试管若仍标记展开，新会话的用量会「自己弹出来」。
  usageOpen.value = false
  state.value = next
  entries.value = historyEntries(next.history)
  pendingImages.value = []
  currentAssistantId.value = null
  busy.value = false
  turnStartedAt.value = 0
  lastTurnDuration.value = 0
  settleScrollToBottom()
  void refreshSessions()
}

async function createSession(): Promise<void> {
  if (sessionBusy.value || busy.value || !state.value?.running) return
  sessionBusy.value = true
  headerStatus.value = tr('正在创建新会话…')
  headerTone.value = 'info'
  try {
    const result = await window.pantry.newPiSession()
    if (result.ok) {
      applyPiState(result.state)
      headerStatus.value = ''
      headerTone.value = 'info'
    } else {
      showError(result.error || tr('新建会话失败'))
    }
  } catch (error) {
    showError(errorText(error))
  } finally {
    sessionBusy.value = false
  }
}

function requestNewSession(): void {
  if (sessionBusy.value || busy.value || !state.value?.running) return
  sessionConfirmOpen.value = true
}

function confirmNewSession(): void {
  sessionConfirmOpen.value = false
  void createSession()
}

async function switchSession(target: PiSessionView): Promise<void> {
  if (sessionBusy.value || busy.value || !state.value?.running) return
  if (session.value?.file === target.file) return
  sessionBusy.value = true
  headerStatus.value = tr('正在切换会话…')
  headerTone.value = 'info'
  try {
    const result = await window.pantry.switchPiSession(target.file)
    if (result.ok) {
      applyPiState(result.state)
      headerStatus.value = ''
      headerTone.value = 'info'
    } else {
      showError(result.error || tr('切换会话失败'))
    }
  } catch (error) {
    showError(errorText(error))
  } finally {
    sessionBusy.value = false
  }
}

async function syncPiState(): Promise<void> {
  if (!state.value?.running) return
  try {
    const next = await window.pantry.getPiState()
    if (!next || (activePath.value && normalizePath(next.projectPath) !== normalizePath(activePath.value))) return
    state.value = next
    void refreshSessions()
  } catch {
    /* 状态同步失败不打断当前任务 */
  }
}

function onComposerInput(): void {
  const el = composerEl.value
  if (!el) return
  if (composerHeight.value > 0) {
    el.style.height = ''
    return
  }
  el.style.height = 'auto'
  el.style.height = `${Math.min(180, Math.max(50, el.scrollHeight))}px`
}

async function attachFiles(): Promise<void> {
  if (!activePath.value || !state.value?.running) return
  try {
    const paths = await window.pantry.pickPiFiles()
    if (!paths?.length) return
    const tokens = paths.map((path: string) => `@${path}`).join(' ')
    draft.value = draft.value.trim() ? `${draft.value.trimEnd()} ${tokens} ` : `${tokens} `
    void nextTick(onComposerInput)
  } catch (error) {
    showError(errorText(error))
  }
}

async function pickImagesForPrompt(): Promise<void> {
  if (!activePath.value || !state.value?.running) return
  try {
    const images = await window.pantry.pickPiImages()
    if (!images?.length) return
    pendingImages.value = [...pendingImages.value, ...images].slice(0, 6)
  } catch (error) {
    showError(errorText(error))
  }
}

function imageDataUrl(image: PiImageAttachment): string {
  return `data:${image.mimeType};base64,${image.data}`
}

function removePendingImage(index: number): void {
  pendingImages.value = pendingImages.value.filter((_image, itemIndex) => itemIndex !== index)
}

function startComposerResize(event: PointerEvent): void {
  if (event.button !== 0) return
  const target = event.currentTarget as HTMLElement
  const composer = target.nextElementSibling as HTMLElement | null
  if (!composer) return
  target.setPointerCapture(event.pointerId)
  resizingComposer.value = true
  resizeStartY = event.clientY
  resizeStartHeight = composer.getBoundingClientRect().height
  if (composerEl.value) composerEl.value.style.height = ''
  event.preventDefault()
}

function moveComposerResize(event: PointerEvent): void {
  if (!resizingComposer.value) return
  const max = Math.min(620, Math.max(220, window.innerHeight * 0.68))
  const next = Math.min(max, Math.max(110, resizeStartHeight - (event.clientY - resizeStartY)))
  composerHeight.value = Math.round(next)
  event.preventDefault()
}

function endComposerResize(event: PointerEvent): void {
  if (!resizingComposer.value) return
  resizingComposer.value = false
  const target = event.currentTarget as HTMLElement
  if (target.hasPointerCapture(event.pointerId)) target.releasePointerCapture(event.pointerId)
  localStorage.setItem(COMPOSER_HEIGHT_KEY, String(composerHeight.value))
}

function resetComposerHeight(): void {
  composerHeight.value = 0
  localStorage.removeItem(COMPOSER_HEIGHT_KEY)
  if (composerEl.value) composerEl.value.style.height = ''
  void nextTick(onComposerInput)
}

function showError(message: string): void {
  entries.value.push({ kind: 'notice', id: nextId(), text: message, error: true })
  headerStatus.value = message
  headerTone.value = 'error'
  autoScrollIfAtBottom()
}

function toolPreview(args: unknown): string {
  if (args == null) return ''
  if (typeof args === 'string') return args.slice(0, 4000)
  if (typeof args === 'object') {
    const command = (args as Record<string, unknown>).command
    if (typeof command === 'string') return command.slice(0, 4000)
  }
  let text: string
  try { text = JSON.stringify(args, null, 2) ?? String(args) } catch { text = String(args) }
  if (!text || text === '{}') return ''
  return text.length > 4000 ? `${text.slice(0, 4000)}…` : text
}

function formatDuration(ms: number | undefined): string {
  if (ms === undefined || !Number.isFinite(ms)) return ''
  if (ms < 1000) return `${Math.round(ms)}ms`
  return `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)}s`
}

function toggleTool(id: number): void {
  const next = new Set(expandedTools.value)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  expandedTools.value = next
}

function toggleThinking(id: number): void {
  const next = new Set(expandedThinking.value)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  expandedThinking.value = next
}

function thinkingElapsed(entry: Extract<Entry, { kind: 'thinking' }>): number | undefined {
  if (!entry.done && entry.startedAt) return Math.max(0, nowTick.value - entry.startedAt)
  return entry.durationMs
}

function handleEvent(event: PiEvent): void {
  if (event.type === 'assistant_delta') {
    const current = entries.value.find(
      (entry) => entry.kind === 'assistant' && entry.id === currentAssistantId.value
    )
    if (current && current.kind === 'assistant') {
      current.text += event.delta
    } else {
      const id = nextId()
      entries.value.push({ kind: 'assistant', id, text: event.delta })
      currentAssistantId.value = id
    }
    autoScrollIfAtBottom()
    return
  }
  if (event.type === 'assistant_end') {
    const current = entries.value.find(
      (entry) => entry.kind === 'assistant' && entry.id === currentAssistantId.value
    )
    if (current && current.kind === 'assistant') {
      current.text = event.text
    } else if (event.text.trim()) {
      entries.value.push({ kind: 'assistant', id: nextId(), text: event.text })
    }
    currentAssistantId.value = null
    autoScrollIfAtBottom()
    return
  }
  if (event.type === 'thinking_start') {
    const id = nextId()
    entries.value.push({ kind: 'thinking', id, text: '', startedAt: event.startedAt || Date.now(), done: false })
    expandedThinking.value = new Set([...expandedThinking.value, id])
    autoScrollIfAtBottom()
    return
  }
  if (event.type === 'thinking_delta') {
    const current = [...entries.value].reverse().find((entry): entry is Extract<Entry, { kind: 'thinking' }> => entry.kind === 'thinking' && !entry.done)
    if (current) current.text += event.delta
    autoScrollIfAtBottom()
    return
  }
  if (event.type === 'thinking_end') {
    const current = [...entries.value].reverse().find((entry): entry is Extract<Entry, { kind: 'thinking' }> => entry.kind === 'thinking' && !entry.done)
    if (current) {
      current.text = event.text
      current.durationMs = current.startedAt ? Date.now() - current.startedAt : 0
      current.done = true
      const next = new Set(expandedThinking.value)
      next.delete(current.id)
      expandedThinking.value = next
    }
    autoScrollIfAtBottom()
    return
  }
  if (event.type === 'tool_start') {
    const id = nextId()
    const args = toolPreview(event.args)
    // 差异必须在截断前从完整参数里算：截断串以 … 结尾，JSON.parse 必失败。
    const editPreview =
      event.args && typeof event.args === 'object'
        ? toolEditPreview({ toolName: event.toolName, args: JSON.stringify(event.args), editPreview: undefined }) ?? undefined
        : undefined
    entries.value.push({
      kind: 'tool',
      id,
      toolCallId: event.toolCallId,
      toolName: event.toolName,
      args,
      startedAt: event.startedAt,
      state: 'running',
      editPreview
    })
    expandedTools.value = new Set([...expandedTools.value, id])
    currentAssistantId.value = null
    autoScrollIfAtBottom()
    return
  }
  if (event.type === 'tool_end') {
    for (let i = entries.value.length - 1; i >= 0; i -= 1) {
      const entry = entries.value[i]
      if (entry.kind === 'tool' && entry.toolCallId === event.toolCallId) {
        entry.state = event.isError ? (stopping.value ? 'cancelled' : 'error') : 'done'
        entry.result = event.result
        entry.durationMs = event.durationMs ?? (entry.startedAt ? Date.now() - entry.startedAt : undefined)
        break
      }
    }
    autoScrollIfAtBottom()
    return
  }
  if (event.type === 'usage') {
    if (state.value) state.value.usage = event.usage
    return
  }
  if (event.type === 'settled') {
    for (const entry of entries.value) {
      if (entry.kind === 'thinking' && !entry.done) {
        entry.done = true
        entry.durationMs = entry.startedAt ? Date.now() - entry.startedAt : 0
      }
      if (event.aborted && entry.kind === 'tool' && entry.state === 'running') {
        entry.state = 'cancelled'
        entry.durationMs = entry.startedAt ? Date.now() - entry.startedAt : entry.durationMs
      }
    }
    busy.value = false
    stopping.value = false
    lastTurnDuration.value = turnStartedAt.value ? Date.now() - turnStartedAt.value : 0
    turnStartedAt.value = 0
    if (event.aborted) {
      headerStatus.value = tr('已中止')
      headerTone.value = 'info'
    } else if (headerTone.value !== 'error') {
      headerStatus.value = ''
    }
    autoScrollIfAtBottom()
    void refreshSessions()
    void syncPiState()
    return
  }
  if (event.type === 'error') {
    busy.value = false
    stopping.value = false
    lastTurnDuration.value = turnStartedAt.value ? Date.now() - turnStartedAt.value : 0
    turnStartedAt.value = 0
    showError(event.message)
    return
  }
  headerStatus.value = event.message
  headerTone.value = 'info'
}

async function startProject(path: string): Promise<void> {
  if (starting.value) return
  activePath.value = path
  saveActivePath(path)
  touchProject(path)
  starting.value = true
  routerError.value = ''
  try {
    const previous = state.value
    if (previous && previous.projectPath !== path) {
      try {
        await window.pantry.stopPi()
      } catch {
        /* 上一个进程可能已退出 */
      }
      state.value = null
    }
    if (!state.value || state.value.projectPath !== path) {
      clearTranscript()
      busy.value = false
      headerStatus.value = ''
      headerTone.value = 'info'
    }
    const result = await window.pantry.startPi({
      projectPath: path,
      router: {
        mode: router.mode,
        name: router.name.trim() || '自定义 API',
        api: router.api,
        baseUrl: router.baseUrl.trim(),
        apiKey: router.apiKey.trim(),
        modelId: router.modelId,
        models: parseModelsText(customModelsText.value)
      }
    })
    if (result.ok) {
      state.value = result.state
      entries.value = historyEntries(result.state.history)
      currentAssistantId.value = null
      busy.value = false
      turnStartedAt.value = 0
      lastTurnDuration.value = 0
      headerStatus.value = ''
      headerTone.value = 'info'
      settleScrollToBottom()
      await refreshSessions()
    } else {
      state.value = null
      sessionList.value = []
      showError(result.error || tr('无法启动 Pi'))
    }
  } catch (error) {
    state.value = null
    sessionList.value = []
    showError(errorText(error) || tr('无法启动 Pi'))
  } finally {
    starting.value = false
  }
}

async function addProject(): Promise<void> {
  if (starting.value) return
  let path: string | null = null
  try {
    path = await window.pantry.pickPiProject()
  } catch (error) {
    showError(errorText(error))
    return
  }
  if (!path) return
  const existing = projects.value.find((item) => normalizePath(item) === normalizePath(path))
  if (existing) {
    projects.value = [existing, ...projects.value.filter((item) => item !== existing)]
  } else {
    projects.value = [path, ...projects.value]
  }
  saveProjects()
  await selectProject(existing ?? path)
}

async function selectProject(path: string): Promise<void> {
  if (starting.value) return
  if (busy.value || sessionBusy.value) {
    showError(tr('请先停止当前任务，再切换项目'))
    return
  }
  if (normalizePath(activePath.value) === normalizePath(path) && state.value?.running) return
  activePath.value = path
  await startProject(path)
}

function setRouterMode(mode: PiRouterView['mode']): void {
  router.mode = mode
  if (mode === 'custom') syncCustomModelsText()
}

function openRouter(): void {
  if (applying.value) return
  Object.assign(router, savedRouter.value)
  syncCustomModelsText()
  routerError.value = ''
  magpieError.value = ''
  showRouter.value = true
}

function closeRouter(): void {
  if (applying.value) return
  Object.assign(router, savedRouter.value)
  routerError.value = ''
  showRouter.value = false
}

async function refreshMagpieModels(): Promise<void> {
  if (magpieBusy.value) return
  magpieBusy.value = true
  magpieError.value = ''
  try {
    const list = await window.pantry.listMagpieModels(router.baseUrl.trim(), router.apiKey.trim())
    magpieModels.value = list
    if (!list.length) magpieError.value = tr('未获取到模型')
  } catch (error) {
    magpieError.value = errorText(error)
  } finally {
    magpieBusy.value = false
  }
}

async function applyRouter(): Promise<void> {
  if (applying.value) return
  routerError.value = ''
  const next: PiRouterView = {
    mode: router.mode,
    name: router.name.trim() || '自定义 API',
    api: router.api,
    baseUrl: router.baseUrl.trim(),
    apiKey: router.apiKey.trim(),
    modelId: router.modelId,
    models: parseModelsText(customModelsText.value)
  }
  if (next.mode === 'custom' && !next.models.length) {
    routerError.value = tr('请至少填写一个模型 ID')
    return
  }
  if (!saveRouter(next)) {
    routerError.value = tr('保存失败')
    return
  }
  savedRouter.value = next
  const path = activePath.value
  if (!path) {
    showRouter.value = false
    headerStatus.value = tr('路由已保存')
    headerTone.value = 'info'
    return
  }
  applying.value = true
  try {
    try {
      await window.pantry.stopPi()
    } catch {
      /* 未运行时忽略 */
    }
    state.value = null
    busy.value = false
    clearTranscript()
    headerStatus.value = ''
    headerTone.value = 'info'
    showRouter.value = false
    await startProject(path)
  } finally {
    applying.value = false
  }
}

async function send(): Promise<void> {
  if (!canSend.value) return
  const text = draft.value.trim()
  if (!text) return
  const images = [...pendingImages.value]
  draft.value = ''
  pendingImages.value = []
  entries.value.push({ kind: 'user', id: nextId(), text, ...(images.length ? { images } : {}) })
  currentAssistantId.value = null
  busy.value = true
  stopping.value = false
  turnStartedAt.value = Date.now()
  lastTurnDuration.value = 0
  atBottom.value = true
  headerStatus.value = ''
  headerTone.value = 'info'
  void nextTick(onComposerInput)
  settleScrollToBottom()
  try {
    const result = await window.pantry.promptPi(text, images)
    if (!result.ok) {
      busy.value = false
      showError(result.error || tr('发送失败'))
    } else if (result.state) {
      state.value = result.state
    }
  } catch (error) {
    busy.value = false
    showError(errorText(error))
  }
}

async function appendPrompt(): Promise<void> {
  if (!canAppend.value) return
  const text = draft.value.trim()
  if (!text) return
  const mode = appendMode.value
  const images = [...pendingImages.value]
  draft.value = ''
  pendingImages.value = []
  entries.value.push({ kind: 'user', id: nextId(), text, appendMode: mode, ...(images.length ? { images } : {}) })
  headerStatus.value = mode === 'steer' ? tr('已发送，正在引导 Agent…') : tr('已加入队列，当前任务结束后执行')
  headerTone.value = 'info'
  autoScrollIfAtBottom()
  try {
    const result = await window.pantry.followUpPi(text, mode, images)
    if (!result.ok) showError(result.error || tr('追加失败'))
    else if (result.state) state.value = result.state
  } catch (error) {
    showError(errorText(error))
  } finally {
    void nextTick(onComposerInput)
  }
}

async function stop(): Promise<void> {
  if (!busy.value) return
  stopping.value = true
  headerStatus.value = tr('正在停止…')
  headerTone.value = 'info'
  try {
    const aborted = await window.pantry.abortPi()
    if (!aborted) {
      stopping.value = false
      busy.value = false
      lastTurnDuration.value = turnStartedAt.value ? Date.now() - turnStartedAt.value : 0
      turnStartedAt.value = 0
      headerStatus.value = tr('当前没有可中止的请求')
      headerTone.value = 'info'
    }
  } catch (error) {
    showError(errorText(error))
  }
}

async function changeModel(): Promise<void> {
  if (modelBusy.value) return
  const model = models.value.find((item) => modelKey(item) === modelSelection.value)
  if (!model || !state.value) {
    modelSelection.value = modelKey(state.value?.currentModel ?? null)
    return
  }
  if (modelKey(state.value.currentModel) === modelKey(model)) return
  modelBusy.value = true
  headerStatus.value = tr('切换模型中…')
  headerTone.value = 'info'
  try {
    const result = await window.pantry.setPiModel(model.provider, model.id)
    if (result.ok) {
      state.value = result.state
      headerStatus.value = ''
    } else {
      showError(result.error || tr('模型切换失败'))
      modelSelection.value = modelKey(state.value?.currentModel ?? null)
    }
  } catch (error) {
    showError(errorText(error))
    modelSelection.value = modelKey(state.value?.currentModel ?? null)
  } finally {
    modelBusy.value = false
  }
}

async function changeThinking(): Promise<void> {
  if (thinkingBusy.value) return
  const level = thinkingSelection.value
  if (!level || !state.value) {
    thinkingSelection.value = state.value?.thinkingLevel ?? ''
    return
  }
  if (level === state.value.thinkingLevel) return
  thinkingBusy.value = true
  headerStatus.value = tr('切换思考程度…')
  headerTone.value = 'info'
  try {
    const result = await window.pantry.setPiThinking(level)
    if (result.ok) {
      state.value = result.state
      headerStatus.value = ''
    } else {
      showError(result.error || tr('思考程度切换失败'))
      thinkingSelection.value = state.value?.thinkingLevel ?? ''
    }
  } catch (error) {
    showError(errorText(error))
    thinkingSelection.value = state.value?.thinkingLevel ?? ''
  } finally {
    thinkingBusy.value = false
  }
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Enter' || event.shiftKey) return
  if (event.isComposing || composing || event.keyCode === 229) return
  event.preventDefault()
  if (busy.value) void appendPrompt()
  else void send()
}

function onCompositionStart(): void {
  composing = true
}

function onCompositionEnd(): void {
  composing = false
}

watch(state, (value) => {
  modelSelection.value = modelKey(value?.currentModel ?? null)
  thinkingSelection.value = value?.thinkingLevel ?? ''
})
watch(busy, (value) => {
  if (value) closePickers()
  autoScrollIfAtBottom()
})

onMounted(async () => {
  uiTicker = setInterval(() => { nowTick.value = Date.now() }, 250)
  unsubscribe = window.pantry.onPiEvent(handleEvent)
  document.addEventListener('pointerdown', onPickerPointerDown)
  await refreshRuntime()
  if (!routerConfigured.value) {
    await scanConfigs()
    const first = suggestions.value[0]
    if (first) {
      Object.assign(router, first.router)
      syncCustomModelsText()
      saveRouter({ ...first.router })
      headerStatus.value = tr('已导入 {0}', { 0: first.label })
      headerTone.value = 'info'
    } else {
      showRouter.value = true
    }
  }
  const saved = loadActivePath()
  if (saved && runtime.value?.found) await selectProject(saved)
  else if (saved && !runtime.value?.found) showRouter.value = true
})

onBeforeUnmount(() => {
  if (uiTicker) clearInterval(uiTicker)
  uiTicker = null
  document.removeEventListener('pointerdown', onPickerPointerDown)
  unsubscribe?.()
  unsubscribe = null
})
</script>

<template>
  <div class="pi-pane">
    <aside class="projects" :class="{ collapsed: sidebarCollapsed }">
      <template v-if="!sidebarCollapsed">
        <div class="pi-brand">
          <span class="pi-brand-mark" aria-hidden="true">&gt;_</span>
          <span class="pi-brand-copy">
            <strong>Y Agent</strong>
            <small>{{ tr('阳鸽工作台') }}</small>
          </span>
          <button class="icon-btn brand-collapse" type="button" :title="tr('收起项目栏')" :aria-label="tr('收起项目栏')" @click="toggleSidebar">
            <PantryIcon name="chevron-left" :size="15" />
          </button>
        </div>

        <label class="side-search">
          <PantryIcon name="search" :size="14" />
          <input v-model="projectQuery" type="search" :placeholder="tr('搜索项目、会话…')" :aria-label="tr('搜索项目、会话')" spellcheck="false" />
          <button v-if="projectQuery" class="side-search-clear" type="button" :aria-label="tr('清空搜索')" @click="projectQuery = ''">
            <PantryIcon name="x" :size="12" />
          </button>
        </label>

        <div class="side-section">
          <span>{{ tr('项目') }}</span>
          <button class="icon-btn mini" type="button" :title="tr('添加项目')" :aria-label="tr('添加项目')" :disabled="starting" @click="addProject">
            <PantryIcon name="plus" :size="15" />
          </button>
        </div>
        <div v-if="filteredProjects.length" class="project-list">
          <div
            v-for="path in filteredProjects"
            :key="path"
            class="project-row"
            :class="{ active: normalizePath(activePath) === normalizePath(path) }"
          >
            <button class="project-main" type="button" :title="path" :disabled="starting" @click="selectProject(path)">
              <span class="project-mark" aria-hidden="true">{{ projectLabel(path).slice(0, 1).toUpperCase() }}</span>
              <span class="project-copy">
                <span class="p-name">{{ projectLabel(path) }}</span>
                <span class="p-path">{{ path }}</span>
              </span>
              <span v-if="normalizePath(activePath) === normalizePath(path)" class="active-dot" aria-hidden="true"></span>
            </button>
            <div class="project-actions">
              <button class="project-action" type="button" :title="tr('重命名项目')" :aria-label="tr('重命名项目')" @click.stop="beginRename(path)">
                <PantryIcon name="edit" :size="13" />
              </button>
              <button class="project-action danger" type="button" :title="tr('移除项目')" :aria-label="tr('移除项目')" :disabled="busy || starting" @click.stop="requestDelete(path)">
                <PantryIcon name="x" :size="13" />
              </button>
            </div>
            <div v-if="projectRenamePath === path" class="project-rename">
              <input
                v-model="projectRenameDraft"
                type="text"
                :aria-label="tr('项目名称')"
                maxlength="120"
                @keydown.enter.prevent="commitRename"
                @keydown.esc.prevent="cancelRename"
                @blur="commitRename"
              />
            </div>
          </div>
        </div>
        <div v-else class="side-empty">
          <p>{{ projectQuery ? tr('没有匹配的项目') : tr('还没有项目') }}</p>
          <p>{{ projectQuery ? tr('换个关键词试试') : tr('点击 + 添加一个项目') }}</p>
        </div>

        <div class="side-section session-section">
          <span>{{ tr('最近会话') }}</span>
          <button class="icon-btn mini" type="button" :title="tr('新建会话')" :aria-label="tr('新建会话')" :disabled="!state?.running || busy || sessionBusy" @click="requestNewSession">
            <PantryIcon name="plus" :size="15" />
          </button>
        </div>
        <div class="session-list">
          <button
            v-for="item in filteredSessions"
            :key="item.file || item.id"
            class="session-row"
            :class="{ active: session?.file === item.file || session?.id === item.id }"
            type="button"
            :title="item.title"
            :disabled="sessionBusy || busy"
            @click="switchSession(item)"
          >
            <span class="session-mark" aria-hidden="true"></span>
            <span class="session-copy">
              <span class="session-title">{{ item.title }}</span>
              <span class="session-meta">{{ relativeTimeLabel(item.createdAt) }}</span>
            </span>
          </button>
          <p v-if="sessionsLoading" class="side-empty-line">{{ tr('正在读取会话…') }}</p>
          <p v-else-if="!filteredSessions.length" class="side-empty-line">{{ activePath ? tr('暂无历史会话') : tr('选择项目后查看会话') }}</p>
        </div>

        <div class="side-foot">
          <button class="side-foot-btn" type="button" @click="openRouter">
            <PantryIcon name="settings" :size="15" />
            <span>{{ tr('AI 服务') }}</span>
          </button>
        </div>
      </template>

      <template v-else>
        <div class="collapsed-tools">
          <button class="icon-btn" type="button" :title="tr('展开项目栏')" :aria-label="tr('展开项目栏')" @click="toggleSidebar">
            <PantryIcon name="chevron-right" :size="16" />
          </button>
          <button class="icon-btn" type="button" :title="tr('添加项目')" :aria-label="tr('添加项目')" :disabled="starting" @click="addProject">
            <PantryIcon name="plus" :size="16" />
          </button>
          <button class="icon-btn" type="button" :title="tr('AI 服务')" :aria-label="tr('AI 服务')" @click="openRouter">
            <PantryIcon name="settings" :size="16" />
          </button>
        </div>
      </template>
    </aside>

    <section class="workspace">
      <header class="ws-head">
        <div class="ws-head-main">
          <button v-if="sidebarCollapsed" class="icon-btn" type="button" :title="tr('展开项目栏')" :aria-label="tr('展开项目栏')" @click="toggleSidebar">
            <PantryIcon name="chevron-right" :size="15" />
          </button>
          <div class="ws-title">
            <span class="ws-name">{{ currentProjectLabel }}</span>
            <span class="ws-path" :title="activePath">{{ activePath || tr('从左侧选择或添加项目') }}</span>
          </div>
        </div>
        <div class="ws-actions">
          <span v-if="statusText" class="status" :class="statusTone" :title="statusText">
            <i aria-hidden="true"></i>{{ statusText }}
            <small v-if="taskRunning && taskElapsed > 0">{{ formatDuration(taskElapsed) }}</small>
          </span>
          <button class="ghost-btn new-session-btn" type="button" :disabled="!state?.running || busy || sessionBusy" @click="requestNewSession">
            <PantryIcon name="plus" :size="14" />
            <span>{{ tr('新建会话') }}</span>
          </button>
          <button class="icon-btn" type="button" :class="{ active: searchOpen }" :title="tr('搜索当前会话')" :aria-label="tr('搜索当前会话')" :aria-pressed="searchOpen" @click="toggleSearch">
            <PantryIcon name="search" :size="16" />
          </button>
          <button class="icon-btn" type="button" :class="{ active: inspectorOpen }" :title="inspectorOpen ? tr('收起详情') : tr('打开详情')" :aria-label="inspectorOpen ? tr('收起详情') : tr('打开详情')" :aria-pressed="inspectorOpen" @click="toggleInspector">
            <PantryIcon name="list" :size="16" />
          </button>
        </div>
      </header>

      <div v-if="searchOpen" class="session-search">
        <PantryIcon name="search" :size="14" />
        <input v-model="timelineQuery" type="search" :placeholder="tr('搜索项目、会话、工具输出…')" :aria-label="tr('搜索当前会话')" spellcheck="false" />
        <span class="search-count">{{ visibleEntries.length }} / {{ entries.length }}</span>
        <button class="icon-btn mini" type="button" :title="tr('关闭搜索')" :aria-label="tr('关闭搜索')" @click="clearSearch">
          <PantryIcon name="x" :size="13" />
        </button>
      </div>

      <div v-if="showRunReport" class="report-slot">
        <PiRunReport
          :stats="currentTurnStats"
          :error="currentTurnError"
          :running="taskRunning"
          :elapsed-ms="taskElapsed"
          @locate="scrollToEntry"
        />
      </div>

      <div ref="transcriptEl" class="transcript" tabindex="-1" @scroll.passive="onTranscriptScroll">
        <div v-if="!entries.length" class="welcome">
          <span class="welcome-mark" aria-hidden="true">&gt;_</span>
          <h2>{{ tr('开始使用 Pi') }}</h2>
          <p v-if="!activePath">{{ tr('选择或添加左侧项目后开始对话') }}</p>
          <p v-else>{{ tr('Pi 会在项目目录中运行，可读写文件并执行命令。') }}</p>
          <p v-if="activePath" class="hint">{{ tr('在下方描述任务，Enter 发送') }}</p>
        </div>

        <template v-else>
          <template v-for="entry in visibleEntries" :key="entry.id">
            <div v-if="entry.kind === 'user'" class="entry-user">
              <span v-if="entry.appendMode" class="entry-append-tag">{{ entry.appendMode === 'steer' ? tr('引导') : tr('排队') }}</span>
              <div v-if="entry.images?.length" class="entry-images">
                <img v-for="(image, imageIndex) in entry.images" :key="imageIndex" :src="imageDataUrl(image)" :alt="image.name" />
              </div>
              <span class="entry-user-text">{{ entry.text }}</span>
            </div>
            <PiMarkdown v-else-if="entry.kind === 'assistant'" class="entry-assistant" :class="{ 'is-streaming': currentAssistantId === entry.id }" :text="entry.text" />
            <PiToolCard
              v-else-if="entry.kind === 'tool'"
              :data-entry-id="entry.id"
              :entry="entry"
              :expanded="expandedTools.has(entry.id)"
              :now="entry.state === 'running' ? nowTick : 0"
              @toggle="toggleTool"
            />
            <article v-else-if="entry.kind === 'thinking'" class="thinking-card" :class="{ running: !entry.done }">
              <button class="thinking-head" type="button" :aria-expanded="expandedThinking.has(entry.id)" @click="toggleThinking(entry.id)">
                <span class="thinking-pulse" aria-hidden="true"></span>
                <span class="thinking-title">{{ entry.done ? tr('思考') : tr('思考中…') }}</span>
                <span v-if="thinkingElapsed(entry) !== undefined" class="tool-duration">{{ formatDuration(thinkingElapsed(entry)) }}</span>
                <span class="tool-toggle">{{ expandedThinking.has(entry.id) ? tr('收起') : tr('展开') }}</span>
              </button>
              <div v-if="expandedThinking.has(entry.id)" class="thinking-body">{{ entry.text || (entry.done ? tr('没有留下思考内容') : tr('正在推理…')) }}</div>
            </article>
            <div v-else class="entry-notice" :class="{ error: entry.error }">{{ entry.text }}</div>
          </template>
          <div v-if="!visibleEntries.length" class="search-empty">
            <PantryIcon name="search" :size="17" />
            <span>{{ tr('当前会话没有匹配内容') }}</span>
            <button type="button" @click="clearSearch">{{ tr('清空搜索') }}</button>
          </div>
        </template>
      </div>

      <button v-if="!atBottom && entries.length" class="back-to-bottom" type="button" @click="scrollToBottom">
        <PantryIcon name="chevron-down" :size="14" />
        <span>{{ tr('回到最新') }}</span>
        <i v-if="busy" aria-hidden="true"></i>
      </button>

      <div
        class="composer-resizer"
        role="separator"
        aria-orientation="horizontal"
        :aria-label="tr('拖动调整输入区高度')"
        @pointerdown="startComposerResize"
        @pointermove="moveComposerResize"
        @pointerup="endComposerResize"
        @pointercancel="endComposerResize"
        @dblclick="resetComposerHeight"
      ></div>

      <div class="composer" :class="{ resized: composerHeight > 0 }" :style="composerHeight > 0 ? { height: `${composerHeight}px` } : undefined">
        <div class="composer-card">
          <div v-if="pendingImages.length" class="pending-images" :aria-label="tr('待发送图片')">
            <div v-for="(image, imageIndex) in pendingImages" :key="`${image.name}-${imageIndex}`" class="pending-image">
              <img :src="imageDataUrl(image)" :alt="image.name" />
              <button type="button" :title="tr('移除图片')" :aria-label="tr('移除图片')" @click="removePendingImage(imageIndex)">
                <PantryIcon name="x" :size="11" />
              </button>
            </div>
          </div>
          <div class="composer-input-row">
            <textarea
              ref="composerEl"
              v-model="draft"
              :placeholder="busy ? tr('追加指令：Enter 加入队列，Shift+Enter 换行') : tr('描述任务，Enter 发送，Shift+Enter 换行')"
              :disabled="!activePath || !state?.running"
              rows="2"
              spellcheck="false"
              @input="onComposerInput"
              @keydown="onKeydown"
              @compositionstart="onCompositionStart"
              @compositionend="onCompositionEnd"
            ></textarea>
          </div>
          <div class="composer-bar">
            <div class="attach-group">
              <button class="icon-btn attach-btn" type="button" :title="tr('添加文件引用')" :aria-label="tr('添加文件引用')" :disabled="!state?.running || starting" @click="attachFiles">
                <PantryIcon name="file" :size="15" />
              </button>
              <button class="icon-btn attach-btn" type="button" :title="tr('上传图片')" :aria-label="tr('上传图片')" :disabled="!state?.running || starting" @click="pickImagesForPrompt">
                <PantryIcon name="image" :size="15" />
              </button>
            </div>
            <span class="bar-divider" aria-hidden="true"></span>
            <div class="picker model-picker">
              <button
                class="ctl picker-trigger model-trigger"
                type="button"
                :disabled="!models.length || !state?.running || busy || modelBusy || starting"
                :title="selectedModel ? modelMeta(selectedModel) : tr('暂无可用模型')"
                :aria-label="tr('模型')"
                aria-haspopup="listbox"
                :aria-expanded="modelMenuOpen"
                @click="toggleModelMenu"
                @keydown.down.prevent="openModelMenu"
                @keydown.esc.prevent="closePickers"
              >
                <span class="ctl-caption">{{ tr('模型') }}</span>
                <span class="picker-value">{{ modelLabel(selectedModel) }}</span>
                <PantryIcon name="chevron-down" :size="13" />
              </button>
              <div v-if="modelMenuOpen" class="picker-menu model-menu" role="listbox" :aria-label="tr('模型')">
                <label class="picker-search">
                  <PantryIcon name="search" :size="13" />
                  <input
                    ref="modelSearchEl"
                    v-model="modelSearch"
                    type="search"
                    spellcheck="false"
                    autocomplete="off"
                    :placeholder="tr('搜索模型')"
                    :aria-label="tr('搜索模型')"
                    @input="modelActive = 0"
                    @keydown.down.prevent="moveModel(1)"
                    @keydown.up.prevent="moveModel(-1)"
                    @keydown.enter.prevent="chooseActiveModel"
                    @keydown.esc.prevent="closePickers"
                  />
                </label>
                <div class="picker-list">
                  <button
                    v-for="(model, index) in filteredModels"
                    :key="modelKey(model)"
                    type="button"
                    class="picker-option"
                    :class="{
                      active: index === modelActive,
                      selected: modelKey(model) === modelKey(state?.currentModel ?? null)
                    }"
                    role="option"
                    :aria-selected="modelKey(model) === modelKey(state?.currentModel ?? null)"
                    @mouseenter="modelActive = index"
                    @click="applyModel(model)"
                  >
                    <span class="picker-option-text">
                      <strong>{{ modelLabel(model) }}</strong>
                      <small>{{ modelMeta(model) }}</small>
                    </span>
                    <PantryIcon
                      v-if="modelKey(model) === modelKey(state?.currentModel ?? null)"
                      name="check"
                      :size="13"
                    />
                  </button>
                  <p v-if="!filteredModels.length" class="picker-empty">{{ tr('没有匹配的模型') }}</p>
                </div>
              </div>
            </div>
            <div v-if="thinkingLevels.length" class="thinking-slider">
              <span class="ctl-caption">{{ tr('思考') }}</span>
              <div class="slider-track">
                <div class="slider-rail" aria-hidden="true">
                  <span class="slider-fill" :style="{ width: `${thinkingFillPercent}%` }" />
                </div>
                <span
                  v-for="(level, index) in thinkingLevels"
                  :key="level"
                  class="slider-tick"
                  :class="{ passed: index <= thinkingIndex, current: level === state?.thinkingLevel }"
                  :style="{ left: `${(index / Math.max(1, thinkingLevels.length - 1)) * 100}%` }"
                  aria-hidden="true"
                />
                <input
                  class="slider-input"
                  type="range"
                  min="0"
                  :max="Math.max(0, thinkingLevels.length - 1)"
                  step="1"
                  :value="thinkingIndex"
                  :disabled="!state?.running || busy || starting"
                  :aria-label="tr('思考程度')"
                  :aria-valuetext="thinkingLabel(thinkingLevels[thinkingIndex] ?? '')"
                  :aria-busy="thinkingBusy"
                  :title="thinkingLabel(thinkingLevels[thinkingIndex] ?? '')"
                  @input="onThinkingSlide"
                  @change="onThinkingSlide"
                />
              </div>
              <span class="slider-value">{{ thinkingSelection ? thinkingLabel(thinkingSelection) : tr('程度') }}</span>
            </div>
            <span class="composer-spacer" aria-hidden="true"></span>
            <div class="usage-picker">
              <button
                class="context-inline"
                type="button"
                :title="tr('上下文：{0} / {1}', { 0: contextUsedLabel, 1: contextWindowLabel })"
                :aria-label="tr('上下文用量')"
                aria-haspopup="dialog"
                :aria-expanded="usageOpen"
                :disabled="!usage"
                @click="toggleUsageCard"
                @keydown.esc.prevent="usageOpen = false"
              >
                <span class="context-label">{{ tr('上下文') }}</span>
                <strong>{{ contextUsedLabel }} / {{ contextWindowLabel }}</strong>
                <small v-if="contextPercent !== null" class="context-percent">{{ contextPercent }}%</small>
              </button>
              <div v-if="usageOpen && usage" class="usage-card" role="dialog" :aria-label="tr('上下文用量')">
                <div class="usage-bar" aria-hidden="true">
                  <i class="seg input" :style="{ flexGrow: usageSegments?.input ?? 0 }" />
                  <i class="seg output" :style="{ flexGrow: usageSegments?.output ?? 0 }" />
                  <i class="seg cache" :style="{ flexGrow: usageSegments?.cacheRead ?? 0 }" />
                  <i class="seg write" :style="{ flexGrow: usageSegments?.cacheWrite ?? 0 }" />
                  <i class="seg free" :style="{ flexGrow: usageSegments?.free ?? 1 }" />
                </div>
                <dl class="usage-rows">
                  <div class="usage-row">
                    <dt><i class="dot input" />{{ tr('输入') }}</dt>
                    <dd>{{ tokenLabel(usage.input) }}</dd>
                  </div>
                  <div class="usage-row">
                    <dt><i class="dot output" />{{ tr('输出') }}</dt>
                    <dd>{{ tokenLabel(usage.output) }}</dd>
                  </div>
                  <div class="usage-row">
                    <dt><i class="dot cache" />{{ tr('缓存读取') }}</dt>
                    <dd>
                      {{ tokenLabel(usage.cacheRead) }}
                      <small v-if="cacheHitRate !== null" class="usage-hit">{{ tr('命中 {0}%', { 0: cacheHitRate }) }}</small>
                    </dd>
                  </div>
                  <div class="usage-row">
                    <dt><i class="dot write" />{{ tr('缓存写入') }}</dt>
                    <dd>{{ tokenLabel(usage.cacheWrite) }}</dd>
                  </div>
                </dl>
                <div class="usage-foot">
                  <span>{{ tr('剩余 {0}', { 0: contextRemainingLabel }) }}</span>
                  <span v-if="usageCostLabel" class="usage-cost">{{ usageCostLabel }}</span>
                </div>
              </div>
            </div>
            <div v-if="busy" class="append-mode" role="group" :aria-label="tr('追加方式')">
              <button type="button" :class="{ active: appendMode === 'followUp' }" :title="tr('当前任务结束后执行')" @click="setAppendMode('followUp')">{{ tr('排队') }}</button>
              <button type="button" :class="{ active: appendMode === 'steer' }" :title="tr('尽快改变 Agent 当前方向')" @click="setAppendMode('steer')">{{ tr('引导') }}</button>
            </div>
            <button v-if="busy" class="send-btn append" type="button" :title="appendMode === 'steer' ? tr('引导当前任务') : tr('加入队列')" :disabled="!canAppend" @click="appendPrompt">
              <PantryIcon name="send" :size="14" />
              <span>{{ tr('追加') }}</span>
            </button>
            <button v-if="busy" class="send-btn stop" type="button" :title="tr('停止')" @click="stop">
              <PantryIcon name="x" :size="14" />
              <span>{{ tr('停止') }}</span>
            </button>
            <button
              v-else
              class="send-btn"
              type="button"
              :title="tr('发送')"
              :disabled="!canSend"
              @click="send"
            >
              <span>{{ tr('发送') }}</span>
            </button>
          </div>
          <div v-if="busy" class="task-strip" role="status">
            <span class="task-activity">
              <span class="activity-dot pulsing" aria-hidden="true"></span>
              <template v-if="activeToolNow">{{ tr('正在执行') }} · <strong>{{ activeToolNow.toolName }}</strong></template>
              <template v-else-if="runningThinking">{{ tr('思考中') }}</template>
              <template v-else>{{ tr('Agent 正在工作') }}</template>
            </span>
            <span class="task-elapsed">{{ tr('已运行') }} {{ formatDuration(taskElapsed) }}</span>
            <span class="task-queue">{{ appendMode === 'steer' ? tr('追加指令将引导当前任务') : tr('追加指令会排队等待') }}</span>
          </div>
        </div>
      </div>

      <div v-if="showRouter" class="router-panel">
        <div class="router-head">
          <span>{{ tr('AI 服务配置') }}</span>
          <button class="icon-btn" type="button" :title="tr('关闭')" :aria-label="tr('关闭')" @click="closeRouter">
            <PantryIcon name="x" :size="14" />
          </button>
        </div>

        <div class="runtime-line" :class="{ missing: runtime && !runtime.found }">
          <i aria-hidden="true"></i>
          <div class="runtime-copy">
            <strong>
              {{ runtime === null ? tr('正在检测 Pi…') : runtime.found ? tr('Pi 已就绪') : tr('未检测到 Pi') }}
            </strong>
            <small v-if="runtime?.found">{{ runtime.command }}</small>
            <small v-else-if="runtime">
              {{ runtime.nodeVersion ? tr('需要 Node 22.19+ 和 Pi CLI') : tr('需要 Node 22.19+ 和 Pi CLI') }}
            </small>
          </div>
          <button
            v-if="runtime && !runtime.found && runtime.canInstall"
            class="ghost-btn"
            type="button"
            :disabled="installBusy"
            @click="installRuntime"
          >
            <PantryIcon name="download" :size="13" />
            <span>{{ installBusy ? tr('安装中…') : tr('安装 Pi') }}</span>
          </button>
        </div>

        <div class="scan-block">
          <button class="ghost-btn scan-btn" type="button" :disabled="scanning" @click="scanConfigs">
            <PantryIcon name="search" :size="13" />
            <span>{{ scanning ? tr('扫描中…') : tr('扫描本机 AI 配置') }}</span>
          </button>
          <div v-if="suggestions.length" class="suggestions">
            <button
              v-for="suggestion in suggestions"
              :key="suggestion.id"
              type="button"
              class="suggestion"
              @click="useSuggestion(suggestion)"
            >
              <span class="suggestion-copy">
                <strong>{{ suggestion.label }}</strong>
                <small>{{ suggestion.detail }}</small>
              </span>
              <PantryIcon name="chevron-right" :size="13" />
            </button>
          </div>
          <p v-else class="scan-hint">{{ tr('可从 pi-switch、cc-switch、Magpie 或 Claude 配置导入') }}</p>
        </div>

        <div class="mode-list" role="radiogroup" :aria-label="tr('AI 服务')">
          <label class="radio">
            <input type="radio" :checked="router.mode === 'pi'" @change="setRouterMode('pi')" />
            <span>{{ tr('Pi 默认模型') }}</span>
          </label>
          <label class="radio">
            <input type="radio" :checked="router.mode === 'magpie'" @change="setRouterMode('magpie')" />
            <span>{{ tr('Magpie 路由') }}</span>
          </label>
          <label class="radio">
            <input type="radio" :checked="router.mode === 'custom'" @change="setRouterMode('custom')" />
            <span>{{ tr('自定义 API') }}</span>
          </label>
        </div>

        <template v-if="router.mode === 'magpie'">
          <label class="field">
            <span>{{ tr('服务地址') }}</span>
            <input v-model="router.baseUrl" class="ctl" type="text" spellcheck="false" autocomplete="off" />
          </label>
          <label class="field">
            <span>{{ tr('API Key') }}</span>
            <input v-model="router.apiKey" class="ctl" type="password" autocomplete="off" />
          </label>
          <label class="field">
            <span>{{ tr('Magpie 模型') }}</span>
            <select v-model="router.modelId" class="ctl">
              <option value="">{{ tr('自动选择') }}</option>
              <option v-for="option in magpieOptions" :key="option.value" :value="option.value">
                {{ option.label }}
              </option>
            </select>
          </label>
          <button class="ghost-btn" type="button" :disabled="magpieBusy" @click="refreshMagpieModels">
            <PantryIcon name="refresh" :size="13" />
            <span>{{ magpieBusy ? tr('刷新中…') : tr('刷新模型') }}</span>
          </button>
          <span v-if="magpieError" class="form-error">{{ magpieError }}</span>
        </template>

        <template v-if="router.mode === 'custom'">
          <label class="field">
            <span>{{ tr('服务名称') }}</span>
            <input v-model="router.name" class="ctl" type="text" spellcheck="false" autocomplete="off" :placeholder="tr('例如：公司网关')" />
          </label>
          <div class="field">
            <span>{{ tr('协议') }}</span>
            <div class="protocol-row">
              <label class="radio">
                <input type="radio" :checked="router.api === 'openai-completions'" @change="router.api = 'openai-completions'" />
                <span>{{ tr('OpenAI 兼容') }}</span>
              </label>
              <label class="radio">
                <input type="radio" :checked="router.api === 'anthropic-messages'" @change="router.api = 'anthropic-messages'" />
                <span>{{ tr('Anthropic 兼容') }}</span>
              </label>
            </div>
          </div>
          <label class="field">
            <span>{{ tr('服务地址') }}</span>
            <input v-model="router.baseUrl" class="ctl" type="text" spellcheck="false" autocomplete="off" placeholder="https://…/v1" />
          </label>
          <label class="field">
            <span>{{ tr('API Key') }}</span>
            <input v-model="router.apiKey" class="ctl" type="password" autocomplete="off" :placeholder="tr('只保存在本机')" />
          </label>
          <label class="field">
            <span>{{ tr('模型 ID（每行一个）') }}</span>
            <textarea v-model="customModelsText" class="ctl models-input" spellcheck="false" :placeholder="tr('例如：gpt-6.1-sol')"></textarea>
          </label>
        </template>

        <span v-if="routerError" class="form-error">{{ routerError }}</span>
        <button class="primary-btn" type="button" :disabled="applying || starting" @click="applyRouter">
          {{ applying || starting ? tr('正在重启…') : tr('保存并重启 Pi') }}
        </button>
      </div>
    </section>

    <div v-if="inspectorOpen" class="inspector-slot">
      <PiInspector
        :project-name="currentProjectLabel"
        :project-path="activePath"
        :files="projectFiles"
        :session="session"
        :current-model-name="modelLabel(currentModel)"
        :current-model-meta="selectedModelMeta"
        :thinking-level="state?.thinkingLevel ?? ''"
        :usage="usage"
        :stats="sessionToolStats"
        :running="taskRunning"
        :now="nowTick"
        @close="toggleInspector"
      />
    </div>

    <div v-if="projectDeleteTarget" class="pi-modal-backdrop" @click.self="projectDeleteTarget = ''">
      <div class="pi-confirm" role="dialog" aria-modal="true" aria-labelledby="pi-delete-title">
        <h3 id="pi-delete-title">{{ tr('移除项目') }}</h3>
        <p>{{ tr('只会从项目列表移除，不会删除磁盘上的任何文件。') }}</p>
        <code>{{ projectDeleteTarget }}</code>
        <div class="pi-confirm-actions">
          <button class="ghost-btn" type="button" @click="projectDeleteTarget = ''">{{ tr('取消') }}</button>
          <button class="danger-btn" type="button" @click="confirmDeleteProject">{{ tr('移除') }}</button>
        </div>
      </div>
    </div>

    <div v-if="sessionConfirmOpen" class="pi-modal-backdrop" @click.self="sessionConfirmOpen = false">
      <div class="pi-confirm" role="dialog" aria-modal="true" aria-labelledby="pi-session-title">
        <h3 id="pi-session-title">{{ tr('新建会话') }}</h3>
        <p>{{ tr('当前会话会保留在项目会话记录中；新会话从空上下文开始。') }}</p>
        <div class="pi-confirm-actions">
          <button class="ghost-btn" type="button" @click="sessionConfirmOpen = false">{{ tr('取消') }}</button>
          <button class="primary-btn compact" type="button" @click="confirmNewSession">{{ tr('新建') }}</button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.pi-pane{--r:var(--radius-control);--xs:var(--font-xs);--sm:var(--font-sm);display:flex;height:100%;min-width:0;min-height:0;box-sizing:border-box;padding-top:32px;color:var(--text-1);font-size:var(--font-md)}
.projects{display:flex;flex:0 0 208px;flex-direction:column;min-height:0;background:var(--bg-list);border-right:1px solid var(--line)}
.projects-head{display:flex;align-items:center;justify-content:space-between;min-height:52px;padding:8px 12px 4px;font-size:var(--xs);font-weight:600;color:var(--text-2)}
.icon-btn{display:grid;place-items:center;width:30px;height:30px;padding:0;border:0;border-radius:var(--r);background:none;color:var(--text-3);cursor:pointer;transition:background 150ms ease,color 150ms ease}
.icon-btn:hover:enabled{background:var(--surface-hover);color:var(--text-1)}
.project-list{flex:1;min-height:0;overflow-y:auto;padding:4px 8px}
.project{display:flex;align-items:center;width:100%;padding:8px 10px;border:0;border-radius:var(--r);background:none;color:var(--text-2);text-align:left;cursor:pointer;transition:background 150ms ease,color 150ms ease}
.project:hover:enabled{background:var(--surface-hover);color:var(--text-1)}
.project.active{background:var(--surface-selected);color:var(--text-1);box-shadow:inset 2px 0 0 var(--primary)}
.p-name,.ws-name,.ws-path,.status{overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.p-name{font-size:var(--sm);font-weight:500}
.rail-empty{padding:6px 14px;color:var(--text-3);font-size:var(--xs);line-height:1.7}
.workspace{position:relative;display:flex;flex:1;flex-direction:column;min-width:0;min-height:0}
.ws-head{display:flex;align-items:center;gap:12px;min-width:0;min-height:52px;padding:8px 18px;border-bottom:1px solid var(--line)}
.ws-title{display:flex;flex:1;flex-direction:column;gap:2px;min-width:0}
.ws-name{min-width:0;font-size:var(--sm);font-weight:650;line-height:1.3}
.ws-path,.status{min-width:0;font-size:var(--xs);color:var(--text-3)}
.ws-path{font-size:11px;line-height:1.35}
.status{display:inline-flex;align-items:center;gap:5px;flex:0 0 auto}
.status i{width:6px;height:6px;flex-shrink:0;border-radius:50%;background:var(--online)}
.status.error{color:var(--danger)}
.status.error i{background:var(--danger)}
.ctl{min-width:0;height:30px;padding:0 8px;border:1px solid var(--line);border-radius:var(--r);background:var(--bg-input);color:var(--text-1);font-size:var(--xs)}
.ghost-btn{display:inline-flex;align-items:center;gap:5px;flex-shrink:0;height:30px;padding:0 10px;border:1px solid var(--line);border-radius:var(--r);background:none;color:var(--text-2);font-size:var(--xs);white-space:nowrap;cursor:pointer;transition:background 150ms ease,color 150ms ease,border-color 150ms ease}
.ghost-btn:hover:not(:disabled){background:var(--surface-hover);color:var(--text-1)}
.ctl:focus,.composer textarea:focus{border-color:var(--primary)}
.icon-btn:focus-visible,.project:focus-visible,.ghost-btn:focus-visible,.send-btn:focus-visible,.ctl:focus-visible,.primary-btn:focus-visible{outline:2px solid var(--primary);outline-offset:2px}
.transcript{display:flex;flex:1;flex-direction:column;gap:16px;min-height:0;overflow-y:auto;padding:22px 24px;outline:none;user-select:text;scrollbar-width:thin;scrollbar-color:var(--line) transparent}
.transcript>*{flex-shrink:0}
.transcript::-webkit-scrollbar{width:6px}
.transcript::-webkit-scrollbar-thumb{border-radius:6px;background:var(--line)}
.welcome{display:flex;flex:1;flex-direction:column;align-items:center;justify-content:center;gap:8px;max-width:460px;margin:auto;padding:30px;color:var(--text-3);text-align:center}
.welcome h2{margin:0;color:var(--text-2);font-size:var(--font-lg);font-weight:600}
.welcome p{margin:0;font-size:var(--sm);line-height:1.6}
.entry-user{animation:pi-entry-in 180ms ease-out both;align-self:flex-end;max-width:min(78%,620px);padding:9px 12px;border-radius:var(--radius-panel);background:var(--primary-weak);white-space:pre-wrap;overflow-wrap:anywhere}
.entry-assistant{animation:pi-entry-in 180ms ease-out both;width:100%;max-width:960px;min-width:0}
.entry-notice{padding:8px 10px;border-radius:var(--r);background:var(--bg-list);white-space:pre-wrap;overflow-wrap:anywhere}
.entry-notice{font-size:var(--xs);color:var(--text-3)}
.entry-notice.error{color:var(--danger)}
.tool-card{width:100%;max-width:960px;min-width:0;overflow:hidden;border:1px solid var(--line);border-radius:10px;background:var(--bg-window);color:var(--text-1);font-size:var(--xs);box-shadow:var(--shadow-soft)}
.tool-card.running{border-color:rgba(var(--primary-rgb),.35)}
.tool-card.error{border-color:var(--danger)}
.tool-head{display:flex;align-items:center;gap:8px;width:100%;min-width:0;padding:7px 9px;border:0;background:var(--bg-list);color:var(--text-2);font:inherit;text-align:left;cursor:pointer}
.tool-head:hover{background:var(--surface-hover)}
.tool-glyph{display:grid;place-items:center;flex:0 0 24px;height:24px;border-radius:6px;background:var(--bg-window);border:1px solid var(--line);color:var(--primary);font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:10px;font-weight:700}
.tool-title{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--text-1);font-weight:600}
.tool-duration{margin-left:auto;flex:0 0 auto;color:var(--text-3);font-size:10px;font-variant-numeric:tabular-nums}
.tool-chip{flex:0 0 auto;padding:2px 6px;border-radius:99px;background:var(--bg-window);color:var(--text-3);font-size:10px}
.tool-chip.done{color:var(--success,#10b981);background:var(--online-weak)}
.tool-chip.error{color:var(--danger);background:rgba(229,72,77,.08)}
.tool-toggle{flex:0 0 auto;color:var(--text-3);font-size:10px}
.tool-preview{margin:0;padding:0 10px 8px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--text-3);font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:11px}
.tool-body{border-top:1px solid var(--line);background:var(--bg-list)}
.tool-code,.tool-result{margin:0;padding:9px 10px;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;color:var(--text-2);font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:11px;line-height:1.5;max-height:260px}
.tool-result{border-top:1px solid var(--line);background:var(--bg-window);color:var(--text-1)}
.tool-waiting{margin:0;padding:9px 10px;color:var(--text-3);font-size:11px}
.tool-foot{display:flex;align-items:center;gap:6px;padding:5px 10px;border-top:1px solid var(--line);background:var(--bg-list);color:var(--text-3);font-size:10px}
.tool-foot.done{color:var(--success,#10b981)}
.tool-foot.error{color:var(--danger)}
.activity-dot{display:inline-block;width:6px;height:6px;flex:0 0 auto;border-radius:50%;background:currentColor}
.activity-dot.pulsing{background:var(--primary);animation:activity-pulse 1.1s ease-in-out infinite}
@keyframes activity-pulse{0%,100%{opacity:.35;transform:scale(.8)}50%{opacity:1;transform:scale(1.15)}}
.thinking-card{width:100%;max-width:960px;min-width:0;overflow:hidden;border:1px solid var(--line);border-radius:10px;background:var(--bg-window);color:var(--text-2);font-size:var(--xs);box-shadow:var(--shadow-soft)}
.thinking-card.running{border-color:rgba(var(--primary-rgb),.35);background:linear-gradient(90deg,var(--bg-window),var(--primary-weak))}
.thinking-head{display:flex;align-items:center;gap:8px;width:100%;padding:7px 9px;border:0;background:transparent;color:var(--text-2);font:inherit;text-align:left;cursor:pointer}
.thinking-head:hover{background:var(--surface-hover)}
.thinking-pulse{width:18px;height:18px;flex:0 0 18px;border-radius:6px;border:1px solid rgba(var(--primary-rgb),.35);position:relative;background:var(--primary-weak)}
.thinking-pulse::after{content:'';position:absolute;inset:5px;border-radius:50%;background:var(--primary);animation:activity-pulse 1.1s ease-in-out infinite}
.thinking-title{font-weight:600;color:var(--text-1)}
.thinking-body{padding:8px 10px;border-top:1px solid var(--line);background:var(--bg-list);white-space:pre-wrap;overflow-wrap:anywhere;color:var(--text-3);font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:11px;line-height:1.55;max-height:260px;overflow:auto}
.context-meter{display:flex;align-items:center;gap:7px;min-width:0;padding:0 9px 7px;color:var(--text-3);font-size:10px}
.context-label{flex:0 0 auto}
.context-dots{display:flex;align-items:center;gap:2px;flex:1;min-width:0;overflow:hidden}
.context-dots i{display:block;flex:1 1 2px;min-width:2px;max-width:6px;height:3px;border-radius:2px;background:var(--line)}
.context-dots i.on{background:var(--primary)}
.context-activity{display:inline-flex;align-items:center;gap:5px;flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--primary);font-weight:600}.context-count{flex:0 0 auto;font-variant-numeric:tabular-nums}
.context-percent{flex:0 0 auto;color:var(--primary);font-weight:600;font-variant-numeric:tabular-nums}
.context-cost{flex:0 0 auto;margin-left:auto;font-variant-numeric:tabular-nums;color:var(--text-3)}
.context-cost small{color:var(--online);font-size:9px}
.composer{position:relative;z-index:5;flex-shrink:0;min-width:0;padding:10px 18px 14px;border-top:1px solid var(--line)}
.composer-card{display:flex;flex-direction:column;width:100%;min-width:0;border:1px solid var(--line);border-radius:12px;background:var(--bg-input);transition:border-color 150ms ease,box-shadow 150ms ease}
.composer-card:focus-within{border-color:var(--primary);box-shadow:0 0 0 3px var(--primary-weak)}
.composer textarea{width:100%;min-height:50px;max-height:180px;padding:11px 12px 5px;border:0;background:transparent;color:var(--text-1);font:inherit;font-size:var(--sm);line-height:1.55;resize:none;outline:none;user-select:text}
.composer textarea::placeholder{color:var(--text-placeholder)}
.composer textarea:disabled{cursor:default}
.composer-bar{display:flex;align-items:center;gap:6px;min-width:0;padding:5px 7px 7px 9px}
.composer-bar .ctl{height:28px;min-width:0;border-color:transparent;background:var(--bg-list);color:var(--text-2);transition:background 150ms ease,color 150ms ease,border-color 150ms ease}
.composer-bar .ctl:hover:enabled{border-color:var(--line);background:var(--surface-hover);color:var(--text-1)}
.composer-bar .ctl:disabled{opacity:.65;cursor:default}
.picker{position:relative;min-width:0}
.picker-trigger{display:inline-flex;align-items:center;gap:6px;max-width:100%;padding:0 8px;text-align:left;cursor:pointer}
.picker-trigger .pantry-icon{flex:0 0 auto;color:var(--text-3)}
.picker-value{min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.model-trigger{width:min(240px,42vw);max-width:240px}
.thinking-slider{display:inline-flex;align-items:center;gap:8px;flex:0 0 auto;min-width:0;height:32px;padding:0 9px 0 7px;border:1px solid var(--line);border-radius:var(--radius-control);background:linear-gradient(180deg,var(--bg-list),var(--bg-input));box-shadow:inset 0 1px 0 rgba(255,255,255,.7),0 1px 2px rgba(15,18,30,.04);white-space:nowrap;overflow:hidden}
.thinking-slider .ctl-caption{flex:0 0 auto;padding-right:6px;white-space:nowrap}
.thinking-slider:focus-within{border-color:var(--primary);box-shadow:0 0 0 3px var(--primary-weak)}
/* 轨道是一枚嵌进面板的胶囊槽：上沿暗、下沿亮，读起来有厚度。 */
.slider-track{position:relative;display:flex;align-items:center;width:86px;height:22px;flex:0 0 auto}
.slider-rail{position:absolute;inset:0;border-radius:999px;
  background:linear-gradient(180deg,rgba(15,18,30,.17),rgba(15,18,30,.07) 46%,rgba(15,18,30,.11));
  box-shadow:inset 0 1px 2px rgba(15,18,30,.32),inset 0 -1px 0 rgba(255,255,255,.9),0 1px 0 rgba(255,255,255,.8);
  overflow:hidden}
/* 充能段：左暗右亮，整段自带主色辉光，末端最亮形成「能量推到头」的观感。 */
.slider-fill{display:block;height:100%;border-radius:999px;
  background:linear-gradient(90deg,rgba(var(--primary-rgb),.55) 0%,var(--primary) 58%,var(--bubble-mine-hi,var(--primary)) 100%);
  box-shadow:0 0 10px rgba(var(--primary-rgb),.75),inset 0 1px 0 rgba(255,255,255,.55),inset 0 -1px 0 rgba(0,0,0,.14);
  transition:width 180ms cubic-bezier(.22,1.2,.36,1)}
/* 刻度是「刻痕」不是「白条」：未点亮处暗刻，点亮处只比填充略透一点光，
   这样看起来是同一块材质被划线，而不是白杠把轨道切断。 */
.slider-tick{position:absolute;top:50%;width:1px;height:8px;margin:-4px 0 0 -.5px;border-radius:999px;
  background:rgba(15,18,30,.22);pointer-events:none;transition:background 180ms ease}
.slider-tick.passed{background:rgba(255,255,255,.34)}
.slider-tick.current{height:12px;margin-top:-6px;width:1.5px;background:rgba(255,255,255,.92);box-shadow:0 0 5px rgba(255,255,255,.75)}
.slider-input{position:absolute;inset:0;width:100%;height:100%;margin:0;background:transparent;cursor:pointer;appearance:none;-webkit-appearance:none}
.slider-input:disabled{cursor:default;opacity:.6}
.slider-input[aria-busy='true']{cursor:progress}
.slider-input[aria-busy='true']::-webkit-slider-thumb{opacity:.75}
.slider-input::-webkit-slider-runnable-track{height:100%;background:transparent}
/* 旋钮是一颗玻璃球：左上高光 + 主色芯 + 三层外发光，压在槽上有实体感。 */
.slider-input::-webkit-slider-thumb{appearance:none;-webkit-appearance:none;width:16px;height:16px;margin-top:3px;border-radius:50%;
  background:radial-gradient(circle at 32% 26%,#fff 0%,rgba(255,255,255,.95) 16%,rgba(var(--primary-rgb),.98) 50%,var(--primary) 100%);
  box-shadow:0 0 0 1.5px rgba(255,255,255,.96),0 0 0 3.5px rgba(var(--primary-rgb),.24),0 0 13px rgba(var(--primary-rgb),.65),0 1px 3px rgba(15,18,30,.34);
  cursor:pointer;transition:box-shadow 180ms ease,transform 180ms cubic-bezier(.22,1.2,.36,1)}
.slider-input:hover::-webkit-slider-thumb{box-shadow:0 0 0 1.5px #fff,0 0 0 5px rgba(var(--primary-rgb),.3),0 0 18px rgba(var(--primary-rgb),.8),0 1px 4px rgba(15,18,30,.38)}
.slider-input:active::-webkit-slider-thumb{transform:scale(1.1)}
.slider-input:focus-visible::-webkit-slider-thumb{box-shadow:0 0 0 1.5px #fff,0 0 0 5px rgba(var(--primary-rgb),.42),0 0 16px rgba(var(--primary-rgb),.7)}
.slider-value{min-width:34px;flex:0 0 auto;font-size:10px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-variant-numeric:tabular-nums;letter-spacing:.02em;background:linear-gradient(90deg,var(--text-2),var(--primary));-webkit-background-clip:text;background-clip:text;color:transparent}
@media(prefers-reduced-motion:reduce){.slider-fill,.slider-tick,.slider-value{transition:none}.slider-input:active::-webkit-slider-thumb{transform:none}}
.picker-menu{position:absolute;left:0;bottom:calc(100% + 8px);z-index:30;overflow:hidden;border:1px solid var(--line);border-radius:12px;background:var(--bg-window);box-shadow:var(--shadow-float);animation:picker-in 120ms ease-out}
.model-menu{width:min(340px,calc(100vw - 96px))}
.picker-search{display:flex;align-items:center;gap:7px;padding:8px 10px;border-bottom:1px solid var(--line);color:var(--text-3)}
.picker-search input{width:100%;min-width:0;height:26px;padding:0;border:0;background:transparent;color:var(--text-1);font:inherit;font-size:var(--xs);outline:none}
.picker-search input::placeholder{color:var(--text-placeholder)}
.picker-search input::-webkit-search-cancel-button{display:none}
.picker-list{max-height:280px;overflow-y:auto;padding:4px;scrollbar-width:thin;scrollbar-color:var(--line) transparent}
.picker-list::-webkit-scrollbar{width:6px}
.picker-list::-webkit-scrollbar-thumb{border-radius:6px;background:var(--line)}
.picker-option{display:flex;align-items:center;justify-content:space-between;gap:10px;width:100%;min-width:0;padding:8px;border:0;border-radius:8px;background:none;color:var(--text-1);text-align:left;cursor:pointer}
.picker-option.active{background:var(--surface-hover)}
.picker-option.selected{background:var(--surface-selected)}
.picker-option .pantry-icon{flex:0 0 auto;color:var(--primary)}
.picker-option-text{display:flex;flex-direction:column;gap:2px;min-width:0}
.picker-option-text strong{overflow:hidden;white-space:nowrap;text-overflow:ellipsis;font-size:var(--xs);font-weight:500;line-height:1.4}
.picker-option-text small{overflow:hidden;white-space:nowrap;text-overflow:ellipsis;color:var(--text-3);font-size:11px;line-height:1.35}
.picker-empty{margin:0;padding:14px 10px;color:var(--text-3);font-size:var(--xs);text-align:center}
@keyframes picker-in{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:translateY(0)}}
.composer-bar .send-btn{margin-left:auto}
.send-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;flex-shrink:0;height:30px;padding:0 12px;border:0;border-radius:var(--r);background:var(--primary);color:var(--on-primary);font-size:var(--xs);cursor:pointer;transition:background 150ms ease,transform 90ms ease-out}
.send-btn:hover:not(:disabled){background:var(--primary-hover)}
.send-btn:active:not(:disabled){transform:scale(.98)}
.send-btn:disabled{opacity:.45;cursor:default}
.send-btn.stop{border:1px solid var(--line);background:none;color:var(--text-2)}
.send-btn.stop:hover:not(:disabled){background:var(--surface-hover);color:var(--text-1)}
.router-panel{position:absolute;top:58px;right:14px;z-index:10;display:flex;flex-direction:column;gap:10px;width:360px;max-width:calc(100% - 28px);max-height:calc(100% - 76px);overflow-y:auto;padding:14px;border:1px solid var(--line);border-radius:var(--radius-panel);background:var(--bg-window);box-shadow:var(--shadow-float);scrollbar-width:thin;scrollbar-color:var(--line) transparent}
.router-head{display:flex;align-items:center;justify-content:space-between;font-size:var(--sm);font-weight:600}
.radio{display:flex;align-items:center;gap:6px;font-size:var(--xs);color:var(--text-2);cursor:pointer}
.radio input{accent-color:var(--primary)}
.runtime-line{display:flex;align-items:center;gap:8px;padding:8px 9px;border:1px solid var(--line);border-radius:8px;background:var(--bg-list)}
.runtime-line>i{width:6px;height:6px;flex-shrink:0;border-radius:50%;background:var(--online)}
.runtime-line.missing{border-color:var(--away);background:var(--bg-list)}
.runtime-line.missing>i{background:var(--away)}
.runtime-copy{display:flex;flex-direction:column;gap:2px;min-width:0}
.runtime-copy strong{font-size:var(--xs);font-weight:600;color:var(--text-1)}
.runtime-copy small{overflow:hidden;white-space:nowrap;text-overflow:ellipsis;color:var(--text-3);font-size:11px}
.runtime-line .ghost-btn{margin-left:auto;height:26px;padding-inline:8px}
.scan-block{display:flex;flex-direction:column;gap:6px;padding-bottom:8px;border-bottom:1px solid var(--line)}
.scan-btn{justify-content:center;width:100%}
.scan-hint{margin:0;color:var(--text-3);font-size:11px;line-height:1.45}
.suggestions{display:flex;flex-direction:column;gap:4px;max-height:160px;overflow-y:auto}
.suggestion{display:flex;align-items:center;justify-content:space-between;gap:8px;width:100%;padding:7px 8px;border:1px solid var(--line);border-radius:7px;background:var(--bg-input);color:var(--text-1);text-align:left;cursor:pointer}
.suggestion:hover{background:var(--surface-hover);border-color:var(--line-strong,var(--line))}
.suggestion-copy{display:flex;flex-direction:column;gap:1px;min-width:0}
.suggestion-copy strong,.suggestion-copy small{overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.suggestion-copy strong{font-size:var(--xs);font-weight:500}
.suggestion-copy small{color:var(--text-3);font-size:11px}
.mode-list{display:flex;flex-direction:column;gap:6px;padding:2px 0}
.field{display:flex;flex-direction:column;gap:4px;font-size:var(--xs);color:var(--text-3)}
.field .ctl{display:block;width:100%;margin-top:0}
.field .radio{font-size:var(--xs);color:var(--text-2)}
.protocol-row{display:flex;flex-wrap:wrap;gap:10px;margin-top:3px}
.models-input{min-height:68px;padding:7px 8px;resize:vertical;line-height:1.45;font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:11px}
.form-error{font-size:var(--xs);color:var(--danger);overflow-wrap:anywhere}
.primary-btn{width:100%;height:32px;border:0;border-radius:var(--r);background:var(--primary);color:var(--on-primary);font-size:var(--xs);cursor:pointer}
.primary-btn:hover:not(:disabled){background:var(--primary-hover)}
.primary-btn:disabled{opacity:.5;cursor:default}
.form-error{font-size:var(--xs);color:var(--danger);overflow-wrap:anywhere}
.primary-btn{width:100%;height:30px;border:0;border-radius:var(--r);background:var(--primary);color:var(--on-primary);font-size:var(--xs);cursor:pointer}
.primary-btn:hover:not(:disabled){background:var(--primary-hover)}
.primary-btn:disabled{opacity:.5;cursor:default}
@keyframes pi-entry-in{from{opacity:0;transform:translateY(3px)}to{opacity:1;transform:translateY(0)}}
.entry-assistant.is-streaming{position:relative}
.entry-assistant.is-streaming::after{content:'';display:inline-block;width:6px;height:1em;margin-left:2px;vertical-align:-2px;border-radius:1px;background:var(--primary);animation:pi-caret 900ms steps(1) infinite}
@keyframes pi-caret{50%{opacity:0}}
@media(max-width:700px){.projects{flex-basis:160px}.ws-head{gap:8px;padding-inline:14px}.transcript{padding:18px 16px}.composer{padding-inline:14px}.model-trigger{width:min(200px,34vw)}}

/* 三栏工作台：左侧项目，中间执行时间线，右侧真实详情。 */
.pi-pane{background:var(--bg-window);padding-top:32px;--primary:#2f6f5e;--primary-hover:#275c4e;--primary-weak:rgba(47,111,94,.10);--primary-rgb:47,111,94;--on-primary:#fff;--surface-selected:rgba(47,111,94,.09);--success:#2f8a68;--font-xs:12px;--font-sm:13px;--font-md:14px}
.projects{flex:0 0 232px;min-width:0;background:var(--bg-list);border-right:1px solid var(--line);transition:flex-basis 160ms ease}
.projects.collapsed{flex-basis:56px}
.pi-brand{display:flex;align-items:center;gap:9px;min-height:58px;padding:12px 12px 10px 14px;border-bottom:1px solid var(--line)}
.pi-brand-mark{display:grid;place-items:center;width:30px;height:30px;flex:0 0 30px;border-radius:9px;background:var(--primary);color:var(--on-primary);font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:12px;font-weight:800;letter-spacing:-1px;box-shadow:0 1px 2px rgba(0,0,0,.12)}
.pi-brand-copy{display:flex;flex:1;flex-direction:column;gap:1px;min-width:0}
.pi-brand-copy strong{color:var(--text-1);font-size:13px;font-weight:700;letter-spacing:-.01em}
.pi-brand-copy small{color:var(--text-3);font-size:10px}
.brand-collapse{flex:0 0 28px;width:28px;height:28px}
.side-search{display:flex;align-items:center;gap:6px;margin:10px 9px 8px;padding:0 8px;height:32px;border:1px solid transparent;border-radius:8px;background:var(--bg-window);color:var(--text-3);transition:border-color 150ms ease,box-shadow 150ms ease}
.side-search:focus-within{border-color:var(--primary);box-shadow:0 0 0 2px var(--primary-weak)}
.side-search input{width:100%;min-width:0;height:30px;border:0;background:transparent;color:var(--text-1);font:inherit;font-size:11px;outline:none}
.side-search input::placeholder{color:var(--text-placeholder)}
.side-search input::-webkit-search-cancel-button{display:none}
.side-search-clear{display:grid;place-items:center;width:20px;height:20px;padding:0;border:0;border-radius:5px;background:transparent;color:var(--text-3);cursor:pointer}
.side-search-clear:hover{background:var(--surface-hover);color:var(--text-1)}
.side-section{display:flex;align-items:center;justify-content:space-between;min-height:29px;padding:5px 13px 3px;color:var(--text-3);font-size:10px;font-weight:650;letter-spacing:.04em;text-transform:uppercase}
.side-section .mini{width:24px;height:24px}
.session-section{margin-top:5px;border-top:1px solid var(--line);padding-top:8px}
.project-list{flex:0 1 39%;min-height:76px;overflow-y:auto;padding:1px 7px 5px;scrollbar-width:thin;scrollbar-color:var(--line) transparent}
.project-row{position:relative;display:flex;align-items:center;min-width:0;border-radius:8px;margin-bottom:2px}
.project-main{display:flex;align-items:center;gap:8px;width:100%;min-width:0;padding:7px 7px;border:0;border-radius:8px;background:transparent;color:var(--text-2);text-align:left;cursor:pointer;transition:background 140ms ease,color 140ms ease}
.project-main:hover:enabled,.project-row.active .project-main{background:var(--surface-selected);color:var(--text-1)}
.project-row.active .project-main{box-shadow:inset 2px 0 0 var(--primary)}
.project-mark{display:grid;place-items:center;width:22px;height:22px;flex:0 0 22px;border-radius:6px;background:var(--primary-weak);color:var(--primary);font-size:10px;font-weight:700}
.project-copy{display:flex;flex:1;flex-direction:column;gap:1px;min-width:0}
.p-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12px;font-weight:600}
.p-path{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--text-3);font-size:10px;line-height:1.35}
.active-dot{width:5px;height:5px;flex:0 0 5px;border-radius:50%;background:var(--primary)}
.project-actions{position:absolute;right:4px;top:50%;display:none;align-items:center;gap:1px;padding-left:12px;transform:translateY(-50%);background:linear-gradient(90deg,transparent,var(--surface-selected) 40%)}
.project-row:hover .project-actions,.project-row:focus-within .project-actions{display:flex}
.project-action{display:grid;place-items:center;width:22px;height:22px;padding:0;border:0;border-radius:5px;background:transparent;color:var(--text-3);cursor:pointer}
.project-action:hover{background:var(--bg-window);color:var(--text-1)}
.project-action.danger:hover{color:var(--danger)}
.project-action:disabled{opacity:.4;cursor:default}
.project-rename{position:absolute;inset:3px 5px;display:flex;align-items:center;background:var(--bg-window);border:1px solid var(--primary);border-radius:6px;box-shadow:0 0 0 2px var(--primary-weak)}
.project-rename input{width:100%;height:26px;padding:0 7px;border:0;background:transparent;color:var(--text-1);font:inherit;font-size:11px;outline:none}
.side-empty{padding:5px 14px 10px;color:var(--text-3);font-size:10px;line-height:1.6}
.side-empty p{margin:0 0 2px}
.session-list{flex:1;min-height:80px;overflow-y:auto;padding:0 7px 7px;scrollbar-width:thin;scrollbar-color:var(--line) transparent}
.session-row{display:flex;align-items:center;gap:7px;width:100%;min-width:0;padding:6px 7px;border:0;border-radius:7px;background:transparent;color:var(--text-2);text-align:left;cursor:pointer}
.session-row:hover:enabled{background:var(--surface-hover);color:var(--text-1)}
.session-row.active{background:var(--primary-weak);color:var(--text-1)}
.session-row:disabled{opacity:.65;cursor:default}
.session-mark{width:5px;height:5px;flex:0 0 5px;border-radius:50%;background:var(--line-strong,var(--text-3))}
.session-row.active .session-mark{background:var(--primary)}
.session-copy{display:flex;flex-direction:column;gap:1px;min-width:0}
.session-title{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11px;font-weight:500}
.session-meta{color:var(--text-3);font-size:9px}
.side-empty-line{margin:0;padding:7px 8px;color:var(--text-3);font-size:10px;line-height:1.5}
.side-foot{display:flex;align-items:center;gap:5px;min-height:44px;padding:7px 10px;border-top:1px solid var(--line);margin-top:auto}
.side-foot-btn{display:inline-flex;align-items:center;gap:7px;flex:1;height:30px;padding:0 7px;border:0;border-radius:7px;background:transparent;color:var(--text-2);font:inherit;font-size:10px;text-align:left;cursor:pointer}
.side-foot-btn:hover{background:var(--surface-hover);color:var(--text-1)}
.side-foot-note{color:var(--text-3);font-size:9px;white-space:nowrap}
.collapsed-tools{display:flex;flex-direction:column;align-items:center;gap:6px;padding-top:12px}
.collapsed-tools .icon-btn{width:34px;height:34px}
.workspace{background:var(--bg-window)}
.inspector-slot{flex:0 0 292px;min-width:0;min-height:0;overflow:hidden;border-left:1px solid var(--line);background:var(--bg-window)}
.ws-head{min-height:58px;padding:9px 16px 9px 18px;gap:14px;background:var(--bg-window)}
.ws-head-main{display:flex;align-items:center;gap:7px;flex:1;min-width:0}
.ws-title{gap:1px}
.ws-name{font-size:14px;font-weight:700;letter-spacing:-.01em}
.ws-path{font-size:10px;color:var(--text-3)}
.ws-actions{display:flex;align-items:center;gap:3px;flex:0 0 auto}
.ws-actions .icon-btn.active{background:var(--primary-weak);color:var(--primary)}
.new-session-btn{height:28px;padding:0 9px;border-color:transparent;background:var(--bg-list);color:var(--text-2);font-size:10px}
.new-session-btn:hover:not(:disabled){background:var(--surface-hover);border-color:var(--line);color:var(--text-1)}
.status{display:inline-flex;align-items:center;gap:5px;max-width:150px;padding:3px 7px;border-radius:99px;background:var(--bg-list);color:var(--text-3);font-size:9px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.status small{font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:9px;color:var(--text-3)}
.status i{width:5px;height:5px}
.status.running{background:var(--primary-weak);color:var(--primary)}
.status.running i{background:var(--primary);animation:activity-pulse 1.2s ease-in-out infinite}
.status.error{background:var(--danger-weak);color:var(--danger)}
.status.error i{background:var(--danger)}
.status.idle{color:var(--text-3)}
.status.idle i{background:var(--online)}
.session-search{display:flex;align-items:center;gap:8px;min-height:38px;padding:5px 18px;border-bottom:1px solid var(--line);background:var(--bg-window);color:var(--text-3)}
.session-search input{flex:1;min-width:0;height:27px;border:0;background:transparent;color:var(--text-1);font:inherit;font-size:11px;outline:none}
.session-search input::placeholder{color:var(--text-placeholder)}
.session-search input::-webkit-search-cancel-button{display:none}
.search-count{flex:0 0 auto;color:var(--text-3);font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:9px}
.search-empty{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:7px;min-height:150px;color:var(--text-3);font-size:11px}
.search-empty button{border:0;background:none;color:var(--primary);font:inherit;font-size:10px;cursor:pointer}
.transcript{padding:20px 24px 18px;gap:12px;background:var(--bg-window)}
.report-slot{flex:0 0 auto;padding:8px 24px 0;background:var(--bg-window)}
.report-slot .run-report{margin:0 auto;max-width:100%;width:100%}
.transcript>*{flex-shrink:0}
.transcript>.pi-tool-card,.transcript>.thinking-card{content-visibility:auto;contain-intrinsic-size:auto 56px}
.welcome{gap:9px;color:var(--text-3)}
.welcome-mark{display:grid;place-items:center;width:42px;height:42px;border-radius:12px;background:var(--primary-weak);color:var(--primary);font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:15px;font-weight:800}
.welcome h2{color:var(--text-1);font-size:15px}
.welcome p{font-size:11px}
.welcome .hint{color:var(--text-3);font-size:10px}
.entry-user{display:flex;flex-direction:column;align-items:flex-end;gap:3px;max-width:min(78%,650px);align-self:flex-end;padding:9px 13px;border:1px solid var(--primary-border);border-radius:13px 13px 4px 13px;background:linear-gradient(180deg,var(--bg-window),var(--primary-weak));color:var(--text-1);font-size:12.5px;line-height:1.6;white-space:pre-wrap;overflow-wrap:anywhere;box-shadow:inset 0 1px 0 rgba(255,255,255,.7),0 1px 3px rgba(15,18,30,.06)}
.entry-user-text{white-space:pre-wrap}
.entry-images{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:5px;max-width:100%}
.entry-images img{display:block;max-width:220px;max-height:160px;border-radius:7px;border:1px solid var(--line);object-fit:cover}
.entry-append-tag{align-self:flex-start;padding:0 5px;border-radius:99px;background:var(--bg-window);color:var(--primary);font-size:9px;line-height:16px}
.entry-assistant{max-width:100%;font-size:13.5px;line-height:1.75;position:relative;padding-left:14px;border-left:2px solid var(--line)}
/* 悬停时强调条亮起主色，提示「这一整段是一轮回复」。 */
.entry-assistant:hover{border-left-color:var(--primary-border)}
.entry-assistant :deep(p){line-height:1.75;margin-bottom:12px}
.thinking-card{max-width:100%}
.entry-notice{padding:7px 9px;border-radius:7px;font-size:11px}
.thinking-card{border-radius:8px;background:var(--bg-list);box-shadow:none}
.thinking-card.running{background:var(--primary-weak)}
.thinking-head{padding:6px 8px}
.thinking-title{font-size:11px;font-weight:600}
.thinking-body{font-size:10px;line-height:1.55;max-height:220px;padding:7px 9px}
.thinking-pulse{width:16px;height:16px;flex-basis:16px;border-radius:5px}
.thinking-pulse::after{inset:4px}
.tool-duration,.tool-toggle{font-size:9px}
.back-to-bottom{position:absolute;left:50%;bottom:184px;z-index:6;display:inline-flex;align-items:center;gap:4px;height:26px;padding:0 9px;border:1px solid var(--line);border-radius:99px;background:var(--bg-window);color:var(--text-2);font:inherit;font-size:9px;cursor:pointer;box-shadow:var(--shadow-soft);transform:translateX(-50%);animation:pi-entry-in 140ms ease-out}
.back-to-bottom:hover{background:var(--surface-hover);color:var(--text-1);border-color:var(--line-strong,var(--line))}
.back-to-bottom i{width:5px;height:5px;border-radius:50%;background:var(--primary);animation:activity-pulse 1.2s ease-in-out infinite}
.composer-resizer{position:relative;z-index:4;flex:0 0 9px;min-height:9px;cursor:ns-resize;touch-action:none;background:var(--bg-window)}
.composer-resizer::after{content:'';position:absolute;left:50%;top:4px;width:42px;height:2px;border-radius:2px;background:var(--line);transform:translateX(-50%);transition:background 140ms ease,width 140ms ease}
.composer-resizer:hover::after,.composer-resizer:active::after{width:64px;background:var(--primary)}
.composer{position:relative;z-index:20;padding:7px 18px 13px;border-top:0;background:var(--bg-window);box-sizing:border-box}
.composer.resized{padding-top:7px}
.composer.resized .composer-card{height:100%}
.composer.resized .composer-input-row{flex:1;min-height:0;display:flex}
.composer.resized textarea{height:100%;max-height:none}
.composer-card{display:flex;flex-direction:column;min-height:0;overflow:visible;border:0;border-radius:11px;background:var(--bg-window);box-shadow:0 1px 2px rgba(17,24,28,.04),0 8px 24px rgba(17,24,28,.035)}
.composer-card:focus-within{box-shadow:0 1px 2px rgba(17,24,28,.04),0 8px 24px rgba(17,24,28,.05)}
.composer-input-row{padding:0}
.composer textarea{display:block;width:100%;min-height:46px;max-height:180px;padding:10px 12px 5px;border:0;background:transparent;color:var(--text-1);font:inherit;font-size:13px;line-height:1.6;resize:none;outline:none;overflow-y:auto}
.composer textarea::placeholder{color:var(--text-placeholder)}
.pending-images{display:flex;align-items:center;gap:6px;flex-wrap:wrap;padding:9px 10px 0}
.pending-image{position:relative;width:52px;height:52px;flex:0 0 52px;border:1px solid var(--line);border-radius:7px;overflow:hidden;background:var(--bg-list)}
.pending-image img{display:block;width:100%;height:100%;object-fit:cover}
.pending-image button{position:absolute;top:2px;right:2px;display:grid;place-items:center;width:17px;height:17px;padding:0;border:0;border-radius:50%;background:rgba(22,28,25,.72);color:#fff;cursor:pointer}
.pending-image button:hover{background:var(--danger)}
.composer-bar{display:flex;align-items:center;gap:5px;min-width:0;padding:6px 8px;border-top:0;background:var(--bg-list)}
.attach-group{display:flex;align-items:center;gap:1px;flex:0 0 auto;padding:1px;border-radius:7px;background:var(--bg-window)}
.attach-btn{flex:0 0 27px;width:27px;height:27px;border-radius:6px;color:var(--text-3)}
.bar-divider{width:1px;height:16px;flex:0 0 1px;background:var(--line);margin:0 1px}
.attach-btn:hover:enabled{background:var(--bg-window);color:var(--text-1)}
.composer-spacer{flex:1;min-width:2px}
.context-inline{display:inline-flex;align-items:center;gap:5px;flex:0 0 auto;min-width:0;color:var(--text-3);font-size:9px;white-space:nowrap}
.context-inline .context-label{flex:0 0 auto;color:var(--text-3);font-size:9px}
.context-inline strong{color:var(--text-2);font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:9px;font-weight:600;font-variant-numeric:tabular-nums}
.context-inline .context-percent{flex:0 0 auto;color:var(--primary);font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:9px;font-weight:650;font-variant-numeric:tabular-nums}
.usage-picker{position:relative;flex:0 0 auto;min-width:0}
.usage-picker .context-inline{padding:2px 6px;border:1px solid transparent;border-radius:var(--radius-pill);background:transparent;color:var(--text-3);font:inherit;font-size:9px;cursor:pointer}
.usage-picker .context-inline:hover:enabled{border-color:var(--line);background:var(--bg-list)}
.usage-picker .context-inline:disabled{cursor:default;opacity:.7}
.usage-card{position:absolute;right:0;bottom:calc(100% + 6px);z-index:40;width:236px;padding:10px;border:1px solid var(--line);border-radius:var(--radius-panel);background:var(--bg-window);box-shadow:var(--shadow-float)}
.usage-bar{display:flex;gap:2px;height:6px;margin-bottom:9px;border-radius:3px;overflow:hidden;background:var(--bg-list)}
.usage-bar .seg{flex:0 1 auto;min-width:0;border-radius:2px}
.usage-bar .seg.free{flex:1 1 auto;background:var(--line)}
.usage-bar .seg.input,.usage-rows .dot.input{background:var(--primary)}
.usage-bar .seg.output,.usage-rows .dot.output{background:var(--online)}
.usage-bar .seg.cache,.usage-rows .dot.cache{background:var(--away,#e8a13c)}
.usage-bar .seg.write,.usage-rows .dot.write{background:var(--text-3)}
.usage-rows{display:flex;flex-direction:column;gap:5px;margin:0}
.usage-row{display:flex;align-items:baseline;justify-content:space-between;gap:8px}
.usage-row dt{display:inline-flex;align-items:center;gap:6px;color:var(--text-3);font-size:10px}
.usage-row dd{margin:0;color:var(--text-1);font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:10px;font-weight:600;font-variant-numeric:tabular-nums}
.usage-rows .dot{width:6px;height:6px;flex:0 0 6px;border-radius:50%}
.usage-hit{margin-left:4px;color:var(--online);font-size:9px;font-weight:600}
.usage-foot{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:8px;padding-top:7px;border-top:1px solid var(--line);color:var(--text-3);font-size:10px}
.usage-cost{color:var(--text-2);font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-weight:600;font-variant-numeric:tabular-nums}
@media(prefers-reduced-motion:no-preference){.usage-card{animation:usage-card-in 140ms cubic-bezier(.22,1.2,.36,1)}}
@keyframes usage-card-in{from{opacity:0;transform:translateY(3px)}to{opacity:1;transform:none}}
.composer-bar .ctl{display:inline-flex;align-items:center;gap:5px;height:28px;min-width:0;padding:0 8px;border:1px solid var(--line);border-radius:7px;background:var(--bg-window);color:var(--text-2);font-size:11px;box-shadow:0 1px 1px rgba(0,0,0,.02);transition:background 140ms ease,color 140ms ease,border-color 140ms ease}
.composer-bar .ctl:hover:enabled{border-color:var(--line-strong,var(--line));background:var(--bg-window);color:var(--text-1)}
.composer-bar .ctl:disabled{opacity:.6;cursor:default}
.composer-bar .ctl .pantry-icon{color:var(--text-3)}
.ctl-caption{flex:0 0 auto;padding-right:5px;border-right:1px solid var(--line);color:var(--text-3);font-size:9px;font-weight:650;letter-spacing:.03em}
.composer-bar .picker-trigger{padding:0 7px}
.model-trigger{width:min(220px,32vw);max-width:220px}
.composer-bar .send-btn{height:29px;min-width:62px;padding:0 13px;font-size:11px}
.send-btn.append{border:1px solid var(--primary-border);background:var(--primary-weak);color:var(--primary)}
.send-btn.append:hover:not(:disabled){border-color:var(--primary);background:var(--primary-weak)}
.send-btn.stop{border:1px solid var(--line);background:var(--bg-window);color:var(--text-2)}
.append-mode{display:inline-flex;align-items:center;flex:0 0 auto;padding:2px;border:1px solid var(--line);border-radius:6px;background:var(--bg-window)}
.append-mode button{height:20px;padding:0 5px;border:0;border-radius:4px;background:transparent;color:var(--text-3);font:inherit;font-size:9px;cursor:pointer}
.append-mode button.active{background:var(--bg-list);color:var(--text-1)}
.task-strip{display:flex;align-items:center;gap:10px;min-width:0;padding:5px 10px 7px;border-top:1px solid var(--line);background:var(--bg-window);color:var(--text-3);font-size:10px}
.task-activity{display:inline-flex;align-items:center;gap:5px;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--primary);font-weight:600}
.task-activity strong{font-weight:600}
.task-elapsed{flex:0 0 auto;font-family:ui-monospace,SFMono-Regular,Consolas,monospace;color:var(--text-3);font-variant-numeric:tabular-nums}
.task-queue{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--text-3)}
.task-cost{flex:0 0 auto;margin-left:auto;font-family:ui-monospace,SFMono-Regular,Consolas,monospace;color:var(--online)}
.context-meter{padding:4px 10px 6px;font-size:9px;background:var(--bg-window)}
.context-dots i{max-width:5px;height:2px}
.pi-modal-backdrop{position:fixed;inset:0;z-index:80;display:grid;place-items:center;background:rgba(20,30,25,.22);backdrop-filter:none}
.pi-confirm{width:min(390px,calc(100vw - 40px));padding:17px 18px 14px;border:1px solid var(--line);border-radius:12px;background:var(--bg-window);box-shadow:var(--shadow-float)}
.pi-confirm h3{margin:0 0 7px;color:var(--text-1);font-size:14px;font-weight:650}
.pi-confirm p{margin:0 0 9px;color:var(--text-2);font-size:11px;line-height:1.6}
.pi-confirm code{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding:6px 8px;border-radius:6px;background:var(--bg-list);color:var(--text-3);font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:10px}
.pi-confirm-actions{display:flex;justify-content:flex-end;gap:6px;margin-top:14px}
.danger-btn{height:30px;padding:0 12px;border:0;border-radius:var(--r);background:var(--danger);color:#fff;font-size:var(--xs);cursor:pointer}
.danger-btn:hover{filter:brightness(.95)}
.primary-btn.compact{width:auto;padding:0 14px}
@media(max-width:1180px){.projects:not(.collapsed){flex-basis:208px}.composer-usage{display:none}.status{max-width:110px}}
@media(max-width:1100px){.inspector-slot{display:none}}
@media(max-width:1080px){.slider-track{width:66px}}
@media(max-width:960px){.slider-track{width:54px}.thinking-slider{gap:6px;padding:0 8px 0 6px}}
@media(max-width:900px){.projects:not(.collapsed){flex-basis:200px}.ws-head .ws-path{display:none}.composer-bar .thinking-slider{display:none}.task-queue{display:none}}
@media(prefers-reduced-motion:reduce){.projects,.entry-user,.back-to-bottom{transition:none;animation:none}}
</style>

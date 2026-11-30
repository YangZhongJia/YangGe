// Pi 工具事件的纯展示模型。这里只做分类、摘要和计数，不理解或改写 Agent 行为。

export type PiToolKind = 'bash' | 'python' | 'file' | 'network' | 'search' | 'other'
export type PiToolState = 'running' | 'done' | 'error' | 'cancelled'

export interface PiToolLike {
  id: number
  toolName: string
  args: string
  result?: string
  state: PiToolState
  durationMs?: number
  startedAt?: number
}

export interface PiToolStats {
  total: number
  success: number
  failed: number
  running: number
  cancelled: number
  byKind: Record<PiToolKind, number>
}

export interface PiErrorSummary {
  toolId: number
  toolName: string
  summary: string
}

const KIND_ORDER: PiToolKind[] = ['bash', 'python', 'file', 'network', 'search', 'other']

export function toolKind(toolName: string): PiToolKind {
  const name = toolName.toLowerCase()
  if (name.includes('python') || name === 'py') return 'python'
  if (name.includes('bash') || name.includes('shell') || name.includes('command') || name.includes('exec')) {
    return 'bash'
  }
  if (name.includes('grep') || name.includes('search') || name.includes('glob') || name.includes('find')) {
    return 'search'
  }
  if (name.includes('web') || name.includes('fetch') || name.includes('http') || name.includes('curl') || name.includes('browser')) {
    return 'network'
  }
  if (
    name.includes('read') ||
    name.includes('write') ||
    name.includes('edit') ||
    name.includes('file') ||
    name.includes('patch') ||
    name.includes('mkdir')
  ) {
    return 'file'
  }
  return 'other'
}

export function codeLanguage(kind: PiToolKind): 'bash' | 'python' | 'json' | 'text' {
  if (kind === 'bash') return 'bash'
  if (kind === 'python') return 'python'
  if (kind === 'other') return 'json'
  return 'text'
}

function parseArgs(args: string): Record<string, unknown> | null {
  const text = args.trim()
  if (!text.startsWith('{')) return null
  try {
    const value: unknown = JSON.parse(text)
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null
  } catch {
    return null
  }
}

function firstString(record: Record<string, unknown>, keys: string[]): string {
  for (const key of keys) {
    const value = record[key]
    if (typeof value === 'string' && value.trim()) return value.trim()
  }
  return ''
}

/** 工具卡片的单行描述，只从真实参数里提取，不推测命令目的。 */
export function toolDescription(tool: Pick<PiToolLike, 'toolName' | 'args'>): string {
  const record = parseArgs(tool.args)
  if (record) {
    const value = firstString(record, ['command', 'file_path', 'path', 'query', 'pattern', 'url', 'description'])
    if (value) return value.split(/\r?\n/).find((line) => line.trim())?.trim() ?? value
  }
  const first = tool.args.split(/\r?\n/).find((line) => line.trim())?.trim()
  return first ?? ''
}

/** 失败摘要仅取原始日志，不做“原因推测”；优先取常见错误行。 */
export function summarizeToolError(result: string | undefined, maxChars = 260): string {
  const text = (result ?? '').replace(/\r\n?/g, '\n').trim()
  // 返回中文源串，由调用方经 tr() 翻译；本模块保持无副作用。
  if (!text) return '工具返回失败，但没有输出错误日志。'
  const lines = text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
  const technical = [...lines]
    .reverse()
    .find((line) =>
      /(?:error|exception|traceback|not found|permission denied|timed? ?out|exit(?:ed)? with code|command exited|失败|错误|异常|超时|拒绝)/i.test(line)
    )
  const generic = [...lines].reverse().find((line) => /(?:failed|failure|failure|失败)/i.test(line))
  const summary = (technical ?? generic ?? lines[0] ?? text).replace(/\s+/g, ' ')
  return summary.length > maxChars ? `${summary.slice(0, maxChars)}…` : summary
}

export function toolStats(tools: PiToolLike[]): PiToolStats {
  const byKind = Object.fromEntries(KIND_ORDER.map((kind) => [kind, 0])) as Record<PiToolKind, number>
  const stats: PiToolStats = { total: 0, success: 0, failed: 0, running: 0, cancelled: 0, byKind }
  for (const tool of tools) {
    stats.total += 1
    if (tool.state === 'done') stats.success += 1
    else if (tool.state === 'error') stats.failed += 1
    else if (tool.state === 'running') stats.running += 1
    else stats.cancelled += 1
    byKind[toolKind(tool.toolName)] += 1
  }
  return stats
}

/** 最近一次用户消息之后的事件才是“本次任务”；历史会话不允许把旧失败当本次异常。 */
export function currentTurnTools<T extends { kind: string }>(
  entries: T[],
  isTool: (entry: T) => entry is T & PiToolLike
): Array<T & PiToolLike> {
  let start = 0
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index] as { kind?: unknown; appendMode?: unknown }
    if (entry.kind === 'user' && !entry.appendMode) {
      start = index + 1
      break
    }
  }
  return entries.slice(start).filter(isTool)
}

/** 当前回合还没有工具时，保留最近一次真实工具执行的汇总，避免报告整块消失。 */
export function latestToolRun<T extends { kind: string }>(
  entries: T[],
  isTool: (entry: T) => entry is T & PiToolLike
): Array<T & PiToolLike> {
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index] as { kind?: unknown; appendMode?: unknown }
    if (entry.kind !== 'user' || entry.appendMode) continue
    const tools = entries.slice(index + 1).filter(isTool)
    if (tools.length > 0) return tools
  }
  return entries.filter(isTool)
}

export function primaryError(tools: PiToolLike[]): PiErrorSummary | null {
  const failed = [...tools].reverse().find((tool) => tool.state === 'error')
  if (!failed) return null
  return {
    toolId: failed.id,
    toolName: failed.toolName,
    summary: summarizeToolError(failed.result)
  }
}

export function formatDuration(ms: number | undefined): string {
  if (ms === undefined || !Number.isFinite(ms)) return ''
  if (ms < 1000) return `${Math.max(0, Math.round(ms))}ms`
  if (ms < 60_000) return `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)}s`
  const totalMinutes = Math.floor(ms / 60_000)
  if (totalMinutes < 60) {
    const seconds = Math.round((ms % 60_000) / 1000)
    return `${totalMinutes}m ${String(seconds).padStart(2, '0')}s`
  }
  const totalHours = Math.floor(totalMinutes / 60)
  if (totalHours < 24) return `${totalHours}h ${String(totalMinutes % 60).padStart(2, '0')}m`
  return `${Math.floor(totalHours / 24)}d ${String(totalHours % 24).padStart(2, '0')}h`
}

export function formatBytes(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '0 B'
  if (value < 1024) return `${Math.round(value)} B`
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`
  return `${(value / 1024 / 1024).toFixed(1)} MB`
}

/**
 * 相对时间返回「模板 + 参数」，由调用方交给 tr() 翻译。
 * 直接返回拼好的中文字符串会让英文界面漏翻。
 */
export interface RelativeTime {
  source: string
  params?: Record<string, number>
}

export function relativeTime(timestamp: number, now = Date.now()): RelativeTime | null {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return null
  const diff = Math.max(0, now - timestamp)
  if (diff < 60_000) return { source: '刚刚' }
  if (diff < 3_600_000) return { source: '{0} 分钟前', params: { 0: Math.floor(diff / 60_000) } }
  if (diff < 86_400_000) return { source: '{0} 小时前', params: { 0: Math.floor(diff / 3_600_000) } }
  if (diff < 7 * 86_400_000) return { source: '{0} 天前', params: { 0: Math.floor(diff / 86_400_000) } }
  return { source: new Date(timestamp).toLocaleDateString() }
}

/** 运行中工具优先展示，找不到时返回最后一个工具。 */
export function activeTool(tools: PiToolLike[]): PiToolLike | null {
  const running = [...tools].reverse().find((tool) => tool.state === 'running')
  return running ?? tools[tools.length - 1] ?? null
}

export const TOOL_KIND_ORDER = KIND_ORDER

/** 编辑类工具的参数里，旧/新文本可能用不同键名（各家 CLI 不统一）。 */
const OLD_TEXT_KEYS = ['old_string', 'oldText', 'old_str', 'old', 'before', 'search', 'from']
const NEW_TEXT_KEYS = ['new_string', 'newText', 'new_str', 'new', 'after', 'replace', 'to', 'content']

export interface ToolEditPreview {
  /** 被改动的文件路径；取不到时为空串。 */
  path: string
  oldText: string
  newText: string
}

/**
 * 取原文，只去掉结尾换行，不 trim 首行 —— 差异视图里缩进本身就是信息，
 * 用 firstString 会把第一行的缩进吃掉，让改动看起来比实际小。
 */
function rawText(record: Record<string, unknown>, keys: string[]): string {
  for (const key of keys) {
    const value = record[key]
    if (typeof value === 'string' && value.trim()) return value.replace(/\r\n/g, '\n').replace(/\n+$/, '')
  }
  return ''
}

/**
 * 从编辑类工具的参数里提取「旧文本 → 新文本」。
 * 只认成对的键：只有 old 没有 new 的命令（如 grep 的 pattern）不算编辑。
 * 取不到就返回 null，卡片照常显示原始参数，不做猜测。
 */
export function toolEditPreview(tool: Pick<PiToolLike, 'toolName' | 'args'>): ToolEditPreview | null {
  if (toolKind(tool.toolName) !== 'file') return null
  const record = parseArgs(tool.args)
  if (!record) return null
  const oldText = rawText(record, OLD_TEXT_KEYS)
  const newText = rawText(record, NEW_TEXT_KEYS)
  if (!oldText && !newText) return null
  // 纯新建文件：只有新内容，没有旧内容
  const path = firstString(record, ['file_path', 'path', 'file'])
  return { path, oldText, newText }
}

// 工具编辑差异的提取规则：渲染层与主进程共用，避免两份键名表漂移。
// 纯函数，无副作用、不依赖 i18n。

/** 编辑类工具的参数里，旧/新文本可能用不同键名（各家 CLI 不统一）。 */
const OLD_TEXT_KEYS = ['old_string', 'oldText', 'old_str', 'old', 'before', 'search', 'from']
const NEW_TEXT_KEYS = ['new_string', 'newText', 'new_str', 'new', 'after', 'replace', 'to', 'content']

export interface ToolEditPreview {
  /** 被改动的文件路径；取不到时为空串。 */
  path: string
  oldText: string
  newText: string
}

function firstString(record: Record<string, unknown>, keys: string[]): string {
  for (const key of keys) {
    const value = record[key]
    if (typeof value === 'string' && value.trim()) return value.trim()
  }
  return ''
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
 *
 * 必须在 args 被截断之前调用：截断串以 … 结尾，JSON.parse 会失败。
 */
export function extractToolEditPreview(toolName: string, args: unknown): ToolEditPreview | null {
  const record = toRecord(args)
  if (!record) return null
  // 非文件类工具不参与差异推断（bash 的 from/to 之类不是文本替换）。
  if (!isFileTool(toolName)) return null
  const oldText = rawText(record, OLD_TEXT_KEYS)
  const newText = rawText(record, NEW_TEXT_KEYS)
  if (!oldText && !newText) return null
  // 纯新建文件：只有新内容，没有旧内容。
  return { path: firstString(record, ['file_path', 'path', 'file']), oldText, newText }
}

function toRecord(args: unknown): Record<string, unknown> | null {
  if (args && typeof args === 'object' && !Array.isArray(args)) return args as Record<string, unknown>
  if (typeof args !== 'string') return null
  const text = args.trim()
  if (!text.startsWith('{')) return null
  try {
    const value: unknown = JSON.parse(text)
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null
  } catch {
    return null
  }
}

function isFileTool(toolName: string): boolean {
  const name = toolName.toLowerCase()
  return (
    name.includes('read') ||
    name.includes('write') ||
    name.includes('edit') ||
    name.includes('file') ||
    name.includes('patch') ||
    name.includes('mkdir')
  )
}

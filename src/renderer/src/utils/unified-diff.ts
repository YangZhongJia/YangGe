// 统一 diff（unified diff）解析：把 `git diff` 的纯文本拆成「文件 → 块 → 行」。
// 只做展示，不做补丁语义推导——应用补丁仍然由主进程按完整文本执行。
//
// 之前 AgentPane 直接把 patch 塞进 <pre>，用户看到的是几千行同色文本；
// 这里解析出文件边界与增删行，界面才能给行号、统计和着色。

export type DiffLineKind = 'context' | 'add' | 'del' | 'meta'

export interface DiffLine {
  kind: DiffLineKind
  /** 去掉首列标记后的正文；meta 行保留原样。 */
  text: string
  /** 该行在旧文件里的行号；新增行与 meta 行为 null。 */
  oldLine: number | null
  /** 该行在新文件里的行号；删除行与 meta 行为 null。 */
  newLine: number | null
}

export interface DiffHunk {
  /** 原始 @@ 头，保留给「跳到某块」和复制用。 */
  header: string
  /** @@ 之后的可选函数上下文（git 会写所在函数名）。 */
  section: string
  oldStart: number
  oldCount: number
  newStart: number
  newCount: number
  lines: DiffLine[]
}

export interface DiffFile {
  /** 新路径；删除文件时回退到旧路径。 */
  path: string
  oldPath: string | null
  newPath: string | null
  /** 新增 / 删除 / 重命名 / 二进制，供标题右侧显示徽标。 */
  status: 'added' | 'deleted' | 'renamed' | 'modified' | 'binary'
  additions: number
  deletions: number
  hunks: DiffHunk[]
  /** 二进制或 GIT binary patch：没有可展示的行。 */
  binary: boolean
}

export interface ParsedDiff {
  files: DiffFile[]
  additions: number
  deletions: number
}

const HUNK_RE = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@ ?(.*)$/

function stripPrefix(path: string): string {
  // git 用 a/、b/ 前缀；/dev/null 表示新增或删除。
  if (path === '/dev/null') return path
  return path.replace(/^[ab]\//, '')
}

function fileNameFromGitHeader(rest: string): string | null {
  // diff --git a/x b/y（路径可能含空格，取 b/ 之后作为新路径）
  const match = rest.match(/^a\/(.+?) b\/(.+)$/)
  if (match) return match[2]
  return null
}

/**
 * 解析补丁文本。容错优先：认不出的行按 meta 保留，绝不丢内容——
 * 界面少一层颜色可以接受，少一段补丁会误导用户以为没改。
 */
export function parseUnifiedDiff(patch: string): ParsedDiff {
  const files: DiffFile[] = []
  let current: DiffFile | null = null
  let hunk: DiffHunk | null = null
  let oldLine = 0
  let newLine = 0
  let sawHunkInFile = false

  const push = (): void => {
    if (current && (current.hunks.length > 0 || current.binary || current.status !== 'modified')) {
      files.push(current)
    }
    current = null
    hunk = null
  }

  const ensureFile = (): DiffFile => {
    if (!current) {
      current = {
        path: '',
        oldPath: null,
        newPath: null,
        status: 'modified',
        additions: 0,
        deletions: 0,
        hunks: [],
        binary: false
      }
      sawHunkInFile = false
    }
    return current
  }

  const lines = patch.split('\n')
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]

    if (line.startsWith('diff --git ')) {
      push()
      const file = ensureFile()
      const name = fileNameFromGitHeader(line.slice('diff --git '.length))
      if (name) {
        file.path = name
        file.newPath = name
      }
      continue
    }

    if (line.startsWith('--- ')) {
      // 新文件块的开头（有些补丁没有 diff --git 行）
      if (!current || sawHunkInFile) push()
      const file = ensureFile()
      const path = stripPrefix(line.slice(4).trim())
      file.oldPath = path
      if (path === '/dev/null') file.status = 'added'
      continue
    }

    if (line.startsWith('+++ ')) {
      const file = ensureFile()
      const path = stripPrefix(line.slice(4).trim())
      file.newPath = path
      if (path === '/dev/null') file.status = 'deleted'
      if (file.status !== 'added' && file.status !== 'deleted' && file.path === '') {
        file.path = path === '/dev/null' ? (file.oldPath ?? '') : path
      }
      if (file.status !== 'deleted' && path !== '/dev/null') file.path = path
      continue
    }

    if (line.startsWith('@@')) {
      const match = line.match(HUNK_RE)
      const file = ensureFile()
      sawHunkInFile = true
      if (!match) {
        // 头都认不出时按单块 meta 收着，行号留空
        hunk = { header: line, section: '', oldStart: 0, oldCount: 0, newStart: 0, newCount: 0, lines: [] }
        file.hunks.push(hunk)
        oldLine = 0
        newLine = 0
        continue
      }
      const oldStart = Number(match[1])
      const oldCount = match[2] === undefined ? 1 : Number(match[2])
      const newStart = Number(match[3])
      const newCount = match[4] === undefined ? 1 : Number(match[4])
      hunk = {
        header: line,
        section: (match[5] ?? '').trim(),
        oldStart,
        oldCount,
        newStart,
        newCount,
        lines: []
      }
      file.hunks.push(hunk)
      oldLine = oldStart
      newLine = newStart
      continue
    }

    if (hunk) {
      const file = ensureFile()
      const marker = line.charAt(0)
      if (marker === '+') {
        hunk.lines.push({ kind: 'add', text: line.slice(1), oldLine: null, newLine })
        newLine += 1
        file.additions += 1
        continue
      }
      if (marker === '-') {
        hunk.lines.push({ kind: 'del', text: line.slice(1), oldLine, newLine: null })
        oldLine += 1
        file.deletions += 1
        continue
      }
      if (marker === '\\') {
        // "\ No newline at end of file"：附注，不占行号
        hunk.lines.push({ kind: 'meta', text: line, oldLine: null, newLine: null })
        continue
      }
      if (marker === ' ' || line === '') {
        hunk.lines.push({ kind: 'context', text: line.slice(1), oldLine, newLine })
        oldLine += 1
        newLine += 1
        continue
      }
      // 块内出现非标准行：当 meta 收着，继续解析
      hunk.lines.push({ kind: 'meta', text: line, oldLine: null, newLine: null })
      continue
    }

    // 块外：文件级元信息
    const file = current as DiffFile | null
    if (!file) continue
    if (line.startsWith('new file mode')) {
      file.status = 'added'
      continue
    }
    if (line.startsWith('deleted file mode')) {
      file.status = 'deleted'
      continue
    }
    if (line.startsWith('rename from ')) {
      file.oldPath = line.slice('rename from '.length).trim()
      file.status = 'renamed'
      continue
    }
    if (line.startsWith('rename to ')) {
      file.newPath = line.slice('rename to '.length).trim()
      file.path = file.newPath
      file.status = 'renamed'
      continue
    }
    if (line.startsWith('Binary files ') || line === 'GIT binary patch') {
      file.binary = true
      file.status = 'binary'
      continue
    }
    if (line.startsWith('index ') || line.startsWith('old mode') || line.startsWith('new mode') ||
        line.startsWith('similarity index') || line.startsWith('dissimilarity index')) {
      continue
    }
  }

  push()

  // 收尾修正：path 为空时用旧路径兜底，避免标题空白
  for (const file of files) {
    if (!file.path) file.path = file.newPath ?? file.oldPath ?? ''
    if (file.status === 'added') file.path = file.newPath ?? file.path
    if (file.status === 'deleted') file.path = file.oldPath ?? file.path
  }

  return {
    files,
    additions: files.reduce((sum, file) => sum + file.additions, 0),
    deletions: files.reduce((sum, file) => sum + file.deletions, 0)
  }
}

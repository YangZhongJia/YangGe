import {
  closeSync,
  existsSync,
  linkSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  readdirSync,
  statSync,
  unlinkSync,
  writeFileSync
} from 'node:fs'
import { arch, cpus, freemem, hostname, networkInterfaces, platform, release, totalmem, userInfo } from 'node:os'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'

export class RemotePcToolError extends Error {}

export interface RemotePcTextContent {
  type: 'text'
  text: string
}

export interface RemotePcImageContent {
  type: 'image'
  data: string
  mimeType: string
}

export type RemotePcToolContent = RemotePcTextContent | RemotePcImageContent

export interface RemotePcToolContext {
  procsDir: string
  defaultCwd: string
  captureScreenshot: () => Promise<{ text: string; images: string[] }>
  platform?: NodeJS.Platform
}

interface ProcessRecord {
  child: ChildProcess
  logPath: string
  command: string
  startedAt: number
  exitCode: number | null
}

const SHELL_MAX_CAPTURE = 4 * 1024 * 1024
const SHELL_MAX_TEXT = 200_000
const READ_MAX_CHARS = 2_000_000
const READ_MAX_LINE_CHARS = 100_000
const TAIL_MAX_BYTES = 4 * 1024 * 1024
const MAX_CONCURRENT = 32
const MAX_HTTP_BODY = 16 * 1024 * 1024
const PS_UTF8_PREFIX =
  '[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; $OutputEncoding=[System.Text.Encoding]::UTF8; '

const processRecords = new Map<number, ProcessRecord>()

function expandPath(input: string): string {
  let value = String(input).trim()
  if (!value) return value
  if (value === '~' || value.startsWith('~/') || value.startsWith('~\\')) {
    const home = process.env.USERPROFILE || process.env.HOME || ''
    if (home) value = join(home, value.slice(1))
  }
  value = value.replace(/%([^%]+)%/g, (match, name: string) => process.env[name] ?? match)
  if (!isAbsolute(value)) value = resolve(value)
  return value
}

function decodeBytes(buf: Buffer): string {
  if (buf.length === 0) return ''
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf)
  } catch {
    // fall through
  }
  try {
    return new TextDecoder('gbk').decode(buf)
  } catch {
    return buf.toString('utf8')
  }
}

function decodeUtf8First(buf: Buffer): string {
  let start = 0
  while (start < buf.length && start < 4 && (buf[start]! & 0xc0) === 0x80) start++
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf.subarray(start))
  } catch {
    return buf.subarray(start).toString('utf8')
  }
}

function truncateText(text: string, limit = SHELL_MAX_TEXT): string {
  if (text.length <= limit) return text
  const dropped = text.length - limit
  return `${text.slice(0, limit)}\n...[已截断 ${dropped} 字符]`
}

function currentPlatform(ctx: RemotePcToolContext): NodeJS.Platform {
  return ctx.platform ?? process.platform
}

function resolveCwd(args: Record<string, unknown>, ctx: RemotePcToolContext): string {
  const explicit = args.cwd
  if (explicit !== undefined && explicit !== null && String(explicit).trim()) {
    const cwd = expandPath(String(explicit))
    try {
      if (!statSync(cwd).isDirectory()) throw new Error('not dir')
    } catch {
      throw new RemotePcToolError(`cwd 不存在或不是目录: ${cwd}`)
    }
    return cwd
  }
  return ctx.defaultCwd
}

function powershellPath(): string {
  if (process.platform === 'win32') {
    const candidate = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    if (existsSync(candidate)) return candidate
    return 'powershell.exe'
  }
  return 'sh'
}

function shellInvocation(command: string): { exe: string; args: string[] } {
  if (process.platform === 'win32') {
    return {
      exe: powershellPath(),
      args: ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', PS_UTF8_PREFIX + command]
    }
  }
  return { exe: '/bin/sh', args: ['-lc', command] }
}

function killTree(pid: number, ctxPlatform: NodeJS.Platform): boolean {
  if (pid <= 0) return false
  if (ctxPlatform === 'win32') {
    try {
      const r = spawnSync(join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe'),
        ['/F', '/T', '/PID', String(pid)], { windowsHide: true, timeout: 15000 })
      return r.status === 0
    } catch {
      return false
    }
  }
  try {
    process.kill(pid, 'SIGTERM')
    return true
  } catch {
    return false
  }
}

function parseInteger(value: unknown, fallback: number, min: number, max: number): number {
  const n = Math.trunc(Number(value))
  if (!Number.isFinite(n)) return fallback
  return Math.max(min, Math.min(max, n))
}

interface ShellStream {
  text: string
  truncatedBytes: boolean
}

function collectStream(stream: NodeJS.ReadableStream | null): Promise<ShellStream> {
  if (!stream) return Promise.resolve({ text: '', truncatedBytes: false })
  return new Promise((resolvePromise) => {
    const chunks: Buffer[] = []
    let size = 0
    let truncated = false
    stream.on('data', (chunk: Buffer | string) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      if (size >= SHELL_MAX_CAPTURE) {
        truncated = true
        return
      }
      const take = buf.subarray(0, SHELL_MAX_CAPTURE - size)
      chunks.push(take)
      size += take.length
      if (take.length < buf.length) truncated = true
    })
    stream.on('end', () => resolvePromise({ text: decodeBytes(Buffer.concat(chunks)), truncatedBytes: truncated }))
    stream.on('error', () => resolvePromise({ text: decodeBytes(Buffer.concat(chunks)), truncatedBytes: truncated }))
  })
}

async function toolShellExec(args: Record<string, unknown>, ctx: RemotePcToolContext): Promise<Record<string, unknown>> {
  const command = String(args.command ?? '').trim()
  if (!command) throw new RemotePcToolError('command 不能为空')
  const timeoutSeconds = parseInteger(args.timeout ?? 60, 60, 1, 600)
  const cwd = resolveCwd(args, ctx)
  const { exe, args: shellArgs } = shellInvocation(command)
  const startedAt = Date.now()
  const child = spawn(exe, shellArgs, {
    cwd,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env }
  })
  let timedOut = false
  const outPromise = collectStream(child.stdout)
  const errPromise = collectStream(child.stderr)
  const exit = new Promise<number | null>((resolvePromise) => {
    child.once('error', () => resolvePromise(null))
    child.once('close', (code) => resolvePromise(code))
  })
  const timer = setTimeout(() => {
    timedOut = true
    if (child.pid) killTree(child.pid, currentPlatform(ctx))
    try {
      child.kill()
    } catch {
      // 已退出
    }
  }, timeoutSeconds * 1000)
  const [code, out, err] = await Promise.all([exit, outPromise, errPromise])
  clearTimeout(timer)
  return {
    exit_code: code,
    timed_out: timedOut,
    duration_ms: Date.now() - startedAt,
    cwd,
    stdout: truncateText(out.text),
    stderr: truncateText(err.text)
  }
}

function readTextFileLines(filePath: string, offset: number, limit: number): {
  lines: string[]
  truncated: boolean
} {
  const fd = openSync(filePath, 'r')
  try {
    const head = Buffer.alloc(8192)
    const headRead = readSync(fd, head, 0, head.length, 0)
    if (head.subarray(0, headRead).includes(0)) {
      throw new RemotePcToolError('二进制文件不支持 read_file，请用 shell_exec')
    }
    const lines: string[] = []
    let keptChars = 0
    let truncated = false
    let lineIndex = 0
    let remainder = Buffer.alloc(0)
    let eof = false
    const handleLine = (raw: Buffer): boolean => {
      if (lineIndex < offset) {
        lineIndex++
        return true
      }
      if (lines.length >= limit) {
        truncated = true
        return false
      }
      let text = decodeBytes(raw).replace(/\r$/, '')
      if (text.length > READ_MAX_LINE_CHARS) {
        const dropped = text.length - READ_MAX_LINE_CHARS
        text = `${text.slice(0, READ_MAX_LINE_CHARS)}\n...[该行已截断 ${dropped} 字符]`
        truncated = true
      }
      if (keptChars + text.length > READ_MAX_CHARS) {
        const remain = READ_MAX_CHARS - keptChars
        if (remain > 64) lines.push(`${text.slice(0, remain)}\n...[响应过大已截断]`)
        truncated = true
        return false
      }
      lines.push(text)
      keptChars += text.length + 1
      lineIndex++
      return true
    }

    const chunk = Buffer.alloc(65536)
    let position = 0
    while (!eof) {
      const n = readSync(fd, chunk, 0, chunk.length, position)
      position += n
      if (n <= 0) {
        eof = true
        if (remainder.length > 0 && !handleLine(remainder)) break
        break
      }
      const data = remainder.length ? Buffer.concat([remainder, chunk.subarray(0, n)]) : chunk.subarray(0, n)
      let start = 0
      let newline = data.indexOf(0x0a, start)
      while (newline !== -1) {
        if (!handleLine(data.subarray(start, newline))) {
          remainder = Buffer.alloc(0)
          return { lines, truncated: true }
        }
        start = newline + 1
        newline = data.indexOf(0x0a, start)
      }
      remainder = data.subarray(start)
      if (remainder.length > READ_MAX_LINE_CHARS * 4) {
        // 单行异常长：先截断，避免无界内存
        const raw = remainder
        remainder = Buffer.alloc(0)
        if (!handleLine(raw)) return { lines, truncated: true }
        if (lineIndex <= offset + limit) truncated = true
      }
    }
    return { lines, truncated }
  } finally {
    closeSync(fd)
  }
}

async function toolReadFile(args: Record<string, unknown>, _ctx: RemotePcToolContext): Promise<Record<string, unknown>> {
  if (!args.path) throw new RemotePcToolError('path 不能为空')
  const filePath = expandPath(String(args.path))
  try {
    if (!statSync(filePath).isFile()) throw new Error('not file')
  } catch {
    throw new RemotePcToolError(`文件不存在或不是文件: ${filePath}`)
  }
  const offset = parseInteger(args.offset ?? 0, 0, 0, 1_000_000_000)
  const limit = parseInteger(args.limit ?? 500, 500, 1, 5000)
  const { lines, truncated } = readTextFileLines(filePath, offset, limit)
  const text = lines.join('\n')
  return {
    path: filePath,
    size: statSync(filePath).size,
    offset,
    returned_lines: lines.length,
    line_start: lines.length ? offset + 1 : 0,
    line_end: offset + lines.length,
    truncated,
    text
  }
}

async function toolTailFile(args: Record<string, unknown>, _ctx: RemotePcToolContext): Promise<Record<string, unknown>> {
  if (!args.path) throw new RemotePcToolError('path 不能为空')
  const filePath = expandPath(String(args.path))
  try {
    if (!statSync(filePath).isFile()) throw new Error('not file')
  } catch {
    throw new RemotePcToolError(`文件不存在或不是文件: ${filePath}`)
  }
  const n = parseInteger(args.lines ?? 200, 200, 1, 5000)
  const size = statSync(filePath).size
  const want = Math.min(size, TAIL_MAX_BYTES)
  const buffer = Buffer.alloc(want)
  const fd = openSync(filePath, 'r')
  try {
    readSync(fd, buffer, 0, want, size - want)
  } finally {
    closeSync(fd)
  }
  let data = buffer
  let hitBudget = size > TAIL_MAX_BYTES
  if (size > want) {
    const nl = data.indexOf(0x0a)
    if (nl !== -1) {
      data = data.subarray(nl + 1)
    } else {
      return {
        path: filePath,
        size,
        requested_lines: n,
        returned_lines: Math.min(n, 1),
        truncated: true,
        text: decodeUtf8First(data.subarray(-65536))
      }
    }
  }
  let text = decodeBytes(data)
  if (text.startsWith('\ufeff')) text = text.slice(1)
  const allLines = text.split(/\r\n|\n|\r/)
  if (allLines.length > 0 && allLines[allLines.length - 1] === '') allLines.pop()
  const tail = allLines.slice(-n)
  return {
    path: filePath,
    size,
    requested_lines: n,
    returned_lines: tail.length,
    truncated: hitBudget,
    text: tail.join('\n')
  }
}

async function toolWriteFile(args: Record<string, unknown>, _ctx: RemotePcToolContext): Promise<Record<string, unknown>> {
  if (!args.path) throw new RemotePcToolError('path 不能为空')
  if (!Object.prototype.hasOwnProperty.call(args, 'content')) throw new RemotePcToolError('content 不能为空')
  const content = String(args.content ?? '')
  if (content.length > 5 * 1024 * 1024) throw new RemotePcToolError('content 过大（上限 5MB）')
  const encoding = String(args.encoding || 'utf-8').toLowerCase().replace('_', '-')
  let data: Buffer
  try {
    if (encoding === 'utf-8' || encoding === 'utf8') data = Buffer.from(content, 'utf8')
    else if (encoding === 'ascii') data = Buffer.from(content, 'ascii')
    else if (encoding === 'latin1' || encoding === 'iso-8859-1') data = Buffer.from(content, 'latin1')
    else if (encoding === 'utf16le' || encoding === 'ucs2' || encoding === 'utf-16le') data = Buffer.from(content, 'utf16le')
    else throw new Error('不支持的编码')
  } catch (error) {
    throw new RemotePcToolError(`编码 ${encoding} 失败: ${error instanceof Error ? error.message : String(error)}`)
  }
  const filePath = expandPath(String(args.path))
  mkdirSync(dirname(filePath), { recursive: true })
  writeFileSync(filePath, data)
  return { path: filePath, bytes: data.length, encoding }
}

function formatLocalTime(ms: number): string {
  const d = new Date(ms)
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

async function toolListDirectory(args: Record<string, unknown>, _ctx: RemotePcToolContext): Promise<Record<string, unknown>> {
  const raw = args.path ? String(args.path) : '.'
  const dirPath = expandPath(raw)
  let isDir = false
  try {
    isDir = statSync(dirPath).isDirectory()
  } catch {
    isDir = false
  }
  if (!isDir) throw new RemotePcToolError(`目录不存在: ${dirPath}`)
  const recursive = args.recursive === true
  const maxEntries = parseInteger(args.max_entries ?? 300, 300, 1, 2000)
  const entries: Array<{ name: string; is_dir: boolean; size: number; mtime: string }> = []
  let truncated = false

  const addEntry = (fullPath: string, rel: string, isDirectory: boolean): void => {
    try {
      const st = statSync(fullPath)
      entries.push({ name: rel, is_dir: isDirectory, size: st.size, mtime: formatLocalTime(st.mtimeMs) })
    } catch {
      // 跳过无权限/已消失条目
    }
  }
  const listSorted = (dir: string): Array<{ name: string; full: string; isDir: boolean }> => {
    try {
      return readdirSync(dir, { withFileTypes: true })
        .map((entry) => ({ name: entry.name, full: join(dir, entry.name), isDir: entry.isDirectory() }))
        .sort((a, b) => Number(b.isDir) - Number(a.isDir) || a.name.toLowerCase().localeCompare(b.name.toLowerCase()))
    } catch {
      return []
    }
  }

  if (!recursive) {
    for (const item of listSorted(dirPath)) {
      if (entries.length >= maxEntries) {
        truncated = true
        break
      }
      addEntry(item.full, item.name, item.isDir)
    }
  } else {
    const queue: Array<{ dir: string; prefix: string }> = [{ dir: dirPath, prefix: '' }]
    while (queue.length > 0 && entries.length < maxEntries) {
      const current = queue.shift()!
      for (const item of listSorted(current.dir)) {
        if (entries.length >= maxEntries) {
          truncated = true
          break
        }
        const rel = `${current.prefix}${item.name}`
        addEntry(item.full, rel, item.isDir)
        if (item.isDir) queue.push({ dir: item.full, prefix: `${rel}/` })
      }
    }
  }
  return { path: dirPath, entries, truncated }
}

async function toolSystemInfo(_args: Record<string, unknown>, ctx: RemotePcToolContext): Promise<Record<string, unknown>> {
  const ipv4: string[] = []
  for (const list of Object.values(networkInterfaces())) {
    for (const item of list ?? []) {
      if (item.family === 'IPv4' && !item.internal && !item.address.startsWith('169.254.')) {
        if (!ipv4.includes(item.address)) ipv4.push(item.address)
      }
    }
  }
  let username = ''
  try {
    username = userInfo().username
  } catch {
    username = process.env.USERNAME || process.env.USER || ''
  }
  const total = totalmem()
  const free = freemem()
  const info: Record<string, unknown> = {
    hostname: hostname(),
    user: username,
    platform: `${platform()} ${release()}`,
    machine: arch(),
    processor: cpus()[0]?.model ?? '',
    node: process.versions.node,
    electron: process.versions.electron,
    cpu_count: cpus().length,
    cwd: process.cwd(),
    ipv4,
    time: formatLocalTime(Date.now()),
    memory: {
      total_mb: Math.round(total / 1024 / 1024),
      available_mb: Math.round(free / 1024 / 1024),
      used_percent: total > 0 ? Math.round(((total - free) / total) * 100) : 0
    }
  }
  info.disks = listWindowsDisks(currentPlatform(ctx))
  return info
}

function listWindowsDisks(targetPlatform: NodeJS.Platform): Array<{ drive: string; total_gb: number; used_gb: number; free_gb: number }> {
  if (targetPlatform !== 'win32') return []
  const script = `${PS_UTF8_PREFIX}Get-CimInstance Win32_LogicalDisk -Filter "DriveType=3" | Select-Object DeviceID,Size,FreeSpace | ConvertTo-Json -Compress`
  try {
    const r = spawnSync(powershellPath(), ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], {
      windowsHide: true,
      timeout: 8000,
      maxBuffer: 1024 * 1024
    })
    if (r.status !== 0 || !r.stdout) return []
    const parsed = JSON.parse(decodeBytes(r.stdout).replace(/^\ufeff/, '').trim()) as unknown
    const rows = Array.isArray(parsed) ? parsed : [parsed]
    const disks: Array<{ drive: string; total_gb: number; used_gb: number; free_gb: number }> = []
    for (const row of rows) {
      if (!row || typeof row !== 'object') continue
      const r2 = row as Record<string, unknown>
      const total = Number(r2.Size ?? 0)
      const free = Number(r2.FreeSpace ?? 0)
      if (!Number.isFinite(total) || total <= 0) continue
      const used = Math.max(0, total - (Number.isFinite(free) ? free : 0))
      disks.push({
        drive: String(r2.DeviceID ?? ''),
        total_gb: Math.round((total / 1024 ** 3) * 10) / 10,
        used_gb: Math.round((used / 1024 ** 3) * 10) / 10,
        free_gb: Math.round(((Number.isFinite(free) ? free : 0) / 1024 ** 3) * 10) / 10
      })
    }
    return disks
  } catch {
    return []
  }
}

function isPidRunning(pid: number): boolean | null {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ESRCH') return false
    return null
  }
}

function processLogPath(pid: number, ctx: RemotePcToolContext): string {
  const procs = ctx.procsDir
  try {
    const mapped = readFileSync(join(procs, `${pid}.logpath`), 'utf8').trim()
    if (mapped && basename(mapped) === mapped) {
      const candidate = join(procs, mapped)
      if (existsSync(candidate)) return candidate
    }
  } catch {
    // 使用默认日志名
  }
  return join(procs, `${pid}.log`)
}

async function toolStartProcess(args: Record<string, unknown>, ctx: RemotePcToolContext): Promise<Record<string, unknown>> {
  const command = String(args.command ?? '').trim()
  if (!command) throw new RemotePcToolError('command 不能为空')
  const cwd = resolveCwd(args, ctx)
  mkdirSync(ctx.procsDir, { recursive: true })
  const tmpLog = join(ctx.procsDir, `pending-${randomUUID()}.log`)
  const fd = openSync(tmpLog, 'a')
  const { exe, args: shellArgs } = shellInvocation(command)
  let child: ChildProcess
  try {
    child = spawn(exe, shellArgs, {
      cwd,
      windowsHide: true,
      // Windows 上 detached:true 会让 PowerShell 启动后立即退出（DETACHED_PROCESS），
      // 这里沿用 CREATE_NO_WINDOW 语义，父进程退出后子进程仍可继续运行。
      detached: false,
      stdio: ['ignore', fd, fd],
      env: { ...process.env }
    })
  } catch (error) {
    closeSync(fd)
    try { unlinkSync(tmpLog) } catch { /* ignore */ }
    throw error
  }
  closeSync(fd)
  const pid = child.pid
  if (!pid) throw new RemotePcToolError('无法启动后台进程')
  let logPath = join(ctx.procsDir, `${pid}.log`)
  try {
    if (existsSync(logPath)) unlinkSync(logPath)
    linkSync(tmpLog, logPath)
    try { unlinkSync(tmpLog) } catch { /* ignore */ }
  } catch {
    logPath = tmpLog
    try { writeFileSync(join(ctx.procsDir, `${pid}.logpath`), basename(tmpLog), 'utf8') } catch { /* ignore */ }
  }
  const record: ProcessRecord = { child, logPath, command, startedAt: Date.now(), exitCode: null }
  processRecords.set(pid, record)
  child.once('exit', (code) => {
    record.exitCode = code ?? 0
    try { writeFileSync(join(ctx.procsDir, `${pid}.exit`), String(code ?? 0), 'utf8') } catch { /* ignore */ }
    if (logPath !== tmpLog) {
      try { unlinkSync(tmpLog) } catch { /* ignore */ }
    }
  })
  child.once('error', () => {
    record.exitCode = -1
    try { writeFileSync(join(ctx.procsDir, `${pid}.exit`), '-1', 'utf8') } catch { /* ignore */ }
  })
  child.unref()
  return {
    pid,
    cwd,
    log: logPath,
    message: '进程已在后台启动，用 get_process_output 查看输出'
  }
}

async function toolGetProcessOutput(args: Record<string, unknown>, ctx: RemotePcToolContext): Promise<Record<string, unknown>> {
  const pid = Number(args.pid)
  if (!Number.isInteger(pid) || pid <= 0) throw new RemotePcToolError('pid 必须是整数')
  const maxBytes = parseInteger(args.max_bytes ?? 50000, 50000, 256, 500000)
  let logPath = processLogPath(pid, ctx)
  let running: boolean | null = null
  let exitCode: number | null = null
  const record = processRecords.get(pid)
  if (record) {
    running = record.exitCode === null
    exitCode = record.exitCode
    logPath = record.logPath
  } else {
    const exitFile = join(ctx.procsDir, `${pid}.exit`)
    if (existsSync(exitFile)) {
      try {
        exitCode = Number(readFileSync(exitFile, 'utf8').trim())
        running = false
      } catch {
        // 继续按进程探测
      }
    }
    if (running === null) running = isPidRunning(pid)
  }
  if (!existsSync(logPath)) {
    throw new RemotePcToolError(`没有 PID ${pid} 的日志（进程可能不是由本服务启动的）`)
  }
  const size = statSync(logPath).size
  let output = ''
  if (size > maxBytes) {
    const buf = Buffer.alloc(maxBytes)
    const fd = openSync(logPath, 'r')
    try {
      readSync(fd, buf, 0, maxBytes, size - maxBytes)
    } finally {
      closeSync(fd)
    }
    const nl = buf.indexOf(0x0a)
    const tail = nl !== -1 ? decodeBytes(buf.subarray(nl + 1)) : decodeUtf8First(buf)
    output = `...[仅显示最后 ${maxBytes} 字节]\n${tail}`
  } else {
    output = decodeBytes(readFileSync(logPath))
  }
  return { pid, running, exit_code: exitCode, log_size: size, output }
}

async function toolKillProcess(args: Record<string, unknown>, ctx: RemotePcToolContext): Promise<Record<string, unknown>> {
  const pid = Number(args.pid)
  if (!Number.isInteger(pid) || pid <= 0) throw new RemotePcToolError('pid 必须是整数')
  if (pid <= 4) throw new RemotePcToolError('拒绝操作系统关键 PID')
  const result: Record<string, unknown> = { pid }
  if (currentPlatform(ctx) === 'win32') {
    const r = spawnSync(join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe'),
      ['/F', '/T', '/PID', String(pid)], { windowsHide: true, timeout: 20000 })
    result.exit_code = r.status
    result.stdout = decodeBytes(r.stdout ?? Buffer.alloc(0))
    result.stderr = decodeBytes(r.stderr ?? Buffer.alloc(0))
    if (r.error) throw new RemotePcToolError(`结束进程失败: ${r.error.message}`)
  } else {
    try {
      process.kill(pid, 'SIGTERM')
      result.stdout = 'signal 15 sent'
    } catch (error) {
      throw new RemotePcToolError(error instanceof Error ? error.message : String(error))
    }
  }
  const record = processRecords.get(pid)
  if (record && record.exitCode === null) {
    await new Promise<void>((resolvePromise) => {
      const timer = setTimeout(resolvePromise, 2000)
      record.child.once('exit', () => {
        clearTimeout(timer)
        resolvePromise()
      })
    })
  }
  return result
}

async function toolTakeScreenshot(_args: Record<string, unknown>, ctx: RemotePcToolContext): Promise<RemotePcToolContent[]> {
  const { text, images } = await ctx.captureScreenshot()
  if (!images.length) throw new RemotePcToolError('未获取到屏幕画面（可能处于锁屏、远程会话或无桌面权限）')
  const content: RemotePcToolContent[] = [{ type: 'text', text }]
  for (const data of images) content.push({ type: 'image', data, mimeType: 'image/png' })
  return content
}

function strProp(description: string): Record<string, unknown> {
  return { type: 'string', description }
}

export const REMOTE_PC_TOOLS: Array<Record<string, unknown>> = [
  {
    name: 'shell_exec',
    description: '在目标机器上执行 PowerShell 命令，返回 exit_code / stdout / stderr。适合查日志、跑 git/pytest、管理进程。',
    inputSchema: {
      type: 'object',
      properties: {
        command: strProp('要执行的 PowerShell 命令'),
        cwd: strProp('工作目录（可选）'),
        timeout: { type: 'number', description: '超时秒数，默认 60，最大 600' }
      },
      required: ['command']
    }
  },
  {
    name: 'read_file',
    description: '按行读取文本文件（UTF-8/GBK 自动识别），可用 offset/limit 分页。',
    inputSchema: {
      type: 'object',
      properties: {
        path: strProp('文件绝对路径'),
        offset: { type: 'number', description: '起始行偏移（0 开始），默认 0' },
        limit: { type: 'number', description: '最多读取行数，默认 500，最大 5000' }
      },
      required: ['path']
    }
  },
  {
    name: 'write_file',
    description: '写入文本文件（覆盖），自动创建父目录。用于改代码、写配置。',
    inputSchema: {
      type: 'object',
      properties: {
        path: strProp('文件绝对路径'),
        content: strProp('完整文件内容'),
        encoding: strProp('编码，默认 utf-8')
      },
      required: ['path', 'content']
    }
  },
  {
    name: 'tail_file',
    description: '读取日志文件最后 N 行，适合看最新日志。',
    inputSchema: {
      type: 'object',
      properties: {
        path: strProp('日志文件绝对路径'),
        lines: { type: 'number', description: '读取最后多少行，默认 200，最大 5000' }
      },
      required: ['path']
    }
  },
  {
    name: 'list_directory',
    description: '列出目录内容，可递归，返回名称/类型/大小/修改时间。',
    inputSchema: {
      type: 'object',
      properties: {
        path: strProp('目录绝对路径，默认当前目录'),
        recursive: { type: 'boolean', description: '是否递归，默认 false' },
        max_entries: { type: 'number', description: '最多返回条目，默认 300，最大 2000' }
      }
    }
  },
  {
    name: 'system_info',
    description: '查看目标机器的主机名、用户、系统、CPU、内存、磁盘、内网 IP 等。',
    inputSchema: { type: 'object', properties: {} }
  },
  {
    name: 'start_process',
    description: '后台启动长任务（如构建、测试、服务），返回 PID，用 get_process_output 轮询输出。',
    inputSchema: {
      type: 'object',
      properties: {
        command: strProp('要执行的 PowerShell 命令'),
        cwd: strProp('工作目录（可选）')
      },
      required: ['command']
    }
  },
  {
    name: 'get_process_output',
    description: '按 PID 查看 start_process 启动的后台进程输出和退出码。',
    inputSchema: {
      type: 'object',
      properties: {
        pid: { type: 'number', description: 'start_process 返回的 PID' },
        max_bytes: { type: 'number', description: '最多返回末尾多少字节，默认 50000' }
      },
      required: ['pid']
    }
  },
  {
    name: 'kill_process',
    description: '按 PID 结束进程（含子进程树）。',
    inputSchema: {
      type: 'object',
      properties: { pid: { type: 'number', description: '要结束的 PID' } },
      required: ['pid']
    }
  },
  {
    name: 'take_screenshot',
    description: '截取目标机器当前桌面（多显示器逐屏返回 PNG，最长边缩放到 1568px），用于查看界面/报错弹窗。',
    inputSchema: { type: 'object', properties: {} }
  }
]

const HANDLERS: Record<string, (args: Record<string, unknown>, ctx: RemotePcToolContext) => Promise<unknown>> = {
  shell_exec: toolShellExec,
  read_file: toolReadFile,
  write_file: toolWriteFile,
  tail_file: toolTailFile,
  list_directory: toolListDirectory,
  system_info: toolSystemInfo,
  start_process: toolStartProcess,
  get_process_output: toolGetProcessOutput,
  kill_process: toolKillProcess,
  take_screenshot: toolTakeScreenshot
}

export const REMOTE_PC_TOOL_NAMES = Object.keys(HANDLERS)

export function isRemotePcToolName(name: string): boolean {
  return Object.prototype.hasOwnProperty.call(HANDLERS, name)
}

function toContent(result: unknown): RemotePcToolContent[] {
  if (Array.isArray(result)) {
    const valid = result.every((item) => item && typeof item === 'object' && 'type' in item &&
      ((item as { type: string }).type === 'text' || (item as { type: string }).type === 'image'))
    if (valid) return result as RemotePcToolContent[]
  }
  if (typeof result === 'string') return [{ type: 'text', text: result }]
  return [{ type: 'text', text: JSON.stringify(result, null, 2) }]
}

export async function executeRemotePcTool(
  name: string,
  args: Record<string, unknown>,
  ctx: RemotePcToolContext
): Promise<{ content: RemotePcToolContent[]; isError: boolean }> {
  const handler = HANDLERS[name]
  if (!handler) throw new RemotePcToolError(`Unknown tool: ${name}`)
  try {
    const result = await handler(args, ctx)
    return { content: toContent(result), isError: false }
  } catch (error) {
    if (error instanceof RemotePcToolError) {
      return { content: [{ type: 'text', text: `错误: ${error.message}` }], isError: true }
    }
    const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error)
    return { content: [{ type: 'text', text: `内部错误: ${message}` }], isError: true }
  }
}

export const REMOTE_PC_LIMITS = {
  maxConcurrent: MAX_CONCURRENT,
  maxHttpBody: MAX_HTTP_BODY,
  maxShellCapture: SHELL_MAX_CAPTURE,
  maxContentBytes: 5 * 1024 * 1024
}


import { createWriteStream, existsSync, mkdirSync, readdirSync, rmSync, statSync, type WriteStream } from 'node:fs'
import { basename, extname, join, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import type { RecordingSource, RecordingStart, RecordingView } from '../../shared/ipc'

const MAX_CHUNK_BYTES = 64 * 1024 * 1024
const MAX_RECORDING_BYTES = 8 * 1024 * 1024 * 1024
const EXTENSION = '.webm'

interface ActiveRecording {
  id: string
  path: string
  stream: WriteStream
  bytes: number
  closed: boolean
}

function safeName(name: string): string {
  return name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-').replace(/\s+/g, ' ').trim().slice(0, 90) || '录屏'
}

/** 录屏文件只落在本机用户数据目录；主进程按 session 追加分片，渲染层不接触任意路径。 */
export class RecordingService {
  private active: ActiveRecording | null = null

  constructor(private readonly root: () => string, private readonly ffmpegPath?: string) {}

  directory(): string {
    const dir = resolve(this.root())
    mkdirSync(dir, { recursive: true })
    return dir
  }

  start(label?: string): RecordingStart | null {
    if (this.active) return null
    const dir = this.directory()
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '-')
    const id = randomUUID()
    const path = join(dir, `${safeName(label || '录屏')}-${stamp}-${id.slice(0, 8)}${EXTENSION}`)
    let stream: WriteStream
    try { stream = createWriteStream(path, { flags: 'wx' }) } catch { return null }
    const active: ActiveRecording = { id, path, stream, bytes: 0, closed: false }
    stream.on('error', () => { if (this.active?.id === id) this.active = null })
    this.active = active
    return { id, path }
  }

  append(id: string, bytes: ArrayBuffer): boolean {
    const active = this.active
    if (!active || active.id !== id || active.closed) return false
    if (!(bytes instanceof ArrayBuffer) || bytes.byteLength <= 0 || bytes.byteLength > MAX_CHUNK_BYTES) return false
    if (active.bytes + bytes.byteLength > MAX_RECORDING_BYTES) return false
    active.bytes += bytes.byteLength
    active.stream.write(Buffer.from(bytes))
    return true
  }

  delete(path: unknown): boolean {
    const resolved = this.resolve(path)
    if (!resolved) return false
    try { rmSync(resolved, { force: true }); return true } catch { return false }
  }

  finish(id: string): Promise<{ ok: boolean; path?: string; bytes?: number; format?: 'mp4' | 'webm' }> {
    const active = this.active
    if (!active || active.id !== id) return Promise.resolve({ ok: false })
    this.active = null
    active.closed = true
    return new Promise(resolve => {
      active.stream.end(() => {
        if (active.bytes <= 0) {
          try { rmSync(active.path, { force: true }) } catch { /* ignore */ }
          resolve({ ok: false })
          return
        }
        void this.toMp4(active.path).then((mp4) => {
          if (mp4) resolve({ ok: true, path: mp4, bytes: active.bytes, format: 'mp4' })
          else resolve({ ok: true, path: active.path, bytes: active.bytes, format: 'webm' })
        })
      })
    })
  }


  /** MediaRecorder 只能稳定输出 WebM；停止后在本机转 H.264/AAC MP4。 */
  private toMp4(input: string): Promise<string | null> {
    const ffmpeg = this.ffmpegPath
    if (!ffmpeg || !existsSync(ffmpeg)) return Promise.resolve(null)
    const output = input.replace(/\.webm$/i, '.mp4')
    return new Promise(resolve => {
      let settled = false
      const finish = (value: string | null): void => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        resolve(value)
      }
      const child = spawn(ffmpeg, [
        '-y', '-i', input,
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23',
        '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart',
        output
      ], { windowsHide: true, stdio: 'ignore' })
      const timer = setTimeout(() => { try { child.kill() } catch { /* ignore */ }; finish(null) }, 10 * 60_000)
      child.once('error', () => finish(null))
      child.once('exit', code => {
        try {
          if (code === 0 && existsSync(output) && statSync(output).size > 0) {
            rmSync(input, { force: true })
            finish(output)
          } else {
            rmSync(output, { force: true })
            finish(null)
          }
        } catch { finish(null) }
      })
    })
  }

  list(): RecordingView[] {
    const dir = this.directory()
    const rows: RecordingView[] = []
    let names: string[]
    try { names = readdirSync(dir) } catch { return rows }
    for (const name of names) {
      const ext = extname(name).toLowerCase()
      if (ext !== EXTENSION && ext !== '.mp4') continue
      const path = join(dir, name)
      try {
        const stat = statSync(path)
        if (!stat.isFile()) continue
        rows.push({ name: basename(name, extname(name)), path, size: stat.size, mtime: stat.mtimeMs, format: ext === '.mp4' ? 'mp4' : 'webm' })
      } catch { /* ignore */ }
    }
    return rows.sort((a, b) => b.mtime - a.mtime).slice(0, 200)
  }

  resolve(path: unknown): string | null {
    if (typeof path !== 'string' || !path) return null
    const dir = this.directory()
    const candidate = resolve(path)
    if (!candidate.startsWith(dir + (process.platform === 'win32' ? '\\' : '/'))) return null
    return existsSync(candidate) ? candidate : null
  }

  sources(): Promise<RecordingSource[]> {
    return import('electron').then(({ desktopCapturer, screen }) => {
      const display = screen.getPrimaryDisplay()
      return desktopCapturer.getSources({
        types: ['screen', 'window'],
        thumbnailSize: { width: Math.round(320 * display.scaleFactor), height: Math.round(180 * display.scaleFactor) },
        fetchWindowIcons: true
      }).then((items) => items.slice(0, 48).map((item) => ({
        id: item.id,
        name: item.name.slice(0, 128),
        appIcon: item.appIcon?.isEmpty() ? '' : (item.appIcon?.toDataURL() ?? ''),
        thumbnail: item.thumbnail.isEmpty() ? '' : item.thumbnail.toDataURL()
      })))
    })
  }
}

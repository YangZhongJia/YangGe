import { spawn } from 'node:child_process'
import { join } from 'node:path'

export type ExternalPlatform = 'wechat' | 'dingtalk'

export interface ExternalSendResult {
  ok: boolean
  error?: string
}

const MAX_MESSAGE = 2000
const MIN_GAP_MS = 2500
const TIMEOUT_MS = 25_000

export class ExternalSyncService {
  private queue: Promise<void> = Promise.resolve()
  private lastSentAt = 0

  constructor(private readonly scriptPath: string) {}

  send(platform: unknown, nickname: unknown, text: unknown): Promise<ExternalSendResult> {
    if (platform !== 'wechat' && platform !== 'dingtalk') {
      return Promise.resolve({ ok: false, error: '不支持的同步平台' })
    }
    if (typeof nickname !== 'string' || !nickname.trim() || nickname.length > 80) {
      return Promise.resolve({ ok: false, error: '外部昵称不合法' })
    }
    if (typeof text !== 'string' || !text.trim() || text.length > MAX_MESSAGE) {
      return Promise.resolve({ ok: false, error: `同步文本需在 ${MAX_MESSAGE} 字以内` })
    }
    const run = this.queue.then(() => this.execute(platform, nickname.trim(), text.trim()))
    this.queue = run.then(() => undefined, () => undefined)
    return run
  }

  private async execute(platform: ExternalPlatform, nickname: string, text: string): Promise<ExternalSendResult> {
    if (process.platform !== 'win32') return { ok: false, error: '当前仅支持 Windows 桌面端同步' }
    const wait = MIN_GAP_MS - (Date.now() - this.lastSentAt)
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait))
    this.lastSentAt = Date.now()
    return new Promise((resolve) => {
      let stdout = ''
      let stderr = ''
      let settled = false
      const finish = (result: ExternalSendResult): void => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        resolve(result)
      }
      const child = spawn(
        'powershell.exe',
        [
          '-NoProfile',
          '-STA',
          '-ExecutionPolicy',
          'Bypass',
          '-File',
          this.scriptPath,
          '-Platform',
          platform,
          '-NicknameB64',
          Buffer.from(nickname, 'utf8').toString('base64'),
          '-MessageB64',
          Buffer.from(text, 'utf8').toString('base64')
        ],
        { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }
      )
      const timer = setTimeout(() => {
        try {
          child.kill()
        } catch {
          // ignore
        }
        finish({ ok: false, error: '同步超时，请确认外部聊天窗口已打开' })
      }, TIMEOUT_MS)
      child.stdout.on('data', (chunk: Buffer) => {
        stdout += chunk.toString('utf8')
      })
      child.stderr.on('data', (chunk: Buffer) => {
        stderr += chunk.toString('utf8')
      })
      child.once('error', (error) => finish({ ok: false, error: error.message }))
      child.once('exit', (code) => {
        const line = stdout
          .trim()
          .split(/\r?\n/)
          .reverse()
          .find((item) => item.trim().startsWith('{'))
        if (line) {
          try {
            const parsed = JSON.parse(line) as { ok?: unknown; verified?: unknown }
            if (parsed.ok === true) {
              finish({ ok: true })
              return
            }
          } catch {
            // fall through
          }
        }
        const detail = stderr.trim().split(/\r?\n/).filter(Boolean).pop() || `退出码 ${code ?? 'unknown'}`
        finish({ ok: false, error: detail.slice(0, 300) })
      })
    })
  }
}

export function externalSyncScriptPath(appPath: string, resourcesPath: string, packaged: boolean): string {
  return packaged ? join(resourcesPath, 'external-sync.ps1') : join(appPath, 'build', 'external-sync.ps1')
}

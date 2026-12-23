import { homedir } from 'node:os'
import { join } from 'node:path'
import {
  buildRemotePcAiConfigText,
  generateRemotePcToken,
  lanIpv4List,
  loadRemotePcConfig,
  remotePcUrl,
  saveRemotePcConfig,
  validateRemotePcConfig,
  writeRemotePcDesktopFiles,
  REMOTE_PC_INFO_FILE
} from './config'
import { RemotePcServer, remotePcAuditPath } from './server'
import type { RemotePcConfig, RemotePcCopyResult, RemotePcSaveResult, RemotePcStatus } from '../../../shared/remote-pc'

export interface RemotePcServiceOptions {
  userDataDir: string
  desktopDir: string
  version: string
  captureScreenshot: () => Promise<{ text: string; images: string[] }>
  platform?: NodeJS.Platform
}

export class RemotePcService {
  private config: RemotePcConfig
  private server: RemotePcServer | null = null
  private lastError: string | null = null
  private readonly options: RemotePcServiceOptions

  constructor(options: RemotePcServiceOptions) {
    this.options = options
    this.config = loadRemotePcConfig(options.userDataDir)
  }

  private localIps(): string[] {
    return lanIpv4List()
  }

  status(): RemotePcStatus {
    const localIps = this.localIps()
    return {
      ...this.config,
      running: this.server?.running === true,
      version: this.options.version,
      url: remotePcUrl(this.config.publicHost, this.config.port),
      localIps,
      lastError: this.lastError
    }
  }

  async init(): Promise<void> {
    this.config = loadRemotePcConfig(this.options.userDataDir)
    if (!this.config.enabled) return
    try {
      await this.startServer()
      writeRemotePcDesktopFiles(this.options.desktopDir, this.config)
    } catch (error) {
      this.lastError = error instanceof Error ? error.message : String(error)
    }
  }

  private async startServer(): Promise<void> {
    if (this.server) {
      await this.server.stop()
      this.server = null
    }
    const procsDir = join(this.options.userDataDir, 'remote-pc-procs')
    const defaultCwd = process.env.USERPROFILE || process.env.HOME || homedir()
    const server = new RemotePcServer({
      port: this.config.port,
      bind: '0.0.0.0',
      token: this.config.token,
      allow: this.config.allow,
      version: this.options.version,
      auditLogPath: remotePcAuditPath(this.options.userDataDir),
      toolContext: {
        procsDir,
        defaultCwd,
        captureScreenshot: this.options.captureScreenshot,
        platform: this.options.platform
      }
    })
    try {
      await server.start()
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      this.lastError = `启动失败: ${message}`
      throw error
    }
    this.server = server
    this.lastError = null
  }

  async stop(): Promise<void> {
    const server = this.server
    this.server = null
    if (server) {
      try {
        await server.stop()
      } catch {
        // 退出时尽力关闭
      }
    }
  }

  async save(input: unknown): Promise<RemotePcSaveResult> {
    const validated = validateRemotePcConfig(input, this.localIps())
    if (!validated.ok) {
      return { ok: false, saved: false, status: this.status(), error: validated.error }
    }
    await this.stop()
    this.config = validated.config
    this.lastError = null
    try {
      saveRemotePcConfig(this.options.userDataDir, this.config)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      this.lastError = `保存配置失败: ${message}`
      return { ok: false, saved: false, status: this.status(), error: this.lastError }
    }
    if (!this.config.enabled) {
      writeRemotePcDesktopFiles(this.options.desktopDir, this.config)
      return { ok: true, saved: true, status: this.status() }
    }
    try {
      await this.startServer()
      writeRemotePcDesktopFiles(this.options.desktopDir, this.config)
      return { ok: true, saved: true, status: this.status() }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      return { ok: false, saved: true, status: this.status(), error: `服务启动失败: ${message}` }
    }
  }

  newToken(): string {
    return generateRemotePcToken()
  }

  copyConfig(): RemotePcCopyResult {
    if (!this.server?.running) {
      return { ok: false, error: '远程电脑服务未运行' }
    }
    return {
      ok: true,
      text: buildRemotePcAiConfigText(this.config.publicHost, this.config.port, this.config.token)
    }
  }

  infoFilePath(): string {
    return join(this.options.desktopDir, REMOTE_PC_INFO_FILE)
  }
}

import { extractToolEditPreview } from '../../../shared/tool-edit'
import type { ToolEditPreview } from '../../../shared/tool-edit'
import { accessSync, constants as fsConstants, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { basename, delimiter, extname, join, resolve } from 'node:path'
import { homedir } from 'node:os'
import { get as httpGet } from 'node:http'
import { get as httpsGet } from 'node:https'
import type { ChildProcessWithoutNullStreams } from 'node:child_process'
import { createHash } from 'node:crypto'
import type {
  PiEvent,
  PiHistoryEntry,
  PiImageAttachment,
  PiModelView,
  PiProjectFileView,
  PiRouterView,
  PiSessionView,
  PiStartInput,
  PiStartResult,
  PiStateView,
  PiUsageView
} from '../../../shared/ipc'
import { JsonLineDecoder } from '../agent/acp-client'
import { killProcessTree, spawnAgentProcess } from '../agent/agent-process'

// Pi 编程：不复用阳鸽旧 ACP Agent。每个项目直接驱动 `pi --mode rpc`，
// 由主进程做 JSONL 转发；Pi 自己负责模型、工具、会话和扩展。
// 约束：Pi 需要 Node 22.19+，所以这里是外部子进程，不在 Electron 内 import Pi。

const REQUEST_TIMEOUT_MS = 30_000
const MAX_ERROR_CHARS = 400

interface PendingRequest {
  resolve: (value: unknown) => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout>
}

interface PiState {
  projectPath: string
  router: PiRouterView
  models: PiModelView[]
  currentModel: PiModelView | null
  thinkingLevel: string
  thinkingLevels: string[]
  history: PiHistoryEntry[]
  usage?: PiUsageView
  running: boolean
  session: PiSessionView | null
  files: PiProjectFileView[]
}

export interface PiServiceOptions {
  userDataDir: string
  emit: (event: PiEvent) => void
  diagnostics?: (event: string, data?: Record<string, unknown>, error?: unknown) => void
}

export class PiService {
  private child: ChildProcessWithoutNullStreams | null = null
  private state: PiState | null = null
  private pending = new Map<string, PendingRequest>()
  private seq = 0
  private stderrTail = ''
  private disposed = false

  constructor(private readonly options: PiServiceOptions) {}

  async start(input: PiStartInput): Promise<PiStartResult> {
    if (this.disposed) return { ok: false, error: '应用正在退出' }
    const projectPath = input.projectPath.trim()
    if (!projectPath || !existsSync(projectPath)) {
      return { ok: false, error: '项目目录不存在' }
    }
    try {
      if (!statSync(projectPath).isDirectory()) return { ok: false, error: '请选择一个项目文件夹' }
      const command = resolvePiCommand()
      if (!command) {
        return {
          ok: false,
          error: '未找到 Pi。请先安装 Pi（需要 Node 22.19+），或把 pi 加入 PATH。'
        }
      }
      await this.stop()
      const router = normalizeRouter(input.router)
      if (router.mode === 'custom') {
        const models = uniqueModels(router.models, router.modelId)
        if (!/^https?:\/\//i.test(router.baseUrl)) {
          return { ok: false, error: 'API 地址必须以 http:// 或 https:// 开头' }
        }
        if (!router.apiKey) return { ok: false, error: '请填写 API Key' }
        if (!models.length) return { ok: false, error: '请至少填写一个模型 ID' }
        const configDir = join(this.options.userDataDir, 'pi-custom')
        mkdirSync(configDir, { recursive: true })
        writeFileSync(
          join(configDir, 'models.json'),
          JSON.stringify(
            {
              providers: {
                custom: {
                  name: router.name || '自定义 API',
                  baseUrl: router.baseUrl.replace(/\/+$/, ''),
                  api: router.api,
                  apiKey: router.apiKey,
                  models: models.map((id) => ({ id, name: id, reasoning: false }))
                }
              }
            },
            null,
            2
          ),
          'utf8'
        )
        this.spawn(command, projectPath, {
          PI_CODING_AGENT_DIR: configDir,
          PI_OFFLINE: '1'
        })
        const available = await this.getAvailableModels()
        const wanted =
          available.find((item) => item.id === router.modelId) ??
          available.find((item) => models.includes(item.id)) ??
          available[0]
        if (wanted) {
          await this.request('set_model', { provider: wanted.provider, modelId: wanted.id })
        }
        const current = await this.readCurrentModel()
        const thinkingLevels = await this.getAvailableThinkingLevels()
        const thinkingLevel = await this.readThinkingLevel()
        this.state = {
          projectPath,
          router,
          models: available,
          currentModel: current ?? wanted ?? null,
          thinkingLevel,
          thinkingLevels,
          history: [],
          running: true,
          session: null,
          files: []
        }
        this.state.history = await this.readHistory()
        this.state.session = await this.readSession()
        this.state.files = readProjectFiles(projectPath)
        // readHistory 末尾会把最近一次 usage 写回 state（上下文进度）
        if (current) this.emit({ type: 'status', message: `已连接 ${router.name || '自定义 API'} · ${current.name || current.id}` })
        return { ok: true, state: this.view() }
      }
      if (router.mode === 'magpie') {
        const models = await listMagpieModels(router.baseUrl, router.apiKey)
        if (models.length === 0) {
          return { ok: false, error: 'Magpie 没有返回可用模型，请检查网关地址和登录状态' }
        }
        const model = router.modelId ? models.find((item) => item.id === router.modelId) : null
        if (router.modelId && !model) {
          return { ok: false, error: `Magpie 模型不存在：${router.modelId}` }
        }
        const configDir = join(this.options.userDataDir, 'pi-router')
        mkdirSync(configDir, { recursive: true })
        writeFileSync(
          join(configDir, 'models.json'),
          JSON.stringify(
            {
              providers: {
                magpie: {
                  baseUrl: router.baseUrl.replace(/\/+$/, ''),
                  api: 'openai-completions',
                  apiKey: router.apiKey || 'magpie',
                  // Magpie 是 OpenAI 兼容网关；开启 reasoning 才能让 Pi
                  // 暴露思考程度，具体是否生效由上游模型/网关决定。
                  models: models.map((item) => ({
                    id: item.id,
                    name: item.name || item.id,
                    reasoning: true,
                    ...(item.contextWindow ? { contextWindow: item.contextWindow } : {})
                  }))
                }
              }
            },
            null,
            2
          ),
          'utf8'
        )
        this.spawn(command, projectPath, {
          PI_CODING_AGENT_DIR: configDir,
          PI_OFFLINE: '1'
        })
        const available = await this.getAvailableModels()
        const wanted = model ?? available[0]
        if (wanted) {
          // state 尚未建立，不能走会检查 state 的 setModel()。
          await this.request('set_model', { provider: wanted.provider, modelId: wanted.id })
        }
        const current = await this.readCurrentModel()
        const thinkingLevels = await this.getAvailableThinkingLevels()
        const thinkingLevel = await this.readThinkingLevel()
        this.state = {
          projectPath,
          router,
          models: available,
          currentModel: current ?? wanted ?? null,
          thinkingLevel,
          thinkingLevels,
          history: [],
          running: true,
          session: null,
          files: []
        }
        this.state.history = await this.readHistory()
        this.state.session = await this.readSession()
        this.state.files = readProjectFiles(projectPath)
        // readHistory 末尾会把最近一次 usage 写回 state（上下文进度）
        if (current) this.emit({ type: 'status', message: `已连接 Pi · ${current.name || current.id}` })
        return { ok: true, state: this.view() }
      }

      this.spawn(command, projectPath, {})
      const available = await this.getAvailableModels()
      const current = await this.readCurrentModel()
      const thinkingLevels = await this.getAvailableThinkingLevels()
      const thinkingLevel = await this.readThinkingLevel()
      this.state = {
        projectPath,
        router,
        models: available,
        currentModel: current ?? available[0] ?? null,
        thinkingLevel,
        thinkingLevels,
        history: [],
        running: true,
        session: null,
        files: []
      }
      this.state.history = await this.readHistory()
      this.state.session = await this.readSession()
      this.state.files = readProjectFiles(projectPath)
        // readHistory 末尾会把最近一次 usage 写回 state（上下文进度）
      if (current) this.emit({ type: 'status', message: `已连接 Pi · ${current.name || current.id}` })
      return { ok: true, state: this.view() }
    } catch (error) {
      const message = errorText(error)
      await this.stop()
      this.options.diagnostics?.('pi.start', { projectPath }, error)
      return { ok: false, error: message }
    }
  }

  async prompt(text: string, images: PiImageAttachment[] = []): Promise<PiStartResult> {
    if (!this.child || !this.state) return { ok: false, error: 'Pi 尚未启动' }
    const trimmed = text.trim()
    if (!trimmed) return { ok: false, error: '输入不能为空' }
    try {
      const payload: Record<string, unknown> = { message: trimmed }
      const imageContent = toPiImages(images)
      if (imageContent.length) payload.images = imageContent
      const response = await this.request('prompt', payload)
      const data = response as { disposition?: string } | null
      const disposition = data?.disposition
      if (disposition === 'started' || disposition === 'queued') {
        this.state.running = true
      }
      return { ok: true, state: this.view() }
    } catch (error) {
      return { ok: false, error: errorText(error) }
    }
  }

  async followUp(
    text: string,
    mode: 'steer' | 'followUp',
    images: PiImageAttachment[] = []
  ): Promise<PiStartResult> {
    if (!this.child || !this.state) return { ok: false, error: 'Pi 尚未启动' }
    const trimmed = text.trim()
    if (!trimmed) return { ok: false, error: '输入不能为空' }
    try {
      const payload: Record<string, unknown> = { message: trimmed }
      const imageContent = toPiImages(images)
      if (imageContent.length) payload.images = imageContent
      const response = await this.request(mode === 'steer' ? 'steer' : 'follow_up', payload)
      const data = response as { disposition?: string } | null
      if (data?.disposition === 'started' || data?.disposition === 'queued' || mode === 'followUp') {
        this.state.running = true
      }
      return { ok: true, state: this.view() }
    } catch (error) {
      return { ok: false, error: errorText(error) }
    }
  }

  async getStateView(): Promise<PiStateView | null> {
    if (!this.child || !this.state) return null
    try {
      await this.refreshSession()
      return this.view()
    } catch {
      return this.view()
    }
  }

  async listSessions(): Promise<PiSessionView[]> {
    if (!this.state) return []
    const current = this.state.session
    const sessions = listPiSessions(this.options.userDataDir, this.state.projectPath)
    if (current && !sessions.some((item) => item.file === current.file)) sessions.unshift(current)
    return sessions
  }

  async newSession(): Promise<PiStartResult> {
    if (!this.child || !this.state) return { ok: false, error: 'Pi 尚未启动' }
    try {
      if (await this.isStreaming()) return { ok: false, error: '请先停止当前任务，再新建会话' }
      const response = await this.request('new_session')
      const cancelled = (response as { cancelled?: unknown } | null)?.cancelled === true
      if (cancelled) return { ok: false, error: 'Pi 取消了新建会话' }
      await this.refreshSession()
      return { ok: true, state: this.view() }
    } catch (error) {
      return { ok: false, error: errorText(error) }
    }
  }

  async switchSession(file: string): Promise<PiStartResult> {
    if (!this.child || !this.state) return { ok: false, error: 'Pi 尚未启动' }
    try {
      const sessionDir = resolve(join(this.options.userDataDir, 'pi-sessions'))
      const target = resolve(file)
      const targetKey = normalizeCwd(target)
      const dirKey = normalizeCwd(sessionDir)
      if (targetKey !== dirKey && !targetKey.startsWith(`${dirKey}${process.platform === 'win32' ? '\\' : '/'}`)) {
        return { ok: false, error: '会话路径不合法' }
      }
      if (!existsSync(target) || !statSync(target).isFile()) return { ok: false, error: '会话文件不存在' }
      const meta = readSessionMeta(target)
      if (!meta || normalizeCwd(meta.cwd) !== normalizeCwd(this.state.projectPath)) {
        return { ok: false, error: '会话不属于当前项目' }
      }
      if (await this.isStreaming()) return { ok: false, error: '请先停止当前任务，再切换会话' }
      const response = await this.request('switch_session', { sessionPath: target })
      const cancelled = (response as { cancelled?: unknown } | null)?.cancelled === true
      if (cancelled) return { ok: false, error: 'Pi 取消了切换会话' }
      await this.refreshSession()
      return { ok: true, state: this.view() }
    } catch (error) {
      return { ok: false, error: errorText(error) }
    }
  }

  private async isStreaming(): Promise<boolean> {
    try {
      const response = await this.request('get_state')
      return (response as { isStreaming?: unknown } | null)?.isStreaming === true
    } catch {
      return false
    }
  }

  private async refreshSession(): Promise<void> {
    if (!this.state) return
    const response = (await this.request('get_state')) as Record<string, unknown> | null
    if (response) {
      const model = normalizeModel(response.model)
      if (model) this.state.currentModel = model
      if (typeof response.thinkingLevel === 'string' && response.thinkingLevel) {
        this.state.thinkingLevel = response.thinkingLevel
      }
      const sessionId = typeof response.sessionId === 'string' ? response.sessionId : ''
      const sessionFile = typeof response.sessionFile === 'string' ? response.sessionFile : ''
      if (sessionId || sessionFile) {
        const previous = this.state.session
        const sameSession = Boolean(previous && (!sessionId || previous.id === sessionId))
        this.state.session = sessionView(
          sessionId || previous?.id || sessionIdFor(this.state.projectPath),
          sessionFile || previous?.file || '',
          sameSession ? previous?.createdAt ?? 0 : 0,
          sameSession ? previous?.title ?? '' : '新会话'
        )
      }
    }
    this.state.history = await this.readHistory()
    this.state.session = this.state.session ?? (await this.readSession())
    this.state.files = readProjectFiles(this.state.projectPath)
  }

  private async readSession(): Promise<PiSessionView | null> {
    if (!this.state) return null
    try {
      const response = (await this.request('get_state')) as Record<string, unknown> | null
      const id = typeof response?.sessionId === 'string' ? response.sessionId : ''
      const file = typeof response?.sessionFile === 'string' ? response.sessionFile : ''
      if (!id && !file) return null
      return sessionView(
        id || sessionIdFor(this.state.projectPath),
        file,
        this.state.session?.createdAt ?? 0,
        this.state.session?.title ?? ''
      )
    } catch {
      return null
    }
  }

  async abort(): Promise<boolean> {
    if (!this.child) return false
    try {
      await this.request('abort')
      return true
    } catch {
      return false
    }
  }

  async setModel(provider: string, modelId: string): Promise<PiStartResult> {
    if (!this.child || !this.state) return { ok: false, error: 'Pi 尚未启动' }
    try {
      const response = await this.request('set_model', { provider, modelId })
      const model = normalizeModel(response)
      if (model) this.state.currentModel = model
      const levels = await this.getAvailableThinkingLevels()
      if (levels.length) this.state.thinkingLevels = levels
      const level = await this.readThinkingLevel()
      if (level) this.state.thinkingLevel = level
      return { ok: true, state: this.view() }
    } catch (error) {
      return { ok: false, error: errorText(error) }
    }
  }

  async setThinkingLevel(level: string): Promise<PiStartResult> {
    if (!this.child || !this.state) return { ok: false, error: 'Pi 尚未启动' }
    const next = level.trim()
    if (!next) return { ok: false, error: '思考程度不合法' }
    if (this.state.thinkingLevels.length && !this.state.thinkingLevels.includes(next)) {
      return { ok: false, error: `当前模型不支持思考程度：${next}` }
    }
    try {
      await this.request('set_thinking_level', { level: next })
      this.state.thinkingLevel = next
      return { ok: true, state: this.view() }
    } catch (error) {
      return { ok: false, error: errorText(error) }
    }
  }

  async stop(): Promise<void> {
    const child = this.child
    this.child = null
    this.state = null
    this.stderrTail = ''
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer)
      pending.reject(new Error('Pi 已停止'))
    }
    this.pending.clear()
    if (!child) return
    try {
      if (!child.stdin.destroyed) child.stdin.end()
    } catch {
      // ignore
    }
    await killProcessTree(child.pid)
  }

  dispose(): void {
    this.disposed = true
    void this.stop()
  }

  private spawn(command: string, cwd: string, extraEnv: NodeJS.ProcessEnv): void {
    // 每个项目固定一个会话 ID：退出阳鸽后再次打开同一项目会继续同一上下文。
    // 会话目录放在应用 userData 下，避免与用户自己的 Pi CLI 会话混在一起。
    const sessionDir = join(this.options.userDataDir, 'pi-sessions')
    mkdirSync(sessionDir, { recursive: true })
    const child = spawnAgentProcess({
      command,
      args: [
        '--mode',
        'rpc',
        '--no-approve',
        '--session-dir',
        sessionDir,
        '--session-id',
        sessionIdFor(cwd)
      ],
      cwd,
      env: extraEnv
    })
    this.child = child
    this.stderrTail = ''
    const decoder = new JsonLineDecoder()
    child.stdout.on('data', (chunk: Buffer) => {
      let lines: string[] = []
      try {
        lines = decoder.push(chunk)
      } catch (error) {
        this.emit({ type: 'error', message: errorText(error) })
        return
      }
      for (const line of lines) this.onLine(line)
    })
    child.stderr.on('data', (chunk: Buffer) => {
      this.stderrTail = (this.stderrTail + chunk.toString('utf8')).slice(-4000)
      this.options.diagnostics?.('pi.stderr', { text: this.stderrTail.slice(-400) })
    })
    child.once('error', (error) => {
      this.emit({ type: 'error', message: errorText(error) })
    })
    child.once('exit', (code, signal) => {
      const wasCurrent = this.child === child
      if (wasCurrent) {
        this.child = null
        if (this.state) this.state.running = false
      }
      for (const pending of this.pending.values()) {
        clearTimeout(pending.timer)
        pending.reject(new Error(`Pi 已退出（${code ?? signal ?? 'unknown'}）`))
      }
      this.pending.clear()
      if (wasCurrent && !this.disposed) {
        const tail = this.stderrTail.trim()
        this.emit({
          type: 'error',
          message: tail
            ? `Pi 已退出：${tail.slice(-MAX_ERROR_CHARS)}`
            : `Pi 已退出（${code ?? signal ?? 'unknown'}）`
        })
      }
    })
  }

  private onLine(line: string): void {
    let record: Record<string, unknown>
    try {
      record = JSON.parse(line) as Record<string, unknown>
    } catch {
      return
    }
    if (record.type === 'response' && typeof record.id === 'string') {
      const pending = this.pending.get(record.id)
      if (!pending) return
      this.pending.delete(record.id)
      clearTimeout(pending.timer)
      if (record.success === false) pending.reject(new Error(String(record.error ?? 'Pi 命令失败')))
      else pending.resolve(record.data ?? null)
      return
    }
    this.onEvent(record)
  }

  private onEvent(record: Record<string, unknown>): void {
    const type = record.type
    if (type === 'message_update') {
      const usage = usageView(record.usage, this.state?.currentModel?.contextWindow ?? 0)
      if (usage) { if (this.state) this.state.usage = usage; this.emit({ type: 'usage', usage }) }
      const update = record.assistantMessageEvent as Record<string, unknown> | undefined
      if (update?.type === 'thinking_start') {
        this.emit({ type: 'thinking_start', startedAt: Date.now() })
      } else if (update?.type === 'thinking_delta' && typeof update.delta === 'string') {
        this.emit({ type: 'thinking_delta', delta: update.delta })
      } else if (update?.type === 'thinking_end' && typeof update.content === 'string') {
        this.emit({ type: 'thinking_end', text: update.content })
      } else if (update?.type === 'text_delta' && typeof update.delta === 'string') {
        this.emit({ type: 'assistant_delta', delta: update.delta })
      }
      return
    }
    if (type === 'message_end') {
      const message = record.message as Record<string, unknown> | undefined
      if (message?.role === 'assistant') {
        const usage = usageView(message.usage, this.state?.currentModel?.contextWindow ?? 0)
        if (usage) { if (this.state) this.state.usage = usage; this.emit({ type: 'usage', usage }) }
        const text = messageText(message)
        if (text) this.emit({ type: 'assistant_end', text })
      }
      return
    }
    if (type === 'tool_execution_start') {
      this.emit({
        type: 'tool_start',
        toolCallId: String(record.toolCallId ?? ''),
        toolName: String(record.toolName ?? 'tool'),
        args: record.args,
        startedAt: Date.now()
      })
      return
    }
    if (type === 'tool_execution_end') {
      this.emit({
        type: 'tool_end',
        toolCallId: String(record.toolCallId ?? ''),
        toolName: String(record.toolName ?? 'tool'),
        isError: record.isError === true,
        result: formatToolResult(record.result),
        durationMs: typeof record.durationMs === 'number' && Number.isFinite(record.durationMs) ? Math.max(0, Math.round(record.durationMs)) : undefined
      })
      return
    }
    if (type === 'agent_settled') {
      // 一次回复结束只表示本轮空闲；Pi 子进程仍然可继续接收模型切换和下一轮提示。
      this.emit({ type: 'settled', aborted: record.aborted === true })
    }
  }

  private request(type: string, payload: Record<string, unknown> = {}): Promise<unknown> {
    const child = this.child
    if (!child) return Promise.reject(new Error('Pi 尚未启动'))
    const id = `pi-${++this.seq}`
    const message = { id, type, ...payload }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`Pi 命令超时：${type}`))
      }, REQUEST_TIMEOUT_MS)
      timer.unref?.()
      this.pending.set(id, { resolve, reject, timer })
      try {
        child.stdin.write(`${JSON.stringify(message)}\n`, 'utf8')
      } catch (error) {
        clearTimeout(timer)
        this.pending.delete(id)
        reject(error instanceof Error ? error : new Error(String(error)))
      }
    })
  }

  private async getAvailableModels(): Promise<PiModelView[]> {
    const response = await this.request('get_available_models')
    const raw = (response as { models?: unknown })?.models
    if (!Array.isArray(raw)) return []
    return raw.map(normalizeModel).filter((item): item is PiModelView => item !== null)
  }

  private async readCurrentModel(): Promise<PiModelView | null> {
    try {
      const response = await this.request('get_state')
      return normalizeModel((response as { model?: unknown })?.model)
    } catch {
      return null
    }
  }

  private async getAvailableThinkingLevels(): Promise<string[]> {
    try {
      const response = await this.request('get_available_thinking_levels')
      const raw = (response as { levels?: unknown })?.levels
      if (!Array.isArray(raw)) return []
      return raw.filter((item): item is string => typeof item === 'string' && item.length > 0)
    } catch {
      return []
    }
  }

  private async readThinkingLevel(): Promise<string> {
    try {
      const response = await this.request('get_state')
      const level = (response as { thinkingLevel?: unknown })?.thinkingLevel
      return typeof level === 'string' ? level : ''
    } catch {
      return ''
    }
  }

  private view(): PiStateView {
    const state = this.state
    return {
      projectPath: state?.projectPath ?? '',
      models: state?.models ?? [],
      currentModel: state?.currentModel ?? null,
      thinkingLevel: state?.thinkingLevel ?? '',
      thinkingLevels: state?.thinkingLevels ?? [],
      history: state?.history ?? [],
      usage: state?.usage,
      running: state?.running === true,
      session: state?.session ?? null,
      files: state?.files ?? []
    }
  }

  private async readHistory(): Promise<PiHistoryEntry[]> {
    try {
      const response = (await this.request('get_entries')) as
        | { entries?: unknown; leafId?: unknown }
        | null
      const rawEntries = Array.isArray(response?.entries) ? response.entries : []
      const entries = rawEntries.filter((entry): entry is Record<string, unknown> => {
        if (typeof entry !== 'object' || entry === null) return false
        return typeof (entry as { id?: unknown }).id === 'string'
      })
      const byId = new Map(entries.map((entry) => [String(entry.id), entry]))
      let active = entries
      const leafId = typeof response?.leafId === 'string' ? response.leafId : ''
      if (leafId) {
        const chain: Record<string, unknown>[] = []
        const seen = new Set<string>()
        let cursor: string | null = leafId
        while (cursor && !seen.has(cursor)) {
          const entry = byId.get(cursor)
          if (!entry) break
          seen.add(cursor)
          chain.push(entry)
          cursor = typeof entry.parentId === 'string' ? entry.parentId : null
        }
        if (chain.length > 0) active = chain.reverse()
      }

      // 先从 assistant 的 toolCall block 建立参数表，工具结果本身不带参数。
      const calls = new Map<string, { name: string; args: string; editPreview?: ToolEditPreview }>()
      for (const entry of active) {
        const rawMessage = entry.message
        if (
          entry.type !== 'message' ||
          typeof rawMessage !== 'object' ||
          rawMessage === null
        ) {
          continue
        }
        const message = rawMessage as Record<string, unknown>
        if (message.role !== 'assistant' || !Array.isArray(message.content)) continue
        for (const rawBlock of message.content) {
          if (typeof rawBlock !== 'object' || rawBlock === null) continue
          const block = rawBlock as Record<string, unknown>
          if (block.type !== 'toolCall' || typeof block.id !== 'string') continue
          const callName = typeof block.name === 'string' ? block.name : 'tool'
          calls.set(block.id, {
            name: callName,
            args: argsPreview(block.arguments),
            // 截断前算好：argsPreview 末尾会加 …，之后 JSON.parse 必失败。
            editPreview: extractToolEditPreview(callName, block.arguments) ?? undefined
          })
        }
      }

      const history: PiHistoryEntry[] = []
      for (const entry of active) {
        const rawMessage = entry.message
        if (
          entry.type !== 'message' ||
          typeof rawMessage !== 'object' ||
          rawMessage === null
        ) {
          continue
        }
        const message = rawMessage as Record<string, unknown>
        const role = message.role
        if (role === 'user') {
          const text = messageText(message)
          if (text.trim()) history.push({ kind: 'user', text })
          continue
        }
        if (role === 'assistant') {
          const usage = usageView(message.usage, this.state?.currentModel?.contextWindow ?? 0)
          if (usage && this.state) this.state.usage = usage
          const thinking = messageThinking(message)
          if (thinking.trim()) history.push({ kind: 'thinking', text: thinking })
          const text = messageText(message)
          if (text.trim()) history.push({ kind: 'assistant', text })
          continue
        }
        if (role !== 'toolResult' && role !== 'tool') continue
        const toolCallId = typeof message.toolCallId === 'string' ? message.toolCallId : ''
        const call = toolCallId ? calls.get(toolCallId) : undefined
        history.push({
          kind: 'tool',
          toolCallId,
          toolName:
            typeof message.toolName === 'string'
              ? message.toolName
              : call?.name ?? 'tool',
          args: call?.args ?? '',
          result: formatToolResult(message),
          state: message.isError === true ? 'error' : 'done',
          editPreview: call?.editPreview
        })
      }
      return history
    } catch {
      return []
    }
  }

  private emit(event: PiEvent): void {
    this.options.emit(event)
  }
}

export function normalizeRouter(input: PiRouterView): PiRouterView {
  const mode = input.mode === 'magpie' || input.mode === 'custom' ? input.mode : 'pi'
  const models = Array.isArray(input.models)
    ? [...new Set(input.models.filter((item): item is string => typeof item === 'string').map((item) => item.trim()).filter(Boolean))]
    : []
  return {
    mode,
    name: typeof input.name === 'string' ? input.name.trim() : '',
    api: input.api === 'anthropic-messages' ? 'anthropic-messages' : 'openai-completions',
    baseUrl: typeof input.baseUrl === 'string' ? input.baseUrl.trim() : '',
    apiKey: typeof input.apiKey === 'string' ? input.apiKey.trim() : '',
    modelId: typeof input.modelId === 'string' ? input.modelId.trim() : '',
    models
  }
}

function uniqueModels(models: string[], selected: string): string[] {
  const result = [...new Set([...models, selected].map((item) => item.trim()).filter(Boolean))]
  return result
}

export async function listMagpieModels(baseUrl: string, apiKey: string): Promise<PiModelView[]> {
  const base = baseUrl.trim().replace(/\/+$/, '')
  if (!/^https?:\/\//i.test(base)) throw new Error('Magpie 地址必须是 http(s) URL')
  const endpoint = base.endsWith('/v1') ? `${base}/models` : `${base}/v1/models`
  const url = new URL(endpoint)
  const get = url.protocol === 'https:' ? httpsGet : httpGet
  return new Promise((resolve, reject) => {
    const req = get(
      url,
      {
        headers: {
          accept: 'application/json',
          ...(apiKey.trim() ? { authorization: `Bearer ${apiKey.trim()}` } : {})
        },
        timeout: 6000
      },
      (res) => {
        let text = ''
        res.setEncoding('utf8')
        res.on('data', (chunk: string) => {
          text += chunk
          if (text.length > 2_000_000) req.destroy(new Error('Magpie 模型列表过大'))
        })
        res.on('end', () => {
          if ((res.statusCode ?? 0) < 200 || (res.statusCode ?? 0) >= 300) {
            reject(new Error(`Magpie HTTP ${res.statusCode ?? 0}`))
            return
          }
          try {
            const parsed = JSON.parse(text) as { data?: unknown }
            const data = Array.isArray(parsed.data) ? parsed.data : []
            resolve(
              data
                .map((item) => {
                  if (!item || typeof item !== 'object') return null
                  const raw = item as Record<string, unknown>
                  const id = typeof raw.id === 'string' ? raw.id : ''
                  if (!id) return null
                  const contextWindow = [raw.context_window, raw.contextWindow, raw.context_length, raw.contextLength, raw.max_input_tokens, raw.maxInputTokens]
                    .find((value): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0)
                  return {
                    provider: 'magpie',
                    id,
                    name:
                      typeof raw.display_name === 'string'
                        ? raw.display_name
                        : typeof raw.name === 'string'
                          ? raw.name
                          : id,
                    ...(contextWindow ? { contextWindow: Math.round(contextWindow) } : {})
                  } satisfies PiModelView
                })
                .filter((item): item is PiModelView => item !== null)
            )
          } catch (error) {
            reject(error instanceof Error ? error : new Error(String(error)))
          }
        })
      }
    )
    req.on('timeout', () => req.destroy(new Error('Magpie 连接超时')))
    req.on('error', reject)
  })
}

function normalizeModel(value: unknown): PiModelView | null {
  if (!value || typeof value !== 'object') return null
  const model = value as Record<string, unknown>
  const provider = typeof model.provider === 'string' ? model.provider : ''
  const id = typeof model.id === 'string' ? model.id : ''
  if (!provider || !id) return null
  const contextWindow = typeof model.contextWindow === 'number' && Number.isFinite(model.contextWindow) && model.contextWindow > 0
    ? Math.round(model.contextWindow)
    : typeof model.context_window === 'number' && Number.isFinite(model.context_window) && model.context_window > 0
      ? Math.round(model.context_window)
      : undefined
  return {
    provider,
    id,
    name: typeof model.name === 'string' && model.name ? model.name : id,
    ...(contextWindow ? { contextWindow } : {})
  }
}

function usageView(value: unknown, contextWindow: number): PiUsageView | null {
  if (!value || typeof value !== 'object') return null
  const raw = value as Record<string, unknown>
  const num = (key: string): number => typeof raw[key] === 'number' && Number.isFinite(raw[key]) ? Math.max(0, Math.round(raw[key] as number)) : 0
  const totalTokens = num('totalTokens') || num('input') + num('cacheRead') + num('output')
  if (!totalTokens) return null
  const cost = (() => {
    const rawCost = raw.cost
    if (typeof rawCost === 'number' && Number.isFinite(rawCost)) return Math.max(0, rawCost)
    if (rawCost && typeof rawCost === 'object' && typeof (rawCost as Record<string, unknown>).total === 'number') return Math.max(0, (rawCost as Record<string, number>).total)
    return undefined
  })()
  return {
    input: num('input'), output: num('output'), cacheRead: num('cacheRead'), cacheWrite: num('cacheWrite'),
    totalTokens, contextWindow: contextWindow > 0 ? contextWindow : 0,
    ...(cost !== undefined ? { cost } : {})
  }
}

function formatToolResult(value: unknown): string | undefined {
  if (value == null) return undefined
  let text = ''
  if (typeof value === 'string') text = value
  else if (typeof value === 'object') {
    const content = (value as Record<string, unknown>).content
    if (Array.isArray(content)) {
      text = content.map(item => {
        if (typeof item === 'string') return item
        if (item && typeof item === 'object' && typeof (item as Record<string, unknown>).text === 'string') return String((item as Record<string, unknown>).text)
        return ''
      }).filter(Boolean).join('\n')
    }
    if (!text) { try { text = JSON.stringify(value) ?? '' } catch { text = String(value) } }
  } else text = String(value)
  text = text.trim()
  if (!text) return undefined
  return text.length > 16_000 ? `${text.slice(0, 16_000)}\n…` : text
}

function errorText(error: unknown): string {
  if (error instanceof Error) return error.message.slice(0, MAX_ERROR_CHARS)
  return String(error).slice(0, MAX_ERROR_CHARS)
}

function messageThinking(message: Record<string, unknown>): string {
  const content = message.content
  if (!Array.isArray(content)) return ''
  return content.map(block => {
    if (!block || typeof block !== 'object') return ''
    const item = block as Record<string, unknown>
    if (item.type !== 'thinking' && item.type !== 'reasoning') return ''
    return typeof item.text === 'string' ? item.text : ''
  }).filter(Boolean).join('\n')
}

function toPiImages(images: PiImageAttachment[]): Array<{ type: 'image'; data: string; mimeType: string }> {
  return images
    .filter(
      (image) =>
        image &&
        typeof image.data === 'string' &&
        image.data.length > 0 &&
        image.data.length <= 12 * 1024 * 1024 &&
        typeof image.mimeType === 'string' &&
        /^image\/(?:png|jpeg|webp|gif)$/i.test(image.mimeType)
    )
    .slice(0, 6)
    .map((image) => ({ type: 'image' as const, data: image.data, mimeType: image.mimeType }))
}

function argsPreview(value: unknown): string {
  if (value == null) return ''
  let text: string
  try {
    text = typeof value === 'string' ? value : JSON.stringify(value) ?? ''
  } catch {
    text = String(value)
  }
  if (!text || text === '{}') return ''
  return text.length > 4000 ? `${text.slice(0, 4000)}…` : text
}

function sessionIdFor(projectPath: string): string {
  const normalized = projectPath.replace(/[\\/]+$/, '').toLowerCase()
  return `yangge-${createHash('sha256').update(normalized).digest('hex').slice(0, 24)}`
}

function normalizeCwd(path: string): string {
  return resolve(path).replace(/[\\/]+$/, '').toLowerCase()
}

interface SessionMeta {
  id: string
  cwd: string
  createdAt: number
  title: string
}

function readSessionMeta(file: string): SessionMeta | null {
  try {
    const text = readFileSync(file, 'utf8').slice(0, 512 * 1024)
    const lines = text.split(/\r?\n/)
    let header: Record<string, unknown> | null = null
    let title = ''
    for (const line of lines) {
      if (!line.trim()) continue
      let record: Record<string, unknown>
      try {
        record = JSON.parse(line) as Record<string, unknown>
      } catch {
        continue
      }
      if (!header && record.type === 'session') header = record
      const message = record.type === 'message' ? record.message : null
      if (!title && message && typeof message === 'object') {
        const raw = message as Record<string, unknown>
        if (raw.role === 'user') {
          const text = messageText(raw).trim()
          if (text) title = text.length > 80 ? `${text.slice(0, 80)}…` : text
        }
      }
      if (header && title) break
    }
    if (!header) return null
    const timestamp = typeof header.timestamp === 'string' ? Date.parse(header.timestamp) : Number.NaN
    const stats = statSync(file)
    return {
      id: typeof header.id === 'string' ? header.id : basename(file, '.jsonl').split('_').pop() ?? '',
      cwd: typeof header.cwd === 'string' ? header.cwd : '',
      createdAt: Number.isFinite(timestamp) ? timestamp : stats.birthtimeMs || stats.mtimeMs,
      title: title || '未命名会话'
    }
  } catch {
    return null
  }
}

function sessionView(
  id: string,
  file: string,
  fallbackCreatedAt: number,
  fallbackTitle: string
): PiSessionView {
  const meta = file && existsSync(file) ? readSessionMeta(file) : null
  return {
    id: meta?.id || id,
    file,
    createdAt: meta?.createdAt || fallbackCreatedAt || Date.now(),
    title: meta?.title || fallbackTitle || '新会话'
  }
}

function listPiSessions(userDataDir: string, projectPath: string): PiSessionView[] {
  const sessionDir = join(userDataDir, 'pi-sessions')
  let names: string[] = []
  try {
    names = readdirSync(sessionDir).filter((name) => name.endsWith('.jsonl'))
  } catch {
    return []
  }
  const wanted = normalizeCwd(projectPath)
  const sessions: PiSessionView[] = []
  for (const name of names) {
    const file = join(sessionDir, name)
    const meta = readSessionMeta(file)
    if (!meta || normalizeCwd(meta.cwd) !== wanted) continue
    sessions.push({ id: meta.id, file, createdAt: meta.createdAt, title: meta.title })
  }
  return sessions.sort((a, b) => b.createdAt - a.createdAt).slice(0, 40)
}

function readProjectFiles(projectPath: string): PiProjectFileView[] {
  const skipped: Record<string, true> = {
    '.git': true,
    '.hg': true,
    '.svn': true,
    'node_modules': true,
    out: true,
    dist: true,
    release: true,
    build: true,
    '.next': true,
    '.nuxt': true,
    '.superpowers': true,
    '.zcode': true
  }
  try {
    const entries = readdirSync(projectPath, { withFileTypes: true })
      .filter((entry) => !skipped[entry.name])
      .slice(0, 80)
    const files: PiProjectFileView[] = []
    for (const entry of entries) {
      const path = join(projectPath, entry.name)
      try {
        const stats = statSync(path)
        files.push({
          name: entry.name,
          path,
          size: entry.isDirectory() ? 0 : stats.size,
          modifiedAt: stats.mtimeMs,
          isDirectory: entry.isDirectory()
        })
      } catch {
        // 文件在扫描过程中消失时忽略。
      }
    }
    return files
      .sort((a, b) => Number(b.isDirectory) - Number(a.isDirectory) || b.modifiedAt - a.modifiedAt)
      .slice(0, 30)
  } catch {
    return []
  }
}

function messageText(message: Record<string, unknown>): string {
  const content = message.content
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .map((block) => {
      if (!block || typeof block !== 'object') return ''
      const raw = block as Record<string, unknown>
      return raw.type === 'text' && typeof raw.text === 'string' ? raw.text : ''
    })
    .join('')
}

export function resolvePiCommand(): string | null {
  const names = process.platform === 'win32' ? ['pi.cmd', 'pi.exe', 'pi'] : ['pi']
  const dirs = (process.env.PATH ?? process.env.Path ?? '')
    .split(delimiter)
    .filter(Boolean)
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA
    const localAppData = process.env.LOCALAPPDATA
    if (appData) dirs.push(join(appData, 'npm'))
    if (localAppData) dirs.push(join(localAppData, 'npm'))
    if (process.env.PNPM_HOME) dirs.push(process.env.PNPM_HOME)
  } else {
    dirs.push(join(homedir(), '.local', 'bin'), '/usr/local/bin', '/usr/bin')
  }
  for (const dir of dirs) {
    for (const name of names) {
      const path = join(dir, name)
      try {
        accessSync(path, fsConstants.F_OK)
        if (extname(path) === '.cmd' || extname(path) === '.exe' || process.platform !== 'win32') {
          return path
        }
      } catch {
        // next
      }
    }
  }
  return null
}

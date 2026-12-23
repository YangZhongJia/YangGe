import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { chmodSync, mkdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import type { MessageView } from '../../shared/ipc'
import { LocalApiEventHub, type LocalApiCancelSignal } from './event-hub'
import type { LocalApiPort, LocalApiSendImageInput, LocalApiSendInput } from './ports'

export interface LocalApiServerOptions {
  userDataDir: string
  port: LocalApiPort
}

const MAX_BODY_BYTES = 64 * 1024
const BODY_READ_TIMEOUT_MS = 10_000

interface JsonSuccess {
  ok: true
  data: unknown
}

interface JsonFailure {
  ok: false
  error: { code: string; message: string }
}

type JsonBody = JsonSuccess | JsonFailure

interface ManagedSocket {
  destroy(): void
  on(event: string, listener: (...args: unknown[]) => void): unknown
}

interface ConnectionState {
  server: Server
  sockets: Set<ManagedSocket>
}

class CancelToken implements LocalApiCancelSignal {
  private abortedFlag = false
  private listeners = new Set<() => void>()

  get aborted(): boolean {
    return this.abortedFlag
  }

  addEventListener(_type: string, listener: () => void): void {
    if (this.abortedFlag) {
      listener()
      return
    }
    this.listeners.add(listener)
  }

  removeEventListener(_type: string, listener: () => void): void {
    this.listeners.delete(listener)
  }

  abort(): void {
    if (this.abortedFlag) return
    this.abortedFlag = true
    const pending = Array.from(this.listeners)
    this.listeners.clear()
    for (const listener of pending) listener()
  }
}

function sendJson(res: ServerResponse, status: number, body: JsonBody): void {
  if (res.writableEnded || res.destroyed) return
  const payload = JSON.stringify(body)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    Connection: 'close',
    'Content-Length': Buffer.byteLength(payload)
  })
  res.end(payload)
}

function fail(res: ServerResponse, status: number, code: string, message: string): void {
  sendJson(res, status, { ok: false, error: { code, message } })
}

function ok(res: ServerResponse, data: unknown): void {
  sendJson(res, 200, { ok: true, data })
}

type BodyReadResult =
  | { ok: true; text: string }
  | { ok: false; kind: 'too_large' | 'invalid' }

function readBody(req: IncomingMessage): Promise<BodyReadResult> {
  return new Promise<BodyReadResult>((resolve) => {
    const chunks: Buffer[] = []
    let size = 0
    let settled = false
    let timer: ReturnType<typeof setTimeout> | null = null

    function cleanup(): void {
      if (timer) {
        clearTimeout(timer)
        timer = null
      }
      req.removeListener('data', onData)
      req.removeListener('end', onEnd)
      req.removeListener('close', onClose)
      req.removeListener('aborted', onAbort)
      req.removeListener('error', onError)
    }

    function finish(result: BodyReadResult): void {
      if (settled) return
      settled = true
      cleanup()
      resolve(result)
    }

    function onData(chunk: Buffer | string): void {
      if (settled) return
      const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk
      size += buf.length
      if (size > MAX_BODY_BYTES) {
        chunks.length = 0
        finish({ ok: false, kind: 'too_large' })
        return
      }
      chunks.push(buf)
    }

    function onEnd(): void {
      finish({ ok: true, text: Buffer.concat(chunks).toString('utf8') })
    }

    function onClose(): void {
      finish({ ok: false, kind: 'invalid' })
    }

    function onAbort(): void {
      finish({ ok: false, kind: 'invalid' })
    }

    function onError(): void {
      finish({ ok: false, kind: 'invalid' })
    }

    req.on('data', onData)
    req.on('end', onEnd)
    req.on('close', onClose)
    req.on('aborted', onAbort)
    req.on('error', onError)
    timer = setTimeout(() => {
      finish({ ok: false, kind: 'invalid' })
    }, BODY_READ_TIMEOUT_MS)
    const maybeUnref = timer as unknown as { unref?: () => void }
    if (typeof maybeUnref.unref === 'function') maybeUnref.unref()
  })
}

function parseStrictNonNegativeInteger(raw: string): number | null {
  if (!/^\d+$/.test(raw)) return null
  const value = Number(raw)
  if (!Number.isSafeInteger(value) || value < 0) return null
  return value
}

function parseStrictLimit(raw: string): number | null {
  if (!/^\d+$/.test(raw)) return null
  const value = Number(raw)
  if (!Number.isSafeInteger(value) || value < 1 || value > 200) return null
  return value
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export class LocalApiServer {
  private readonly userDataDir: string
  private readonly provider: LocalApiPort
  private readonly hub = new LocalApiEventHub()
  private connection: ConnectionState | null = null
  private runtimeFile: string | null = null
  private listenPort: number | null = null
  private runningFlag = false
  private starting: Promise<void> | null = null
  private stopping: Promise<void> | null = null

  constructor(options: LocalApiServerOptions) {
    this.userDataDir = options.userDataDir
    this.provider = options.port
  }

  get running(): boolean {
    return this.runningFlag
  }

  get port(): number | null {
    return this.listenPort
  }

  start(): Promise<void> {
    if (this.runningFlag) return Promise.resolve()
    if (this.starting) return this.starting
    const run = async (): Promise<void> => {
      if (this.stopping) {
        try {
          await this.stopping
        } catch {
          // 上一轮停止失败也继续尝试启动
        }
      }
      if (this.runningFlag) return
      await this.doStart()
    }
    const promise = run().finally(() => {
      if (this.starting === promise) this.starting = null
    })
    this.starting = promise
    return promise
  }

  stop(): Promise<void> {
    if (this.stopping) return this.stopping
    const promise = this.doStop().finally(() => {
      if (this.stopping === promise) this.stopping = null
    })
    this.stopping = promise
    return promise
  }

  publishMessage(message: MessageView): void {
    this.hub.publish({ type: 'message', message })
  }

  publishStatus(id: string, status: MessageView['status']): void {
    this.hub.publish({ type: 'message-status', id, status })
  }

  private async doStart(): Promise<void> {
    const token = randomBytes(32).toString('hex')
    const server = createServer((req, res) => {
      void this.handle(req, res, token)
    })
    const sockets: Set<ManagedSocket> = new Set()
    server.on('connection', (socket) => {
      const conn = socket as unknown as ManagedSocket
      sockets.add(conn)
      conn.on('error', () => {
        // 连接级错误只清理该连接，避免未捕获异常
      })
      conn.on('close', () => {
        sockets.delete(conn)
      })
    })
    try {
      await new Promise<void>((resolve, reject) => {
        const onError = (error: Error): void => {
          server.removeListener('listening', onListening)
          reject(error)
        }
        const onListening = (): void => {
          server.removeListener('error', onError)
          server.on('error', (error: Error) => {
            console.error('[local-api] HTTP server error:', error)
          })
          resolve()
        }
        server.once('error', onError)
        server.once('listening', onListening)
        server.listen(0, '127.0.0.1')
      })
      const address = server.address()
      if (!address || typeof address === 'string') {
        throw new Error('本地接口未能获取监听端口')
      }
      const runtimePort = address.port
      const filePath = join(this.userDataDir, 'local-api.json')
      const tempPath = join(
        this.userDataDir,
        `.local-api.json.${process.pid}.${randomBytes(6).toString('hex')}.tmp`
      )
      mkdirSync(this.userDataDir, { recursive: true })
      const content = JSON.stringify({
        version: 1,
        port: runtimePort,
        token,
        pid: process.pid
      })
      try {
        writeFileSync(tempPath, content, { encoding: 'utf8', mode: 0o600 })
        try {
          chmodSync(tempPath, 0o600)
        } catch {
          // Windows 上忽略 chmod 失败
        }
        renameSync(tempPath, filePath)
      } catch (error) {
        try {
          unlinkSync(tempPath)
        } catch {
          // 临时文件可能未创建成功
        }
        throw error
      }
      try {
        chmodSync(filePath, 0o600)
      } catch {
        // Windows 上忽略 chmod 失败
      }
      this.connection = { server, sockets }
      this.runtimeFile = filePath
      this.listenPort = runtimePort
      this.runningFlag = true
    } catch (error) {
      this.connection = null
      this.runtimeFile = null
      this.listenPort = null
      this.runningFlag = false
      await this.closeHttpServer(server, sockets)
      throw error
    }
  }

  private async doStop(): Promise<void> {
    if (this.starting) {
      try {
        await this.starting
      } catch {
        // 启动失败无需再清理
      }
    }
    const connection = this.connection
    this.connection = null
    this.runningFlag = false
    this.listenPort = null
    this.hub.clear()
    if (this.runtimeFile) {
      const filePath = this.runtimeFile
      this.runtimeFile = null
      try {
        unlinkSync(filePath)
      } catch {
        // 文件可能已被删除或从未落盘
      }
    }
    if (connection) {
      await this.closeHttpServer(connection.server, connection.sockets)
    }
  }

  private closeHttpServer(server: Server, sockets: Set<ManagedSocket>): Promise<void> {
    return new Promise<void>((resolve) => {
      let settled = false
      let timer: ReturnType<typeof setTimeout> | null = null
      const done = (): void => {
        if (settled) return
        settled = true
        if (timer) {
          clearTimeout(timer)
          timer = null
        }
        resolve()
      }
      if (!server.listening) {
        try {
          server.close(() => {
            // 未监听时 close 仅做清理
          })
        } catch {
          // 忽略重复关闭
        }
        done()
        return
      }
      timer = setTimeout(() => {
        for (const socket of sockets) {
          try {
            socket.destroy()
          } catch {
            // 忽略关闭时的异常
          }
        }
        sockets.clear()
        done()
      }, 500)
      const maybeUnref = timer as unknown as { unref?: () => void }
      if (typeof maybeUnref.unref === 'function') maybeUnref.unref()
      try {
        server.close(() => done())
      } catch {
        done()
      }
    })
  }

  private async handle(req: IncomingMessage, res: ServerResponse, token: string): Promise<void> {
    try {
      await this.route(req, res, token)
    } catch {
      if (!res.writableEnded && !res.destroyed) {
        fail(res, 500, 'internal_error', '服务器内部错误')
      } else if (!res.destroyed) {
        res.destroy()
      }
    }
  }

  private async route(req: IncomingMessage, res: ServerResponse, token: string): Promise<void> {
    const auth = req.headers.authorization
    if (auth !== `Bearer ${token}`) {
      fail(res, 401, 'unauthorized', '未授权')
      return
    }
    if (req.headers.origin !== undefined) {
      fail(res, 403, 'forbidden', '禁止浏览器跨站访问')
      return
    }
    const method = req.method
    if (method !== 'GET' && method !== 'POST') {
      fail(res, 405, 'method_not_allowed', '不支持的请求方法')
      return
    }

    let url: URL
    try {
      url = new URL(req.url ?? '/', 'http://127.0.0.1')
    } catch {
      fail(res, 400, 'bad_request', '请求地址无效')
      return
    }
    const pathname = url.pathname

    if (pathname === '/v1/status') {
      if (method !== 'GET') return this.methodNotAllowed(res)
      const status = this.provider.status()
      ok(res, { ...status, eventCursor: this.hub.head })
      return
    }

    if (pathname === '/v1/contacts') {
      if (method !== 'GET') return this.methodNotAllowed(res)
      const query = url.searchParams.get('query') ?? ''
      const onlineRaw = url.searchParams.get('online')
      const onlineOnly = onlineRaw === '1' || onlineRaw === 'true'
      ok(res, this.provider.listContacts({ query, onlineOnly }))
      return
    }

    if (pathname === '/v1/groups') {
      if (method !== 'GET') return this.methodNotAllowed(res)
      ok(res, this.provider.listGroups())
      return
    }

    if (pathname === '/v1/conversations') {
      if (method !== 'GET') return this.methodNotAllowed(res)
      ok(res, this.provider.listConversations())
      return
    }

    if (pathname === '/v1/messages') {
      if (method === 'GET') {
        this.handleListMessages(url, res)
        return
      }
      if (method === 'POST') {
        await this.handleSendMessage(req, res)
        return
      }
      this.methodNotAllowed(res)
      return
    }

    if (pathname === '/v1/images') {
      if (method !== 'POST') return this.methodNotAllowed(res)
      await this.handleSendImage(req, res)
      return
    }

    if (pathname.startsWith('/v1/messages/')) {
      if (method !== 'GET') return this.methodNotAllowed(res)
      this.handleGetMessage(pathname.slice('/v1/messages/'.length), res)
      return
    }

    if (pathname === '/v1/events') {
      if (method !== 'GET') return this.methodNotAllowed(res)
      await this.handleEvents(req, res, url)
      return
    }

    fail(res, 404, 'not_found', '接口不存在')
  }

  private methodNotAllowed(res: ServerResponse): void {
    fail(res, 405, 'method_not_allowed', '不支持的请求方法')
  }

  private handleListMessages(url: URL, res: ServerResponse): void {
    const rawConv = url.searchParams.get('convId')
    const rawPeer = url.searchParams.get('peerId')
    const rawGroup = url.searchParams.get('groupId')
    for (const raw of [rawConv, rawPeer, rawGroup]) {
      if (raw !== null && raw.length > 128) {
        fail(res, 400, 'bad_request', '会话标识过长')
        return
      }
    }
    const convId = rawConv === null || rawConv === '' ? null : rawConv
    const peerId = rawPeer === null || rawPeer === '' ? null : rawPeer
    const groupId = rawGroup === null || rawGroup === '' ? null : rawGroup
    const providedCount = [convId, peerId, groupId].filter((value) => value !== null).length
    if (providedCount !== 1) {
      fail(res, 400, 'bad_request', '需要且仅能提供 convId、peerId 或 groupId 之一')
      return
    }
    let beforeSeq: number | null = null
    if (url.searchParams.has('beforeSeq')) {
      const raw = url.searchParams.get('beforeSeq') ?? ''
      const parsed = parseStrictNonNegativeInteger(raw)
      if (parsed === null) {
        fail(res, 400, 'bad_request', 'beforeSeq 必须是非负整数')
        return
      }
      beforeSeq = parsed
    }
    let limit = 50
    if (url.searchParams.has('limit')) {
      const raw = url.searchParams.get('limit') ?? ''
      const parsed = parseStrictLimit(raw)
      if (parsed === null) {
        fail(res, 400, 'bad_request', 'limit 必须是 1..200 的整数')
        return
      }
      limit = parsed
    }
    const messages = this.provider.listMessages({
      convId,
      peerId,
      groupId,
      limit,
      beforeSeq
    })
    ok(res, messages)
  }

  private handleGetMessage(rawId: string, res: ServerResponse): void {
    if (rawId.length === 0 || rawId.includes('/')) {
      fail(res, 404, 'not_found', '接口不存在')
      return
    }
    let id: string
    try {
      id = decodeURIComponent(rawId)
    } catch {
      fail(res, 400, 'bad_request', '消息 ID 无效')
      return
    }
    if (id.length === 0 || id.length > 128) {
      fail(res, 400, 'bad_request', '消息 ID 无效')
      return
    }
    const message = this.provider.getMessage(id)
    if (!message) {
      fail(res, 404, 'not_found', '消息不存在')
      return
    }
    ok(res, message)
  }

  private async handleSendMessage(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const body = await readBody(req)
    if (!body.ok) {
      if (body.kind === 'too_large') {
        req.resume()
        const closeConn = (): void => {
          if (!req.destroyed) req.destroy()
        }
        res.once('finish', closeConn)
        res.once('close', closeConn)
        fail(res, 413, 'payload_too_large', '请求体过大')
      } else {
        fail(res, 400, 'bad_request', '请求体读取失败')
      }
      return
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(body.text)
    } catch {
      fail(res, 400, 'bad_request', '请求体不是有效 JSON')
      return
    }
    if (!isPlainObject(parsed)) {
      fail(res, 400, 'bad_request', '请求体必须是对象')
      return
    }
    const toRaw = parsed.to
    if (!isPlainObject(toRaw)) {
      fail(res, 400, 'bad_request', 'to 参数无效')
      return
    }
    const toType = toRaw.type
    const toIdRaw = toRaw.id
    if (toType !== 'peer' && toType !== 'group') {
      fail(res, 400, 'bad_request', 'to.type 必须是 peer 或 group')
      return
    }
    if (typeof toIdRaw !== 'string') {
      fail(res, 400, 'bad_request', 'to.id 无效')
      return
    }
    const toId = toIdRaw.trim()
    if (toId.length === 0 || toId.length > 128) {
      fail(res, 400, 'bad_request', 'to.id 无效')
      return
    }
    const textRaw = parsed.text
    if (typeof textRaw !== 'string') {
      fail(res, 400, 'bad_request', 'text 必须是字符串')
      return
    }
    const text = textRaw.trim()
    if (text.length === 0) {
      fail(res, 400, 'bad_request', 'text 不能为空')
      return
    }
    if (Buffer.byteLength(text, 'utf8') > 4096) {
      fail(res, 400, 'bad_request', 'text 过长')
      return
    }
    let mentions: string[] = []
    if (parsed.mentions !== undefined) {
      const mentionsRaw = parsed.mentions
      if (!Array.isArray(mentionsRaw) || mentionsRaw.length > 200) {
        fail(res, 400, 'bad_request', 'mentions 无效')
        return
      }
      const normalized: string[] = []
      for (const item of mentionsRaw) {
        if (typeof item !== 'string') {
          fail(res, 400, 'bad_request', 'mentions 无效')
          return
        }
        const trimmed = item.trim()
        if (trimmed.length === 0 || trimmed.length > 64) {
          fail(res, 400, 'bad_request', 'mentions 无效')
          return
        }
        normalized.push(trimmed)
      }
      mentions = normalized
    }
    let replyTo: string | null = null
    if (parsed.replyTo !== undefined && parsed.replyTo !== null) {
      const replyRaw = parsed.replyTo
      if (typeof replyRaw !== 'string') {
        fail(res, 400, 'bad_request', 'replyTo 无效')
        return
      }
      const trimmed = replyRaw.trim()
      if (trimmed.length > 0) {
        if (trimmed.length > 128) {
          fail(res, 400, 'bad_request', 'replyTo 无效')
          return
        }
        replyTo = trimmed
      }
    }
    if (toType === 'peer' && (mentions.length > 0 || replyTo !== null)) {
      fail(res, 400, 'bad_request', '单聊不支持 mentions 或 replyTo')
      return
    }
    const input: LocalApiSendInput = {
      to: { type: toType, id: toId },
      text,
      mentions,
      replyTo
    }
    const message = this.provider.sendMessage(input)
    if (!message) {
      fail(res, 400, 'send_failed', '消息发送失败')
      return
    }
    ok(res, message)
  }

  private async handleSendImage(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const body = await readBody(req)
    if (!body.ok) {
      if (body.kind === 'too_large') {
        req.resume()
        const closeConn = (): void => {
          if (!req.destroyed) req.destroy()
        }
        res.once('finish', closeConn)
        res.once('close', closeConn)
        fail(res, 413, 'payload_too_large', '请求体过大')
      } else {
        fail(res, 400, 'bad_request', '请求体读取失败')
      }
      return
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(body.text)
    } catch {
      fail(res, 400, 'bad_request', '请求体不是有效 JSON')
      return
    }
    if (!isPlainObject(parsed)) {
      fail(res, 400, 'bad_request', '请求体必须是对象')
      return
    }
    const toRaw = parsed.to
    if (!isPlainObject(toRaw)) {
      fail(res, 400, 'bad_request', 'to 参数无效')
      return
    }
    const toType = toRaw.type
    const toIdRaw = toRaw.id
    if (toType !== 'peer' && toType !== 'group') {
      fail(res, 400, 'bad_request', 'to.type 必须是 peer 或 group')
      return
    }
    if (typeof toIdRaw !== 'string') {
      fail(res, 400, 'bad_request', 'to.id 无效')
      return
    }
    const toId = toIdRaw.trim()
    if (toId.length === 0 || toId.length > 128) {
      fail(res, 400, 'bad_request', 'to.id 无效')
      return
    }
    const pathRaw = parsed.path
    if (typeof pathRaw !== 'string') {
      fail(res, 400, 'bad_request', 'path 必须是字符串')
      return
    }
    const pathValue = pathRaw.trim()
    if (pathValue.length === 0 || pathValue.length > 4096 || pathValue.includes('\0')) {
      fail(res, 400, 'bad_request', 'path 无效')
      return
    }
    const input: LocalApiSendImageInput = {
      to: { type: toType, id: toId },
      path: pathValue
    }
    const message = await this.provider.sendImage(input)
    if (!message) {
      fail(res, 400, 'send_failed', '图片发送失败')
      return
    }
    ok(res, message)
  }

  private async handleEvents(
    req: IncomingMessage,
    res: ServerResponse,
    url: URL
  ): Promise<void> {
    if (req.aborted || req.destroyed || res.destroyed || res.writableEnded) return
    let since: number
    if (url.searchParams.has('since')) {
      const raw = url.searchParams.get('since') ?? ''
      const parsed = parseStrictNonNegativeInteger(raw)
      if (parsed === null) {
        fail(res, 400, 'bad_request', 'since 必须是非负整数')
        return
      }
      since = parsed
    } else {
      since = this.hub.head
    }
    let timeoutSec = 30
    if (url.searchParams.has('timeout')) {
      const raw = url.searchParams.get('timeout') ?? ''
      if (!/^\d+$/.test(raw)) {
        fail(res, 400, 'bad_request', 'timeout 必须是 0..60 的整数')
        return
      }
      const parsed = Number(raw)
      if (!Number.isSafeInteger(parsed) || parsed < 0 || parsed > 60) {
        fail(res, 400, 'bad_request', 'timeout 必须是 0..60 的整数')
        return
      }
      timeoutSec = parsed
    }

    const token = new CancelToken()
    const onAbort = (): void => token.abort()
    req.on('aborted', onAbort)
    res.on('close', onAbort)
    let result: { cursor: number; events: unknown[]; resync?: boolean }
    try {
      result = await this.hub.wait(since, timeoutSec * 1000, token)
    } finally {
      req.removeListener('aborted', onAbort)
      res.removeListener('close', onAbort)
    }
    if (token.aborted || req.aborted || req.destroyed || res.writableEnded || res.destroyed) return
    const data: { cursor: number; events: unknown[]; resync?: boolean } = {
      cursor: result.cursor,
      events: result.events
    }
    if (result.resync) data.resync = true
    ok(res, data)
  }
}

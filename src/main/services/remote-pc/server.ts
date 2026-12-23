import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, renameSync, statSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { dirname, join } from 'node:path'
import type { Socket } from 'node:net'
import { isRemoteAllowed } from './net-allow'
import {
  executeRemotePcTool,
  isRemotePcToolName,
  REMOTE_PC_LIMITS,
  REMOTE_PC_TOOLS,
  type RemotePcToolContext
} from './tools'

const SUPPORTED_PROTOCOLS = ['2025-03-26', '2025-06-18'] as const
const DEFAULT_PROTOCOL = '2025-03-26'
const AUDIT_LOG_MAX = 5 * 1024 * 1024
const REQUEST_TIMEOUT_MS = 30_000
const BODY_READ_TIMEOUT_MS = 30_000

export interface RemotePcServerOptions {
  port: number
  bind?: string
  token: string
  allow: string
  version: string
  toolContext: RemotePcToolContext
  auditLogPath?: string
}

type JsonObject = Record<string, unknown>

interface JsonRpcError {
  code: number
  message: string
}

interface RpcResponse {
  jsonrpc: '2.0'
  id: unknown
  result?: unknown
  error?: JsonRpcError
}

interface MessageResult {
  response: RpcResponse | null
  status: number
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  if (res.writableEnded) return
  const payload = Buffer.from(JSON.stringify(body), 'utf8')
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': payload.length,
    Connection: 'close'
  })
  res.end(payload)
}

function sendEmpty(res: ServerResponse, status: number): void {
  if (res.writableEnded) return
  res.writeHead(status, { 'Content-Length': 0, Connection: 'close' })
  res.end()
}

function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function tokenEquals(supplied: string, expected: string): boolean {
  const a = Buffer.from(supplied, 'utf8')
  const b = Buffer.from(expected, 'utf8')
  return a.length === b.length && timingSafeEqual(a, b)
}

function readJsonBody(req: IncomingMessage, maxBytes: number): Promise<
  { ok: true; body: unknown } | { ok: false; status: number; error: JsonRpcError }
> {
  return new Promise((resolvePromise) => {
    const declared = req.headers['content-length'] !== undefined ? Number(req.headers['content-length']) : Number.NaN
    if (Number.isFinite(declared) && declared <= 0) {
      resolvePromise({ ok: false, status: 400, error: { code: -32700, message: 'invalid or empty body' } })
      return
    }
    if (Number.isFinite(declared) && declared > maxBytes) {
      resolvePromise({ ok: false, status: 413, error: { code: -32600, message: 'body too large' } })
      return
    }
    const chunks: Buffer[] = []
    let size = 0
    let settled = false
    const finish = (result: { ok: true; body: unknown } | { ok: false; status: number; error: JsonRpcError }): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolvePromise(result)
    }
    const timer = setTimeout(() => finish({ ok: false, status: 408, error: { code: -32700, message: 'body timeout' } }), BODY_READ_TIMEOUT_MS)
    req.on('data', (chunk: Buffer | string) => {
      if (settled) return
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      size += buf.length
      if (size > maxBytes) {
        finish({ ok: false, status: 413, error: { code: -32600, message: 'body too large' } })
        return
      }
      chunks.push(buf)
    })
    req.on('end', () => {
      if (settled) return
      if (size === 0) {
        finish({ ok: false, status: 400, error: { code: -32700, message: 'invalid or empty body' } })
        return
      }
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'))
        finish({ ok: true, body: parsed })
      } catch {
        finish({ ok: false, status: 400, error: { code: -32700, message: 'parse error' } })
      }
    })
    req.on('error', () => finish({ ok: false, status: 400, error: { code: -32700, message: 'parse error' } }))
    req.on('aborted', () => finish({ ok: false, status: 400, error: { code: -32700, message: 'parse error' } }))
  })
}

export class RemotePcServer {
  private server: Server | null = null
  private readonly sockets = new Set<Socket>()
  private active = 0
  private boundPort: number | null = null
  private readonly instance = randomBytes(8).toString('hex')
  private readonly options: RemotePcServerOptions

  constructor(options: RemotePcServerOptions) {
    this.options = options
  }

  get running(): boolean {
    return this.server !== null
  }

  get port(): number | null {
    return this.boundPort
  }

  async start(): Promise<void> {
    if (this.server) return
    const server = createServer((req, res) => {
      void this.handleRequest(req, res)
    })
    server.on('connection', (socket) => {
      this.sockets.add(socket)
      socket.once('close', () => this.sockets.delete(socket))
    })
    await new Promise<void>((resolvePromise, rejectPromise) => {
      const onError = (error: Error): void => rejectPromise(error)
      server.once('error', onError)
      server.listen(this.options.port, this.options.bind ?? '0.0.0.0', () => {
        server.removeListener('error', onError)
        resolvePromise()
      })
    })
    const address = server.address()
    this.boundPort = typeof address === 'object' && address ? address.port : this.options.port
    this.server = server
  }

  async stop(): Promise<void> {
    const server = this.server
    this.server = null
    for (const socket of this.sockets) socket.destroy()
    this.sockets.clear()
    if (!server) return
    await new Promise<void>((resolvePromise) => {
      server.close(() => resolvePromise())
    })
    this.boundPort = null
  }

  private authorized(req: IncomingMessage): boolean {
    const header = req.headers.authorization
    if (typeof header !== 'string' || !header.toLowerCase().startsWith('bearer ')) return false
    return tokenEquals(header.slice(7).trim(), this.options.token)
  }

  private rejectUnauthorized(res: ServerResponse): void {
    const payload = Buffer.from(JSON.stringify({ error: 'unauthorized' }), 'utf8')
    res.writeHead(401, {
      'Content-Type': 'application/json',
      'WWW-Authenticate': 'Bearer realm="RemotePcClient"',
      'Content-Length': payload.length,
      Connection: 'close'
    })
    res.end(payload)
  }

  private async handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (this.active >= REMOTE_PC_LIMITS.maxConcurrent) {
      sendJson(res, 503, { error: 'too many concurrent requests' })
      return
    }
    this.active++
    let released = false
    const release = (): void => {
      if (released) return
      released = true
      this.active--
    }
    res.once('close', release)
    res.once('finish', release)
    req.setTimeout(REQUEST_TIMEOUT_MS, () => req.destroy())

    try {
      const remote = req.socket.remoteAddress
      if (!isRemoteAllowed(remote, this.options.allow)) {
        sendJson(res, 403, { error: 'forbidden' })
        return
      }
      const pathname = new URL(req.url ?? '/', 'http://localhost').pathname
      if (req.method === 'GET' && (pathname === '/health' || pathname === '/healthz')) {
        sendJson(res, 200, {
          status: 'ok',
          server: 'remote-pc-client',
          version: this.options.version,
          pid: process.pid,
          instance: this.instance,
          app: 'yangge'
        })
        return
      }
      if (pathname === '/mcp' || pathname === '/mcp/') {
        if (req.method === 'GET') {
          if (!this.authorized(req)) {
            this.rejectUnauthorized(res)
            return
          }
          sendJson(res, 405, { error: 'use POST /mcp (streamable HTTP)' })
          return
        }
        if (req.method === 'DELETE') {
          if (!this.authorized(req)) {
            this.rejectUnauthorized(res)
            return
          }
          sendEmpty(res, 200)
          return
        }
        if (req.method === 'POST') {
          if (!this.authorized(req)) {
            this.rejectUnauthorized(res)
            return
          }
          await this.handlePost(req, res, remote ?? '?')
          return
        }
      }
      sendJson(res, 404, { error: 'not found' })
    } catch (error) {
      if (!res.writableEnded) {
        sendJson(res, 500, { error: internalErrorMessage(error) })
      }
    } finally {
      release()
    }
  }

  private async handlePost(req: IncomingMessage, res: ServerResponse, remote: string): Promise<void> {
    const body = await readJsonBody(req, REMOTE_PC_LIMITS.maxHttpBody)
    if (!body.ok) {
      sendJson(res, body.status, { jsonrpc: '2.0', id: null, error: body.error })
      return
    }
    const message = body.body
    if (Array.isArray(message)) {
      if (message.length === 0) {
        sendJson(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'empty batch' } })
        return
      }
      const responses: RpcResponse[] = []
      for (const item of message) {
        const result = await this.processMessage(item, remote, true)
        if (result.response) responses.push(result.response)
      }
      if (responses.length === 0) {
        sendEmpty(res, 202)
      } else {
        sendJson(res, 200, responses)
      }
      return
    }
    if (!isObject(message)) {
      sendJson(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'invalid request' } })
      return
    }
    const result = await this.processMessage(message, remote, false)
    if (!result.response) {
      sendEmpty(res, 202)
      return
    }
    sendJson(res, result.status, result.response)
  }

  private rpcError(id: unknown, code: number, message: string, status: number): MessageResult {
    return { response: { jsonrpc: '2.0', id, error: { code, message } }, status }
  }

  private async processMessage(msg: unknown, remote: string, inBatch: boolean): Promise<MessageResult> {
    const badStatus = inBatch ? 200 : 400
    if (!isObject(msg)) return this.rpcError(null, -32600, 'invalid request', badStatus)
    if (!('method' in msg)) {
      if ('result' in msg || 'error' in msg) return { response: null, status: 202 }
      const rawId = msg.id
      const id = typeof rawId === 'string' || typeof rawId === 'number' ? rawId : null
      return this.rpcError(id, -32600, 'invalid request', badStatus)
    }
    if (msg.jsonrpc !== '2.0') return this.rpcError(null, -32600, 'invalid jsonrpc version', badStatus)

    let id: unknown = null
    let isNotification = false
    if (Object.prototype.hasOwnProperty.call(msg, 'id')) {
      const rawId = msg.id
      const validId = rawId === null || typeof rawId === 'string' || (typeof rawId === 'number' && !Number.isNaN(rawId))
      if (!validId) return this.rpcError(null, -32600, 'invalid id', badStatus)
      id = rawId
    } else {
      isNotification = true
    }
    const method = msg.method
    if (typeof method !== 'string' || !method) return this.rpcError(id, -32600, 'invalid method', badStatus)
    let params: JsonObject = {}
    if (msg.params !== undefined && msg.params !== null) {
      if (!isObject(msg.params)) {
        if (isNotification) return { response: null, status: 202 }
        return this.rpcError(id, -32602, 'params must be an object', 200)
      }
      params = msg.params
    }
    if (isNotification) {
      if (method === 'initialize') return this.rpcError(null, -32600, 'initialize must be a request', badStatus)
      return { response: null, status: 202 }
    }

    if (method === 'initialize') {
      if (inBatch) return this.rpcError(id, -32600, 'initialize must not be part of a batch', 200)
      const requested = params.protocolVersion
      if (typeof requested !== 'string' || !requested || !isObject(params.capabilities) || !isObject(params.clientInfo)) {
        return this.rpcError(id, -32602, 'invalid initialize params', 200)
      }
      const protocolVersion = (SUPPORTED_PROTOCOLS as readonly string[]).includes(requested) ? requested : DEFAULT_PROTOCOL
      const response: RpcResponse = {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion,
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: 'remote-pc-client', version: this.options.version },
          instructions: '被控机远程操作工具。查日志用 tail_file/shell_exec，写代码用 read_file/write_file，长任务用 start_process/get_process_output，界面用 take_screenshot。'
        }
      }
      return { response, status: 200 }
    }

    if (method === 'ping') return { response: { jsonrpc: '2.0', id, result: {} }, status: 200 }
    if (method === 'tools/list') return { response: { jsonrpc: '2.0', id, result: { tools: REMOTE_PC_TOOLS } }, status: 200 }
    if (method === 'resources/list') return { response: { jsonrpc: '2.0', id, result: { resources: [] } }, status: 200 }
    if (method === 'prompts/list') return { response: { jsonrpc: '2.0', id, result: { prompts: [] } }, status: 200 }
    if (method === 'logging/setLevel') return { response: { jsonrpc: '2.0', id, result: {} }, status: 200 }

    if (method === 'tools/call') {
      const name = params.name
      if (typeof name !== 'string' || !name) return this.rpcError(id, -32602, 'tools/call requires a string name', 200)
      if (!isRemotePcToolName(name)) return this.rpcError(id, -32602, `Unknown tool: ${name}`, 200)
      const rawArgs = params.arguments
      if (rawArgs !== undefined && rawArgs !== null && !isObject(rawArgs)) {
        return this.rpcError(id, -32602, 'arguments must be an object', 200)
      }
      const args = isObject(rawArgs) ? rawArgs : {}
      const startedAt = Date.now()
      const result = await executeRemotePcTool(name, args, this.options.toolContext)
      this.writeAudit(remote, name, args, !result.isError, Date.now() - startedAt)
      return { response: { jsonrpc: '2.0', id, result }, status: 200 }
    }

    return this.rpcError(id, -32601, `Method not found: ${method}`, 200)
  }

  private writeAudit(remote: string, tool: string, args: JsonObject, ok: boolean, durationMs: number): void {
    const file = this.options.auditLogPath
    if (!file) return
    try {
      mkdirSync(dirname(file), { recursive: true })
      if (existsSync(file) && statSync(file).size > AUDIT_LOG_MAX) {
        try {
          renameSync(file, `${file}.1`)
        } catch {
          // 保留继续追加
        }
      }
      let serialized = ''
      try {
        serialized = JSON.stringify(args)
      } catch {
        serialized = ''
      }
      const line = JSON.stringify({
        ts: new Date().toISOString(),
        remote,
        tool,
        ok,
        duration_ms: durationMs,
        arg_chars: serialized.length,
        arg_hash: createHash('sha256').update(serialized).digest('hex').slice(0, 12)
      })
      appendFileSync(file, `${line}\n`, 'utf8')
    } catch {
      // 审计日志失败不影响工具返回
    }
  }
}

function internalErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function remotePcAuditPath(userDataDir: string): string {
  return join(userDataDir, 'remote-pc-audit.log')
}

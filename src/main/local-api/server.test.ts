import { request as httpRequest, type IncomingMessage } from 'node:http'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { MessageView } from '../../shared/ipc'
import { LocalApiServer } from './server'
import type {
  LocalApiContact,
  LocalApiConversation,
  LocalApiGroup,
  LocalApiListMessagesInput,
  LocalApiPort,
  LocalApiSendImageInput,
  LocalApiSendInput,
  LocalApiStatus
} from './ports'

function makeMessage(id: string, overrides: Partial<MessageView> = {}): MessageView {
  return {
    id,
    convId: 'conv-1',
    senderId: 'node-self',
    isMine: true,
    kind: 'text',
    text: `text-${id}`,
    ts: 1700000000000,
    seq: 1,
    status: 'sent',
    ...overrides
  }
}

interface ContactCall {
  query: string
  onlineOnly: boolean
}

class FakePort implements LocalApiPort {
  statusData: LocalApiStatus = { version: '1.11.6', nodeId: 'node-self', nick: '测试者' }
  contacts: LocalApiContact[] = [
    { nodeId: 'node-a', name: '甲', online: true, company: '阳鸽', dept: '研发', team: '一队' },
    { nodeId: 'node-b', name: '乙', online: false, company: '阳鸽', dept: '研发', team: '二队' }
  ]
  groups: LocalApiGroup[] = [
    { groupId: 'g1', name: '测试群', ownerId: 'node-self', members: [{ nodeId: 'node-a', name: '甲' }] }
  ]
  conversations: LocalApiConversation[] = []
  messages = new Map<string, MessageView>()
  lastContactsInput: ContactCall | null = null
  lastListMessagesInput: LocalApiListMessagesInput | null = null
  lastSendInput: LocalApiSendInput | null = null
  lastSendImageInput: LocalApiSendImageInput | null = null
  sentMessage: MessageView = makeMessage('msg-sent')
  sentImageMessage: MessageView = makeMessage('img-sent', { kind: 'image', text: undefined })
  sendFails = false
  sendImageFails = false

  status(): LocalApiStatus {
    return this.statusData
  }

  listContacts(input: ContactCall): LocalApiContact[] {
    this.lastContactsInput = input
    return this.contacts.filter((contact) => {
      const matchesQuery = input.query === '' || contact.name.includes(input.query) || contact.nodeId.includes(input.query)
      const matchesOnline = !input.onlineOnly || contact.online
      return matchesQuery && matchesOnline
    })
  }

  listGroups(): LocalApiGroup[] {
    return this.groups
  }

  listConversations(): LocalApiConversation[] {
    return this.conversations
  }

  listMessages(input: LocalApiListMessagesInput): MessageView[] {
    this.lastListMessagesInput = input
    return Array.from(this.messages.values()).slice(0, input.limit)
  }

  getMessage(id: string): MessageView | null {
    return this.messages.get(id) ?? null
  }

  sendMessage(input: LocalApiSendInput): MessageView | null {
    this.lastSendInput = input
    return this.sendFails ? null : this.sentMessage
  }

  async sendImage(input: LocalApiSendImageInput): Promise<MessageView | null> {
    this.lastSendImageInput = input
    return this.sendImageFails ? null : this.sentImageMessage
  }
}

interface HttpResult {
  status: number
  headers: Record<string, string | string[] | undefined>
  json: any
}

interface RequestOptions {
  token?: string | null
  headers?: Record<string, string>
  body?: string | Buffer
}

function apiRequest(port: number, method: string, path: string, options: RequestOptions = {}): Promise<HttpResult> {
  return new Promise<HttpResult>((resolve, reject) => {
    const headers: Record<string, string | number> = { ...(options.headers ?? {}) }
    if (options.token !== undefined && options.token !== null) {
      headers.Authorization = `Bearer ${options.token}`
    }
    if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json'
      headers['Content-Length'] = Buffer.byteLength(options.body)
    }
    const req = httpRequest(
      { host: '127.0.0.1', port, path, method, headers },
      (res) => {
        const chunks: Buffer[] = []
        res.on('data', (chunk: Buffer) => chunks.push(chunk))
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8')
          let json: unknown = null
          try {
            json = JSON.parse(text)
          } catch {
            json = null
          }
          resolve({ status: res.statusCode ?? 0, headers: res.headers, json })
        })
      }
    )
    req.on('error', reject)
    if (options.body !== undefined) req.write(options.body)
    req.end()
  })
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function parseResponse(res: IncomingMessage, chunks: Buffer[]): HttpResult {
  const text = Buffer.concat(chunks).toString('utf8')
  let json: unknown = null
  try {
    json = JSON.parse(text)
  } catch {
    json = null
  }
  return { status: res.statusCode ?? 0, headers: res.headers, json }
}

describe('LocalApiServer', () => {
  let tempDir: string
  let fake: FakePort
  let server: LocalApiServer
  let port = 0
  let token = ''

  const filePath = (): string => join(tempDir, 'local-api.json')
  const call = (method: string, path: string, options: RequestOptions = {}): Promise<HttpResult> => {
    const opts: RequestOptions = { token, ...options }
    return apiRequest(port, method, path, opts)
  }

  beforeEach(async () => {
    tempDir = mkdtempSync(join(tmpdir(), 'yangge-local-api-'))
    fake = new FakePort()
    server = new LocalApiServer({ userDataDir: tempDir, port: fake })
    await server.start()
    port = server.port as number
    const runtime = JSON.parse(readFileSync(filePath(), 'utf8')) as { token: string }
    token = runtime.token
  })

  afterEach(async () => {
    await server.stop()
    rmSync(tempDir, { recursive: true, force: true })
  })

  it('写入运行时文件并在 stop 时删除，start/stop 幂等', async () => {
    expect(server.running).toBe(true)
    expect(server.port).toBeGreaterThan(0)
    expect(existsSync(filePath())).toBe(true)
    expect(readdirSync(tempDir)).toEqual(['local-api.json'])
    const raw = readFileSync(filePath(), 'utf8')
    const runtime = JSON.parse(raw) as { version: number; port: number; token: string; pid: number }
    expect(Object.keys(runtime).sort()).toEqual(['pid', 'port', 'token', 'version'])
    expect(runtime.version).toBe(1)
    expect(runtime.port).toBe(server.port)
    expect(runtime.token).toMatch(/^[0-9a-f]{64}$/)
    expect(runtime.pid).toBe(process.pid)
    if (process.platform !== 'win32') {
      expect(statSync(filePath()).mode & 0o777).toBe(0o600)
    }

    await server.start()
    expect(server.running).toBe(true)
    expect(server.port).toBe(runtime.port)

    await server.stop()
    expect(server.running).toBe(false)
    expect(server.port).toBeNull()
    expect(existsSync(filePath())).toBe(false)
    expect(readdirSync(tempDir)).toEqual([])

    await server.stop()
    await server.start()
    expect(server.running).toBe(true)
    expect(existsSync(filePath())).toBe(true)
    expect(readdirSync(tempDir)).toEqual(['local-api.json'])
  })

  it('启动失败时 reject 并清理状态', async () => {
    const badDir = join(tempDir, 'not-a-dir')
    writeFileSync(badDir, 'x')
    const broken = new LocalApiServer({ userDataDir: badDir, port: fake })
    await expect(broken.start()).rejects.toBeTruthy()
    expect(broken.running).toBe(false)
    expect(broken.port).toBeNull()
    await broken.stop()
  })

  it('缺少或错误令牌返回 401，携带 Origin 返回 403，统一响应头', async () => {
    const missing = await apiRequest(port, 'GET', '/v1/status', {})
    expect(missing.status).toBe(401)
    expect(missing.json).toEqual({ ok: false, error: { code: 'unauthorized', message: '未授权' } })
    expect(missing.headers['content-type']).toBe('application/json; charset=utf-8')
    expect(missing.headers['cache-control']).toBe('no-store')
    expect(missing.headers.connection).toBe('close')

    const wrong = await apiRequest(port, 'GET', '/v1/status', { token: 'deadbeef' })
    expect(wrong.status).toBe(401)
    expect(wrong.json.error.code).toBe('unauthorized')

    const unauthOrigin = await apiRequest(port, 'GET', '/v1/status', {
      headers: { Origin: 'http://evil.example' }
    })
    expect(unauthOrigin.status).toBe(401)

    const origin = await apiRequest(port, 'GET', '/v1/status', {
      token,
      headers: { Origin: 'http://evil.example' }
    })
    expect(origin.status).toBe(403)
    expect(origin.json.ok).toBe(false)

    const method = await call('DELETE', '/v1/status')
    expect(method.status).toBe(405)
    expect(method.json.ok).toBe(false)
  })

  it('未知路由 404，各路由不支持的方法 405', async () => {
    const unknown = await call('GET', '/v1/unknown')
    expect(unknown.status).toBe(404)
    expect(unknown.json).toEqual({ ok: false, error: { code: 'not_found', message: '接口不存在' } })

    const trailing = await call('GET', '/v1/messages/')
    expect(trailing.status).toBe(404)

    const cases: Array<[string, string]> = [
      ['POST', '/v1/status'],
      ['POST', '/v1/contacts'],
      ['POST', '/v1/groups'],
      ['POST', '/v1/conversations'],
      ['POST', '/v1/events'],
      ['POST', '/v1/messages/msg-1'],
      ['PUT', '/v1/messages'],
      ['GET', '/v1/images']
    ]
    for (const [method, path] of cases) {
      const res = await call(method, path)
      expect(res.status).toBe(405)
      expect(res.json.ok).toBe(false)
    }
  })

  it('status 返回端口状态与事件游标；groups/conversations 正常返回', async () => {
    const status = await call('GET', '/v1/status')
    expect(status.status).toBe(200)
    expect(status.json).toEqual({
      ok: true,
      data: { version: '1.11.6', nodeId: 'node-self', nick: '测试者', eventCursor: 0 }
    })

    const groups = await call('GET', '/v1/groups')
    expect(groups.status).toBe(200)
    expect(groups.json.data).toEqual(fake.groups)

    fake.conversations = [
      {
        id: 'conv-1',
        type: 'single',
        peerId: 'node-a',
        lastTs: 1,
        unread: 0,
        pinned: false,
        muted: false,
        mentioned: false,
        preview: 'hi',
        name: '甲'
      }
    ]
    const convs = await call('GET', '/v1/conversations')
    expect(convs.status).toBe(200)
    expect(convs.json.data).toEqual(fake.conversations)
  })

  it('contacts 支持 query 与 online=1|true 参数', async () => {
    const all = await call('GET', '/v1/contacts?query=&online=0')
    expect(all.status).toBe(200)
    expect(fake.lastContactsInput).toEqual({ query: '', onlineOnly: false })
    expect(all.json.data).toHaveLength(2)

    const online = await call('GET', '/v1/contacts?query=node&online=1')
    expect(online.status).toBe(200)
    expect(fake.lastContactsInput).toEqual({ query: 'node', onlineOnly: true })
    expect(online.json.data).toHaveLength(1)

    const onlineTrue = await call('GET', '/v1/contacts?online=true')
    expect(onlineTrue.status).toBe(200)
    expect(fake.lastContactsInput).toEqual({ query: '', onlineOnly: true })
  })

  it('messages 列表要求恰好一个会话标识并严格校验 beforeSeq/limit', async () => {
    const invalidPaths = [
      '/v1/messages',
      '/v1/messages?convId=',
      '/v1/messages?convId=conv-1&peerId=node-a',
      '/v1/messages?convId=conv-1&groupId=g1',
      '/v1/messages?convId=conv-1&peerId=node-a&groupId=g1',
      `/v1/messages?convId=${'c'.repeat(129)}`,
      '/v1/messages?convId=conv-1&beforeSeq=-3',
      '/v1/messages?convId=conv-1&beforeSeq=abc',
      '/v1/messages?convId=conv-1&beforeSeq=1.5',
      '/v1/messages?convId=conv-1&beforeSeq=',
      '/v1/messages?convId=conv-1&limit=0',
      '/v1/messages?convId=conv-1&limit=201',
      '/v1/messages?convId=conv-1&limit=500',
      '/v1/messages?convId=conv-1&limit=abc',
      '/v1/messages?convId=conv-1&limit=0x10',
      '/v1/messages?convId=conv-1&limit=1e2',
      '/v1/messages?convId=conv-1&limit=1.9',
      '/v1/messages?convId=conv-1&limit='
    ]
    for (const path of invalidPaths) {
      const res = await call('GET', path)
      expect(res.status).toBe(400)
      expect(res.json.ok).toBe(false)
    }

    const first = await call('GET', '/v1/messages?convId=conv-1&limit=200&beforeSeq=0')
    expect(first.status).toBe(200)
    expect(fake.lastListMessagesInput).toEqual({
      convId: 'conv-1',
      peerId: null,
      groupId: null,
      limit: 200,
      beforeSeq: 0
    })

    const second = await call('GET', '/v1/messages?peerId=node-a')
    expect(second.status).toBe(200)
    expect(fake.lastListMessagesInput).toEqual({
      convId: null,
      peerId: 'node-a',
      groupId: null,
      limit: 50,
      beforeSeq: null
    })

    const third = await call('GET', '/v1/messages?groupId=g1&limit=1&beforeSeq=12')
    expect(third.status).toBe(200)
    expect(fake.lastListMessagesInput).toEqual({
      convId: null,
      peerId: null,
      groupId: 'g1',
      limit: 1,
      beforeSeq: 12
    })
  })

  it('POST /v1/messages 校验请求体、trim 字段并拒绝单聊 mentions/replyTo', async () => {
    const invalidJson = await call('POST', '/v1/messages', { body: '{bad json' })
    expect(invalidJson.status).toBe(400)

    const invalidCases: Array<unknown> = [
      { to: { type: 'other', id: 'x' }, text: 'hi' },
      { to: { type: 'peer', id: '' }, text: 'hi' },
      { to: { type: 'peer', id: '   ' }, text: 'hi' },
      { to: { type: 'peer', id: ` ${'p'.repeat(129)} ` }, text: 'hi' },
      { to: { type: 'peer', id: 'node-a' }, text: '   ' },
      { to: { type: 'peer', id: 'node-a' }, text: 'a'.repeat(4097) },
      { to: { type: 'peer', id: 'node-a' }, text: 'hi', mentions: 'node-a' },
      { to: { type: 'peer', id: 'node-a' }, text: 'hi', mentions: ['   '] },
      { to: { type: 'peer', id: 'node-a' }, text: 'hi', mentions: [' a '.repeat(30)] },
      { to: { type: 'peer', id: 'node-a' }, text: 'hi', mentions: new Array(201).fill('node-a') },
      { to: { type: 'peer', id: 'node-a' }, text: 'hi', replyTo: 'r'.repeat(129) },
      { to: { type: 'peer', id: 'node-a' }, text: 'hi', replyTo: 123 }
    ]
    for (const body of invalidCases) {
      const res = await call('POST', '/v1/messages', { body: JSON.stringify(body) })
      expect(res.status).toBe(400)
      expect(res.json.ok).toBe(false)
    }

    const peerMention = await call('POST', '/v1/messages', {
      body: JSON.stringify({ to: { type: 'peer', id: 'node-a' }, text: 'hi', mentions: ['node-a'] })
    })
    expect(peerMention.status).toBe(400)
    expect(peerMention.json).toEqual({
      ok: false,
      error: { code: 'bad_request', message: '单聊不支持 mentions 或 replyTo' }
    })

    const peerReply = await call('POST', '/v1/messages', {
      body: JSON.stringify({ to: { type: 'peer', id: 'node-a' }, text: 'hi', replyTo: 'msg-1' })
    })
    expect(peerReply.status).toBe(400)
    expect(peerReply.json).toEqual({
      ok: false,
      error: { code: 'bad_request', message: '单聊不支持 mentions 或 replyTo' }
    })

    const tooLarge = await call('POST', '/v1/messages', {
      body: Buffer.alloc(64 * 1024 + 1, 0x61)
    })
    expect(tooLarge.status).toBe(413)
    expect(tooLarge.json.ok).toBe(false)

    const body = {
      to: { type: 'group', id: '  g1  ' },
      text: '  你好  ',
      mentions: [' node-a ', ' @all '],
      replyTo: '  msg-9  '
    }
    const sent = await call('POST', '/v1/messages', { body: JSON.stringify(body) })
    expect(sent.status).toBe(200)
    expect(fake.lastSendInput).toEqual({
      to: { type: 'group', id: 'g1' },
      text: '你好',
      mentions: ['node-a', '@all'],
      replyTo: 'msg-9'
    })
    expect(sent.json).toEqual({ ok: true, data: fake.sentMessage })

    const minimal = await call('POST', '/v1/messages', {
      body: JSON.stringify({
        to: { type: 'peer', id: ' node-a ' },
        text: ' hi ',
        mentions: [],
        replyTo: '   '
      })
    })
    expect(minimal.status).toBe(200)
    expect(fake.lastSendInput).toEqual({
      to: { type: 'peer', id: 'node-a' },
      text: 'hi',
      mentions: [],
      replyTo: null
    })

    fake.sendFails = true
    const failed = await call('POST', '/v1/messages', {
      body: JSON.stringify({ to: { type: 'peer', id: 'node-a' }, text: 'hi' })
    })
    expect(failed.status).toBe(400)
    expect(failed.json).toEqual({ ok: false, error: { code: 'send_failed', message: '消息发送失败' } })
  })

  it('POST /v1/images 校验目标与路径，成功调用 sendImage 并返回消息', async () => {
    const invalidJson = await call('POST', '/v1/images', { body: '{bad json' })
    expect(invalidJson.status).toBe(400)

    const invalidCases: Array<unknown> = [
      { to: { type: 'peer', id: 'node-a' } },
      { to: { type: 'other', id: 'node-a' }, path: 'a.png' },
      { to: { type: 'peer', id: '   ' }, path: 'a.png' },
      { to: { type: 'peer', id: ` ${'p'.repeat(129)} ` }, path: 'a.png' },
      { to: { type: 'peer', id: 'node-a' }, path: 123 },
      { to: { type: 'peer', id: 'node-a' }, path: '   ' },
      { to: { type: 'peer', id: 'node-a' }, path: `a${'b'.repeat(4096)}.png` },
      { to: { type: 'peer', id: 'node-a' }, path: 'bad\0.png' }
    ]
    for (const body of invalidCases) {
      const res = await call('POST', '/v1/images', { body: JSON.stringify(body) })
      expect(res.status).toBe(400)
      expect(res.json.ok).toBe(false)
    }

    const peer = await call('POST', '/v1/images', {
      body: JSON.stringify({
        to: { type: 'peer', id: ' node-a ' },
        path: '  C:\\Users\\me\\a.png  '
      })
    })
    expect(peer.status).toBe(200)
    expect(fake.lastSendImageInput).toEqual({
      to: { type: 'peer', id: 'node-a' },
      path: 'C:\\Users\\me\\a.png'
    })
    expect(peer.json).toEqual({ ok: true, data: fake.sentImageMessage })

    const group = await call('POST', '/v1/images', {
      body: JSON.stringify({ to: { type: 'group', id: 'g1' }, path: '/tmp/a.png' })
    })
    expect(group.status).toBe(200)
    expect(fake.lastSendImageInput).toEqual({
      to: { type: 'group', id: 'g1' },
      path: '/tmp/a.png'
    })

    fake.sendImageFails = true
    const failed = await call('POST', '/v1/images', {
      body: JSON.stringify({ to: { type: 'peer', id: 'node-a' }, path: '/tmp/a.png' })
    })
    expect(failed.status).toBe(400)
    expect(failed.json).toEqual({
      ok: false,
      error: { code: 'send_failed', message: '图片发送失败' }
    })
  })

  it('超限请求体提前返回 413，不等待请求结束', async () => {
    let responded = false
    const result = await new Promise<HttpResult>((resolve, reject) => {
      const req = httpRequest(
        {
          host: '127.0.0.1',
          port,
          path: '/v1/messages',
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
            'Content-Length': String(1024 * 1024)
          }
        },
        (res) => {
          const chunks: Buffer[] = []
          res.on('data', (chunk: Buffer) => chunks.push(chunk))
          res.on('end', () => {
            responded = true
            const parsed = parseResponse(res, chunks)
            req.destroy()
            resolve(parsed)
          })
        }
      )
      req.on('error', (error) => {
        if (!responded) reject(error)
      })
      req.write(Buffer.alloc(70 * 1024, 0x61))
    })
    expect(result.status).toBe(413)
    expect(result.json.ok).toBe(false)
    const alive = await call('GET', '/v1/status')
    expect(alive.status).toBe(200)
  })

  it('请求体中途断开不悬挂且服务保持可用', async () => {
    const req = httpRequest({
      host: '127.0.0.1',
      port,
      path: '/v1/messages',
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'Content-Length': '1000'
      }
    })
    req.on('error', () => {
      // 主动断开产生的客户端错误忽略
    })
    req.write('{"to":')
    await delay(20)
    req.destroy()
    await delay(30)
    const alive = await call('GET', '/v1/status')
    expect(alive.status).toBe(200)
  })

  it('GET /v1/messages/:id 返回消息或 404，非法编码返回 400', async () => {
    const message = makeMessage('msg-1')
    fake.messages.set('msg-1', message)

    const found = await call('GET', '/v1/messages/msg-1')
    expect(found.status).toBe(200)
    expect(found.json).toEqual({ ok: true, data: message })

    const missing = await call('GET', '/v1/messages/not-exist')
    expect(missing.status).toBe(404)
    expect(missing.json).toEqual({ ok: false, error: { code: 'not_found', message: '消息不存在' } })

    const tooLong = await call('GET', `/v1/messages/${'x'.repeat(129)}`)
    expect(tooLong.status).toBe(400)

    const badEncoding = await call('GET', '/v1/messages/%E0%A4%A')
    expect(badEncoding.status).toBe(400)
  })

  it('长轮询：publishMessage 唤醒等待者并收到事件', async () => {
    const pending = call('GET', '/v1/events?since=0&timeout=5')
    await delay(30)
    server.publishMessage(makeMessage('push-1'))
    const res = await pending
    expect(res.status).toBe(200)
    expect(res.json.data.cursor).toBe(1)
    expect(res.json.data.events).toHaveLength(1)
    expect(res.json.data.events[0].cursor).toBe(1)
    expect(res.json.data.events[0].type).toBe('message')
    expect(res.json.data.events[0].message.id).toBe('push-1')
    expect(res.json.data.resync).toBeUndefined()

    server.publishStatus('push-1', 'recalled')
    const statusRes = await call('GET', '/v1/events?since=1&timeout=0')
    expect(statusRes.status).toBe(200)
    expect(statusRes.json.data.cursor).toBe(2)
    expect(statusRes.json.data.events).toEqual([
      { cursor: 2, type: 'message-status', id: 'push-1', status: 'recalled' }
    ])
  })

  it('长轮询：缺省 since 使用当前 head，无事件时超时返回空数组', async () => {
    server.publishMessage(makeMessage('m1'))
    const headDefault = await call('GET', '/v1/events?timeout=0')
    expect(headDefault.status).toBe(200)
    expect(headDefault.json.data).toEqual({ cursor: 1, events: [] })

    const started = Date.now()
    const timedOut = await call('GET', '/v1/events?since=1&timeout=1')
    const elapsed = Date.now() - started
    expect(timedOut.status).toBe(200)
    expect(timedOut.json.data).toEqual({ cursor: 1, events: [] })
    expect(elapsed).toBeGreaterThanOrEqual(900)
  })

  it('长轮询：since 被淘汰或超过 head 时返回 resync', async () => {
    for (let i = 1; i <= 501; i++) {
      server.publishMessage(makeMessage(`m${i}`))
    }
    const evicted = await call('GET', '/v1/events?since=0&timeout=0')
    expect(evicted.status).toBe(200)
    expect(evicted.json.data).toEqual({ cursor: 501, events: [], resync: true })

    const future = await call('GET', '/v1/events?since=9999&timeout=0')
    expect(future.status).toBe(200)
    expect(future.json.data).toEqual({ cursor: 501, events: [], resync: true })

    const valid = await call('GET', '/v1/events?since=1&timeout=0')
    expect(valid.status).toBe(200)
    expect(valid.json.data.cursor).toBe(501)
    expect(valid.json.data.events).toHaveLength(500)
    expect(valid.json.data.events[0].cursor).toBe(2)
    expect(valid.json.data.events[499].cursor).toBe(501)
    expect(valid.json.data.resync).toBeUndefined()
  })

  it('events 严格校验 since/timeout 参数', async () => {
    const invalidPaths = [
      '/v1/events?since=-1',
      '/v1/events?since=abc',
      '/v1/events?since=1.5',
      '/v1/events?since=',
      '/v1/events?since=0&timeout=-1',
      '/v1/events?since=0&timeout=61',
      '/v1/events?since=0&timeout=1.5',
      '/v1/events?since=0&timeout=abc',
      '/v1/events?since=0&timeout=',
      '/v1/events?since=0&timeout=0x10'
    ]
    for (const path of invalidPaths) {
      const res = await call('GET', path)
      expect(res.status).toBe(400)
      expect(res.json.ok).toBe(false)
    }
  })

  it('客户端中断长轮询后清理等待者且服务正常', async () => {
    const req = httpRequest({
      host: '127.0.0.1',
      port,
      path: '/v1/events?since=0&timeout=30',
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` }
    })
    req.on('error', () => {
      // 主动断开忽略
    })
    req.end()
    await delay(40)
    req.destroy()
    await delay(40)
    server.publishMessage(makeMessage('after-abort'))
    const res = await call('GET', '/v1/events?since=0&timeout=0')
    expect(res.status).toBe(200)
    expect(res.json.data.cursor).toBe(1)
    expect(res.json.data.events).toHaveLength(1)
    expect(res.json.data.events[0].message.id).toBe('after-abort')
  })

  it('stop→start 并发等待旧服务停止且不误杀新连接', async () => {
    const oldToken = token
    const hanging = httpRequest({
      host: '127.0.0.1',
      port,
      path: '/v1/messages',
      method: 'POST',
      headers: {
        Authorization: `Bearer ${oldToken}`,
        'Content-Type': 'application/json',
        'Content-Length': '100'
      }
    })
    hanging.on('error', () => {
      // 旧服务关闭时连接被销毁
    })
    hanging.write('{"to":')
    await delay(30)

    const stopPromise = server.stop()
    const startPromise = server.start()
    await startPromise
    expect(server.running).toBe(true)
    const newPort = server.port as number
    expect(newPort).toBeGreaterThan(0)
    const newToken = (JSON.parse(readFileSync(filePath(), 'utf8')) as { token: string }).token
    expect(newToken).not.toBe(oldToken)
    port = newPort
    token = newToken

    const newEvents = call('GET', '/v1/events?since=0&timeout=5')
    await delay(40)
    await stopPromise
    await delay(650)
    server.publishMessage(makeMessage('after-restart'))
    const res = await newEvents
    expect(res.status).toBe(200)
    expect(res.json.data.events).toHaveLength(1)
    expect(res.json.data.events[0].message.id).toBe('after-restart')
    hanging.destroy()
  })

  it('stop 结束等待中的长轮询、关闭服务并删除运行时文件', async () => {
    const pending = call('GET', '/v1/events?since=0&timeout=30')
    await delay(40)
    await server.stop()
    const res = await pending
    expect(res.status).toBe(200)
    expect(res.json.data).toEqual({ cursor: 0, events: [] })
    expect(server.running).toBe(false)
    expect(server.port).toBeNull()
    expect(existsSync(filePath())).toBe(false)
  })
})

import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { request } from 'node:http'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { REMOTE_PC_AI_CONFIG_FILE, REMOTE_PC_INFO_FILE, buildRemotePcAiConfig, buildRemotePcAiConfigText, validateRemotePcConfig } from './config'
import { defaultRemotePcAllow } from '../../../shared/remote-pc'
import { isRemoteAllowed } from './net-allow'
import { RemotePcServer } from './server'
import { RemotePcService } from './service'
import { REMOTE_PC_TOOLS, executeRemotePcTool, type RemotePcToolContext } from './tools'

const TOKEN = 'a'.repeat(64)
const PNG_1X1 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2nQAAAABJRU5ErkJggg=='

const cleanups: Array<() => void | Promise<void>> = []

afterEach(async () => {
  while (cleanups.length) {
    const fn = cleanups.pop()!
    try {
      await fn()
    } catch {
      // 继续清理
    }
  }
})

function tempDir(prefix = 'remote-pc-'): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

function makeToolContext(overrides: Partial<RemotePcToolContext> = {}): RemotePcToolContext {
  const dir = tempDir()
  return {
    procsDir: join(dir, 'procs'),
    defaultCwd: dir,
    captureScreenshot: async () => ({ text: JSON.stringify({ screens: [], image_count: 1 }), images: [PNG_1X1] }),
    ...overrides
  }
}

async function freePort(): Promise<number> {
  const server = createServer()
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  const address = server.address()
  const port = typeof address === 'object' && address ? address.port : 0
  await new Promise<void>((resolve) => server.close(() => resolve()))
  return port
}

function toolText(result: { content: Array<{ type: string; text?: string }> }): string {
  return result.content.map((item) => (item.type === 'text' ? item.text ?? '' : '')).join('\n')
}

interface HttpReply {
  status: number
  text: string
}

function httpRequest(
  target: string,
  options: { method?: string; headers?: Record<string, string>; body?: string } = {}
): Promise<HttpReply> {
  return new Promise((resolve, reject) => {
    const req = request(target, { method: options.method ?? 'GET', headers: options.headers }, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (chunk: Buffer | string) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)))
      res.on('end', () => resolve({ status: res.statusCode ?? 0, text: Buffer.concat(chunks).toString('utf8') }))
    })
    req.on('error', reject)
    if (options.body !== undefined) req.write(options.body)
    req.end()
  })
}

describe('remote-pc config', () => {
  it('validates port, token, allow list and public host', () => {
    const ok = validateRemotePcConfig({
      enabled: true,
      port: 8765,
      allow: '192.168.110.0/24, 192.168.110.104',
      publicHost: '192.168.110.128',
      token: TOKEN
    })
    expect(ok.ok).toBe(true)
    expect(validateRemotePcConfig({ enabled: true, port: 0, allow: '', publicHost: '', token: TOKEN }).ok).toBe(false)
    expect(validateRemotePcConfig({ enabled: true, port: 8765, allow: '', publicHost: '', token: 'xyz' }).ok).toBe(false)
    expect(validateRemotePcConfig({ enabled: true, port: 8765, allow: '192.168.1.0/33', publicHost: '1.2.3.4', token: TOKEN }).ok).toBe(false)
    expect(validateRemotePcConfig({ enabled: true, port: 8765, allow: '', publicHost: 'http://1.2.3.4', token: TOKEN }).ok).toBe(false)
  })

  it('derives default /24 and AI config snippet without hard-coded values', () => {
    expect(defaultRemotePcAllow('192.168.110.104')).toBe('192.168.110.0/24')
    const ai = buildRemotePcAiConfig('192.168.110.128', 8765, TOKEN) as {
      mcpServers: Record<string, { type: string; url: string; headers: { Authorization: string } }>
    }
    expect(ai.mcpServers['remote-pc-128']).toEqual({
      type: 'http',
      url: 'http://192.168.110.128:8765/mcp',
      headers: { Authorization: `Bearer ${TOKEN}` }
    })
    expect(buildRemotePcAiConfigText('192.168.110.128', 8765, TOKEN)).toContain('http://192.168.110.128:8765/mcp')
  })
})

describe('remote-pc allow list', () => {
  it('allows loopback, matching CIDR and rejects other sources', () => {
    expect(isRemoteAllowed('127.0.0.1', '10.0.0.0/8')).toBe(true)
    expect(isRemoteAllowed('::ffff:192.168.110.104', '192.168.110.0/24')).toBe(true)
    expect(isRemoteAllowed('192.168.110.104', '192.168.110.104')).toBe(true)
    expect(isRemoteAllowed('192.168.110.104', '10.0.0.0/8')).toBe(false)
    expect(isRemoteAllowed('10.9.8.7', '')).toBe(true)
    expect(isRemoteAllowed('10.9.8.7', '10.0.0.0/8, 192.168.0.0/16')).toBe(true)
  })
})

describe('remote-pc tools', () => {
  it('writes, reads, tails and lists files with limits', async () => {
    const ctx = makeToolContext()
    const file = join(ctx.defaultCwd, 'sub', 'note.txt')
    const write = await executeRemotePcTool('write_file', { path: file, content: '第一行\nsecond\nthird\n' }, ctx)
    expect(write.isError).toBe(false)
    expect(existsSync(file)).toBe(true)
    const read = await executeRemotePcTool('read_file', { path: file, offset: 1, limit: 2 }, ctx)
    expect(read.isError).toBe(false)
    const readPayload = JSON.parse(toolText(read)) as { text: string; returned_lines: number; truncated: boolean }
    expect(readPayload.text).toBe('second\nthird')
    expect(readPayload.returned_lines).toBe(2)
    expect(readPayload.truncated).toBe(false)
    const tail = await executeRemotePcTool('tail_file', { path: file, lines: 2 }, ctx)
    const tailPayload = JSON.parse(toolText(tail)) as { text: string }
    expect(tailPayload.text).toBe('second\nthird')
    const list = await executeRemotePcTool('list_directory', { path: ctx.defaultCwd, recursive: true }, ctx)
    const listPayload = JSON.parse(toolText(list)) as { entries: Array<{ name: string }> }
    expect(listPayload.entries.some((item) => item.name === 'sub/note.txt')).toBe(true)

    const binary = join(ctx.defaultCwd, 'bin.dat')
    writeFileSync(binary, Buffer.from([0, 1, 2, 3]))
    const bad = await executeRemotePcTool('read_file', { path: binary }, ctx)
    expect(bad.isError).toBe(true)
    expect(toolText(bad)).toContain('二进制')
  })

  it('executes shell command and reports errors', async () => {
    const ctx = makeToolContext()
    const command = process.platform === 'win32' ? "Write-Output 'hello'" : 'printf hello'
    const result = await executeRemotePcTool('shell_exec', { command }, ctx)
    expect(result.isError).toBe(false)
    const payload = JSON.parse(toolText(result)) as { exit_code: number; stdout: string }
    expect(payload.exit_code).toBe(0)
    expect(payload.stdout).toContain('hello')
    const missing = await executeRemotePcTool('shell_exec', { command: '' }, ctx)
    expect(missing.isError).toBe(true)
  })

  it('starts, reads and kills a background process', async () => {
    const ctx = makeToolContext()
    const command = process.platform === 'win32' ? "Write-Output 'bg-ok'; Start-Sleep -Seconds 30" : "printf bg-ok; sleep 30"
    const started = await executeRemotePcTool('start_process', { command }, ctx)
    expect(started.isError).toBe(false)
    const pid = (JSON.parse(toolText(started)) as { pid: number }).pid
    let output = ''
    for (let i = 0; i < 20; i++) {
      const polled = await executeRemotePcTool('get_process_output', { pid }, ctx)
      expect(polled.isError).toBe(false)
      output = (JSON.parse(toolText(polled)) as { output: string }).output
      if (output.includes('bg-ok')) break
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
    expect(output).toContain('bg-ok')
    const killed = await executeRemotePcTool('kill_process', { pid }, ctx)
    expect(killed.isError).toBe(false)
    let running: boolean | null = true
    for (let i = 0; i < 20; i++) {
      const polled = await executeRemotePcTool('get_process_output', { pid }, ctx)
      running = (JSON.parse(toolText(polled)) as { running: boolean | null }).running
      if (running === false) break
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
    expect(running).toBe(false)
  })

  it('returns screenshot content blocks and system info', async () => {
    const ctx = makeToolContext()
    const shot = await executeRemotePcTool('take_screenshot', {}, ctx)
    expect(shot.isError).toBe(false)
    expect(shot.content.length).toBe(2)
    expect(shot.content[1]!.type).toBe('image')
    expect((shot.content[1] as { data: string }).data).toBe(PNG_1X1)
    const info = await executeRemotePcTool('system_info', {}, ctx)
    expect(info.isError).toBe(false)
    const parsed = JSON.parse(toolText(info)) as { hostname: string; ipv4: string[] }
    expect(parsed.hostname.length).toBeGreaterThan(0)
    expect(Array.isArray(parsed.ipv4)).toBe(true)
  })
})

describe('remote-pc MCP HTTP server', () => {
  async function startServer(ctx = makeToolContext()): Promise<{ server: RemotePcServer; base: string }> {
    const server = new RemotePcServer({
      port: 0,
      token: TOKEN,
      allow: '192.168.110.0/24',
      version: '1.15.8',
      toolContext: ctx
    })
    await server.start()
    cleanups.push(() => server.stop())
    const port = server.port
    return { server, base: `http://127.0.0.1:${port}` }
  }

  async function rpc(base: string, body: unknown, token = TOKEN): Promise<{ status: number; json: unknown }> {
    const reply = await httpRequest(`${base}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(body)
    })
    return { status: reply.status, json: reply.text ? (JSON.parse(reply.text) as unknown) : null }
  }

  it('serves health, enforces auth and handles initialize/tools/list', async () => {
    const { base } = await startServer()
    const health = await httpRequest(`${base}/health`)
    expect(health.status).toBe(200)
    expect((JSON.parse(health.text) as { status: string }).status).toBe('ok')

    const unauthorized = await httpRequest(`${base}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' })
    })
    expect(unauthorized.status).toBe(401)

    const init = await rpc(base, {
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } }
    })
    expect(init.status).toBe(200)
    const initJson = init.json as { result: { protocolVersion: string; serverInfo: { name: string } } }
    expect(initJson.result.protocolVersion).toBe('2025-06-18')
    expect(initJson.result.serverInfo.name).toBe('remote-pc-client')

    const list = await rpc(base, { jsonrpc: '2.0', id: 2, method: 'tools/list' })
    const names = ((list.json as { result: { tools: Array<{ name: string }> } }).result.tools).map((item) => item.name)
    expect(names).toEqual(REMOTE_PC_TOOLS.map((item) => item.name as string))
    expect(names).toHaveLength(10)
  })

  it('calls tools through JSON-RPC and handles batch/notifications', async () => {
    const ctx = makeToolContext()
    const { base } = await startServer(ctx)
    const file = join(ctx.defaultCwd, 'from-rpc.txt')
    const call = await rpc(base, {
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'write_file', arguments: { path: file, content: 'rpc' } }
    })
    expect((call.json as { result: { isError: boolean } }).result.isError).toBe(false)
    expect(readFileSync(file, 'utf8')).toBe('rpc')

    const notice = await httpRequest(`${base}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })
    })
    expect(notice.status).toBe(202)

    const batch = await rpc(base, [
      { jsonrpc: '2.0', id: 4, method: 'ping' },
      { jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'missing_tool', arguments: {} } }
    ])
    expect(batch.status).toBe(200)
    const batchJson = batch.json as Array<{ result?: unknown; error?: { code: number } }>
    expect(batchJson[0].result).toEqual({})
    expect(batchJson[1].error?.code).toBe(-32602)

    const bad = await rpc(base, { jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'shell_exec', arguments: { command: '' } } })
    const badResult = (bad.json as { result: { isError: boolean; content: Array<{ type: string; text?: string }> } }).result
    expect(badResult.isError).toBe(true)
    expect(toolText(badResult)).toContain('command')
  })
})

describe('remote-pc service', () => {
  it('saves configuration, starts/stops server and writes desktop files', async () => {
    const userData = tempDir()
    const desktop = tempDir()
    const port = await freePort()
    const service = new RemotePcService({
      userDataDir: userData,
      desktopDir: desktop,
      version: '1.15.8',
      captureScreenshot: async () => ({ text: '{}', images: [PNG_1X1] })
    })
    cleanups.push(() => service.stop())
    const saved = await service.save({
      enabled: true,
      port,
      allow: '192.168.110.0/24',
      publicHost: '127.0.0.1',
      token: TOKEN
    })
    expect(saved.ok).toBe(true)
    expect(saved.status.running).toBe(true)
    expect(saved.status.url).toBe(`http://127.0.0.1:${port}/mcp`)
    expect(existsSync(join(desktop, REMOTE_PC_AI_CONFIG_FILE))).toBe(true)
    expect(existsSync(join(desktop, REMOTE_PC_INFO_FILE))).toBe(true)
    expect(service.copyConfig().ok).toBe(true)
    expect(service.copyConfig().text).toContain('remote-pc-1')

    const health = await httpRequest(`http://127.0.0.1:${port}/health`)
    expect(health.status).toBe(200)

    const invalid = await service.save({ enabled: true, port: 0, allow: '', publicHost: '', token: TOKEN })
    expect(invalid.ok).toBe(false)
    expect(service.status().port).toBe(port)

    const stopped = await service.save({ ...saved.status, enabled: false, port, allow: '', publicHost: '127.0.0.1', token: TOKEN })
    expect(stopped.ok).toBe(true)
    expect(stopped.status.running).toBe(false)
    expect(existsSync(join(desktop, REMOTE_PC_AI_CONFIG_FILE))).toBe(false)
  })
})

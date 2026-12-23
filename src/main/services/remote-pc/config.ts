import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { networkInterfaces, hostname } from 'node:os'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { atomicWriteJson } from '../../util/atomic-write'
import {
  REMOTE_PC_DEFAULT_PORT,
  defaultRemotePcAllow,
  isValidRemotePcAllow,
  isValidRemotePcHost,
  isValidRemotePcPort,
  isValidRemotePcToken,
  type RemotePcConfig
} from '../../../shared/remote-pc'

const CONFIG_FILE = 'remote-pc.json'
export const REMOTE_PC_AI_CONFIG_FILE = 'RemotePcClient-AI配置.json'
export const REMOTE_PC_INFO_FILE = 'RemotePcClient-接入信息.txt'

function ipRank(ip: string): number {
  if (ip.startsWith('192.168.')) return 0
  if (ip.startsWith('10.')) return 1
  const parts = ip.split('.').map(Number)
  if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return 2
  return 3
}

/** 返回本机 IPv4（优先真实局域网，其次虚拟网卡/VPN），排除回环与链路本地。 */
export function lanIpv4List(): string[] {
  const ips: string[] = []
  for (const list of Object.values(networkInterfaces())) {
    for (const item of list ?? []) {
      if (item.family !== 'IPv4' || item.internal) continue
      if (item.address.startsWith('127.') || item.address.startsWith('169.254.')) continue
      if (!ips.includes(item.address)) ips.push(item.address)
    }
  }
  return ips.sort((a, b) => ipRank(a) - ipRank(b) || a.localeCompare(b))
}

export function generateRemotePcToken(): string {
  return randomBytes(32).toString('hex')
}

export function remotePcConfigPath(userDataDir: string): string {
  return join(userDataDir, CONFIG_FILE)
}

export function defaultRemotePcConfig(localIps = lanIpv4List()): RemotePcConfig {
  const host = localIps[0] || hostname() || '127.0.0.1'
  return {
    enabled: false,
    port: REMOTE_PC_DEFAULT_PORT,
    allow: defaultRemotePcAllow(host),
    publicHost: host,
    token: generateRemotePcToken()
  }
}

export function normalizeRemotePcConfig(raw: unknown, localIps = lanIpv4List()): RemotePcConfig {
  const base = defaultRemotePcConfig(localIps)
  if (!raw || typeof raw !== 'object') return base
  const r = raw as Record<string, unknown>
  const port = typeof r.port === 'number' ? Math.trunc(r.port) : Number(r.port)
  const token = typeof r.token === 'string' && isValidRemotePcToken(r.token) ? r.token.trim() : base.token
  const allow = typeof r.allow === 'string' && isValidRemotePcAllow(r.allow) ? r.allow.trim() : base.allow
  const publicHost =
    typeof r.publicHost === 'string' && isValidRemotePcHost(r.publicHost) ? r.publicHost.trim() : base.publicHost
  return {
    enabled: r.enabled === true,
    port: isValidRemotePcPort(port) ? port : base.port,
    allow,
    publicHost,
    token
  }
}

export function loadRemotePcConfig(userDataDir: string, localIps = lanIpv4List()): RemotePcConfig {
  const file = remotePcConfigPath(userDataDir)
  try {
    if (!existsSync(file)) return defaultRemotePcConfig(localIps)
    return normalizeRemotePcConfig(JSON.parse(readFileSync(file, 'utf8')), localIps)
  } catch {
    return defaultRemotePcConfig(localIps)
  }
}

export function saveRemotePcConfig(userDataDir: string, config: RemotePcConfig): void {
  atomicWriteJson(remotePcConfigPath(userDataDir), config)
}

export function validateRemotePcConfig(
  input: unknown,
  localIps = lanIpv4List()
): { ok: true; config: RemotePcConfig } | { ok: false; error: string } {
  if (!input || typeof input !== 'object') return { ok: false, error: '配置格式无效' }
  const r = input as Record<string, unknown>
  const port = typeof r.port === 'number' ? Math.trunc(r.port) : Number(r.port)
  if (!isValidRemotePcPort(port)) return { ok: false, error: '端口无效（1-65535）' }
  const token = typeof r.token === 'string' ? r.token.trim() : ''
  if (!isValidRemotePcToken(token)) return { ok: false, error: 'Token 必须为 16-128 位十六进制字符' }
  const allow = typeof r.allow === 'string' ? r.allow.trim() : ''
  if (!isValidRemotePcAllow(allow)) return { ok: false, error: '允许来源仅支持 IPv4 地址或 CIDR，多个用逗号分隔' }
  let publicHost = typeof r.publicHost === 'string' ? r.publicHost.trim() : ''
  if (!publicHost) publicHost = localIps[0] || hostname() || '127.0.0.1'
  if (!isValidRemotePcHost(publicHost)) return { ok: false, error: '展示地址格式无效（不要带 http:// 或端口）' }
  return {
    ok: true,
    config: { enabled: r.enabled === true, port, allow, publicHost, token }
  }
}

export function remotePcServerKey(publicHost: string): string {
  const last = publicHost.split('.').pop() || publicHost
  const safe = last.replace(/[^A-Za-z0-9_-]/g, '') || 'pc'
  return `remote-pc-${safe}`
}

export function remotePcUrl(publicHost: string, port: number): string {
  return `http://${publicHost}:${port}/mcp`
}

export function buildRemotePcAiConfig(publicHost: string, port: number, token: string): Record<string, unknown> {
  return {
    mcpServers: {
      [remotePcServerKey(publicHost)]: {
        type: 'http',
        url: remotePcUrl(publicHost, port),
        headers: { Authorization: `Bearer ${token}` }
      }
    }
  }
}

export function buildRemotePcAiConfigText(publicHost: string, port: number, token: string): string {
  return JSON.stringify(buildRemotePcAiConfig(publicHost, port, token), null, 2)
}

function buildInfoText(config: RemotePcConfig): string {
  const key = remotePcServerKey(config.publicHost)
  const snippet = buildRemotePcAiConfigText(config.publicHost, config.port, config.token)
  return [
    '阳鸽 · 远程电脑（MCP）接入信息',
    '='.repeat(60),
    `版本: 阳鸽内置远程电脑服务`,
    `状态: ${config.enabled ? '已启用（需阳鸽正在运行）' : '已关闭'}`,
    `MCP 地址: ${remotePcUrl(config.publicHost, config.port)}`,
    `Token   : ${config.token}`,
    `允许来源: ${config.allow || '任意（空 = 不限制来源，仅靠 Token，不推荐）'}`,
    '',
    '在控制端 Agent（omp / Claude Desktop / Cursor / VS Code 等）的 MCP 配置里加入:',
    snippet,
    '',
    '用法示例（对控制端 AI 说）:',
    `  1) 用 ${key} 看一下 system_info`,
    `  2) 看 ${config.publicHost} 上 D:\\logs\\app.log 最后 200 行`,
    `  3) 在 ${config.publicHost} 的 E:\\repo 里修 xxx 并跑测试`,
    '',
    '安全提示:',
    '  - Token 等同本机远程命令执行与文件读写权限，请勿外泄。',
    '  - 仅在内网或 Tailscale 等私有网络使用，切勿做公网端口映射。',
    '  - 服务随阳鸽启动；关闭阳鸽或本功能后停止。'
  ].join('\n')
}

export function writeRemotePcDesktopFiles(desktopDir: string, config: RemotePcConfig): void {
  if (!config.enabled) {
    removeRemotePcDesktopFiles(desktopDir)
    return
  }
  mkdirSync(desktopDir, { recursive: true })
  writeFileSync(join(desktopDir, REMOTE_PC_AI_CONFIG_FILE), buildRemotePcAiConfigText(config.publicHost, config.port, config.token), 'utf8')
  writeFileSync(join(desktopDir, REMOTE_PC_INFO_FILE), buildInfoText(config), 'utf8')
}

export function removeRemotePcDesktopFiles(desktopDir: string): void {
  for (const name of [REMOTE_PC_AI_CONFIG_FILE, REMOTE_PC_INFO_FILE]) {
    try {
      rmSync(join(desktopDir, name), { force: true })
    } catch {
      // 尽力清理
    }
  }
}

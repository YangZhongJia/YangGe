export const REMOTE_PC_DEFAULT_PORT = 8765
export const REMOTE_PC_MIN_TOKEN_LENGTH = 16
export const REMOTE_PC_MAX_TOKEN_LENGTH = 128
export const REMOTE_PC_MAX_CONTENT_BYTES = 5 * 1024 * 1024

/** 远程电脑（内置 RemotePcClient MCP 服务）的持久配置。 */
export interface RemotePcConfig {
  enabled: boolean
  port: number
  /** 防火墙/应用层允许来源：IPv4 或 CIDR，逗号分隔；空 = 不限制来源（不推荐） */
  allow: string
  /** 仅用于生成 MCP 地址与接入信息的展示地址，不影响监听 */
  publicHost: string
  /** 16-128 位十六进制 token；等同本机远程命令权限 */
  token: string
}

export interface RemotePcStatus extends RemotePcConfig {
  running: boolean
  version: string
  url: string
  localIps: string[]
  lastError: string | null
}

export interface RemotePcSaveResult {
  ok: boolean
  /** 配置是否已落盘；校验失败为 false，仅启动失败时为 true */
  saved: boolean
  status: RemotePcStatus
  error?: string
}

export interface RemotePcCopyResult {
  ok: boolean
  text?: string
  error?: string
}

export function isValidRemotePcToken(value: string): boolean {
  return /^[0-9A-Fa-f]{16,128}$/.test(value.trim())
}

export function isValidRemotePcPort(value: number): boolean {
  return Number.isInteger(value) && value >= 1 && value <= 65535
}

export function isValidRemotePcHost(value: string): boolean {
  return /^[A-Za-z0-9.\-:]+$/.test(value.trim())
}

/** 校验来源列表：IPv4 / CIDR，逗号分隔；不允许空段。 */
export function isValidRemotePcAllow(value: string): boolean {
  const raw = value.trim()
  if (!raw) return true
  const isIpv4 = (ip: string): boolean => {
    const parts = ip.split('.')
    if (parts.length !== 4) return false
    return parts.every((p) => /^\d{1,3}$/.test(p) && Number(p) <= 255)
  }
  for (const part of raw.split(',')) {
    const token = part.trim()
    if (!token) return false
    const [ip, prefix, extra] = token.split('/')
    if (!isIpv4(ip) || extra !== undefined) return false
    if (prefix !== undefined) {
      if (!/^\d{1,2}$/.test(prefix)) return false
      const n = Number(prefix)
      if (n < 0 || n > 32) return false
    }
  }
  return true
}

/** 默认只放行本机所在 /24；没有可用内网 IP 时返回空串（需用户显式确认）。 */
export function defaultRemotePcAllow(ip: string): string {
  const parts = ip.split('.')
  if (parts.length !== 4 || !parts.every((p) => /^\d{1,3}$/.test(p))) return ''
  const octets = parts.map(Number)
  if (octets.some((n) => n < 0 || n > 255)) return ''
  return `${octets[0]}.${octets[1]}.${octets[2]}.0/24`
}

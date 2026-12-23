/** 将 Node socket 的 remoteAddress 归一化为纯 IPv4（处理 ::ffff: 映射与本机回环）。 */
function normalizeAddress(address: string | undefined): string {
  const value = (address ?? '').trim()
  if (!value) return ''
  if (value === '::1' || value === 'localhost') return '127.0.0.1'
  if (value.startsWith('::ffff:')) return value.slice(7)
  return value
}

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split('.')
  if (parts.length !== 4) return null
  let out = 0
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null
    const n = Number(part)
    if (n < 0 || n > 255) return null
    out = (out << 8) | n
  }
  return out >>> 0
}

function maskFromPrefix(prefix: number): number {
  if (prefix <= 0) return 0
  return (0xffffffff << (32 - prefix)) >>> 0
}

/**
 * 应用层来源白名单（与防火墙规则独立，避免非管理员/无防火墙时裸奔）。
 * 空 allow = 不限制来源；本机回环始终允许（仍需 Token）。
 */
export function isRemoteAllowed(address: string | undefined, allow: string): boolean {
  const remote = normalizeAddress(address)
  if (!remote) return false
  if (remote === '127.0.0.1') return true
  const remoteInt = ipv4ToInt(remote)
  if (remoteInt === null) return false
  if (!allow.trim()) return true
  for (const raw of allow.split(',')) {
    const token = raw.trim()
    if (!token) continue
    const [ip, prefixText] = token.split('/')
    const ipInt = ipv4ToInt(ip)
    if (ipInt === null) continue
    if (prefixText === undefined) {
      if (remoteInt === ipInt) return true
      continue
    }
    const prefix = Number(prefixText)
    if (!Number.isInteger(prefix) || prefix < 0 || prefix > 32) continue
    const mask = maskFromPrefix(prefix)
    if ((remoteInt & mask) === (ipInt & mask)) return true
  }
  return false
}

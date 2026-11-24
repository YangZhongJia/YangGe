export type ExternalPlatform = 'wechat' | 'dingtalk'

export interface PeerExternalNames {
  wechat: string
  dingtalk: string
}

const STORAGE_KEY = 'peer-ext-names'

export function platformLabel(platform: ExternalPlatform): string {
  return platform === 'wechat' ? '微信' : '钉钉'
}

export function emptyPeerExternalNames(): PeerExternalNames {
  return { wechat: '', dingtalk: '' }
}

function normalizeName(value: unknown): string {
  return typeof value === 'string' ? value.trim().slice(0, 80) : ''
}

export function loadPeerExternalNames(peerId: string): PeerExternalNames {
  if (!peerId) return emptyPeerExternalNames()
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return emptyPeerExternalNames()
    const parsed = JSON.parse(raw) as Record<string, Partial<PeerExternalNames>>
    const item = parsed[peerId]
    if (!item) return emptyPeerExternalNames()
    return {
      wechat: normalizeName(item.wechat),
      dingtalk: normalizeName(item.dingtalk)
    }
  } catch {
    return emptyPeerExternalNames()
  }
}

export function savePeerExternalNames(peerId: string, names: PeerExternalNames): void {
  if (!peerId) return
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    const parsed = raw ? (JSON.parse(raw) as Record<string, Partial<PeerExternalNames>>) : {}
    const next = {
      ...parsed,
      [peerId]: {
        wechat: normalizeName(names.wechat),
        dingtalk: normalizeName(names.dingtalk)
      }
    }
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
  } catch {
    // 写不进本地偏好时，本次会话仍可用当前输入值。
  }
}

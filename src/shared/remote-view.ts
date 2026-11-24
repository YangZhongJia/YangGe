import { SCREEN_END_REASONS, SCREEN_REJECT_REASONS, type ScreenEndReason, type ScreenRejectReason } from './protocol'

export type ScreenMode = 'auto' | 'economy' | 'standard' | 'smooth'
export type ScreenPhase = 'requesting' | 'offering' | 'invited' | 'awaiting-consent' | 'preparing' | 'connecting' | 'active' | 'ended'
export type ScreenReason = ScreenEndReason | ScreenRejectReason
export type ScreenMarkTool = 'pen' | 'arrow' | 'rect' | 'mosaic' | 'laser' | 'note'
export interface ScreenPoint { x: number; y: number }
export interface ScreenMark {
  id: string
  tool: ScreenMarkTool
  color: string
  width: number
  points: ScreenPoint[]
  text?: string
}
export interface ScreenCursorMark { x: number; y: number }

export interface ScreenState {
  revision: number
  sessionId: string
  peerId: string
  peerName: string
  peerIp: string
  role: 'viewer' | 'sharer'
  /** 主动共享流程（不是被动 request） */
  offer?: boolean
  phase: ScreenPhase
  mode: ScreenMode
  targetFps: number
  reason?: ScreenReason
  requestedAt: number
  startedAt?: number
  endedAt?: number
  durationMs?: number
}
/** 仅本地聊天元数据，不含画面、来源或凭据；异常退出不能补造结束时间。 */
export interface ScreenRecord extends Pick<ScreenState, 'role' | 'phase' | 'requestedAt' | 'startedAt' | 'endedAt' | 'durationMs'> {
  v: 1
  reason?: ScreenReason | 'interrupted'
}

export function parseScreenRecord(raw: string | null | undefined): ScreenRecord | undefined {
  if (!raw || raw.length > 4096) return undefined
  try {
    const s = (JSON.parse(raw) as { screen?: ScreenRecord }).screen
    const time = (n: unknown): n is number => Number.isSafeInteger(n) && Number(n) > 0 && Number(n) <= 8640000000000000
    if (!s || s.v !== 1 || !['viewer', 'sharer'].includes(s.role) ||
      !['requesting', 'awaiting-consent', 'preparing', 'connecting', 'active', 'ended'].includes(s.phase) ||
      !time(s.requestedAt) || (s.startedAt !== undefined && !time(s.startedAt)) ||
      (s.endedAt !== undefined && !time(s.endedAt)) ||
      (s.durationMs !== undefined && (!Number.isSafeInteger(s.durationMs) || s.durationMs < 0 || s.startedAt === undefined)) ||
      (s.reason !== undefined && ![...SCREEN_END_REASONS, ...SCREEN_REJECT_REASONS, 'interrupted'].includes(s.reason)) ||
      (s.phase === 'active' && s.startedAt === undefined) ||
      (s.phase === 'ended' && s.reason !== 'interrupted' && s.endedAt === undefined)) return undefined
    return s
  } catch { return undefined }
}
export interface ScreenAvailability { view: boolean; share: boolean; reason: string }
export interface ScreenSource { id: string; name: string; thumbnail: string }
export interface ScreenImage { sessionId: string; seq: number; width: number; height: number; bytes: ArrayBuffer }
export interface ScreenSample { sessionId: string; seq: number }
export interface ScreenRequestResult { ok: boolean; reason?: 'busy' | 'offline' | 'unsupported' | 'rate-limited' }

export function isScreenMark(value: unknown): value is ScreenMark {
  if (!value || typeof value !== 'object') return false
  const mark = value as Partial<ScreenMark>
  if (typeof mark.id !== 'string' || mark.id.length === 0 || mark.id.length > 80) return false
  if (!['pen', 'arrow', 'rect', 'mosaic', 'laser', 'note'].includes(mark.tool ?? '')) return false
  if (typeof mark.color !== 'string' || !/^#[0-9a-f]{6}$/i.test(mark.color)) return false
  if (typeof mark.width !== 'number' || !Number.isFinite(mark.width) || mark.width < 1 || mark.width > 12) return false
  if (!Array.isArray(mark.points) || mark.points.length === 0 || mark.points.length > 512) return false
  if (!mark.points.every(p => p && typeof p.x === 'number' && typeof p.y === 'number' && Number.isFinite(p.x) && Number.isFinite(p.y) && p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1)) return false
  if (mark.text !== undefined && (typeof mark.text !== 'string' || mark.text.length > 200 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(mark.text))) return false
  return true
}

export function isScreenMode(value: unknown): value is ScreenMode {
  return value === 'auto' || value === 'economy' || value === 'standard' || value === 'smooth'
}

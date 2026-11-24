import type { ScreenMark, ScreenPoint } from '../../../shared/remote-view'

export interface ScreenRect {
  left: number
  top: number
  width: number
  height: number
}

/** 指针坐标只保存 0..1，窗口缩放、滚动和不同 DPI 下都能重新映射。 */
export function pointFromClient(clientX: number, clientY: number, rect: ScreenRect): ScreenPoint | null {
  if (rect.width <= 0 || rect.height <= 0) return null
  const x = (clientX - rect.left) / rect.width
  const y = (clientY - rect.top) / rect.height
  if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > 1 || y < 0 || y > 1) return null
  return { x: Math.round(x * 10_000) / 10_000, y: Math.round(y * 10_000) / 10_000 }
}

export function clampMarkPoints(points: ScreenPoint[], limit = 512): ScreenPoint[] {
  if (points.length <= limit) return points
  return points.slice(0, limit)
}

export function makeMark(input: {
  id: string
  tool: ScreenMark['tool']
  color: string
  width: number
  points: ScreenPoint[]
  text?: string
}): ScreenMark {
  return {
    id: input.id,
    tool: input.tool,
    color: input.color,
    width: Math.max(1, Math.min(12, input.width)),
    points: clampMarkPoints(input.points),
    ...(input.text ? { text: input.text.slice(0, 200) } : {})
  }
}

import { describe, expect, it } from 'vitest'
import { clampMarkPoints, makeMark, pointFromClient } from './screen-whiteboard'

describe('屏幕白板坐标', () => {
  it('把不同窗口尺寸的指针映射成归一化坐标', () => {
    expect(pointFromClient(150, 75, { left: 100, top: 25, width: 200, height: 100 })).toEqual({ x: 0.25, y: 0.5 })
    expect(pointFromClient(99, 75, { left: 100, top: 25, width: 200, height: 100 })).toBeNull()
  })

  it('限制笔迹点数、文字长度和线宽', () => {
    expect(clampMarkPoints(Array.from({ length: 600 }, () => ({ x: 0, y: 0 })))).toHaveLength(512)
    const mark = makeMark({ id: 'm', tool: 'note', color: '#112233', width: 99, points: [{ x: 0.5, y: 0.5 }], text: 'x'.repeat(300) })
    expect(mark.width).toBe(12)
    expect(mark.text).toHaveLength(200)
  })
})

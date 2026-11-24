import { describe, expect, it } from 'vitest'
import {
  currentTurnTools,
  formatBytes,
  latestToolRun,
  primaryError,
  summarizeToolError,
  toolDescription,
  toolKind,
  toolStats,
  type PiToolLike
} from './pi-tools'

function tool(overrides: Partial<PiToolLike> & Pick<PiToolLike, 'id' | 'toolName' | 'state'>): PiToolLike {
  return {
    args: '',
    ...overrides
  }
}

describe('Pi 工具展示模型', () => {
  it('从真实工具名分类并提取参数描述', () => {
    expect(toolKind('bash')).toBe('bash')
    expect(toolKind('read_file')).toBe('file')
    expect(toolKind('web_fetch')).toBe('network')
    expect(toolKind('grep_search')).toBe('search')
    expect(toolDescription({ toolName: 'bash', args: '{"command":"npm test -- --run\\necho done"}' })).toBe(
      'npm test -- --run'
    )
  })

  it('只汇总真实工具状态，并统计成功、失败、运行和取消', () => {
    const stats = toolStats([
      tool({ id: 1, toolName: 'bash', state: 'done' }),
      tool({ id: 2, toolName: 'python', state: 'error', result: 'ModuleNotFoundError: No module named PIL' }),
      tool({ id: 3, toolName: 'bash', state: 'running' }),
      tool({ id: 4, toolName: 'read_file', state: 'cancelled' })
    ])
    expect(stats).toMatchObject({ total: 4, success: 1, failed: 1, running: 1, cancelled: 1 })
    expect(stats.byKind.bash).toBe(2)
    expect(stats.byKind.python).toBe(1)
    expect(stats.byKind.file).toBe(1)
  })

  it('当前回合没有工具时保留最近一次工具执行', () => {
    const entries = [
      { kind: 'user' as const },
      { kind: 'tool' as const, ...tool({ id: 1, toolName: 'bash', state: 'done' }) },
      { kind: 'user' as const }
    ]
    const isTool = (entry: (typeof entries)[number]): entry is (typeof entries)[number] & PiToolLike =>
      entry.kind === 'tool'
    expect(currentTurnTools(entries, isTool)).toEqual([])
    expect(latestToolRun(entries, isTool).map((item) => item.id)).toEqual([1])
  })

  it('错误摘要来自原始输出，优先保留真实异常行', () => {
    const summary = summarizeToolError(
      'Traceback (most recent call last):\n  File "process.py", line 23\nModuleNotFoundError: No module named PIL'
    )
    expect(summary).toBe('ModuleNotFoundError: No module named PIL')
    expect(summarizeToolError('')).toBe('工具返回失败，但没有输出错误日志。')
  })

  it('本次任务只统计最近一条用户消息之后的工具', () => {
    const entries = [
      { kind: 'user' as const },
      { kind: 'tool' as const, ...tool({ id: 1, toolName: 'bash', state: 'error' }) },
      { kind: 'assistant' as const },
      { kind: 'user' as const },
      { kind: 'tool' as const, ...tool({ id: 2, toolName: 'bash', state: 'done' }) },
      { kind: 'user' as const, appendMode: 'followUp' as const }
    ]
    const tools = currentTurnTools(entries, (entry): entry is (typeof entries)[number] & PiToolLike => entry.kind === 'tool')
    expect(tools.map((item) => item.id)).toEqual([2])
    expect(primaryError(tools)).toBeNull()
  })

  it('格式化文件大小不伪造单位', () => {
    expect(formatBytes(0)).toBe('0 B')
    expect(formatBytes(1536)).toBe('1.5 KB')
  })
})

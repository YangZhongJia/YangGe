import { describe, expect, it } from 'vitest'
import { toolEditPreview } from './pi-tools'

function tool(toolName: string, args: Record<string, unknown> | string) {
  return { toolName, args: typeof args === 'string' ? args : JSON.stringify(args) }
}

describe('toolEditPreview', () => {
  it('识别常见的旧/新文本字段组合', () => {
    expect(toolEditPreview(tool('edit', { file_path: 'a.ts', old_string: 'x', new_string: 'y' }))).toEqual({
      path: 'a.ts',
      oldText: 'x',
      newText: 'y'
    })
    expect(toolEditPreview(tool('write_file', { path: 'b.ts', oldText: 'p', newText: 'q' }))).toEqual({
      path: 'b.ts',
      oldText: 'p',
      newText: 'q'
    })
    expect(toolEditPreview(tool('apply_patch', { file: 'c.ts', before: '1', after: '2' }))).toEqual({
      path: 'c.ts',
      oldText: '1',
      newText: '2'
    })
  })

  it('新建文件只有新内容也算改动', () => {
    expect(toolEditPreview(tool('write', { path: 'new.ts', content: 'hello' }))).toEqual({
      path: 'new.ts',
      oldText: '',
      newText: 'hello'
    })
  })

  it('非文件类工具不做差异推断', () => {
    expect(toolEditPreview(tool('bash', { command: 'ls', old_string: 'a', new_string: 'b' }))).toBeNull()
    expect(toolEditPreview(tool('grep', { pattern: 'x' }))).toBeNull()
  })

  it('只有单侧字段时不算成对编辑', () => {
    expect(toolEditPreview(tool('read', { path: 'a.ts', pattern: 'x' }))).toBeNull()
  })

  it('保留首行缩进，只去掉结尾换行', () => {
    const preview = toolEditPreview(
      tool('edit', { path: 'a.ts', old_string: '  if (x) {\n    y()\n  }\n', new_string: '  if (x) {\n    z()\n  }' })
    )
    expect(preview?.oldText).toBe('  if (x) {\n    y()\n  }')
    expect(preview?.newText).toBe('  if (x) {\n    z()\n  }')
  })

  it('args 被截断成 … 后仍能用预置的 editPreview', () => {
    // 真实链路：PiPane 把参数截成前 4000 字符 + …，JSON 已不可解析。
    // 差异必须在截断前算好随条目带过来，否则「改动内容」整段消失。
    const longText = Array.from({ length: 200 }, (_, i) => `line ${i}`).join('\n')
    const truncated = JSON.stringify({ path: 'a.ts', old_string: longText, new_string: longText }).slice(0, 4000) + '…'
    expect(toolEditPreview({ toolName: 'edit', args: truncated })).toBeNull()
    expect(
      toolEditPreview({
        toolName: 'edit',
        args: truncated,
        editPreview: { path: 'a.ts', oldText: longText, newText: longText }
      })
    ).toEqual({ path: 'a.ts', oldText: longText, newText: longText })
  })

  it('参数不是 JSON 时安全返回 null', () => {
    expect(toolEditPreview(tool('edit', 'not json'))).toBeNull()
  })
})

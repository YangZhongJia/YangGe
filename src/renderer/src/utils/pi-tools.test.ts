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

  it('参数不是 JSON 时安全返回 null', () => {
    expect(toolEditPreview(tool('edit', 'not json'))).toBeNull()
  })
})

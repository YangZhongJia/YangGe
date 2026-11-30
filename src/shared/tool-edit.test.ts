import { describe, expect, it } from 'vitest'
import { extractToolEditPreview } from './tool-edit'

describe('extractToolEditPreview', () => {
  it('从对象参数里成对提取旧/新文本', () => {
    expect(extractToolEditPreview('edit', { file_path: 'a.ts', old_string: 'x', new_string: 'y' })).toEqual({
      path: 'a.ts',
      oldText: 'x',
      newText: 'y'
    })
  })

  it('从 JSON 字符串参数里提取，且保留首行缩进', () => {
    const args = JSON.stringify({ path: 'a.ts', old_string: '  if (x) {\n    y()\n  }\n', new_string: '  z()' })
    expect(extractToolEditPreview('apply_patch', args)).toEqual({
      path: 'a.ts',
      oldText: '  if (x) {\n    y()\n  }',
      newText: '  z()'
    })
  })

  it('整文件写入只有新内容时按新建处理', () => {
    expect(extractToolEditPreview('write_file', { path: 'new.ts', content: 'hello' })).toEqual({
      path: 'new.ts',
      oldText: '',
      newText: 'hello'
    })
  })

  it('非文件类工具与不完整的参数都不做推断', () => {
    expect(extractToolEditPreview('bash', { command: 'ls', old_string: 'a', new_string: 'b' })).toBeNull()
    expect(extractToolEditPreview('grep', { pattern: 'x' })).toBeNull()
    expect(extractToolEditPreview('edit', 'not json')).toBeNull()
  })

  it('截断成 … 的参数解析失败，返回 null（调用方须提前算）', () => {
    const long = Array.from({ length: 200 }, (_, i) => `line ${i}`).join('\n')
    const truncated = JSON.stringify({ path: 'a.ts', old_string: long, new_string: long }).slice(0, 4000) + '…'
    expect(extractToolEditPreview('edit', truncated)).toBeNull()
  })
})

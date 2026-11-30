import { describe, expect, it } from 'vitest'
import { parseUnifiedDiff } from './unified-diff'

const SAMPLE = `diff --git a/src/a.ts b/src/a.ts
index 1111111..2222222 100644
--- a/src/a.ts
+++ b/src/a.ts
@@ -1,4 +1,5 @@ export function run
 const a = 1
-const b = 2
+const b = 3
+const c = 4
 return a
@@ -10,2 +11,2 @@
-old
+new
 end
diff --git a/src/new.ts b/src/new.ts
new file mode 100644
index 0000000..3333333
--- /dev/null
+++ b/src/new.ts
@@ -0,0 +1,2 @@
+line one
+line two
diff --git a/gone.ts b/gone.ts
deleted file mode 100644
index 4444444..0000000
--- a/gone.ts
+++ /dev/null
@@ -1,1 +0,0 @@
-bye
`

describe('parseUnifiedDiff', () => {
  it('按文件切分并统计增删', () => {
    const parsed = parseUnifiedDiff(SAMPLE)
    expect(parsed.files).toHaveLength(3)
    // a.ts：+2/-1 与 +1/-1；new.ts：+2；gone.ts：-1
    expect(parsed.additions).toBe(5)
    expect(parsed.deletions).toBe(3)
  })

  it('识别新增、删除与修改状态和路径', () => {
    const parsed = parseUnifiedDiff(SAMPLE)
    const [modified, added, deleted] = parsed.files
    expect(modified.status).toBe('modified')
    expect(modified.path).toBe('src/a.ts')
    expect(added.status).toBe('added')
    expect(added.path).toBe('src/new.ts')
    expect(deleted.status).toBe('deleted')
    expect(deleted.path).toBe('gone.ts')
  })

  it('给每行正确的旧/新行号', () => {
    const [modified] = parseUnifiedDiff(SAMPLE).files
    const first = modified.hunks[0]
    expect(first.header).toBe('@@ -1,4 +1,5 @@ export function run')
    expect(first.section).toBe('export function run')
    expect(first.oldStart).toBe(1)
    expect(first.newStart).toBe(1)
    // 上下文行两边都有行号，新增行只有新行号，删除行只有旧行号
    expect(first.lines[0]).toEqual({ kind: 'context', text: 'const a = 1', oldLine: 1, newLine: 1 })
    expect(first.lines[1]).toEqual({ kind: 'del', text: 'const b = 2', oldLine: 2, newLine: null })
    expect(first.lines[2]).toEqual({ kind: 'add', text: 'const b = 3', oldLine: null, newLine: 2 })
    expect(first.lines[3]).toEqual({ kind: 'add', text: 'const c = 4', oldLine: null, newLine: 3 })
    expect(first.lines[4]).toEqual({ kind: 'context', text: 'return a', oldLine: 3, newLine: 4 })
  })

  it('第二个块的起始行号独立计算', () => {
    const [modified] = parseUnifiedDiff(SAMPLE).files
    const second = modified.hunks[1]
    expect(second.oldStart).toBe(10)
    expect(second.newStart).toBe(11)
    expect(second.lines[0]).toMatchObject({ kind: 'del', text: 'old', oldLine: 10 })
    expect(second.lines[1]).toMatchObject({ kind: 'add', text: 'new', newLine: 11 })
  })

  it('保留空行作为上下文行而不是丢弃', () => {
    const patch = [
      '--- a/f.txt',
      '+++ b/f.txt',
      '@@ -1,2 +1,2 @@',
      ' first',
      '',
      '-old',
      '+new'
    ].join('\n')
    const [file] = parseUnifiedDiff(patch).files
    expect(file.hunks[0].lines.map((line) => line.kind)).toEqual(['context', 'context', 'del', 'add'])
    expect(file.hunks[0].lines[1].text).toBe('')
  })

  it('识别二进制补丁且不产生行', () => {
    const patch = 'diff --git a/x.png b/x.png\nindex 111..222 100644\nBinary files a/x.png and b/x.png differ\n'
    const parsed = parseUnifiedDiff(patch)
    expect(parsed.files).toHaveLength(1)
    expect(parsed.files[0].binary).toBe(true)
    expect(parsed.files[0].status).toBe('binary')
    expect(parsed.files[0].hunks).toHaveLength(0)
  })

  it('识别重命名', () => {
    const patch = 'diff --git a/old.ts b/new.ts\nsimilarity index 100%\nrename from old.ts\nrename to new.ts\n'
    const [file] = parseUnifiedDiff(patch).files
    expect(file.status).toBe('renamed')
    expect(file.path).toBe('new.ts')
    expect(file.oldPath).toBe('old.ts')
  })

  it('没有 diff --git 头也能解析', () => {
    const patch = '--- a/x.ts\n+++ b/x.ts\n@@ -1 +1 @@\n-a\n+b\n'
    const parsed = parseUnifiedDiff(patch)
    expect(parsed.files).toHaveLength(1)
    expect(parsed.files[0].path).toBe('x.ts')
    expect(parsed.additions).toBe(1)
    expect(parsed.deletions).toBe(1)
  })

  it('空补丁不报错', () => {
    expect(parseUnifiedDiff('')).toEqual({ files: [], additions: 0, deletions: 0 })
  })

  it('无换行标记不占行号', () => {
    const patch = [
      '--- a/f.txt',
      '+++ b/f.txt',
      '@@ -1 +1 @@',
      '-a',
      '\\ No newline at end of file',
      '+b'
    ].join('\n')
    const [file] = parseUnifiedDiff(patch).files
    expect(file.hunks[0].lines[1]).toEqual({
      kind: 'meta',
      text: '\\ No newline at end of file',
      oldLine: null,
      newLine: null
    })
    expect(file.additions).toBe(1)
    expect(file.deletions).toBe(1)
  })
})

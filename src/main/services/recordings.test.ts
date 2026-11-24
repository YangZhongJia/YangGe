import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { RecordingService } from './recordings'

const roots: string[] = []
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }) })

describe('录屏文件服务', () => {
  it('按会话分片追加、结束并列出录像', async () => {
    const root = mkdtempSync(join(tmpdir(), 'yangge-record-')); roots.push(root)
    const service = new RecordingService(() => root)
    const started = service.start('屏幕 1')
    expect(started).toBeTruthy()
    expect(service.append(started!.id, new Uint8Array([1, 2, 3]).buffer)).toBe(true)
    expect(service.append('wrong', new Uint8Array([1]).buffer)).toBe(false)
    const finished = await service.finish(started!.id)
    expect(finished.ok).toBe(true)
    expect(readFileSync(started!.path)).toEqual(Buffer.from([1, 2, 3]))
    expect(service.list()).toHaveLength(1)
    expect(service.resolve(started!.path)).toBe(started!.path)
  })

  it('拒绝目录外路径和空录像', async () => {
    const root = mkdtempSync(join(tmpdir(), 'yangge-record-')); roots.push(root)
    const service = new RecordingService(() => root)
    const started = service.start()
    expect(started).toBeTruthy()
    expect((await service.finish(started!.id)).ok).toBe(false)
    expect(service.list()).toHaveLength(0)
    expect(service.resolve('C:\\Windows\\notepad.exe')).toBeNull()
  })
})

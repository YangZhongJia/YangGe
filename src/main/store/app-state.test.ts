import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { addSharedScanRanges, importScanRanges, loadAppState, saveAppSettings, saveProfile, saveProfileCaps, type ProfilePatch } from './app-state'
import { hashLockPin } from '../services/app-lock'

const directories: string[] = []

function makeState() {
  const directory = mkdtempSync(join(tmpdir(), 'pantry-profile-'))
  directories.push(directory)
  return loadAppState(directory, '0.0.0-test')
}

afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true })
})

describe('批量添加扫描网段', () => {
  it('按当前状态合并，保留预览后同步到的网段和来源，重启后仍存在', () => {
    const state = makeState()
    saveAppSettings(state, { scanRanges: ['10.1.0.0/24'] })
    addSharedScanRanges(state, [{ cidr: '10.2.0.0/24', addedAt: Date.now() }], { nodeId: 'peer', name: '同事' })
    const source = { ...state.config.scanRangeSources['10.2.0.0/24'] }
    expect(importScanRanges(state, '10.1.0.88/24\n10.3.0.88/24')).toEqual({ ok: true, added: 1 })
    expect(state.config.scanRanges).toEqual(['10.1.0.0/24', '10.2.0.0/24', '10.3.0.0/24'])
    expect(state.config.scanRangeSources['10.2.0.0/24']).toEqual(source)
    expect(state.config.scanRangeSources['10.3.0.0/24'].source).toBe('self')
    expect(loadAppState(directories[0], '0.0.0-test').config.scanRanges).toEqual(state.config.scanRanges)
  })

  it('发现非法输入或总额度已被同期同步占用时整批拒绝，不改变内存或磁盘', () => {
    const state = makeState()
    saveAppSettings(state, { scanRanges: Array.from({ length: 20 }, (_, i) => `10.${i}.0.0/24`) })
    const before = JSON.stringify(state.config)
    const saved = readFileSync(state.configPath, 'utf8')
    expect(importScanRanges(state, '10.40.0.0/24')).toEqual({ ok: false, reason: 'too-many' })
    expect(importScanRanges(state, '10.40.0.0/24\ninvalid')).toEqual({ ok: false, reason: 'invalid' })
    expect(importScanRanges(state, ['10.40.0.0/24'])).toEqual({ ok: false, reason: 'invalid' })
    expect(JSON.stringify(state.config)).toBe(before)
    expect(readFileSync(state.configPath, 'utf8')).toBe(saved)
  })

  it('重新手动导入会清除移除忽略标记，不改变已有来源', () => {
    const state = makeState()
    saveAppSettings(state, { scanRanges: ['10.1.0.0/24'] })
    saveAppSettings(state, { scanRanges: [] })
    expect(state.config.ignoredScanRanges['10.1.0.0/24']).toBeGreaterThan(0)
    expect(importScanRanges(state, '10.1.0.1/24')).toEqual({ ok: true, added: 1 })
    expect(state.config.ignoredScanRanges['10.1.0.0/24']).toBeUndefined()
  })
})

describe('锁屏配置', () => {
  it('没有有效密码哈希时拒绝保持启用，重启后按哈希恢复', () => {
    const state = makeState()
    expect(state.config.lockEnabled).toBe(false)
    saveAppSettings(state, { lockPinHash: 'not-a-hash', lockEnabled: true })
    expect(state.config.lockEnabled).toBe(true)
    const invalid = loadAppState(directories[0], '0.0.0-test')
    expect(invalid.config.lockPinHash).toBe('')
    expect(invalid.config.lockEnabled).toBe(false)

    const hash = hashLockPin('123456')
    saveAppSettings(invalid, { lockPinHash: hash, lockEnabled: true })
    const reloaded = loadAppState(directories[0], '0.0.0-test')
    expect(reloaded.config.lockEnabled).toBe(true)
    expect(reloaded.config.lockPinHash).toBe(hash)
  })
})

describe('手动状态持久化', () => {
  it('保存后重启恢复；非法值忽略并回退在线', () => {
    const state = makeState()
    expect(state.config.presenceStatus).toBe('online')

    saveAppSettings(state, { presenceStatus: 'slacking' })
    expect(state.config.presenceStatus).toBe('slacking')
    expect(loadAppState(directories[0], '0.0.0-test').config.presenceStatus).toBe('slacking')

    saveAppSettings(state, { presenceStatus: 'busy' as never })
    expect(state.config.presenceStatus).toBe('slacking')

    const raw = JSON.parse(readFileSync(state.configPath, 'utf8')) as Record<string, unknown>
    raw.presenceStatus = 'busy'
    writeFileSync(state.configPath, JSON.stringify(raw), 'utf8')
    expect(loadAppState(directories[0], '0.0.0-test').config.presenceStatus).toBe('online')
  })
})

describe('资料版本与持久化', () => {
  it('能力变化持久化递增版本，保留向导状态，重启后继续递增', () => {
    const state = makeState()
    expect(saveProfileCaps(state, ['rv1', 'rvs1'])).toBe(true)
    expect(state.profile.profileRev).toBe(2)
    expect(state.config.setupDone).toBe(false)
    const saved = readFileSync(state.configPath, 'utf8')
    expect(JSON.parse(saved)).toMatchObject({ profileRev: 2, setupDone: false })
    expect(saveProfileCaps(state, ['rv1', 'rvs1'])).toBe(false)
    expect(readFileSync(state.configPath, 'utf8')).toBe(saved)

    saveProfile(state, { ...state.config, company: '新公司' })
    expect(state.profile).toMatchObject({ company: '新公司', profileRev: 3, caps: ['rv1', 'rvs1'] })
    const reloaded = loadAppState(directories[0], '0.0.0-test')
    expect(reloaded.profile.profileRev).toBe(3)
    expect(saveProfileCaps(reloaded, ['rv1'])).toBe(true)
    expect(reloaded.profile.profileRev).toBe(4)
    expect(JSON.parse(readFileSync(reloaded.configPath, 'utf8')).profileRev).toBe(4)
  })

  it.each<Partial<ProfilePatch>>([
    { company: '新公司' }, { dept: '新部门' }, { team: '新团队' },
    { avatar: 3 }, { avatarHash: 'a'.repeat(64) }, { nick: '新昵称' }
  ])('运行中版本领先时，独立修改 %j 仍递增并保存', (patch) => {
    const state = makeState()
    const liveProfile = state.profile
    // 复现旧版能力更新仅推进运行中版本的状态。
    state.profile.profileRev += 2
    const previousRev = state.profile.profileRev

    saveProfile(state, { ...state.config, ...patch })

    expect(state.profile).toBe(liveProfile)
    expect(state.profile).toMatchObject({ ...patch, profileRev: previousRev + 1 })
    expect(JSON.parse(readFileSync(state.configPath, 'utf8')).profileRev).toBe(previousRev + 1)
    expect(loadAppState(directories[0], '0.0.0-test').profile).toMatchObject(state.profile)
  })

  it('只改保存目录或重复保存时保留运行中版本，不回退也不额外递增', () => {
    const state = makeState()
    state.profile.profileRev += 2
    const previousRev = state.profile.profileRev
    saveProfile(state, { ...state.config, fileDir: '/tmp/profile-files' })
    saveProfile(state, { ...state.config })
    expect(state.profile.profileRev).toBe(previousRev)
    expect(state.config.profileRev).toBe(previousRev)
    expect(JSON.parse(readFileSync(state.configPath, 'utf8')).profileRev).toBe(previousRev)
  })
})

describe('应用版本升级后的资料刷新', () => {
  it('版本变化时递增 profileRev 并落盘，同版本重启不再递增', () => {
    const directory = mkdtempSync(join(tmpdir(), 'pantry-version-rev-'))
    directories.push(directory)
    const first = loadAppState(directory, '1.15.8')
    expect(first.profile.ver).toBe('1.15.8')
    expect(first.profile.profileRev).toBe(1)

    const second = loadAppState(directory, '1.15.9')
    expect(second.profile.ver).toBe('1.15.9')
    expect(second.profile.profileRev).toBe(2)
    expect(JSON.parse(readFileSync(join(directory, 'config.json'), 'utf8'))).toMatchObject({
      appVersion: '1.15.9',
      profileRev: 2
    })

    const third = loadAppState(directory, '1.15.9')
    expect(third.profile.profileRev).toBe(2)
  })

  it('缺少 appVersion 的旧配置首次加载也递增一次，触发对端刷新能力', () => {
    const directory = mkdtempSync(join(tmpdir(), 'pantry-legacy-rev-'))
    directories.push(directory)
    loadAppState(directory, '1.15.8')
    const raw = JSON.parse(readFileSync(join(directory, 'config.json'), 'utf8')) as Record<string, unknown>
    delete raw.appVersion
    raw.profileRev = 7
    writeFileSync(join(directory, 'config.json'), JSON.stringify(raw))
    const upgraded = loadAppState(directory, '1.15.8')
    expect(upgraded.profile.profileRev).toBe(8)
    expect(JSON.parse(readFileSync(join(directory, 'config.json'), 'utf8'))).toMatchObject({
      appVersion: '1.15.8',
      profileRev: 8
    })
  })
})

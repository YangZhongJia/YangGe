import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { loadAppState, saveAppSettings } from './app-state'

const directories: string[] = []

function makeDir(): string {
  const directory = mkdtempSync(join(tmpdir(), 'pantry-local-api-'))
  directories.push(directory)
  return directory
}

function writeConfig(directory: string, config: unknown): void {
  writeFileSync(join(directory, 'config.json'), JSON.stringify(config), 'utf8')
}

function readConfig(directory: string): { localApi?: unknown } {
  return JSON.parse(readFileSync(join(directory, 'config.json'), 'utf8')) as { localApi?: unknown }
}

afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true })
})

describe('本地接口配置 localApi', () => {
  it('全新状态（无 config.json）默认开启 localApi 且落盘', () => {
    const directory = makeDir()
    const state = loadAppState(directory, '0.0.0-test')
    expect(state.config.localApi).toEqual({ enabled: true })
    expect(state.config.localApi.enabled).toBe(true)
    expect(readConfig(directory).localApi).toEqual({ enabled: true })
  })

  it('旧 config.json 缺少 localApi 字段时归一化为开启', () => {
    const directory = makeDir()
    writeConfig(directory, { nick: '旧用户' })
    const state = loadAppState(directory, '0.0.0-test')
    expect(state.config.localApi).toEqual({ enabled: true })
  })

  it('config.json 中显式 localApi.enabled === false 时保持关闭', () => {
    const directory = makeDir()
    writeConfig(directory, { nick: '旧用户', localApi: { enabled: false } })
    const state = loadAppState(directory, '0.0.0-test')
    expect(state.config.localApi).toEqual({ enabled: false })
  })

  it('saveAppSettings 关闭后重新加载仍为关闭，再开启后重新加载为开启', () => {
    const directory = makeDir()
    const state = loadAppState(directory, '0.0.0-test')
    expect(state.config.localApi.enabled).toBe(true)

    saveAppSettings(state, { localApi: { enabled: false } })
    expect(state.config.localApi.enabled).toBe(false)
    expect(readConfig(directory).localApi).toEqual({ enabled: false })
    expect(loadAppState(directory, '0.0.0-test').config.localApi.enabled).toBe(false)

    saveAppSettings(state, { localApi: { enabled: true } })
    expect(state.config.localApi.enabled).toBe(true)
    expect(readConfig(directory).localApi).toEqual({ enabled: true })
    expect(loadAppState(directory, '0.0.0-test').config.localApi.enabled).toBe(true)
  })

  it.each<[string, unknown, boolean]>([
    ['localApi 为 null', null, true],
    ['localApi 为 enabled: 0', { enabled: 0 }, true],
    ['localApi 为 enabled: "false"', { enabled: 'false' }, true],
    ['localApi 为空对象', {}, true],
    ['localApi 为数组', [], true],
    ['localApi 为 enabled: false', { enabled: false }, false]
  ])('损坏或非标准值（%s）按归一化规则处理', (_label, localApi, expected) => {
    const directory = makeDir()
    writeConfig(directory, { nick: '旧用户', localApi })
    const state = loadAppState(directory, '0.0.0-test')
    expect(state.config.localApi.enabled).toBe(expected)
  })

  it('saveAppSettings 收到非法 localApi 时归一化为开启', () => {
    const directory = makeDir()
    const state = loadAppState(directory, '0.0.0-test')
    saveAppSettings(state, { localApi: { enabled: false } })
    expect(state.config.localApi.enabled).toBe(false)

    // 仅显式 false 才关闭；缺少 enabled 的损坏对象回落到默认开启
    saveAppSettings(state, { localApi: null as unknown as { enabled: boolean } })
    expect(state.config.localApi.enabled).toBe(true)
    expect(readConfig(directory).localApi).toEqual({ enabled: true })
  })
})

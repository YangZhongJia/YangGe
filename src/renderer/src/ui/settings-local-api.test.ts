import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const settingsSource = readFileSync(new URL('../SettingsApp.vue', import.meta.url), 'utf8')
const englishSource = readFileSync(new URL('../../../i18n/en.ts', import.meta.url), 'utf8')

describe('本地 MCP / Agent 接口开关', () => {
  it('通用分组展示独立面板与开关', () => {
    expect(settingsSource).toContain("tr('本地 MCP / Agent 接口')")
    expect(settingsSource).toContain(
      "tr('允许本机 Agent 通过 CLI / MCP 以你的阳鸽身份收发消息；仅监听 127.0.0.1，关闭后立即停止监听。')"
    )
    expect(settingsSource).toContain("tr('启用本地接口')")
    expect(settingsSource).toContain(
      "tr('默认开启；关闭后本机 Agent 无法读取会话或发送单聊/群聊消息。')"
    )
    expect(settingsSource).toContain(':value="settings.localApi.enabled"')
    expect(settingsSource).toContain(':disabled="localApiBusy"')
    expect(settingsSource).toContain('@update:value="toggleLocalApi"')
    expect(settingsSource).toContain('<NSwitch')
  })

  it('开关保存受 busy 保护并同步返回的设置', () => {
    expect(settingsSource).toContain('const localApiBusy = ref(false)')
    expect(settingsSource).toContain('async function toggleLocalApi(value: boolean): Promise<void>')
    expect(settingsSource).toContain('if (localApiBusy.value) return')
    expect(settingsSource).toContain('window.pantry.saveAppSettings({ localApiEnabled: value })')
    expect(settingsSource).toContain('syncForm(next)')
    expect(settingsSource).toContain("flashSaved(tr('已保存'))")
    expect(settingsSource).toContain("flashSaved(tr('保存失败，请重试'))")
    expect(settingsSource).toContain('localApiBusy.value = false')
  })

  it('启用后展示运行状态与端口', () => {
    expect(settingsSource).toContain('v-if="settings.localApi.enabled"')
    expect(settingsSource).toContain('role="status"')
    expect(settingsSource).toContain("tr('运行中 · 127.0.0.1:{0}', { 0: settings.localApi.port })")
    expect(settingsSource).toContain("tr('接口未运行，请稍后重试或重启阳鸽。')")
    expect(settingsSource).not.toContain("tr('接口未运行，可能是端口监听失败，请重启阳鸽后重试。')")
    expect(settingsSource).toContain('class="local-api-status"')
    expect(settingsSource).toMatch(/\.local-api-status \{\s*margin: 8px 0 0;/)
  })

  it('英文词典包含新增文案', () => {
    expect(englishSource).toContain(
      '"本地 MCP / Agent 接口": "Local MCP / Agent API"'
    )
    expect(englishSource).toContain(
      '"允许本机 Agent 通过 CLI / MCP 以你的阳鸽身份收发消息；仅监听 127.0.0.1，关闭后立即停止监听。": "Allow local agents to read and send YangGe messages as you via CLI / MCP. Listens only on 127.0.0.1 and stops immediately when disabled."'
    )
    expect(englishSource).toContain('"启用本地接口": "Enable local API"')
    expect(englishSource).toContain(
      '"默认开启；关闭后本机 Agent 无法读取会话或发送单聊/群聊消息。": "On by default; when disabled, local agents cannot read conversations or send direct/group messages."'
    )
    expect(englishSource).toContain(
      '"运行中 · 127.0.0.1:{0}": "Running · 127.0.0.1:{0}"'
    )
    expect(englishSource).toContain(
      '"接口未运行，请稍后重试或重启阳鸽。": "API is not running. Try again later or restart YangGe."'
    )
    expect(englishSource).not.toContain('"接口未运行，可能是端口监听失败，请重启阳鸽后重试。"')
  })
})

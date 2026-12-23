<script setup lang="ts">
import { computed, onMounted, onUnmounted, reactive, ref } from 'vue'
import { tr } from '../utils/i18n'
import { REMOTE_PC_DEFAULT_PORT, type RemotePcStatus } from '../../../shared/remote-pc'

const status = ref<RemotePcStatus | null>(null)
const localIps = ref<string[]>([])
const showToken = ref(false)
const busy = ref(false)
const feedback = ref<{ kind: 'ok' | 'error' | 'info'; text: string } | null>(null)
const form = reactive({
  enabled: false,
  port: REMOTE_PC_DEFAULT_PORT,
  allow: '',
  publicHost: '',
  token: ''
})
let pollTimer: number | null = null

function syncForm(item: RemotePcStatus): void {
  form.enabled = item.enabled
  form.port = item.port
  form.allow = item.allow
  form.publicHost = item.publicHost
  form.token = item.token
}

async function refresh(): Promise<RemotePcStatus | null> {
  try {
    const next = await window.pantry.getRemotePcStatus()
    status.value = next
    localIps.value = next.localIps
    return next
  } catch (error) {
    status.value = null
    return null
  }
}

async function loadInitial(): Promise<void> {
  const next = await refresh()
  if (next) syncForm(next)
}

const stateText = computed(() => {
  if (!status.value) return tr('正在读取…')
  if (status.value.running) return tr('运行中 · v{0} · 端口 {1}', { 0: status.value.version, 1: status.value.port })
  return status.value.enabled ? tr('已启用但未运行') : tr('未启用')
})

const mcpUrl = computed(() => {
  if (status.value?.running) return status.value.url
  const host = form.publicHost || localIps.value[0] || '127.0.0.1'
  return `http://${host}:${form.port}/mcp`
})

async function save(): Promise<void> {
  if (busy.value) return
  busy.value = true
  feedback.value = null
  try {
    const result = await window.pantry.saveRemotePcSettings({
      enabled: form.enabled,
      port: Number(form.port),
      allow: form.allow,
      publicHost: form.publicHost,
      token: form.token
    })
    if (result.status) {
      status.value = result.status
      localIps.value = result.status.localIps
      if (result.saved) syncForm(result.status)
    }
    if (result.ok) {
      feedback.value = {
        kind: 'ok',
        text: result.status?.running
          ? tr('已保存并启动，控制端可按下方配置连接。')
          : tr('已保存，远程电脑服务已关闭。')
      }
    } else {
      feedback.value = { kind: 'error', text: result.error || tr('保存失败') }
    }
  } catch (error) {
    feedback.value = { kind: 'error', text: error instanceof Error ? error.message : String(error) }
  } finally {
    busy.value = false
  }
}

async function newToken(): Promise<void> {
  if (busy.value) return
  try {
    const token = await window.pantry.newRemotePcToken()
    if (!token) return
    form.token = token
    showToken.value = true
    feedback.value = { kind: 'info', text: tr('已生成新 Token，点击“保存并应用”后生效。') }
  } catch (error) {
    feedback.value = { kind: 'error', text: error instanceof Error ? error.message : String(error) }
  }
}

async function copyConfig(): Promise<void> {
  if (busy.value) return
  try {
    const result = await window.pantry.copyRemotePcConfig()
    if (result.ok) {
      feedback.value = { kind: 'ok', text: tr('已复制 MCP 配置（含 Token），可直接粘贴给控制端 AI。') }
    } else {
      feedback.value = { kind: 'error', text: result.error || tr('复制失败，请先启动服务。') }
    }
  } catch (error) {
    feedback.value = { kind: 'error', text: error instanceof Error ? error.message : String(error) }
  }
}

async function openInfo(): Promise<void> {
  try {
    const opened = await window.pantry.openRemotePcInfo()
    if (!opened) feedback.value = { kind: 'error', text: tr('未找到接入信息文件，请先保存并应用。') }
  } catch (error) {
    feedback.value = { kind: 'error', text: error instanceof Error ? error.message : String(error) }
  }
}

onMounted(() => {
  void loadInitial()
  pollTimer = window.setInterval(() => {
    if (!busy.value) void refresh()
  }, 5000)
})

onUnmounted(() => {
  if (pollTimer !== null) window.clearInterval(pollTimer)
})
</script>

<template>
  <section class="remote-pc">
    <header class="rp-head">
      <div class="rp-heading">
        <h2>{{ tr('远程电脑') }}</h2>
        <p>{{ tr('让控制端 AI 通过 MCP 在本机执行 PowerShell、读写文件、管理后台进程与截屏。') }}</p>
      </div>
      <span class="rp-state" :class="{ on: status?.running, warn: status?.enabled && !status?.running }">
        {{ stateText }}
      </span>
    </header>

    <p class="rp-warning">
      <strong>{{ tr('安全提示') }}</strong>
      <span>{{ tr('Token 等同于本机远程命令执行与文件读写权限。仅在内网或 Tailscale 等私有网络使用，切勿做公网端口映射；不要发给无关人员。') }}</span>
    </p>
    <p v-if="status?.lastError" class="rp-error-line">{{ status.lastError }}</p>

    <form class="rp-card" @submit.prevent="save">
      <label class="rp-switch-row">
        <span>
          <strong>{{ tr('启用远程电脑服务') }}</strong>
          <small>{{ tr('保存在本机；开启后随阳鸽启动，关闭阳鸽或本功能即停止。') }}</small>
        </span>
        <input v-model="form.enabled" class="rp-switch" type="checkbox" :disabled="busy" />
      </label>

      <div class="rp-grid">
        <label class="rp-field">
          <span>{{ tr('端口') }}</span>
          <input v-model.number="form.port" type="number" min="1" max="65535" step="1" :disabled="busy" />
        </label>
        <label class="rp-field">
          <span>{{ tr('展示地址（生成 MCP 地址用）') }}</span>
          <input
            v-model.trim="form.publicHost"
            type="text"
            list="rp-local-ips"
            autocomplete="off"
            placeholder="192.168.1.10"
            :disabled="busy"
          />
          <datalist id="rp-local-ips">
            <option v-for="ip in localIps" :key="ip" :value="ip" />
          </datalist>
        </label>
      </div>

      <label class="rp-field">
        <span>{{ tr('允许来源（IPv4 / CIDR，逗号分隔；留空表示不限制来源，仅靠 Token，不推荐）') }}</span>
        <input
          v-model.trim="form.allow"
          type="text"
          autocomplete="off"
          placeholder="192.168.1.0/24"
          :disabled="busy"
        />
      </label>

      <label class="rp-field">
        <span>{{ tr('Token（16-128 位十六进制）') }}</span>
        <div class="rp-token-row">
          <input
            v-model.trim="form.token"
            :type="showToken ? 'text' : 'password'"
            autocomplete="off"
            spellcheck="false"
            :disabled="busy"
          />
          <button type="button" class="rp-btn small" :disabled="busy" @click="showToken = !showToken">
            {{ showToken ? tr('隐藏') : tr('显示') }}
          </button>
          <button type="button" class="rp-btn small" :disabled="busy" @click="newToken">
            {{ tr('生成新 Token') }}
          </button>
        </div>
      </label>

      <p class="rp-hint">
        <span>{{ tr('MCP 地址：') }}</span>
        <code>{{ mcpUrl }}</code>
      </p>

      <div class="rp-actions">
        <button type="submit" class="rp-btn primary" :disabled="busy">
          {{ busy ? tr('正在应用…') : tr('保存并应用') }}
        </button>
        <button type="button" class="rp-btn" :disabled="busy || !status?.running" @click="copyConfig">
          {{ tr('复制 MCP 配置') }}
        </button>
        <button type="button" class="rp-btn" :disabled="busy || !status?.running" @click="openInfo">
          {{ tr('打开接入信息') }}
        </button>
      </div>

      <p v-if="feedback" class="rp-feedback" :class="feedback.kind">{{ feedback.text }}</p>
    </form>

    <p class="rp-foot">
      {{ tr('控制端把“复制 MCP 配置”的内容加入 mcpServers 后即可连接；支持 shell_exec、read_file、write_file、tail_file、list_directory、system_info、start_process、get_process_output、kill_process、take_screenshot。') }}
    </p>
  </section>
</template>

<style scoped>
.remote-pc {
  display: flex;
  flex-direction: column;
  gap: 14px;
  max-width: 820px;
}
.rp-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
}
.rp-heading h2 {
  margin: 0;
  font-size: 17px;
  font-weight: 700;
  color: var(--text-1);
}
.rp-heading p {
  margin: 4px 0 0;
  color: var(--text-3);
  font-size: 11px;
  line-height: 1.6;
}
.rp-state {
  flex: 0 0 auto;
  padding: 4px 9px;
  border: 1px solid var(--line);
  border-radius: 999px;
  background: var(--bg-list);
  color: var(--text-3);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.rp-state.on {
  border-color: color-mix(in srgb, var(--primary) 35%, var(--line));
  background: var(--primary-weak);
  color: var(--primary);
}
.rp-state.warn {
  border-color: color-mix(in srgb, #d97706 35%, var(--line));
  color: #b45309;
}
.rp-warning {
  display: flex;
  gap: 8px;
  margin: 0;
  padding: 10px 12px;
  border: 1px solid color-mix(in srgb, #d97706 28%, var(--line));
  border-radius: 9px;
  background: color-mix(in srgb, #f59e0b 8%, var(--bg-window));
  color: var(--text-2);
  font-size: 11px;
  line-height: 1.65;
}
.rp-warning strong {
  flex: 0 0 auto;
  color: #b45309;
}
.rp-error-line {
  margin: 0;
  color: #b91c1c;
  font-size: 11px;
}
.rp-card {
  display: flex;
  flex-direction: column;
  gap: 13px;
  padding: 16px;
  border: 1px solid var(--line);
  border-radius: 11px;
  background: var(--bg-window);
}
.rp-switch-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--line);
  cursor: pointer;
}
.rp-switch-row span {
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.rp-switch-row strong {
  font-size: 13px;
  font-weight: 650;
}
.rp-switch-row small {
  color: var(--text-3);
  font-size: 11px;
  line-height: 1.55;
}
.rp-switch {
  width: 18px;
  height: 18px;
  accent-color: var(--primary);
  cursor: pointer;
}
.rp-grid {
  display: grid;
  grid-template-columns: minmax(120px, 160px) minmax(0, 1fr);
  gap: 12px;
}
.rp-field {
  display: flex;
  flex-direction: column;
  gap: 5px;
  color: var(--text-3);
  font-size: 11px;
  line-height: 1.5;
}
.rp-field input {
  width: 100%;
  box-sizing: border-box;
  padding: 7px 9px;
  border: 1px solid var(--line);
  border-radius: 7px;
  background: var(--bg-list);
  color: var(--text-1);
  font: inherit;
  font-size: 12px;
  outline: none;
}
.rp-field input:focus {
  border-color: var(--primary);
}
.rp-token-row {
  display: flex;
  gap: 6px;
}
.rp-token-row input {
  flex: 1;
  min-width: 0;
  font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
}
.rp-hint {
  margin: 0;
  color: var(--text-3);
  font-size: 11px;
}
.rp-hint code {
  padding: 2px 5px;
  border-radius: 5px;
  background: var(--bg-list);
  color: var(--text-2);
  font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
  word-break: break-all;
}
.rp-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  padding-top: 2px;
}
.rp-btn {
  padding: 7px 12px;
  border: 1px solid var(--line);
  border-radius: 7px;
  background: var(--bg-list);
  color: var(--text-1);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}
.rp-btn.small {
  padding: 6px 9px;
  font-size: 11px;
  white-space: nowrap;
}
.rp-btn.primary {
  border-color: var(--primary);
  background: var(--primary);
  color: #fff;
}
.rp-btn:disabled {
  cursor: not-allowed;
  opacity: 0.5;
}
.rp-feedback {
  margin: 0;
  font-size: 11px;
  line-height: 1.55;
}
.rp-feedback.ok {
  color: #15803d;
}
.rp-feedback.error {
  color: #b91c1c;
}
.rp-feedback.info {
  color: var(--text-2);
}
.rp-foot {
  margin: 0;
  color: var(--text-3);
  font-size: 10px;
  line-height: 1.65;
}
@media (max-width: 720px) {
  .rp-grid {
    grid-template-columns: 1fr;
  }
}
</style>

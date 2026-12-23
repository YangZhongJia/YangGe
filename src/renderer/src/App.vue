<script setup lang="ts">
import { tr, language } from './utils/i18n'
import { computed, nextTick, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue'
import type { Component, ShallowRef } from 'vue'
import { darkTheme, dateZhCN, dateEnUS, enUS, NButton, NConfigProvider, NInput, zhCN } from 'naive-ui'
import type {
  AppInfo,
  CaptureFailureNotice,
  MainWindowShownEvent,
  SettingsView,
  WorkTaskBadgeEvent
} from '../../shared/ipc'
import { usePeersStore } from './stores/peers'
import { useChatStore } from './stores/chat'
import { useUpdateStore } from './stores/update'
import { useActivityStore } from './stores/activity'
import { useDuelStore } from './stores/duel'
import PeerList from './components/PeerList.vue'
import ConvList from './components/ConvList.vue'
import ChatPane from './components/ChatPane.vue'
import SetupWizard from './components/SetupWizard.vue'
import SearchPanel from './components/SearchPanel.vue'
import ProfileCard from './components/ProfileCard.vue'
import GroupCreator from './components/GroupCreator.vue'
// 群发功能已停用（决议 #62）：建讨论组即可满足同样诉求，群发无实际意义；保留代码留痕。
// import MassSender from './components/MassSender.vue'
import PantryIcon from './components/PantryIcon.vue'
import RailNavIcon from './components/RailNavIcon.vue'
import WindowControls from './components/WindowControls.vue'
import WindowDragStrip from './components/WindowDragStrip.vue'
import StartupParticle from './components/StartupParticle.vue'
import LockScreen from './components/LockScreen.vue'
import NoodleBowlEffect from './components/NoodleBowlEffect.vue'
import VersionHighlights from './components/VersionHighlights.vue'
import DuelInviteToast from './components/DuelInviteToast.vue'
import startupIconUrl from '../../../build/icons/pantry-logo-icon.png?url'
import { useGroupsStore } from './stores/groups'
import type { PeerView } from '../../shared/ipc'
import type { PresenceStatus } from '../../shared/protocol'
import { applyAppearance } from './utils/appearance'
import { applyPerformanceProfile } from './utils/performance-profile'
import { isPlainEscape } from './utils/escape'
import AvatarMark from './components/AvatarMark.vue'
import StatusBadge from './components/StatusBadge.vue'
import PresenceIcon from './components/PresenceIcon.vue'
import CabinetList from './components/CabinetList.vue'
import CabinetPane from './components/CabinetPane.vue'
import RecordPane from './components/RecordPane.vue'
import RemotePcPane from './components/RemotePcPane.vue'
import ToolboxPane from './components/ToolboxPane.vue'
import ActivityIndicator from './components/ActivityIndicator.vue'
import WorkTasksPane from './components/WorkTasksPane.vue'
import { useCabinetStore } from './stores/cabinet'
import { randomQuote } from './utils/quotes'
import { PRESENCE_STATUS_OPTIONS } from './utils/presence-status'
import doveMarkUrl from './assets/brand/yangge-mark.svg?url'
import { teahouseDarkThemeOverrides, teahouseLightThemeOverrides } from './ui/naive-theme'
import { accentPalette, normalizeAccent } from './utils/accents'
import { releaseHighlightsFor, VERSION_SEEN_KEY } from './data/release-highlights'

type Tab = 'chat' | 'contacts' | 'forum' | 'pi' | 'cabinet' | 'agent' | 'tasks' | 'record' | 'toolbox' | 'remote-pc'

// 暂时隐藏协作任务与 Agent 入口；保留页面、store 与 IPC，打开此开关即可恢复。
const SHOW_TASK_AGENT_ENTRIES = false

const tab = ref<Tab>('chat')
// Agent 面板较重（权限弹窗/转录样式）；首次切到 Agent 页签时再加载，
// 避免进入 App.vue 的静态 CSS 闭包，也避免 App 内再套 defineAsyncComponent 影响五入口 manifest。
const AgentPane = shallowRef<Component | null>(null)
const PiWorkspacePane: ShallowRef<Component | null> = shallowRef(null)
const ForumPane: ShallowRef<Component | null> = shallowRef(null)
let agentPaneRequested = false
let piPaneRequested = false
let forumPaneRequested = false
watch(
  tab,
  (next) => {
    const loadedAgentPane: Component | null = AgentPane.value
    if (next === 'agent' && !loadedAgentPane && !agentPaneRequested) {
      agentPaneRequested = true
      void import('./components/AgentPane.vue')
        .then((module) => {
          AgentPane.value = module.default as Component
        })
        .catch(() => {
          agentPaneRequested = false
        })
    }
    if (next === 'forum' && !ForumPane.value && !forumPaneRequested) {
      forumPaneRequested = true
      void import('./components/ForumPane.vue')
        .then((module) => {
          ForumPane.value = module.default as Component
        })
        .catch(() => {
          forumPaneRequested = false
        })
    }
    if (next === 'pi' && !appLocked.value && !PiWorkspacePane.value && !piPaneRequested) {
      piPaneRequested = true
      void import('./components/PiPane.vue')
        .then((module) => {
          PiWorkspacePane.value = module.default as Component
        })
        .catch(() => {
          piPaneRequested = false
        })
    }
  },
  { immediate: true }
)

const forumUnread = ref(0)
let stopForumUnread: (() => void) | null = null

const taskBadge = ref<WorkTaskBadgeEvent>({ dueToday: 0, overdue: 0 })
const taskBadgeTotal = computed(() => taskBadge.value.dueToday + taskBadge.value.overdue)
let stopTaskBadge: (() => void) | null = null
let stopOpenTasks: (() => void) | null = null

const searchQuery = ref('')
const selectedPeerId = ref<string | null>(null)
const showGroupCreator = ref(false)
// const showMassSender = ref(false) // 群发已停用（决议 #62）
const groupsStore = useGroupsStore()
const cabinetStore = useCabinetStore()

/** 设置窗「打开文件柜」与私聊面板「在文件柜里打开」都走这里（决议 #284） */
function showCabinet(peerId: string): void {
  tab.value = 'cabinet'
  if (peerId) cabinetStore.selectPeer(peerId)
}

/** 工具箱是录屏与文件柜的唯一一级入口；二级页通过它进入。 */
function openToolbox(): void {
  tab.value = 'toolbox'
}

function openToolboxPage(page: 'record' | 'cabinet' | 'remote-pc'): void {
  tab.value = page
}

/** 二级页返回到工具箱首页。 */
function backToToolbox(): void {
  tab.value = 'toolbox'
}

const selectedPeer = computed<PeerView | null>(() =>
  selectedPeerId.value ? (peersStore.byId(selectedPeerId.value) ?? null) : null
)

function onSelectPeer(peer: PeerView): void {
  selectedPeerId.value = peer.nodeId
}

async function chatWith(nodeId: string): Promise<void> {
  await chatStore.openPeer(nodeId)
  selectedPeerId.value = null
  tab.value = 'chat'
}

/** 接受角斗邀请后切到对应会话，让角斗场浮层可见。 */
async function openDuelConversation(nodeId: string): Promise<void> {
  tab.value = 'chat'
  selectedPeerId.value = null
  await chatStore.openPeer(nodeId)
}

function openSettings(event?: Event): void {
  releaseRailFocus(event)
  void window.pantry.openSettings()
}

// 局域网自更新提示（决议 #166/#172）：发现同平台更高版本的在线源时，导航栏出现升级入口；机制说明收进问号提示。
const updateStore = useUpdateStore()
const activityStore = useActivityStore()
const updateRequested = ref(false)
let updateRequestedTimer: ReturnType<typeof setTimeout> | null = null
const duelStore = useDuelStore()
const showUpdatePanel = ref(false)
const updateRequesting = ref(false)
const updateRequestMsg = ref('')
const updateHelpText = computed(() => (tr('将从内网同平台节点请求安装包，不访问外网；接收完成后点击「重启并完成更新」自动安装。')))
const updateHintLabel = computed(() =>
  updateStore.available
    ? tr('内网有新版 v{0}（来自 {1}）', { 0: updateStore.available.version, 1: updateStore.available.fromName })
    : ''
)
// 旧版本安装包可能残留在“已就绪”状态；只有与当前最新源同版本时才允许安装，
// 避免用户点「重启并完成更新」却反复装回 1.13.0。
const readyUpdateMatchesAvailable = computed(() =>
  !!updateStore.packageReady &&
  !!updateStore.available &&
  updateStore.packageReady.version === updateStore.available.version
)
function clearUpdateRequested(): void {
  updateRequested.value = false
  if (updateRequestedTimer) clearTimeout(updateRequestedTimer)
  updateRequestedTimer = null
}
watch(() => updateStore.available?.version, () => clearUpdateRequested())
watch(() => updateStore.packageReady?.version, (version) => { if (version) clearUpdateRequested() })
const activityActive = computed(() => Boolean(updateRequested.value || updateStore.downloading || activityStore.kind))
const activityKind = computed<'update' | 'external'>(() => updateRequested.value || updateStore.downloading ? 'update' : 'external')
const activityLabel = computed(() => {
  if (updateRequested.value || updateStore.downloading) return tr('正在更新阳鸽')
  if (activityStore.kind === 'external') return tr('正在同步消息')
  return ''
})
const activityDetail = computed(() => {
  if (updateRequested.value || updateStore.downloading) {
    if (updateStore.total <= 0) return tr('正在等待安装包…')
    return tr('{0} / {1}', { 0: `${Math.round(updateStore.received / 1024 / 1024)} MB`, 1: `${Math.round(updateStore.total / 1024 / 1024)} MB` })
  }
  return activityStore.detail
})
const activityProgress = computed(() => {
  if (!updateRequested.value && !updateStore.downloading) return null
  return updateStore.total > 0 ? updateStore.received / updateStore.total * 100 : null
})
function toggleUpdatePanel(event?: Event): void {
  releaseRailFocus(event)
  showUpdatePanel.value = !showUpdatePanel.value
}
async function requestUpdatePackage(): Promise<void> {
  if (updateRequesting.value || updateRequested.value) return
  updateRequesting.value = true
  updateRequestMsg.value = ''
  try {
    const ok = await window.pantry.requestUpdate()
    if (ok) {
      updateRequested.value = true
      if (updateRequestedTimer) clearTimeout(updateRequestedTimer)
      updateRequestedTimer = setTimeout(() => {
        updateRequested.value = false
        updateRequestedTimer = null
        updateRequestMsg.value = tr('接收安装包超时，请重试。')
      }, 180_000)
      updateRequestMsg.value = tr('请求已发出，正在接收安装包…')
    } else {
      updateRequestMsg.value = tr('请求未送达，请稍后重试。')
    }
  } catch {
    updateRequestMsg.value = tr('请求更新失败，请稍后重试。')
  } finally {
    updateRequesting.value = false
  }
}
const updateInstalling = ref(false)
async function installReadyUpdate(): Promise<void> {
  if (updateInstalling.value) return
  updateInstalling.value = true
  try {
    const ok = await window.pantry.installUpdate()
    if (!ok) updateRequestMsg.value = tr('安装失败，请手动运行数据目录 data/updates 里的安装包。')
    else clearUpdateRequested()
  } catch {
    updateRequestMsg.value = tr('安装失败，请手动运行数据目录 data/updates 里的安装包。')
  } finally {
    updateInstalling.value = false
  }
}
const info = ref<AppInfo | null>(null)
const versionHighlights = computed(() =>
  info.value ? releaseHighlightsFor(info.value.version) : null
)
const showVersionHighlights = ref(false)
function maybeShowVersionHighlights(): void {
  if (showVersionHighlights.value || appLocked.value || showWizard.value) return
  if (!settings.value?.setupDone) return
  const highlights = versionHighlights.value
  if (!highlights) return
  try {
    if (localStorage.getItem(VERSION_SEEN_KEY) === highlights.version) return
  } catch {
    return
  }
  showVersionHighlights.value = true
}
function dismissVersionHighlights(): void {
  const highlights = versionHighlights.value
  if (highlights) {
    try {
      localStorage.setItem(VERSION_SEEN_KEY, highlights.version)
    } catch {
      // 存储不可用时本次仍关闭，避免弹窗卡住主界面。
    }
  }
  showVersionHighlights.value = false
}
// 主界面空态随机名言（决议 #82）：组件创建（每次打开软件）时随机一条，纯本地内置
const quote = ref(randomQuote())
const settings = ref<SettingsView | null>(null)
// 主题（决议 #327）：light/dark/auto（auto 跟随系统）；accent 五色换装
const systemDark = ref(false)
let systemThemeQuery: MediaQueryList | null = null
const effectiveDark = computed(() => {
  const theme = settings.value?.theme ?? 'light'
  return theme === 'auto' ? systemDark.value : theme === 'dark'
})
const accent = computed(() => normalizeAccent(settings.value?.accent))
const naiveTheme = computed(() => (effectiveDark.value ? darkTheme : null))
const naiveThemeOverrides = computed(() =>
  effectiveDark.value
    ? teahouseDarkThemeOverrides(accentPalette(accent.value, true))
    : teahouseLightThemeOverrides(accentPalette(accent.value, false))
)
const showWizard = ref(false)
const appLocked = ref(false)
let stopLockRequested: (() => void) | null = null
const settingsWindowOpen = ref(false)
const peersStore = usePeersStore()
const chatStore = useChatStore()
const noodleFx = ref<{ play: () => void } | null>(null)
watch(
  () => chatStore.noodleBurst,
  (burst) => {
    if (!burst) return
    void nextTick(() => noodleFx.value?.play())
  }
)
let stopSettings: (() => void) | null = null
let stopSettingsWindowState: (() => void) | null = null
let stopCabinetOpen: (() => void) | null = null
let stopWindowShown: (() => void) | null = null
/** 当前会话已由聊天面板展示角斗邀请时，不再叠右下角提示卡。 */
const duelInviteVisible = computed(() => {
  const invite = duelStore.pendingInvite
  if (!invite) return false
  if (!chatStore.activeConv || chatStore.activeConv.peerId !== invite.peerId) return true
  const chatPaneVisible = tab.value === 'chat' || (tab.value === 'contacts' && !selectedPeer.value)
  return !chatPaneVisible
})
const motionRef = ref<InstanceType<typeof StartupParticle> | null>(null)
const motionPending = ref(false)
let motionPendingReason: MainWindowShownEvent['reason'] = 'startup'
let startupMotionSeen = false

/**
 * 主进程在 ready-to-show / 托盘唤起 / restore 时通知。首次事件若早于 settings 加载，
 * 先挂起，等组件真正挂载后再播——避免窗口还没显示就把 800ms 动效跑完。
 */
function requestMotion(reason: MainWindowShownEvent['reason']): void {
  if (reason === 'startup') {
    if (startupMotionSeen) return
    startupMotionSeen = true
  }
  if (settings.value?.startupMotion === false) return
  const motion = motionRef.value
  if (motion) {
    motionPending.value = false
    motion.play(reason)
    return
  }
  motionPending.value = true
  motionPendingReason = reason
}

watch(motionRef, (motion) => {
  if (!motion || !motionPending.value) return
  motionPending.value = false
  if (settings.value?.startupMotion === false) return
  motion.play(motionPendingReason)
})
watch(
  () => settings.value?.startupMotion,
  (enabled) => {
    if (enabled === false) motionPending.value = false
  }
)
// 版本亮点只在主界面、非向导、非锁屏时展示；升级后第一次进入触发一次。
watch(
  () => [appLocked.value, showWizard.value, settings.value?.setupDone, info.value?.version] as const,
  () => maybeShowVersionHighlights(),
  { flush: 'post' }
)
let stopCaptureFailed: (() => void) | null = null
let stopTransferBlocked: (() => void) | null = null
let stopNetState: (() => void) | null = null
const blockedTransferPort = ref<number | null>(null)
let captureNoticeTimer: ReturnType<typeof setTimeout> | null = null
let railHintTimer: ReturnType<typeof setTimeout> | null = null
let railFocusReleaseTimer: ReturnType<typeof setTimeout> | null = null
let pendingRailHint: string | null = null

const captureNotice = ref<CaptureFailureNotice | null>(null)
const statusMenuOpen = ref(false)
const currentPresenceStatus = computed<PresenceStatus>(
  () => settings.value?.presenceStatus ?? 'online'
)
const selfName = computed(() => settings.value?.nick.trim() || tr('未设置昵称'))
const selfOrgPath = computed(() => {
  const parts = [settings.value?.company, settings.value?.dept, settings.value?.team]
    .map((item) => item?.trim())
    .filter((item): item is string => Boolean(item))
  return parts.length > 0 ? parts.join(' / ') : tr('未设置组织信息')
})
const selfIpText = computed(() => info.value?.localIp || tr('正在获取'))
const selfHostText = computed(() => settings.value?.host.trim() || tr('主机名未加载'))
const selfNodeShort = computed(() => info.value?.nodeId.slice(0, 8) ?? tr('加载中'))
const activeRailHint = ref<string | null>(null)

function closeStatusMenu(): void {
  statusMenuOpen.value = false
}

function toggleStatusMenu(): void {
  statusMenuOpen.value = !statusMenuOpen.value
}

async function choosePresenceStatus(status: PresenceStatus): Promise<void> {
  statusMenuOpen.value = false
  settings.value = await window.pantry.saveAppSettings({ presenceStatus: status })
}

watch(language, () => applyWindowTitle(settings.value))

function applyWindowTitle(next: SettingsView | null): void {
  const nick = next?.setupDone ? next.nick.trim() : ''
  document.title = nick ? `${nick}-阳鸽` : tr('阳鸽')
}

function onVisibilityChange(): void {
  if (document.visibilityState === 'hidden') chatStore.forgetConversationScrolls()
}

function showCaptureFailure(notice: CaptureFailureNotice): void {
  captureNotice.value = notice
  if (captureNoticeTimer) clearTimeout(captureNoticeTimer)
  captureNoticeTimer = setTimeout(() => {
    captureNotice.value = null
    captureNoticeTimer = null
  }, 7000)
}

function dismissCaptureFailure(): void {
  captureNotice.value = null
  if (captureNoticeTimer) clearTimeout(captureNoticeTimer)
  captureNoticeTimer = null
}

function clearRailHintTimer(): void {
  if (railHintTimer) clearTimeout(railHintTimer)
  railHintTimer = null
  pendingRailHint = null
}

function scheduleRailHint(key: string): void {
  if (activeRailHint.value === key || pendingRailHint === key) return
  clearRailHintTimer()
  pendingRailHint = key
  railHintTimer = setTimeout(() => {
    activeRailHint.value = key
    clearRailHintTimer()
  }, 520)
}

function hideRailHint(key?: string): void {
  clearRailHintTimer()
  if (!key || activeRailHint.value === key) activeRailHint.value = null
}

function clearRailFocusReleaseTimer(): void {
  if (railFocusReleaseTimer) clearTimeout(railFocusReleaseTimer)
  railFocusReleaseTimer = null
}

function releaseRailFocus(event?: Event): void {
  const eventTarget = event?.currentTarget
  if (eventTarget instanceof HTMLElement) eventTarget.blur()

  const active = document.activeElement
  if (active instanceof HTMLElement && active.classList.contains('rail-btn')) active.blur()
}

function releaseInitialRailFocus(): void {
  clearRailFocusReleaseTimer()
  void nextTick(() => {
    requestAnimationFrame(() => {
      releaseRailFocus()
      railFocusReleaseTimer = setTimeout(() => {
        releaseRailFocus()
        railFocusReleaseTimer = null
      }, 0)
    })
  })
}

function activateTab(next: Tab, event: Event): void {
  tab.value = next
  hideRailHint()
  releaseRailFocus(event)
}

let composing = false
function onCompositionStart(): void { composing = true }
function onCompositionEnd(): void { composing = false }

function onMainKeydown(event: KeyboardEvent): void {
  if (appLocked.value) return
  if (statusMenuOpen.value && isPlainEscape(event, composing)) {
    event.preventDefault()
    closeStatusMenu()
    return
  }
  if (!isPlainEscape(event, composing) || showWizard.value || settingsWindowOpen.value) return
  // document / 控件先消费按键；window 上的弹窗处理器可能后注册，因此先保留弹窗优先权。
  const hasPopup = [...document.querySelectorAll<HTMLElement>(
    'dialog[open], [role="dialog"]:not(.update-pop), [role="menu"], .n-base-select-menu'
  )].some((element) => element.getClientRects().length > 0)
  if (showGroupCreator.value || hasPopup) return
  event.preventDefault()
  if (showUpdatePanel.value) showUpdatePanel.value = false
  else void window.pantry.hideMainWindow()
}

onMounted(async () => {
  stopTaskBadge = window.pantry.onWorkTaskBadge((badge) => {
    taskBadge.value = badge
  })
  stopOpenTasks = window.pantry.onOpenTasks(() => {
    if (SHOW_TASK_AGENT_ENTRIES) tab.value = 'tasks'
  })
  void window.pantry.getWorkTaskBadge().then((badge) => {
    taskBadge.value = badge
  }).catch(() => undefined)
  const refreshForumUnread = (): void => {
    void window.pantry.forumUnread().then((value) => {
      forumUnread.value = value
    }).catch(() => undefined)
  }
  refreshForumUnread()
  stopForumUnread = window.pantry.onForumChanged(refreshForumUnread)
  try {
    systemThemeQuery = window.matchMedia('(prefers-color-scheme: dark)')
    systemDark.value = systemThemeQuery.matches
    systemThemeQuery.addEventListener('change', (e) => {
      systemDark.value = e.matches
    })
  } catch {
    // 老系统无 matchMedia 时维持 light
  }
  stopTransferBlocked = window.pantry.onTransferSendBlocked((state) => { blockedTransferPort.value = state.port })
  stopNetState = window.pantry.onNetState((state) => {
    if (state.transfer) blockedTransferPort.value = state.transfer.available ? null : state.transfer.port
  })
  void window.pantry.getNetState().then((state) => {
    if (state.transfer && !state.transfer.available) blockedTransferPort.value = state.transfer.port
  })
  // 先订阅再等待初始化 IPC，避免用户启动后立即点设置时错过遮罩状态。
  stopSettingsWindowState = window.pantry.onSettingsWindowState((open) => {
    settingsWindowOpen.value = open
  })
  stopCabinetOpen = window.pantry.onCabinetFocusPeer((peerId) => showCabinet(peerId))
  stopWindowShown = window.pantry.onMainWindowShown((event) => requestMotion(event.reason))
  stopLockRequested = window.pantry.onLockRequested(() => {
    if (settings.value?.lockEnabled) appLocked.value = true
  })
  void peersStore.init()
  void chatStore.init()
  void duelStore.init()
  void groupsStore.init()
  void updateStore.init()
  document.addEventListener('visibilitychange', onVisibilityChange)
  document.addEventListener('click', closeStatusMenu)
  info.value = await window.pantry.getAppInfo()
  applyPerformanceProfile(info.value)
  settings.value = await window.pantry.getSettings()
  if (settings.value?.lockEnabled) appLocked.value = true
  applyAppearance(settings.value)
  watch(systemDark, () => {
    applyAppearance(settings.value!)
  })
  applyWindowTitle(settings.value)
  showWizard.value = settings.value !== null && !settings.value.setupDone
  stopSettings = window.pantry.onSettingsUpdated((next) => {
    settings.value = next
    if (!next.lockEnabled) appLocked.value = false
    applyAppearance(next)
    applyWindowTitle(next)
  })
  stopCaptureFailed = window.pantry.onCaptureFailed(showCaptureFailure)
  window.addEventListener('keydown', onMainKeydown)
  document.addEventListener('compositionstart', onCompositionStart)
  document.addEventListener('compositionend', onCompositionEnd)
  window.addEventListener('blur', onCompositionEnd)
  releaseInitialRailFocus()
})

onUnmounted(() => {
  document.removeEventListener('visibilitychange', onVisibilityChange)
  document.removeEventListener('click', closeStatusMenu)
  window.removeEventListener('keydown', onMainKeydown)
  document.removeEventListener('compositionstart', onCompositionStart)
  document.removeEventListener('compositionend', onCompositionEnd)
  window.removeEventListener('blur', onCompositionEnd)
  stopSettings?.()
  stopSettingsWindowState?.()
  stopCabinetOpen?.()
  stopWindowShown?.()
  stopLockRequested?.()
  stopLockRequested = null
  stopCaptureFailed?.()
  stopTransferBlocked?.()
  stopNetState?.()
  stopTaskBadge?.()
  stopOpenTasks?.()
  stopTaskBadge = null
  stopForumUnread?.()
  stopForumUnread = null
  stopOpenTasks = null
  duelStore.dispose()
  dismissCaptureFailure()
  hideRailHint()
  clearRailFocusReleaseTimer()
})
</script>

<template>
  <NConfigProvider
    abstract
    :theme="naiveTheme"
    :theme-overrides="naiveThemeOverrides"
    :locale="language === 'en' ? enUS : zhCN"
    :date-locale="language === 'en' ? dateEnUS : dateZhCN"
  >
  <SetupWizard v-if="showWizard && settings" :settings="settings" @done="showWizard = false" />
  <!-- 启动 / 托盘唤起动效：独立 overlay，不参与布局，pointer-events 全关 -->
  <StartupParticle
    v-if="settings && settings.startupMotion"
    ref="motionRef"
    :icon-url="startupIconUrl"
  />
  <!-- 角斗邀请：当前会话已有角斗浮层时不再叠加提示。 -->
  <DuelInviteToast v-if="duelInviteVisible" @open="openDuelConversation" />
  <!-- 沉浸式无标题栏（决议 #49/#52）：顶部 32px 隐形拖拽带 + Win/Linux 自绘窗口控制按钮 -->
  <WindowDragStrip />
  <WindowControls />
  <Transition name="settings-scrim">
    <div v-if="settingsWindowOpen" class="settings-scrim" aria-hidden="true"></div>
  </Transition>
  <div class="shell" :class="{ 'shell--booting': !settings }" :inert="appLocked" :aria-hidden="appLocked ? 'true' : undefined">
    <nav class="rail">
      <div class="avatar-wrap" :class="{ 'menu-open': statusMenuOpen }">
        <button
          type="button"
          class="avatar-trigger"
          :aria-label="tr('切换状态')"
          aria-haspopup="menu"
          :aria-expanded="statusMenuOpen"
          @click.stop="toggleStatusMenu"
        >
          <AvatarMark
            class="avatar"
            :avatar="settings?.avatar ?? -1"
            :avatar-hash="settings?.avatarHash"
            :name="settings?.nick ?? tr('茶')"
          />
        </button>
        <div class="self-card" aria-hidden="true">
          <div class="self-card-head">
            <AvatarMark
              class="self-card-avatar"
              :avatar="settings?.avatar ?? -1"
              :avatar-hash="settings?.avatarHash"
              :name="settings?.nick ?? tr('茶')"
            />
            <div class="self-card-title">
              <div class="self-card-name">{{ selfName }}</div>
              <div class="self-card-subtitle">{{ tr('本机账户') }}</div>
              <div class="self-card-status-line">
                <StatusBadge :status="currentPresenceStatus" />
              </div>
            </div>
          </div>
          <div class="self-card-body">
            <div class="self-card-network">
              <span class="self-card-network-label">{{ tr('本机 IP') }}</span>
              <span class="self-card-ip">{{ selfIpText }}</span>
            </div>
            <dl class="self-card-details">
              <div class="self-card-detail">
                <dt>{{ tr('组织') }}</dt>
                <dd>{{ selfOrgPath }}</dd>
              </div>
              <div class="self-card-detail">
                <dt>{{ tr('设备') }}</dt>
                <dd>{{ selfHostText }}</dd>
              </div>
            </dl>
            <div class="self-card-node">
              <span>{{ tr('节点 ID') }}</span>
              <strong>{{ selfNodeShort }}</strong>
            </div>
          </div>
        </div>
        <div
          v-if="statusMenuOpen"
          class="status-menu"
          role="menu"
          :aria-label="tr('选择状态')"
          @click.stop
        >
          <div class="status-menu-head">{{ tr('当前状态') }}</div>
          <button
            v-for="option in PRESENCE_STATUS_OPTIONS"
            :key="option.value"
            type="button"
            role="menuitemradio"
            :aria-checked="currentPresenceStatus === option.value"
            :class="{ on: currentPresenceStatus === option.value }"
            @click="choosePresenceStatus(option.value)"
          >
            <PresenceIcon
              class="status-menu-icon"
              :class="`is-${option.value}`"
              :status="option.value"
              :size="14"
            />
            <span>{{ tr(option.label) }}</span>
            <span v-if="currentPresenceStatus === option.value" class="status-menu-check" aria-hidden="true">✓</span>
          </button>
        </div>
      </div>
      <button
        type="button"
        class="rail-btn rail-hint"
        :class="{ active: tab === 'chat', 'show-hint': activeRailHint === 'chat' }"
        :data-label="tr('聊天')"
        :aria-label="tr('聊天')"
        @pointermove="scheduleRailHint('chat')"
        @pointerleave="hideRailHint('chat')"
        @click="activateTab('chat', $event)"
      >
        <RailNavIcon name="chat" />
        <span v-if="chatStore.totalUnread > 0" class="rail-badge">{{
          chatStore.totalUnread > 99 ? '99+' : chatStore.totalUnread
        }}</span>
      </button>
      <button
        type="button"
        class="rail-btn rail-hint"
        :class="{ active: tab === 'contacts', 'show-hint': activeRailHint === 'contacts' }"
        :data-label="tr('通讯录')"
        :aria-label="tr('通讯录')"
        @pointermove="scheduleRailHint('contacts')"
        @pointerleave="hideRailHint('contacts')"
        @click="activateTab('contacts', $event)"
      >
        <RailNavIcon name="contacts" />
      </button>
      <button
        type="button"
        class="rail-btn rail-hint"
        :class="{ active: tab === 'forum', 'show-hint': activeRailHint === 'forum' }"
        :data-label="tr('小树林论坛')"
        :aria-label="tr('小树林论坛')"
        @pointermove="scheduleRailHint('forum')"
        @pointerleave="hideRailHint('forum')"
        @click="activateTab('forum', $event)"
      >
        <RailNavIcon name="forum" />
        <span v-if="forumUnread > 0" class="rail-badge">{{ forumUnread > 99 ? '99+' : forumUnread }}</span>
      </button>
      <button
        type="button"
        class="rail-btn rail-hint"
        :class="{ active: tab === 'pi', 'show-hint': activeRailHint === 'pi' }"
        :data-label="tr('AI 编程')"
        :aria-label="tr('AI 编程')"
        @pointermove="scheduleRailHint('pi')"
        @pointerleave="hideRailHint('pi')"
        @click="activateTab('pi', $event)"
      >
        <RailNavIcon name="ai" />
      </button>
      <button
        v-if="SHOW_TASK_AGENT_ENTRIES"
        type="button"
        class="rail-btn rail-hint"
        :class="{ active: tab === 'tasks', 'show-hint': activeRailHint === 'tasks' }"
        :data-label="tr('任务')"
        :aria-label="tr('任务')"
        @pointermove="scheduleRailHint('tasks')"
        @pointerleave="hideRailHint('tasks')"
        @click="activateTab('tasks', $event)"
      >
        <RailNavIcon name="tasks" />
        <span v-if="taskBadgeTotal > 0" class="rail-badge">{{
          taskBadgeTotal > 99 ? '99+' : taskBadgeTotal
        }}</span>
      </button>
      <button
        v-if="SHOW_TASK_AGENT_ENTRIES"
        type="button"
        class="rail-btn rail-hint"
        :class="{ active: tab === 'agent', 'show-hint': activeRailHint === 'agent' }"
        :data-label="tr('Agent')"
        :aria-label="tr('Agent')"
        @pointermove="scheduleRailHint('agent')"
        @pointerleave="hideRailHint('agent')"
        @click="activateTab('agent', $event)"
      >
        <RailNavIcon name="agent" />
      </button>
      <div class="spacer"></div>
      <button
        v-if="updateStore.available"
        type="button"
        class="rail-btn rail-update"
        :class="{ active: showUpdatePanel }"
        :title="updateHintLabel"
        :aria-label="updateHintLabel"
        @click="toggleUpdatePanel($event)"
      >
        <svg width="21" height="21" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path
            d="M12 19V7M7 12l5-5 5 5"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
        </svg>
        <span class="rail-dot" aria-hidden="true"></span>
      </button>
      <button
        type="button"
        class="rail-btn rail-hint"
        :class="{
          active: tab === 'toolbox' || tab === 'record' || tab === 'cabinet',
          'show-hint': activeRailHint === 'toolbox'
        }"
        :data-label="tr('工具箱')"
        :aria-label="tr('工具箱')"
        @pointermove="scheduleRailHint('toolbox')"
        @pointerleave="hideRailHint('toolbox')"
        @click="openToolbox"
      >
        <RailNavIcon name="toolbox" />
      </button>
      <button
        type="button"
        class="rail-btn rail-hint"
        :class="{ 'show-hint': activeRailHint === 'settings' }"
        :data-label="tr('设置')"
        :aria-label="tr('设置')"
        @pointermove="scheduleRailHint('settings')"
        @pointerleave="hideRailHint('settings')"
        @click="openSettings($event)"
      >
        <RailNavIcon name="settings" />
      </button>
    </nav>

    <div v-if="showUpdatePanel && updateStore.available" class="update-pop" role="dialog">
      <div class="update-pop-head">
        <span>{{ tr('内网有新版') }}</span>
        <span class="update-pop-help">
          <button type="button" class="update-help-trigger" :aria-label="tr('内网更新说明')" aria-describedby="main-update-help">
            ?
          </button>
          <span id="main-update-help" class="update-help-pop" role="tooltip">
            {{ updateHelpText }}
          </span>
        </span>
      </div>
      <div class="update-pop-ver">v{{ updateStore.available.version }}</div>
      <div class="update-pop-from">{{ tr('来自 {0}', { 0: updateStore.available.fromName }) }}</div>
      <div class="update-pop-cur">{{ tr('当前版本 v{0}', { 0: updateStore.available.currentVersion }) }}</div>
      <p v-if="readyUpdateMatchesAvailable" class="update-pop-hint" aria-live="polite">
        {{ tr('安装包已就绪，点击即自动安装并重启。') }}
      </p>
      <p v-else-if="updateStore.packageReady" class="update-pop-hint update-pop-stale" aria-live="polite">
        {{ tr('检测到旧版安装包，请重新同步 v{0}。', { 0: updateStore.available?.version ?? '' }) }}
      </p>
      <p v-else-if="updateRequestMsg" class="update-pop-hint" aria-live="polite">{{ updateRequestMsg }}</p>
      <NButton
        v-if="readyUpdateMatchesAvailable"
        type="primary"
        size="small"
        :loading="updateInstalling"
        class="update-pop-ok"
        :disabled="updateInstalling"
        :aria-busy="updateInstalling"
        @click="installReadyUpdate"
      >
        {{ updateInstalling ? tr('安装中') : tr('重启并完成更新') }}
      </NButton>
      <NButton
        v-else
        type="primary"
        size="small"
        :loading="updateRequesting"
        class="update-pop-ok"
        :disabled="updateRequesting || updateRequested"
        :aria-busy="updateRequesting || updateRequested"
        @click="requestUpdatePackage"
      >
        {{ updateRequesting ? tr('请求中') : updateRequested ? tr('正在接收…') : tr('同步更新') }}
      </NButton>
    </div>

    <aside
      v-if="tab !== 'agent' && tab !== 'tasks' && tab !== 'pi' && tab !== 'record' && tab !== 'forum' && tab !== 'toolbox' && tab !== 'remote-pc'"
      class="list"
    >
      <div v-if="tab !== 'cabinet'" class="search-box">
        <NInput
          v-model:value="searchQuery"
          class="search"
          size="small"
          clearable
          :aria-label="tr('搜索联系人、讨论组和聊天记录')"
          :placeholder="tr('搜索')"
        >
          <template #prefix><PantryIcon name="search" :size="20" /></template>
        </NInput>
        <!-- 群发入口已停用（决议 #62）：直接建讨论组即可，群发无意义；保留留痕
        <button class="new-group" title="群发消息" @click="showMassSender = true">
          <PantryIcon name="send-many" :size="16" />
        </button>
        -->
        <NButton
          class="new-group"
          size="small"
          :title="tr('发起讨论组')"
          :aria-label="tr('发起讨论组')"
          @click="showGroupCreator = true"
        >
          <PantryIcon name="plus" :size="22" />
        </NButton>
      </div>
      <GroupCreator v-if="showGroupCreator" @close="showGroupCreator = false" />
      <!-- <MassSender v-if="showMassSender" @close="showMassSender = false" /> 群发已停用（决议 #62） -->
      <SearchPanel
        v-if="searchQuery.trim() && tab !== 'cabinet'"
        :query="searchQuery.trim()"
        @navigate="((searchQuery = ''), (tab = 'chat'))"
      />
      <CabinetList v-else-if="tab === 'cabinet'" />
      <ConvList v-else-if="tab === 'chat'" />
      <PeerList v-else @select="onSelectPeer" @chat="chatWith" />
    </aside>

    <main class="content">
      <component :is="ForumPane" v-if="tab === 'forum' && ForumPane" />
      <ToolboxPane v-else-if="tab === 'toolbox'" @open="openToolboxPage" />
      <div v-else-if="tab === 'record' || tab === 'cabinet' || tab === 'remote-pc'" class="tool-subpage">
        <header class="tool-subhead">
          <button type="button" class="tool-back" @click="backToToolbox">
            <PantryIcon name="chevron-left" :size="15" />
            <span>{{ tr('工具箱') }}</span>
          </button>
          <span class="tool-subtitle">{{ tab === 'record' ? tr('录屏') : tab === 'cabinet' ? tr('文件柜') : tr('远程电脑') }}</span>
        </header>
        <div class="tool-subbody">
          <RecordPane v-if="tab === 'record'" />
          <RemotePcPane v-else-if="tab === 'remote-pc'" />
          <CabinetPane v-else />
        </div>
      </div>
      <WorkTasksPane v-else-if="tab === 'tasks'" />
      <component :is="AgentPane" v-else-if="tab === 'agent' && AgentPane" />
      <KeepAlive>
        <component
          :is="PiWorkspacePane"
          v-if="PiWorkspacePane"
          v-show="tab === 'pi' && !appLocked"
        />
      </KeepAlive>
      <ProfileCard
        v-if="tab === 'contacts' && selectedPeer"
        :peer="selectedPeer"
        @chat="chatWith"
      />
      <ChatPane
        v-else-if="tab === 'chat' && chatStore.activeConv"
        :win7-ime-compat="info?.windows7 === true"
      />
      <div v-else-if="tab === 'chat' || (tab === 'contacts' && !selectedPeer)" class="empty">
        <img :src="doveMarkUrl" class="empty-mark" alt="" draggable="false" />
        <div class="quote-card">
          <p class="quote">{{ tr(quote.text) }}</p>
          <p class="quote-author">{{ tr(quote.author) }}</p>
        </div>
      </div>
    </main>
  </div>

  <!-- 移除聊天后的 10 秒撤回提示（决议 #125）：倒计时结束才真正删除聊天记录 -->
  <div v-if="chatStore.pendingRemoval" class="undo-toast" role="status">
    <span class="undo-text">{{ tr('已删除与「{0}」的聊天记录', { 0: chatStore.pendingRemoval.name }) }}</span>
    <button type="button" class="undo-btn" @click="chatStore.undoRemoveConversation()">{{ tr('撤回 {0}s', { 0: chatStore.pendingRemoval.secondsLeft }) }}</button>
  </div>
  <Transition name="capture-toast">
    <div
      v-if="captureNotice || blockedTransferPort !== null"
      class="capture-toast"
      role="status"
      aria-live="assertive"
    >
      <PantryIcon name="warning" :size="18" />
      <span>{{ blockedTransferPort !== null
        ? tr('文件传输端口 {0} 不可用，无法发送文件、图片或文件夹。请检查端口占用或在设置中更换端口后重启。文字消息仍可使用。', { 0: blockedTransferPort })
        : captureNotice?.message }}</span>
      <button type="button" :aria-label="blockedTransferPort !== null ? tr('关闭') : tr('关闭截图提示')"
        @click="blockedTransferPort = null; dismissCaptureFailure()">×</button>
    </div>
  </Transition>
  <NoodleBowlEffect ref="noodleFx" />
  <LockScreen
    v-if="appLocked && settings"
    :nick="settings.nick"
    :icon-url="startupIconUrl"
    @unlocked="appLocked = false"
  />
  <VersionHighlights
    v-if="showVersionHighlights && versionHighlights && !appLocked"
    :highlights="versionHighlights"
    :icon-url="startupIconUrl"
    @close="dismissVersionHighlights"
  />
  <ActivityIndicator
    :active="activityActive && !appLocked"
    :kind="activityKind"
    :label="activityLabel"
    :detail="activityDetail"
    :progress="activityProgress"
    :icon-url="startupIconUrl"
  />
  </NConfigProvider>
</template>

<style scoped>
.settings-scrim {
  position: fixed;
  inset: 0;
  z-index: 1000;
  background: rgba(22, 34, 52, 0.24);
  pointer-events: auto;
  opacity: 1;
  transition: opacity 140ms ease-out;
}

:global(html[data-theme='dark'] .settings-scrim) {
  background: rgba(0, 0, 0, 0.38);
}

.settings-scrim-enter-from,
.settings-scrim-leave-to {
  opacity: 0;
}

.shell {
  display: flex;
  height: 100%;
  min-height: 0;
  isolation: isolate;
  background: var(--bg-chat);
}
/* 设置未就绪前先遮住消息区，避免锁屏配置还没读到时闪出会话内容。 */
.shell--booting {
  visibility: hidden;
}

/* 栏① 导航 */
.rail {
  /* 保持 68px 导航宽度与 mac 红绿灯预留区。 */
  width: 68px;
  flex: 0 0 68px;
  background: var(--rail-bg);
  border-right: 1px solid var(--line);
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 38px 0 14px; /* 与会话头像对齐，顶部保留拖拽带与 mac 红绿灯。 */
  gap: 7px;
  position: relative;
  z-index: 3;
}
.avatar-wrap {
  position: relative;
  width: 40px;
  height: 40px;
  display: grid;
  place-items: center;
  margin-bottom: 11px;
  outline: none;
}
.avatar-wrap::after {
  /* 只在头像已悬停后接通到资料卡的 12px 间隙，避免横向移动时提前收起（决议 #238）。 */
  content: '';
  position: absolute;
  top: -8px;
  left: 38px;
  width: 18px;
  height: 56px;
  pointer-events: none;
}
.avatar-wrap:hover::after {
  pointer-events: auto;
}
.avatar-trigger {
  width: 100%;
  height: 100%;
  display: grid;
  place-items: center;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: transparent;
  color: inherit;
  cursor: pointer;
}
.avatar-trigger:focus-visible {
  outline: 2px solid var(--rail-focus);
  outline-offset: 2px;
}
.avatar {
  width: 38px;
  height: 38px;
  border-radius: 50%;
  display: grid;
  place-items: center;
  font-weight: 600;
  font-size: 18px;
}
.self-card-status-line {
  margin-top: 5px;
  color: var(--text-3);
  font-size: 11px;
}
.avatar-wrap.menu-open .self-card,
.avatar-wrap.menu-open:hover .self-card {
  opacity: 0;
  visibility: hidden;
  pointer-events: none;
  transform: translateX(-6px) scale(0.985);
  transition-delay: 0s;
}
.status-menu {
  position: absolute;
  left: 52px;
  top: 0;
  z-index: 40;
  width: 188px;
  padding: 6px;
  border: 1px solid var(--line);
  border-radius: var(--radius-panel);
  background: var(--material-strong);
  box-shadow: var(--highlight-edge), var(--shadow-float);
  color: var(--text-1);
}
.status-menu-head {
  padding: 5px 8px 6px;
  color: var(--text-3);
  font-size: 11px;
}
.status-menu button {
  width: 100%;
  display: grid;
  grid-template-columns: 14px minmax(0, 1fr) 14px;
  gap: 8px;
  align-items: center;
  padding: 7px 8px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--text-2);
  font: inherit;
  font-size: 12px;
  text-align: left;
  cursor: pointer;
}
.status-menu button:hover,
.status-menu button.on {
  background: var(--surface-hover);
  color: var(--text-1);
}
.status-menu-icon {
  color: var(--text-3);
}
.status-menu-icon.is-online {
  color: var(--online);
}
.status-menu-icon.is-focus {
  color: var(--primary);
}
.status-menu-icon.is-meeting {
  color: #8b5cf6;
}
.status-menu-icon.is-lunch {
  color: var(--away, #e8a13c);
}
.status-menu-icon.is-slacking {
  color: #14b8a6;
}
.status-menu-icon.is-offWork {
  color: #94a3b8;
}
.status-menu-check {
  color: var(--primary);
  font-size: 12px;
  text-align: center;
}
.self-card {
  position: absolute;
  left: 52px;
  top: -8px;
  z-index: 30;
  width: 304px;
  overflow: hidden;
  border: 1px solid var(--line);
  border-radius: var(--radius-panel);
  background: var(--material-strong);
  color: var(--text-1);
  box-shadow: var(--highlight-edge), var(--shadow-float);

  display: flex;
  flex-direction: column;
  opacity: 0;
  pointer-events: none;
  visibility: hidden;
  transform: translateX(-6px) scale(0.985);
  transform-origin: left 28px;
  transition:
    opacity 160ms ease,
    transform 220ms cubic-bezier(0.16, 1, 0.3, 1),
    visibility 0s linear 180ms;
}
.avatar-wrap:hover .self-card {
  opacity: 1;
  pointer-events: auto;
  visibility: visible;
  transform: translateX(0) scale(1);
  transition-delay: 120ms, 120ms, 0s;
}
.self-card-head {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
  padding: 16px 16px 14px;
  border-bottom: 1px solid var(--line);
}
.self-card-avatar {
  width: 48px;
  height: 48px;
  flex-shrink: 0;
}
.self-card-title {
  min-width: 0;
  flex: 1;
}
.self-card-name {
  color: var(--text-1);
  font-size: 15px;
  font-weight: 600;
  line-height: 1.35;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.self-card-subtitle {
  margin-top: 4px;
  color: var(--text-3);
  font-size: 12px;
  line-height: 1.3;
}
.self-card-body {
  display: grid;
  gap: 12px;
  padding: 12px 16px 14px;
}
.self-card-network {
  display: grid;
  gap: 5px;
  min-width: 0;
  padding: 10px 12px;
  border-radius: 8px;
  background: var(--primary-weak);
}
.self-card-network-label {
  color: var(--text-3);
  font-size: 11px;
  line-height: 1;
}
.self-card-ip {
  min-width: 0;
  overflow: hidden;
  color: var(--primary);
  font-family: 'SFMono-Regular', Consolas, 'Liberation Mono', monospace;
  font-size: 15px;
  font-weight: 600;
  line-height: 1.3;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.self-card-details {
  display: grid;
  gap: 9px;
}
.self-card-detail {
  display: grid;
  grid-template-columns: 44px minmax(0, 1fr);
  gap: 10px;
  align-items: baseline;
  min-width: 0;
}
.self-card-detail dt {
  color: var(--text-3);
  font-size: 11px;
  line-height: 1.35;
}
.self-card-detail dd {
  min-width: 0;
  margin: 0;
  color: var(--text-2);
  font-size: 12px;
  font-weight: 500;
  line-height: 1.35;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.self-card-node {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  padding-top: 10px;
  border-top: 1px solid var(--line);
  color: var(--text-3);
  font-size: 11px;
  line-height: 1.2;
}
.self-card-node strong {
  min-width: 0;
  overflow: hidden;
  color: var(--text-2);
  font-family: 'SFMono-Regular', Consolas, 'Liberation Mono', monospace;
  font-size: 11px;
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.rail-btn {
  position: relative;
  width: 40px;
  height: 40px;
  border: none;
  border-radius: 8px;
  appearance: none;
  -webkit-appearance: none;
  outline: none;
  background: transparent;
  color: var(--rail-text);
  cursor: pointer;
  display: grid;
  place-items: center;
  transition:
    color 150ms ease,
    background 150ms ease,
    box-shadow 150ms ease,
    transform 90ms ease-out;
}
.rail-btn:focus {
  outline: none;
}
.rail-btn:focus-visible {
  outline: 2px solid var(--rail-focus);
  outline-offset: 2px;
  box-shadow: none;
}
.rail-hint::after {
  content: attr(data-label);
  position: absolute;
  top: 50%;
  left: calc(100% + 10px);
  z-index: 25;
  min-width: max-content;
  max-width: 160px;
  padding: 6px 9px;
  border-radius: 8px;
  background: rgba(32, 43, 59, 0.96);
  color: #fff;
  font-size: 12px;
  line-height: 1.2;
  letter-spacing: 0;
  white-space: nowrap;
  box-shadow: var(--shadow-soft);
  opacity: 0;
  visibility: hidden;
  pointer-events: none;
  transform: translateY(-50%);
  transition:
    opacity 90ms ease,
    visibility 0s linear 90ms;
}
.rail-hint.show-hint::after {
  opacity: 1;
  visibility: visible;
  transition-delay: 0s;
}
.rail-btn:hover {
  background: var(--rail-hover);
  color: var(--text-1);
}
.rail-btn.active,
.rail-btn.active:hover {
  background: var(--rail-active);
  color: var(--primary);
  box-shadow: none;
}
.rail-btn.active::before {
  content: '';
  position: absolute;
  left: -14px;
  top: 50%;
  transform: translateY(-50%);
  width: 3px;
  height: 18px;
  border-radius: 2px;
  background: var(--primary);
}
.rail-btn:active {
  transform: scale(0.96);
  background: var(--rail-active);
}
/* 局域网自更新提示入口（决议 #166 第一步） */
.rail-update {
  color: var(--rail-focus);
}
.rail-update.active,
.rail-update:hover {
  background: var(--rail-hover);
}
.rail-dot {
  position: absolute;
  top: 8px;
  right: 8px;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--danger);
  border: 1.5px solid var(--rail-bg);
}
.update-pop {
  position: fixed;
  left: 76px;
  bottom: 16px;
  z-index: 60;
  width: 192px;
  padding: 16px;
  background: var(--material-strong);
  border: 1px solid var(--line);
  border-radius: var(--radius-panel);
  box-shadow: var(--highlight-edge), var(--shadow-float);

  display: flex;
  flex-direction: column;
  gap: 2px;
}
.update-pop-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
  color: var(--text-3);
}
.update-pop-help {
  position: relative;
  display: inline-flex;
  flex: 0 0 auto;
}
.update-help-trigger {
  width: 17px;
  height: 17px;
  display: inline-grid;
  place-items: center;
  border: 1px solid var(--line);
  border-radius: 50%;
  background: var(--bg-list);
  color: var(--text-3);
  font-size: 11px;
  font-weight: 700;
  line-height: 1;
  cursor: help;
  transition:
    color 0.15s ease,
    border-color 0.15s ease,
    background 0.15s ease,
    box-shadow 0.15s ease;
}
.update-help-trigger:hover,
.update-help-trigger:focus-visible {
  border-color: rgba(var(--primary-rgb), 0.42);
  background: var(--primary-weak);
  color: var(--primary);
  outline: none;
  box-shadow: 0 0 0 2px rgba(var(--primary-rgb), 0.1);
}
.update-help-pop {
  position: absolute;
  left: 0;
  bottom: calc(100% + 8px);
  z-index: 70;
  width: 238px;
  padding: 8px 10px;
  border-radius: 6px;
  background: var(--text-1);
  color: var(--bg-window);
  box-shadow: 0 8px 24px rgba(29, 45, 68, 0.22);
  font-size: 12px;
  font-weight: 500;
  line-height: 1.45;
  text-align: left;
  white-space: normal;
  opacity: 0;
  visibility: hidden;
  pointer-events: none;
  transform: translateY(3px);
  transition:
    opacity 0.14s ease,
    transform 0.14s ease,
    visibility 0.14s ease;
}
.update-pop-help:hover .update-help-pop,
.update-pop-help:focus-within .update-help-pop {
  opacity: 1;
  visibility: visible;
  transform: none;
}
.update-pop-ver {
  font-size: 20px;
  font-weight: 600;
  color: var(--primary);
  line-height: 1.2;
}
.update-pop-from {
  margin-top: 4px;
  font-size: 13px;
  color: var(--text-1);
}
.update-pop-cur {
  font-size: 12px;
  color: var(--text-3);
}
.update-pop-stale { color: var(--danger); }
.update-pop-hint {
  margin: 8px 0 10px;
  font-size: 12px;
  color: var(--text-2);
  line-height: 1.5;
}
.update-pop-ok {
  width: 100%;
  margin-top: 8px;
}

.rail-badge {
  position: absolute;
  top: -2px;
  right: -4px;
  min-width: 16px;
  height: 16px;
  border-radius: 8px;
  background: var(--badge);
  color: #fff;
  font-size: 10px;
  display: grid;
  place-items: center;
  padding: 0 4px;
}
.spacer {
  flex: 1;
}
@media (prefers-reduced-motion: reduce) {
  .settings-scrim {
    transition: none;
  }
  .rail-hint::after,
  .rail-btn,
  .self-card,
  .new-group {
    transition: none;
  }
  .rail-btn:active {
    transform: none;
  }
}

.capture-toast {
  position: fixed;
  top: 46px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 90;
  display: flex;
  align-items: center;
  gap: 10px;
  width: min(620px, calc(100% - 48px));
  padding: 11px 12px 11px 14px;
  border: 1px solid var(--line);
  border-radius: var(--radius-panel);
  background: var(--material-strong);
  color: var(--text-1);
  box-shadow: var(--highlight-edge), var(--shadow-float);

  font-size: 13px;
  line-height: 1.45;
}
.capture-toast > svg {
  flex: 0 0 auto;
  color: var(--danger);
}
.capture-toast > span {
  min-width: 0;
  flex: 1;
}
.capture-toast > button {
  flex: 0 0 auto;
  width: 28px;
  height: 28px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--text-2);
  font-size: 20px;
  line-height: 1;
  cursor: pointer;
}
.capture-toast > button:hover {
  background: var(--surface-hover);
  color: var(--text-1);
}
.capture-toast-enter-active,
.capture-toast-leave-active {
  transition: opacity 160ms ease, transform 180ms ease;
}
.capture-toast-enter-from,
.capture-toast-leave-to {
  opacity: 0;
  transform: translate(-50%, -8px);
}
@media (prefers-reduced-motion: reduce) {
  .capture-toast-enter-active,
  .capture-toast-leave-active {
    transition: none;
  }
}

/* 栏② 列表 */
.list {
  width: clamp(240px, 28vw, 280px);
  flex: 0 0 clamp(240px, 28vw, 280px);
  background: var(--material-panel);
  border-right: 1px solid var(--line);
  box-shadow: none;
  display: flex;
  flex-direction: column;
  position: relative;
  z-index: 2;
}
.search-box {
  /* 与聊天头部 .head 等高（84px），两栏顶栏分隔线连成一条（决议 #127）；
     padding-top 32px 让出拖拽带与 mac 红绿灯，与 .head 一致 */
  height: 84px;
  flex: 0 0 84px;
  box-sizing: border-box;
  padding: 32px 14px 0;
  display: flex;
  gap: 8px;
  align-items: center;
  border-bottom: 1px solid var(--line);
}
.search {
  flex: 1;
  min-width: 0;
}
.new-group {
  width: 30px;
  height: 30px;
  flex: 0 0 30px;
  padding: 0;
  color: var(--text-1);
}
.new-group:hover {
  color: var(--primary);
}

/* 栏③ 内容 */
.tool-subpage {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}
.tool-subhead {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: 0 0 auto;
  min-height: 38px;
  padding: 5px 14px;
  border-bottom: 1px solid var(--line);
  background: var(--material-panel);
}
.tool-back {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  height: 26px;
  padding: 0 7px 0 4px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--text-2);
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}
.tool-back:hover { background: var(--surface-hover); color: var(--text-1); }
.tool-back:focus-visible { outline: 2px solid var(--primary); outline-offset: 1px; }
.tool-subtitle { color: var(--text-3); font-size: 11px; }
.tool-subbody { flex: 1; min-width: 0; min-height: 0; display: flex; overflow: hidden; }
.content {
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  background: var(--bg-chat);
  display: grid;
  position: relative;
  z-index: 1;
}
.empty-mark {
  width: 84px;
  height: 84px;
  opacity: 0.92;
  margin-bottom: 22px;
  -webkit-user-drag: none;
}
.quote-card {
  max-width: 420px;
  padding: 18px 26px;
  background: var(--material-strong);
  border: 1px solid var(--line);
  border-radius: var(--radius-panel);
  box-shadow: var(--shadow-soft);
}
.empty {
  place-self: center;
  text-align: center;
  color: var(--text-3);
  max-width: 420px;
  padding: 32px;
}
.quote {
  font-size: 14px;
  color: var(--text-2);
  line-height: 1.75;
  max-width: 360px;
  margin: 0 auto 8px;
}
.quote-author {
  font-size: 12px;
  color: var(--text-3);
}

/* 移除聊天撤回提示（决议 #125）：底部居中浮条，蓝色撤回按钮，尊重 reduced-motion */
.undo-toast {
  position: fixed;
  left: 50%;
  bottom: 28px;
  transform: translateX(-50%);
  z-index: 60;
  display: flex;
  align-items: center;
  gap: 14px;
  max-width: calc(100% - 48px);
  padding: 10px 12px 10px 16px;
  border-radius: var(--radius-panel);
  background: var(--material-strong);
  border: 1px solid var(--line);
  box-shadow: var(--highlight-edge), var(--shadow-float);

  animation: undo-rise 0.18s ease;
}
.undo-text {
  min-width: 0;
  font-size: 13px;
  color: var(--text-1);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.undo-btn {
  flex-shrink: 0;
  height: 28px;
  padding: 0 12px;
  border: none;
  border-radius: 8px;
  background: var(--primary-weak);
  color: var(--primary);
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  transition:
    color 150ms ease,
    background 150ms ease,
    transform 90ms ease-out;
}
.undo-btn:hover {
  background: var(--primary);
  color: var(--on-primary);
}
.undo-btn:active {
  transform: scale(0.97);
}
@keyframes undo-rise {
  from {
    opacity: 0;
    transform: translate(-50%, 8px);
  }
  to {
    opacity: 1;
    transform: translate(-50%, 0);
  }
}
@media (prefers-reduced-motion: reduce) {
  .undo-toast {
    animation: none;
  }
  .undo-btn {
    transition: none;
  }
  .undo-btn:active {
    transform: none;
  }
}
</style>

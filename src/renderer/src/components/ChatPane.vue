<script setup lang="ts">
import { tr } from '../utils/i18n'
import type { ScreenState, ScreenAvailability } from '../../../shared/remote-view'
import { computed, nextTick, onBeforeUnmount, onMounted, onUnmounted, ref, watch } from 'vue'
import { usePeersStore } from '../stores/peers'
import { useChatStore } from '../stores/chat'
import { useGroupsStore } from '../stores/groups'
import { useTransfersStore } from '../stores/transfers'
import { useDuelStore } from '../stores/duel'
import { useActivityStore } from '../stores/activity'
import { splitEmojiText } from '../utils/compat-emoji'
import {
  hasClipboardText,
  normalizeClipboardText,
  readClipboardTableText,
  shouldScheduleIpcClipboardImageFallback,
  shouldSuppressNativeImageFallback,
  type ClipboardTableText
} from '../utils/clipboard'
import { emojiAdvanceWidth, fontOfStyle, setTextMeasurer } from '../utils/emoji-metrics'
import { emojiToTwemojiCode, twemojiUrl } from '../utils/twemoji-assets'
import { isImeCompositionKey } from '../utils/ime'
import { isPlainEscape } from '../utils/escape'
import { filterMentionCandidates, detectMentionInsertion, hasMentionAllToken, matchesMentionAll, parseMentionQuery, stepMentionIndex } from '../utils/mention-picker'
import {
  TABLE_PASTE_HINT_MS,
  draftWithoutTablePaste,
  tablePasteHintIntact,
  tablePasteHintText,
  type TablePasteHint
} from '../utils/table-paste'
import { listTime } from '../utils/time'
import {
  loadPeerExternalNames,
  platformLabel,
  savePeerExternalNames,
  type ExternalPlatform,
  type PeerExternalNames
} from '../utils/external-sync'
import { formatBytes } from '../utils/format'
import { presenceStatusLabel } from '../utils/presence-status'
import PresenceIcon from './PresenceIcon.vue'
import {
  canRecallAt,
  formatRecallMenuMeta,
  isRecallMenuUrgent,
  recallRemainingMs
} from '../utils/recall'
import AvatarMark from './AvatarMark.vue'
import CompatEmoji from './CompatEmoji.vue'
import MessageRow from './MessageRow.vue'
import EmojiPanel from './EmojiPanel.vue'
import GroupPanel from './GroupPanel.vue'
import FileCabinetPanel from './FileCabinetPanel.vue'
import GroupAvatar from './GroupAvatar.vue'
import ForwardDialog from './ForwardDialog.vue'
import ScreenRequestDialog from './ScreenRequestDialog.vue'
import DuelArena from './DuelArena.vue'
import MessageTaskDialog from './MessageTaskDialog.vue'
import PantryIcon from './PantryIcon.vue'
import PendingAttachments from './PendingAttachments.vue'
import NudgeEffect from './NudgeEffect.vue'
import { usePendingAttachments, type PendingAttachment } from '../utils/pending-attachments'
import Win7ChatEditor from './Win7ChatEditor.vue'
import type {
  ConversationMessageHit,
  ConversationSearchKind,
  MessageView,
  PeerView,
  SettingsView,
  TransferView
} from '../../../shared/ipc'
import { IMAGE_FILE_EXTENSIONS } from '../../../shared/media'
import { vCachedImage } from '../directives/cached-image'
import type { PkGame } from '../../../shared/pk'
import type { DuelAction } from '../../../shared/duel'
import {
  CAPS,
  nudgeStoneSupported,
  MENTION_ALL,
  NUDGE_MIN_INTERVAL_MS,
  RECALL_WINDOW_MS,
  TEXT_TCP_LIMIT,
  TEXT_UDP_LIMIT,
  type NudgeStyle
} from '../../../shared/protocol'

const props = withDefaults(defineProps<{ win7ImeCompat?: boolean }>(), {
  win7ImeCompat: false
})

const peersStore = usePeersStore()
const chatStore = useChatStore()
const groupsStore = useGroupsStore()
const transfersStore = useTransfersStore()
const duelStore = useDuelStore()
const activityStore = useActivityStore()
transfersStore.init()

/** 只在输入区上方显示进行中的传输，不再用右侧浮动大面板。 */
const inlineTransfers = computed(() =>
  Object.values(transfersStore.byId).filter(
    (view) => view.status === 'accepted' || (view.status === 'offering' && view.direction === 'out')
  )
)

function transferPercent(bytesDone: number, totalSize: number): number {
  if (!Number.isFinite(totalSize) || totalSize <= 0) return 0
  return Math.max(0, Math.min(100, Math.round((bytesDone / totalSize) * 100)))
}

function cancelInlineTransfer(transferId: string, transport: string | undefined): void {
  if (transport === 'fast') void window.pantry.fastCancel(transferId)
  else transfersStore.cancel(transferId)
}

const draft = ref('')
const peerExternalWechat = ref('')
const peerExternalDingtalk = ref('')
const externalSendWechat = ref(false)
const externalSendDingtalk = ref(false)
const externalSyncBusy = ref(false)
const externalSyncFeedback = ref('')
const wechatExternalInput = ref<HTMLInputElement | null>(null)
const dingtalkExternalInput = ref<HTMLInputElement | null>(null)
const peerExternalNames = computed<PeerExternalNames>(() => ({
  wechat: peerExternalWechat.value.trim(),
  dingtalk: peerExternalDingtalk.value.trim()
}))

function loadPeerExternal(): void {
  const current = peer.value
  const names = current ? loadPeerExternalNames(current.nodeId) : { wechat: '', dingtalk: '' }
  peerExternalWechat.value = names.wechat
  peerExternalDingtalk.value = names.dingtalk
  externalSendWechat.value = false
  externalSendDingtalk.value = false
  externalSyncFeedback.value = ''
}

function persistPeerExternalNames(): void {
  const current = peer.value
  if (!current) return
  savePeerExternalNames(current.nodeId, peerExternalNames.value)
  if (!peerExternalNames.value.wechat) externalSendWechat.value = false
  if (!peerExternalNames.value.dingtalk) externalSendDingtalk.value = false
}

function toggleExternalSend(platform: ExternalPlatform): void {
  if (externalSyncBusy.value) return
  const name = platform === 'wechat' ? peerExternalNames.value.wechat : peerExternalNames.value.dingtalk
  if (!name) {
    externalSyncFeedback.value = tr('先在资料卡填写{0}名称', { 0: platformLabel(platform) })
    openPeerProfile()
    void nextTick(() => {
      const input = platform === 'wechat' ? wechatExternalInput.value : dingtalkExternalInput.value
      input?.focus()
    })
    return
  }
  externalSyncFeedback.value = ''
  if (platform === 'wechat') externalSendWechat.value = !externalSendWechat.value
  else externalSendDingtalk.value = !externalSendDingtalk.value
}

async function syncExternal(text: string): Promise<void> {
  if (!text || externalSyncBusy.value) return
  const targets: Array<{ platform: ExternalPlatform; nickname: string }> = []
  if (externalSendWechat.value && peerExternalNames.value.wechat) {
    targets.push({ platform: 'wechat', nickname: peerExternalNames.value.wechat })
  }
  if (externalSendDingtalk.value && peerExternalNames.value.dingtalk) {
    targets.push({ platform: 'dingtalk', nickname: peerExternalNames.value.dingtalk })
  }
  if (!targets.length) return
  externalSyncBusy.value = true
  externalSyncFeedback.value = ''
  const errors: string[] = []
  activityStore.begin('external', tr('正在同步消息'), targets.map((item) => platformLabel(item.platform)).join(' / '))
  try {
    for (const [index, target] of targets.entries()) {
      activityStore.update('external', tr('正在同步消息'), `${platformLabel(target.platform)} · ${tr('请稍候…')}`, (index / targets.length) * 100)
      try {
        const result = await window.pantry.externalSyncSend(target.platform, target.nickname, text)
        if (!result.ok) errors.push(`${platformLabel(target.platform)}：${result.error || tr('同步失败')}`)
      } catch {
        errors.push(`${platformLabel(target.platform)}：${tr('同步失败')}`)
      }
    }
    activityStore.update('external', tr('正在同步消息'), tr('完成'), 100)
    externalSyncFeedback.value = errors.length
      ? errors.join('；')
      : tr('已同步到 {0}', { 0: targets.map((item) => platformLabel(item.platform)).join(' / ') })
  } finally {
    externalSyncBusy.value = false
    externalSendWechat.value = false
    externalSendDingtalk.value = false
    window.setTimeout(() => activityStore.end(), 600)
  }
}

const attachments = usePendingAttachments()
const { items: pendingAttachments, busy: attachmentsSending, failed: attachmentsFailed } = attachments
const sendDisabled = computed(() => attachmentsSending.value || overLimit.value || !canSend.value ||
  (!draft.value.trim() && !pendingAttachments.value.length) ||
  (pendingAttachments.value.length > 0 && !canSendMedia.value))
function cancelAttachments(): void { attachments.clear(); markClipboardPasteHandled(); focusInput() }
const screenState = ref<ScreenState | null>(null)
const screenAvailability = ref<ScreenAvailability | null>(null)
const screenFeedback = ref('')
const screenConfirmation = ref<{ nodeId: string; name: string; ip: string } | null>(null)
const screenRequestBusy = ref(false)
let stopScreenState: (() => void) | undefined
function receiveScreenState(state: ScreenState | null): void {
  if (state && (!screenState.value || state.revision >= screenState.value.revision)) screenState.value = state
}
async function refreshScreenAvailability(): Promise<void> {
  screenAvailability.value = await window.pantry.getScreenAvailability()
}
const screenDisabledReason = computed(() => {
  if (!peerOnline.value) return tr('对方离线，无法查看屏幕')
  if (!screenAvailability.value?.view) return screenAvailability.value?.reason || tr('正在检查屏幕协助能力')
  if (!peer.value?.caps.includes(CAPS.remoteShare)) return tr('对方当前系统暂不支持共享屏幕')
  if (screenState.value && screenState.value.phase !== 'ended' && screenState.value.peerId !== peer.value?.nodeId) return tr('请先结束当前屏幕协助')
  return ''
})
function offerScreen(): void {
  if (!peer.value || screenRequestBusy.value) return
  screenRequestBusy.value = true
  screenFeedback.value = ''
  void window.pantry.offerScreen(peer.value.nodeId).then(result => {
    if (!result.ok) screenFeedback.value = result.reason === 'rate-limited' ? tr('请求过于频繁，请稍后再试') : tr('暂时无法发起屏幕共享，请检查双方状态')
    else screenFeedback.value = tr('已向对方发送屏幕共享邀请')
  }).catch(() => { screenFeedback.value = tr('暂时无法发起屏幕共享，请检查双方状态') })
    .finally(() => { screenRequestBusy.value = false })
}

function requestScreen(): void {
  if (screenDisabledReason.value || !peer.value || screenRequestBusy.value) return
  if (screenState.value?.phase !== 'ended' && screenState.value?.peerId === peer.value.nodeId) {
    void sendScreenRequest(peer.value.nodeId, true)
    return
  }
  screenConfirmation.value = { nodeId: peer.value.nodeId, name: peerName.value, ip: peer.value.ip }
}
async function sendScreenRequest(id: string, focusOnly = false): Promise<void> {
  if (screenRequestBusy.value) return
  screenRequestBusy.value = true
  screenFeedback.value = ''
  try {
    const result = await window.pantry.requestScreen(id, focusOnly)
    if (peer.value?.nodeId !== id) return
    if (!result.ok) screenFeedback.value = result.reason === 'rate-limited' ? tr('请求过于频繁，请稍后再试') : tr('暂时无法发起屏幕协助，请检查双方状态')
  } catch { if (peer.value?.nodeId === id) screenFeedback.value = tr('暂时无法发起屏幕协助，请检查双方状态') }
  finally { screenRequestBusy.value = false; screenConfirmation.value = null }
}
const dragging = ref(false)

// 可拖拽调节的输入框高度（决议 #127）：拖输入区顶部手柄上下改 .input-shell 高度，
// clamp 到 [48, 320]，用 localStorage 记忆，纯渲染层、不新增 IPC/存储。
const INPUT_MIN_H = 48
const INPUT_MAX_H = 320
const INPUT_DEFAULT_H = 72
function readStoredInputHeight(): number {
  try {
    const v = Number(localStorage.getItem('chat-input-height'))
    if (Number.isFinite(v) && v >= INPUT_MIN_H && v <= INPUT_MAX_H) return v
  } catch {
    /* localStorage 不可用时退默认值 */
  }
  return INPUT_DEFAULT_H
}
const inputShellHeight = ref(readStoredInputHeight())
let inputResizeMove: ((e: PointerEvent) => void) | null = null
let inputResizeUp: (() => void) | null = null

function stopInputResize(): void {
  if (inputResizeMove) window.removeEventListener('pointermove', inputResizeMove)
  if (inputResizeUp) window.removeEventListener('pointerup', inputResizeUp)
  inputResizeMove = null
  inputResizeUp = null
}

function startInputResize(e: PointerEvent): void {
  e.preventDefault()
  stopInputResize()
  const startY = e.clientY
  const startH = inputShellHeight.value
  inputResizeMove = (ev: PointerEvent): void => {
    // 向上拖（clientY 变小）增高，向下拖减小
    const next = startH - (ev.clientY - startY)
    inputShellHeight.value = Math.max(INPUT_MIN_H, Math.min(INPUT_MAX_H, Math.round(next)))
  }
  inputResizeUp = (): void => {
    stopInputResize()
    try {
      localStorage.setItem('chat-input-height', String(inputShellHeight.value))
    } catch {
      /* 忽略写入失败，仅本次会话生效 */
    }
  }
  window.addEventListener('pointermove', inputResizeMove)
  window.addEventListener('pointerup', inputResizeUp)
}

onUnmounted(stopInputResize)
const showEmoji = ref(false)
const showHistorySearch = ref(false)
const showMembers = ref(false)
const showCabinet = ref(false)
const showMentionPicker = ref(false)
const mentionIds = ref<string[]>([])
const pendingMentionAt = ref<number | null>(null)
const mentionQuery = ref('')
const mentionActiveIndex = ref(0)
const mentionPickerEl = ref<HTMLElement | null>(null)
const loadingEarlier = ref(false)
const scrollArea = ref<HTMLElement | null>(null)
const msgsContent = ref<HTMLElement | null>(null)
const inputEl = ref<HTMLTextAreaElement | null>(null)
const win7EditorEl = ref<InstanceType<typeof Win7ChatEditor> | null>(null)
const inputComposing = ref(false)
const emojiScope = ref<HTMLElement | null>(null)
const pkScope = ref<HTMLElement | null>(null)
const attachScope = ref<HTMLElement | null>(null)
const attachMenuOpen = ref(false)
const attachHint = ref('')
let attachHintTimer: ReturnType<typeof setTimeout> | null = null
/** 已启动、尚未回执的高速发送；失败时用来回退一次普通传输。 */
const fastFallbacks = new Map<string, { peerId: string; paths: string[] }>()
let stopFastFallback: (() => void) | null = null
const peerProfileScope = ref<HTMLElement | null>(null)
const historySearchInput = ref<HTMLInputElement | null>(null)
const inputScrollTop = ref(0)
const msgMenu = ref<{ x: number; y: number; msg: MessageView } | null>(null)
const taskFromMsg = ref<MessageView | null>(null)
const favoriteIds = ref(new Set<string>())
const favoritesOpen = ref(false)
const favorites = ref<MessageView[]>([])
const favoritesLoading = ref(false)
const forwardMsg = ref<MessageView | null>(null)
const replyToId = ref<string | null>(null)
const replyToMeta = ref({id: '', senderName: '', text: ''})

watch(replyToId,
    async (newId) => {
      if (!newId) {
        replyToMeta.value = {id: '', senderName: '', text: ''}
        return
      }
      /** 用 ID 解析引用展示元数据；查不到时降级为"原消息不可用" */
      const msg = await chatStore.getMessageById(newId)
      if (!msg) {
        replyToMeta.value = {id: newId, senderName: tr('原消息不可用'), text: ''}
        return
      }
      // 直接读取源消息自身的发送者 ID 和文本；原消息是普通消息时 replyTo 字段为空
      const senderName = peersStore.nameOf(msg.senderId) || tr('未知成员')
      replyToMeta.value = {id: newId, senderName, text: String(msg.text ?? '')}
    },
    {immediate: true}
)

const settings = ref<SettingsView | null>(null)
let stopSettings: (() => void) | null = null
let stopClipboardPaste: (() => void) | null = null
let clipboardImagePasteBusy = false
let clipboardImageFallbackTimer: ReturnType<typeof setTimeout> | null = null
let lastClipboardPasteHandledAt = 0
/** 粘贴代次：mark 时递增；兜底在 await 后若代次变化则放弃发送（决议 #207） */
let clipboardPasteEpoch = 0
let historySearchTimer: ReturnType<typeof setTimeout> | null = null
// 历史搜索结果点图片：单击放大 / 双击定位的延时区分（决议 #74）
let hitClickTimer: ReturnType<typeof setTimeout> | null = null
let peerProfileSavedTimer: ReturnType<typeof setTimeout> | null = null
let historySearchRun = 0
const MSG_MENU_WIDTH = 128
const MSG_MENU_ITEM_HEIGHT = 32
const MSG_MENU_PADDING = 10
const MENU_MARGIN = 8
const ACTIVE_MESSAGE_TRIM_THRESHOLD = 400
const ACTIVE_MESSAGE_TRIM_KEEP = 300
interface HistoryCalendarDay {
  key: string
  label: number
  inMonth: boolean
  isToday: boolean
  isStart: boolean
  isEnd: boolean
  inRange: boolean
}

const historyQuery = ref('')
const historyKind = ref<ConversationSearchKind>('all')
const historyFrom = ref('')
const historyTo = ref('')
const historyCalendarMonth = ref(monthKey(new Date()))
const historyHits = ref<ConversationMessageHit[]>([])
const historySearching = ref(false)
const historyBrokenImages = ref<Record<string, boolean>>({})
const showPeerProfile = ref(false)
const showPk = ref(false)
const peerProfileRemark = ref('')
const peerProfileSaving = ref(false)
const peerProfileSaved = ref(false)
const nudgeSending = ref(false)
const nudgeRetryUntil = ref(0)
const nudgeNow = ref(Date.now())
const nudgeFeedback = ref<{ text: string; kind: 'ok' | 'warn' } | null>(null)
const nudgeMenu = ref<{ x: number; y: number } | null>(null)
const nudgeFx = ref<{
  play: (direction: 'out' | 'in', style: NudgeStyle, contactAnchors?: boolean) => void
} | null>(null)
const NUDGE_MENU_WIDTH = 248
const NUDGE_MENU_HEIGHT = 232
let nudgeFeedbackTimer: ReturnType<typeof setTimeout> | null = null
let nudgeRetryTimer: ReturnType<typeof setInterval> | null = null
// 表格粘贴提示条（决议 #270）：粘贴只插入文本，发不发图片由用户决定
const tablePasteHint = ref<TablePasteHint | null>(null)
let tablePasteHintTimer: ReturnType<typeof setTimeout> | null = null
/** 提示条待发的表格素材；含 ArrayBuffer，不进 store、不经 IPC */
let tablePastePayload: {
  rawText: string
  meta: ClipboardTableText
  imageBytes: ArrayBuffer | null
  imageExt: string
} | null = null
const tablePasteHintLabel = computed(() =>
  tablePasteHintText(tablePasteHint.value?.oversize ?? false)
)
let applyingConversationScroll = false
const SCROLL_BOTTOM_THRESHOLD = 24
const CLIPBOARD_NATIVE_FALLBACK_DELAY_MS = 80
const TABLE_RENDER_MAX_COL_WIDTH = 220
const TABLE_RENDER_MIN_COL_WIDTH = 56
const TABLE_RENDER_PAD_X = 10
const TABLE_RENDER_ROW_HEIGHT = 28
// 贴底意图（决议 #133）：用户处于"看最新"状态时，图片 / 文件卡片等异步撑高后继续贴底
let stickBottom = false
let bottomKeeper: ResizeObserver | null = null
// 距底超过约两屏（决议 #134）：驱动消息区右下角"回到最新"悬浮按钮的显示
const farFromBottom = ref(false)

const isGroup = computed(() => chatStore.activeConv?.type === 'group')

// 文件柜入口（决议 #273）：只在私聊出现；拿不到就明确说明原因，不给"点了没反应"的按钮
const cabinetDisabledReason = computed(() => {
  const p = peer.value
  if (!p) return tr('对方资料还没同步到')
  if (!p.online) return tr('对方离线')
  if (!p.caps.includes(CAPS.fileCabinet)) return tr('对方版本不支持文件柜')
  return ''
})
const cabinetTitle = computed(() => cabinetDisabledReason.value || tr('文件柜'))

function toggleCabinet(): void {
  if (cabinetDisabledReason.value) return
  showCabinet.value = !showCabinet.value
  if (showCabinet.value) showMembers.value = false
}
const group = computed(() =>
  isGroup.value && chatStore.activeConv
    ? (groupsStore.byId[chatStore.activeConv.peerId] ?? null)
    : null
)
const peer = computed(() => {
  const conv = chatStore.activeConv
  if (!conv || conv.type === 'group') return null
  return peersStore.byId(conv.peerId) ?? null
})
const peerName = computed(() => {
  if (isGroup.value) return group.value?.name ?? tr('讨论组')
  return peer.value ? peer.value.remark || peer.value.nick : tr('未知节点')
})
watch(() => peer.value?.nodeId, () => loadPeerExternal(), { immediate: true })
const peerIp = computed(() => peer.value?.ip ?? '')
const peerOnline = computed(() => peer.value?.online ?? false)
const peerAway = computed(() => peer.value?.online === true && peer.value?.away === true)
const peerStatus = computed(() => peer.value?.status)
const peerStatusLabel = computed(() => {
  if (!peerOnline.value) return tr('离线')
  if (peerStatus.value && peerStatus.value !== 'online') return presenceStatusLabel(peerStatus.value)
  return peerAway.value ? tr('离开') : tr('在线')
})
const peerStatusTone = computed(() => {
  if (!peerOnline.value) return 'offline'
  if (peerStatus.value && peerStatus.value !== 'online') return peerStatus.value
  return peerAway.value ? 'away' : 'online'
})
/** 群：成员才可发；单聊：文本随时可发（离线走补发） */
const canSend = computed(() => (isGroup.value ? (group.value?.amMember ?? false) : true))
const onlineGroupRecipientCount = computed(() => {
  if (!group.value) return 0
  let count = 0
  for (const id of group.value.members) {
    if (id === chatStore.selfId) continue
    if (peersStore.byId(id)?.online) count += 1
  }
  return count
})
const canSendMedia = computed(() =>
  isGroup.value ? canSend.value && onlineGroupRecipientCount.value > 0 : peerOnline.value
)
const canSendPk = computed(() =>
  isGroup.value ? canSend.value && onlineGroupRecipientCount.value > 0 : peerOnline.value
)
const pkDisabledReason = computed(() => tr('PK 只能和在线的人玩'))
const pkToolTip = computed(() => (canSendPk.value ? 'PK' : pkDisabledReason.value))
// 角斗场只支持单聊：对方必须在线且声明 duel1（新版本），避免向旧端发送未知报文。
const duelDisabledReason = computed(() => {
  if (isGroup.value) return tr('角斗仅支持私聊')
  if (!peer.value) return tr('对方资料还没同步到')
  if (!peer.value.online) return tr('角斗只能和在线的人玩')
  if (!peer.value.caps.includes(CAPS.duel)) return tr('对方版本不支持角斗')
  if (duelStore.view && duelStore.view.phase !== 'ended') return tr('当前已有角斗对局')
  return ''
})
const duelTitle = computed(() => duelDisabledReason.value || tr('邀请对方进入双人角斗场'))
const canStartDuel = computed(() => duelDisabledReason.value === '')
const activeDuel = computed(() => {
  const conv = chatStore.activeConv
  if (!conv || conv.type === 'group') return null
  const view = duelStore.view
  return view && view.peerId === conv.peerId ? view : null
})
const nudgeRetryRemainingMs = computed(() => Math.max(0, nudgeRetryUntil.value - nudgeNow.value))
const canSendNudge = computed(
  () => !isGroup.value && peerOnline.value && !nudgeSending.value && nudgeRetryRemainingMs.value <= 0
)
// 纸飞机 / 墨弹不限次数与间隔；私聊要求对方在线，群聊要求至少一名成员在线。
const canSendInteraction = computed(() => {
  if (nudgeSending.value) return false
  return isGroup.value
    ? canSend.value && onlineGroupRecipientCount.value > 0
    : peerOnline.value
})
// 打水漂自 1.15.4 起支持；旧端资料严格校验 16 个 caps，故新版不再广播 nst1，按版本或旧能力位判断。
const peerSupportsStone = computed(() =>
  isGroup.value
    ? group.value?.members.some((id) => {
        const member = peersStore.byId(id)
        return id !== chatStore.selfId && member?.online === true && nudgeStoneSupported(member.ver, member.caps)
      }) ?? false
    : peer.value
      ? nudgeStoneSupported(peer.value.ver, peer.value.caps)
      : false
)
const canSendStone = computed(() => canSendInteraction.value && peerSupportsStone.value)
const stoneDisabledReason = computed(() =>
  peerSupportsStone.value ? '' : tr('对方版本不支持打水漂')
)
const nudgeToolTip = computed(() => {
  if (isGroup.value) return tr('窗口震动仅支持私聊')
  if (!peerOnline.value) return tr('对方离线，无法震动')
  if (nudgeRetryRemainingMs.value > 0) {
    return tr('{0} 秒后可再震动', { 0: Math.ceil(nudgeRetryRemainingMs.value / 1000) })
  }
  return tr('窗口震动')
})
const nudgeMenuHint = computed(() => {
  if (isGroup.value) {
    return onlineGroupRecipientCount.value > 0 ? '' : tr('群里没有在线成员，扔不过去')
  }
  return peerOnline.value ? '' : tr('对方离线，扔不过去')
})
const nudgeMenuTitle = computed(() =>
  isGroup.value ? tr('往群里扔点什么') : tr('扔点什么给 {0}', { 0: peerName.value })
)
const mentionMembers = computed(() =>
  group.value ? group.value.members.filter((id) => id !== chatStore.selfId) : []
)
/** 候选展示名：真实成员用备注优先显示名，保留值用文案（决议 #318） */
function mentionLabel(id: string): string {
  return id === MENTION_ALL ? tr('所有人') : peersStore.nameOf(id)
}
// 键盘导航 + 实时过滤（决议 #318）：按备注与昵称做包含匹配，显示名（备注优先）不变；
// @所有人（决议 #318）仅在查询命中「所有人 / 全体 / all / everyone」时作为首项出现
const mentionCandidates = computed(() => {
  const members = filterMentionCandidates(
    mentionMembers.value,
    (id) => {
      const p = peersStore.byId(id)
      return p ? `${p.remark} ${p.nick}` : peersStore.nameOf(id)
    },
    mentionQuery.value
  )
  return matchesMentionAll(mentionQuery.value) ? [MENTION_ALL, ...members] : members
})
const inputPlaceholder = computed(() => {
  if (!canSend.value) return tr('你已不在该讨论组，无法发言')
  return tr('输入消息…')
})
const sendKeyHint = computed(() => settings.value?.sendKey === 'ctrlEnter'
  ? tr('Ctrl+Enter 发送，Enter 换行')
  : tr('Enter 发送，Ctrl+Enter 换行'))
const draftEmojiParts = computed(() => splitEmojiText(draft.value))
// Win7 由系统字体 contenteditable 直接承载 Twemoji 原子节点，不再启用 textarea 镜像（决议 #262）。
const draftUsesEmojiMirror = computed(() =>
  !props.win7ImeCompat && draftEmojiParts.value.some((part) => part.emoji)
)
/** textarea 的实际 font（measureText 用）；为空时镜像退化为原字符渲染，宽度天然一致 */
const inputFont = ref('')
/** PantryEmojiBlank 加载完成后 +1：清测量缓存并强制镜像重算（决议 #56） */
const fontEpoch = ref(0)
interface MirrorPart {
  text: string
  emoji: boolean
  width: number
  src: string
}
// 镜像层 emoji 的占位宽度 = textarea 字体下该字符的真实 advance 宽度（决议 #48 对齐修正；
// PantryEmojiBlank 生效后测量值恒为 1.3em，决议 #56）
const draftMirrorParts = computed<MirrorPart[]>(() => {
  void fontEpoch.value
  return draftEmojiParts.value.map((part) => {
    if (!part.emoji || !inputFont.value) return { ...part, width: 0, src: '' }
    return {
      ...part,
      width: emojiAdvanceWidth(part.text, inputFont.value),
      src: twemojiUrl(emojiToTwemojiCode(part.text))
    }
  })
})

function refreshInputFont(): void {
  const ta = inputEl.value
  inputFont.value = ta ? fontOfStyle(getComputedStyle(ta)) : ''
}
const historyResultMeta = computed(() => {
  if (historySearching.value) return tr('搜索中')
  return tr('{0} 条结果', { 0: historyHits.value.length })
})
const HISTORY_WEEKDAYS = computed(() => ([tr('一'), tr('二'), tr('三'), tr('四'), tr('五'), tr('六'), tr('日')]))
const historyDateRangeLabel = computed(() => {
  if (historyFrom.value && historyTo.value) {
    return tr('{0} 至 {1}', { 0: compactDateLabel(historyFrom.value), 1: compactDateLabel(historyTo.value) })
  }
  if (historyFrom.value) return tr('{0} 起', { 0: compactDateLabel(historyFrom.value) })
  return tr('全部日期')
})
const historyCalendarTitle = computed(() => {
  const base = monthDate(historyCalendarMonth.value)
  return tr('{0}年{1}月', { 0: base.getFullYear(), 1: base.getMonth() + 1 })
})
const historyCalendarDays = computed<HistoryCalendarDay[]>(() => {
  const base = monthDate(historyCalendarMonth.value)
  const first = new Date(base.getFullYear(), base.getMonth(), 1)
  const mondayOffset = (first.getDay() + 6) % 7
  const start = new Date(first)
  start.setDate(first.getDate() - mondayOffset)
  const today = dateKey(new Date())
  const from = historyFrom.value
  const to = historyTo.value
  return Array.from({ length: 42 }, (_, index) => {
    const day = new Date(start)
    day.setDate(start.getDate() + index)
    const key = dateKey(day)
    const isStart = key === from
    const isEnd = key === to
    return {
      key,
      label: day.getDate(),
      inMonth: day.getMonth() === base.getMonth(),
      isToday: key === today,
      isStart,
      isEnd,
      inRange: Boolean(from && to && key > from && key < to)
    }
  })
})

function onDocumentPointerDown(event: MouseEvent): void {
  const target = event.target
  if (!(target instanceof Node)) return
  if (showEmoji.value && !emojiScope.value?.contains(target)) showEmoji.value = false
  if (showPk.value && !pkScope.value?.contains(target)) showPk.value = false
  if (attachMenuOpen.value && !attachScope.value?.contains(target)) attachMenuOpen.value = false
  if (showPeerProfile.value && !peerProfileScope.value?.contains(target)) closePeerProfile()
}

function onEscape(event: KeyboardEvent): void {
  if (!isPlainEscape(event, inputComposing.value) || document.querySelector('[aria-modal="true"]')) return
  if (msgMenu.value) msgMenu.value = null
  else if (showMentionPicker.value) closeMentionPicker()
  else if (showEmoji.value) showEmoji.value = false
  else if (showPk.value) showPk.value = false
  else if (attachMenuOpen.value) closeAttachMenu()
  else if (showPeerProfile.value) closePeerProfile()
  else if (pendingAttachments.value.length && !attachmentsSending.value) cancelAttachments()
  else return
  event.preventDefault()
}

onMounted(async () => {
  void duelStore.init()
  void window.pantry.listMessageFavoriteIds().then((ids) => { favoriteIds.value = new Set(ids) })
  stopScreenState = window.pantry.onScreenState(receiveScreenState)
  stopFastFallback = window.pantry.onTransferUpdated(onFastTransferUpdate)
  void window.pantry.getScreenState().then(receiveScreenState)
  void refreshScreenAvailability()
  window.addEventListener('focus', refreshScreenAvailability)
  document.addEventListener('keydown', onEscape)
  document.addEventListener('mousedown', onDocumentPointerDown)
  document.addEventListener('selectionchange', syncMentionQuery)
  refreshInputFont()
  // 空白字形字体就绪前测得的是系统字符宽——就绪后清缓存重测，镜像槽宽收敛到 1.3em
  void document.fonts
    ?.load('14px PantryEmojiBlank')
    .catch(() => undefined)
    .then(() => {
      setTextMeasurer(null)
      fontEpoch.value += 1
    })
  settings.value = await window.pantry.getSettings()
  stopSettings = window.pantry.onSettingsUpdated((next) => {
    settings.value = next
    void nextTick(refreshInputFont)
  })
  stopClipboardPaste = window.pantry.onClipboardPasteImage(() => {
    // 任一 input/textarea 有焦点时由 onPaste 独占（决议 #207）；IPC 兜底仅服务
    // 焦点不在可编辑输入时（如点在消息区按 Ctrl+V）。
    if (!shouldScheduleIpcClipboardImageFallback(document.activeElement)) return
    if (canSendMedia.value) scheduleClipboardImageFallback()
  })
  // 内容异步撑高（图片 / 文件卡片加载完成、消息渲染）后，若处于贴底意图则继续贴到最新（决议 #133）
  if (msgsContent.value && typeof ResizeObserver !== 'undefined') {
    bottomKeeper = new ResizeObserver(() => {
      const el = scrollArea.value
      if (el && stickBottom && !isNearBottom(el)) el.scrollTop = el.scrollHeight
    })
    bottomKeeper.observe(msgsContent.value)
  }
  applyConversationScroll()
})

onUnmounted(() => {
  attachments.clear()
  markClipboardPasteHandled()
  stopScreenState?.()
  stopFastFallback?.()
  stopFastFallback = null
  if (attachHintTimer) clearTimeout(attachHintTimer)
  attachHintTimer = null
  window.removeEventListener('focus', refreshScreenAvailability)
  rememberConversationScroll()
  document.removeEventListener('keydown', onEscape)
  bottomKeeper?.disconnect()
  bottomKeeper = null
  document.removeEventListener('mousedown', onDocumentPointerDown)
  document.removeEventListener('selectionchange', syncMentionQuery)
  if (historySearchTimer) clearTimeout(historySearchTimer)
  if (peerProfileSavedTimer) clearTimeout(peerProfileSavedTimer)
  if (nudgeFeedbackTimer) clearTimeout(nudgeFeedbackTimer)
  if (nudgeRetryTimer) clearInterval(nudgeRetryTimer)
  clearTablePasteHint()
  stopRecallCountdownTimer()
  if (clipboardImageFallbackTimer) clearTimeout(clipboardImageFallbackTimer)
  historySearchRun += 1
  stopSettings?.()
  stopClipboardPaste?.()
})

watch(
  () => chatStore.activeConv?.peerId,
  (id) => {
    screenFeedback.value = ''
    showMembers.value = false
    // 文件柜面板跟着会话走：留着会直接挂到新对端身上，对方离线 / 不支持时
    // 顶部按钮已经灰掉、面板却还开着报错，状态自相矛盾（决议 #278）
    showCabinet.value = false
    closeMentionPicker()
    showHistorySearch.value = false
    closePeerProfile()
    nudgeFeedback.value = null
    clearTablePasteHint()
    resetHistorySearch()
    if (isGroup.value && id) void groupsStore.ensure(id)
  },
  { immediate: true }
)

let draftConvId: string | null = null
function saveConversationDraft(): void {
  if (!draftConvId) return
  if (!draft.value && !pendingAttachments.value.length && !replyToId.value) {
    delete chatStore.drafts[draftConvId]
    return
  }
  chatStore.drafts[draftConvId] = {
    text: draft.value,
    mentionIds: [...mentionIds.value],
    replyToId: replyToId.value,
    // 预览 URL 随组件释放，恢复时重新创建；Blob 保持在内存中。
    attachments: pendingAttachments.value.map(({ file, name, path }) => ({ file, name, path }))
  }
}
watch(() => chatStore.activeConvId, (convId) => {
  saveConversationDraft()
  attachments.clear()
  markClipboardPasteHandled()
  draftConvId = convId
  const saved = convId ? chatStore.drafts[convId] : undefined
  draft.value = saved?.text ?? ''
  mentionIds.value = [...(saved?.mentionIds ?? [])]
  replyToId.value = saved?.replyToId ?? null
  for (const item of saved?.attachments ?? []) attachments.add(item.file, item.name, item.path)
  if (convId) delete chatStore.drafts[convId]
}, { immediate: true, flush: 'sync' })
onBeforeUnmount(saveConversationDraft)

watch([historyQuery, historyKind, historyFrom, historyTo], () => scheduleHistorySearch())

watch(draft, (next, prev) => {
  void nextTick(syncInputMirrorScroll)
  // 用户一改草稿，捕获的表格素材就与输入框对不上了，直接收起提示条（决议 #270）
  if (tablePasteHint.value && !tablePasteHintIntact(draft.value, tablePasteHint.value)) {
    clearTablePasteHint()
  }
  // 中文输入法上屏的 @ 在 keydown 会被 IME 保护拦下，改从输入值变化识别（决议 #318）
  if (openMentionFromInsertion(prev, next)) return
  // 草稿变化后复核 @ 令牌：查询实时过滤，删掉 @ 或输入空白即收起（决议 #318）
  if (showMentionPicker.value) void nextTick(syncMentionQuery)
})

watch(
  () => [peer.value?.nodeId ?? '', peer.value?.remark ?? ''] as const,
  () => {
    if (showPeerProfile.value) return
    peerProfileRemark.value = peer.value?.remark ?? ''
    peerProfileSaved.value = false
  }
)

function senderName(msg: MessageView): string {
  if (msg.isMine) return chatStore.selfNick || tr('我')
  return peersStore.nameOf(msg.senderId)
}

function senderAvatar(msg: MessageView): number {
  return peersStore.byId(msg.senderId)?.avatar ?? -1
}

function senderAvatarHash(msg: MessageView): string {
  return peersStore.byId(msg.senderId)?.avatarHash ?? ''
}

const draftBytes = computed(() => new TextEncoder().encode(draft.value.trim()).length)
const overUdpLimit = computed(() => draftBytes.value > TEXT_UDP_LIMIT)
const overLimit = computed(() => draftBytes.value > TEXT_TCP_LIMIT)

function scrollToBottom(): void {
  void nextTick(() => {
    const el = scrollArea.value
    if (el) {
      stickBottom = true
      applyScrollTop(el.scrollHeight)
    }
  })
}

// 点右下角悬浮按钮回到最新（决议 #134）：历史页需重载最新页，最新页直接滚到底
function jumpToLatest(): void {
  if (chatStore.viewingHistory) void chatStore.backToLatest()
  else scrollToBottom()
}

function isNearBottom(el = scrollArea.value): boolean {
  if (!el) return true
  return el.scrollHeight - el.clientHeight - el.scrollTop <= SCROLL_BOTTOM_THRESHOLD
}

function rememberConversationScroll(convId = chatStore.activeConvId): void {
  const el = scrollArea.value
  if (!el || !convId) return
  chatStore.rememberConversationScroll(convId, el.scrollTop, isNearBottom(el))
}

function applyScrollTop(top: number): void {
  const el = scrollArea.value
  if (!el) return
  applyingConversationScroll = true
  el.scrollTop = top
  window.requestAnimationFrame(() => {
    applyingConversationScroll = false
    rememberConversationScroll()
  })
}

function applyConversationScroll(): void {
  const convId = chatStore.activeConvId
  const mode = chatStore.openScrollMode
  if (!convId) return
  // 搜索跳转定位到指定历史消息（高亮居中），不属于贴底意图，避免内容撑高时被拉回底部
  if (mode === 'target') {
    stickBottom = false
    return
  }
  void nextTick(() => {
    if (chatStore.activeConvId !== convId) return
    const el = scrollArea.value
    if (!el) return
    const saved = chatStore.scrollPositions[convId]
    if (mode === 'latest' || !saved || saved.atBottom) {
      stickBottom = true
      applyScrollTop(el.scrollHeight)
      return
    }
    stickBottom = false
    applyScrollTop(Math.min(saved.top, Math.max(0, el.scrollHeight - el.clientHeight)))
  })
}

watch(
  () => chatStore.activeConvId,
  (_id, oldId) => {
    if (oldId) rememberConversationScroll(oldId)
  }
)

watch(() => chatStore.openScrollRun, applyConversationScroll)

// 只在"末尾追加"且用户本来在底部附近时贴底；自己发送的消息始终跟随到底部。
watch(
  () => {
    const list = chatStore.activeMessages
    const tail = list[list.length - 1]
    return {
      convId: chatStore.activeConvId ?? '',
      id: tail?.id ?? '',
      isMine: tail?.isMine ?? false
    }
  },
  (next, old) => {
    if (!old || !next.convId || next.convId !== old.convId || !next.id || next.id === old.id) {
      return
    }
    const shouldStickToBottom = isNearBottom() || next.isMine
    if (!shouldStickToBottom) return
    scrollToBottom()
    if (
      !chatStore.viewingHistory &&
      chatStore.openScrollMode !== 'target' &&
      chatStore.activeMessages.length > ACTIVE_MESSAGE_TRIM_THRESHOLD
    ) {
      chatStore.trimConversationHead(next.convId, ACTIVE_MESSAGE_TRIM_KEEP)
    }
  }
)
// 搜索跳转高亮：滚动到目标消息居中
watch(
  () => chatStore.highlightId,
  (id) => {
    if (!id) return
    void nextTick(() => {
      document.getElementById(`msg-${id}`)?.scrollIntoView({ block: 'center' })
    })
  },
  { immediate: true }
)

/** 滚到顶部附近 → 向上加载更早历史，并保持视口位置不跳（F-MSG-5） */
async function onScroll(): Promise<void> {
  const el = scrollArea.value
  if (!el) return
  rememberConversationScroll()
  // 跟随贴底意图随滚动更新：贴近底部则保持跟随，向上翻历史则停止（决议 #133）
  stickBottom = isNearBottom(el)
  // 距底超过约两屏才显示"回到最新"按钮，避免一上滑就冒出来打扰（决议 #134）
  farFromBottom.value = el.scrollHeight - el.clientHeight - el.scrollTop > el.clientHeight * 2
  if (applyingConversationScroll || el.scrollTop > 40 || loadingEarlier.value) return
  loadingEarlier.value = true
  const prevHeight = el.scrollHeight
  const loaded = await chatStore.loadEarlier()
  if (loaded > 0) {
    await nextTick()
    el.scrollTop = el.scrollHeight - prevHeight + el.scrollTop
    rememberConversationScroll()
  }
  loadingEarlier.value = false
}

function resetHistorySearch(): void {
  if (historySearchTimer) {
    clearTimeout(historySearchTimer)
    historySearchTimer = null
  }
  historySearchRun += 1
  historyQuery.value = ''
  historyKind.value = 'all'
  historyFrom.value = ''
  historyTo.value = ''
  historyCalendarMonth.value = monthKey(new Date())
  historyHits.value = []
  historySearching.value = false
  historyBrokenImages.value = {}
}

function closePeerProfile(): void {
  showPeerProfile.value = false
  peerProfileSaving.value = false
  peerProfileSaved.value = false
  if (peerProfileSavedTimer) {
    clearTimeout(peerProfileSavedTimer)
    peerProfileSavedTimer = null
  }
}

async function openGroupMemberChat(peerId: string): Promise<void> {
  if (!isGroup.value || !peerId || peerId === chatStore.selfId) return
  showMembers.value = false
  await chatStore.openPeer(peerId)
}

function onChatClick(): void {
  msgMenu.value = null
  closeAttachMenu()
  if (chatStore.unreadPrompt) chatStore.acknowledgeUnreadPrompt()
}

function openPeerProfile(): void {
  const current = peer.value
  if (!current) return
  showEmoji.value = false
  closeHistorySearch()
  peerProfileRemark.value = current.remark
  loadPeerExternal()
  peerProfileSaved.value = false
  showPeerProfile.value = true
}

function togglePeerProfile(): void {
  if (showPeerProfile.value) {
    closePeerProfile()
    return
  }
  openPeerProfile()
}

function closeHistorySearch(): void {
  showHistorySearch.value = false
  if (historySearchTimer) {
    clearTimeout(historySearchTimer)
    historySearchTimer = null
  }
  historySearching.value = false
  historySearchRun += 1
  historyBrokenImages.value = {}
}

function toggleHistorySearch(): void {
  closePeerProfile()
  showHistorySearch.value = !showHistorySearch.value
  if (!showHistorySearch.value) {
    closeHistorySearch()
    return
  }
  historyCalendarMonth.value = historyFrom.value
    ? historyFrom.value.slice(0, 7)
    : monthKey(new Date())
  scheduleHistorySearch()
  void nextTick(() => historySearchInput.value?.focus())
}

function clearHistorySearch(): void {
  resetHistorySearch()
  scheduleHistorySearch()
  void nextTick(() => historySearchInput.value?.focus())
}

function pad2(value: number): string {
  return String(value).padStart(2, '0')
}

function dateKey(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`
}

function monthKey(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}`
}

function monthDate(key: string): Date {
  const matched = /^(\d{4})-(\d{2})$/.exec(key)
  if (!matched) return new Date(new Date().getFullYear(), new Date().getMonth(), 1)
  return new Date(Number(matched[1]), Number(matched[2]) - 1, 1)
}

function compactDateLabel(value: string): string {
  return value.replace(/-/g, '.')
}

function moveHistoryMonth(offset: number): void {
  const base = monthDate(historyCalendarMonth.value)
  base.setMonth(base.getMonth() + offset)
  historyCalendarMonth.value = monthKey(base)
}

function pickHistoryDate(key: string): void {
  historyCalendarMonth.value = key.slice(0, 7)
  if (!historyFrom.value || historyTo.value) {
    historyFrom.value = key
    historyTo.value = ''
    return
  }
  if (key < historyFrom.value) {
    historyTo.value = historyFrom.value
    historyFrom.value = key
    return
  }
  historyTo.value = key
}

function clearHistoryDateRange(): void {
  historyFrom.value = ''
  historyTo.value = ''
  historyCalendarMonth.value = monthKey(new Date())
}

function peerOrgPath(p: PeerView): string {
  return [p.company, p.dept, p.team].filter(Boolean).join(' / ') || tr('未分组')
}

function peerPlatformLabel(platform: PeerView['platform']): string {
  if (platform === 'win') return 'Windows'
  if (platform === 'mac') return 'macOS'
  return 'Linux'
}

function peerLastSeenLabel(p: PeerView): string {
  if (p.online) return tr('当前在线')
  if (!p.lastSeen) return tr('离线')
  return listTime(p.lastSeen)
}

async function savePeerProfileRemark(): Promise<void> {
  const current = peer.value
  if (!current || peerProfileSaving.value) return
  const next = peerProfileRemark.value.trim()
  persistPeerExternalNames()
  peerProfileSaving.value = true
  try {
    await window.pantry.setPeerRemark(current.nodeId, next)
    peerProfileRemark.value = next
    peerProfileSaved.value = true
    if (peerProfileSavedTimer) clearTimeout(peerProfileSavedTimer)
    peerProfileSavedTimer = setTimeout(() => {
      peerProfileSaved.value = false
      peerProfileSavedTimer = null
    }, 1500)
  } finally {
    peerProfileSaving.value = false
  }
}

function dayStart(value: string): number | undefined {
  if (!value) return undefined
  const ts = new Date(`${value}T00:00:00`).getTime()
  return Number.isFinite(ts) ? ts : undefined
}

function dayEnd(value: string): number | undefined {
  if (!value) return undefined
  const ts = new Date(`${value}T23:59:59.999`).getTime()
  return Number.isFinite(ts) ? ts : undefined
}

function scheduleHistorySearch(): void {
  if (historySearchTimer) clearTimeout(historySearchTimer)
  if (!showHistorySearch.value || !chatStore.activeConvId) {
    historyHits.value = []
    historySearching.value = false
    return
  }
  historySearching.value = true
  historySearchTimer = setTimeout(() => {
    historySearchTimer = null
    void runHistorySearch()
  }, 200)
}

async function runHistorySearch(): Promise<void> {
  const convId = chatStore.activeConvId
  if (!convId) {
    historyHits.value = []
    historySearching.value = false
    return
  }
  const run = ++historySearchRun
  const hits = await window.pantry.searchMessages({
    convId,
    query: historyQuery.value,
    kind: historyKind.value,
    fromTs: dayStart(historyFrom.value),
    toTs: dayEnd(historyTo.value),
    limit: 50
  })
  if (run !== historySearchRun) return
  historyHits.value = hits
  historyBrokenImages.value = {}
  historySearching.value = false
}

function historyIcon(hit: ConversationMessageHit): string {
  if (hit.kind === 'image') return 'image'
  if (hit.kind === 'file') return 'file'
  if (hit.kind === 'pk') return 'pk'
  return 'chat'
}

function openHistoryViewer(hit: ConversationMessageHit): void {
  const transferId = hit.fileRef?.transferId ?? ''
  if (!transferId || !historyImageTransferId(hit)) return
  void window.pantry.openImageViewer(transferId)
}

function historySecondary(hit: ConversationMessageHit): string {
  const who = hit.isMine ? tr('我') : peersStore.nameOf(hit.senderId)
  return `${who} · ${listTime(hit.ts)}`
}

function historyImageTransferId(hit: ConversationMessageHit): string {
  if (hit.kind !== 'image' || historyBrokenImages.value[hit.msgId]) return ''
  return hit.fileRef?.transferId ?? ''
}

function markHistoryImageBroken(hit: ConversationMessageHit, event: Event): void {
  const image = event.currentTarget as HTMLImageElement | null
  if (
    image?.src.startsWith('pantry-thumb:') &&
    image.dataset.previewOriginalFallback !== 'true'
  ) {
    image.dataset.previewOriginalFallback = 'true'
    image.src = `pantry-img://${hit.fileRef?.transferId ?? ''}`
    return
  }
  const msgId = hit.msgId
  historyBrokenImages.value = { ...historyBrokenImages.value, [msgId]: true }
}

async function openHistoryHit(hit: ConversationMessageHit): Promise<void> {
  closeHistorySearch()
  await chatStore.jumpToMessage(hit.convId, hit.seq, hit.msgId)
}

// 图片命中：单击放大看图（延时区分），双击跳转定位；其余命中单击即定位（决议 #74）
function onHistoryHitClick(hit: ConversationMessageHit): void {
  if (hit.kind !== 'image') {
    void openHistoryHit(hit)
    return
  }
  if (hitClickTimer) clearTimeout(hitClickTimer)
  hitClickTimer = setTimeout(() => {
    hitClickTimer = null
    openHistoryViewer(hit)
  }, 220)
}

function onHistoryHitDblClick(hit: ConversationMessageHit): void {
  if (hitClickTimer) {
    clearTimeout(hitClickTimer)
    hitClickTimer = null
  }
  void openHistoryHit(hit)
}

function window_startCapture(): void {
  void window.pantry.startCapture()
}

async function sendStickerById(stickerId: string): Promise<void> {
  showEmoji.value = false
  await chatStore.sendSticker(stickerId)
}

function inputSelectionRange(): { start: number; end: number } {
  if (props.win7ImeCompat) {
    return win7EditorEl.value?.selectionRange() ?? {
      start: draft.value.length,
      end: draft.value.length
    }
  }
  const textarea = inputEl.value
  const start = textarea?.selectionStart ?? draft.value.length
  return { start, end: textarea?.selectionEnd ?? start }
}

function focusInput(): void {
  if (props.win7ImeCompat) win7EditorEl.value?.focus()
  else inputEl.value?.focus()
}

function setInputSelection(start: number, end = start): void {
  if (props.win7ImeCompat) {
    win7EditorEl.value?.setSelectionRange(start, end)
    return
  }
  if (inputEl.value) {
    inputEl.value.selectionStart = start
    inputEl.value.selectionEnd = end
  }
}

function onWin7EditorValue(value: string): void {
  draft.value = value
}

function insertEmoji(emoji: string): void {
  const { start, end } = inputSelectionRange()
  draft.value = draft.value.slice(0, start) + emoji + draft.value.slice(end)
  void nextTick(() => {
    focusInput()
    setInputSelection(start + emoji.length)
  })
}

function syncInputMirrorScroll(): void {
  inputScrollTop.value = props.win7ImeCompat
    ? (win7EditorEl.value?.scrollTop() ?? 0)
    : (inputEl.value?.scrollTop ?? 0)
}

function insertNewline(): void {
  const { start, end } = inputSelectionRange()
  draft.value = draft.value.slice(0, start) + '\n' + draft.value.slice(end)
  void nextTick(() => {
    focusInput()
    setInputSelection(start + 1)
  })
}

/** 在光标处插入文本，返回插入起点（表格粘贴提示条要靠它把这段摘回来） */
function insertTextAtCursor(text: string): number {
  const { start, end } = inputSelectionRange()
  draft.value = draft.value.slice(0, start) + text + draft.value.slice(end)
  void nextTick(() => {
    focusInput()
    setInputSelection(start + text.length)
  })
  return start
}

async function submitAttachment(item: PendingAttachment, valid: () => boolean): Promise<boolean> {
  if (!valid() || !canSendMedia.value) return false
  if (item.path) {
    // 确认后才申请一次性授权；每次 await 后复核会话/取消代次。
    const paths = await grantLocalFilePaths([item.path])
    if (!valid() || !canSendMedia.value || paths.length !== 1) return false
    return item.image ? chatStore.sendImagePath(paths[0]) : chatStore.sendFilePaths(paths)
  }
  const bytes = await item.file.arrayBuffer()
  if (!valid() || !canSendMedia.value) return false
  return chatStore.sendImageBytes(item.name, bytes)
}

async function send(): Promise<void> {
  if (sendDisabled.value) return
  const text = draft.value.trim()
  const originalDraft = draft.value
  const generation = attachments.token()
  const convId = chatStore.activeConvId
  const mentions = isGroup.value
    ? [...new Set(mentionIds.value)].filter((id) =>
        id === MENTION_ALL
          ? hasMentionAllToken(text)
          : text.includes(`@${peersStore.nameOf(id)}`)
      )
    : []
  const id = replyToId.value || undefined
  await attachments.send(submitAttachment, text ? async () => {
    // 同步摘下本次文字，发送期间继续输入不会带着已发正文再发一次。
    draft.value = ''
    mentionIds.value = []
    closeMentionPicker()
    replyToId.value = null
    const restore = (): void => {
      if (!attachments.isCurrent(generation) || chatStore.activeConvId !== convId) return
      draft.value = originalDraft + (draft.value ? '\n' + draft.value : '')
      mentionIds.value = [...new Set([...mentions, ...mentionIds.value])]
      if (!replyToId.value) replyToId.value = id ?? null
    }
    try {
      const ok = await chatStore.send(text, mentions, id)
      if (!ok) restore()
      else if (text) void syncExternal(text)
      return ok
    } catch (error) { restore(); throw error }
  } : undefined)
}

async function sendClipboardImageFallback(event?: Event): Promise<boolean> {
  if (clipboardImagePasteBusy) return false
  clipboardImagePasteBusy = true
  const epoch = clipboardPasteEpoch
  try {
    const bytes = await window.pantry.readImageFromClipboard()
    // await 期间若 onPaste 已 mark（代次前进），放弃发送，避免双通道各发一张
    if (epoch !== clipboardPasteEpoch) return false
    if (!bytes) return false
    event?.preventDefault()
    markClipboardPasteHandled()
    attachments.add(new Blob([bytes], { type: 'image/png' }), tr('粘贴图片.png'))
    return true
  } finally {
    clipboardImagePasteBusy = false
  }
}

function markClipboardPasteHandled(): void {
  clipboardPasteEpoch += 1
  lastClipboardPasteHandledAt = Date.now()
  if (clipboardImageFallbackTimer) {
    clearTimeout(clipboardImageFallbackTimer)
    clipboardImageFallbackTimer = null
  }
}

function scheduleClipboardImageFallback(): void {
  if (shouldSuppressNativeImageFallback(lastClipboardPasteHandledAt)) return
  if (clipboardImageFallbackTimer) clearTimeout(clipboardImageFallbackTimer)
  clipboardImageFallbackTimer = setTimeout(() => {
    clipboardImageFallbackTimer = null
    if (shouldSuppressNativeImageFallback(lastClipboardPasteHandledAt) || !canSendMedia.value) return
    void sendClipboardImageFallback()
  }, CLIPBOARD_NATIVE_FALLBACK_DELAY_MS)
}

// ---------- 输入中提示（决议 #321） ----------
const nowTick = ref(0)
let typingTicker: ReturnType<typeof setInterval> | null = null
onMounted(() => {
  typingTicker = setInterval(() => { nowTick.value++ }, 800)
})
onBeforeUnmount(() => {
  if (typingTicker) clearInterval(typingTicker)
  typingTicker = null
})
const peerTyping = computed(() => {
  void nowTick.value
  const peerId = chatStore.activeConv?.peerId
  return Boolean(peerId && (chatStore.typingUntil[peerId] ?? 0) > Date.now())
})
function onComposerInput(): void {
  if (isGroup.value || !canSend.value) return
  chatStore.notifyTyping(chatStore.activeConv?.peerId)
}

// ---------- AI 改写（决议 #324） ----------
const aiScope = ref<HTMLElement | null>(null)
const aiPolishOpen = ref(false)
const aiPolishBusy = ref(false)
const aiPolishHint = ref('')
const aiPolishUndo = ref<string | null>(null)
function composerTargetText(): { text: string; start: number; end: number } {
  const draftText = draft.value
  const textarea = inputEl.value
  const start = textarea && !props.win7ImeCompat ? textarea.selectionStart ?? 0 : 0
  const end = textarea && !props.win7ImeCompat ? textarea.selectionEnd ?? 0 : 0
  if (end > start) return { text: draftText.slice(start, end), start, end }
  return { text: draftText, start: 0, end: draftText.length }
}
async function runPolish(mode: 'formal' | 'concise' | 'zh2en' | 'en2zh'): Promise<void> {
  if (aiPolishBusy.value) return
  const target = composerTargetText()
  if (!target.text.trim()) {
    aiPolishHint.value = tr('先在输入框写点内容')
    return
  }
  aiPolishBusy.value = true
  aiPolishHint.value = tr('正在改写…')
  try {
    const res = await window.pantry.polishText(target.text, mode)
    if (res.ok) {
      aiPolishUndo.value = draft.value
      draft.value = draft.value.slice(0, target.start) + res.text + draft.value.slice(target.end)
      aiPolishHint.value = tr('已改写')
    } else if (res.reason === 'no-ai') aiPolishHint.value = tr('先在设置中配置 AI 分身')
    else aiPolishHint.value = tr('改写失败，请稍后再试')
  } catch {
    aiPolishHint.value = tr('改写失败，请稍后再试')
  } finally {
    aiPolishBusy.value = false
  }
}
function undoPolish(): void {
  if (aiPolishUndo.value === null) return
  draft.value = aiPolishUndo.value
  aiPolishUndo.value = null
  aiPolishHint.value = tr('已撤销')
}
watch(aiPolishOpen, (open) => {
  if (open) document.addEventListener('click', closeAiPolish)
  else document.removeEventListener('click', closeAiPolish)
})
function closeAiPolish(event: MouseEvent): void {
  if (aiScope.value && event.composedPath().includes(aiScope.value)) return
  aiPolishOpen.value = false
}

// ---------- 发剪贴板（决议 #321） ----------
const clipboardSending = ref(false)
async function sendClipboardNow(): Promise<void> {
  if (clipboardSending.value || isGroup.value || !canSend.value || !peerOnline.value) return
  const peerId = chatStore.activeConv?.peerId
  if (!peerId) return
  clipboardSending.value = true
  try {
    const res = await window.pantry.sendClipboard(peerId)
    if (res.ok) setNudgeFeedback(tr('剪贴板内容已发送'), 'ok')
    else if (res.reason === 'empty') setNudgeFeedback(tr('剪贴板里没有文本内容'), 'warn')
    else if (res.reason === 'too-long') setNudgeFeedback(tr('剪贴板文本过长（上限 16KB）'), 'warn')
    else if (res.reason === 'peer-version') setNudgeFeedback(tr('对方阳鸽版本过低，请对方先升级到 1.5.0 以上'), 'warn')
    else setNudgeFeedback(tr('对方离线，发送失败'), 'warn')
  } catch {
    setNudgeFeedback(tr('发送失败，请稍后再试'), 'warn')
  } finally {
    clipboardSending.value = false
  }
}

// ---------- AI 群总结（决议 #321）：结果只在本机弹窗，不进群 ----------
const aiMenu = ref<{ x: number; y: number } | null>(null)
const aiSummary = ref<{ state: 'loading' | 'done' | 'error'; text?: string; message?: string } | null>(null)
function openTranscriptMenu(event: MouseEvent): void {
  const target = event.target as HTMLElement | null
  if (!isGroup.value && target?.closest('.row.peer .msg-avatar')) {
    openNudgeMenu(event)
    return
  }
  if (!isGroup.value || !canSend.value) return
  aiMenu.value = clampMenuPosition(event, MSG_MENU_WIDTH, MSG_MENU_ITEM_HEIGHT + MSG_MENU_PADDING)
}
watch(aiMenu, (menu) => {
  if (menu) document.addEventListener('click', closeAiMenu)
  else document.removeEventListener('click', closeAiMenu)
})
function closeAiMenu(): void {
  aiMenu.value = null
}
async function startAiSummary(): Promise<void> {
  const convId = chatStore.activeConvId
  aiMenu.value = null
  if (!convId) return
  aiSummary.value = { state: 'loading' }
  try {
    const res = await window.pantry.summarizeGroup(convId)
    if (res.ok) aiSummary.value = { state: 'done', text: res.summary }
    else if (res.reason === 'no-ai') aiSummary.value = { state: 'error', message: tr('先在设置中配置 AI 分身') }
    else if (res.reason === 'empty') aiSummary.value = { state: 'error', message: tr('今天暂无群消息') }
    else aiSummary.value = { state: 'error', message: tr('总结失败，请稍后再试') }
  } catch {
    aiSummary.value = { state: 'error', message: tr('总结失败，请稍后再试') }
  }
}
async function copyAiSummary(): Promise<void> {
  const text = aiSummary.value?.text
  if (!text) return
  try {
    await navigator.clipboard.writeText(text)
  } catch {
    // 剪贴板不可用时静默失败
  }
}

function setNudgeFeedback(text: string, kind: 'ok' | 'warn' = 'ok'): void {
  nudgeFeedback.value = { text, kind }
  if (nudgeFeedbackTimer) clearTimeout(nudgeFeedbackTimer)
  nudgeFeedbackTimer = setTimeout(() => {
    nudgeFeedback.value = null
    nudgeFeedbackTimer = null
  }, 3000)
}

function startNudgeRetry(ms: number): void {
  nudgeRetryUntil.value = Date.now() + Math.max(0, ms)
  nudgeNow.value = Date.now()
  if (nudgeRetryTimer) clearInterval(nudgeRetryTimer)
  nudgeRetryTimer = setInterval(() => {
    nudgeNow.value = Date.now()
    if (nudgeRetryRemainingMs.value <= 0 && nudgeRetryTimer) {
      clearInterval(nudgeRetryTimer)
      nudgeRetryTimer = null
    }
  }, 250)
}

function openNudgeMenu(event: MouseEvent): void {
  if (!isGroup.value && !peer.value) return
  nudgeMenu.value = clampMenuPosition(event, NUDGE_MENU_WIDTH, NUDGE_MENU_HEIGHT)
}

function closeNudgeMenu(): void {
  nudgeMenu.value = null
}

watch(nudgeMenu, (menu) => {
  if (menu) document.addEventListener('click', closeNudgeMenu)
  else document.removeEventListener('click', closeNudgeMenu)
})

async function throwNudge(style: NudgeStyle): Promise<void> {
  nudgeMenu.value = null
  // 群互动要等所有在线成员 ACK；先把本地动画放出去，避免网络慢时只看到系统文案。
  const optimisticLocal =
    isGroup.value &&
    canSendInteraction.value &&
    settings.value?.nudgeEffects !== false &&
    settings.value?.nudgeEffectSurface !== 'desktop'
  if (optimisticLocal) {
    await nextTick()
    nudgeFx.value?.play('out', style, style === 'stone')
  }
  await performNudge(style, optimisticLocal)
}

async function performNudge(style?: NudgeStyle, localAlreadyPlayed = false): Promise<void> {
  if (style ? !canSendInteraction.value : !canSendNudge.value) {
    if (style) setNudgeFeedback(nudgeMenuHint.value, 'warn')
    return
  }
  if (style === 'stone' && !canSendStone.value) {
    setNudgeFeedback(stoneDisabledReason.value, 'warn')
    return
  }
  nudgeSending.value = true
  try {
    const result = isGroup.value && style
      ? await chatStore.sendGroupNudge(style)
      : await chatStore.sendNudge(style)
    if (result.ok) {
      if (!style) startNudgeRetry(NUDGE_MIN_INTERVAL_MS)
      if (style) {
        if (settings.value?.nudgeEffects === false) {
          setNudgeFeedback(tr('已送达'))
        } else if (settings.value?.nudgeEffectSurface === 'desktop') {
          void window.pantry.playDesktopNudge(style)
        } else if (!localAlreadyPlayed) {
          await nextTick()
          nudgeFx.value?.play('out', style, style === 'stone')
        }
      }
      return
    }
    if (result.reason === 'rate-limited') {
      const wait = result.retryAfterMs ?? NUDGE_MIN_INTERVAL_MS
      startNudgeRetry(wait)
      setNudgeFeedback(tr('太频繁，{0} 秒后再试', { 0: Math.ceil(wait / 1000) }), 'warn')
      return
    }
    if (result.reason === 'unsupported') {
      setNudgeFeedback(tr('对方版本不支持打水漂'), 'warn')
      return
    }
    if (result.reason === 'undelivered') {
      if (!isGroup.value) startNudgeRetry(NUDGE_MIN_INTERVAL_MS)
      setNudgeFeedback(isGroup.value ? tr('群里暂时没有可送达的在线成员') : tr('对方暂时无响应'), 'warn')
      return
    }
    setNudgeFeedback(style ? tr('当前会话无法互动') : tr('当前会话无法震动'), 'warn')
  } finally {
    nudgeSending.value = false
  }
}

watch(
  () => chatStore.lastNudge,
  (event) => {
    if (!event?.style || settings.value?.nudgeEffects === false) return
    if (settings.value?.nudgeEffectSurface === 'desktop') return
    void nextTick(() => nudgeFx.value?.play('in', event.style!, event.style === 'stone'))
  }
)

async function sendPk(game: PkGame): Promise<void> {
  if (!canSendPk.value) return
  showPk.value = false
  await chatStore.sendPk(game)
}

async function startDuel(): Promise<void> {
  const target = peer.value
  if (!target || !canStartDuel.value) {
    if (duelDisabledReason.value) setNudgeFeedback(duelDisabledReason.value, 'warn')
    return
  }
  showPk.value = false
  const result = await duelStore.invite(target.nodeId)
  if (result.ok) return
  if (result.reason === 'unsupported') setNudgeFeedback(tr('对方版本不支持角斗'), 'warn')
  else if (result.reason === 'busy') setNudgeFeedback(tr('对方正在另一场对局中'), 'warn')
  else if (result.reason === 'rate-limited') setNudgeFeedback(tr('邀请冷却中，请稍后再试'), 'warn')
  else if (result.reason === 'offline') setNudgeFeedback(tr('对方离线'), 'warn')
  else setNudgeFeedback(tr('邀请失败，请稍后再试'), 'warn')
}

async function onDuelAct(action: DuelAction): Promise<void> {
  const view = activeDuel.value
  if (!view) return
  const result = await duelStore.move(view.matchId, action)
  if (!result.ok) setNudgeFeedback(tr('出招失败，请稍后再试'), 'warn')
}

async function onDuelRespond(accept: boolean): Promise<void> {
  const view = activeDuel.value
  if (!view) return
  const result = await duelStore.respond(view.matchId, accept)
  if (!result.ok) setNudgeFeedback(accept ? tr('接受邀请失败') : tr('拒绝邀请失败'), 'warn')
}

async function closeDuel(): Promise<void> {
  const view = activeDuel.value
  if (!view) return
  if (view.phase === 'incoming') await duelStore.respond(view.matchId, false)
  else if (view.phase === 'ended') await duelStore.close(view.matchId)
  else await duelStore.quit(view.matchId)
}

/** 输入值里出现新插入的 @/＠ 时打开面板；中文输入法下不经过按键分流（决议 #318） */
function openMentionFromInsertion(prev: string, next: string): boolean {
  if (!isGroup.value || !canSend.value || mentionMembers.value.length === 0) return false
  const at = detectMentionInsertion(prev, next, inputSelectionRange().start)
  if (at === null) return false
  pendingMentionAt.value = at
  mentionQuery.value = ''
  mentionActiveIndex.value = 0
  showMentionPicker.value = true
  return true
}

/** 收起 @ 面板并复位键盘导航状态（决议 #318） */
function closeMentionPicker(): void {
  showMentionPicker.value = false
  pendingMentionAt.value = null
  mentionQuery.value = ''
  mentionActiveIndex.value = 0
}

/** 复核 @ 到光标之间的令牌：查询实时过滤，令牌失效（删 @ / 越界 / 空白）即收起 */
function syncMentionQuery(): void {
  if (!showMentionPicker.value || inputComposing.value) return
  const at = pendingMentionAt.value
  if (at === null) {
    closeMentionPicker()
    return
  }
  const { start, end } = inputSelectionRange()
  const query = start === end ? parseMentionQuery(draft.value, at, start) : null
  if (query === null) {
    closeMentionPicker()
    return
  }
  if (query === mentionQuery.value) return
  mentionQuery.value = query
  mentionActiveIndex.value = 0
}

function scrollMentionActiveIntoView(): void {
  mentionPickerEl.value?.querySelector('button.active')?.scrollIntoView({ block: 'nearest' })
}

function moveMentionActive(delta: 1 | -1): void {
  const total = mentionCandidates.value.length
  if (total === 0) return
  mentionActiveIndex.value = stepMentionIndex(mentionActiveIndex.value, delta, total)
  void nextTick(scrollMentionActiveIntoView)
}

function confirmMention(): void {
  const candidates = mentionCandidates.value
  if (candidates.length === 0) return
  const index = Math.min(Math.max(mentionActiveIndex.value, 0), candidates.length - 1)
  insertMention(candidates[index])
}

function onKeydown(event: KeyboardEvent): void {
  if (isImeCompositionKey(event, inputComposing.value)) return
  // 原生选区事件可能尚未派发：每次按键先校验，尤其不能让 Enter 使用旧候选。
  syncMentionQuery()
  if (event.key === '@' && isGroup.value && canSend.value && mentionMembers.value.length > 0) {
    pendingMentionAt.value = inputSelectionRange().start
    mentionQuery.value = ''
    mentionActiveIndex.value = 0
    showMentionPicker.value = true
    return
  }
  if (showMentionPicker.value) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (mentionCandidates.value.length > 0) {
        event.preventDefault()
        moveMentionActive(event.key === 'ArrowDown' ? 1 : -1)
      }
      return
    }
    if (event.key === 'Enter' && mentionCandidates.value.length > 0) {
      event.preventDefault()
      confirmMention()
      return
    }
  }
  if (event.key !== 'Enter') return
  const modified = event.ctrlKey || event.metaKey
  const mode = settings.value?.sendKey ?? 'enter'
  if ((mode === 'enter' && !modified) || (mode === 'ctrlEnter' && modified)) {
    event.preventDefault()
    void send()
    return
  }
  if (mode === 'enter' && modified) {
    event.preventDefault()
    insertNewline()
    return
  }
  if (mode === 'ctrlEnter' && !modified && props.win7ImeCompat) {
    event.preventDefault()
    insertNewline()
  }
}

function onInputCompositionStart(): void {
  inputComposing.value = true
}

function onInputCompositionEnd(): void {
  inputComposing.value = false
}

function insertMention(nodeId: string): void {
  if (inputComposing.value) return
  syncMentionQuery()
  if (!showMentionPicker.value || !mentionCandidates.value.includes(nodeId)) return
  const name = mentionLabel(nodeId)
  const at = pendingMentionAt.value ?? draft.value.length
  // 光标在查询串中间时替换整个令牌，保留其后的空白与正文。
  const end = at + 1 + (draft.value.slice(at + 1).match(/^\S*/)?.[0].length ?? 0)
  draft.value = `${draft.value.slice(0, at)}@${name} ${draft.value.slice(end)}`
  mentionIds.value = [...new Set([...mentionIds.value, nodeId])]
  closeMentionPicker()
  void nextTick(() => {
    const pos = at + name.length + 2
    focusInput()
    setInputSelection(pos)
  })
}

function canCopyMessage(msg: MessageView): boolean {
  return msg.kind === 'text' && msg.status !== 'recalled'
}

function isRecallableMediaKind(msg: MessageView): boolean {
  return msg.kind === 'image' || msg.kind === 'file'
}

function messageTransferIds(msg: MessageView): string[] {
  const ref = msg.fileRef
  if (!ref) return []
  return ref.transferIds && ref.transferIds.length > 0 ? ref.transferIds : [ref.transferId]
}

function messageTransfers(msg: MessageView): TransferView[] {
  return messageTransferIds(msg)
    .map((id) => transfersStore.byId[id])
    .filter((item): item is TransferView => !!item)
}

function peerSupportsMediaRecall(peerId: string): boolean {
  return (peersStore.byId(peerId)?.caps ?? []).includes(CAPS.mediaRecall)
}

function mediaPeersSupportRecall(msg: MessageView): boolean {
  const transfers = messageTransfers(msg)
  if (transfers.length > 0) {
    return transfers.every((transfer) => peerSupportsMediaRecall(transfer.peerId))
  }
  if (msg.convId.startsWith('single:')) return peerSupportsMediaRecall(msg.convId.slice(7))
  return false
}

function mediaRecallDisabledReason(msg: MessageView): string {
  if (!isRecallableMediaKind(msg)) return ''
  if (!mediaPeersSupportRecall(msg)) return tr('不可用')
  if (msg.kind !== 'file') return ''
  const transfers = messageTransfers(msg)
  if (transfers.length === 0) return tr('不可用')
  if (transfers.some((transfer) => transfer.status === 'done')) {
    return msg.convId.startsWith('group:') ? tr('部分已接收') : tr('已接收')
  }
  return ''
}

function canRecallMessageAt(msg: MessageView, nowTs: number): boolean {
  if (!isRecallableKind(msg)) return false
  return canRecallAt(nowTs, msg.ts, RECALL_WINDOW_MS, mediaRecallDisabledReason(msg))
}

function canRecallMessage(msg: MessageView): boolean {
  return canRecallMessageAt(msg, Date.now())
}

/** 撤回项是否出现在右键菜单（不含时间判断）：超时也显示，变灰提示"超时"（决议 #63） */
function isRecallableKind(msg: MessageView): boolean {
  return (
    msg.isMine &&
    (msg.kind === 'text' || msg.kind === 'pk' || isRecallableMediaKind(msg)) &&
    msg.status !== 'recalled'
  )
}

// 撤回倒计时时间源（决议 #63/#188/#251）：仅在通用菜单打开期间驱动右侧 mm:ss 实时递减
const recallMenuNowTs = ref(Date.now())
let recallCountdownTimer: ReturnType<typeof setInterval> | null = null

function startRecallCountdownTimer(): void {
  if (recallCountdownTimer) return
  recallMenuNowTs.value = Date.now()
  recallCountdownTimer = setInterval(() => (recallMenuNowTs.value = Date.now()), 500)
}

function stopRecallCountdownTimer(): void {
  if (!recallCountdownTimer) return
  clearInterval(recallCountdownTimer)
  recallCountdownTimer = null
}

function recallRemainingFor(msg: MessageView, nowTs = recallMenuNowTs.value): number {
  return recallRemainingMs(nowTs, msg.ts, RECALL_WINDOW_MS)
}

function recallButtonMetaFor(msg: MessageView, nowTs = recallMenuNowTs.value): string {
  return formatRecallMenuMeta(recallRemainingFor(msg, nowTs), mediaRecallDisabledReason(msg))
}
const recallButtonMeta = computed(() => {
  const msg = msgMenu.value?.msg
  return msg ? recallButtonMetaFor(msg) : ''
})
const recallButtonDisabled = computed(() => {
  const msg = msgMenu.value?.msg
  return !msg || !canRecallMessageAt(msg, recallMenuNowTs.value)
})
const recallButtonUrgent = computed(() => {
  const msg = msgMenu.value?.msg
  if (!msg) return false
  return isRecallMenuUrgent(recallRemainingFor(msg), mediaRecallDisabledReason(msg))
})

watch(msgMenu, (menu) => {
  if (menu) startRecallCountdownTimer()
  else stopRecallCountdownTimer()
})

function canForwardMessage(msg: MessageView): boolean {
  return msg.status !== 'recalled' && msg.kind !== 'system' && msg.kind !== 'pk'
}

function canQuoteMessage(msg: MessageView): boolean {
  return msg.kind === 'text' && msg.status !== 'recalled'
}

function quoteSelectedMessage(): void {
  const msg = msgMenu.value?.msg
  msgMenu.value = null
  if (!msg || !canQuoteMessage(msg)) return
  replyToId.value = String(msg.id)
}

function canConvertToTask(msg: MessageView): boolean {
  return msg.status !== 'recalled' && msg.kind !== 'system'
}

function isFavoriteMessage(msg: MessageView): boolean {
  return favoriteIds.value.has(msg.id)
}

function canFavoriteMessage(msg: MessageView): boolean {
  return msg.status !== 'recalled' && msg.kind !== 'system'
}

async function toggleFavoriteMessage(): Promise<void> {
  const msg = msgMenu.value?.msg
  msgMenu.value = null
  if (!msg || !canFavoriteMessage(msg)) return
  const next = await window.pantry.toggleMessageFavorite(msg.id)
  const ids = new Set(favoriteIds.value)
  if (next) ids.add(msg.id)
  else ids.delete(msg.id)
  favoriteIds.value = ids
  if (favoritesOpen.value) await loadFavorites()
}

async function loadFavorites(): Promise<void> {
  favoritesLoading.value = true
  try {
    favorites.value = await window.pantry.listFavoriteMessages()
    favoriteIds.value = new Set(favorites.value.map((msg) => msg.id))
  } finally {
    favoritesLoading.value = false
  }
}

async function openFavorites(): Promise<void> {
  favoritesOpen.value = true
  await loadFavorites()
}

async function jumpToFavorite(msg: MessageView): Promise<void> {
  favoritesOpen.value = false
  await chatStore.jumpToMessageById(msg.id)
}

function favoriteConvName(msg: MessageView): string {
  const conv = chatStore.convs.find((item) => item.id === msg.convId)
  if (!conv) return tr('会话')
  return conv.type === 'group' ? groupsStore.nameOf(conv.peerId) : peersStore.nameOf(conv.peerId)
}

function favoritePreview(msg: MessageView): string {
  if (msg.kind === 'text') return msg.text
  if (msg.kind === 'file') return msg.text
  if (msg.kind === 'image') return tr('[图片]')
  if (msg.kind === 'sticker') return tr('[表情]')
  if (msg.kind === 'pk') return msg.text
  return msg.text || tr('[消息]')
}

function messageMenuItemCount(msg: MessageView): number {
  return (
    Number(canCopyMessage(msg)) +
    Number(canForwardMessage(msg)) +
    Number(isRecallableKind(msg)) +
    Number(canQuoteMessage(msg) && isGroup.value) +
    Number(canConvertToTask(msg)) +
    Number(canFavoriteMessage(msg))
  )
}

function clampMenuPosition(
  event: MouseEvent,
  width: number,
  height: number
): { x: number; y: number } {
  const maxX = Math.max(MENU_MARGIN, window.innerWidth - width - MENU_MARGIN)
  const maxY = Math.max(MENU_MARGIN, window.innerHeight - height - MENU_MARGIN)
  return {
    x: Math.max(MENU_MARGIN, Math.min(event.clientX, maxX)),
    y: Math.max(MENU_MARGIN, Math.min(event.clientY, maxY))
  }
}

function openMessageMenu(event: MouseEvent, msg: MessageView): void {
  const itemCount = messageMenuItemCount(msg)
  if (itemCount === 0) return
  const pos = clampMenuPosition(
    event,
    MSG_MENU_WIDTH,
    itemCount * MSG_MENU_ITEM_HEIGHT + MSG_MENU_PADDING
  )
  msgMenu.value = { ...pos, msg }
}

// ---------- 消息稍后提醒（决议 #325） ----------
function canRemindMessage(msg: MessageView): boolean {
  return msg.status !== 'recalled' && msg.kind === 'text' &&
    Boolean(msg.text.trim())
}
function nextMorning9(): number {
  const t = new Date()
  t.setDate(t.getDate() + 1)
  t.setHours(9, 0, 0, 0)
  return t.getTime()
}
async function remindSelected(remindAt: number): Promise<void> {
  const msg = msgMenu.value?.msg
  msgMenu.value = null
  if (!msg || !canRemindMessage(msg)) return
  const preview = `${senderName(msg)}：${msg.text}`.slice(0, 120)
  try {
    await window.pantry.addReminder({ msgId: msg.id, convId: msg.convId, remindAt, preview })
    setNudgeFeedback(tr('已设置提醒'), 'ok')
  } catch {
    setNudgeFeedback(tr('设置失败，请稍后再试'), 'warn')
  }
}

function convertSelectedToTask(): void {
  const msg = msgMenu.value?.msg
  msgMenu.value = null
  if (!msg || !canConvertToTask(msg)) return
  taskFromMsg.value = msg
}

function onTaskCreated(title: string): void {
  taskFromMsg.value = null
  setNudgeFeedback(tr('任务已创建：{0}', { 0: title }), 'ok')
}

async function copySelectedMessage(): Promise<void> {
  const msg = msgMenu.value?.msg
  msgMenu.value = null
  if (!msg || !canCopyMessage(msg)) return
  try {
    await navigator.clipboard.writeText(msg.text)
  } catch {
    // 浏览器剪贴板不可用时静默失败；不影响撤回等核心流程。
  }
}

async function recallSelectedMessage(): Promise<void> {
  const msg = msgMenu.value?.msg
  if (msg) await recallMessage(msg)
}

async function recallMessage(msg: MessageView): Promise<void> {
  msgMenu.value = null
  if (!canRecallMessage(msg)) return
  await chatStore.recall(msg.id)
}

function forwardSelectedMessage(): void {
  const msg = msgMenu.value?.msg
  msgMenu.value = null
  if (!msg || !canForwardMessage(msg)) return
  forwardMsg.value = msg
}

async function jumpToReplyTarget(msgId: string): Promise<void> {
  await chatStore.jumpToMessageById(msgId)
}

function isImagePath(path: string): boolean {
  const lower = path.toLowerCase()
  return IMAGE_FILE_EXTENSIONS.some((ext) => lower.endsWith(ext))
}

async function grantLocalFilePaths(paths: string[]): Promise<string[]> {
  const unique = Array.from(new Set(paths.filter((p) => p.length > 0)))
  if (unique.length === 0) return []
  return window.pantry.grantFilePaths(unique)
}

async function sendImage(): Promise<void> {
  if (!canSendMedia.value) return
  const paths = await window.pantry.pickImages()
  if (!paths) return
  for (const path of paths) await chatStore.sendImagePath(path)
}

interface ClipboardImagePayload {
  bytes: ArrayBuffer
  ext: string
}

// 闪电入口：1:1 优先走 LAN 直传，失败 / 离线 / 群聊回退既有消息通道
const FAST_PROBE_TIMEOUT_MS = 2000
const FAST_DEFAULT_PORT = 53318

/** 1.11.15 起才有 lansend；更老的节点不必白等探测超时。 */
function supportsFastVersion(version: string): boolean {
  const [major = 0, minor = 0, patch = 0] = version.split('.').map((part) => Number(part))
  return major > 1 || (major === 1 && (minor > 11 || (minor === 11 && patch >= 15)))
}

function showAttachHint(text: string): void {
  attachHint.value = text
  if (attachHintTimer) clearTimeout(attachHintTimer)
  attachHintTimer = setTimeout(() => {
    attachHint.value = ''
    attachHintTimer = null
  }, 5000)
}

function onFastTransferUpdate(view: TransferView): void {
  if (view.transport !== 'fast' || view.direction !== 'out') return
  const pending = fastFallbacks.get(view.transferId)
  if (!pending) return
  if (view.status === 'done' || view.status === 'canceled' || view.status === 'declined' || view.status === 'expired') {
    fastFallbacks.delete(view.transferId)
    return
  }
  if (view.status !== 'failed') return
  fastFallbacks.delete(view.transferId)
  // 对方明确拒绝时不自动改发普通文件；连接/握手类失败则补一次普通传输。
  if (/declin|cancel/i.test(view.fastError ?? '')) return
  showAttachHint(tr('高速传输失败，已自动改用普通传输'))
  void (async () => {
    const granted = await grantLocalFilePaths(pending.paths)
    if (granted.length > 0) await window.pantry.offerFiles(pending.peerId, granted)
  })().catch(() => undefined)
}

function toggleAttachMenu(): void {
  if (!canSendMedia.value) return
  attachMenuOpen.value = !attachMenuOpen.value
}

function closeAttachMenu(): void {
  attachMenuOpen.value = false
}

function onAttachImage(): void {
  closeAttachMenu()
  void sendImage()
}

async function sendViaLightning(directory: boolean): Promise<void> {
  closeAttachMenu()
  if (!canSendMedia.value) return
  const paths = await window.pantry.pickFiles(directory)
  if (!paths || paths.length === 0) return
  const target = isGroup.value ? null : peer.value
  if (target && target.online && target.ip) {
    try {
      const state = await window.pantry.fastState()
      const targetPort = target.fastPort ?? (supportsFastVersion(target.ver) ? FAST_DEFAULT_PORT : 0)
      if (state.enabled && targetPort === 0) {
        showAttachHint(tr('对方版本不支持高速传输，已使用普通传输'))
      }
      if (state.enabled && targetPort > 0) {
        let timer: ReturnType<typeof setTimeout> | undefined
        const fastPeer = await Promise.race([
          window.pantry.fastProbe(target.ip, targetPort).catch(() => null),
          new Promise<null>((resolve) => {
            timer = setTimeout(() => resolve(null), FAST_PROBE_TIMEOUT_MS)
          })
        ])
        if (timer) clearTimeout(timer)
        // 未广播 fastPort 时按默认端口探测，必须确认昵称一致，避免把文件
        // 发给同一台机器上另一个 lansend 实例。
        if (fastPeer && (target.fastPort || fastPeer.nick === target.nick)) {
          const granted = await grantLocalFilePaths(paths)
          if (granted.length > 0) {
            const transferId = await window.pantry.fastSend(fastPeer.nodeId, granted)
            // 直传已接管；若握手/连接失败，监听 transferUpdated 回退一次普通传输。
            if (transferId) {
              fastFallbacks.set(transferId, { peerId: target.nodeId, paths: [...paths] })
              return
            }
          }
        }
      }
    } catch {
      // 探测 / 接收端不可用：静默回退，保证文件仍能发出
    }
  }
  await chatStore.sendFilePaths(paths)
}

function imageExtFromMime(type: string): string {
  if (type === 'image/jpeg') return '.jpg'
  if (type === 'image/webp') return '.webp'
  if (type === 'image/gif') return '.gif'
  return '.png'
}

async function readClipboardImageItem(data: DataTransfer): Promise<ClipboardImagePayload | null> {
  for (const item of Array.from(data.items)) {
    if (!item.type.startsWith('image/')) continue
    const file = item.getAsFile()
    if (!file) continue
    return { bytes: await file.arrayBuffer(), ext: imageExtFromMime(item.type) }
  }
  return null
}

function parseTableRows(text: string): string[][] {
  return normalizeClipboardText(text)
    .split('\n')
    .filter((line) => line.length > 0)
    .map((line) => line.split('\t'))
}

async function renderTableTextImageBytes(text: string): Promise<ArrayBuffer | null> {
  const rows = parseTableRows(text)
  if (rows.length === 0) return null
  const colCount = Math.max(...rows.map((row) => row.length))
  if (colCount === 0) return null

  const measureCanvas = document.createElement('canvas')
  const measureCtx = measureCanvas.getContext('2d')
  if (!measureCtx) return null
  measureCtx.font =
    '14px -apple-system, BlinkMacSystemFont, "Segoe UI", "Microsoft YaHei", sans-serif'
  const widths = Array.from({ length: colCount }, (_, col) => {
    const measured = rows.reduce((max, row) => {
      const text = row[col] ?? ''
      return Math.max(max, Math.ceil(measureCtx.measureText(text).width))
    }, 0)
    return Math.max(
      TABLE_RENDER_MIN_COL_WIDTH,
      Math.min(TABLE_RENDER_MAX_COL_WIDTH, measured + TABLE_RENDER_PAD_X * 2)
    )
  })
  const width = widths.reduce((sum, value) => sum + value, 0) + 1
  const height = rows.length * TABLE_RENDER_ROW_HEIGHT + 1
  if (width <= 1 || height <= 1 || width > 12000 || height > 12000) return null

  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, width, height)
  ctx.strokeStyle = '#E5E9F0'
  ctx.lineWidth = 1
  ctx.font = measureCtx.font
  ctx.textBaseline = 'middle'
  ctx.fillStyle = '#293241'

  let y = 0
  for (const row of rows) {
    let x = 0
    for (let col = 0; col < colCount; col++) {
      const cellWidth = widths[col]
      ctx.strokeRect(x + 0.5, y + 0.5, cellWidth, TABLE_RENDER_ROW_HEIGHT)
      const text = row[col] ?? ''
      ctx.save()
      ctx.beginPath()
      ctx.rect(x + TABLE_RENDER_PAD_X, y + 1, cellWidth - TABLE_RENDER_PAD_X * 2, TABLE_RENDER_ROW_HEIGHT - 2)
      ctx.clip()
      ctx.fillText(text, x + TABLE_RENDER_PAD_X, y + TABLE_RENDER_ROW_HEIGHT / 2 + 0.5)
      ctx.restore()
      x += cellWidth
    }
    y += TABLE_RENDER_ROW_HEIGHT
  }

  return new Promise((resolve) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        resolve(null)
        return
      }
      blob.arrayBuffer().then(resolve, () => resolve(null))
    }, 'image/png')
  })
}

function clearTablePasteHint(): void {
  tablePasteHint.value = null
  tablePastePayload = null
  if (tablePasteHintTimer) {
    clearTimeout(tablePasteHintTimer)
    tablePasteHintTimer = null
  }
}

/**
 * 表格粘贴只插入原文并给出「发送为图片」入口（决议 #270）。
 * 旧行为是命中即直接发图片：没有预览也没有逃生口，一次误判等于误发消息（Issue #19）。
 */
async function prepareTablePaste(data: DataTransfer, meta: ClipboardTableText): Promise<void> {
  const plainText = normalizeClipboardText(data.getData('text/plain'))
  const rawText = plainText.includes('\t') ? plainText : meta.tableText
  // DataTransfer 出了本次事件即失效，剪贴板现成图片项必须此刻取走
  const imageItem = await readClipboardImageItem(data)
  const start = insertTextAtCursor(rawText)
  tablePastePayload = {
    rawText,
    meta,
    imageBytes: imageItem?.bytes ?? null,
    imageExt: imageItem?.ext ?? '.png'
  }
  tablePasteHint.value = { start, text: rawText, draft: draft.value, oversize: overLimit.value }
  if (tablePasteHintTimer) clearTimeout(tablePasteHintTimer)
  // 超限草稿本来就发不出去，提示条再自动消失就等于把唯一出路也关掉
  tablePasteHintTimer = overLimit.value
    ? null
    : setTimeout(() => {
        tablePasteHintTimer = null
        clearTablePasteHint()
      }, TABLE_PASTE_HINT_MS)
}

async function sendTablePasteImage(): Promise<void> {
  const hint = tablePasteHint.value
  const payload = tablePastePayload
  if (!hint || !payload || !canSendMedia.value) return
  const bytes = payload.imageBytes ?? (await renderTableTextImageBytes(payload.rawText))
  if (!bytes) {
    // 渲染失败就只收起提示条，文本仍留在草稿里，不丢内容
    clearTablePasteHint()
    return
  }
  draft.value = draftWithoutTablePaste(hint)
  clearTablePasteHint()
  void nextTick(focusInput)
  await chatStore.sendImageBytes(tr('粘贴表格{0}', { 0: payload.imageExt }), bytes, payload.meta)
}

/** Ctrl+V 只加入本地附件草稿；普通文本与表格保留原有优先级。 */
async function onPaste(event: ClipboardEvent): Promise<void> {
  if (!canSend.value) return
  const data = event.clipboardData
  // 任何 await 前同步标记，避免原生剪贴板兜底重复入队（#207）。
  markClipboardPasteHandled()
  if (data) {
    const files = Array.from(data.files)
    const localFiles = files.filter(file => (file as File & { path?: string }).path)
    if (localFiles.length) {
      event.preventDefault()
      for (const file of files) {
        const path = (file as File & { path?: string }).path || ''
        if (path || file.type.startsWith('image/')) attachments.add(file, file.name, path)
      }
      return
    }
    const tableText = readClipboardTableText(data)
    if (tableText) {
      event.preventDefault()
      await prepareTablePaste(data, tableText)
      return
    }
    // 富文本中的附带位图不替代正文（已有 emoji/表格粘贴约定）。
    if (hasClipboardText(data)) return
    const images = files.filter(file => file.type.startsWith('image/'))
    if (images.length) {
      event.preventDefault()
      for (const file of images) attachments.add(file, file.name || tr('粘贴图片{0}', { 0: imageExtFromMime(file.type) }))
      return
    }
  }
  await sendClipboardImageFallback(event)
}

function onDragOver(event: DragEvent): void {
  event.preventDefault()
  if (canSendMedia.value) dragging.value = true
}

function onDragLeave(event: DragEvent): void {
  const current = event.currentTarget
  const related = event.relatedTarget
  if (current instanceof Node && related instanceof Node && current.contains(related)) return
  dragging.value = false
}

async function onDrop(event: DragEvent): Promise<void> {
  event.preventDefault()
  dragging.value = false
  if (!canSendMedia.value || !event.dataTransfer) return
  const paths: string[] = []
  for (const file of Array.from(event.dataTransfer.files)) {
    const p = (file as File & { path?: string }).path
    if (p) paths.push(p)
  }
  if (paths.length === 0) return
  const granted = await grantLocalFilePaths(paths)
  if (granted.length === 0) return
  // 单张图片拖入 → 按图片消息发；其余按文件
  if (granted.length === 1 && isImagePath(granted[0])) {
    await chatStore.sendImagePath(granted[0])
  } else {
    await chatStore.sendFilePaths(granted)
  }
}
</script>

<template>
  <div
    class="chat"
    @click="onChatClick"
    @dragover="onDragOver"
    @dragleave="onDragLeave"
    @drop="onDrop"
  >
    <ScreenRequestDialog v-if="screenConfirmation" :name="screenConfirmation.name" :ip="screenConfirmation.ip"
      :busy="screenRequestBusy" @close="screenConfirmation = null" @confirm="sendScreenRequest(screenConfirmation.nodeId)" />
    <ForwardDialog v-if="forwardMsg" :msg="forwardMsg" @close="forwardMsg = null" />
    <div
      v-if="showHistorySearch"
      class="history-overlay"
      @mousedown.self="closeHistorySearch"
      @keydown.esc.stop="closeHistorySearch"
    >
      <section
        class="history-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="history-search-title"
        @mousedown.stop
      >
        <header class="history-dialog-head">
          <span class="history-title-block">
            <span id="history-search-title" class="history-title">{{ tr('搜索聊天记录') }}</span>
            <span class="history-subtitle">{{ peerName }}</span>
          </span>
          <button type="button" class="history-close" :aria-label="tr('关闭搜索')" @click="closeHistorySearch">
            <PantryIcon name="x" :size="16" />
          </button>
        </header>
        <div class="history-dialog-body">
          <aside class="history-sidebar">
            <label class="history-field">
              <span>{{ tr('关键词') }}</span>
              <input
                ref="historySearchInput"
                v-model="historyQuery"
                class="history-input"
                maxlength="128"
                :placeholder="tr('搜索当前会话')"
              />
            </label>
            <div class="history-field">
              <span>{{ tr('类型') }}</span>
              <div class="history-segments">
                <button
                  type="button"
                  :class="{ selected: historyKind === 'all' }"
                  @click="historyKind = 'all'"
                >{{ tr('全部') }}</button>
                <button
                  type="button"
                  :class="{ selected: historyKind === 'image' }"
                  @click="historyKind = 'image'"
                >{{ tr('图片') }}</button>
                <button
                  type="button"
                  :class="{ selected: historyKind === 'file' }"
                  @click="historyKind = 'file'"
                >{{ tr('文件') }}</button>
              </div>
            </div>
            <div class="history-field">
              <span class="history-field-head">
                <span>{{ tr('日期') }}</span>
                <button
                  v-if="historyFrom || historyTo"
                  type="button"
                  class="history-date-clear"
                  @click="clearHistoryDateRange"
                >{{ tr('清除') }}</button>
              </span>
              <span class="history-range-label">{{ historyDateRangeLabel }}</span>
              <div class="history-calendar">
                <div class="history-calendar-head">
                  <button type="button" :aria-label="tr('上个月')" @click="moveHistoryMonth(-1)">
                    <PantryIcon name="chevron-left" :size="14" />
                  </button>
                  <span>{{ historyCalendarTitle }}</span>
                  <button type="button" :aria-label="tr('下个月')" @click="moveHistoryMonth(1)">
                    <PantryIcon name="chevron-right" :size="14" />
                  </button>
                </div>
                <div class="history-weekdays">
                  <span v-for="day in HISTORY_WEEKDAYS" :key="day">{{ day }}</span>
                </div>
                <div class="history-calendar-grid">
                  <button
                    v-for="day in historyCalendarDays"
                    :key="day.key"
                    type="button"
                    class="history-day"
                    :class="{
                      out: !day.inMonth,
                      today: day.isToday,
                      'in-range': day.inRange,
                      'range-edge': day.isStart || day.isEnd
                    }"
                    @click="pickHistoryDate(day.key)"
                  >
                    {{ day.label }}
                  </button>
                </div>
              </div>
            </div>
            <button type="button" class="history-clear" @click="clearHistorySearch">{{ tr('清空筛选') }}</button>
          </aside>
          <main class="history-results-panel">
            <div class="history-results-head">
              <span>{{ tr('结果') }}</span>
              <span>{{ historyResultMeta }}</span>
            </div>
            <div class="history-results">
              <div v-if="historySearching" class="history-empty">{{ tr('搜索中...') }}</div>
              <div v-else-if="historyHits.length === 0" class="history-empty">{{ tr('没有找到相关记录') }}</div>
              <template v-else>
                <button
                  v-for="hit in historyHits"
                  :key="hit.msgId"
                  type="button"
                  class="history-hit"
                  :class="`history-hit-${hit.kind}`"
                  @click="onHistoryHitClick(hit)"
                  @dblclick="onHistoryHitDblClick(hit)"
                >
                  <span v-if="hit.kind !== 'text'" class="history-hit-media">
                    <img
                      v-if="historyImageTransferId(hit)"
                      v-cached-image="{ transferId: historyImageTransferId(hit) }"
                      class="history-thumb"
                      :alt="tr('[图片]')"
                      loading="lazy"
                      decoding="async"
                      @error="markHistoryImageBroken(hit, $event)"
                    />
                    <span v-else class="history-kind-icon">
                      <PantryIcon :name="historyIcon(hit)" :size="20" />
                    </span>
                  </span>
                  <span class="history-hit-copy">
                    <span v-if="hit.kind === 'file'" class="history-hit-title">{{ hit.title }}</span>
                    <span v-else-if="hit.kind === 'text'" class="history-hit-snippet">
                      <template
                        v-for="(seg, segIdx) in splitEmojiText(hit.snippet)"
                        :key="segIdx"
                      >
                        <CompatEmoji v-if="seg.emoji" :emoji="seg.text" />
                        <span v-else>{{ seg.text }}</span>
                      </template>
                    </span>
                    <span class="history-hit-meta">{{ historySecondary(hit) }}</span>
                  </span>
                </button>
              </template>
            </div>
          </main>
        </div>
      </section>
    </div>
    <div v-if="dragging" class="drop-mask">{{ tr('松手发送给 {0}', { 0: peerName }) }}</div>
    <header class="head">
      <div v-if="!isGroup && peer" ref="peerProfileScope" class="peer-profile-scope">
        <button
          class="title-button"
          :class="{ active: showPeerProfile }"
          type="button"
          :aria-label="tr('查看对方资料')"
          @click.stop="togglePeerProfile"
          @contextmenu.prevent.stop="openNudgeMenu"
        >
          <AvatarMark
            class="head-avatar"
            :avatar="peer.avatar"
            :avatar-hash="peer.avatarHash"
            :name="peerName"
            :presence="peerAway ? 'away' : peerOnline ? 'online' : 'offline'"
          />
          <span class="title-text">
            <span class="title">{{ peerName }}</span>
            <span class="subtitle">
              <PresenceIcon
                class="state-icon"
                :class="peerStatusTone"
                :status="peerStatus"
                :size="13"
              />
              <span class="state-word" :class="peerStatusTone">{{ peerStatusLabel }}</span>
              <template v-if="peerIp"> · {{ peerIp }}</template>
            </span>
          </span>
        </button>
        <section
          v-if="showPeerProfile"
          class="peer-profile-popover"
          role="dialog"
          :aria-label="tr('对方详细信息')"
          @click.stop
          @keydown.esc.stop="closePeerProfile"
        >
          <header class="peer-profile-head">
            <AvatarMark
              class="profile-avatar"
              :avatar="peer.avatar"
              :avatar-hash="peer.avatarHash"
              :name="peer.remark || peer.nick"
              :offline="!peer.online"
              @contextmenu.prevent.stop="openNudgeMenu"
            />
            <span class="profile-title">
              <strong>{{ peer.remark || peer.nick }}</strong>
              <small v-if="peer.remark">{{ tr('昵称：{0}', { 0: peer.nick }) }}</small>
              <span class="profile-status" :class="peerStatusTone">
                <PresenceIcon
                  class="profile-status-icon"
                  :class="peerStatusTone"
                  :status="peerStatus"
                  :size="13"
                />
                {{ peerStatusLabel }}
              </span>
            </span>
          </header>
          <div class="profile-rows">
            <div class="profile-row"><span>{{ tr('组织') }}</span><strong>{{ peerOrgPath(peer) }}</strong></div>
            <div class="profile-row"><span>IP</span><strong>{{ peer.ip || tr('未知') }}</strong></div>
            <div class="profile-row"><span>{{ tr('主机') }}</span><strong>{{ peer.host || tr('未知') }}</strong></div>
            <div class="profile-row">
              <span>{{ tr('平台') }}</span><strong>{{ peerPlatformLabel(peer.platform) }}</strong>
            </div>
            <div class="profile-row">
              <span>{{ tr('最近') }}</span><strong>{{ peerLastSeenLabel(peer) }}</strong>
            </div>
          </div>
          <label class="profile-remark">
            <span>{{ tr('备注') }}</span>
            <input
              v-model="peerProfileRemark"
              maxlength="32"
              :placeholder="tr('仅自己可见')"
              @keydown.enter="savePeerProfileRemark"
            />
          </label>
          <div class="profile-external">
            <span class="profile-external-title">{{ tr('同步到外部聊天') }}</span>
            <label class="profile-remark">
              <span>{{ tr('微信名称') }}</span>
              <input
                ref="wechatExternalInput"
                v-model="peerExternalWechat"
                maxlength="80"
                :placeholder="tr('微信聊天标题里的名字')"
                @blur="persistPeerExternalNames"
                @keydown.enter="savePeerProfileRemark"
              />
            </label>
            <label class="profile-remark">
              <span>{{ tr('钉钉名称') }}</span>
              <input
                ref="dingtalkExternalInput"
                v-model="peerExternalDingtalk"
                maxlength="80"
                :placeholder="tr('钉钉聊天标题里的名字')"
                @blur="persistPeerExternalNames"
                @keydown.enter="savePeerProfileRemark"
              />
            </label>
            <p class="profile-external-hint">
              {{ tr('留空表示不同步；发送前会校验聊天标题包含这里填写的名字。') }}
            </p>
          </div>
          <div class="profile-actions">
            <span class="profile-save-state">{{ peerProfileSaved ? tr('已保存') : '' }}</span>
            <button
              type="button"
              class="profile-save"
              :disabled="peerProfileSaving"
              @click="savePeerProfileRemark"
            >
              {{ peerProfileSaving ? tr('保存中') : tr('保存') }}
            </button>
          </div>
        </section>
      </div>
      <template v-else>
        <GroupAvatar
          class="group-head-avatar"
          :avatar-hash="group?.avatarHash"
          :icon-size="26"
        />
        <span class="title-block">
          <span class="title">{{ peerName }}</span>
        </span>
      </template>
      <span v-if="isGroup" class="state">{{ tr('{0} 人', { 0: group?.members.length ?? 0 }) }}</span>
      <span class="head-spacer"></span>
      <button v-if="!isGroup && peer?.caps.includes(CAPS.remoteView)" class="head-btn"
        :disabled="!!screenDisabledReason || screenRequestBusy" :title="screenDisabledReason || tr('分享我的屏幕')" :aria-label="screenDisabledReason || tr('分享我的屏幕')"
        @click="offerScreen"><PantryIcon name="external" :size="22" /></button>
      <button v-if="!isGroup && peer?.caps.includes(CAPS.remoteView)" class="head-btn"
        :disabled="!!screenDisabledReason" :title="screenDisabledReason || tr('查看屏幕')" :aria-label="screenDisabledReason || tr('查看屏幕')"
        @click="requestScreen"><PantryIcon name="screen" :size="24" /></button>
      <button
        v-if="!isGroup"
        class="head-btn"
        :class="{ disabled: !!cabinetDisabledReason }"
        :title="cabinetTitle"
        :aria-disabled="!!cabinetDisabledReason"
        @click="toggleCabinet"
      >
        <PantryIcon name="folder" :size="26" />
      </button>
      <button v-if="isGroup" class="head-btn" :title="tr('成员')" @click="showMembers = !showMembers">
        <PantryIcon name="users" :size="17" />
      </button>
    </header>

    <p v-if="screenFeedback" class="screen-status" role="status">{{ screenFeedback }}</p>

    <!-- 双人角斗场：浮在聊天区上方，保留消息可见；只对当前会话的对端显示 -->
    <DuelArena
      v-if="!isGroup && activeDuel && peer"
      :view="activeDuel"
      :peer="peer"
      @act="onDuelAct"
      @respond="onDuelRespond"
      @close="closeDuel"
    />

    <!-- 对方的文件柜（决议 #273）：与群信息面板同一形态，覆盖右侧一整列 -->
    <FileCabinetPanel
      v-if="!isGroup && showCabinet && peer"
      :peer-id="peer.nodeId"
      :peer-name="peerName"
      @close="showCabinet = false"
    />

    <!-- 群信息面板（决议 #67）：绝对定位覆盖右侧一整列，不挤压消息 -->
    <GroupPanel
      v-if="isGroup && showMembers && group"
      :group="group"
      :self-id="chatStore.selfId"
      @close="showMembers = false"
    />

    <div class="body-wrap">
      <div ref="scrollArea" class="msgs" @scroll="onScroll" @contextmenu.prevent="openTranscriptMenu">
      <div ref="msgsContent" class="msgs-content">
      <div v-if="loadingEarlier" class="sep">{{ tr('加载更早的消息…') }}</div>
      <MessageRow
        v-for="(msg, i) in chatStore.activeMessages"
        :key="msg.id"
        :msg="msg"
        :prev-ts="i === 0 ? null : chatStore.activeMessages[i - 1].ts"
        :is-group-conv="isGroup"
        :sender-name="senderName(msg)"
        :sender-avatar="senderAvatar(msg)"
        :sender-avatar-hash="senderAvatarHash(msg)"
        :highlighted="msg.id === chatStore.highlightId"
        :can-send-pk="canSendPk"
        :pk-disabled-reason="pkDisabledReason"
        :recall-visible="isRecallableKind(msg)"
        :recall-disabled-reason="mediaRecallDisabledReason(msg)"
        @contextmenu="openMessageMenu"
        @forward="forwardMsg = $event"
        @recall="recallMessage"
        @reply-to="jumpToReplyTarget"
        @participate-pk="sendPk"
        @resend="chatStore.resend"
        @open-chat="openGroupMemberChat"
      />
      </div>
      </div>
      <Transition name="jump-latest">
        <button
          v-if="chatStore.viewingHistory || farFromBottom"
          class="jump-latest"
          type="button"
          :title="tr('回到最新消息')"
          @click="jumpToLatest"
        >
          <PantryIcon name="chevron-down" :size="20" />
        </button>
      </Transition>
      <div
        v-if="chatStore.unreadPrompt?.convId === chatStore.activeConvId"
        class="unread-prompt"
        role="status"
      >
        <span class="unread-prompt-dot" aria-hidden="true"></span>
        <span>{{ tr('收到 {0} 条新消息', { 0: chatStore.unreadPrompt.count }) }}</span>
        <button type="button" :aria-label="tr('知道了')" @click.stop="chatStore.acknowledgeUnreadPrompt()">×</button>
      </div>
    </div>

    <div
      v-if="msgMenu"
      class="msg-menu"
      :style="{ left: `${msgMenu.x}px`, top: `${msgMenu.y}px` }"
      @click.stop
    >
      <button v-if="canCopyMessage(msgMenu.msg)" @click="copySelectedMessage">{{ tr('复制') }}</button>
      <button v-if="canForwardMessage(msgMenu.msg)" @click="forwardSelectedMessage">{{ tr('转发') }}</button>
      <button v-if="canQuoteMessage(msgMenu.msg) && isGroup && !msgMenu.msg.isMine" @click="quoteSelectedMessage">{{ tr('引用回复') }}</button>
      <button v-if="canFavoriteMessage(msgMenu.msg)" @click="toggleFavoriteMessage">
        {{ isFavoriteMessage(msgMenu.msg) ? tr('取消收藏') : tr('收藏') }}
      </button>
      <button v-if="canConvertToTask(msgMenu.msg)" @click="convertSelectedToTask">
        {{ tr('转为任务') }}
      </button>
      <button v-if="canRemindMessage(msgMenu.msg)" @click="remindSelected(60 * 60 * 1000)">
        {{ tr('1 小时后提醒我') }}
      </button>
      <button v-if="canRemindMessage(msgMenu.msg)" @click="remindSelected(nextMorning9())">
        {{ tr('明早 9:00 提醒我') }}
      </button>
      <button
        v-if="isRecallableKind(msgMenu.msg)"
        class="danger recall-action"
        :disabled="recallButtonDisabled"
        @click="recallSelectedMessage"
      >
        <span>{{ tr('撤回') }}</span>
        <span class="recall-action-meta" :class="{ 'is-urgent': recallButtonUrgent }">
          {{ recallButtonMeta }}
        </span>
      </button>
    </div>

    <div
      v-if="aiMenu"
      class="msg-menu"
      :style="{ left: `${aiMenu.x}px`, top: `${aiMenu.y}px` }"
      @click.stop
    >
      <button @click="startAiSummary">{{ tr('AI 总结今天的未读') }}</button>
    </div>

    <div
      v-if="nudgeMenu"
      class="nudge-menu"
      role="menu"
      :style="{ left: `${nudgeMenu.x}px`, top: `${nudgeMenu.y}px` }"
      @click.stop
    >
      <p class="nudge-menu-title">{{ nudgeMenuTitle }}</p>
      <button
        type="button"
        role="menuitem"
        class="nudge-menu-item"
        :disabled="!canSendInteraction"
        @click="throwNudge('plane')"
      >
        <svg class="nudge-menu-plane" viewBox="0 0 40 32" aria-hidden="true">
          <path class="menu-plane-wing" d="M3 3.5 37 16 3 28.5 9 18.5 3 16 9 13.5Z" />
          <path class="menu-plane-fold" d="M9 13.5 37 16 9 18.5 13 16Z" />
          <path class="menu-plane-crease" d="M3 3.5 13 16 3 28.5 M13 16h24" />
        </svg>
        <span class="nudge-menu-copy">
          <strong>{{ tr('纸飞机') }}</strong>
        </span>
      </button>
      <button
        type="button"
        role="menuitem"
        class="nudge-menu-item"
        :disabled="!canSendInteraction"
        @click="throwNudge('ink')"
      >
        <span class="nudge-menu-ink" aria-hidden="true"></span>
        <span class="nudge-menu-copy">
          <strong>{{ tr('墨弹') }}</strong>
        </span>
      </button>
      <button
        type="button"
        role="menuitem"
        class="nudge-menu-item"
        :disabled="!canSendStone"
        :title="stoneDisabledReason || undefined"
        @click="throwNudge('stone')"
      >
        <svg class="nudge-menu-stone" viewBox="0 0 26 18" aria-hidden="true">
          <path
            class="menu-stone-body"
            d="M3 11c1-4 5-7 10-7s9 2 10 6c.6 2.4-1.6 4-4.6 4H8c-3 0-5.6-1-5-3Z"
          />
          <path class="menu-stone-wave" d="M1 15c3 1.4 6 1.4 9 0s6-1.4 9 0 5 1 6 0" />
        </svg>
        <span class="nudge-menu-copy">
          <strong>{{ tr('打水漂') }}</strong>
        </span>
      </button>
      <p v-if="nudgeMenuHint" class="nudge-menu-hint">{{ nudgeMenuHint }}</p>
    </div>

    <Teleport to="body">
    <div v-if="aiSummary" class="ai-summary-mask" @click.self="aiSummary = null">
      <div class="ai-summary-card" role="dialog" :aria-label="tr('AI 总结')">
        <header>
          <strong>{{ tr('AI 总结今天的未读') }}</strong>
          <button type="button" class="ai-summary-close" :aria-label="tr('关闭')" @click="aiSummary = null">
            <PantryIcon name="x" :size="16" />
          </button>
        </header>
        <div v-if="aiSummary.state === 'loading'" class="ai-summary-body is-loading">
          <span>{{ tr('正在总结…') }}</span>
        </div>
        <div v-else-if="aiSummary.state === 'error'" class="ai-summary-body is-error">
          <span>{{ aiSummary.message }}</span>
        </div>
        <div v-else class="ai-summary-body">{{ aiSummary.text }}</div>
        <footer v-if="aiSummary.state === 'done'">
          <button type="button" @click="copyAiSummary">{{ tr('复制') }}</button>
          <button type="button" class="primary" @click="aiSummary = null">{{ tr('关闭') }}</button>
        </footer>
      </div>
    </div>
    </Teleport>

    <footer class="input-area">
      <!-- 桌面端在分隔线上保留拖拽热区，通过鼠标光标提示，不显示额外手柄。 -->
      <div
        class="input-resizer"
        role="separator"
        :aria-label="tr('拖动调整输入框高度')"
        :title="tr('拖动调整输入框高度')"
        @pointerdown="startInputResize"
      ></div>
      <div class="toolbar">
        <span ref="emojiScope" class="emoji-scope">
          <EmojiPanel
            v-if="showEmoji"
            :sticker-enabled="canSendMedia"
            @select="insertEmoji"
            @sticker="sendStickerById"
          />
          <span class="tool-wrap" :data-tip="tr('表情')">
            <button
              class="tool"
              type="button"
              :aria-label="tr('表情')"
              :disabled="!canSend"
              @click="showEmoji = !showEmoji"
            >
              <PantryIcon name="smile" :size="26" />
            </button>
          </span>
        </span>
        <span ref="pkScope" class="pk-scope">
          <div v-if="showPk" class="pk-popover">
            <button
              type="button"
              :disabled="!canSendPk"
              :title="canSendPk ? tr('猜拳') : pkDisabledReason"
              @click="sendPk('rps')"
            >
              <span class="pk-pop-window"><PantryIcon name="pk-rps" :size="28" /></span>
              <span>{{ tr('猜拳') }}</span>
            </button>
            <button
              type="button"
              :disabled="!canSendPk"
              :title="canSendPk ? tr('骰子') : pkDisabledReason"
              @click="sendPk('dice')"
            >
              <span class="pk-pop-window"><PantryIcon name="pk-dice" :size="28" /></span>
              <span>{{ tr('骰子') }}</span>
            </button>
            <button
              type="button"
              :disabled="!canStartDuel"
              :title="duelTitle"
              @click="startDuel"
            >
              <span class="pk-pop-window duel-window"><PantryIcon name="shield" :size="28" /></span>
              <span>{{ tr('角斗场') }}</span>
            </button>
          </div>
          <span class="tool-wrap" :data-tip="pkToolTip">
            <button
              class="tool"
              :class="{ active: showPk }"
              type="button"
              aria-label="PK"
              aria-haspopup="menu"
              :aria-expanded="showPk ? 'true' : 'false'"
              @click="showPk = !showPk"
            >
              <PantryIcon name="pk" :size="22" />
            </button>
          </span>
        </span>
        <span v-if="isGroup" class="tool-wrap" :data-tip="tr('纸飞机 / 墨弹 / 打水漂')">
          <button
            class="tool"
            type="button"
            :aria-label="tr('群互动')"
            :disabled="!canSendInteraction"
            @click.stop="openNudgeMenu"
          >
            <PantryIcon name="nudge" :size="26" />
          </button>
        </span>
        <span v-if="!isGroup" class="tool-wrap" :data-tip="nudgeToolTip">
          <button
            class="tool"
            type="button"
            :aria-label="tr('窗口震动')"
            :disabled="!canSendNudge"
            @click="performNudge()"
          >
            <PantryIcon name="nudge" :size="26" />
          </button>
        </span>
        <span class="tool-wrap" :data-tip="tr('截图')">
          <button
            class="tool"
            type="button"
            :aria-label="tr('截图（Ctrl/Cmd+Alt+A）')"
            @click="window_startCapture"
          >
            <PantryIcon name="scissors" :size="26" />
          </button>
        </span>
        <span ref="attachScope" class="attach-scope">
          <div v-if="attachMenuOpen" class="attach-menu" role="menu" :aria-label="tr('发送文件')">
            <button type="button" role="menuitem" :disabled="!canSendMedia" @click="onAttachImage">{{ tr('发送图片') }}</button>
            <button type="button" role="menuitem" :disabled="!canSendMedia" @click="sendViaLightning(false)">{{ tr('发送文件') }}</button>
            <button type="button" role="menuitem" :disabled="!canSendMedia" @click="sendViaLightning(true)">{{ tr('发送文件夹') }}</button>
          </div>
          <span class="tool-wrap" :data-tip="tr('发送文件（高速）')">
            <button
              class="tool"
              type="button"
              :aria-label="tr('发送文件（高速）')"
              aria-haspopup="menu"
              :aria-expanded="attachMenuOpen ? 'true' : 'false'"
              :disabled="!canSendMedia"
              @click.stop="toggleAttachMenu"
            >
              <PantryIcon name="zap" :size="26" />
            </button>
          </span>
        </span>
        <span v-if="isGroup && canSend && onlineGroupRecipientCount === 0" class="tool-hint">{{ tr('群成员离线，无法发送图片/文件') }}</span>
        <span v-else-if="isGroup" class="tool-hint">{{ tr('仅在线群成员可接收图片/文件') }}</span>
        <span v-else-if="!peerOnline" class="tool-hint">{{ tr('对方离线，无法发送图片/文件') }}</span>
        <span v-if="attachHint" class="tool-hint">{{ attachHint }}</span>
        <span v-if="!isGroup && peerTyping" class="typing-line" aria-live="polite">
          <span class="typing-dots" aria-hidden="true">
            <i></i><i></i><i></i>
          </span>
          {{ tr('对方正在输入…') }}
        </span>
        <span v-if="!isGroup" class="tool-wrap" :data-tip="tr('发送剪贴板内容，对方直接可粘贴')">
          <button
            class="tool"
            type="button"
            :aria-label="tr('发送剪贴板')"
            :disabled="!canSend || !peerOnline"
            @click="sendClipboardNow"
          >
            <PantryIcon name="copy" :size="26" />
          </button>
        </span>
        <span ref="aiScope" class="ai-scope">
          <div v-if="aiPolishOpen" class="ai-polish-pop" role="menu">
            <div class="ai-polish-head">{{ tr('AI 改写') }}</div>
            <button type="button" role="menuitem" :disabled="aiPolishBusy" @click="runPolish('formal')">{{ tr('更正式') }}</button>
            <button type="button" role="menuitem" :disabled="aiPolishBusy" @click="runPolish('concise')">{{ tr('更简短') }}</button>
            <button type="button" role="menuitem" :disabled="aiPolishBusy" @click="runPolish('zh2en')">{{ tr('中译英') }}</button>
            <button type="button" role="menuitem" :disabled="aiPolishBusy" @click="runPolish('en2zh')">{{ tr('英译中') }}</button>
            <div v-if="aiPolishHint" class="ai-polish-hint" aria-live="polite">
              <span>{{ aiPolishHint }}</span>
              <button
                v-if="aiPolishUndo"
                type="button"
                role="menuitem"
                @click="undoPolish"
              >{{ tr('撤销') }}</button>
            </div>
          </div>
          <span class="tool-wrap" :data-tip="tr('AI 改写：正式 / 简短 / 中英互译')">
            <button
              class="tool"
              type="button"
              :aria-label="tr('AI 改写')"
              aria-haspopup="menu"
              :aria-expanded="aiPolishOpen ? 'true' : 'false'"
              :disabled="!canSend"
              @click="aiPolishOpen = !aiPolishOpen"
            >
              <PantryIcon name="edit" :size="24" />
            </button>
          </span>
        </span>
        <span v-if="nudgeFeedback" class="nudge-feedback" :class="nudgeFeedback.kind">
          {{ nudgeFeedback.text }}
        </span>
        <span class="toolbar-spacer"></span>
        <span class="tool-wrap" :data-tip="tr('收藏的消息')">
          <button
            class="tool"
            type="button"
            :aria-label="tr('收藏的消息')"
            @click="openFavorites"
          >
            <PantryIcon name="star" :size="22" />
          </button>
        </span>
        <span class="history-search-scope">
          <span class="tool-wrap" :data-tip="tr('历史搜索')">
            <button
              class="tool"
              :class="{ active: showHistorySearch }"
              type="button"
              :aria-label="tr('历史搜索')"
              @click="toggleHistorySearch"
            >
              <PantryIcon name="search" :size="26" />
            </button>
          </span>
        </span>
      </div>
      <div v-if="inlineTransfers.length" class="inline-transfers" role="status" aria-live="polite">
        <div v-for="view in inlineTransfers" :key="view.transferId" class="inline-transfer">
          <PantryIcon :name="view.transport === 'fast' ? 'zap' : 'upload'" :size="13" />
          <span class="inline-transfer-name" :title="view.name">{{ view.name }}</span>
          <span class="inline-transfer-pct">
            {{ view.status === 'offering' ? tr('等待接收') : `${transferPercent(view.bytesDone, view.totalSize)}%` }}
          </span>
          <span v-if="transfersStore.speed[view.transferId] > 0" class="inline-transfer-speed">
            {{ formatBytes(transfersStore.speed[view.transferId]) }}/s
          </span>
          <button
            type="button"
            class="inline-transfer-cancel"
            :aria-label="tr('取消传输')"
            :title="tr('取消传输')"
            @click="cancelInlineTransfer(view.transferId, view.transport)"
          >
            <PantryIcon name="x" :size="11" />
          </button>
        </div>
      </div>
      <div
        v-if="showMentionPicker"
        ref="mentionPickerEl"
        class="mention-picker"
        role="listbox"
        :aria-label="tr('选择要 @ 的成员')"
      >
        <div v-if="mentionCandidates.length === 0" class="mention-empty">{{ tr('没有匹配的成员') }}</div>
        <button
          v-for="(id, index) in mentionCandidates"
          :key="id"
          type="button"
          role="option"
          :aria-selected="index === mentionActiveIndex"
          :class="{ active: index === mentionActiveIndex }"
          @mouseenter="mentionActiveIndex = index"
          @mousedown.prevent="insertMention(id)"
        >
          {{ mentionLabel(id) }}
        </button>
      </div>
      <div v-if="tablePasteHint" class="table-paste-hint" role="status" aria-live="polite">
        <PantryIcon name="table" :size="16" />
        <span class="table-paste-hint-text">{{ tablePasteHintLabel }}</span>
        <button
          class="table-paste-hint-action"
          type="button"
          :disabled="!canSendMedia"
          @click="sendTablePasteImage"
        >{{ tr('发送为图片') }}</button>
        <button
          class="table-paste-hint-close"
          type="button"
          :aria-label="tr('忽略')"
          @click="clearTablePasteHint"
        >
          <PantryIcon name="x" :size="14" />
        </button>
      </div>
      <div v-if="replyToId" class="reply-preview">
        <span class="reply-preview-label">{{ tr('引用回复') }}</span>
        <span class="reply-preview-sender">{{ replyToMeta?.senderName ?? tr('原消息不可用') }}</span>
        <span class="reply-preview-text">{{ replyToMeta?.text ?? '' }}</span>
        <button
          class="reply-preview-close"
          type="button"
          :aria-label="tr('取消引用')"
          @click="replyToId = null"
        >
          <PantryIcon name="x" :size="12" />
        </button>
      </div>
      <PendingAttachments
        v-if="pendingAttachments.length"
        :items="pendingAttachments"
        :busy="attachmentsSending"
        :failed="attachmentsFailed"
        :available="canSendMedia"
        @remove="attachments.remove"
        @cancel="cancelAttachments"
      />
      <div
        class="input-shell"
        :class="{ 'has-mirror': draftUsesEmojiMirror }"
        :style="{ height: `${inputShellHeight}px` }"
      >
        <div
          v-if="draftUsesEmojiMirror"
          class="input-mirror"
          aria-hidden="true"
        >
          <div
            class="input-mirror-content"
            :style="{ transform: `translateY(-${inputScrollTop}px)` }"
          >
            <template v-for="(part, index) in draftMirrorParts" :key="index">
              <span
                v-if="part.emoji && part.width > 0 && part.src"
                class="mirror-emoji"
                :style="{ width: `${part.width}px` }"
              >
                <img :src="part.src" alt="" aria-hidden="true" draggable="false" />
              </span>
              <span v-else>{{ part.text }}</span>
            </template>
            <span v-if="draft.endsWith('\n')">&nbsp;</span>
          </div>
        </div>
        <Win7ChatEditor
          v-if="props.win7ImeCompat"
          ref="win7EditorEl"
          :model-value="draft"
          :disabled="!canSend"
          :placeholder="inputPlaceholder"
          :title="tr('可粘贴截图或文件')"
          aria-describedby="composer-send-hint"
          @update:model-value="onWin7EditorValue"
          @input="onComposerInput"
          @keydown="onKeydown"
          @keyup="syncMentionQuery"
          @mouseup="syncMentionQuery"
          @paste="onPaste"
          @scroll="syncInputMirrorScroll"
          @compositionstart="onInputCompositionStart"
          @compositionend="onInputCompositionEnd"
        />
        <textarea
          v-else
          ref="inputEl"
          v-model="draft"
          class="input"
          :class="{ 'mirror-active': draftUsesEmojiMirror }"
          :disabled="!canSend"
          :placeholder="inputPlaceholder"
          :title="tr('可粘贴截图或文件')"
          aria-describedby="composer-send-hint"
          @input="onComposerInput"
          @keydown="onKeydown"
          @keyup="syncMentionQuery"
          @mouseup="syncMentionQuery"
          @paste="onPaste"
          @scroll="syncInputMirrorScroll"
          @compositionstart="onInputCompositionStart"
          @compositionend="onInputCompositionEnd"
        ></textarea>
      </div>
      <div class="input-bar">
        <span v-if="draftBytes > 600" class="counter" :class="{ over: overLimit }">
          {{ tr('{0} / {1} 字节{2}', { 0: draftBytes, 1: TEXT_TCP_LIMIT, 2: overLimit ? tr('（文本过长）') : overUdpLimit ? tr('（将通过 TCP 发送）') : '' }) }}
        </span>
        <span v-if="canSend" id="composer-send-hint" class="send-hint">{{ sendKeyHint }}</span>
        <div v-if="!isGroup && peer" class="external-send-targets" :aria-label="tr('同步到外部聊天')">
          <button
            type="button"
            class="external-send-target wechat"
            :class="{ active: externalSendWechat, ready: !!peerExternalNames.wechat }"
            :aria-pressed="externalSendWechat"
            :title="peerExternalNames.wechat ? tr('同时发到微信：{0}', { 0: peerExternalNames.wechat }) : tr('点开资料卡填写微信名称')"
            :disabled="externalSyncBusy"
            @click="toggleExternalSend('wechat')"
          >{{ tr('微信') }}</button>
          <button
            type="button"
            class="external-send-target dingtalk"
            :class="{ active: externalSendDingtalk, ready: !!peerExternalNames.dingtalk }"
            :aria-pressed="externalSendDingtalk"
            :title="peerExternalNames.dingtalk ? tr('同时发到钉钉：{0}', { 0: peerExternalNames.dingtalk }) : tr('点开资料卡填写钉钉名称')"
            :disabled="externalSyncBusy"
            @click="toggleExternalSend('dingtalk')"
          >{{ tr('钉钉') }}</button>
        </div>
        <button class="send" :disabled="sendDisabled" @click="send">{{ attachmentsSending ? tr('正在发送…') : pendingAttachments.length ? tr('发送（{0}）', { 0: pendingAttachments.length }) : tr('发送') }}</button>
      </div>
      <p v-if="externalSyncFeedback" class="external-send-feedback" role="status">{{ externalSyncFeedback }}</p>
    </footer>
    <NudgeEffect ref="nudgeFx" />
    <Teleport to="body">
      <div v-if="favoritesOpen" class="favorites-mask" @click.self="favoritesOpen = false">
        <section class="favorites-card" role="dialog" aria-modal="true" aria-labelledby="favorites-title">
          <header>
            <div>
              <p class="favorites-eyebrow">{{ tr('STARRED') }}</p>
              <h3 id="favorites-title">{{ tr('收藏的消息') }}</h3>
            </div>
            <button type="button" :aria-label="tr('关闭')" @click="favoritesOpen = false">×</button>
          </header>
          <p v-if="favoritesLoading" class="favorites-empty">{{ tr('正在读取收藏…') }}</p>
          <p v-else-if="favorites.length === 0" class="favorites-empty">{{ tr('还没有收藏消息。在消息右键菜单里点「收藏」。') }}</p>
          <ul v-else class="favorites-list">
            <li v-for="msg in favorites" :key="msg.id">
              <button type="button" class="favorite-row" @click="jumpToFavorite(msg)">
                <span class="favorite-main">
                  <span class="favorite-meta">{{ favoriteConvName(msg) }}</span>
                  <span class="favorite-text">{{ favoritePreview(msg) }}</span>
                </span>
                <time>{{ new Date(msg.ts).toLocaleString() }}</time>
              </button>
            </li>
          </ul>
        </section>
      </div>
    </Teleport>
    <MessageTaskDialog
      v-if="taskFromMsg"
      :msg="taskFromMsg"
      :sender-name="senderName(taskFromMsg)"
      :conv-name="peerName"
      @close="taskFromMsg = null"
      @created="onTaskCreated"
    />
  </div>
</template>

<style scoped>
.screen-status { margin: 0; padding: 8px 16px; color: var(--text-2); background: var(--bg-list); font-size: var(--font-sm); border-bottom: 1px solid var(--line); }
.head-btn:disabled { color: var(--text-3); cursor: default; }
.chat {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  background: var(--bg-chat);
  position: relative;
  overflow: hidden;
  isolation: isolate;
}
.drop-mask {
  position: absolute;
  inset: 0;
  background: rgba(var(--primary-rgb), 0.12);
  border: 2px dashed var(--primary);
  display: grid;
  place-items: center;
  font-size: 15px;
  color: var(--primary);
  z-index: 5;
  pointer-events: none;
}
.toolbar {
  display: flex;
  align-items: center;
  gap: 8px;
  padding-bottom: 6px;
  position: relative;
}
.toolbar-spacer {
  flex: 1;
  min-width: 8px;
}
.emoji-scope {
  display: inline-grid;
  place-items: center;
}
.pk-scope {
  position: relative;
  display: inline-grid;
  place-items: center;
}
/* ---------- 闪电发送菜单 ---------- */
.attach-scope {
  position: relative;
  display: inline-grid;
  place-items: center;
}
.attach-menu {
  position: absolute;
  left: 0;
  bottom: calc(100% + 8px);
  min-width: 132px;
  box-sizing: border-box;
  padding: 5px;
  background: var(--material-strong);
  border: 1px solid var(--line);
  border-radius: var(--radius-panel);
  box-shadow: var(--highlight-edge), var(--shadow-float);
  z-index: 32;
}
.attach-menu button {
  display: block;
  width: 100%;
  padding: 7px 10px;
  border: none;
  background: transparent;
  text-align: left;
  font-size: var(--font-sm);
  color: var(--text-1);
  border-radius: 8px;
  cursor: pointer;
}
.attach-menu button:hover:not(:disabled) { background: var(--surface-hover); }
.attach-menu button:disabled { opacity: 0.5; cursor: default; }
.pk-popover {
  position: absolute;
  /* 左对齐按钮向右展开：PK 按钮太靠近聊天面板左缘，居中弹出会让浮层左侧溢出 .chat 的 overflow:hidden 被裁切（决议 #144） */
  left: 0;
  bottom: calc(100% + 8px);
  display: grid;
  grid-template-columns: repeat(3, 74px);
  gap: 6px;
  padding: 8px;
  border: 1px solid var(--line);
  border-radius: var(--radius-panel);
  background: var(--material-strong);
  box-shadow: var(--highlight-edge), var(--shadow-float);

  z-index: 28;
}
.pk-popover button {
  padding: 8px 6px 7px;
  border: 1px solid transparent;
  border-radius: var(--radius-panel);
  background: transparent;
  color: var(--text-1);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  transition: background 150ms ease, transform 100ms ease-out;
}
/* 玩法卡的图标小窗：与 PkBubble 开奖窗同底（--bg-chat）、同蓝色语义，让浮层与气泡视觉呼应 */
.pk-pop-window {
  width: 40px;
  height: 40px;
  display: grid;
  place-items: center;
  border-radius: 8px;
  background: var(--bg-chat);
  border: 1px solid var(--line);
  color: var(--primary);
  transition: border-color 140ms ease, background 140ms ease;
}
.pk-popover button:hover:not(:disabled) {
  background: var(--surface-hover);
}
/* 角斗场入口用靛蓝浅底与其它 PK 玩法区分，但不抢主按钮视觉。 */
.pk-pop-window.duel-window {
  background: var(--primary-weak);
  border-color: var(--primary-border);
}
.pk-popover button:hover:not(:disabled) .pk-pop-window {
  border-color: var(--primary);
  background: var(--bg-window);
}
.pk-popover button:active:not(:disabled) {
  transform: scale(0.97);
}
.pk-popover button:focus-visible {
  outline: 2px solid rgba(var(--primary-rgb), 0.35);
  outline-offset: 2px;
}
.pk-popover button:disabled {
  opacity: 0.4;
  cursor: default;
}
.history-search-scope {
  position: relative;
  display: inline-grid;
  place-items: center;
  flex: 0 0 auto;
}
.mention-picker {
  position: absolute;
  left: 12px;
  bottom: 104px;
  width: 220px;
  max-height: 180px;
  overflow-y: auto;
  background: var(--material-strong);
  border: 1px solid var(--line);
  border-radius: var(--radius-panel);
  box-shadow: var(--highlight-edge), var(--shadow-float);
  padding: 5px;
  z-index: 4;
}
.mention-picker button {
  width: 100%;
  border: none;
  background: transparent;
  color: var(--text-1);
  text-align: left;
  padding: 7px 10px;
  border-radius: 8px;
  font-size: 13px;
  cursor: pointer;
}
.mention-picker button:is(:hover, .active) {
  background: var(--surface-hover);
}
.mention-empty {
  padding: 7px 10px;
  color: var(--text-3);
  font-size: 12px;
}
/* 表格粘贴提示条（决议 #270）：粘贴只插入文本，这条给出"改发图片"的入口，可随时忽略 */
.table-paste-hint {
  display: flex;
  align-items: center;
  gap: 8px;
  height: 32px;
  margin: 0 0 6px;
  padding: 0 6px 0 10px;
  background: var(--bg-list);
  border: 1px solid var(--line);
  border-radius: 8px;
  color: var(--text-2);
  animation: table-paste-hint-in 120ms ease-out;
}
.table-paste-hint-text {
  flex: 1;
  min-width: 0;
  font-size: 12px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.table-paste-hint-action {
  border: none;
  background: transparent;
  color: var(--primary);
  font-size: 12px;
  padding: 3px 8px;
  border-radius: 6px;
  cursor: pointer;
}
.table-paste-hint-action:hover:not(:disabled) {
  background: var(--primary-weak);
}
.table-paste-hint-action:disabled {
  color: var(--text-3);
  cursor: default;
}
.table-paste-hint-close {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  border: none;
  background: transparent;
  color: var(--text-3);
  border-radius: 6px;
  cursor: pointer;
}
.table-paste-hint-close:hover {
  background: var(--surface-hover);
  color: var(--text-2);
}
@keyframes table-paste-hint-in {
  from {
    opacity: 0;
  }
  to {
    opacity: 1;
  }
}
@media (prefers-reduced-motion: reduce) {
  .table-paste-hint {
    animation: none;
  }
}
.reply-preview {
  display: flex;
  align-items: center;
  gap: 6px;
  height: 28px;
  margin: 0 0 6px;
  padding: 0 6px 0 10px;
  background: rgba(var(--primary-rgb), 0.08);
  border: 1px solid rgba(var(--primary-rgb), 0.22);
  border-radius: 8px;
  color: var(--text-2);
  font-size: 12px;
  overflow: hidden;
}
.reply-preview-label {
  flex: 0 0 auto;
  color: var(--primary);
  font-weight: 600;
  font-size: 11px;
  white-space: nowrap;
}
.reply-preview-sender {
  flex: 0 0 auto;
  color: var(--primary);
  font-weight: 600;
  white-space: nowrap;
}
.reply-preview-text {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text-2);
}
.reply-preview-close {
  flex: 0 0 auto;
  width: 20px;
  height: 20px;
  border: none;
  background: transparent;
  color: var(--text-3);
  border-radius: 4px;
  display: grid;
  place-items: center;
  cursor: pointer;
  margin-left: 2px;
}
.reply-preview-close:hover {
  background: var(--line);
  color: var(--text-1);
}
/* "回到最新"悬浮圆按钮（决议 #134）：贴消息区右下角，白底 + 蓝色箭头 + 柔和阴影 */
.jump-latest {
  position: absolute;
  right: 16px;
  bottom: 16px;
  width: 36px;
  height: 36px;
  border-radius: 50%;
  border: 1px solid var(--line);
  background: var(--material-strong);
  color: var(--primary);
  display: grid;
  place-items: center;
  cursor: pointer;
  box-shadow: var(--highlight-edge), var(--shadow-soft);
  z-index: 6;
  transition: box-shadow 140ms ease, border-color 140ms ease;
}
.jump-latest:active {
  background: var(--surface-pressed);
  transform: scale(0.96);
}
/* 进出场：淡入 + 自下方 8px 上移，缓动复用项目既有曲线 */
.jump-latest-enter-active,
.jump-latest-leave-active {
  transition: opacity 160ms ease, transform 180ms cubic-bezier(0.16, 1, 0.3, 1);
}
.jump-latest-enter-from,
.jump-latest-leave-to {
  opacity: 0;
  transform: translateY(8px);
}
@media (prefers-reduced-motion: reduce) {
  .jump-latest-enter-active,
  .jump-latest-leave-active {
    transition: opacity 120ms ease;
  }
  .jump-latest-enter-from,
  .jump-latest-leave-to {
    transform: none;
  }
}
/* hover 只做高亮：蓝色描边 + 阴影略增，保持白底，不加半透明、不浮动（决议 #135） */
.jump-latest:hover {
  background: var(--material-strong);
  border-color: var(--primary);
  box-shadow: var(--highlight-edge), 0 8px 24px rgba(29, 45, 68, 0.14);
  opacity: 1;
}
.tool {
  border: none;
  background: transparent;
  color: var(--text-1);
  cursor: pointer;
  width: 32px;
  height: 32px;
  padding: 0;
  border-radius: var(--radius-panel);
  display: grid;
  place-items: center;
  position: relative;
  transition:
    color 150ms ease,
    background 150ms ease,
    transform 90ms ease-out;
}
.tool-wrap {
  position: relative;
  display: inline-grid;
  place-items: center;
}
.tool-wrap::before,
.tool-wrap::after {
  position: absolute;
  left: 50%;
  bottom: calc(100% + 7px);
  opacity: 0;
  pointer-events: none;
  transform: translate(-50%, 4px);
  transition:
    opacity 0.22s ease,
    transform 0.22s ease;
  z-index: 30;
}
.tool-wrap::before {
  content: '';
  bottom: calc(100% + 3px);
  border: 4px solid transparent;
  border-top-color: rgba(35, 35, 35, 0.94);
}
.tool-wrap::after {
  content: attr(data-tip);
  min-width: max-content;
  max-width: 120px;
  padding: 4px 7px;
  border-radius: 7px;
  background: rgba(35, 35, 35, 0.94);
  color: #fff;
  font-size: 11px;
  line-height: 1.3;
  white-space: nowrap;
  box-shadow: var(--shadow-soft);
}
.history-search-scope .tool-wrap::after {
  left: auto;
  right: 0;
  transform: translateY(4px);
}
.history-search-scope .tool-wrap:hover::after,
.history-search-scope .tool-wrap:focus-within::after {
  transform: translateY(0);
}
.tool-wrap:hover::before,
.tool-wrap:hover::after,
.tool-wrap:focus-within::before,
.tool-wrap:focus-within::after {
  opacity: 1;
  transform: translate(-50%, 0);
  transition-delay: 0.45s;
}
.tool:hover:not(:disabled) {
  background: var(--surface-hover);
  color: var(--text-1);
}
.tool:active:not(:disabled) {
  transform: scale(0.96);
}
.tool:focus-visible {
  outline: 2px solid rgba(var(--primary-rgb), 0.35);
  outline-offset: 1px;
}
.tool.active {
  color: var(--primary);
  background: var(--surface-selected);
  box-shadow: var(--highlight-edge);
}
.tool:disabled {
  opacity: 0.35;
  cursor: default;
}
.tool-hint {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 11px;
  color: var(--text-3);
}
.nudge-feedback {
  min-width: 0;
  max-width: 180px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 11px;
  color: var(--primary);
}
.nudge-feedback.warn {
  color: var(--danger);
}
.history-overlay {
  position: absolute;
  inset: 0;
  z-index: 18;
  display: grid;
  place-items: center;
  padding: 28px;
  background: rgba(0, 0, 0, 0.16);
}
.history-dialog {
  width: min(680px, 100%);
  height: min(500px, 100%);
  /* 不再用 min-height 兜底，矮窗（Win7 VM）下会撑破遮罩 padding 导致末行被裁（决议 #74） */
  max-height: 100%;
  display: flex;
  flex-direction: column;
  background: var(--bg-window);
  border: 1px solid var(--line);
  border-radius: 8%;
  box-shadow: 0 18px 48px rgba(0, 0, 0, 0.22);
  overflow: hidden;
}
.history-dialog-head {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 14px 16px 12px;
  border-bottom: 1px solid var(--line);
}
.history-title-block {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.history-title {
  color: var(--text-1);
  font-size: 15px;
  font-weight: 600;
}
.history-subtitle {
  color: var(--text-3);
  font-size: 12px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.history-close {
  flex: 0 0 auto;
  width: 30px;
  height: 28px;
  border: none;
  background: transparent;
  color: var(--text-2);
  border-radius: 4px;
  display: grid;
  place-items: center;
  cursor: pointer;
}
.history-close:hover {
  background: var(--line);
}
.history-dialog-body {
  flex: 1 1 auto;
  min-height: 0;
  display: grid;
  grid-template-columns: 218px minmax(0, 1fr);
}
.history-sidebar {
  min-width: 0;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 14px;
  background: var(--bg-list);
  border-right: 1px solid var(--line);
}
.history-field {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 7px;
  color: var(--text-3);
  font-size: 12px;
}
.history-field-head {
  min-width: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.history-date-clear {
  border: none;
  background: transparent;
  color: var(--text-3);
  padding: 0 2px;
  font-size: 12px;
  cursor: pointer;
}
.history-date-clear:hover {
  color: var(--primary);
}
.history-input {
  width: 100%;
  height: 34px;
  border: 1px solid var(--line);
  border-radius: 4px;
  outline: none;
  padding: 0 10px;
  background: var(--bg-window);
  color: var(--text-1);
  font: inherit;
  font-size: 13px;
}
.history-input:focus {
  border-color: rgba(var(--primary-rgb), 0.55);
  background: var(--bg-window);
}
.history-segments {
  width: 100%;
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  align-items: center;
  overflow: hidden;
  border: 1px solid var(--line);
  border-radius: 4px;
  background: var(--bg-window);
}
.history-segments button {
  height: 32px;
  border: none;
  border-right: 1px solid var(--line);
  background: transparent;
  color: var(--text-2);
  font-size: 12px;
  cursor: pointer;
}
.history-segments button:last-child {
  border-right: none;
}
.history-segments button.selected {
  color: var(--primary);
  background: rgba(var(--primary-rgb), 0.1);
}
.history-clear {
  width: 100%;
  height: 32px;
  margin-top: auto;
  border: 1px solid var(--line);
  background: var(--bg-window);
  color: var(--text-2);
  border-radius: 4px;
  font-size: 12px;
  cursor: pointer;
}
.history-clear:hover {
  color: var(--primary);
  border-color: rgba(var(--primary-rgb), 0.35);
}
.history-range-label {
  width: 100%;
  height: 28px;
  display: flex;
  align-items: center;
  border: 1px solid var(--line);
  border-radius: 4px;
  background: var(--bg-window);
  color: var(--text-1);
  font-size: 12px;
  padding: 0 8px;
}
.history-calendar {
  width: 100%;
  border: 1px solid var(--line);
  border-radius: 6px;
  background: var(--bg-window);
  padding: 7px;
}
.history-calendar-head {
  height: 26px;
  display: grid;
  grid-template-columns: 26px minmax(0, 1fr) 26px;
  align-items: center;
  gap: 4px;
}
.history-calendar-head span {
  text-align: center;
  color: var(--text-1);
  font-size: 12px;
  font-weight: 600;
}
.history-calendar-head button {
  width: 26px;
  height: 24px;
  border: none;
  background: transparent;
  color: var(--text-2);
  border-radius: 4px;
  display: grid;
  place-items: center;
  cursor: pointer;
}
.history-calendar-head button:hover {
  background: var(--line);
  color: var(--primary);
}
.history-weekdays,
.history-calendar-grid {
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
}
.history-weekdays {
  margin: 5px 0 3px;
}
.history-weekdays span {
  height: 18px;
  display: grid;
  place-items: center;
  color: var(--text-3);
  font-size: 11px;
}
.history-calendar-grid {
  gap: 2px;
}
.history-day {
  height: 24px;
  border: none;
  background: transparent;
  color: var(--text-2);
  border-radius: 4px;
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}
.history-day.out {
  color: var(--text-3);
  opacity: 0.55;
}
.history-day.today:not(.range-edge) {
  box-shadow: inset 0 0 0 1px rgba(var(--primary-rgb), 0.38);
  color: var(--primary);
}
.history-day.in-range {
  background: rgba(var(--primary-rgb), 0.1);
  color: var(--primary);
}
.history-day.range-edge {
  background: var(--primary);
  color: var(--on-primary);
  opacity: 1;
}
.history-day:hover:not(.range-edge) {
  background: var(--line);
  color: var(--primary);
}
.history-results-panel {
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  background: var(--bg-window);
}
.history-results-head {
  flex: 0 0 auto;
  height: 42px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 0 14px;
  border-bottom: 1px solid var(--line);
  color: var(--text-1);
  font-size: 13px;
  font-weight: 600;
}
.history-results-head span:last-child {
  color: var(--text-3);
  font-size: 12px;
  font-weight: 400;
}
.history-results {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  /* 末尾多留白：Win7/Chrome108 下 flex+overflow 容器最后一项易被裁（决议 #74） */
  padding: 8px 8px 16px;
}
.history-empty {
  height: 100%;
  display: grid;
  place-items: center;
  color: var(--text-3);
  font-size: 12px;
}
.history-hit {
  width: 100%;
  border: none;
  background: transparent;
  color: var(--text-1);
  padding: 8px;
  border-radius: 6px;
  cursor: pointer;
  text-align: left;
  display: grid;
  grid-template-columns: 44px minmax(0, 1fr);
  gap: 10px;
  align-items: center;
}
.history-hit-image {
  grid-template-columns: 72px minmax(0, 1fr);
  min-height: 88px;
}
/* 文本命中：去掉媒体列，摘要直接当主体（决议 #74） */
.history-hit-text {
  grid-template-columns: minmax(0, 1fr);
}
.history-hit + .history-hit {
  margin-top: 4px;
}
.history-hit:hover {
  background: var(--line);
}
.history-hit-media {
  width: 44px;
  height: 44px;
  display: grid;
  place-items: center;
  overflow: hidden;
  border-radius: 6px;
  background: var(--bg-list);
  color: var(--text-2);
}
.history-hit-image .history-hit-media,
.history-thumb {
  width: 72px;
  height: 72px;
}
.history-thumb {
  display: block;
  object-fit: cover;
  border-radius: 6px;
  border: 1px solid var(--line);
  background: var(--bg-list);
}
.history-kind-icon {
  width: 100%;
  height: 100%;
  display: grid;
  place-items: center;
}
.history-hit-copy {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.history-hit-title {
  min-width: 0;
  font-size: 13px;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.history-hit-snippet {
  min-width: 0;
  color: var(--text-1);
  font-size: 13px;
  line-height: 1.45;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
}
.history-hit-meta {
  color: var(--text-3);
  font-size: 11px;
}
.head {
  /* 沉浸式（决议 #49）：头部背景直通窗口顶，内容压在 32px 拖拽带下方。
     这里不许设 no-drag —— no-drag 矩形会从系统 drag region 中挖洞，
     把聊天区顶部 32px 的拖拽带挖掉（Win7/mac 实测顶部无法拖窗）。 */
  height: 84px;
  flex: 0 0 84px;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 32px 20px 0;
  background: var(--material-bar);
  border-bottom: 1px solid var(--line);
  box-shadow: none;
  position: relative;
  z-index: 4;
}
.title {
  font-size: 16px;
  font-weight: 650;
  letter-spacing: -0.01em;
}
.title-block {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.title-block .title,
.title-button .title {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.title-button .title {
  transition: color 150ms ease;
}
.peer-profile-scope {
  position: relative;
  min-width: 0;
  /* 容纳「头像 + 名字 / 在线·完整 IP」两行，避免 IP 被截断（决议 #88） */
  flex: 1 1 560px;
  max-width: 680px;
}
.title-button {
  min-width: 0;
  width: 100%;
  max-width: 100%;
  border: none;
  background: transparent;
  color: inherit;
  border-radius: var(--radius-panel);
  padding: 5px 10px 5px 5px;
  margin-left: -4px;
  display: flex;
  flex-direction: row;
  align-items: center;
  gap: 10px;
  text-align: left;
  cursor: pointer;
}
.head-avatar {
  width: 40px;
  height: 40px;
  border-radius: 50%;
  flex: 0 0 40px;
  color: #fff;
  font-size: 17px;
}
.group-head-avatar {
  width: 40px;
  height: 40px;
  flex: 0 0 40px;
}
.title-text {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.title-button:hover .title,
.title-button.active .title {
  color: var(--primary);
}
.title-button:focus-visible {
  outline: 1px solid var(--primary);
  outline-offset: 2px;
}
.subtitle {
  font-size: 12px;
  line-height: 1.4;
  color: var(--text-3);
  min-width: 0;
  white-space: nowrap;
}
/* 顶部在线状态融入副标题（决议 #81）：在线茶绿、离线灰，不再用孤立的「● 在线」标签 */
.state-icon {
  display: inline-block;
  vertical-align: -2px;
  margin-right: 3px;
  color: var(--text-3);
}
.state-icon.online {
  color: var(--online);
}
.state-icon.away {
  color: var(--away);
}
.state-icon.focus {
  color: var(--primary);
}
.state-icon.meeting {
  color: #8b5cf6;
}
.state-icon.lunch {
  color: var(--away, #e8a13c);
}
.state-icon.slacking {
  color: #14b8a6;
}
.state-icon.offWork {
  color: #94a3b8;
}
.state-word {
  color: var(--text-3);
}
.state-word.online {
  color: var(--online);
}
.state-word.away {
  color: var(--away);
}
.state-word.focus {
  color: var(--primary);
}
.state-word.meeting {
  color: #8b5cf6;
}
.state-word.lunch {
  color: var(--away, #e8a13c);
}
.state-word.slacking {
  color: #14b8a6;
}
.state-word.offWork {
  color: #94a3b8;
}
.peer-profile-popover {
  position: absolute;
  left: 0;
  top: calc(100% + 9px);
  width: 360px;
  z-index: 22;
  padding: 14px;
  border: 1px solid var(--line);
  border-radius: var(--radius-panel);
  background: var(--material-strong);
  box-shadow: var(--highlight-edge), var(--shadow-float);

}
.peer-profile-popover::before {
  content: '';
  position: absolute;
  left: 26px;
  top: -6px;
  width: 10px;
  height: 10px;
  background: var(--material-strong);
  border-left: 1px solid var(--line);
  border-top: 1px solid var(--line);
  transform: rotate(45deg);
}
.peer-profile-head {
  display: flex;
  align-items: center;
  gap: 12px;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--line);
}
.profile-avatar {
  width: 46px;
  height: 46px;
  border-radius: 50%;
  display: grid;
  place-items: center;
  color: #fff;
  font-size: 20px;
  flex: 0 0 46px;
}
.profile-title {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.profile-title strong {
  min-width: 0;
  color: var(--text-1);
  font-size: 15px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.profile-title small {
  color: var(--text-3);
  font-size: 12px;
}
/* 在线状态与联系人资料页统一：对称状态点 + 文案的小药丸，不再用「● 在线」文本字形（决议 #122） */
.profile-status {
  align-self: flex-start;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 20px;
  margin-top: 3px;
  padding: 0 8px;
  border-radius: 999px;
  border: 1px solid var(--line);
  background: var(--bg-list);
  color: var(--text-3);
  font-size: 12px;
  line-height: 1;
}
.profile-status.online {
  color: var(--online);
  background: var(--online-weak);
  border-color: transparent;
}
.profile-status.away {
  color: var(--away);
}
.profile-status.focus {
  color: var(--primary);
}
.profile-status.meeting {
  color: #8b5cf6;
}
.profile-status.lunch {
  color: var(--away, #e8a13c);
}
.profile-status.slacking {
  color: #14b8a6;
}
.profile-status.offWork {
  color: #94a3b8;
}
.profile-status-icon {
  flex: 0 0 auto;
}
.profile-rows {
  padding: 10px 0 8px;
}
.profile-row {
  min-height: 26px;
  display: grid;
  grid-template-columns: 48px minmax(0, 1fr);
  align-items: center;
  gap: 10px;
  font-size: 12px;
}
.profile-row span {
  color: var(--text-3);
}
.profile-row strong {
  min-width: 0;
  color: var(--text-1);
  font-weight: 400;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.profile-remark {
  display: grid;
  grid-template-columns: 48px minmax(0, 1fr);
  align-items: center;
  gap: 10px;
  padding-top: 10px;
  border-top: 1px solid var(--line);
  color: var(--text-3);
  font-size: 12px;
}
.profile-remark input {
  min-width: 0;
  height: 32px;
  border: 1px solid var(--line);
  border-radius: var(--radius-panel);
  background: var(--material-panel);
  color: var(--text-1);
  font: inherit;
  font-size: 13px;
  padding: 0 9px;
  outline: none;
  user-select: text;
}
.profile-remark input:focus {
  border-color: rgba(var(--primary-rgb), 0.55);
  background: var(--bg-window);
}
.profile-actions {
  min-height: 34px;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 10px;
  margin-top: 10px;
}
.profile-save-state {
  color: var(--online);
  font-size: 12px;
}
.profile-save {
  min-width: 76px;
  height: 30px;
  border: none;
  border-radius: 8px;
  background: var(--primary);
  color: var(--on-primary);
  font-size: 12px;
  cursor: pointer;
  transition: transform 90ms ease-out, filter 150ms ease;
}
.profile-save:active:not(:disabled) {
  transform: scale(0.97);
}
.profile-save:disabled {
  opacity: 0.55;
  cursor: default;
}
.profile-external {
  display: grid;
  gap: 8px;
  margin-top: 8px;
  padding-top: 9px;
  border-top: 1px solid var(--line);
}
.profile-external-title {
  color: var(--text-2);
  font-size: 12px;
  font-weight: 600;
}
.profile-external .profile-remark {
  padding-top: 0;
  border-top: 0;
}
.profile-external-hint {
  margin: 0;
  color: var(--text-3);
  font-size: 11px;
  line-height: 1.45;
}
.state {
  font-size: 12px;
  color: var(--text-3);
}
.state.on {
  color: var(--online);
}
.body-wrap {
  display: flex;
  flex: 1 1 auto;
  min-height: 0;
  overflow: hidden;
  position: relative;
}
.unread-prompt {
  position: absolute;
  left: 50%;
  bottom: 18px;
  z-index: 7;
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 8px 10px 8px 13px;
  border: 1px solid var(--primary-border);
  border-radius: 999px;
  background: var(--material-strong);
  color: var(--text-1);
  font-size: 12px;
  box-shadow: var(--highlight-edge), 0 8px 22px rgba(15, 23, 42, 0.16);
  transform: translateX(-50%);
  animation: unread-prompt-in 180ms ease-out;
}
.unread-prompt-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--primary);
  box-shadow: 0 0 0 3px var(--primary-weak);
}
.unread-prompt button {
  width: 20px;
  height: 20px;
  border: 0;
  border-radius: 50%;
  background: transparent;
  color: var(--text-3);
  font-size: 16px;
  line-height: 1;
  cursor: pointer;
}
.unread-prompt button:hover {
  background: var(--surface-hover);
  color: var(--text-1);
}
@keyframes unread-prompt-in {
  from { opacity: 0; transform: translate(-50%, 6px); }
  to { opacity: 1; transform: translate(-50%, 0); }
}
.msgs {
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow-y: auto;
  padding: 20px clamp(20px, 3vw, 42px) 24px;
}
.msgs-content {
  /* ResizeObserver 观察目标：跟随图片 / 文件卡片异步撑高贴底（决议 #133）；
     flow-root 让高度精确包含内容，消息流间距与无包裹时一致 */
  display: flow-root;
}
.head-spacer {
  flex: 1;
}
.head-btn {
  border: none;
  background: transparent;
  color: var(--text-1);
  cursor: pointer;
  width: 34px;
  height: 32px;
  padding: 0;
  border-radius: var(--radius-panel);
  display: grid;
  place-items: center;
  transition:
    color 150ms ease,
    background 150ms ease,
    transform 90ms ease-out;
}
.head-btn:hover {
  background: var(--surface-hover);
  color: var(--text-1);
}
.head-btn.disabled {
  /* 灰显但保留 hover 提示，让用户能读到不可用的原因（决议 #17/#273） */
  color: var(--text-3);
  cursor: default;
}
.head-btn.disabled:hover {
  background: transparent;
  color: var(--text-3);
}
.head-btn.disabled:active {
  transform: none;
}
.head-btn:active {
  transform: scale(0.96);
}
.sep {
  text-align: center;
  font-size: 11px;
  color: var(--text-3);
  margin: 10px 0 6px;
}
.msg-menu {
  animation: iris-pop-in 140ms ease-out;
  position: fixed;
  min-width: 128px;
  box-sizing: border-box;
  background: var(--material-strong);
  border: 1px solid var(--line);
  border-radius: var(--radius-panel);
  box-shadow: var(--highlight-edge), var(--shadow-float);
  padding: 5px;

  z-index: 20;
}
.msg-menu button {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 18px;
  width: 100%;
  min-height: 32px;
  box-sizing: border-box;
  border: none;
  background: transparent;
  color: var(--text-1);
  text-align: left;
  font-size: 13px;
  line-height: 1.25;
  white-space: nowrap;
  padding: 6px 12px;
  border-radius: 7px;
  cursor: pointer;
  transition: transform 120ms cubic-bezier(0.23, 1, 0.32, 1);
}
.msg-menu button:hover {
  background: var(--surface-hover);
}
.msg-menu button.danger {
  color: var(--danger);
}
.msg-menu button:active:not(:disabled) {
  transform: scale(0.98);
}
.recall-action-meta {
  min-width: 38px;
  color: var(--text-3);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  letter-spacing: 0.02em;
  text-align: right;
}
.recall-action-meta.is-urgent {
  color: var(--danger);
}
.msg-menu button:disabled {
  color: var(--text-3);
  cursor: default;
}
.msg-menu button:disabled:hover {
  background: transparent;
}

.favorites-mask {
  position: fixed;
  inset: 0;
  z-index: 86;
  display: grid;
  place-items: center;
  background: var(--scrim);
}
.favorites-card {
  width: min(560px, calc(100vw - 48px));
  max-height: min(620px, calc(100vh - 72px));
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
  padding: 18px 20px;
  background: var(--material-strong);
  border: 1px solid var(--line);
  border-radius: var(--radius-panel);
  box-shadow: var(--highlight-edge), var(--shadow-float);
}
.favorites-card header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}
.favorites-card h3 { margin: 2px 0 0; font-size: var(--font-md); }
.favorites-card header > button {
  border: 0;
  background: none;
  color: var(--text-3);
  font-size: 18px;
  cursor: pointer;
}
.favorites-eyebrow {
  margin: 0;
  color: var(--text-3);
  font-size: var(--font-xs);
  letter-spacing: 0.12em;
}
.favorites-empty {
  padding: 28px 10px;
  color: var(--text-3);
  font-size: var(--font-sm);
  text-align: center;
}
.favorites-list {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  list-style: none;
  margin: 8px 0 0;
  padding: 0;
}
.favorites-list li { border-bottom: 1px solid var(--line); }
.favorite-row {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  padding: 9px 4px;
  border: 0;
  background: transparent;
  color: var(--text-1);
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.favorite-row:hover { background: var(--surface-hover); }
.favorite-main { display: grid; flex: 1; gap: 3px; min-width: 0; }
.favorite-meta { color: var(--text-3); font-size: 11px; }
.favorite-text {
  overflow: hidden;
  color: var(--text-2);
  font-size: var(--font-sm);
  text-overflow: ellipsis;
  white-space: nowrap;
}
.favorite-row time { flex: none; color: var(--text-3); font-size: 11px; }

.nudge-menu {
  animation: iris-pop-in 140ms ease-out;
  position: fixed;
  z-index: 30;
  width: 248px;
  box-sizing: border-box;
  padding: 8px;
  background: var(--material-strong);
  border: 1px solid var(--line);
  border-radius: var(--radius-panel);
  box-shadow: var(--highlight-edge), var(--shadow-float);
}

.nudge-menu-title {
  margin: 2px 6px 7px;
  color: var(--text-3);
  font-size: var(--font-xs);
}

.nudge-menu-item {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 9px 8px;
  border: 0;
  border-radius: 9px;
  background: transparent;
  color: var(--text-1);
  font: inherit;
  text-align: left;
  cursor: pointer;
  transition: transform 120ms cubic-bezier(0.23, 1, 0.32, 1);
}

.nudge-menu-item:hover:not(:disabled) {
  background: var(--surface-hover);
}

.nudge-menu-item:active:not(:disabled) {
  transform: scale(0.985);
}

.nudge-menu-item:disabled {
  opacity: 0.48;
  cursor: default;
}

.nudge-menu-plane {
  flex: 0 0 26px;
  width: 26px;
  height: 26px;
  color: var(--primary);
}

.menu-plane-wing {
  fill: var(--bg-window);
  stroke: currentColor;
  stroke-width: 1.5;
  stroke-linejoin: round;
}

.menu-plane-fold {
  fill: currentColor;
  opacity: 0.26;
}

.menu-plane-crease {
  fill: none;
  stroke: currentColor;
  stroke-width: 1.15;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.nudge-menu-ink {
  flex: 0 0 20px;
  width: 20px;
  height: 20px;
  margin: 0 3px;
  border-radius: 48% 52% 56% 44%;
  background:
    radial-gradient(circle at 34% 28%, rgb(255 255 255 / 0.42), transparent 46%),
    var(--primary);
  box-shadow: 0 3px 8px rgb(32 28 74 / 0.28);
}

.nudge-menu-copy {
  display: grid;
  gap: 1px;
  min-width: 0;
}

.nudge-menu-copy strong {
  font-size: var(--font-sm);
  font-weight: 600;
}

.nudge-menu-stone {
  flex: 0 0 26px;
  width: 26px;
  height: 18px;
  color: var(--primary);
}

.menu-stone-body {
  fill: var(--text-2);
  stroke: currentColor;
  stroke-width: 1.2;
  stroke-linejoin: round;
}

.menu-stone-wave {
  fill: none;
  stroke: currentColor;
  stroke-width: 1.4;
  stroke-linecap: round;
  opacity: 0.6;
}


.nudge-menu-hint {
  margin: 8px 6px 2px;
  padding-top: 7px;
  border-top: 1px solid var(--line);
  color: var(--text-3);
  font-size: 11px;
}
.inline-transfers {
  display: grid;
  gap: 4px;
  margin: 0 0 8px;
}
.inline-transfer {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  padding: 4px 8px;
  border-radius: 8px;
  background: var(--surface-hover);
  color: var(--text-2);
  font-size: 11px;
}
.inline-transfer-name {
  min-width: 0;
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.inline-transfer-pct,
.inline-transfer-speed {
  flex: none;
  color: var(--text-3);
  font-variant-numeric: tabular-nums;
}
.inline-transfer-cancel {
  flex: none;
  display: grid;
  place-items: center;
  width: 18px;
  height: 18px;
  padding: 0;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--text-3);
  cursor: pointer;
}
.inline-transfer-cancel:hover {
  background: var(--line);
  color: var(--text-1);
}
.external-send-targets {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: 4px;
}
.external-send-target {
  height: 32px;
  padding: 0 9px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--material-panel);
  color: var(--text-3);
  font: inherit;
  font-size: 12px;
  line-height: 1;
  cursor: pointer;
  transition: color 140ms ease, background 140ms ease, border-color 140ms ease;
}
.external-send-target:not(.ready) {
  border-style: dashed;
  color: var(--text-placeholder);
}
.external-send-target.ready {
  color: var(--text-2);
}
.external-send-target:hover:not(:disabled) {
  border-color: rgba(var(--primary-rgb), 0.4);
  color: var(--text-1);
}
.external-send-target.wechat.active {
  border-color: #07c160;
  background: #07c160;
  color: #fff;
}
.external-send-target.dingtalk.active {
  border-color: #1677ff;
  background: #1677ff;
  color: #fff;
}
.external-send-target:disabled {
  opacity: 0.55;
  cursor: default;
}
.external-send-feedback {
  margin: 5px 0 0;
  color: var(--text-3);
  font-size: 11px;
  line-height: 1.4;
  text-align: right;
}
.input-area {
  flex: 0 0 auto;
  margin: 0 16px 14px;
  padding: 9px 14px 12px;
  border: 1px solid var(--line);
  border-radius: 16px;
  background: var(--bg-input);
  box-shadow: var(--shadow-soft);
  position: relative;
  z-index: 3;
  transition: border-color 160ms ease, box-shadow 160ms ease;
}
.input-area:focus-within {
  border-color: var(--primary);
  box-shadow: 0 0 0 3px rgba(var(--primary-rgb), 0.13), var(--shadow-soft);
}
/* 输入框高度拖拽热区：铺满顶部，仅通过 ns-resize 光标提示。 */
.input-resizer {
  height: 8px;
  margin: -9px -14px 7px;
  cursor: ns-resize;
  touch-action: none;
  user-select: none;
}
.input-shell {
  position: relative;
  border-radius: 12px;
}
.input {
  position: relative;
  display: block;
  box-sizing: border-box;
  width: 100%;
  height: 100%;
  border: none;
  outline: none;
  resize: none;
  /* PantryEmojiBlank 在首位（决议 #56）：内置 emoji 恒占 1.3em 空白槽，
     文字不在其 cmap 内自动落到系统字体；镜像层必须保持同一字体栈 */
  font-family:
    'PantryEmojiBlank',
    'PingFang SC',
    'Microsoft YaHei',
    'Noto Sans CJK SC',
    sans-serif;
  font-size: 14px;
  line-height: 1.5;
  background: transparent;
  color: var(--text-1);
  /* 顶部留白（决议 #61）：Win7 微软雅黑 ascent 偏高，line-height 的顶部 half-leading
     不足，首行字形与 placeholder 顶部会被裁几像素；镜像层须用同一 padding 保持对齐 */
  padding: 5px 0 0;
  user-select: text;
}
.input.mirror-active {
  color: transparent;
  caret-color: var(--text-1);
}
.input.mirror-active::selection {
  color: transparent;
  background: rgba(var(--primary-rgb), 0.18);
}
.input-mirror {
  position: absolute;
  inset: 0;
  overflow: hidden;
  pointer-events: none;
  /* 必须与 .input 的 padding 完全一致，否则镜像 emoji 与光标错位（决议 #61） */
  padding: 5px 0 0;
  color: var(--text-1);
  font-family:
    'PantryEmojiBlank',
    'PingFang SC',
    'Microsoft YaHei',
    'Noto Sans CJK SC',
    sans-serif;
  font-size: 14px;
  line-height: 1.5;
  white-space: pre-wrap;
  word-break: break-word;
  overflow-wrap: anywhere;
}
.input-mirror-content {
  min-height: 100%;
  padding: 0;
  will-change: transform;
}
/* emoji 占位槽：宽度由脚本按 textarea 字体逐字符测量，保证与底层文本逐一对齐；
   高度压在 1em 内不撑行高，图形绝对定位居中、允许少量视觉溢出 */
.mirror-emoji {
  position: relative;
  display: inline-block;
  height: 1em;
  vertical-align: -0.125em;
}
.mirror-emoji img {
  position: absolute;
  left: 50%;
  top: 50%;
  /* PantryEmojiBlank 生效时字符槽恒为 1.3em，图标恰好满槽（决议 #56）；
     字体加载失败时槽宽回落到系统字符宽，min() 让图标随槽缩小、对齐优先 */
  width: min(1.3em, 100%);
  height: auto;
  transform: translate(-50%, -52%);
  pointer-events: none;
}
.input-bar {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 12px;
  margin-top: 6px;
}
.counter {
  font-size: 11px;
  color: var(--text-3);
  margin-right: auto;
}
.send-hint {
  color: var(--text-2);
  font-size: 12px;
  text-align: right;
}
.counter.over {
  color: var(--danger);
}
.send {
  flex: 0 0 auto;
  border: none;
  background: var(--primary);
  color: var(--on-primary);
  font-size: 13px;
  min-width: 76px;
  height: 32px;
  padding: 0 16px;
  border-radius: var(--radius-control);
  font-weight: 600;
  cursor: pointer;
  box-shadow: none;
  transition:
    filter 150ms ease,
    transform 90ms ease-out,
    box-shadow 150ms ease;
}
.send:hover:not(:disabled) {
  background: var(--primary-hover);
  box-shadow: none;
}
.send:active:not(:disabled) {
  transform: scale(0.97);
}
.send:disabled {
  background: var(--surface-selected);
  color: var(--text-3);
  cursor: default;
}
@media (prefers-reduced-motion: reduce) {
  .tool,
  .pk-popover button,
  .title-button .title,
  .head-btn,
  .profile-save,
  .send,
  .jump-latest {
    transition: none;
  }
  .tool:active:not(:disabled),
  .pk-popover button:active:not(:disabled),
  .head-btn:active,
  .profile-save:active:not(:disabled),
  .send:active:not(:disabled),
  .msg-menu button:active:not(:disabled),
  .jump-latest:active {
    transform: none;
  }
}

/* ---------- AI 改写弹层（决议 #324） ---------- */
.ai-scope { position: relative; }
.ai-polish-pop {
  animation: iris-pop-in 140ms ease-out;
  position: absolute;
  bottom: 44px;
  left: 0;
  min-width: 148px;
  box-sizing: border-box;
  background: var(--material-strong);
  border: 1px solid var(--line);
  border-radius: var(--radius-panel);
  box-shadow: var(--highlight-edge), var(--shadow-float);
  padding: 5px;
  z-index: 20;
}
.ai-polish-head {
  padding: 4px 10px 6px;
  font-size: var(--font-xs);
  color: var(--text-3);
}
.ai-polish-pop button {
  display: block;
  width: 100%;
  padding: 7px 10px;
  border: none;
  background: transparent;
  text-align: left;
  font-size: var(--font-sm);
  color: var(--text-1);
  border-radius: 8px;
  cursor: pointer;
}
.ai-polish-pop button:hover:not(:disabled) { background: var(--surface-hover); }
.ai-polish-pop button:disabled { opacity: 0.5; cursor: default; }
.ai-polish-hint {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 5px 10px 6px;
  font-size: var(--font-xs);
  color: var(--text-2);
}
.ai-polish-hint button {
  width: auto;
  padding: 2px 8px;
  color: var(--primary);
}

/* ---------- 输入中提示（决议 #321） ---------- */
.typing-line {
  display: inline-flex;
  align-items: center;
  font-size: var(--font-xs);
  color: var(--primary);
  opacity: 0.85;
}
.typing-dots {
  display: inline-flex;
  gap: 3px;
}
.typing-dots i {
  width: 4px;
  height: 4px;
  border-radius: 50%;
  background: currentColor;
}
@media (prefers-reduced-motion: no-preference) {
  .typing-dots i {
    animation: typing-bounce 1.1s ease-in-out infinite;
  }
  .typing-dots i:nth-child(2) { animation-delay: 0.15s; }
  .typing-dots i:nth-child(3) { animation-delay: 0.3s; }
  @keyframes typing-bounce {
    0%, 100% { opacity: 0.3; transform: translateY(0); }
    50% { opacity: 1; transform: translateY(-3px); }
  }
}

/* ---------- AI 总结弹窗（决议 #321） ---------- */
.ai-summary-mask {
  position: fixed;
  inset: 0;
  z-index: 60;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(15, 16, 24, 0.45);
}
.ai-summary-card {
  width: min(460px, calc(100vw - 64px));
  max-height: min(420px, calc(100vh - 96px));
  display: flex;
  flex-direction: column;
  background: var(--material-strong);
  border: 1px solid var(--line);
  border-radius: 8%;
  box-shadow: var(--highlight-edge), var(--shadow-float);
  overflow: hidden;
}
.ai-summary-card header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 16px;
  border-bottom: 1px solid var(--line);
  font-size: var(--font-md);
}
.ai-summary-close {
  display: inline-flex;
  padding: 4px;
  border: none;
  background: transparent;
  color: var(--text-2);
  cursor: pointer;
  border-radius: 8px;
}
.ai-summary-close:hover { background: var(--surface-hover); }
.ai-summary-body {
  padding: 14px 16px;
  overflow: auto;
  white-space: pre-wrap;
  word-break: break-word;
  font-size: var(--font-sm);
  line-height: 1.65;
  color: var(--text-1);
}
.ai-summary-body.is-loading,
.ai-summary-body.is-error {
  color: var(--text-2);
  white-space: normal;
}
.ai-summary-body.is-error { color: var(--danger, #d05050); }
.ai-summary-card footer {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  padding: 10px 16px;
  border-top: 1px solid var(--line);
}
.ai-summary-card footer button {
  padding: 6px 14px;
  font-size: var(--font-sm);
  border: 1px solid var(--line);
  border-radius: 8px;
  background: transparent;
  color: var(--text-1);
  cursor: pointer;
}
.ai-summary-card footer button:hover { background: var(--surface-hover); }
.ai-summary-card footer button.primary {
  background: var(--primary);
  border-color: var(--primary);
  color: #fff;
}
</style>

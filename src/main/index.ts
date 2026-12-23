import { AiReplier, buildPolishMessages, callChatCompletion, isPolishMode } from './services/ai-replier'
import { createFastTransfer, type FastTransfer } from './services/fast-transfer'
import { listMagpieModels, normalizeRouter, PiService, resolvePiCommand } from './services/pi/pi-service'
import { scanPiConfigs } from './services/pi/pi-config-scan'
import { ExternalSyncService, externalSyncScriptPath } from './services/external-sync'
import { RecordingService } from './services/recordings'
import { killProcessTree, spawnAgentProcess } from './services/agent/agent-process'
import { FaceService } from './services/face'
import { normalizeAi, normalizeClipboardFollow } from './store/app-state'
import { AcpAgentService } from './services/agent/agent-service'
import { AgentCoordinator } from './services/agent/agent-coordinator'
import { AgentTaskIpcController } from './services/agent/agent-task-ipc'
import { WorkTaskIpcController } from './services/work-task-ipc'
import { WorkTaskService } from './services/work-task-service'
import { WorkTaskSyncService } from './services/work-task-sync'
import { WorkTaskReminderService } from './services/work-task-reminders'
import { ForumService } from './services/forum'
import { isForumBoard, isForumEmoji, type ForumPayload } from '../shared/forum'
import type { ForumMediaPick } from '../shared/ipc'
import { ForumSyncService } from './services/forum-sync'
import { ForumRepo } from './store/forum-repo'
import { WorkTaskRepo } from './store/work-task-repo'
import { DirectoryTaskWorkspace } from './services/agent/directory-workspace'
import { GitTaskWorkspace } from './services/agent/git-worktree'
import { AgentRepo } from './store/agent-repo'
import { AgentTaskRepo } from './store/agent-task-repo'

/** AI 分身的间接挂载点：chat/groups 先建、AiReplier 后挂（避免循环依赖） */
const aiPortRef: {
  current: import('./services/ai-replier').AiPortHolder['current']
} = { current: null }
import { RangeScanScheduler } from './services/range-scan'
import { isDuelAction } from '../shared/duel'
import { truncateUtf8 } from './util/utf8'
import { DiagnosticsService, diagnosticEnvironment } from './services/diagnostics'
import { setupDiagnosticsUi } from './services/diagnostics-ui'
import { RemotePcService } from './services/remote-pc/service'
import { captureRemoteScreens } from './services/remote-pc/electron-capture'
import { isLanguage, setLanguage, tr } from '../i18n'
import {
  app,
  BrowserWindow,
  clipboard,
  desktopCapturer,
  dialog,
  globalShortcut,
  ipcMain,
  nativeImage,
  Notification,
  powerMonitor,
  protocol,
  screen,
  session,
  shell,
  systemPreferences,
  type Tray
} from 'electron'
import { networkInterfaces } from 'node:os'
import {
  accessSync,
  constants as fsConstants,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { copyFile, mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { basename, delimiter, dirname, extname, isAbsolute, join, resolve, sep } from 'node:path'
import {
  DEFAULT_CAPTURE_SHORTCUT,
  DEFAULT_SHOWHIDE_SHORTCUT,
  IpcChannels,
  IpcEvents,
  type AgentPermissionDecision,
  type AgentProfileUpdate,
  type AvatarSourcePick,
  type AppInfo,
  type AppSettingsPatch,
  type ConversationSearchOptions,
  type CaptureFailureReason,
  type DataExportOptions,
  type DataImportResult,
  type ExportFormat,
  type ForwardTarget,
  type FastTransferState,
  type GroupPatch,
  type ImageOcrResult,
  type ImageOcrSource,
  type ImageSourceBytes,
  type LockRequestedEvent,
  type LockVerifyResult,
  type FaceStatusView,
  type FaceVerifyResult,
  type MessageView,
  type MainWindowShownEvent,
  type NetState,
  type NudgeEvent,
  type NudgeResult,
  type PeerCleanupCandidate,
  type PeerView,
  type PiConfigSuggestion,
  type PiImageAttachment,
  type PiRuntimeStatus,
  type PiStartInput,
  type PiStartResult,
  type PiSessionView,
  type PiStateView,
  type ProfileSubmit,
  type ScanProgressView,
  type ScanRangeImportResult,
  type SettingsView,
  type ShareBrowseFailReason,
  type ShareBrowseResult,
  type ShareDownloadResult,
  type ShareGrantView,
  type ShareRecentUploadView,
  type ShareRootPickResult,
  type ShareUploadResult,
  type TableTextMeta,
  type TransferView,
  type ClipboardSendResult,
  type PolishResult,
  type ReminderInput,
  type SharePackageResult,
  type SummarizeResult,
  type UpdateAvailability
} from '../shared/ipc'
import {
  DEFAULT_TCP_PORT,
  DEFAULT_UDP_PORT,
  CAPS,
  DISCOVERY_PROBE_CAP,
  AVATAR_MAX_BYTES,
  AVATAR_MAX_DIMENSION,
  AVATAR_SOURCE_MAX_BYTES,
  GROUP_MAX_MEMBERS,
  LIMITS,
  MSG_TYPES,
  TABLE_TEXT_LIMIT_BYTES,
  SHARE_GET_AUTH_TTL,
  SHARE_GET_MAX_PATHS,
  SHARE_PATH_MAX,
  SHARE_PUT_MAX_BYTES,
  SHARE_REQ_TIMEOUT,
  CLIPBOARD_TEXT_LIMIT,
  isAvatarPresetValue,
  isPresenceStatus,
  isShareMode,
  nudgeStoneSupported,
  normalizeNudgeStyle,
  type ClipboardPayload,
  type Envelope,
  type SharePayload,
  type Platform,
  type RuntimeArch,
  type ScanRangeSummary,
  type TaskSyncPayload,
  type TypingPayload,
  type UpdateReqPayload
} from '../shared/protocol'
import { isAvatarHash } from '../shared/protocol'
import { avatarHashFromUrl } from '../shared/avatar-url'
import { inspectImageMetadata } from '../shared/image-metadata'
import { DEFAULT_IMAGE_EXTENSION, IMAGE_FILE_EXTENSIONS } from '../shared/media'
import {
  addSharedScanRanges,
  loadAppState,
  saveAppSettings,
  importScanRanges,
  saveProfile,
  saveProfileCaps,
  type AppState
} from './store/app-state'
import { refreshTrayLanguage, setupTray, stopTrayUnreadFlash, updateTrayUnread } from './windows/tray'
import { WindowDragController } from './windows/window-drag'
import { syncSettingsWindowLanguage, openSettingsWindow, syncSettingsWindowZoom, getSettingsWindow } from './windows/settings-window'
import { guandanRoot, openGuandanWindow, registerGuandanProtocol, type GuandanContext } from './windows/guandan-window'
import { GUANDAN_PORT, startGuandanServer, stopGuandanServer } from './games/guandan-server-process'
import {
  closeCaptureWindow,
  openCaptureWindow,
  showCaptureWindow
} from './windows/capture-window'
import { planCaptureGeometry } from './windows/capture-geometry'
import {
  captureFailureNotice,
  hideWindowForCapture,
  isWaylandSession,
  mergeChromiumFeature
} from './windows/capture-support'
import { openImageViewerWindow } from './windows/image-viewer-window'
import { showDesktopNudge } from './windows/desktop-effect-window'
import { fitImageViewerContent } from './windows/image-viewer-sizing'
import { showWindowForeground } from './windows/foreground'
import {
  incomingNotificationOptions,
  notificationIconPath,
  suppressIncomingToast
} from './notifications'
import { StickerRepo } from './store/sticker-repo'
import { buildCidrHostPlan, ipInCidr, normalizeCidr, parseCidr } from './net/cidr'
import { TransferRepo } from './store/transfer-repo'
import { GroupRepo } from './store/group-repo'
import { FilesService } from './services/files'
import { GroupsService } from './services/groups'
import { ForwardService } from './services/forward'
import { PorterService } from './services/porter'
import { SearchService } from './services/search'
import { hashLockPin, isLockPin, isLockPinHash, verifyLockPin } from './services/app-lock'
import { openDatabase, openMemoryDatabase, type AppDatabase } from './store/db'
import { PeersRepo } from './store/peers-repo'
import { ShareGrantsRepo } from './store/share-grants-repo'
import {
  evaluateShareRoot,
  ShareDownloadGate,
  shareDownloadDirName,
  ShareService
} from './services/share'
import { ConvRepo } from './store/conv-repo'
import { MsgRepo, msgRowToView } from './store/msg-repo'
import { LocalApiServer } from './local-api/server'
import type { LocalApiPort } from './local-api/ports'
import { FavoriteRepo } from './store/favorite-repo'
import { QueueRepo } from './store/queue-repo'
import { DedupRepo } from './store/dedup-repo'
import { UdpChannel } from './net/udp'
import { PeerRegistry } from './net/peer-registry'
import { Discovery, type ManualPeer } from './net/discovery'
import { RangeSync } from './net/range-sync'
import { Messenger } from './net/messenger'
import { PeerClock } from './net/peer-clock'
import { makeEnvelope } from './net/codec'
import { ChatService } from './services/chat'
import { DuelService } from './services/duel'
import { ImageOcrResultCache } from './services/image-ocr-cache'
import { ImagePreviewService } from './services/image-preview'
import { getImageViewerNavigation } from './services/image-navigation'
import { AvatarStore } from './services/avatar-store'
import { AvatarService } from './services/avatars'
import type { PeerRecord } from './net/peer-registry'
import { filterImagePickerPaths, IMAGE_PICKER_EXTENSIONS } from './util/image-picker'
import { isPathInsideAny, PathGrantStore } from './util/path-policy'
import { resolveDevRendererUrl } from './util/renderer-url'
import { canServeUpdates } from './util/release-format'
import { measureUploadPaths } from './util/upload-measure'
import { isWindows7 } from './util/windows-version'
import { RemoteViewWindows } from './windows/remote-view-window'
import type { ScreenPayload } from '../shared/protocol'
import { applyWindowZoom } from './util/window-zoom'
import {
  findLocalUpdatePackage,
  pickUpdateSource,
  staleUpdatePackages,
  shouldServeUpdateRequest,
  updatePackageVersionFromName,
  UpdateRequestGate
} from './services/updater'
import { compareSemver } from './util/semver'
import { spawn } from 'node:child_process'

// Win7（NT 6.1）终端为统一 VM 部署，虚拟显卡驱动不可靠；UOS/Debian 目标机多国产 GPU 或旧驱动，
// GPU 进程频报 ContextResult::kTransientFailure —— 两者默认软渲染（tech-design §9，决议 #55/#231）
const WINDOWS7 = isWindows7()
const SOFTWARE_RENDERING = WINDOWS7 || process.platform === 'linux'
if (SOFTWARE_RENDERING) {
  app.disableHardwareAcceleration()
}

// Electron 22 在 Wayland 上需要显式启用 PipeWire capturer 才能通过系统 portal 选屏。
// 这里只补能力，startCapture 仍会实际探测；Wayland 不再等同于“不可截图”。
const WAYLAND_SESSION = isWaylandSession()
if (WAYLAND_SESSION) {
  const features = mergeChromiumFeature(
    app.commandLine.getSwitchValue('enable-features'),
    'WebRTCPipeWireCapturer'
  )
  app.commandLine.appendSwitch('enable-features', features)
}

// 受管头像使用固定 authority + 哈希路径；提前登记为标准安全 scheme，确保 Chrome 108
// 在 Windows / Linux / macOS 上按同一规则解析后再交给受限文件协议处理器。
protocol.registerSchemesAsPrivileged([
  { scheme: 'pantry-avatar', privileges: { standard: true, secure: true } },
  // 内嵌掼蛋静态包：标准协议 + 安全上下文，模块 Worker 与相对路径才能正常工作。
  { scheme: 'yangge-game', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
  // 人脸模型只读本地权重；标准 + fetch 权限后 face-api 才能加载 manifest。
  { scheme: 'yangge-face', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
  // 小树林论坛附件：只读本机论坛媒体缓存，标准协议便于 <img>/<video> 直接取流。
  { scheme: 'forum-media', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }
])

// 纯内网 IP 工具：全局禁用代理、强制直连（决议 #78）。不走系统/环境代理，
// 也不开放任何代理配置——代理对内网通信无意义，只会增加连接失败与信息泄漏面。
app.commandLine.appendSwitch('no-proxy-server')

// 运行时应用名固定为中文（决议 #60）：productName 已改 ASCII "Teahouse" 以保证
// 安装路径无中文（/opt/Teahouse 等），但 userData 目录（已有用户数据所在）与
// 系统通知标题必须保持「茶话间」——setName 必须在任何 getPath('userData') 之前。
app.setName('阳鸽')
// Windows 通知/任务栏归属名（决议 #66）：不设则 Win10/11 的 toast 顶部显示默认
// "electron.app.Teahouse"；设为 appId，与 NSIS 安装的快捷方式 AUMID 一致，显示为「茶话间」。
if (process.platform === 'win32') app.setAppUserModelId('com.yangge.app')

// 本机双实例联调：PANTRY_USER_DATA 隔离数据目录（同时绕开单实例锁），见 README「开发」
if (process.env['PANTRY_USER_DATA']) {
  app.setPath('userData', resolve(process.env['PANTRY_USER_DATA']))
}

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  const diagnostics = new DiagnosticsService(join(app.getPath('userData'), 'logs'))
  void diagnostics.ready.then(() => diagnostics.record('app.start', { version: app.getVersion() }))
  process.on('uncaughtExceptionMonitor', error => diagnostics.fatal(error))
  app.on('web-contents-created', (_event, contents) => {
    // Electron 22 隔离世界收不到页面的 error/rejection；从 Chromium 异常通知只提取类型和行号。
    contents.on('console-message', (_event, level, message, line) => {
      if (level < 2) return
      const match = /^Uncaught (?:\(in promise\) )?(Error|TypeError|RangeError|ReferenceError|SyntaxError|URIError|EvalError)\b/.exec(message.slice(0, 100))
      if (match) diagnostics.record('renderer.error', { kind: 'error', windowId: contents.id, line }, { name: match[1] })
    })
    contents.on('render-process-gone', (_event, details) => diagnostics.record('process.exit', {
      process: 'renderer', reason: details.reason, exitCode: details.exitCode, windowId: contents.id
    }))
    contents.on('preload-error', (_event, _path, error) => diagnostics.record('renderer.error', { stage: 'prepare', windowId: contents.id }, error))
    contents.on('unresponsive', () => diagnostics.record('window.health', { status: 'unresponsive', windowId: contents.id }))
    contents.on('responsive', () => diagnostics.record('window.health', { status: 'responsive', windowId: contents.id }))
    contents.on('did-fail-load', (_event, code) => diagnostics.record('window.health', { stage: 'load', status: 'failed', exitCode: code, windowId: contents.id }))
  })
  app.on('child-process-gone', (_event, details) => diagnostics.record('process.exit', {
    process: details.type.toLowerCase(), reason: details.reason, exitCode: details.exitCode
  }))
  let databaseMode = 'unavailable'
  let tcpStatus = 'starting'
  let captureStatus = 'unknown'
  let mainWindow: BrowserWindow | null = null

  // ---- 网络栈（环境变量仅供本机联调覆盖；正式端口从设置读取，重启生效） ----
  const envUdpPort = parsePort(process.env['PANTRY_UDP_PORT'])
  const envTcpPort = parsePort(process.env['PANTRY_TCP_PORT'])
  let udpPort = envUdpPort ?? DEFAULT_UDP_PORT
  let tcpPort = envTcpPort ?? DEFAULT_TCP_PORT
  const manualPeers: ManualPeer[] = (process.env['PANTRY_PEERS'] ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0)
    .map((item) => {
      const [host, port] = item.split(':')
      return { host, port: Number(port) || DEFAULT_UDP_PORT }
    })

  const netState: NetState = { ok: false, udpPort, error: '' }
  const IMAGE_SOURCE_MAX_BYTES = 25 * 1024 * 1024
  const GLOBAL_SCAN_PROGRESS_PUSH_INTERVAL = 200

  function isAgentPermissionDecision(value: unknown): value is AgentPermissionDecision {
    return value === 'allow_once' || value === 'allow_session' ||
      value === 'reject_once' || value === 'reject_session'
  }
  const IMAGE_EXTS = new Set<string>(IMAGE_FILE_EXTENSIONS)
  const AVATAR_PICKER_EXTENSIONS = ['png', 'jpg', 'jpeg', 'webp', 'bmp']
  const IMAGE_SEND_MAX_BYTES = 20 * 1024 * 1024
  const imageOcrCache = new ImageOcrResultCache()
  const rendererPathGrants = new PathGrantStore()
  const stickerImportPathGrants = new PathGrantStore()
  const updateRequestGate = new UpdateRequestGate()
  const shareDownloadGate = new ShareDownloadGate()
  /** 本机发出的 list / get 在等应答（决议 #275）：reqId → 决议函数，超时由发起方自行清理 */
  const sharePending = new Map<string, (payload: SharePayload | null) => void>()
  /** peerId → 正在等待的 get reqId，便于 offer 到货时提前收口 */
  const shareGetReq = new Map<string, string>()
  let discovery: Discovery | null = null
  let registry: PeerRegistry | null = null
  let messenger: Messenger | null = null
  const remarks = new Map<string, string>()
  let db: AppDatabase | null = null
  let peersRepo: PeersRepo | null = null
  let persistTimer: ReturnType<typeof setTimeout> | null = null
  let chat: ChatService | null = null
  let duel: DuelService | null = null
  let files: FilesService | null = null
  /** 独立 Pi 编程会话；与旧 ACP Agent 完全分离。 */
  let piService: PiService | null = null
  let faceService: FaceService | null = null
  /** 高速通道与旧栈并存；启动失败时保持 null，聊天附件仍走旧栈。 */
  let fast: FastTransfer | null = null
  /** 入站高速报价：transferId → 渲染层确认结果。超时按拒绝处理。 */
  const pendingFastOffers = new Map<string, (accepted: boolean) => void>()
  let groups: GroupsService | null = null
  let groupRepo: GroupRepo | null = null
  let avatars: AvatarService | null = null
  let forward: ForwardService | null = null
  let porter: PorterService | null = null
  let search: SearchService | null = null
  let msgRepoRef: MsgRepo | null = null
  let localApiServer: LocalApiServer | null = null
  let localApiChain: Promise<void> = Promise.resolve()
  let remotePcService: RemotePcService | null = null
  let favoriteRepo: FavoriteRepo | null = null
  let stickerRepo: StickerRepo | null = null
  let shareGrantsRepo: ShareGrantsRepo | null = null
  let share: ShareService | null = null
  let agentService: AcpAgentService | null = null
  let agentCoordinator: AgentCoordinator | null = null
  let agentTaskController: AgentTaskIpcController | null = null
  let workTaskService: WorkTaskService | null = null
  let workTaskSync: WorkTaskSyncService | null = null
  let workTaskController: WorkTaskIpcController | null = null
  let workTaskReminders: WorkTaskReminderService | null = null
  let forumService: ForumService | null = null
  let forumSync: ForumSyncService | null = null
  let capturing = false
  let pruneTimer: ReturnType<typeof setInterval> | null = null
  let forumSyncTimer: ReturnType<typeof setInterval> | null = null
  let avatarPruneTimer: ReturnType<typeof setTimeout> | null = null
  let appState: AppState | null = null
  // 锁屏期间系统通知只显示“收到一条新消息”，避免锁屏遮住了窗口却从右下角泄露正文。
  let lockScreenActive = false
  let rangeSync: RangeSync | null = null
  const remoteView = new RemoteViewWindows(() => mainWindow, () => {
    if (!appState || !remoteView.service) return
    const caps = [...appState.profile.caps.filter(cap => cap !== CAPS.remoteView && cap !== CAPS.remoteShare), ...remoteView.capabilities()]
    if (!saveProfileCaps(appState, caps)) return
    discovery?.announceProfile()
  }, async () => {
    diagnostics.record('capture.state', { kind: 'screen', status: 'starting' })
    await diagnostics.flush()
  })
  let tray: Tray | null = null
  let isQuitting = false
  let nudgeShakeOrigin: [number, number] | null = null
  let nudgeShakeTimers: Array<ReturnType<typeof setTimeout>> = []
  let rangeScanner: RangeScanScheduler | null = null
  let globalScanSeq = 0
  let lastGlobalScanProgressPushAt = 0
  let globalScanProgress: ScanProgressView = {
    scanId: 0,
    status: 'idle',
    running: false,
    done: 0,
    total: 0,
    rangeCount: 0,
    startedAt: 0,
    finishedAt: 0
  }

  function parsePort(value: string | undefined): number | null {
    if (!value) return null
    const n = Number(value)
    return Number.isInteger(n) && n >= 1 && n <= 65535 ? n : null
  }

  function parsePortValue(value: unknown): number | null {
    const n = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN
    return Number.isInteger(n) && n >= 1 && n <= 65535 ? n : null
  }

  function parseImageDimension(value: unknown): number | null {
    const n = typeof value === 'number' ? value : NaN
    return Number.isFinite(n) && n > 0 && n <= 100000 ? Math.floor(n) : null
  }

  function parseTableTextMeta(value: unknown): TableTextMeta | undefined | null {
    if (value === undefined || value === null) return undefined
    if (typeof value !== 'object' || Array.isArray(value)) return null
    const raw = value as { tableText?: unknown; tableTextTruncated?: unknown }
    if (typeof raw.tableText !== 'string' || raw.tableText.length === 0) return null
    if (raw.tableTextTruncated !== undefined && typeof raw.tableTextTruncated !== 'boolean') {
      return null
    }
    const truncated = truncateUtf8(raw.tableText, TABLE_TEXT_LIMIT_BYTES)
    return {
      tableText: truncated.text,
      ...(raw.tableTextTruncated || truncated.truncated ? { tableTextTruncated: true } : {})
    }
  }

  /** Linux 窗口图标（决议 #58）：显式设置 _NET_WM_ICON，任务栏不依赖桌面环境的 desktop 关联 */
  function linuxWindowIcon(): { icon: string } | Record<string, never> {
    if (process.platform !== 'linux') return {}
    const icon = app.isPackaged
      ? join(process.resourcesPath, 'icons/pantry.png')
      : join(app.getAppPath(), 'build/icons/linux/256x256.png')
    return { icon }
  }

  function systemNotificationIcon(): string | undefined {
    const icon = notificationIconPath({
      platform: process.platform,
      isPackaged: app.isPackaged,
      resourcesPath: process.resourcesPath,
      appPath: app.getAppPath()
    })
    return icon && existsSync(icon) ? icon : undefined
  }

  function writeClipboardImage(bytes: ArrayBuffer): boolean {
    if (bytes.byteLength === 0 || bytes.byteLength > 30 * 1024 * 1024) return false
    const image = nativeImage.createFromBuffer(Buffer.from(bytes))
    if (image.isEmpty()) return false
    clipboard.writeImage(image)
    return !clipboard.readImage().isEmpty()
  }

  function readClipboardImage(): ArrayBuffer | null {
    if (clipboard.readText().length > 0) return null
    const image = clipboard.readImage()
    if (image.isEmpty()) return null
    const png = image.toPNG()
    if (png.byteLength === 0 || png.byteLength > 30 * 1024 * 1024) return null
    return png.buffer.slice(png.byteOffset, png.byteOffset + png.byteLength)
  }

  // 文件默认保存目录：跨平台统一放「文档/teahouse」（决议 #159）。不用「下载/茶话间」——
  // 中文目录名在部分系统/命令行/跨平台工具链下编码兼容差，且收到的文件属长期归档、放文档更合语义。
  const defaultFileDir = (): string => join(app.getPath('documents'), 'teahouse')
  const imagesDir = (): string => join(app.getPath('userData'), 'data', 'images')
  const updatesDir = (): string => join(app.getPath('userData'), 'data', 'updates')
  const importedMediaDir = (): string => join(app.getPath('userData'), 'data', 'imported-media')
  const stickersDir = (): string => join(app.getPath('userData'), 'data', 'stickers')
  const imageThumbnailsDir = (): string => join(app.getPath('userData'), 'data', 'image-thumbnails')
  const avatarsDir = (): string => join(app.getPath('userData'), 'data', 'avatars')
  const dataRoot = (): string => join(app.getPath('userData'), 'data')
  const managedMediaRoots = (): string[] => [imagesDir(), importedMediaDir(), stickersDir()]
  const managedStickerRoots = (): string[] => [stickersDir(), importedMediaDir()]
  const imagePreview = new ImagePreviewService(imageThumbnailsDir())
  const avatarStore = new AvatarStore(avatarsDir())

  function broadcastAvatarReady(hash: string): void {
    if (!isAvatarHash(hash)) return
    for (const win of BrowserWindow.getAllWindows()) {
      win.webContents.send(IpcEvents.avatarReady, hash)
    }
  }

  function referencedAvatarHashes(): string[] {
    const hashes = new Set<string>()
    const selfHash = appState?.config.avatarHash
    if (isAvatarHash(selfHash)) hashes.add(selfHash)
    for (const record of registry?.values() ?? []) {
      if (isAvatarHash(record.profile.avatarHash)) hashes.add(record.profile.avatarHash)
    }
    for (const group of groupRepo?.list() ?? []) {
      if (isAvatarHash(group.avatarHash)) hashes.add(group.avatarHash)
    }
    return [...hashes]
  }

  function scheduleAvatarPrune(): void {
    if (avatarPruneTimer) clearTimeout(avatarPruneTimer)
    avatarPruneTimer = setTimeout(() => {
      avatarPruneTimer = null
      void avatarStore.prune(referencedAvatarHashes())
    }, 1_000)
    avatarPruneTimer.unref?.()
  }

  function avatarMime(
    format: 'png' | 'jpeg' | 'webp' | 'bmp'
  ): Extract<AvatarSourcePick, { ok: true }>['mime'] {
    if (format === 'jpeg') return 'image/jpeg'
    if (format === 'png') return 'image/png'
    if (format === 'bmp') return 'image/bmp'
    return 'image/webp'
  }

  async function stageOutgoingImagePath(sourcePath: string): Promise<string | null> {
    try {
      const ext = IMAGE_EXTS.has(extname(sourcePath).toLowerCase())
        ? extname(sourcePath).toLowerCase()
        : DEFAULT_IMAGE_EXTENSION
      const dir = join(imagesDir(), 'out')
      await mkdir(dir, { recursive: true })
      const staged = join(dir, `${randomUUID()}${ext}`)
      await copyFile(sourcePath, staged)
      return staged
    } catch {
      return null
    }
  }

  function parseImageSendTarget(value: unknown): string | null {
    return typeof value === 'string' && value.length > 0 && value.length <= 64 ? value : null
  }

  function parseImageSendName(value: unknown): string | null {
    return typeof value === 'string' && value.length > 0 && value.length <= 128 ? value : null
  }

  function parseImageSendBytes(value: unknown): ArrayBuffer | null {
    if (!(value instanceof ArrayBuffer) || value.byteLength === 0) return null
    return value.byteLength <= IMAGE_SEND_MAX_BYTES ? value : null
  }

  function parseImageOfferPath(value: unknown, maxLength = 2048): string | null {
    if (typeof value !== 'string' || value.length === 0 || value.length > maxLength) return null
    if (value.includes('\0')) return null
    return IMAGE_EXTS.has(extname(value).toLowerCase()) ? value : null
  }

  function outgoingImageExt(name: string): string {
    const ext = extname(name).toLowerCase()
    return IMAGE_EXTS.has(ext) ? ext : DEFAULT_IMAGE_EXTENSION
  }

  async function stageImageBytes(name: string, bytes: ArrayBuffer): Promise<string> {
    const dir = join(imagesDir(), 'out')
    await mkdir(dir, { recursive: true })
    const path = join(dir, `${randomUUID()}${outgoingImageExt(name)}`)
    await writeFile(path, Buffer.from(bytes))
    return path
  }

  type OfferImagePaths = (
    targetId: string,
    paths: string[],
    want: 'file' | 'image',
    tableTextMeta?: TableTextMeta
  ) => Promise<MessageView | null> | undefined

  async function handleImageBytes(
    target: unknown,
    nameValue: unknown,
    bytesValue: unknown,
    tableText: unknown,
    offer: OfferImagePaths
  ): Promise<MessageView | null> {
    const targetId = parseImageSendTarget(target)
    const name = parseImageSendName(nameValue)
    const bytes = parseImageSendBytes(bytesValue)
    if (!targetId || !name || !bytes) return null
    const tableTextMeta = parseTableTextMeta(tableText)
    if (tableTextMeta === null) return null
    if (!files?.canSend()) return null
    const want = imagePreview.isInlineNamedBytes(name, bytes) ? 'image' : 'file'
    const path = await stageImageBytes(name, bytes)
    return (await offer(targetId, [path], want, want === 'image' ? tableTextMeta : undefined)) ?? null
  }

  async function offerImagePath(
    targetId: string,
    path: string,
    offer: OfferImagePaths
  ): Promise<MessageView | null> {
    const staged = await stageOutgoingImagePath(path)
    if (!staged) return null
    const want = (await imagePreview.inspectInlinePath(staged)) ? 'image' : 'file'
    return (await offer(targetId, [staged], want)) ?? null
  }

  async function handleImagePath(
    senderId: number,
    target: unknown,
    pathValue: unknown,
    offer: OfferImagePaths
  ): Promise<MessageView | null> {
    const targetId = parseImageSendTarget(target)
    const path = parseImageOfferPath(pathValue)
    if (!targetId || !path) return null
    if (!files?.canSend()) return null
    if (!rendererPathGrants.consume(senderId, [path])) return null
    return offerImagePath(targetId, path, offer)
  }

  function managedTransferMediaView(transferId: string): TransferView | null {
    const view = files?.transferView(transferId)
    if (!view?.savedPath) return null
    // 接收方的图要下载完（done）才落盘存在；发送方的图自始在本地受管目录，
    // 传输未完成（offering/accepted）也应能即时预览——否则发图瞬间取图被拒 → broken（issue #3，决议 #165）。
    if (view.direction === 'in' && view.status !== 'done') return null
    const msg = msgRepoRef?.get(view.msgId)
    if (!msg || (msg.kind !== 'image' && msg.kind !== 'sticker')) return null
    if (!isPathInsideAny(view.savedPath, managedMediaRoots())) return null
    return view
  }

  async function managedInlineImageView(
    transferId: string
  ): Promise<{ view: TransferView; width: number; height: number; animated: boolean } | null> {
    const view = managedTransferMediaView(transferId)
    if (!view) return null
    const metadata = await imagePreview.inspectInlinePath(view.savedPath)
    if (!metadata) return null
    return {
      view,
      width: metadata.width,
      height: metadata.height,
      animated: metadata.animated
    }
  }

  async function readStickerSource(path: string): Promise<ImageSourceBytes | null> {
    try {
      const buf = await readFile(path)
      if (buf.length === 0 || buf.length > IMAGE_SOURCE_MAX_BYTES) return null
      const metadata = imagePreview.isInlineNamedBytes(path, buf)
      if (!metadata) return null
      return {
        bytes: buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
        ext: extname(path).toLowerCase() || '.png',
        width: metadata.width,
        height: metadata.height,
        animated: metadata.animated
      }
    } catch {
      return null
    }
  }

  function showMainWindow(options: { forceForeground?: boolean } = {}): void {
    if (!mainWindow) return
    showWindowForeground(mainWindow, options)
  }

  // 锁屏请求是“主进程 → 渲染层”的单向门闩：窗口隐藏/最小化/系统锁屏/手动锁定都会走这里。
  // 截图隐藏主窗只短暂让出画面，不应把用户锁在门外，因此单独抑制一次 hide。
  let suppressLockOnHide = false
  let blurLockTimer: ReturnType<typeof setTimeout> | null = null
  let appBlurHookInstalled = false
  // 设置窗从创建到 ready-to-show 期间主窗会短暂失焦；这段过渡期不锁。
  let suppressBlurLockUntil = 0
  function requestAppLock(reason: LockRequestedEvent['reason']): boolean {
    if (isQuitting) return false
    const config = appState?.config
    if (!config?.lockEnabled || !isLockPinHash(config.lockPinHash)) return false
    lockScreenActive = true
    // 设置窗在锁屏时一并收起，避免绕过主窗锁屏查看资料。
    getSettingsWindow()?.close()
    if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) {
      mainWindow.webContents.send(IpcEvents.lockRequested, { reason } satisfies LockRequestedEvent)
    }
    return true
  }

  function clearNudgeShake(restore: boolean): void {
    for (const timer of nudgeShakeTimers) clearTimeout(timer)
    nudgeShakeTimers = []
    if (restore && nudgeShakeOrigin && mainWindow && !mainWindow.isDestroyed()) {
      try {
        mainWindow.setPosition(nudgeShakeOrigin[0], nudgeShakeOrigin[1])
      } catch {
        // 窗口可能正在销毁或由系统接管位置；震动是提示，不影响主流程。
      }
    }
    nudgeShakeOrigin = null
  }

  function fallbackNudgeAttention(win: BrowserWindow): void {
    if (process.platform === 'darwin') app.dock?.bounce('informational')
    else win.flashFrame(true)
  }

  function shakeMainWindowForNudge(): void {
    if (!mainWindow || mainWindow.isDestroyed()) return
    showMainWindow({ forceForeground: true })
    const win = mainWindow
    if (win.isMaximized() || win.isFullScreen()) {
      fallbackNudgeAttention(win)
      return
    }

    clearNudgeShake(true)
    const [originX, originY] = win.getPosition()
    nudgeShakeOrigin = [originX, originY]
    const offsets = [0, 12, -10, 8, -6, 4, -2, 0]
    nudgeShakeTimers = offsets.map((dx, index) => {
      const timer = setTimeout(() => {
        if (!mainWindow || win.isDestroyed()) {
          clearNudgeShake(false)
          return
        }
        try {
          win.setPosition(originX + dx, originY)
        } catch {
          clearNudgeShake(false)
          return
        }
        if (index === offsets.length - 1) {
          nudgeShakeTimers = []
          nudgeShakeOrigin = null
        }
      }, index * 45)
      timer.unref?.()
      return timer
    })
  }

  function mainWindowTitle(): string {
    const nick = appState?.config.setupDone ? appState.config.nick.trim() : ''
    return nick ? `${nick}-阳鸽` : tr('阳鸽')
  }

  function updateMainWindowTitle(): void {
    mainWindow?.setTitle(mainWindowTitle())
  }

  function currentLocalIpv4(): string {
    for (const list of Object.values(networkInterfaces())) {
      for (const addr of list ?? []) {
        if (addr.family === 'IPv4' && !addr.internal) return addr.address
      }
    }
    return '127.0.0.1'
  }

  function toggleMainWindow(): void {
    if (!mainWindow) return
    if (mainWindow.isVisible() && mainWindow.isFocused()) {
      mainWindow.hide()
      return
    }
    showMainWindow()
  }

  function syncMainWindowZoom(): void {
    applyWindowZoom(mainWindow?.webContents, settingsView().fontScale)
  }

  /**
   * 多窗口共享的事件（决议 #283）：文件柜窗口同样要节点在线状态与传输进度，
   * 否则它的同事列表与进度行只能靠轮询。未订阅的窗口收到即丢弃，成本可忽略。
   */
  function broadcastEvent(channel: string, payload: unknown): void {
    for (const win of BrowserWindow.getAllWindows()) {
      if (win.isDestroyed() || win.webContents.isDestroyed()) continue
      win.webContents.send(channel, payload)
    }
  }

  function broadcastSettings(): SettingsView {
    const view = settingsView()
    syncMainWindowZoom()
    syncSettingsWindowZoom(view.fontScale)
    for (const win of BrowserWindow.getAllWindows()) {
      win.webContents.send(IpcEvents.settingsUpdated, view)
    }
    return view
  }

  function normalizeShortcut(input: unknown): string | null {
    if (typeof input !== 'string') return null
    const value = input.trim()
    if (value.length > 64) return null
    // Electron accelerator 只需字母、数字、空格、+、-；空串表示禁用。
    return /^[A-Za-z0-9+\- ]*$/.test(value) ? value : null
  }

  function normalizeExportOptions(input: unknown): DataExportOptions | undefined {
    if (typeof input !== 'object' || input === null) return undefined
    const raw = input as Record<string, unknown>
    const out: DataExportOptions = {}
    if (typeof raw.convId === 'string' && raw.convId.length > 0 && raw.convId.length <= 128) {
      out.convId = raw.convId
    }
    if (typeof raw.fromTs === 'number' && Number.isFinite(raw.fromTs) && raw.fromTs >= 0) {
      out.fromTs = Math.floor(raw.fromTs)
    }
    if (typeof raw.toTs === 'number' && Number.isFinite(raw.toTs) && raw.toTs >= 0) {
      out.toTs = Math.floor(raw.toTs)
    }
    return Object.keys(out).length > 0 ? out : undefined
  }

  function normalizeConversationSearch(input: unknown): ConversationSearchOptions | null {
    if (typeof input !== 'object' || input === null) return null
    const raw = input as Record<string, unknown>
    if (typeof raw.convId !== 'string' || raw.convId.length === 0 || raw.convId.length > 128) {
      return null
    }
    if (typeof raw.query !== 'string' || raw.query.length > 128) return null
    const kind =
      raw.kind === 'image' || raw.kind === 'file' || raw.kind === 'all' ? raw.kind : 'all'
    const out: ConversationSearchOptions = {
      convId: raw.convId,
      query: raw.query,
      kind
    }
    if (typeof raw.fromTs === 'number' && Number.isFinite(raw.fromTs) && raw.fromTs >= 0) {
      out.fromTs = Math.floor(raw.fromTs)
    }
    if (typeof raw.toTs === 'number' && Number.isFinite(raw.toTs) && raw.toTs >= 0) {
      out.toTs = Math.floor(raw.toTs)
    }
    if (typeof raw.limit === 'number' && Number.isInteger(raw.limit)) {
      out.limit = Math.max(1, Math.min(raw.limit, 100))
    }
    return out
  }

  /** 全局快捷键注册结果（决议 #57）：随 SettingsView 回传，设置页据此提示"被系统占用" */
  const shortcutStatus = { capture: true, showHide: true }

  function tryRegisterShortcut(accelerator: string, handler: () => void, label: string): boolean {
    try {
      const ok = globalShortcut.register(accelerator, handler)
      if (!ok) console.warn(`[shortcut] ${label}快捷键注册失败（可能被系统占用）：`, accelerator)
      return ok
    } catch {
      // 非法 accelerator（手填旧配置/导入数据）不致命，按注册失败处理
      console.warn(`[shortcut] ${label}快捷键格式无效：`, accelerator)
      return false
    }
  }

  function registerGlobalShortcuts(): void {
    const cfg = appState?.config
    if (!cfg) return
    globalShortcut.unregisterAll()
    const captureShortcut = cfg.captureShortcut.trim()
    shortcutStatus.capture = captureShortcut
      ? tryRegisterShortcut(captureShortcut, () => void startCapture(), '截图')
      : true
    const showHideShortcut = cfg.showHideShortcut.trim()
    shortcutStatus.showHide = showHideShortcut
      ? tryRegisterShortcut(showHideShortcut, () => toggleMainWindow(), '显示/隐藏')
      : true
  }

  function applyAutoLaunch(enabled: boolean): void {
    if (process.env['PANTRY_SMOKE']) return
    if (!app.isPackaged) return
    try {
      if (process.platform === 'linux') {
        const dir = join(app.getPath('home'), '.config', 'autostart')
        const file = join(dir, 'pantry.desktop')
        if (!enabled) {
          rmSync(file, { force: true })
          return
        }
        mkdirSync(dir, { recursive: true })
        const content = [
          '[Desktop Entry]',
          'Type=Application',
          'Name=阳鸽',
          `Exec="${process.execPath}"`,
          'Terminal=false',
          'X-GNOME-Autostart-enabled=true',
          ''
        ].join('\n')
        // 内容未变则跳过写入：此前每次启动无条件重写 autostart 文件，
        // UOS/部分桌面会检测到写入并弹"茶话间 正在设置开机自启动"提示（决议 #79）
        const existing = existsSync(file) ? readFileSync(file, 'utf8') : ''
        if (existing !== content) writeFileSync(file, content)
        return
      }
      app.setLoginItemSettings({ openAtLogin: enabled, openAsHidden: true })
    } catch (err) {
      console.warn('[system] 开机自启设置失败：', err)
    }
  }

  function toPeerView(record: PeerRecord): PeerView {
    return {
      nodeId: record.profile.nodeId,
      nick: record.profile.nick,
      remark: remarks.get(record.profile.nodeId) ?? '',
      company: record.profile.company,
      dept: record.profile.dept,
      team: record.profile.team,
      avatar: record.profile.avatar,
      avatarHash: record.profile.avatarHash ?? '',
      host: record.profile.host,
      platform: record.profile.platform,
      ip: record.ip,
      online: record.online,
      away: record.online ? record.away === true : undefined,
      status: record.online ? record.status : undefined,
      fastPort: record.online ? record.fastPort : undefined,
      lastSeen: record.lastSeen,
      ver: record.profile.ver,
      caps: Array.isArray(record.profile.caps) ? record.profile.caps : []
    }
  }

  function resolvePeerDisplayName(nodeId: string): string {
    const remark = remarks.get(nodeId)?.trim()
    if (remark) return remark
    return registry?.get(nodeId)?.profile.nick.trim() ?? ''
  }

  function peerViews(): PeerView[] {
    return registry ? registry.list().map(toPeerView) : []
  }

  /** 掼蛋联机大厅的上下文：本机昵称/地址/端口 + 在线同事，开局前一次性注入游戏窗口。 */
  function guandanContext(): GuandanContext {
    const peers = registry
      ? registry.values()
        .filter((record) => record.online && record.profile.nodeId !== appState?.nodeId)
        .slice(0, 30)
        .map((record) => ({
          nick: resolvePeerDisplayName(record.profile.nodeId) || record.profile.nick,
          ip: record.ip,
          avatar: record.profile.avatar,
          avatarHash: record.profile.avatarHash ?? ''
        }))
      : []
    return {
      nick: appState?.profile.nick ?? '',
      avatar: appState?.profile.avatar ?? -1,
      avatarHash: appState?.profile.avatarHash ?? '',
      ip: currentLocalIpv4(),
      port: GUANDAN_PORT,
      peers
    }
  }

  /** 局域网自更新（决议 #166）：在线节点里同平台、更高版本、可作源的最佳更新来源，无则 null。 */
  function currentUpdateSource(): ReturnType<typeof pickUpdateSource> {
    if (!appState || !registry) return null
    const self = { version: appState.profile.ver, platform: appState.profile.platform }
    const candidates = registry.values().map((r) => ({
      profile: r.profile,
      online: r.online,
      displayName: resolvePeerDisplayName(r.profile.nodeId)
    }))
    return pickUpdateSource(self, candidates)
  }

  /** 局域网自更新（决议 #166）：在线节点里同平台、更高版本、可作源的最佳更新来源，无则 null。 */
  function currentUpdateAvailability(): UpdateAvailability | null {
    if (!appState) return null
    const self = { version: appState.profile.ver, platform: appState.profile.platform }
    const src = currentUpdateSource()
    if (!src) return null
    return {
      nodeId: src.nodeId,
      fromName: src.fromName,
      version: src.version,
      currentVersion: self.version
    }
  }

  async function requestUpdatePackage(): Promise<boolean> {
    if (!appState || !messenger) return false
    // 狂点“同步更新”不能重复发起下载：已有待接收授权直接拒绝。
    if (updateRequestGate.hasPending()) return false
    const src = currentUpdateSource()
    if (!src) return false
    const arch = currentRuntimeArch()
    const token = updateRequestGate.begin({
      nodeId: src.nodeId,
      version: src.version,
      platform: src.platform,
      arch
    })
    try {
      const ok = await messenger.sendReliable(
        src.nodeId,
        makeEnvelope<UpdateReqPayload>(MSG_TYPES.update, appState.nodeId, {
          op: 'req',
          platform: appState.profile.platform,
          arch
        })
      )
      if (!ok) updateRequestGate.cancel(token)
      return ok
    } catch {
      updateRequestGate.cancel(token)
      return false
    }
  }

  /** 已接收完成、可一键安装的更新包（决议 #166 第三步）；安装是一次性消费。 */
  let readyUpdate: { version: string; path: string } | null = null

  /** 更新包接收完成：版本高于本机才提示安装，避免陈旧 / 改名包误触。 */
  function onReadyUpdatePackage(path: string): void {
    if (!appState) return
    const version = updatePackageVersionFromName(basename(path))
    if (!version || compareSemver(version, appState.profile.ver) <= 0) return
    const latest = currentUpdateSource()
    if (latest && compareSemver(latest.version, version) > 0) return
    readyUpdate = { version, path }
    mainWindow?.webContents.send(IpcEvents.updatePackageReady, { version })
  }

  /** 静默安装就绪包并退出（nsis per-user 免管理员授权）：安装器 detached 自跑，本进程退出让位。 */
  function installReadyUpdate(): boolean {
    const ready = readyUpdate
    if (!ready) return false
    const latest = currentUpdateSource()
    if (latest && compareSemver(latest.version, ready.version) > 0) {
      readyUpdate = null
      return false
    }
    try {
      const child = spawn(ready.path, ['/S'], { detached: true, stdio: 'ignore', cwd: dirname(ready.path) })
      child.unref()
      readyUpdate = null
      app.quit()
      return true
    } catch {
      return false
    }
  }

  function currentProtocolPlatform(): Platform {
    if (process.platform === 'win32') return 'win'
    if (process.platform === 'darwin') return 'mac'
    return 'linux'
  }

  function currentRuntimeArch(): RuntimeArch {
    if (process.arch === 'arm64') return 'arm64'
    if (process.arch === 'ia32') return 'ia32'
    return 'x64'
  }

  function updatePackagePath(version: string, platform: Platform, arch = currentRuntimeArch()): string | null {
    return findLocalUpdatePackage({
      dirs: [updatesDir(), join(app.getAppPath(), 'release')],
      version,
      platform,
      arch
    })
  }

  function canAdvertiseUpdateSource(): boolean {
    if (
      !canServeUpdates({
        platform: process.platform,
        isPackaged: app.isPackaged,
        env: process.env
      })
    ) {
      return false
    }
    return updatePackagePath(app.getVersion(), currentProtocolPlatform()) !== null
  }

  function handleUpdateRequest(env: Envelope<UpdateReqPayload>): void {
    if (!appState || !files || !registry) return
    const peer = registry.get(env.from)
    if (
      !shouldServeUpdateRequest(
        { version: appState.profile.ver, platform: appState.profile.platform },
        peer ?? null,
        env.payload.platform
      )
    ) {
      return
    }
    const packagePath = updatePackagePath(
      appState.profile.ver,
      appState.profile.platform,
      env.payload.arch ?? currentRuntimeArch()
    )
    if (!packagePath) return
    void files.offerUpdatePackage(env.from, packagePath)
  }

  /** 输入中提示（决议 #321）：尽力而为帧，按来源节流后推给渲染层展示 */
  const typingSeen = new Map<string, number>()
  function handleTypingFrame(env: Envelope<TypingPayload>): void {
    if (!registry || !appState) return
    if (env.payload?.to !== appState.nodeId) return
    if (!registry.get(env.from)) return
    const now = Date.now()
    const last = typingSeen.get(env.from) ?? 0
    if (now - last < 1_500) return
    typingSeen.set(env.from, now)
    for (const [id, at] of typingSeen) if (now - at > 30_000) typingSeen.delete(id)
    mainWindow?.webContents.send(IpcEvents.typing, { peerId: env.from })
  }

  /** 收到对方剪贴板（决议 #321）：写入本机剪贴板；手动发送落系统提示，跟随推送静默（决议 #326） */
  let followReceivedText: string | null = null
  function handleClipboardFrame(env: Envelope<ClipboardPayload>): void {
    if (!registry || !chat) return
    if (!registry.get(env.from)) return
    const text = env.payload?.text
    if (typeof text !== 'string' || !text.trim() || Buffer.byteLength(text, 'utf8') > CLIPBOARD_TEXT_LIMIT) return
    try {
      clipboard.writeText(text)
    } catch {
      return
    }
    followReceivedText = text
    if (env.payload?.silent) return
    chat.receiveClipboardTip(env.from, resolvePeerDisplayName(env.from) || env.from, env.ts)
  }

  /** 剪贴板跟随（决议 #326）：本机剪贴板文本变化即推给目标同事；写回内容不回推，防乒乓。
   *  切换目标后清空已发游标，当前剪贴板内容会立即同步给新目标。 */
  let followSentText: string | null = null
  let followTarget: string | null = null
  let followTimer: ReturnType<typeof setInterval> | null = null
  function setupClipboardFollow(): void {
    if (followTimer) return
    followTimer = setInterval(() => {
      const cfg = appState?.config.clipboardFollow
      if (!cfg?.enabled || !cfg.peerId || !chat) return
      if (!registry?.get(cfg.peerId)?.online) return
      if (followTarget !== cfg.peerId) {
        followTarget = cfg.peerId
        followSentText = null
      }
      let text: string
      try {
        text = clipboard.readText() ?? ''
      } catch {
        return
      }
      if (!text.trim() || text === followSentText || text === followReceivedText) return
      if (Buffer.byteLength(text, 'utf8') > CLIPBOARD_TEXT_LIMIT) return
      followSentText = text
      void chat?.sendClipboard(cfg.peerId, text, { silent: true })
    }, 1_500)
    followTimer.unref?.()
  }

  /** 自动离开状态（决议 #323）：锁屏或闲置 10 分钟即广播 away，恢复活动自动解除 */
  let awayActive = false
  let awayTimer: ReturnType<typeof setInterval> | null = null
  function setupAwayStatus(): void {
    if (awayTimer) return
    const IDLE_AWAY_MS = 600_000
    const evaluate = (): void => {
      let locked = false
      let idle = 0
      try {
        locked = powerMonitor.getSystemIdleState(1) === 'locked'
        idle = powerMonitor.getSystemIdleTime() * 1000
      } catch {
        return // 个别平台取不到就维持现状
      }
      const shouldAway = locked || idle >= IDLE_AWAY_MS
      if (shouldAway !== awayActive) {
        awayActive = shouldAway
        discovery?.setAway(shouldAway)
      }
    }
    powerMonitor.on('lock-screen', () => {
      awayActive = true
      discovery?.setAway(true)
      requestAppLock('system')
    })
    powerMonitor.on('unlock-screen', evaluate)
    evaluate()
    awayTimer = setInterval(evaluate, 30_000)
    awayTimer.unref?.()
  }

  /** AI 群总结（决议 #321）：只取本地记录交大模型，结果仅回给请求者，绝不发进群 */
  async function summarizeGroupToday(convId: string): Promise<SummarizeResult> {
    if (!appState || !msgRepoRef) return { ok: false, reason: 'no-ai' }
    if (!/^group:[A-Za-z0-9-]{1,64}$/.test(convId)) return { ok: false, reason: 'invalid' }
    const cfg = normalizeAi(appState.config.ai)
    if (!cfg.enabled || !cfg.baseUrl.trim() || !cfg.model.trim()) return { ok: false, reason: 'no-ai' }
    const since = new Date()
    since.setHours(0, 0, 0, 0)
    const rows = msgRepoRef.listSince(convId, since.getTime(), 400)
    const lines: string[] = []
    for (const row of rows) {
      if (row.status === 'recalled') continue
      const name = resolvePeerDisplayName(row.sender_id) || registry?.get(row.sender_id)?.profile.nick ||
        (row.sender_id === appState.nodeId ? appState.profile.nick : '') || '成员'
      const time = new Date(row.ts)
      const hhmm = `${String(time.getHours()).padStart(2, '0')}:${String(time.getMinutes()).padStart(2, '0')}`
      const body = row.kind === 'text' || row.kind === 'group-text'
        ? row.content
        : row.kind === 'image' ? '[图片]' : row.kind === 'sticker' ? '[表情]'
        : row.kind === 'file' ? '[文件]' : row.kind === 'pk' ? '[PK]' : ''
      if (!body) continue
      lines.push(`${hhmm} ${name}: ${body}`)
      if (lines.join('\n').length > 14_000) break
    }
    if (lines.length === 0) return { ok: false, reason: 'empty' }
    const transcript = lines.join('\n')
    try {
      const summary = await callChatCompletion(
        cfg.baseUrl,
        cfg.apiKey,
        cfg.model,
        [
          { role: 'system', content: '你是群聊记录总结助手。用简体中文把群聊内容总结成要点：按主题分条、每条不超过两句话、保留关键结论和时间点，总长度不超过 200 字。不要添加评价。' },
          { role: 'user', content: `以下是今天的群聊记录，请总结：\n\n${transcript}` }
        ],
        60_000
      )
      return { ok: true, summary }
    } catch {
      return { ok: false, reason: 'failed' }
    }
  }

  /**
   * 共享文件柜控制面（§8.2）：应答对端的 list / get，并把 list-ok / deny 交回本机等待中的请求。
   * 权限、路径、限流全部由 ShareService 判定，这里只做转发与超时收口。
   */
  function handleShareCtl(env: Envelope<SharePayload>): void {
    const payload = env.payload
    if (payload.op === 'list-ok' || payload.op === 'deny') {
      const settle = sharePending.get(payload.reqId)
      if (settle) {
        sharePending.delete(payload.reqId)
        settle(payload)
      }
      return
    }
    if (!share || !messenger) return
    if (payload.op === 'list') {
      const reply = share.handleList(env.from, payload)
      void messenger.sendReliable(env.from, makeEnvelope(MSG_TYPES.share, selfNodeId(), reply))
      return
    }
    if (payload.op === 'get') {
      const result = share.handleGet(env.from, payload.paths)
      if (!result.ok) {
        void messenger.sendReliable(
          env.from,
          makeEnvelope(MSG_TYPES.share, selfNodeId(), {
            op: 'deny',
            reqId: payload.reqId,
            reason: result.reason
          } satisfies SharePayload)
        )
        return
      }
      // 日志只记条目数，不记文件名与目录内容（决议 #6/#276）
      console.log(`[share] 应答下载请求：${result.absPaths.length} 项`)
      void files?.offerSharePaths(env.from, result.absPaths)
    }
  }

  /** 对端 share-get offer 已到，提前结束对应的 get 等待 */
  function settleShareGet(peerId: string): void {
    const reqId = shareGetReq.get(peerId)
    if (!reqId) return
    shareGetReq.delete(peerId)
    const settle = sharePending.get(reqId)
    if (!settle) return
    sharePending.delete(reqId)
    settle(null)
  }

  /** 上传前先在本机量一遍：递归统计文件数与总字节，读不到返回 null。 */
  function selfNodeId(): string {
    return appState?.nodeId ?? ''
  }

  /** 发一条 share 请求并等应答；超时返回 null，由调用方给出可重试的提示。 */
  async function requestShare(
    peerId: string,
    payload: SharePayload
  ): Promise<SharePayload | null> {
    if (!messenger) return null
    const waiter = new Promise<SharePayload | null>((resolve) => {
      sharePending.set(payload.reqId, resolve)
      setTimeout(() => {
        if (sharePending.delete(payload.reqId)) resolve(null)
      }, SHARE_REQ_TIMEOUT).unref?.()
    })
    const sent = await messenger.sendReliable(
      peerId,
      makeEnvelope(MSG_TYPES.share, selfNodeId(), payload)
    )
    if (!sent) {
      sharePending.delete(payload.reqId)
      return null
    }
    return waiter
  }

  function scanRangeItems(): SettingsView['scanRangeItems'] {
    const c = appState?.config
    if (!c) return []
    const sources = c.scanRangeSources ?? {}
    const onlinePeers = registry ? registry.values().filter((p) => p.online) : []
    return c.scanRanges.map((cidr) => {
      const source = sources[cidr] ?? { source: 'self' as const, addedAt: Date.now() }
      return {
        cidr,
        source: source.source,
        sourceNodeId: source.sourceNodeId,
        sourceName: source.sourceName,
        addedAt: source.addedAt,
        lastAutoScanAt: source.lastAutoScanAt,
        nodeCount: onlinePeers.filter((p) => ipInCidr(p.ip, cidr)).length
      }
    })
  }

  function sharedScanRanges(): ScanRangeSummary[] {
    const c = appState?.config
    if (!c) return []
    const ignored = c.ignoredScanRanges ?? {}
    const sources = c.scanRangeSources ?? {}
    const now = Date.now()
    const seen = new Set<string>()
    const ranges: ScanRangeSummary[] = []
    for (const raw of c.scanRanges) {
      const cidr = normalizeCidr(raw)
      if (!cidr || ignored[cidr] || seen.has(cidr)) continue
      seen.add(cidr)
      ranges.push({ cidr, addedAt: sources[cidr]?.addedAt ?? now })
    }
    return ranges
  }

  function collectGlobalScanHosts(): { hosts: string[]; rangeCount: number } {
    const c = appState?.config
    if (!c) return { hosts: [], rangeCount: 0 }
    return buildCidrHostPlan(c.scanRanges)
  }

  function emitGlobalScanProgress(force = false): void {
    const now = Date.now()
    if (
      !force &&
      globalScanProgress.running &&
      now - lastGlobalScanProgressPushAt < GLOBAL_SCAN_PROGRESS_PUSH_INTERVAL
    ) {
      return
    }
    lastGlobalScanProgressPushAt = now
    mainWindow?.webContents.send(IpcEvents.netScanProgress, globalScanProgress)
  }

  function setGlobalScanProgress(patch: Partial<ScanProgressView>, force = false): ScanProgressView {
    globalScanProgress = { ...globalScanProgress, ...patch }
    emitGlobalScanProgress(force)
    return globalScanProgress
  }

  function startGlobalRangeScan(): ScanProgressView {
    if (globalScanProgress.running) return globalScanProgress
    if (!discovery || !appState) {
      globalScanSeq += 1
      return setGlobalScanProgress(
        {
          scanId: globalScanSeq,
          status: 'unavailable',
          running: false,
          done: 0,
          total: 0,
          rangeCount: 0,
          startedAt: Date.now(),
          finishedAt: Date.now()
        },
        true
      )
    }

    const { hosts, rangeCount } = collectGlobalScanHosts()
    globalScanSeq += 1
    const scanId = globalScanSeq
    const now = Date.now()
    setGlobalScanProgress(
      {
        scanId,
        status: hosts.length > 0 ? 'running' : 'empty',
        running: hosts.length > 0,
        done: 0,
        total: hosts.length,
        rangeCount,
        startedAt: now,
        finishedAt: hosts.length > 0 ? 0 : now
      },
      true
    )
    if (hosts.length === 0) return globalScanProgress

    discovery.scanHosts(hosts, udpPort, 8, {
      key: 'global',
      onProgress: (done) => setGlobalScanProgress({ done }),
      onComplete: () => setGlobalScanProgress({
        status: 'done', running: false, done: hosts.length, finishedAt: Date.now()
      }, true)
    })
    return globalScanProgress
  }

  function acceptSharedScanRanges(fromNodeId: string, ranges: ScanRangeSummary[]): void {
    const state = appState
    if (!state) return
    const sourceName = resolvePeerDisplayName(fromNodeId) || tr('同事')
    const accepted = addSharedScanRanges(state, ranges, {
      nodeId: fromNodeId,
      name: sourceName
    })
    if (accepted.length === 0) return
    rangeScanner?.sync()
    broadcastSettings()
  }

  async function startNet(): Promise<void> {
    let tcpReady = false
    const state = appState
    if (!state) return
    // 手动节点 = 环境变量（联调用）∪ 设置持久化（F-DISC-2 第一板斧）
    const allManual: ManualPeer[] = [
      ...manualPeers,
      ...state.config.manualPeers.map((item) => {
        const [host, port] = item.split(':')
        return { host, port: Number(port) || udpPort }
      })
    ]
    const udp = new UdpChannel({ port: udpPort, ...(process.env['PANTRY_SMOKE'] ? { bindAddress: '127.0.0.1', broadcastTargets: [] } : {}) })
    registry = new PeerRegistry(state.nodeId)
    // 时钟偏移矫正（决议 #65）：发现层观测各节点时钟差，chat/groups 显示时矫正到本机钟
    const peerClock = new PeerClock()
    discovery = new Discovery({ udp, registry, profile: state.profile, manualPeers: allManual, peerClock })
    setupAwayStatus()
    setupClipboardFollow()
    rangeSync = new RangeSync({
      udp,
      registry,
      selfId: state.nodeId,
      getRanges: sharedScanRanges,
      acceptRanges: acceptSharedScanRanges
    })

    // 存储层降级链：文件库 → 内存库（功能照常、不持久）→ 全不可用则只剩发现功能
    try {
      db = openDatabase(join(app.getPath('userData'), 'data', 'db', 'chat.db'))
      databaseMode = 'file'
      diagnostics.record('store.open', { status: 'ready', kind: 'file' })
    } catch (err) {
      diagnostics.record('store.open', { status: 'failed', kind: 'file' }, err)
      console.error('[store] 文件库打开失败，尝试内存库：', err)
      try {
        db = openMemoryDatabase()
        databaseMode = 'memory'
        diagnostics.record('store.open', { status: 'ready', kind: 'memory' })
      } catch (err2) {
        diagnostics.record('store.open', { status: 'failed', kind: 'memory' }, err2)
        console.error('[store] 内存库也不可用，本次会话仅发现功能：', err2)
      }
    }
    if (db) {
      peersRepo = new PeersRepo(db)
      groupRepo = new GroupRepo(db)
      agentService = new AcpAgentService({
        store: new AgentRepo(db),
        homeDir: app.getPath('home'),
        defaultCwd: app.getPath('home'),
        clientVersion: app.getVersion(),
        emit: (channel, payload) => {
          mainWindow?.webContents.send(channel, payload)
        },
        diagnostics: (event, data, error) => diagnostics.record(event, data, error)
      })
      const taskRepo = new AgentTaskRepo(db)
      const taskWorkspaces = new GitTaskWorkspace(
        join(app.getPath('userData'), 'data', 'agent-worktrees'),
        (taskId) => {
          const task = taskRepo.getTask(taskId)
          return task
            ? {
                repoRoot: task.repoPath,
                sourceBranch: task.sourceBranch,
                baseCommit: task.baseCommit,
                worktreePath: task.worktreePath,
                taskBranch: task.taskBranch
              }
            : null
        }
      )
      const plainWorkspaces = new DirectoryTaskWorkspace()
      agentCoordinator = new AgentCoordinator({
        store: taskRepo,
        agents: agentService,
        workspaces: taskWorkspaces,
        plainWorkspaces,
        emit: (channel, payload) => mainWindow?.webContents.send(channel, payload)
      })
      agentTaskController = new AgentTaskIpcController({
        store: taskRepo,
        coordinator: agentCoordinator,
        workspaces: taskWorkspaces
      })
      const recoveredTasks = agentTaskController.recoverInterrupted()
      if (recoveredTasks > 0) {
        diagnostics.record('agent.state', {
          status: 'recovered',
          kind: 'task',
          count: recoveredTasks
        })
      }
      registry.seed(peersRepo.loadAll()) // 历史联系人以离线态回灌（F-DISC-7）
      for (const [id, remark] of peersRepo.loadRemarks()) remarks.set(id, remark)

      messenger = new Messenger({
        udp,
        registry,
        selfId: state.nodeId,
        queue: new QueueRepo(db),
        dedup: new DedupRepo(db)
      })
      messenger.on('incoming', (env: Envelope, source?: { address: string }) => {
        if (env.type === MSG_TYPES.update) handleUpdateRequest(env as Envelope<UpdateReqPayload>)
        else if (env.type === MSG_TYPES.share) handleShareCtl(env as Envelope<SharePayload>)
        else if (env.type === MSG_TYPES.screen && source) remoteView.service?.receive(env.from, source.address, env.payload as ScreenPayload)
        else if (env.type === MSG_TYPES.clipboard) handleClipboardFrame(env as Envelope<ClipboardPayload>)
        else if (env.type === MSG_TYPES.task) workTaskSync?.handleEnvelope(env as Envelope<TaskSyncPayload>)
      })
      messenger.on('typing', (env: Envelope<TypingPayload>) => handleTypingFrame(env))
      const workTaskRepo = new WorkTaskRepo(db)
      workTaskSync = new WorkTaskSyncService({
        selfId: state.nodeId,
        messenger,
        peerCaps: (peerId) => registry?.get(peerId)?.profile.caps ?? null,
        service: {
          applyRemoteUpsert: (snapshot) => workTaskService?.applyRemoteUpsert(snapshot) ?? false,
          applyRemoteRevoke: (ownerNodeId, taskId, revision) =>
            workTaskService?.applyRemoteRevoke(ownerNodeId, taskId, revision) ?? false,
          handleShareStatus: (messageId, status) =>
            workTaskService?.handleShareStatus(messageId, status) ?? false,
          applyAssignmentAck: (from, taskId, revision, accept) =>
            workTaskService?.applyAssignmentAck(from, taskId, revision, accept) ?? false,
          applyAssignmentStatus: (from, taskId, revision, status) =>
            workTaskService?.applyAssignmentStatus(from, taskId, revision, status) ?? false
        }
      })
      workTaskService = new WorkTaskService({
        store: workTaskRepo,
        selfId: state.nodeId,
        sync: workTaskSync,
        emit: (task) => {
          mainWindow?.webContents.send(IpcEvents.workTaskUpdated, task)
          workTaskReminders?.handleTaskChange()
        }
      })
      workTaskController = new WorkTaskIpcController(workTaskService)

      // 小树林论坛：本机数据 + P2P 同步。只向声明 frm1 的对端发送，旧端完全无感。
      const forumRepo = new ForumRepo(db)
      const forumMediaRoot = join(app.getPath('userData'), 'forum-media')
      const pendingForumMedia = new Map<string, { peerId: string; expiresAt: number }>()
      const forumNotify = (): void => {
        mainWindow?.webContents.send(IpcEvents.forumChanged)
      }
      forumService = new ForumService({
        repo: forumRepo,
        selfId: state.nodeId,
        selfName: () => resolvePeerDisplayName(state.nodeId) || state.profile.nick,
        nodeSecret: () => {
          const existing = forumRepo.meta('anon-secret')
          if (existing) return existing
          const secret = randomUUID()
          forumRepo.setMeta('anon-secret', secret)
          return secret
        },
        mediaDir: () => forumMediaRoot,
        broadcast: (payload) => forumSync?.broadcast(payload),
        requestMedia: async (attachmentId, peerId) => {
          pendingForumMedia.set(attachmentId, { peerId, expiresAt: Date.now() + 15_000 })
          return (await forumSync?.requestMedia(peerId, attachmentId)) ?? false
        },
        onChange: forumNotify
      })
      forumSync = new ForumSyncService({
        selfId: state.nodeId,
        messenger,
        registry,
        service: forumService,
        forumCap: CAPS.forum,
        requestMedia: async (peerId, attachmentId) => {
          const attachment = forumRepo.getAttachment(attachmentId)
          const path = forumService?.mediaPath(attachmentId)
          if (!attachment || !path) return false
          return (await files?.offerForumAttachment(peerId, attachmentId, path)) ?? false
        },
        onChanged: forumNotify
      })
      messenger.on('incoming', (env: Envelope) => {
        if (env.type === MSG_TYPES.forum) forumSync?.handleEnvelope(env as Envelope<ForumPayload>)
      })
      registry.on('online', () => {
        forumSync?.greetOnline()
      })
      // 启动晚于对端时 registry 不会有 online 事件，主动问候一次。
      forumSync.greetOnline()
      // 广播是一次性的：对端离线/丢包时靠这轮补推补齐。
      forumSyncTimer = setInterval(() => forumSync?.tick(), 60_000)
      forumSyncTimer.unref?.()
      workTaskReminders = new WorkTaskReminderService({
        store: workTaskRepo,
        isEnabled: () => appState?.config.notifications !== false,
        notify: ({ title, body }) => {
          if (!Notification.isSupported()) return
          const icon = systemNotificationIcon()
          const notification = new Notification({ title, body, ...(icon ? { icon } : {}) })
          notification.on('click', () => {
            showMainWindow()
            mainWindow?.webContents.send(IpcEvents.openTasks)
          })
          notification.show()
        },
        emitBadge: (badge) => mainWindow?.webContents.send(IpcEvents.workTaskBadge, badge)
      })
      workTaskReminders.start()
      remoteView.attach({
        selfId: state.nodeId,
        peer: id => {
          const peer = registry?.get(id)
          return peer ? { ip: peer.ip, tcpPort: peer.profile.tcpPort, online: peer.online,
            name: resolvePeerDisplayName(id) || peer.profile.nick, caps: peer.profile.caps } : null
        },
        send: (id, payload, bestEffort, signal) => {
          const env = makeEnvelope(MSG_TYPES.screen, state.nodeId, payload)
          if (bestEffort) { messenger!.sendBestEffort(id, env); return Promise.resolve(true) }
          return messenger!.sendReliable(id, env, signal)
        }
      })
      const chatMessages = new MsgRepo(db)
      msgRepoRef = chatMessages
      favoriteRepo = new FavoriteRepo(db)
      chatMessages.interruptScreenRecords()
      chat = new ChatService({
        selfId: state.nodeId,
        convRepo: new ConvRepo(db),
        msgRepo: chatMessages,
        groupRepo,
        messenger,
        peerClock,
        aiReplier: aiPortRef,
        nameOf: resolvePeerDisplayName,
        isOnline: (peerId) => registry?.get(peerId)?.online === true,
        peerCaps: (peerId) => {
          const profile = registry?.get(peerId)?.profile
          if (!profile) return null
          return nudgeStoneSupported(profile.ver, profile.caps) && !profile.caps.includes(CAPS.nudgeStone)
            ? [...profile.caps, CAPS.nudgeStone]
            : profile.caps
        },
        probe: (peerId) => {
          discovery?.probeNode(peerId) // 打开会话 → 探活（F-DISC-8）
        },
        mediaRecall: {
          canRecall: (row) => files?.canRecallMessage(row.id) ?? false,
          applyLocalRecall: (row) => {
            files?.applyRecallMessage(row.id)
          },
          applyIncomingRecall: (row) => files?.applyRecallMessage(row.id) ?? false
        }
      })
      duel = new DuelService({
        selfId: state.nodeId,
        messenger,
        isOnline: (peerId) => registry?.get(peerId)?.online === true,
        peerCaps: (peerId) => registry?.get(peerId)?.profile.caps ?? null,
        peerName: (peerId) => resolvePeerDisplayName(peerId) || registry?.get(peerId)?.profile.nick || peerId,
        emit: (event) => {
          if (event.view?.phase === 'ended' && event.view.outcome) {
            chat?.recordDuelResult(event.peerId, event.view.matchId, event.view.outcome)
          }
          mainWindow?.webContents.send(IpcEvents.duelState, event)
        }
      })
      const onMessage = (msg: MessageView): void => {
        diagnostics.record('message.state', { id: msg.id, status: msg.status, kind: msg.kind })
        localApiServer?.publishMessage(msg)
        mainWindow?.webContents.send(IpcEvents.msgNew, msg)
        notifyIncoming(msg)
      }
      const onStatus = (ev: { id: string; status: string }): void => {
        diagnostics.record('message.state', { id: ev.id, status: ev.status })
        localApiServer?.publishStatus(ev.id, ev.status as MessageView['status'])
        mainWindow?.webContents.send(IpcEvents.msgStatus, ev)
      }
      const onNudge = (ev: NudgeEvent): void => {
        // 桌面模式下纸飞机 / 墨弹在覆盖桌面的透明窗里播放，不占用聊天窗。
        if (
          ev.style &&
          appState?.config.nudgeEffects !== false &&
          appState?.config.nudgeEffectSurface === 'desktop'
        ) {
          showDesktopNudge(ev.style)
          return
        }
        mainWindow?.webContents.send(IpcEvents.nudgeReceived, ev)
        // 纸飞机 / 墨弹是纯视觉互动：不抢焦点，也不震动窗口。
        if (!ev.style) shakeMainWindowForNudge()
      }
      const onConvs = (convs: Array<{ unread: number }>): void => {
        mainWindow?.webContents.send(IpcEvents.convsUpdated, convs)
        const total = convs.reduce((sum, c) => sum + c.unread, 0)
        updateTrayUnread(tray, mainWindow, total)
      }
      chat.on('message', onMessage)
      chat.on('message-updated', (msg: MessageView) => mainWindow?.webContents.send(IpcEvents.msgUpdated, msg))
      remoteView.service!.on('history', (state, initial) => {
        diagnostics.record('screen.state', { sessionId: state.sessionId, peerId: state.peerId, host: state.peerIp,
          role: state.role, stage: state.phase, mode: state.mode, fps: state.targetFps, reason: state.reason, durationMs: state.durationMs })
        try { chat?.recordScreen(state, initial) }
        catch { console.error('[screen] 协助记录保存失败') }
      })
      chat.on('status', onStatus)
      chat.on('nudge', onNudge)
      chat.on('convs', onConvs)
      onConvs(chat.listConversations())

      files = new FilesService({
        diagnostic: diagnostics.record,
        openScreen: (socket, frame) => remoteView.service?.open(socket, frame) ?? null,
        selfId: state.nodeId,
        messenger,
        registry,
        convRepo: new ConvRepo(db),
        msgRepo: new MsgRepo(db),
        transferRepo: new TransferRepo(db),
        groupRepo,
        tcpPort,
        ...(process.env['PANTRY_SMOKE'] ? { bindAddress: '127.0.0.1' } : {}),
        getSaveDir: () =>
          appState?.config.fileDir || defaultFileDir(),
        getImagesDir: imagesDir,
        validateReceivedImage: async (path) => Boolean(await imagePreview.inspectInlinePath(path)),
        getUpdateDir: updatesDir,
        authorizeUpdateOffer: (peerId, name, totalSize) =>
          updateRequestGate.consume(peerId, name, totalSize),
        onUpdatePackageReady: onReadyUpdatePackage,
        getForumMediaDir: () => join(app.getPath('userData'), 'forum-media'),
        authorizeForumMedia: (peerId) => {
          for (const [attachmentId, entry] of pendingForumMedia) {
            if (entry.peerId !== peerId) continue
            if (entry.expiresAt <= Date.now()) {
              pendingForumMedia.delete(attachmentId)
              continue
            }
            pendingForumMedia.delete(attachmentId)
            return attachmentId
          }
          return null
        },
        onForumMediaReady: (attachmentId, path) => forumService?.markMediaReady(attachmentId, path),
        authorizeShareUpload: (peerId, totalSize) =>
          share?.handlePut(peerId, totalSize, resolvePeerDisplayName(peerId) || peerId) ?? null,
        authorizeShareDownload: (peerId) => {
          const dir = shareDownloadGate.consume(peerId)
          // 传输已开始即视为请求成功，立刻唤醒 share:download，不必干等超时
          if (dir !== null) settleShareGet(peerId)
          return dir
        },
        allowDirectFileSend: () => appState?.config.allowDirectFileSend !== false,
        autoAcceptIncomingFiles: () => appState?.config.allowDirectFileSend !== false,
        peerDisplayName: resolvePeerDisplayName
      })
      files.on('message', onMessage)
      files.on('status', onStatus)
      files.on('convs', onConvs)
      files.on('transfer', (view) => broadcastEvent(IpcEvents.transferUpdated, view))
      files.on('send-blocked', (state) => broadcastEvent(IpcEvents.transferSendBlocked, state))
      try {
        await files.start() // TCP 数据端口
        tcpReady = true
        tcpStatus = 'ready'
        diagnostics.record('network.listen', { kind: 'tcp', port: tcpPort, status: 'ready' })
      } catch (err) {
        tcpStatus = 'failed'
        diagnostics.record('network.listen', { kind: 'tcp', port: tcpPort, status: 'failed' }, err)
        console.error('[files] TCP 端口监听失败，已禁止发送附件，文字消息仍可用：', err)
      }

      // 高速通道独立于旧栈：端口 53318 与旧栈 17878/17879 不冲突，失败只记录。
      fast = createFastTransfer({
        userDataDir: app.getPath('userData'),
        downloadDir: appState?.config.fileDir || defaultFileDir(),
        alias: state.profile?.nick ?? '阳鸽',
        emitTransfer: (view) => broadcastEvent(IpcEvents.transferUpdated, view),
        emitPeers: () => broadcastEvent(IpcEvents.peersUpdated, peerViews()),
        // 私聊高速文件默认免确认直接接收；关闭“允许同事直接发送文件”时
        // 拒绝高速报价，让发送方回退到需要接收方确认的普通通道。
        confirmOffer: async () => appState?.config.allowDirectFileSend !== false,
        onError: (scope, err) => {
          diagnostics.record('transfer.error', { transport: 'fast', scope }, err)
          console.error(`[fast-transfer:${scope}]`, err)
        }
      })
      try {
        await fast.start()
        if (fast.enabled) discovery?.setFastPort(fast.port)
        diagnostics.record('transfer.state', {
          transport: 'fast',
          status: fast.enabled ? 'ready' : 'disabled',
          port: fast.port
        })
      } catch (err) {
        diagnostics.record('transfer.state', { transport: 'fast', status: 'failed' }, err)
        console.error('[fast-transfer] 启动失败，继续使用旧栈：', err)
      }

      groups = new GroupsService({
        selfId: state.nodeId,
        aiReplier: aiPortRef,
        messenger,
        convRepo: new ConvRepo(db),
        msgRepo: new MsgRepo(db),
        groupRepo,
        getSelfIp: currentLocalIpv4,
        peerClock,
        isOnline: (nodeId) => registry?.get(nodeId)?.online === true,
        peerCaps: (nodeId) => {
          const profile = registry?.get(nodeId)?.profile
          if (!profile) return null
          return nudgeStoneSupported(profile.ver, profile.caps) && !profile.caps.includes(CAPS.nudgeStone)
            ? [...profile.caps, CAPS.nudgeStone]
            : profile.caps
        },
        resolveDisplayName: resolvePeerDisplayName
      })
      groups.on('message', onMessage)
      groups.on('convs', onConvs)
      groups.on('nudge', onNudge)
      groups.on('group', (view) => {
        mainWindow?.webContents.send(IpcEvents.groupUpdated, view)
        void avatars?.ensureGroup(view.groupId)
        scheduleAvatarPrune()
      })

      avatars = new AvatarService({
        selfId: state.nodeId,
        messenger,
        registry,
        groupRepo,
        store: avatarStore,
        getSelfProfile: () => state.profile
      })
      avatars.on('ready', (hash: string) => broadcastAvatarReady(hash))
      avatars.ensureAll()
      scheduleAvatarPrune()

      forward = new ForwardService({
        msgRepo: new MsgRepo(db),
        chat,
        groups,
        files,
        canInlineImage: async (path) => Boolean(await imagePreview.inspectInlinePath(path))
      })
      porter = new PorterService(
        db,
        state.nodeId,
        state.config.nick,
        importedMediaDir(),
        [imagesDir(), stickersDir()],
        avatarsDir(),
        state.config.avatarHash
      )
      search = new SearchService(db, registry, (id) => remarks.get(id) ?? '')
      msgRepoRef = new MsgRepo(db)
      stickerRepo = new StickerRepo(db)
      shareGrantsRepo = new ShareGrantsRepo(db)
      share?.reload() // 库比 ShareService 晚就绪，此处回灌已保存的按人例外
      chat.prune() // 启动清理（过期队列/去重窗口），之后每小时一次
      pruneTimer = setInterval(() => chat?.prune(), 3_600_000)
      pruneTimer.unref?.()
      // 旧安装包清理（决议 #328）：低于当前版本的更新包不再有用，当前/更高版本保留
      try {
        if (appState) {
          const updates = updatesDir()
          for (const stale of staleUpdatePackages(readdirSync(updates), appState.profile.ver)) {
            rmSync(join(updates, stale), { force: true })
          }
        }
      } catch {
        // 目录不存在等：清理是尽力而为
      }
    } else {
      tcpStatus = 'unavailable'
      diagnostics.record('network.listen', { kind: 'tcp', port: tcpPort, status: 'unavailable' })
    }

    // 注册表变化 → 节流 200ms 推给渲染层（tech-design §4 事件推送约定）
    let pushTimer: ReturnType<typeof setTimeout> | null = null
    registry.on('updated', () => {
      remoteView.service?.checkPeer()
      duel?.handleRegistryChange()
      if (pushTimer) return
      pushTimer = setTimeout(() => {
        pushTimer = null
        broadcastEvent(IpcEvents.peersUpdated, peerViews())
        mainWindow?.webContents.send(IpcEvents.updateAvailable, currentUpdateAvailability())
        avatars?.ensureAll()
      }, 200)
      // 落库节流 1s：≤1000 行整表 upsert 在事务内毫秒级
      if (!persistTimer) {
        persistTimer = setTimeout(() => {
          persistTimer = null
          if (registry && peersRepo) peersRepo.upsertMany(registry.values())
        }, 1000)
      }
    })

    try {
      await udp.start()
      remoteView.setNetworkReady(tcpReady)
      discovery.start()
      discovery.setStatus(state.config.presenceStatus)
      rangeSync?.start()
      rangeScanner = new RangeScanScheduler({
        discovery, getState: () => appState, onlineCount: () => registry?.onlineCount() ?? 0,
        udpPort, onUpdated: broadcastSettings
      })
      rangeScanner.start()
      netState.ok = true
      diagnostics.record('network.listen', { kind: 'udp', port: udpPort, status: 'ready' })
    } catch (err) {
      // 端口被占等启动失败：进"离线模式"，窗口照常可用（tech-design §2）
      netState.ok = false
      diagnostics.record('network.listen', { kind: 'udp', port: udpPort, status: 'failed' }, err)
      netState.error = err instanceof Error ? err.message : String(err)
      console.error('[net] UDP 启动失败，进入离线模式：', netState.error)
    }
    netState.transfer = files?.availability() ?? { available: false, port: tcpPort }
    mainWindow?.webContents.send(IpcEvents.netState, netState)
    await refreshLocalApi()
    broadcastSettings()
  }

  function reportCaptureFailure(
    reason: CaptureFailureReason,
    wasVisible: boolean,
    error?: unknown
  ): void {
    capturing = false
    captureStatus = reason
    diagnostics.record('capture.state', { status: 'failed', reason }, error)
    const notice = captureFailureNotice(reason, WAYLAND_SESSION)
    console.warn('[capture]', notice.message, error ?? '')

    const sendToMainWindow = (): boolean => {
      showMainWindow({ forceForeground: true })
      if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) {
        mainWindow.webContents.send(IpcEvents.captureFailed, notice)
        return true
      }
      return false
    }

    // 原本可见时恢复主窗并走应用内提示；原本隐藏时尽量不打断用户，改用系统通知。
    if (wasVisible && sendToMainWindow()) return

    if (Notification.isSupported()) {
      try {
        const icon = systemNotificationIcon()
        new Notification({
          title: tr('阳鸽'),
          body: notice.message,
          ...(icon ? { icon } : {})
        }).show()
        return
      } catch (notificationError) {
        console.warn('[capture] 系统通知失败，改用主窗口提示：', notificationError)
      }
    }

    // 桌面环境不支持系统通知时显示主窗，保证全局快捷键失败也不会无声无息。
    sendToMainWindow()
  }

  /** 内置截图（F-CAP-1）：抓主屏 → 框选窗 → 剪贴板（可选直发当前会话） */
  async function startCapture(): Promise<void> {
    if (capturing) return
    capturing = true
    captureStatus = 'starting'
    diagnostics.record('capture.state', { status: 'starting' })
    await diagnostics.flush()
    const hide = appState?.config.hideOnCapture !== false
    const captureMainWindow = mainWindow
    const wasVisible = captureMainWindow?.isVisible() ?? false
    // Electron 22 在 ARM64 Wayland 枚举屏幕时可能触发原生 SIGSEGV，JS 无法捕获；保留系统截图粘贴退路。
    if (WAYLAND_SESSION && process.arch === 'arm64') {
      reportCaptureFailure('screen-unavailable', wasVisible)
      return
    }
    try {
      if (hide && wasVisible && captureMainWindow) {
        let hidden = false
        suppressLockOnHide = true
        try {
          hidden = await hideWindowForCapture(captureMainWindow)
        } finally {
          suppressLockOnHide = false
        }
        if (!hidden) {
          reportCaptureFailure('window-hide-failed', wasVisible)
          return
        }
      }
      const display = screen.getPrimaryDisplay()
      const sources = await desktopCapturer.getSources({
        types: ['screen'],
        thumbnailSize: {
          width: Math.round(display.size.width * display.scaleFactor),
          height: Math.round(display.size.height * display.scaleFactor)
        }
      })
      const source =
        sources.find((s) => s.display_id === String(display.id)) ?? sources[0] ?? null
      if (!source || source.thumbnail.isEmpty()) {
        reportCaptureFailure('screen-unavailable', wasVisible)
        return
      }
      captureStatus = 'ready'
      diagnostics.record('capture.state', { status: 'ready' })
      const sourceSize = source.thumbnail.getSize()
      const geometry = planCaptureGeometry(
        process.platform,
        display.bounds,
        display.workArea,
        sourceSize
      )
      const crop = geometry.imageCrop
      const needsCrop =
        crop.x !== 0 ||
        crop.y !== 0 ||
        crop.width !== sourceSize.width ||
        crop.height !== sourceSize.height
      const captureImage = needsCrop ? source.thumbnail.crop(crop) : source.thumbnail
      if (captureImage.isEmpty()) {
        reportCaptureFailure('image-empty', wasVisible)
        return
      }
      const png = captureImage.toPNG()
      if (png.byteLength === 0) {
        reportCaptureFailure('image-empty', wasVisible)
        return
      }
      const pngBytes = png.buffer.slice(
        png.byteOffset,
        png.byteOffset + png.byteLength
      ) as ArrayBuffer
      openCaptureWindow(geometry.windowBounds, pngBytes, () => {
        capturing = false
        if (wasVisible) showMainWindow({ forceForeground: true })
      })
    } catch (err) {
      reportCaptureFailure('unexpected', wasVisible, err)
    }
  }

  // renderer 对“窗口有人看时当前打开的会话”调 convMarkRead（决议 #220 的镜像信号），
  // 主进程据此知道用户正盯着哪个会话：聚焦时只对眼前这个会话免打扰。
  let attendedConvId: string | null = null

  /** 新消息系统通知（F-SYS-2）：窗口聚焦且正在看的正是该会话时免打扰（正文就在眼前）；
   *  聚焦但消息来自其他会话、或窗口最小化 / 失焦时照常弹通知，微信式点击直达会话 */
  function notifyIncoming(msg: MessageView): void {
    if (msg.isMine) return
    if (msg.kind === 'system') return
    if (appState && appState.config.notifications === false) return
    if (chat?.isMuted(msg.convId)) return
    if (mainWindow && suppressIncomingToast({
      focused: mainWindow.isFocused(),
      visible: mainWindow.isVisible(),
      convId: msg.convId,
      attendedConvId
    })) return
    if (!Notification.isSupported()) return

    const senderNick = registry?.get(msg.senderId)?.profile.nick ?? tr('新成员')
    const hidePreview = appState?.config.showMessagePreview === false || lockScreenActive
    const groupName = msg.convId.startsWith('group:')
      ? groups?.get(msg.convId.slice(6))?.name
      : undefined
    const icon = systemNotificationIcon()
    // 群消息：标题=群名，正文=「发送人：内容」（微信式，决议 #66）；正文走系统通知安全文本（决议 #108）
    const options = incomingNotificationOptions({
      msg,
      senderNick,
      groupName,
      hidePreview,
      // 声音统一由主窗口按「消息提示音」设置播放，系统通知不再自带声音，避免一条消息响两声。
      silent: true
    })
    const notification = new Notification({
      ...options,
      ...(icon ? { icon } : {})
    })
    notification.on('click', () => {
      showMainWindow()
      mainWindow?.webContents.send(IpcEvents.openConv, msg.convId)
    })
    notification.show()
    if (process.platform === 'win32' && !(mainWindow?.isFocused() && mainWindow.isVisible())) {
      mainWindow?.flashFrame(true) // 任务栏闪烁提醒（窗口已在前台时无需闪）
    }
  }

  function createMainWindow(): void {
    // dev 模式 mac Dock 显示茶杯图标（决议 #72）：打包版靠 .app 内嵌 icns，而 `npm run dev`
    // 跑未打包 Electron、Dock 是其默认图标；运行时 setIcon 仅补 dev，打包版不覆盖（icns 更精细）。
    if (process.platform === 'darwin' && !app.isPackaged) {
      try {
        app.dock?.setIcon(join(app.getAppPath(), 'build/icons/pantry-logo-icon.png'))
      } catch {
        // 图标缺失不致命
      }
    }

    mainWindow = new BrowserWindow({
      width: 960,
      height: 640,
      minWidth: 960,
      minHeight: 640,
      show: false,
      title: mainWindowTitle(),
      // 沉浸式无标题栏（决议 #49）：mac 保留内嵌红绿灯；Win/Linux 渲染层自绘控制按钮。
      // Windows 不关 thickFrame，边缘缩放与 Aero Snap 保持系统行为；不使用透明窗口（Win7 软渲染安全）。
      // 红绿灯置于列表栏顶部留白（决议 #51）：56px 导航栏放不下三钮，不允许横跨分界线。
      ...(process.platform === 'darwin'
        ? { titleBarStyle: 'hiddenInset' as const, trafficLightPosition: { x: 9, y: 7 } }
        : { frame: false }),
      ...linuxWindowIcon(),
      webPreferences: {
        preload: join(__dirname, '../preload/index.js'),
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false
      }
    })
    syncMainWindowZoom()
    mainWindow.webContents.on('did-finish-load', syncMainWindowZoom)

    // 最大化状态推送：渲染层自绘「最大化/还原」按钮据此切图标
    mainWindow.on('maximize', () =>
      mainWindow?.webContents.send(IpcEvents.winMaximizeChanged, true)
    )
    mainWindow.on('unmaximize', () =>
      mainWindow?.webContents.send(IpcEvents.winMaximizeChanged, false)
    )

    // 安全红线（README）：不放行任何窗口内导航与新窗口
    mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    mainWindow.webContents.on('will-navigate', (event) => event.preventDefault())
    mainWindow.webContents.on('before-input-event', (_event, input) => {
      if (
        input.type === 'keyDown' &&
        (input.meta || input.control) &&
        !input.alt &&
        input.key.toLowerCase() === 'v'
      ) {
        mainWindow?.webContents.send(IpcEvents.clipboardPasteImage)
      }
    })

    let startupShown = false
    let lastShownNotifyAt = 0
    const notifyWindowShown = (reason: MainWindowShownEvent['reason']): void => {
      const now = Date.now()
      if (reason === 'restore' && now - lastShownNotifyAt < 300) return
      lastShownNotifyAt = now
      mainWindow?.webContents.send(IpcEvents.mainWindowShown, { reason } satisfies MainWindowShownEvent)
    }

    mainWindow.once('ready-to-show', () => {
      mainWindow?.show()
      startupShown = true
      notifyWindowShown('startup')
    })
    // 托盘菜单/托盘单击、全局快捷键、通知点击都走 show；窗口从最小化恢复还会单独发 restore。
    // 这里不挂 focus：只是切到前台不该重播动效。
    mainWindow.on('show', () => {
      if (startupShown) notifyWindowShown('restore')
    })
    mainWindow.on('restore', () => {
      if (startupShown) notifyWindowShown('restore')
    })
    // 关窗 = 进托盘常驻（F-SYS-1）；托盘不可用的桌面环境降级为直接退出
    mainWindow.on('close', (event) => {
      if (isQuitting || !tray || appState?.config.closeToTray === false) return
      event.preventDefault()
      mainWindow?.hide()
    })
    mainWindow.on('hide', () => {
      if (!suppressLockOnHide) requestAppLock('hidden')
    })
    mainWindow.on('minimize', () => requestAppLock('minimize'))
    // 点击其他应用窗口：焦点离开所有阳鸽窗口后立即请求锁屏。
    // 延迟 180ms 合并“切到同应用设置窗 / 系统文件对话框 / 立刻切回”的短暂失焦。
    // 设置窗、图片查看器等独立窗口失焦也要走同一判断，否则开着设置窗切走不会锁。
    const scheduleBlurLock = (source: BrowserWindow): void => {
      if (isQuitting || suppressLockOnHide || lockScreenActive) return
      if (blurLockTimer) clearTimeout(blurLockTimer)
      blurLockTimer = setTimeout(() => {
        blurLockTimer = null
        if (isQuitting || lockScreenActive) return
        if (Date.now() < suppressBlurLockUntil) return
        if (!mainWindow || mainWindow.isDestroyed() || !mainWindow.isVisible()) return
        // 设置窗等子窗创建到 ready-to-show 之间会短暂没有焦点，不能误判为切到了别的应用。
        const childWindows = mainWindow.getChildWindows().filter((child) => !child.isDestroyed())
        if (childWindows.some((child) => !child.isVisible())) return
        // 原生模态对话框会禁用其来源窗；设置窗本身是主窗的模态子窗，
        // 所以主窗被设置窗禁用是正常状态，不能据此跳过锁屏。
        const hasVisibleChild = childWindows.some((child) => child.isVisible())
        if (!mainWindow.isEnabled() && !hasVisibleChild) return
        if (source !== mainWindow && !source.isDestroyed() && !source.isEnabled()) return
        const focused = BrowserWindow.getFocusedWindow()
        if (focused && !focused.isDestroyed() && BrowserWindow.getAllWindows().includes(focused)) {
          return
        }
        requestAppLock('blur')
      }, 180)
      blurLockTimer.unref?.()
    }
    mainWindow.on('blur', () => {
      if (mainWindow) scheduleBlurLock(mainWindow)
    })
    if (!appBlurHookInstalled) {
      appBlurHookInstalled = true
      app.on('browser-window-blur', (_event, window) => {
        if (window !== mainWindow) scheduleBlurLock(window)
      })
      // 打开图片查看器、远程画面等阳鸽自己的窗口时也可能短暂失焦，给创建后 1.5s 稳定期。
      app.on('browser-window-created', () => {
        suppressBlurLockUntil = Math.max(suppressBlurLockUntil, Date.now() + 1500)
      })
    }
    mainWindow.on('focus', () => mainWindow?.flashFrame(false))
    mainWindow.on('closed', () => {
      clearNudgeShake(false)
      if (blurLockTimer) clearTimeout(blurLockTimer)
      blurLockTimer = null
      mainWindow = null
    })

    const rendererUrl = resolveDevRendererUrl(
      process.env['ELECTRON_RENDERER_URL'],
      '',
      app.isPackaged
    )
    if (rendererUrl) {
      void mainWindow.loadURL(rendererUrl)
    } else {
      void mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
    }
  }

  // ---- IPC（只做参数校验与转发，业务禁入此层 —— tech-design §3） ----
  setupDiagnosticsUi(diagnostics, async includePeers => {
    const environment = await diagnosticEnvironment(diagnostics)
    let permission = 'unknown'
    if (process.platform === 'darwin') {
      try { permission = systemPreferences.getMediaAccessStatus('screen') } catch { /* 旧系统仅标未知 */ }
    }
    return { ...environment, generatedAt: new Date().toISOString(), utcOffsetMinutes: -new Date().getTimezoneOffset(), app: { version: app.getVersion(), electron: process.versions.electron,
      node: process.versions.node, chrome: process.versions.chrome, windows7: WINDOWS7,
      softwareRendering: SOFTWARE_RENDERING },
      desktop: { names: environment.desktop ?? [], session: WAYLAND_SESSION ? 'wayland' : environment.session ?? 'native',
        screenPermission: permission, captureStatus, screenViewing: remoteView.availability().view,
        screenSharing: remoteView.availability().share, displays: screen.getAllDisplays().map(d => ({
          width: d.size.width, height: d.size.height, scale: d.scaleFactor
        })) },
      network: { udp: { port: udpPort, status: netState.ok ? 'ready' : netState.error ? 'failed' : 'starting' },
        tcp: { port: tcpPort, status: tcpStatus }, localAddress: diagnostics.alias(currentLocalIpv4()),
        knownPeers: registry?.values().length ?? 0,
        peers: includePeers ? (registry?.values() ?? []).slice(0, 1000).map(p => ({ peer: diagnostics.alias(p.profile.nodeId),
          address: diagnostics.alias(p.ip), tcpPort: p.profile.tcpPort, online: p.online,
          version: /^\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(p.profile.ver) ? p.profile.ver : 'unknown', platform: p.profile.platform })) : undefined },
      database: databaseMode, diagnostics: diagnostics.status() }
  })

  ipcMain.handle(IpcChannels.appInfo, (): AppInfo => {
    return {
      version: app.getVersion(),
      electron: process.versions.electron,
      chrome: process.versions.chrome,
      node: process.versions.node,
      platform: process.platform,
      windows7: WINDOWS7,
      softwareRendering: SOFTWARE_RENDERING,
      nodeId: appState?.nodeId ?? '',
      localIp: currentLocalIpv4()
    }
  })

  // 窗口控制（决议 #49）：按调用方 webContents 定位窗口，主窗/设置窗通用
  ipcMain.handle(IpcChannels.winMinimize, (event): void => {
    BrowserWindow.fromWebContents(event.sender)?.minimize()
  })

  ipcMain.handle(IpcChannels.winToggleMaximize, (event): boolean => {
    const win = BrowserWindow.fromWebContents(event.sender)
    if (!win || !win.isMaximizable()) return false
    if (win.isMaximized()) win.unmaximize()
    else win.maximize()
    return win.isMaximized()
  })

  ipcMain.handle(IpcChannels.winIsMaximized, (event): boolean => {
    return BrowserWindow.fromWebContents(event.sender)?.isMaximized() ?? false
  })

  // 决议 #59：自绘关闭按钮唯一入口。主进程 close() 走标准流程触发 close 事件，
  // 主窗的"关闭进托盘"拦截才有机会执行；DOM window.close() 会 CloseImmediately 绕过。
  ipcMain.handle(IpcChannels.winClose, (event): void => {
    BrowserWindow.fromWebContents(event.sender)?.close()
  })

  ipcMain.handle(IpcChannels.winHideMain, (event): void => {
    if (!mainWindow || event.sender !== mainWindow.webContents || !mainWindow.isFocused()) return
    if (tray) mainWindow.hide()
    else mainWindow.minimize()
  })

  // Linux JS 拖拽（决议 #52）：CSS 拖拽区在 Linux 命中不可靠（UOS 实测吞点击），
  // 渲染层按住拖拽带时由主进程按光标位置跟随移窗；单鼠标场景同一时刻只有一个拖拽。
  const windowDrag = new WindowDragController(() => screen.getCursorScreenPoint())

  ipcMain.handle(IpcChannels.winBeginDrag, (event): void => {
    windowDrag.start(BrowserWindow.fromWebContents(event.sender))
  })

  ipcMain.handle(IpcChannels.winEndDrag, (): void => windowDrag.stop())

  ipcMain.handle(IpcChannels.appOpenUrl, async (_event, raw: unknown): Promise<boolean> => {
    if (typeof raw !== 'string' || raw.length > 2048) return false
    try {
      const url = new URL(raw)
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return false
      await shell.openExternal(url.toString())
      return true
    } catch {
      return false
    }
  })

  ipcMain.handle(IpcChannels.netState, (): NetState => ({
    ...netState, transfer: tcpStatus === 'starting' ? undefined : files?.availability() ?? { available: false, port: tcpPort }
  }))
  ipcMain.handle(IpcChannels.transferImageFailed, (_event, transferId: unknown) => {
    if (typeof transferId === 'string' && transferId.length > 0 && transferId.length <= 64) {
      files?.reportImageDecodeFailure(transferId)
    }
  })

  ipcMain.handle(IpcChannels.peersList, (): PeerView[] => peerViews())

  ipcMain.handle(IpcChannels.updateCheck, (): UpdateAvailability | null => currentUpdateAvailability())

  ipcMain.handle(IpcChannels.updateRequest, (): Promise<boolean> => requestUpdatePackage())

  ipcMain.handle(IpcChannels.updateInstall, (): boolean => installReadyUpdate())

  // 输入中提示（决议 #321）：send（udp 尽力而为）；渲染层已节流
  ipcMain.on(IpcChannels.typingSend, (event, peerId: unknown) => {
    if (!messenger || !appState) return
    if (typeof peerId !== 'string' || !peerId || peerId.length > 64) return
    if (event.sender !== mainWindow?.webContents) return
    messenger.sendBestEffort(peerId, makeEnvelope<TypingPayload>(MSG_TYPES.typing, appState.nodeId, { to: peerId }))
  })

  // 发剪贴板（决议 #321）：文本在 main 层读取（沙箱渲染层无剪贴板权限）
  ipcMain.handle(IpcChannels.clipboardSend, async (event, peerId: unknown): Promise<ClipboardSendResult> => {
    if (!chat || !registry) return { ok: false, reason: 'invalid' }
    if (typeof peerId !== 'string' || !peerId || peerId.length > 64) return { ok: false, reason: 'invalid' }
    if (event.sender !== mainWindow?.webContents) return { ok: false, reason: 'invalid' }
    // 旧版本不认识 clipboard 报文会静默丢弃：提前识别并给出升级提示
    const peerRecord = registry.get(peerId)
    if (peerRecord && compareSemver(peerRecord.profile.ver, '1.5.0') < 0) {
      return { ok: false, reason: 'peer-version' }
    }
    let text: string
    try {
      text = clipboard.readText() ?? ''
    } catch {
      return { ok: false, reason: 'empty' }
    }
    if (!text.trim()) return { ok: false, reason: 'empty' }
    if (Buffer.byteLength(text, 'utf8') > CLIPBOARD_TEXT_LIMIT) return { ok: false, reason: 'too-long' }
    followSentText = text // 手动发送后跟随不再重复推同一段内容
    return chat.sendClipboard(peerId, text)
  })

  // AI 群总结（决议 #321）：结果仅回请求者，不进群
  ipcMain.handle(IpcChannels.aiSummarize, (_event, convId: unknown): Promise<SummarizeResult> => {
    if (typeof convId !== 'string') return Promise.resolve({ ok: false, reason: 'invalid' })
    return summarizeGroupToday(convId)
  })

  // 分享阳鸽（决议 #322）：把自留安装包作为普通文件发给同事
  ipcMain.handle(IpcChannels.appSharePackage, async (_event, peerId: unknown): Promise<SharePackageResult> => {
    if (!files || !appState) return { ok: false, reason: 'no-package' }
    if (typeof peerId !== 'string' || !peerId || peerId.length > 64) return { ok: false, reason: 'invalid' }
    const path = updatePackagePath(appState.profile.ver, currentProtocolPlatform(), currentRuntimeArch())
    if (!path) return { ok: false, reason: 'no-package' }
    const view = await files.offerPaths(peerId, [path], 'file')
    return view ? { ok: true } : { ok: false, reason: 'offline' }
  })

  // AI 润色（决议 #324）：改写输入框选中文本 / 全文，结果仅回请求者
  ipcMain.handle(IpcChannels.aiPolish, async (_event, payload: unknown): Promise<PolishResult> => {
    if (!appState) return { ok: false, reason: 'no-ai' }
    if (typeof payload !== 'object' || payload === null) return { ok: false, reason: 'invalid' }
    const { text, mode } = payload as { text?: unknown; mode?: unknown }
    if (typeof text !== 'string' || !text.trim() || text.length > 4096) return { ok: false, reason: 'invalid' }
    if (!isPolishMode(mode)) return { ok: false, reason: 'invalid' }
    const cfg = normalizeAi(appState.config.ai)
    if (!cfg.enabled || !cfg.baseUrl.trim() || !cfg.model.trim()) return { ok: false, reason: 'no-ai' }
    try {
      const polished = await callChatCompletion(
        cfg.baseUrl,
        cfg.apiKey,
        cfg.model,
        buildPolishMessages(mode, text),
        60_000
      )
      return { ok: true, text: polished }
    } catch {
      return { ok: false, reason: 'failed' }
    }
  })

  // 消息稍后提醒（决议 #325）：内存态定时器，应用退出即失效；到点弹系统通知
  const reminders = new Map<string, { convId: string; remindAt: number; timer: ReturnType<typeof setTimeout> }>()
  function fireReminder(msgId: string, input: ReminderInput): void {
    reminders.delete(msgId)
    if (!Notification.isSupported()) return
    const icon = systemNotificationIcon()
    const notification = new Notification({
      title: tr('消息提醒'),
      body: input.preview,
      ...(icon ? { icon } : {})
    })
    notification.on('click', () => {
      showMainWindow()
      mainWindow?.webContents.send(IpcEvents.openConv, input.convId)
    })
    notification.show()
  }
  ipcMain.handle(IpcChannels.reminderAdd, (_event, input: unknown): { ok: true } | { ok: false; reason: string } => {
    if (typeof input !== 'object' || input === null) return { ok: false, reason: 'invalid' }
    const item = input as Partial<ReminderInput>
    if (typeof item.msgId !== 'string' || !item.msgId || item.msgId.length > 64) return { ok: false, reason: 'invalid' }
    if (typeof item.convId !== 'string' || !item.convId || item.convId.length > 128) return { ok: false, reason: 'invalid' }
    if (typeof item.remindAt !== 'number' || !Number.isFinite(item.remindAt)) return { ok: false, reason: 'invalid' }
    const preview = typeof item.preview === 'string' ? item.preview.slice(0, 120) : ''
    const msgId = item.msgId
    const convId = item.convId
    const remindAt = item.remindAt
    if (reminders.size >= 100 && !reminders.has(msgId)) {
      const oldest = [...reminders.entries()].sort((a, b) => a[1].remindAt - b[1].remindAt)[0]
      if (oldest) {
        clearTimeout(oldest[1].timer)
        reminders.delete(oldest[0])
      }
    }
    const existing = reminders.get(msgId)
    if (existing) clearTimeout(existing.timer)
    if (remindAt <= Date.now()) return { ok: true } // 已过期：直接吞掉，不弹
    const timer = setTimeout(() => fireReminder(msgId, { msgId, convId, remindAt, preview }),
      Math.min(remindAt - Date.now(), 2 ** 31 - 1))
    reminders.set(msgId, { convId, remindAt, timer })
    return { ok: true }
  })

  // 分享阳鸽：复制当前版本下载链接（按钮在设置窗口，主窗口与设置窗口都放行）
  ipcMain.handle(IpcChannels.appShareCopyLink, async (event): Promise<void> => {
    if (!appState) return
    const allowed = [mainWindow?.webContents, getSettingsWindow()?.webContents]
    if (!allowed.includes(event.sender)) return
    try {
      clipboard.writeText(`https://github.com/YangZhongJia/YangGe/releases/tag/v${appState.profile.ver}`)
    } catch {
      // 剪贴板不可用时静默失败
    }
  })

  ipcMain.handle(IpcChannels.peersProbe, (_event, nodeId: unknown): boolean => {
    if (typeof nodeId !== 'string' || nodeId.length === 0 || nodeId.length > 64) return false
    return discovery?.probeNode(nodeId) ?? false
  })

  // ——— Pi 编程：独立 RPC 子进程，不经过旧 ACP Agent ———
  const getPiService = (): PiService => {
    if (!piService) {
      piService = new PiService({
        userDataDir: app.getPath('userData'),
        emit: (event) => mainWindow?.webContents.send(IpcEvents.piEvent, event),
        diagnostics: (scope, data, error) =>
          diagnostics.record(scope as Parameters<typeof diagnostics.record>[0], data, error)
      })
    }
    return piService
  }

  const isPiStartInput = (input: unknown): input is PiStartInput => {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return false
    const raw = input as Record<string, unknown>
    if (typeof raw.projectPath !== 'string' || raw.projectPath.length === 0) return false
    if (!raw.router || typeof raw.router !== 'object') return false
    const router = raw.router as Record<string, unknown>
    return (
      (router.mode === 'pi' || router.mode === 'magpie' || router.mode === 'custom') &&
      typeof router.baseUrl === 'string' &&
      typeof router.apiKey === 'string' &&
      typeof router.modelId === 'string' &&
      (router.mode !== 'custom' ||
        (typeof router.name === 'string' &&
          (router.api === 'openai-completions' || router.api === 'anthropic-messages') &&
          Array.isArray(router.models)))
    )
  }

  // ——— 小树林论坛 IPC ———
  const forumEnabled = (): boolean => forumService !== null && !lockScreenActive

  ipcMain.handle(IpcChannels.forumList, (_event, input: unknown) => {
    if (!forumEnabled() || !forumService) return []
    const raw = (input ?? {}) as Record<string, unknown>
    const sort = raw.sort
    return forumService.list({
      ...(isForumBoard(raw.board) ? { board: raw.board } : {}),
      sort: sort === 'active' || sort === 'mine' || sort === 'replied' ? sort : 'latest',
      limit: typeof raw.limit === 'number' ? raw.limit : undefined
    })
  })

  ipcMain.handle(IpcChannels.forumGet, (_event, postId: unknown, replyCursor: unknown) => {
    if (!forumEnabled() || !forumService || typeof postId !== 'string') return null
    return forumService.get(postId, typeof replyCursor === 'number' ? replyCursor : undefined)
  })

  ipcMain.handle(IpcChannels.forumCreate, (_event, input: unknown) => {
    if (!forumEnabled() || !forumService) return { ok: false as const, error: '请先解锁再使用论坛' }
    if (!input || typeof input !== 'object') return { ok: false as const, error: '参数不合法' }
    return forumService.create(input as never)
  })

  ipcMain.handle(IpcChannels.forumReply, (_event, postId: unknown, input: unknown) => {
    if (!forumEnabled() || !forumService) return { ok: false as const, error: '请先解锁再使用论坛' }
    if (typeof postId !== 'string' || !input || typeof input !== 'object') {
      return { ok: false as const, error: '参数不合法' }
    }
    return forumService.reply(postId, input as never)
  })

  ipcMain.handle(IpcChannels.forumEdit, (_event, kind: unknown, id: unknown, body: unknown, title: unknown) => {
    if (!forumEnabled() || !forumService) return { ok: false as const, error: '请先解锁再使用论坛' }
    if ((kind !== 'post' && kind !== 'reply') || typeof id !== 'string' || typeof body !== 'string') {
      return { ok: false as const, error: '参数不合法' }
    }
    return forumService.edit(kind, id, body, typeof title === 'string' ? title : undefined)
  })

  ipcMain.handle(IpcChannels.forumRemove, (_event, kind: unknown, id: unknown) => {
    if (!forumEnabled() || !forumService) return { ok: false as const, error: '请先解锁再使用论坛' }
    if ((kind !== 'post' && kind !== 'reply') || typeof id !== 'string') {
      return { ok: false as const, error: '参数不合法' }
    }
    return forumService.remove(kind, id)
  })

  ipcMain.handle(IpcChannels.forumReact, (_event, kind: unknown, id: unknown, emoji: unknown) => {
    if (!forumEnabled() || !forumService) return { ok: false as const, error: '请先解锁再使用论坛' }
    if ((kind !== 'post' && kind !== 'reply') || typeof id !== 'string') {
      return { ok: false as const, error: '参数不合法' }
    }
    if (emoji !== null && !isForumEmoji(emoji)) return { ok: false as const, error: '表情不合法' }
    return forumService.react(kind, id, emoji)
  })

  ipcMain.handle(IpcChannels.forumHide, (_event, postId: unknown, hidden: unknown) => {
    if (!forumService || typeof postId !== 'string') return
    forumService.hide(postId, hidden === true)
  })

  ipcMain.handle(IpcChannels.forumBlock, (_event, authorKey: unknown, blocked: unknown) => {
    if (!forumService || typeof authorKey !== 'string') return
    forumService.block(authorKey, blocked === true)
  })

  ipcMain.handle(IpcChannels.forumBlocks, () => (forumService ? forumService.blocks() : []))

  ipcMain.handle(IpcChannels.forumMarkRead, (_event, postId: unknown) => {
    if (!forumService || typeof postId !== 'string') return
    forumService.markRead(postId)
  })

  ipcMain.handle(IpcChannels.forumView, (_event, postId: unknown) => {
    if (!forumService || typeof postId !== 'string') return 0
    return forumService.view(postId)
  })

  ipcMain.handle(IpcChannels.forumSearch, (_event, query: unknown) => {
    if (!forumService || typeof query !== 'string' || !query.trim()) return []
    return forumService.search(query.trim())
  })

  ipcMain.handle(IpcChannels.forumUnread, () => (forumService ? forumService.unread() : 0))

  ipcMain.handle(IpcChannels.forumPickMedia, async (): Promise<ForumMediaPick[] | null> => {
    if (!mainWindow) return null
    const result = await dialog.showOpenDialog(mainWindow, {
      title: tr('选择论坛附件'),
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: tr('图片和视频'), extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'mp4', 'webm'] }]
    })
    if (result.canceled || result.filePaths.length === 0) return null
    const mimes: Record<string, string> = {
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.webp': 'image/webp',
      '.gif': 'image/gif',
      '.mp4': 'video/mp4',
      '.webm': 'video/webm'
    }
    const picks: ForumMediaPick[] = []
    for (const path of result.filePaths.slice(0, 9)) {
      const mime = mimes[extname(path).toLowerCase()]
      if (!mime) continue
      try {
        const stats = statSync(path)
        if (!stats.isFile()) continue
        picks.push({
          path,
          name: basename(path),
          kind: mime.startsWith('image/') ? 'image' : 'video',
          size: stats.size,
          mime
        })
      } catch {
        // 单个文件读取失败时继续其余附件。
      }
    }
    return picks.length ? picks : null
  })

  ipcMain.handle(IpcChannels.forumAttachMedia, async (_event, attachmentId: unknown) => {
    if (!forumService) return { ok: false as const, error: '论坛未就绪' }
    if (typeof attachmentId !== 'string') return { ok: false as const, error: '参数不合法' }
    return forumService.attachMedia(attachmentId)
  })

  ipcMain.handle(IpcChannels.piPickProject, async (): Promise<string | null> => {
    if (!mainWindow) return null
    const result = await dialog.showOpenDialog(mainWindow, {
      title: tr('选择 Pi 编程项目文件夹'),
      properties: ['openDirectory', 'createDirectory']
    })
    return result.canceled || result.filePaths.length === 0 ? null : result.filePaths[0]
  })

  ipcMain.handle(IpcChannels.piPickFiles, async (): Promise<string[] | null> => {
    if (!mainWindow) return null
    const result = await dialog.showOpenDialog(mainWindow, {
      title: tr('选择要引用给 Pi 的文件'),
      properties: ['openFile', 'multiSelections']
    })
    return result.canceled || result.filePaths.length === 0 ? null : result.filePaths
  })

  ipcMain.handle(IpcChannels.piPickImages, async (): Promise<PiImageAttachment[] | null> => {
    if (!mainWindow) return null
    const result = await dialog.showOpenDialog(mainWindow, {
      title: tr('选择要发送给 Pi 的图片'),
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: tr('图片'), extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif'] }]
    })
    if (result.canceled || result.filePaths.length === 0) return null
    const mimes: Record<string, string> = {
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.webp': 'image/webp',
      '.gif': 'image/gif'
    }
    const images: PiImageAttachment[] = []
    for (const path of result.filePaths.slice(0, 6)) {
      const mimeType = mimes[extname(path).toLowerCase()]
      if (!mimeType) continue
      try {
        const stats = statSync(path)
        if (!stats.isFile() || stats.size <= 0 || stats.size > 8 * 1024 * 1024) continue
        images.push({
          name: basename(path),
          mimeType,
          data: readFileSync(path).toString('base64')
        })
      } catch {
        // 单个图片读取失败时继续导入其余图片。
      }
    }
    return images.length ? images : null
  })

  const piRuntimeStatus = async (): Promise<PiRuntimeStatus> => {
    const command = resolvePiCommand()
    const nodeVersion = await probeVersion('node')
    const npmCommand = resolveNpmCommand()
    const npmVersion = npmCommand ? await probeVersion(npmCommand) : ''
    const nodeMajor = Number.parseInt(nodeVersion.replace(/^v/, '').split('.')[0] ?? '', 10)
    return {
      found: Boolean(command),
      command: command ?? '',
      nodeVersion,
      npmVersion,
      canInstall: Boolean(npmVersion) && Number.isFinite(nodeMajor) && nodeMajor >= 22
    }
  }

  ipcMain.handle(IpcChannels.piRuntimeStatus, () => piRuntimeStatus())
  ipcMain.handle(IpcChannels.piConfigScan, (): PiConfigSuggestion[] => scanPiConfigs())
  ipcMain.handle(IpcChannels.piRuntimeInstall, async () => {
    const npm = resolveNpmCommand() ?? (process.platform === 'win32' ? 'npm.cmd' : 'npm')
    try {
      const child = spawnAgentProcess({
        command: npm,
        args: ['install', '-g', '@earendil-works/pi-coding-agent'],
        cwd: app.getPath('userData'),
        env: { NO_UPDATE_NOTIFIER: '1' }
      })
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          void killProcessTree(child.pid)
          reject(new Error('安装超时，请检查网络后重试'))
        }, 5 * 60_000)
        child.once('error', (error) => {
          clearTimeout(timer)
          reject(error)
        })
        child.once('exit', (code) => {
          clearTimeout(timer)
          if (code === 0) resolve()
          else reject(new Error(`npm 安装失败（退出码 ${code ?? 'unknown'}）`))
        })
      })
      return { ok: true as const, status: await piRuntimeStatus() }
    } catch (error) {
      return {
        ok: false as const,
        error: error instanceof Error ? error.message : String(error),
        status: await piRuntimeStatus()
      }
    }
  })

  const externalSync = new ExternalSyncService(
    externalSyncScriptPath(app.getAppPath(), process.resourcesPath, app.isPackaged)
  )
  const ffmpegPath = app.isPackaged
    ? join(process.resourcesPath, 'ffmpeg', 'ffmpeg.exe')
    : join(app.getAppPath(), 'build', 'ffmpeg', 'ffmpeg.exe')
  const recordings = new RecordingService(() => join(app.getPath('videos'), 'YangGe Recordings'), ffmpegPath)
  const isMainSender = (event: Electron.IpcMainInvokeEvent): boolean =>
    Boolean(mainWindow && !mainWindow.isDestroyed() && event.sender === mainWindow.webContents && event.senderFrame === mainWindow.webContents.mainFrame)

  ipcMain.handle(
    IpcChannels.externalSyncSend,
    (_event, platform: unknown, nickname: unknown, text: unknown) =>
      externalSync.send(platform, nickname, text)
  )
  const setRecordingProtection = (enabled: boolean): void => {
    // Windows 10 2004+ 的 WDA_EXCLUDEFROMCAPTURE：录屏时不把阳鸽自己录进去；
    // 其他平台/旧系统不存在该能力时安静退化为普通窗口。
    try { mainWindow?.setContentProtection(enabled) } catch { /* ignore unsupported platform */ }
  }
  ipcMain.handle(IpcChannels.recordSources, event => isMainSender(event) ? recordings.sources() : [])
  ipcMain.handle(IpcChannels.recordStart, (event, label: unknown) => {
    if (!isMainSender(event)) return null
    const text = typeof label === 'string' ? label.slice(0, 80) : ''
    const started = recordings.start(text)
    if (started) setRecordingProtection(true)
    return started
  })
  ipcMain.handle(IpcChannels.recordChunk, (event, id: unknown, bytes: unknown) => {
    if (!isMainSender(event) || typeof id !== 'string' || !(bytes instanceof ArrayBuffer)) return false
    return recordings.append(id, bytes)
  })
  ipcMain.handle(IpcChannels.recordFinish, (event, id: unknown) => {
    if (!isMainSender(event) || typeof id !== 'string') return { ok: false }
    setRecordingProtection(false)
    return recordings.finish(id)
  })
  ipcMain.handle(IpcChannels.recordList, event => isMainSender(event) ? recordings.list() : [])
  ipcMain.handle(IpcChannels.recordOpen, async (event, path: unknown) => {
    if (!isMainSender(event)) return false
    const resolved = recordings.resolve(path)
    if (!resolved) return false
    return (await shell.openPath(resolved)) === ''
  })
  ipcMain.handle(IpcChannels.recordReveal, (event, path: unknown) => {
    if (!isMainSender(event)) return false
    const resolved = recordings.resolve(path)
    if (!resolved) return false
    shell.showItemInFolder(resolved)
    return true
  })
  ipcMain.handle(IpcChannels.recordDelete, (event, path: unknown) => {
    if (!isMainSender(event)) return false
    return recordings.delete(path)
  })

  ipcMain.handle(IpcChannels.piStart, async (_event, input: unknown): Promise<PiStartResult> => {
    if (!isPiStartInput(input)) return { ok: false, error: 'Pi 启动参数不合法' }
    if (lockScreenActive) return { ok: false, error: '请先解锁再使用 AI 编程' }
    return getPiService().start({ ...input, router: normalizeRouter(input.router) })
  })

  ipcMain.handle(IpcChannels.piStop, async (): Promise<void> => {
    await piService?.stop()
  })

  const piImages = (value: unknown): PiImageAttachment[] => {
    if (!Array.isArray(value)) return []
    const images: PiImageAttachment[] = []
    for (const item of value.slice(0, 6)) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue
      const raw = item as Record<string, unknown>
      if (
        typeof raw.name !== 'string' ||
        typeof raw.mimeType !== 'string' ||
        !/^image\/(?:png|jpeg|webp|gif)$/i.test(raw.mimeType) ||
        typeof raw.data !== 'string' ||
        raw.data.length === 0 ||
        raw.data.length > 12 * 1024 * 1024
      ) {
        continue
      }
      images.push({ name: raw.name.slice(0, 200), mimeType: raw.mimeType, data: raw.data })
    }
    return images
  }

  ipcMain.handle(IpcChannels.piPrompt, async (_event, text: unknown, images: unknown): Promise<PiStartResult> => {
    if (lockScreenActive) return { ok: false, error: '请先解锁再使用 AI 编程' }
    if (typeof text !== 'string' || text.length === 0 || text.length > 128 * 1024) {
      return { ok: false, error: '提示词不合法' }
    }
    return getPiService().prompt(text, piImages(images))
  })

  ipcMain.handle(
    IpcChannels.piFollowUp,
    async (_event, text: unknown, mode: unknown, images: unknown): Promise<PiStartResult> => {
      if (lockScreenActive) return { ok: false, error: '请先解锁再使用 AI 编程' }
      if (typeof text !== 'string' || text.length === 0 || text.length > 128 * 1024) {
        return { ok: false, error: '提示词不合法' }
      }
      if (mode !== 'steer' && mode !== 'followUp') return { ok: false, error: '追加方式不合法' }
      return getPiService().followUp(text, mode, piImages(images))
    }
  )

  ipcMain.handle(IpcChannels.piGetState, async (): Promise<PiStateView | null> => {
    if (lockScreenActive) return null
    return piService ? piService.getStateView() : null
  })

  ipcMain.handle(IpcChannels.piListSessions, async (): Promise<PiSessionView[]> => {
    if (lockScreenActive) return []
    return piService ? piService.listSessions() : []
  })

  ipcMain.handle(IpcChannels.piNewSession, async (): Promise<PiStartResult> => {
    if (lockScreenActive) return { ok: false, error: '请先解锁再使用 AI 编程' }
    return piService ? piService.newSession() : { ok: false, error: 'Pi 尚未启动' }
  })

  ipcMain.handle(IpcChannels.piSwitchSession, async (_event, file: unknown): Promise<PiStartResult> => {
    if (lockScreenActive) return { ok: false, error: '请先解锁再使用 AI 编程' }
    if (typeof file !== 'string' || !file) return { ok: false, error: '会话参数不合法' }
    return piService ? piService.switchSession(file) : { ok: false, error: 'Pi 尚未启动' }
  })

  ipcMain.handle(IpcChannels.piAbort, async (): Promise<boolean> => {
    return (await piService?.abort()) ?? false
  })

  ipcMain.handle(
    IpcChannels.piSetModel,
    async (_event, provider: unknown, modelId: unknown): Promise<PiStartResult> => {
      if (typeof provider !== 'string' || typeof modelId !== 'string') {
        return { ok: false, error: '模型参数不合法' }
      }
      return getPiService().setModel(provider, modelId)
    }
  )

  ipcMain.handle(
    IpcChannels.piSetThinking,
    async (_event, level: unknown): Promise<PiStartResult> => {
      if (typeof level !== 'string' || level.length > 40) {
        return { ok: false, error: '思考程度参数不合法' }
      }
      return getPiService().setThinkingLevel(level)
    }
  )

  ipcMain.handle(
    IpcChannels.piMagpieModels,
    async (_event, baseUrl: unknown, apiKey: unknown) => {
      if (typeof baseUrl !== 'string' || typeof apiKey !== 'string') {
        throw new Error('Magpie 参数不合法')
      }
      return listMagpieModels(baseUrl, apiKey)
    }
  )

  // ——— ACP Agent：只校验参数并转发；生命周期与权限在 AcpAgentService ———
  ipcMain.handle(IpcChannels.agentList, () => agentService?.listAgents() ?? [])

  ipcMain.handle(IpcChannels.agentProfileUpdate, (_event, input: unknown) => {
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      return { ok: false, error: 'Agent 设置不合法' }
    }
    if (!agentService) return { ok: false, error: 'Agent 存储不可用' }
    return agentService.updateAgentProfile(input as AgentProfileUpdate)
  })

  ipcMain.handle(IpcChannels.agentModels, (_event, agentId: unknown) =>
    agentService?.listAgentModels(typeof agentId === 'string' ? agentId : '') ?? {
      ok: false,
      error: 'Agent 服务不可用'
    }
  )

  ipcMain.handle(IpcChannels.agentScan, () => {
    if (!agentService) return { ok: false, error: 'Agent 存储不可用' }
    return agentService.scanAgents()
  })

  ipcMain.handle(IpcChannels.agentProbe, (_event, path: unknown) => {
    if (typeof path !== 'string' || path.length === 0 || path.length > 4096) {
      return { ok: false, error: '路径不合法' }
    }
    if (!agentService) return { ok: false, error: 'Agent 存储不可用' }
    return agentService.probeAgent(path)
  })

  ipcMain.handle(IpcChannels.agentPickCommand, async (): Promise<string | null> => {
    if (!mainWindow) return null
    const result = await dialog.showOpenDialog(mainWindow, {
      title: tr('选择 Agent 可执行文件'),
      properties: ['openFile'],
      ...(process.platform === 'win32'
        ? { filters: [{ name: tr('可执行文件'), extensions: ['exe', 'cmd', 'bat'] }] }
        : {})
    })
    return result.canceled || result.filePaths.length === 0 ? null : result.filePaths[0]
  })

  ipcMain.handle(IpcChannels.agentPickCwd, async (): Promise<string | null> => {
    if (!mainWindow) return null
    const result = await dialog.showOpenDialog(mainWindow, {
      title: tr('选择 Agent 工作目录'),
      properties: ['openDirectory', 'createDirectory']
    })
    return result.canceled || result.filePaths.length === 0 ? null : result.filePaths[0]
  })

  ipcMain.handle(IpcChannels.agentSessionList, () => agentService?.listSessions() ?? [])

  ipcMain.handle(IpcChannels.agentSessionNew, (_event, agentId: unknown, cwd: unknown) => {
    if (typeof agentId !== 'string' || agentId.length === 0 || agentId.length > 64) {
      return { ok: false, error: 'Agent 标识不合法' }
    }
    if (cwd !== undefined && (typeof cwd !== 'string' || cwd.length > 4096)) {
      return { ok: false, error: '工作目录不合法' }
    }
    if (!agentService) return { ok: false, error: 'Agent 存储不可用' }
    return agentService.newSession(agentId, typeof cwd === 'string' ? cwd : undefined)
  })

  ipcMain.handle(IpcChannels.agentPrompt, (_event, sessionId: unknown, text: unknown) => {
    if (typeof sessionId !== 'string' || sessionId.length === 0 || sessionId.length > 64) {
      return { ok: false, error: '会话标识不合法' }
    }
    if (typeof text !== 'string' || text.length === 0 || text.length > 200_000) {
      return { ok: false, error: '消息不合法' }
    }
    if (!agentService) return { ok: false, error: 'Agent 存储不可用' }
    return agentService.prompt(sessionId, text)
  })

  ipcMain.handle(IpcChannels.agentCancel, (_event, sessionId: unknown) => {
    if (typeof sessionId === 'string' && sessionId.length <= 64) agentService?.cancel(sessionId)
  })

  ipcMain.handle(IpcChannels.agentSessionClose, (_event, sessionId: unknown) => {
    if (typeof sessionId === 'string' && sessionId.length <= 64) {
      return agentService?.closeSession(sessionId)
    }
    return undefined
  })

  ipcMain.handle(
    IpcChannels.agentPermissionRespond,
    (_event, requestId: unknown, decision: unknown) => {
      if (typeof requestId !== 'string' || requestId.length === 0 || requestId.length > 128) {
        return { ok: false, error: '权限请求标识不合法' }
      }
      if (!isAgentPermissionDecision(decision)) {
        return { ok: false, error: '权限决策不合法' }
      }
      if (!agentService) return { ok: false, error: 'Agent 存储不可用' }
      return agentService.respondPermission(requestId, decision)
    }
  )

  ipcMain.handle(IpcChannels.agentAuditList, (_event, limit: unknown) => {
    const safeLimit = typeof limit === 'number' && Number.isInteger(limit) ? limit : 100
    return agentService?.listAudit(safeLimit) ?? []
  })

  ipcMain.handle(IpcChannels.agentTaskList, (_event, limit: unknown) =>
    agentTaskController?.list(limit) ?? []
  )

  ipcMain.handle(IpcChannels.agentTaskCreate, (_event, input: unknown) =>
    agentTaskController?.create(input) ?? {
      ok: false,
      error: 'Agent 任务存储不可用'
    }
  )

  ipcMain.handle(IpcChannels.agentTaskGet, (_event, taskId: unknown) =>
    agentTaskController?.get(taskId) ?? null
  )

  ipcMain.handle(IpcChannels.agentTaskStart, (_event, taskId: unknown) =>
    agentTaskController?.start(taskId) ?? {
      ok: false,
      error: 'Agent 任务存储不可用'
    }
  )

  ipcMain.handle(IpcChannels.agentTaskApprovePlan, (_event, taskId: unknown) =>
    agentTaskController?.approvePlan(taskId) ?? {
      ok: false,
      error: 'Agent 任务存储不可用'
    }
  )

  ipcMain.handle(IpcChannels.agentTaskPause, (_event, taskId: unknown) =>
    agentTaskController?.pause(taskId) ?? {
      ok: false,
      error: 'Agent 任务存储不可用'
    }
  )

  ipcMain.handle(IpcChannels.agentTaskResume, (_event, taskId: unknown) =>
    agentTaskController?.resume(taskId) ?? {
      ok: false,
      error: 'Agent 任务存储不可用'
    }
  )

  ipcMain.handle(IpcChannels.agentTaskCancel, (_event, taskId: unknown) =>
    agentTaskController?.cancel(taskId) ?? {
      ok: false,
      error: 'Agent 任务存储不可用'
    }
  )

  ipcMain.handle(IpcChannels.agentTaskChat, (_event, taskId: unknown, text: unknown) =>
    agentTaskController?.chat(taskId, text) ?? {
      ok: false,
      error: 'Agent 任务存储不可用'
    }
  )

  ipcMain.handle(IpcChannels.agentTaskEvents, (_event, taskId: unknown, limit: unknown) =>
    agentTaskController?.events(taskId, limit) ?? []
  )

  ipcMain.handle(IpcChannels.agentTaskDiff, (_event, taskId: unknown) =>
    agentTaskController?.diff(taskId) ?? {
      ok: false,
      error: 'Agent 任务存储不可用'
    }
  )

  ipcMain.handle(IpcChannels.agentTaskApply, (_event, taskId: unknown) =>
    agentTaskController?.apply(taskId) ?? {
      ok: false,
      error: 'Agent 任务存储不可用'
    }
  )

  ipcMain.handle(IpcChannels.agentTaskRemoveWorktree, (_event, taskId: unknown) =>
    agentTaskController?.removeWorktree(taskId) ?? {
      ok: false,
      error: 'Agent 任务存储不可用'
    }
  )

  ipcMain.handle(
    IpcChannels.agentTaskPermissionRespond,
    (_event, taskId: unknown, requestId: unknown, decision: unknown) =>
      agentTaskController?.respondPermission(taskId, requestId, decision) ?? {
        ok: false,
        error: 'Agent 任务存储不可用'
      }
  )

  ipcMain.handle(IpcChannels.workTaskProjectList, () => workTaskController?.listProjects() ?? [])

  ipcMain.handle(IpcChannels.workTaskList, (_event, filter: unknown) =>
    workTaskController?.listTasks(filter) ?? []
  )

  ipcMain.handle(IpcChannels.workTaskProjectCreate, (_event, name: unknown) =>
    workTaskController?.createProject(name) ?? { ok: false, error: '任务存储不可用' }
  )

  ipcMain.handle(IpcChannels.workTaskProjectRename, (_event, projectId: unknown, name: unknown) =>
    workTaskController?.renameProject(projectId, name) ?? {
      ok: false,
      error: '任务存储不可用'
    }
  )

  ipcMain.handle(IpcChannels.workTaskProjectDelete, (_event, projectId: unknown) =>
    workTaskController?.deleteProject(projectId) ?? { ok: false, error: '任务存储不可用' }
  )

  ipcMain.handle(IpcChannels.workTaskCreate, (_event, input: unknown) =>
    workTaskController?.createTask(input) ?? { ok: false, error: '任务存储不可用' }
  )

  ipcMain.handle(IpcChannels.workTaskUpdate, (_event, taskId: unknown, patch: unknown) =>
    workTaskController?.updateTask(taskId, patch) ?? { ok: false, error: '任务存储不可用' }
  )

  ipcMain.handle(IpcChannels.workTaskDelete, (_event, taskId: unknown) =>
    workTaskController?.deleteTask(taskId) ?? { ok: false, error: '任务存储不可用' }
  )

  ipcMain.handle(IpcChannels.workTaskShare, (_event, taskId: unknown, peerIds: unknown) =>
    workTaskController?.shareTask(taskId, peerIds) ?? { ok: false, error: '任务存储不可用' }
  )

  ipcMain.handle(IpcChannels.workTaskUnshare, (_event, taskId: unknown, peerId: unknown) =>
    workTaskController?.unshareTask(taskId, peerId) ?? { ok: false, error: '任务存储不可用' }
  )

  ipcMain.handle(IpcChannels.workTaskAssign, (_event, taskId: unknown, peerId: unknown) =>
    workTaskController?.assignTask(taskId, peerId) ?? { ok: false, error: '任务存储不可用' }
  )

  ipcMain.handle(IpcChannels.workTaskAssignmentRespond, (_event, taskId: unknown, accept: unknown) =>
    workTaskController?.respondAssignment(taskId, accept) ?? { ok: false, error: '任务存储不可用' }
  )

  ipcMain.handle(IpcChannels.workTaskAssignmentStatus, (_event, taskId: unknown, status: unknown) =>
    workTaskController?.setAssignedStatus(taskId, status) ?? { ok: false, error: '任务存储不可用' }
  )

  ipcMain.handle(IpcChannels.workTaskBadgeGet, () =>
    workTaskReminders?.getBadge() ?? { dueToday: 0, overdue: 0 }
  )

  ipcMain.handle(IpcChannels.convList, () => chat?.listConversations() ?? [])

  ipcMain.handle(IpcChannels.convOpen, (_event, peerId: unknown) => {
    if (typeof peerId !== 'string' || peerId.length === 0 || peerId.length > 64) return null
    return chat?.openConversation(peerId) ?? null
  })

  ipcMain.handle(IpcChannels.convMarkRead, (_event, convId: unknown) => {
    if (typeof convId === 'string' && convId.length <= 128) {
      attendedConvId = convId
      chat?.markRead(convId)
    }
  })

  ipcMain.handle(IpcChannels.convPin, (_event, convId: unknown, pinned: unknown) => {
    if (typeof convId === 'string' && convId.length <= 128 && typeof pinned === 'boolean') {
      chat?.setPinned(convId, pinned)
    }
  })

  ipcMain.handle(IpcChannels.convMute, (_event, convId: unknown, muted: unknown) => {
    if (typeof convId === 'string' && convId.length <= 128 && typeof muted === 'boolean') {
      chat?.setMuted(convId, muted)
    }
  })

  ipcMain.handle(IpcChannels.convRemove, (_event, convId: unknown) => {
    if (typeof convId === 'string' && convId.length <= 128) chat?.removeConversation(convId)
  })

  ipcMain.handle(IpcChannels.msgPage, (_event, convId: unknown, beforeSeq: unknown, limit: unknown) => {
    if (typeof convId !== 'string' || convId.length > 128 || !chat) return []
    const before = typeof beforeSeq === 'number' && Number.isInteger(beforeSeq) ? beforeSeq : null
    const lim = typeof limit === 'number' && limit >= 1 && limit <= 200 ? limit : 50
    return chat.pageMessages(convId, before, lim)
  })

  ipcMain.handle(IpcChannels.msgSend, (_event, peerId: unknown, text: unknown) => {
    if (typeof peerId !== 'string' || peerId.length === 0 || peerId.length > 64) return null
    if (typeof text !== 'string' || text.length === 0 || text.length > 4096) return null
    return chat?.sendText(peerId, text) ?? null
  })

  ipcMain.handle(IpcChannels.msgResend, (_event, msgId: unknown): boolean => {
    if (typeof msgId !== 'string' || msgId.length === 0 || msgId.length > 64) return false
    return chat?.resend(msgId) ?? false
  })

  ipcMain.handle(IpcChannels.msgRecall, (_event, msgId: unknown): boolean => {
    if (typeof msgId !== 'string' || msgId.length === 0 || msgId.length > 64) return false
    return chat?.recall(msgId) ?? false
  })

  ipcMain.handle(IpcChannels.msgFavoriteToggle, (_event, msgId: unknown): boolean => {
    if (!favoriteRepo || !msgRepoRef) return false
    if (typeof msgId !== 'string' || msgId.length === 0 || msgId.length > 64) return false
    const row = msgRepoRef.get(msgId)
    if (!row) return false
    const next = !favoriteRepo.has(msgId)
    favoriteRepo.set(msgId, row.conv_id, next, Date.now())
    return next
  })

  ipcMain.handle(IpcChannels.msgFavoriteIds, (): string[] => favoriteRepo?.ids() ?? [])

  ipcMain.handle(IpcChannels.msgFavoriteList, (): MessageView[] => {
    if (!favoriteRepo || !msgRepoRef) return []
    const rows = favoriteRepo.list(200)
    const views: MessageView[] = []
    for (const favorite of rows) {
      const row = msgRepoRef.get(favorite.msg_id)
      if (row) views.push(msgRowToView(row))
    }
    return views
  })

  ipcMain.handle(IpcChannels.msgNudge, async (_event, peerId: unknown, style: unknown): Promise<NudgeResult> => {
    if (typeof peerId !== 'string' || peerId.length === 0 || peerId.length > 64) {
      return { ok: false, reason: 'invalid' }
    }
    return chat?.sendNudge(peerId, normalizeNudgeStyle(style)) ?? { ok: false, reason: 'invalid' }
  })

  ipcMain.handle(IpcChannels.desktopNudgeShow, (_event, style: unknown): boolean => {
    if (appState?.config.nudgeEffects === false || appState?.config.nudgeEffectSurface !== 'desktop') {
      return false
    }
    const normalized = normalizeNudgeStyle(style)
    return normalized ? showDesktopNudge(normalized) : false
  })

  ipcMain.handle(IpcChannels.groupNudge, async (_event, groupId: unknown, style: unknown): Promise<NudgeResult> => {
    if (typeof groupId !== 'string' || groupId.length === 0 || groupId.length > 64) {
      return { ok: false, reason: 'invalid' }
    }
    return groups?.sendNudge(groupId, style) ?? { ok: false, reason: 'invalid' }
  })

  ipcMain.handle(IpcChannels.msgPk, (_event, convId: unknown, game: unknown) => {
    if (typeof convId !== 'string' || convId.length === 0 || convId.length > 128) return null
    if (game !== 'dice' && game !== 'rps') return null
    if (convId.startsWith('single:')) return chat?.sendPk(convId.slice(7), game) ?? null
    if (convId.startsWith('group:')) return groups?.sendPk(convId.slice(6), game) ?? null
    return null
  })

  ipcMain.handle(IpcChannels.duelInvite, (_event, peerId: unknown) => {
    if (typeof peerId !== 'string' || peerId.length === 0 || peerId.length > 64) {
      return { ok: false, reason: 'invalid' }
    }
    return duel?.invite(peerId) ?? { ok: false, reason: 'no-session' }
  })

  ipcMain.handle(IpcChannels.duelRespond, (_event, matchId: unknown, accept: unknown) => {
    if (typeof matchId !== 'string' || matchId.length === 0 || matchId.length > 64) {
      return { ok: false, reason: 'invalid' }
    }
    if (typeof accept !== 'boolean') return { ok: false, reason: 'invalid' }
    return duel?.respond(matchId, accept) ?? { ok: false, reason: 'no-session' }
  })

  ipcMain.handle(IpcChannels.duelMove, (_event, matchId: unknown, action: unknown) => {
    if (typeof matchId !== 'string' || matchId.length === 0 || matchId.length > 64) {
      return { ok: false, reason: 'invalid' }
    }
    if (!isDuelAction(action)) return { ok: false, reason: 'invalid' }
    return duel?.move(matchId, action) ?? { ok: false, reason: 'no-session' }
  })

  ipcMain.handle(IpcChannels.duelQuit, (_event, matchId: unknown) => {
    if (typeof matchId !== 'string' || matchId.length === 0 || matchId.length > 64) {
      return { ok: false, reason: 'invalid' }
    }
    return duel?.quit(matchId) ?? { ok: false, reason: 'no-session' }
  })

  ipcMain.handle(IpcChannels.duelClose, (_event, matchId: unknown) => {
    if (typeof matchId !== 'string' || matchId.length === 0 || matchId.length > 64) {
      return { ok: false, reason: 'invalid' }
    }
    return duel?.close(matchId) ?? { ok: false, reason: 'no-session' }
  })

  ipcMain.handle(IpcChannels.duelGet, () => duel?.currentView() ?? null)

  ipcMain.handle(IpcChannels.msgForward, async (_event, msgId: unknown, targets: unknown) => {
    if (typeof msgId !== 'string' || msgId.length === 0 || msgId.length > 64) {
      return { ok: 0, total: 0, messages: [] }
    }
    if (!Array.isArray(targets) || targets.length === 0 || targets.length > 50) {
      return { ok: 0, total: 0, messages: [] }
    }
    const clean: ForwardTarget[] = []
    for (const item of targets) {
      if (typeof item !== 'object' || item === null) continue
      const target = item as Record<string, unknown>
      if ((target.type !== 'single' && target.type !== 'group') || typeof target.id !== 'string') {
        continue
      }
      if (target.id.length === 0 || target.id.length > 64) continue
      clean.push({ type: target.type, id: target.id })
    }
    return forward?.forward(msgId, clean) ?? { ok: 0, total: clean.length, messages: [] }
  })

  function currentLocalApiSettings(): SettingsView['localApi'] {
    return {
      enabled: appState?.config.localApi.enabled !== false,
      running: localApiServer?.running === true,
      port: localApiServer?.port ?? null
    }
  }

  function createLocalApiPort(): LocalApiPort {
    return {
      status: () => ({
        version: app.getVersion(),
        nodeId: appState?.nodeId ?? '',
        nick: appState?.config.nick ?? ''
      }),
      listContacts: ({ query, onlineOnly }) => {
        const needle = query.trim().toLowerCase()
        return peerViews()
          .filter((peer) => !onlineOnly || peer.online)
          .map((peer) => ({
            nodeId: peer.nodeId,
            name: peer.remark.trim() || peer.nick,
            online: peer.online,
            company: peer.company,
            dept: peer.dept,
            team: peer.team
          }))
          .filter((peer) => {
            if (!needle) return true
            return [peer.name, peer.nodeId, peer.company, peer.dept, peer.team]
              .some((value) => value.toLowerCase().includes(needle))
          })
      },
      listGroups: () =>
        (groups?.list() ?? []).map((group) => ({
          groupId: group.groupId,
          name: group.name,
          ownerId: group.ownerId,
          members: group.members.map((nodeId) => ({
            nodeId,
            name: resolvePeerDisplayName(nodeId) || nodeId
          }))
        })),
      listConversations: () =>
        (chat?.listConversations() ?? []).map((conv) => ({
          ...conv,
          name:
            conv.type === 'group'
              ? groups?.get(conv.peerId)?.name || conv.peerId
              : resolvePeerDisplayName(conv.peerId) || conv.peerId
        })),
      listMessages: (input) => {
        let convId = input.convId
        if (!convId) {
          if (input.peerId) convId = `single:${input.peerId}`
          else if (input.groupId) convId = `group:${input.groupId}`
        }
        if (!convId || !chat) return []
        return chat.pageMessages(convId, input.beforeSeq, input.limit)
      },
      getMessage: (id) => {
        const row = msgRepoRef?.get(id)
        return row ? msgRowToView(row) : null
      },
      sendMessage: (input) => {
        if (input.to.type === 'group') {
          return groups?.sendText(input.to.id, input.text, input.mentions, input.replyTo ?? undefined) ?? null
        }
        return chat?.sendText(input.to.id, input.text) ?? null
      },
      sendImage: async (input) => {
        const targetId = parseImageSendTarget(input.to.id)
        const path = parseImageOfferPath(input.path, 4096)
        if (!targetId || !path || !isAbsolute(path)) return null
        if (!files?.canSend()) return null
        try {
          return await offerImagePath(targetId, path, (id, paths, want) =>
            input.to.type === 'group'
              ? files?.offerGroupPaths(id, paths, want)
              : files?.offerPaths(id, paths, want)
          )
        } catch (err) {
          console.warn('[local-api] 发送图片失败：', err)
          return null
        }
      }
    }
  }

  function localApiRuntimeFile(): string {
    return join(app.getPath('userData'), 'local-api.json')
  }

  function removeLocalApiRuntimeFile(): void {
    try {
      rmSync(localApiRuntimeFile(), { force: true })
    } catch (err) {
      console.warn('[local-api] 清理运行时文件失败：', err)
    }
  }

  async function stopLocalApi(): Promise<void> {
    const current = localApiServer
    localApiServer = null
    if (!current) return
    try {
      await current.stop()
    } catch (err) {
      console.warn('[local-api] 停止失败：', err)
    }
  }

  async function syncLocalApi(): Promise<void> {
    const enabled = appState?.config.localApi.enabled !== false
    const before = JSON.stringify(currentLocalApiSettings())
    if (!enabled || isQuitting) {
      await stopLocalApi()
      removeLocalApiRuntimeFile()
      if (!isQuitting && JSON.stringify(currentLocalApiSettings()) !== before) broadcastSettings()
      return
    }
    if (localApiServer?.running) return
    if (localApiServer) await stopLocalApi()
    if (!appState || !chat || !groups || !msgRepoRef) {
      const missing = [
        !appState && 'appState',
        !chat && 'chat',
        !groups && 'groups',
        !msgRepoRef && 'msgRepoRef'
      ].filter(Boolean).join(',')
      console.warn(`[local-api] 依赖尚未就绪，暂不启动：${missing}`)
      diagnostics.record('network.listen', { kind: 'tcp', status: 'unavailable' })
      if (!isQuitting) broadcastSettings()
      return
    }
    const server = new LocalApiServer({
      userDataDir: app.getPath('userData'),
      port: createLocalApiPort()
    })
    try {
      await server.start()
      if (isQuitting || appState?.config.localApi.enabled === false) {
        try {
          await server.stop()
        } catch (err) {
          console.warn('[local-api] 停止失败：', err)
        }
        removeLocalApiRuntimeFile()
        if (!isQuitting && JSON.stringify(currentLocalApiSettings()) !== before) broadcastSettings()
        return
      }
      localApiServer = server
      diagnostics.record('network.listen', { kind: 'tcp', port: server.port ?? 0, status: 'ready' })
    } catch (err) {
      localApiServer = null
      diagnostics.record('network.listen', { kind: 'tcp', status: 'failed' }, err)
      console.error('[local-api] 启动失败：', err)
    }
    if (!isQuitting) broadcastSettings()
  }

  function refreshLocalApi(): Promise<void> {
    localApiChain = localApiChain
      .then(() => syncLocalApi())
      .catch((err) => {
        console.error('[local-api] 状态同步失败：', err)
      })
    return localApiChain
  }

  function stopLocalApiOnChain(): Promise<void> {
    localApiChain = localApiChain
      .then(async () => {
        await stopLocalApi()
        removeLocalApiRuntimeFile()
      })
      .catch((err) => {
        console.error('[local-api] 停止失败：', err)
      })
    return localApiChain
  }

  function settingsView(): SettingsView {
    const c = appState?.config
    const fontScale = c && (c.fontScale === 110 || c.fontScale === 125) ? c.fontScale : 100
    const sound =
      c?.sound === 'drop' || c?.sound === 'wood' || c?.sound === 'ding' ? c.sound : 'none'
    return {
      nick: c?.nick ?? '',
      company: c?.company ?? '',
      dept: c?.dept ?? '',
      team: c?.team ?? '',
      host: appState?.profile.host ?? '',
      avatar: c?.avatar ?? -1,
      avatarHash: c?.avatarHash ?? '',
      setupDone: c?.setupDone ?? true,
      presenceStatus: isPresenceStatus(c?.presenceStatus) ? c.presenceStatus : 'online',
      fileDir: c?.fileDir ?? '',
      defaultFileDir: defaultFileDir(),
      ai: normalizeAi(c?.ai),
      localApi: currentLocalApiSettings(),
      clipboardFollow: normalizeClipboardFollow(c?.clipboardFollow),
      accent: (['indigo', 'teal', 'rose', 'amber', 'forest'] as const).includes(c?.accent as never)
        ? (c?.accent as 'indigo' | 'teal' | 'rose' | 'amber' | 'forest')
        : 'indigo',
      chatBackground: (['plain', 'dove', 'dots', 'aurora'] as const).includes(c?.chatBackground as never)
        ? (c?.chatBackground as 'plain' | 'dove' | 'dots' | 'aurora')
        : 'dots',
      notifications: c?.notifications !== false,
      manualPeers: c?.manualPeers ?? [],
      scanRanges: c?.scanRanges ?? [],
      scanRangeItems: scanRangeItems(),
      udpPort: c?.udpPort ?? udpPort,
      tcpPort: c?.tcpPort ?? tcpPort,
      hideOnCapture: c?.hideOnCapture !== false,
      autoLaunch: c?.autoLaunch !== false,
      closeToTray: c?.closeToTray !== false,
      startupMotion: c?.startupMotion !== false,
      nudgeEffects: c?.nudgeEffects !== false,
      nudgeEffectSurface: c?.nudgeEffectSurface === 'desktop' ? 'desktop' : 'chat',
      lockEnabled: c?.lockEnabled === true && isLockPinHash(c?.lockPinHash),
      lockHasPin: isLockPinHash(c?.lockPinHash),
      language: c?.language ?? 'zh-CN',
      theme: c?.theme === 'dark' ? 'dark' : 'light',
      fontScale,
      showMessagePreview: c?.showMessagePreview !== false,
      allowDirectFileSend: c?.allowDirectFileSend !== false,
      fileCabinet: {
        root: c?.fileCabinet?.root ?? '',
        mode: c?.fileCabinet?.mode ?? 'off',
        grantCount: share?.listGrants().length ?? 0
      },
      sound,
      sendKey: c?.sendKey === 'ctrlEnter' ? 'ctrlEnter' : 'enter',
      captureShortcut: c?.captureShortcut ?? DEFAULT_CAPTURE_SHORTCUT,
      showHideShortcut: c?.showHideShortcut ?? DEFAULT_SHOWHIDE_SHORTCUT,
      shortcutStatus: { ...shortcutStatus }
    }
  }

  function isValidSubmit(x: unknown): x is ProfileSubmit {
    if (typeof x !== 'object' || x === null) return false
    const s = x as Record<string, unknown>
    const str = (v: unknown, max: number, allowEmpty: boolean): boolean =>
      typeof v === 'string' && v.length <= max && (allowEmpty || v.trim().length > 0)
    return (
      str(s.nick, LIMITS.nick, false) &&
      str(s.company, LIMITS.company, true) &&
      str(s.dept, LIMITS.dept, true) &&
      str(s.team, LIMITS.team, true) &&
      isAvatarPresetValue(s.avatar) &&
      (s.avatarHash === undefined || s.avatarHash === '' || isAvatarHash(s.avatarHash)) &&
      typeof s.fileDir === 'string' &&
      s.fileDir.length <= 1024
    )
  }

  aiPortRef.current = new AiReplier({
    selfName: () => appState?.config.nick ?? '',
    nameOf: (nodeId) => resolvePeerDisplayName(nodeId),
    config: () => normalizeAi(appState?.config.ai),
    sendToPeer: (peerId, text) => {
      chat?.sendText(peerId, text)
    },
    sendToGroup: (groupId, text) => {
      groups?.sendText(groupId, text)
    }
  })

  ipcMain.handle(IpcChannels.settingsGet, (): SettingsView => settingsView())

  ipcMain.handle(IpcChannels.settingsSaveProfile, async (_event, submit: unknown): Promise<SettingsView> => {
    if (appState && isValidSubmit(submit)) {
      // 新头像哈希必须在受管缓存中真实存在，否则全网节点会对取不到的头像反复空请求（决议 #248）；
      // 与当前值相同的哈希放行，避免头像文件意外缺失时阻塞无关资料保存。
      if (
        submit.avatarHash !== undefined &&
        submit.avatarHash !== '' &&
        submit.avatarHash !== appState.config.avatarHash &&
        !(await avatarStore.has(submit.avatarHash))
      ) {
        return settingsView()
      }
      saveProfile(appState, {
        nick: submit.nick.trim(),
        company: submit.company.trim(),
        dept: submit.dept.trim(),
        team: submit.team.trim(),
        avatar: submit.avatar,
        ...(submit.avatarHash !== undefined ? { avatarHash: submit.avatarHash } : {}),
        fileDir: submit.fileDir.trim()
      })
      if (db) {
        porter = new PorterService(
          db,
          appState.nodeId,
          appState.config.nick,
          importedMediaDir(),
          [imagesDir(), stickersDir()],
          avatarsDir(),
          appState.config.avatarHash
        )
      }
      discovery?.announceProfile() // 资料变更即时广播（F-DISC-7 的发送侧）
      updateMainWindowTitle()
      broadcastSettings()
    }
    return settingsView()
  })

  ipcMain.handle(
    IpcChannels.avatarPickSource,
    async (event): Promise<AvatarSourcePick | null> => {
      const owner = BrowserWindow.fromWebContents(event.sender)
      const result = owner
        ? await dialog.showOpenDialog(owner, {
            title: tr('选择头像图片'),
            properties: ['openFile'],
            filters: [{ name: tr('图片'), extensions: AVATAR_PICKER_EXTENSIONS }]
          })
        : await dialog.showOpenDialog({
            title: tr('选择头像图片'),
            properties: ['openFile'],
            filters: [{ name: tr('图片'), extensions: AVATAR_PICKER_EXTENSIONS }]
          })
      if (result.canceled || result.filePaths.length === 0) return null
      const path = result.filePaths[0]
      try {
        const info = await stat(path)
        if (!info.isFile() || info.size <= 0) return { ok: false, error: tr('无法读取这张图片') }
        if (info.size > AVATAR_SOURCE_MAX_BYTES) {
          return { ok: false, error: tr('头像图片不能超过 20 MiB') }
        }
        const data = await readFile(path)
        const metadata = inspectImageMetadata(data)
        if (!metadata || metadata.format === 'gif') {
          return { ok: false, error: tr('请选择 JPG、PNG、WebP 或 BMP 静态图片') }
        }
        if (metadata.animated) return { ok: false, error: tr('暂不支持动态头像') }
        if (
          metadata.width > AVATAR_MAX_DIMENSION ||
          metadata.height > AVATAR_MAX_DIMENSION
        ) {
          return { ok: false, error: tr('头像图片单边不能超过 8192 像素') }
        }
        const bytes = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer
        return {
          ok: true,
          bytes,
          mime: avatarMime(metadata.format),
          width: metadata.width,
          height: metadata.height
        }
      } catch {
        return { ok: false, error: tr('无法读取这张图片') }
      }
    }
  )

  ipcMain.handle(
    IpcChannels.profileSetAvatar,
    async (_event, input: unknown): Promise<SettingsView> => {
      if (!appState || typeof input !== 'object' || input === null) {
        throw new Error('invalid-avatar')
      }
      const choice = input as { kind?: unknown; avatar?: unknown; bytes?: unknown }
      let avatar = appState.config.avatar
      let avatarHash = ''
      if (choice.kind === 'preset') {
        if (!isAvatarPresetValue(choice.avatar)) {
          throw new Error('invalid-avatar')
        }
        avatar = choice.avatar
      } else if (choice.kind === 'custom') {
        if (!(choice.bytes instanceof ArrayBuffer) || choice.bytes.byteLength > AVATAR_MAX_BYTES) {
          throw new Error('invalid-avatar')
        }
        avatarHash = (await avatarStore.save(choice.bytes)) ?? ''
        if (!avatarHash) throw new Error('invalid-avatar')
      } else {
        throw new Error('invalid-avatar')
      }

      saveProfile(appState, {
        nick: appState.config.nick,
        company: appState.config.company,
        dept: appState.config.dept,
        team: appState.config.team,
        avatar,
        avatarHash,
        fileDir: appState.config.fileDir
      })
      if (db) {
        porter = new PorterService(
          db,
          appState.nodeId,
          appState.config.nick,
          importedMediaDir(),
          [imagesDir(), stickersDir()],
          avatarsDir(),
          appState.config.avatarHash
        )
      }
      discovery?.announceProfile()
      const view = broadcastSettings()
      if (avatarHash) broadcastAvatarReady(avatarHash)
      scheduleAvatarPrune()
      return view
    }
  )

  ipcMain.handle(IpcChannels.settingsPickDir, async (): Promise<string | null> => {
    if (!mainWindow) return null
    const result = await dialog.showOpenDialog(mainWindow, {
      title: tr('选择文件保存位置'),
      properties: ['openDirectory', 'createDirectory']
    })
    return result.canceled || result.filePaths.length === 0 ? null : result.filePaths[0]
  })

  // ——— 我的文件柜（决议 #271/#276/#277）：ipc 层只做参数校验与转发，判定在 ShareService ———

  function shareGrantViews(): ShareGrantView[] {
    if (!share) return []
    return share.listGrants().map((g) => {
      const record = registry?.get(g.nodeId)
      return {
        nodeId: g.nodeId,
        name: resolvePeerDisplayName(g.nodeId) || g.nodeId.slice(0, 8),
        avatar: record?.profile.avatar ?? -1,
        avatarHash: record?.profile.avatarHash ?? '',
        online: record?.online === true,
        mode: g.mode
      }
    })
  }

  ipcMain.handle(
    IpcChannels.shareMySetRoot,
    async (event, clear: unknown): Promise<ShareRootPickResult> => {
      if (!appState) return { ok: false, reason: 'empty' }
      if (clear === true) {
        saveAppSettings(appState, {
          fileCabinet: { root: '', mode: appState.config.fileCabinet.mode }
        })
        return { ok: true, canceled: false, view: broadcastSettings() }
      }
      const owner = BrowserWindow.fromWebContents(event.sender) ?? mainWindow
      if (!owner) return { ok: true, canceled: true }
      const result = await dialog.showOpenDialog(owner, {
        title: tr('选择共享给同事的目录'),
        properties: ['openDirectory', 'createDirectory']
      })
      if (result.canceled || result.filePaths.length === 0) return { ok: true, canceled: true }
      const picked = result.filePaths[0]
      const check = evaluateShareRoot(picked, {
        home: app.getPath('home'),
        dataRoot: dataRoot()
      })
      if (!check.ok) return { ok: false, reason: check.reason }
      try {
        if (!statSync(check.path).isDirectory()) return { ok: false, reason: 'unreadable' }
        accessSync(check.path, fsConstants.R_OK)
      } catch {
        return { ok: false, reason: 'unreadable' }
      }
      saveAppSettings(appState, {
        fileCabinet: { root: check.path, mode: appState.config.fileCabinet.mode }
      })
      // 日志只记是否已设置，绝不记录共享根路径本身（决议 #6/#276）
      console.log('[share] 共享目录已设置')
      return { ok: true, canceled: false, view: broadcastSettings() }
    }
  )

  ipcMain.handle(IpcChannels.shareMySetMode, (_event, mode: unknown): SettingsView => {
    if (!appState || !isShareMode(mode)) return settingsView()
    saveAppSettings(appState, {
      fileCabinet: { root: appState.config.fileCabinet.root, mode }
    })
    return broadcastSettings()
  })

  ipcMain.handle(IpcChannels.shareMyReveal, (): boolean => {
    const root = appState?.config.fileCabinet.root ?? ''
    if (root.length === 0 || !existsSync(root)) return false
    shell.openPath(root).catch(() => undefined)
    return true
  })

  ipcMain.handle(IpcChannels.shareGrantList, (): ShareGrantView[] => shareGrantViews())

  ipcMain.handle(
    IpcChannels.shareGrantSet,
    (_event, nodeId: unknown, mode: unknown): ShareGrantView[] => {
      if (typeof nodeId !== 'string' || nodeId.length === 0 || nodeId.length > LIMITS.id) {
        return shareGrantViews()
      }
      if (mode !== null && !isShareMode(mode)) return shareGrantViews()
      share?.setGrant(nodeId, mode)
      broadcastSettings() // grantCount 变了，设置页与主窗一起刷新
      return shareGrantViews()
    }
  )

  // ——— 对方的文件柜（决议 #273/#275）：浏览与下载 ———

  /** 入口前置条件：对端在线且声明 shr1，否则给出确定的原因而不是让用户干等超时 */
  function shareTargetIssue(peerId: unknown): ShareBrowseFailReason | null {
    if (typeof peerId !== 'string' || peerId.length === 0 || peerId.length > LIMITS.id) {
      return 'offline'
    }
    const peer = registry?.get(peerId)
    if (!peer || !peer.online) return 'offline'
    if (!Array.isArray(peer.profile.caps) || !peer.profile.caps.includes(CAPS.fileCabinet)) {
      return 'unsupported'
    }
    return null
  }

  ipcMain.handle(
    IpcChannels.shareBrowse,
    async (
      _event,
      peerId: unknown,
      path: unknown,
      offset: unknown,
      snapshotId: unknown
    ): Promise<ShareBrowseResult> => {
      const issue = shareTargetIssue(peerId)
      if (issue) return { ok: false, reason: issue }
      if (typeof path !== 'string' || Buffer.byteLength(path, 'utf8') > SHARE_PATH_MAX) {
        return { ok: false, reason: 'not-found' }
      }
      const start = typeof offset === 'number' && Number.isSafeInteger(offset) && offset >= 0 ? offset : 0
      const reply = await requestShare(peerId as string, {
        op: 'list',
        reqId: randomUUID(),
        path,
        offset: start,
        ...(typeof snapshotId === 'string' && snapshotId.length > 0 && snapshotId.length <= LIMITS.id
          ? { snapshotId }
          : {})
      })
      if (!reply) return { ok: false, reason: 'timeout' }
      if (reply.op === 'deny') return { ok: false, reason: reply.reason }
      if (reply.op !== 'list-ok') return { ok: false, reason: 'timeout' }
      return {
        ok: true,
        path: reply.path,
        perm: reply.perm,
        snapshotId: reply.snapshotId,
        offset: reply.offset,
        total: reply.total,
        truncated: reply.truncated,
        entries: reply.entries
      }
    }
  )

  ipcMain.handle(
    IpcChannels.shareDownload,
    async (
      event,
      peerId: unknown,
      paths: unknown,
      saveAs: unknown
    ): Promise<ShareDownloadResult> => {
      const issue = shareTargetIssue(peerId)
      if (issue) return { ok: false, reason: issue }
      if (!Array.isArray(paths) || paths.length === 0 || paths.length > SHARE_GET_MAX_PATHS) {
        return { ok: false, reason: 'not-found' }
      }
      const clean: string[] = []
      for (const raw of paths) {
        if (typeof raw !== 'string' || raw.length === 0) return { ok: false, reason: 'not-found' }
        if (Buffer.byteLength(raw, 'utf8') > SHARE_PATH_MAX) return { ok: false, reason: 'not-found' }
        clean.push(raw)
      }
      const target = peerId as string

      let saveDir = join(
        appState?.config.fileDir || defaultFileDir(),
        shareDownloadDirName(resolvePeerDisplayName(target) || target)
      )
      if (saveAs === true) {
        const owner = BrowserWindow.fromWebContents(event.sender) ?? mainWindow
        if (!owner) return { ok: true, canceled: true }
        const picked = await dialog.showOpenDialog(owner, {
          title: tr('选择下载到哪个目录'),
          properties: ['openDirectory', 'createDirectory']
        })
        if (picked.canceled || picked.filePaths.length === 0) return { ok: true, canceled: true }
        saveDir = picked.filePaths[0]
      }

      // 先登记一次性授权再发请求：offer 可能在 sendReliable 的 ACK 之前就到（决议 #275）。
      // 句柄化后每次下载各管各的，连点两次不会互相顶掉落点（决议 #280）。
      const grant = shareDownloadGate.begin(target, saveDir, SHARE_GET_AUTH_TTL)
      const reqId = randomUUID()
      shareGetReq.set(target, reqId)
      const reply = await requestShare(target, { op: 'get', reqId, paths: clean })
      shareGetReq.delete(target)
      if (reply && reply.op === 'deny') {
        shareDownloadGate.cancel(grant)
        return { ok: false, reason: reply.reason }
      }
      // reply 为 null 有两种情况：传输已开始（授权被消费时提前唤醒）或对方没回应；
      // 本次授权还在说明确实没等到 offer。
      if (!reply && shareDownloadGate.isPending(grant)) {
        shareDownloadGate.cancel(grant)
        return { ok: false, reason: 'timeout' }
      }
      return { ok: true }
    }
  )

  ipcMain.handle(
    IpcChannels.shareUpload,
    async (
      event,
      peerId: unknown,
      localPaths: unknown,
      directory: unknown
    ): Promise<ShareUploadResult> => {
      const issue = shareTargetIssue(peerId)
      if (issue) return { ok: false, reason: issue === 'offline' ? 'offline' : 'unsupported' }
      const target = peerId as string

      let paths: string[]
      if (localPaths === null || localPaths === undefined) {
        const owner = BrowserWindow.fromWebContents(event.sender) ?? mainWindow
        if (!owner) return { ok: true, canceled: true }
        const picked = await dialog.showOpenDialog(owner, {
          title: directory === true ? tr('选择要上传的文件夹') : tr('选择要上传的文件'),
          properties: directory === true ? ['openDirectory'] : ['openFile', 'multiSelections']
        })
        if (picked.canceled || picked.filePaths.length === 0) return { ok: true, canceled: true }
        paths = picked.filePaths
      } else {
        // 拖拽进来的路径必须先经 file:grant-paths 授权，规则同普通文件发送
        if (!Array.isArray(localPaths) || localPaths.length === 0 || localPaths.length > 100) {
          return { ok: false, reason: 'unreadable' }
        }
        if (!localPaths.every((p) => typeof p === 'string' && p.length > 0 && p.length < 2048)) {
          return { ok: false, reason: 'unreadable' }
        }
        paths = localPaths as string[]
        if (!rendererPathGrants.consume(event.sender.id, paths)) {
          return { ok: false, reason: 'unreadable' }
        }
      }

      // 异步测算：整棵目录树的遍历不能占住主进程事件循环（决议 #278）
      const measured = await measureUploadPaths(paths)
      if (!measured) return { ok: false, reason: 'unreadable' }
      if (measured.totalSize > SHARE_PUT_MAX_BYTES) return { ok: false, reason: 'too-large' }
      const ok = await files?.offerSharePut(target, paths)
      if (!ok) return { ok: false, reason: 'rejected' }
      // 日志只记数量与字节数，不记文件名（决议 #6/#276）
      console.log(`[share] 上传已发起：${measured.fileCount} 项`)
      return { ok: true, fileCount: measured.fileCount }
    }
  )

  // 「最近有人放进来」（决议 #283）：只汇总已有传输记录，落盘目录经既有 file:reveal 打开
  ipcMain.handle(
    IpcChannels.shareRecentUploads,
    (_event, limit: unknown): ShareRecentUploadView[] => {
      const lim = typeof limit === 'number' && Number.isInteger(limit) ? limit : 10
      return (files?.listShareUploads(lim) ?? []).map((item) => {
        const record = registry?.get(item.peerId)
        return {
          transferId: item.transferId,
          nodeId: item.peerId,
          name: resolvePeerDisplayName(item.peerId) || item.peerId.slice(0, 8),
          avatar: record?.profile.avatar ?? -1,
          avatarHash: record?.profile.avatarHash ?? '',
          fileCount: item.fileCount,
          totalSize: item.totalSize,
          ts: item.ts
        }
      })
    }
  )

  ipcMain.handle(IpcChannels.filePick, async (event, directory: unknown): Promise<string[] | null> => {
    if (!mainWindow) return null
    const result = await dialog.showOpenDialog(mainWindow, {
      title: directory === true ? tr('选择要发送的文件夹') : tr('选择要发送的文件'),
      properties: directory === true ? ['openDirectory'] : ['openFile', 'multiSelections']
    })
    if (result.canceled || result.filePaths.length === 0) return null
    rendererPathGrants.grant(event.sender.id, result.filePaths)
    return result.filePaths
  })

  ipcMain.handle(IpcChannels.imgPick, async (event, purpose: unknown): Promise<string[] | null> => {
    if (!mainWindow) return null
    if (purpose !== undefined && purpose !== 'sticker') return null
    const result = await dialog.showOpenDialog(mainWindow, {
      title: purpose === 'sticker' ? tr('选择要导入的表情') : tr('选择要发送的图片'),
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: tr('图片'), extensions: IMAGE_PICKER_EXTENSIONS }]
    })
    if (result.canceled || result.filePaths.length === 0) return null
    const paths = filterImagePickerPaths(result.filePaths)
    if (paths.length === 0) return null
    const grants = purpose === 'sticker' ? stickerImportPathGrants : rendererPathGrants
    grants.grant(event.sender.id, paths)
    return paths
  })

  ipcMain.handle(IpcChannels.fileGrantPaths, (event, paths: unknown): string[] => {
    if (!Array.isArray(paths) || paths.length === 0 || paths.length > 100) return []
    const cleanPaths = paths.filter(
      (p): p is string => typeof p === 'string' && p.length > 0 && p.length < 2048 && existsSync(p)
    )
    if (cleanPaths.length === 0) return []
    rendererPathGrants.grant(event.sender.id, cleanPaths)
    return cleanPaths
  })

  ipcMain.handle(IpcChannels.fileOffer, async (event, peerId: unknown, paths: unknown) => {
    if (typeof peerId !== 'string' || peerId.length === 0 || peerId.length > 64) return null
    if (!Array.isArray(paths) || paths.length === 0 || paths.length > 100) return null
    if (!paths.every((p) => typeof p === 'string' && p.length > 0 && p.length < 2048)) return null
    const cleanPaths = paths as string[]
    if (!rendererPathGrants.consume(event.sender.id, cleanPaths)) return null
    return (await files?.offerPaths(peerId, cleanPaths)) ?? null
  })

  ipcMain.handle(IpcChannels.fileDirect, async (_event, transferId: unknown): Promise<boolean> => {
    if (typeof transferId !== 'string' || transferId.length === 0 || transferId.length > 64) {
      return false
    }
    return (await files?.requestDirect(transferId)) ?? false
  })

  ipcMain.handle(IpcChannels.groupFileOffer, async (event, groupId: unknown, paths: unknown) => {
    if (typeof groupId !== 'string' || groupId.length === 0 || groupId.length > 64) return null
    if (!Array.isArray(paths) || paths.length === 0 || paths.length > 100) return null
    if (!paths.every((p) => typeof p === 'string' && p.length > 0 && p.length < 2048)) return null
    const cleanPaths = paths as string[]
    if (!rendererPathGrants.consume(event.sender.id, cleanPaths)) return null
    return (await files?.offerGroupPaths(groupId, cleanPaths)) ?? null
  })

  ipcMain.handle(IpcChannels.fileAccept, async (_event, transferId: unknown, saveAs: unknown) => {
    if (typeof transferId !== 'string' || transferId.length > 64 || !files) return false
    let dir: string | undefined
    if (saveAs === true && mainWindow) {
      const result = await dialog.showOpenDialog(mainWindow, {
        title: tr('保存到…'),
        properties: ['openDirectory', 'createDirectory']
      })
      if (result.canceled || result.filePaths.length === 0) return false
      dir = result.filePaths[0]
    }
    return files.accept(transferId, dir)
  })

  ipcMain.handle(IpcChannels.fileDecline, async (_event, transferId: unknown) => {
    if (typeof transferId === 'string' && transferId.length <= 64) await files?.decline(transferId)
  })

  ipcMain.handle(IpcChannels.fileCancel, async (_event, transferId: unknown) => {
    if (typeof transferId === 'string' && transferId.length <= 64) await files?.cancel(transferId)
  })

  ipcMain.handle(IpcChannels.fileReveal, (_event, transferId: unknown) => {
    if (typeof transferId !== 'string' || transferId.length > 64) return
    const view = files?.transferView(transferId)
    if (view?.savedPath) shell.showItemInFolder(view.savedPath)
  })

  ipcMain.handle(IpcChannels.transferGet, (_event, transferId: unknown) => {
    if (typeof transferId !== 'string' || transferId.length > 64) return null
    return files?.transferView(transferId) ?? null
  })

  ipcMain.handle(IpcChannels.transferList, (_event, limit: unknown) => {
    const lim = typeof limit === 'number' && Number.isInteger(limit) ? limit : 30
    return files?.listTransfers(lim) ?? []
  })

  // ---- 高速传输通道（lansend）-------------------------------------------
  ipcMain.handle(IpcChannels.fastState, (): FastTransferState => ({
    enabled: fast?.enabled === true,
    port: fast?.port ?? 0,
    httpPort: fast?.httpPort ?? 0
  }))

  ipcMain.handle(IpcChannels.fastPeers, (): PeerView[] => fast?.peers() ?? [])

  ipcMain.handle(IpcChannels.fastProbe, async (_event, host: unknown, port: unknown): Promise<PeerView | null> => {
    if (typeof host !== 'string' || host.length === 0 || host.length > 64) return null
    if (typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65535) return null
    if (fast?.enabled !== true) return null
    return (await fast.probe(host, port)) ?? null
  })

  ipcMain.handle(
    IpcChannels.fastSend,
    async (event, peerId: unknown, paths: unknown): Promise<string | null> => {
      if (typeof peerId !== 'string' || peerId.length === 0 || peerId.length > 64) return null
      if (!Array.isArray(paths) || paths.length === 0 || paths.length > 100) return null
      if (!paths.every((p) => typeof p === 'string' && p.length > 0 && p.length < 2048)) return null
      const cleanPaths = paths as string[]
      if (!rendererPathGrants.has(event.sender.id, cleanPaths)) return null
      const transferId = (await fast?.send(peerId, cleanPaths)) ?? null
      // Only consume on a real fast transfer. If the probe/start fails, the
      // legacy fallback still needs the same grant.
      if (transferId !== null) rendererPathGrants.consume(event.sender.id, cleanPaths)
      return transferId
    }
  )

  const resolveFastOffer = (transferId: string, accepted: boolean): boolean => {
    const decide = pendingFastOffers.get(transferId)
    if (!decide) return false
    decide(accepted)
    return true
  }

  ipcMain.handle(IpcChannels.fastAccept, (_event, transferId: unknown): boolean => {
    if (typeof transferId !== 'string' || transferId.length === 0 || transferId.length > 64) return false
    return resolveFastOffer(transferId, true)
  })

  ipcMain.handle(IpcChannels.fastDecline, (_event, transferId: unknown): boolean => {
    if (typeof transferId !== 'string' || transferId.length === 0 || transferId.length > 64) return false
    return resolveFastOffer(transferId, false)
  })

  ipcMain.handle(IpcChannels.fastCancel, (_event, transferId: unknown): boolean => {
    if (typeof transferId !== 'string' || transferId.length === 0 || transferId.length > 64) return false
    return fast?.cancel(transferId) ?? false
  })

  ipcMain.handle(IpcChannels.fastList, (): TransferView[] => fast?.list() ?? [])

  ipcMain.handle(IpcChannels.fastGet, (_event, transferId: unknown): TransferView | null => {
    if (typeof transferId !== 'string' || transferId.length === 0 || transferId.length > 64) return null
    return fast?.summary(transferId) ?? null
  })

  ipcMain.handle(
    IpcChannels.dataExport,
    async (_event, format: unknown, options: unknown): Promise<string | null> => {
      if (format !== 'backup' && format !== 'html' && format !== 'txt') return null
      if (!mainWindow || !porter) return null
      const fmt = format as ExportFormat
      const exportOptions = normalizeExportOptions(options)
      const ext = fmt === 'backup' ? 'pantry-bak' : fmt
      const result = await dialog.showSaveDialog(mainWindow, {
        title: tr('导出聊天记录'),
        defaultPath: tr('阳鸽导出-{0}.{1}', { 0: new Date().toISOString().slice(0, 10), 1: ext }),
        filters: [{ name: ext.toUpperCase(), extensions: [ext] }]
      })
      if (result.canceled || !result.filePath) return null
      try {
        porter.export(fmt, result.filePath, exportOptions)
        return result.filePath
      } catch (err) {
        console.warn('[porter] 导出失败：', err)
        return null
      }
    }
  )

  ipcMain.handle(IpcChannels.dataImport, async (): Promise<DataImportResult | null> => {
    if (!mainWindow || !porter) return null
    const result = await dialog.showOpenDialog(mainWindow, {
      title: tr('导入聊天记录备份'),
      properties: ['openFile'],
      filters: [{ name: 'Teahouse Backup', extensions: ['pantry-bak', 'zip'] }]
    })
    if (result.canceled || result.filePaths.length === 0) return null
    try {
      const imported = porter.importBackup(result.filePaths[0])
      if (appState && imported.profileAvatarHash) {
        saveProfile(appState, {
          nick: appState.config.nick,
          company: appState.config.company,
          dept: appState.config.dept,
          team: appState.config.team,
          avatar: appState.config.avatar,
          avatarHash: imported.profileAvatarHash,
          fileDir: appState.config.fileDir
        })
        discovery?.announceProfile()
        broadcastSettings()
        if (db) {
          porter = new PorterService(
            db,
            appState.nodeId,
            appState.config.nick,
            importedMediaDir(),
            [imagesDir(), stickersDir()],
            avatarsDir(),
            appState.config.avatarHash
          )
        }
      }
      chat?.emit('convs', chat.listConversations())
      avatars?.ensureAll()
      for (const hash of referencedAvatarHashes()) broadcastAvatarReady(hash)
      scheduleAvatarPrune()
      return imported
    } catch (err) {
      console.warn('[porter] 导入失败：', err)
      return null
    }
  })

  ipcMain.handle(
    IpcChannels.imgSendBytes,
    async (_event, peerId: unknown, name: unknown, bytes: unknown, tableText: unknown) => {
      return handleImageBytes(peerId, name, bytes, tableText, (targetId, paths, want, tableTextMeta) =>
        files?.offerPaths(targetId, paths, want, tableTextMeta)
      )
    }
  )

  ipcMain.handle(
    IpcChannels.groupImgSendBytes,
    async (_event, groupId: unknown, name: unknown, bytes: unknown, tableText: unknown) => {
      return handleImageBytes(groupId, name, bytes, tableText, (targetId, paths, want, tableTextMeta) =>
        files?.offerGroupPaths(targetId, paths, want, tableTextMeta)
      )
    }
  )

  ipcMain.handle(IpcChannels.imgOfferPath, async (event, peerId: unknown, path: unknown) => {
    return handleImagePath(event.sender.id, peerId, path, (targetId, paths, want) =>
      files?.offerPaths(targetId, paths, want)
    )
  })

  ipcMain.handle(IpcChannels.groupImgOfferPath, async (event, groupId: unknown, path: unknown) => {
    return handleImagePath(event.sender.id, groupId, path, (targetId, paths, want) =>
      files?.offerGroupPaths(targetId, paths, want)
    )
  })

  ipcMain.handle(IpcChannels.settingsSaveApp, async (_event, patch: unknown): Promise<SettingsView> => {
    if (appState && typeof patch === 'object' && patch !== null) {
      const p = patch as Record<string, unknown>
      const clean: AppSettingsPatch = {}
      const previousScanRanges = new Set(appState.config.scanRanges)
      if (typeof p.notifications === 'boolean') clean.notifications = p.notifications
      if (isPresenceStatus(p.presenceStatus)) clean.presenceStatus = p.presenceStatus
      if (p.ai && typeof p.ai === 'object') clean.ai = normalizeAi(p.ai)
      if (typeof p.localApiEnabled === 'boolean') clean.localApiEnabled = p.localApiEnabled
    if (p.clipboardFollow && typeof p.clipboardFollow === 'object') {
      clean.clipboardFollow = normalizeClipboardFollow(p.clipboardFollow)
    }
      if (Array.isArray(p.manualPeers)) {
        clean.manualPeers = p.manualPeers
          .filter((s): s is string => typeof s === 'string')
          .slice(0, 100)
      }
      if (Array.isArray(p.scanRanges)) {
        clean.scanRanges = [
          ...new Set(
            p.scanRanges
              .filter((s): s is string => typeof s === 'string')
              .map((s) => normalizeCidr(s))
              .filter((s): s is string => typeof s === 'string')
          )
        ]
          .slice(0, 20)
      }
      const nextUdpPort = parsePortValue(p.udpPort)
      if (nextUdpPort !== null) clean.udpPort = nextUdpPort
      const nextTcpPort = parsePortValue(p.tcpPort)
      if (nextTcpPort !== null) clean.tcpPort = nextTcpPort
      if (typeof p.hideOnCapture === 'boolean') clean.hideOnCapture = p.hideOnCapture
      if (typeof p.autoLaunch === 'boolean') clean.autoLaunch = p.autoLaunch
      if (typeof p.closeToTray === 'boolean') clean.closeToTray = p.closeToTray
      if (typeof p.startupMotion === 'boolean') clean.startupMotion = p.startupMotion
      if (typeof p.nudgeEffects === 'boolean') clean.nudgeEffects = p.nudgeEffects
      if (p.nudgeEffectSurface === 'chat' || p.nudgeEffectSurface === 'desktop') {
        clean.nudgeEffectSurface = p.nudgeEffectSurface
      }
      if (isLanguage(p.language)) clean.language = p.language
      if (p.theme === 'light' || p.theme === 'dark' || p.theme === 'auto') clean.theme = p.theme
      const ACCENT_IDS = ['indigo', 'teal', 'rose', 'amber', 'forest'] as const
      const BG_IDS = ['plain', 'dove', 'dots', 'aurora'] as const
      if (p.accent !== undefined && (ACCENT_IDS as readonly string[]).includes(p.accent as string)) {
        clean.accent = p.accent as (typeof ACCENT_IDS)[number]
      }
      if (p.chatBackground !== undefined && (BG_IDS as readonly string[]).includes(p.chatBackground as string)) {
        clean.chatBackground = p.chatBackground as (typeof BG_IDS)[number]
      }
      if (p.fontScale === 100 || p.fontScale === 110 || p.fontScale === 125) {
        clean.fontScale = p.fontScale
      }
      if (typeof p.showMessagePreview === 'boolean') {
        clean.showMessagePreview = p.showMessagePreview
      }
      if (typeof p.allowDirectFileSend === 'boolean') {
        clean.allowDirectFileSend = p.allowDirectFileSend
      }
      if (p.sound === 'none' || p.sound === 'drop' || p.sound === 'wood' || p.sound === 'ding') {
        clean.sound = p.sound
      }
      if (p.sendKey === 'enter' || p.sendKey === 'ctrlEnter') clean.sendKey = p.sendKey
      const captureShortcut = normalizeShortcut(p.captureShortcut)
      if (captureShortcut !== null) clean.captureShortcut = captureShortcut
      const showHideShortcut = normalizeShortcut(p.showHideShortcut)
      if (showHideShortcut !== null) clean.showHideShortcut = showHideShortcut
      if (clean.language !== undefined && !await setLanguage(clean.language)) delete clean.language
      const { localApiEnabled, ...savePatch } = clean
      saveAppSettings(
        appState,
        localApiEnabled === undefined ? savePatch : { ...savePatch, localApi: { enabled: localApiEnabled } }
      )
      if (localApiEnabled !== undefined) await refreshLocalApi()
      if (clean.language !== undefined) {
        refreshTrayLanguage(tray, mainWindow)
        syncSettingsWindowLanguage()
        mainWindow?.setTitle(mainWindowTitle())
      }
      if (clean.scanRanges !== undefined) {
        rangeScanner?.sync()
        if (clean.scanRanges.some((cidr) => !previousScanRanges.has(cidr))) {
          rangeSync?.scheduleShareSoon()
        }
      }
      if (clean.autoLaunch !== undefined) applyAutoLaunch(clean.autoLaunch)
      if (clean.captureShortcut !== undefined || clean.showHideShortcut !== undefined) {
        registerGlobalShortcuts()
      }
      if (clean.presenceStatus !== undefined) discovery?.setStatus(clean.presenceStatus)
      return broadcastSettings()
    }
    return settingsView()
  })

  ipcMain.handle(IpcChannels.remotePcStatus, () => {
    if (!remotePcService) throw new Error('远程电脑服务尚未就绪')
    return remotePcService.status()
  })

  ipcMain.handle(IpcChannels.remotePcSave, async (_event, input: unknown) => {
    if (!remotePcService) throw new Error('远程电脑服务尚未就绪')
    return remotePcService.save(input)
  })

  ipcMain.handle(IpcChannels.remotePcNewToken, (): string => {
    return remotePcService?.newToken() ?? ''
  })

  ipcMain.handle(IpcChannels.remotePcCopyConfig, () => {
    if (!remotePcService) return { ok: false, error: '远程电脑服务尚未就绪' }
    const result = remotePcService.copyConfig()
    if (result.ok && result.text) clipboard.writeText(result.text)
    return result
  })

  ipcMain.handle(IpcChannels.remotePcOpenInfo, async (): Promise<boolean> => {
    if (!remotePcService) return false
    const error = await shell.openPath(remotePcService.infoFilePath())
    return !error
  })

  let lockFailures = 0
  let lockCooldownUntil = 0
  let faceFailures = 0
  let faceCooldownUntil = 0
  ipcMain.handle(IpcChannels.lockVerify, (_event, pin: unknown): LockVerifyResult => {
    if (!appState?.config.lockEnabled || !isLockPinHash(appState.config.lockPinHash)) {
      return { ok: false }
    }
    const now = Date.now()
    if (now < lockCooldownUntil) return { ok: false, retryAfterMs: lockCooldownUntil - now }
    if (verifyLockPin(pin, appState.config.lockPinHash)) {
      lockFailures = 0
      lockCooldownUntil = 0
      faceFailures = 0
      faceCooldownUntil = 0
      lockScreenActive = false
      return { ok: true }
    }
    lockFailures += 1
    if (lockFailures >= 5) {
      lockFailures = 0
      lockCooldownUntil = now + 30_000
      return { ok: false, retryAfterMs: 30_000 }
    }
    return { ok: false }
  })

  ipcMain.handle(IpcChannels.lockSetPin, (_event, pin: unknown): SettingsView => {
    if (!appState || !isLockPin(pin)) return settingsView()
    saveAppSettings(appState, { lockPinHash: hashLockPin(pin) })
    return broadcastSettings()
  })

  ipcMain.handle(IpcChannels.lockSetEnabled, (_event, enabled: unknown): SettingsView => {
    if (!appState || typeof enabled !== 'boolean') return settingsView()
    if (enabled && !isLockPinHash(appState.config.lockPinHash)) return settingsView()
    saveAppSettings(appState, { lockEnabled: enabled })
    lockScreenActive = false
    if (!enabled) {
      lockFailures = 0
      lockCooldownUntil = 0
    }
    return broadcastSettings()
  })

  ipcMain.handle(IpcChannels.lockNow, (): boolean => requestAppLock('manual'))

  const getFaceService = (): FaceService => {
    if (!faceService) faceService = new FaceService(app.getPath('userData'))
    return faceService
  }

  ipcMain.handle(IpcChannels.faceStatus, (): FaceStatusView => getFaceService().status())

  ipcMain.handle(IpcChannels.faceEnroll, (_event, descriptors: unknown): FaceStatusView => {
    if (lockScreenActive) throw new Error('锁屏状态下不能录入人脸')
    return getFaceService().enroll(descriptors)
  })

  ipcMain.handle(IpcChannels.faceRemove, (): FaceStatusView => {
    if (lockScreenActive) throw new Error('锁屏状态下不能删除人脸')
    return getFaceService().remove()
  })

  ipcMain.handle(IpcChannels.faceVerify, (_event, descriptor: unknown): FaceVerifyResult => {
    if (!appState?.config.lockEnabled) return { ok: false, distance: null }
    if (!lockScreenActive) return { ok: false, distance: null }
    const now = Date.now()
    if (faceCooldownUntil > 0 && now >= faceCooldownUntil) {
      faceFailures = 0
      faceCooldownUntil = 0
    }
    if (now < faceCooldownUntil) {
      return { ok: false, distance: null, retryAfterMs: faceCooldownUntil - now }
    }
    const result = getFaceService().verify(descriptor)
    if (result.ok) {
      faceFailures = 0
      faceCooldownUntil = 0
      lockFailures = 0
      lockCooldownUntil = 0
      lockScreenActive = false
      return result
    }
    faceFailures += 1
    if (faceFailures >= 5) {
      faceCooldownUntil = now + 30_000
      return { ...result, retryAfterMs: 30_000 }
    }
    return result
  })

  ipcMain.handle(IpcChannels.netImportRanges, (_event, input: unknown): ScanRangeImportResult => {
    if (!appState) return { ok: false, reason: 'unavailable', view: settingsView() }
    const result = importScanRanges(appState, input)
    if (result.ok) {
      rangeScanner?.sync()
      rangeSync?.scheduleShareSoon()
    }
    return { ...result, view: result.ok ? broadcastSettings() : settingsView() }
  })

  const ADDR_RE = /^(\d{1,3}(?:\.\d{1,3}){3})(?::(\d{1,5}))?$/

  ipcMain.handle(IpcChannels.netAddPeer, (_event, addr: unknown): boolean => {
    if (typeof addr !== 'string' || !appState) return false
    const m = ADDR_RE.exec(addr.trim())
    if (!m) return false
    const host = m[1]
    const port = m[2] ? Number(m[2]) : udpPort
    if (port < 1 || port > 65535) return false
    const normalized = m[2] ? `${host}:${port}` : host
    if (!appState.config.manualPeers.includes(normalized)) {
      saveAppSettings(appState, {
        manualPeers: [...appState.config.manualPeers, normalized].slice(0, 100)
      })
    }
    discovery?.probe(host, port) // 立即探测，秒回 alive 即上列表
    return true
  })

  ipcMain.handle(IpcChannels.netScan, (_event, cidr: unknown): number => {
    if (typeof cidr !== 'string' || !discovery) return -1
    const normalized = normalizeCidr(cidr)
    if (!normalized) return -1
    const hosts = parseCidr(normalized)
    if (!hosts) return -1
    return discovery.scanHosts(hosts, udpPort, 8, { key: `manual:${normalized}` })
  })

  ipcMain.handle(IpcChannels.netScanAllRanges, (): ScanProgressView => startGlobalRangeScan())

  ipcMain.handle(IpcChannels.peersSetRemark, (_event, nodeId: unknown, remark: unknown) => {
    if (typeof nodeId !== 'string' || nodeId.length === 0 || nodeId.length > 64) return
    if (typeof remark !== 'string' || remark.length > 32) return
    const trimmed = remark.trim()
    peersRepo?.setRemark(nodeId, trimmed)
    if (trimmed) remarks.set(nodeId, trimmed)
    else remarks.delete(nodeId)
    broadcastEvent(IpcEvents.peersUpdated, peerViews())
  })

  function emptyCleanupCandidates(): PeerCleanupCandidate[] {
    if (!peersRepo || !registry) return []
    const groupMembers = new Set<string>()
    for (const group of groupRepo?.list() ?? []) {
      for (const member of group.members) groupMembers.add(member)
    }
    return peersRepo
      .listCleanupCandidates()
      .filter((row) => !registry?.get(row.node_id)?.online && !groupMembers.has(row.node_id))
      .map((row) => ({
        nodeId: row.node_id,
        nick: row.nick,
        remark: row.remark ?? '',
        ip: row.ip,
        lastSeen: row.last_seen,
        ver: row.ver
      }))
  }

  ipcMain.handle(IpcChannels.peersCleanupCandidates, (): PeerCleanupCandidate[] =>
    emptyCleanupCandidates()
  )

  ipcMain.handle(IpcChannels.peersCleanup, (_event, nodeIds: unknown): number => {
    if (!peersRepo || !registry || !Array.isArray(nodeIds)) return 0
    if (nodeIds.length === 0 || nodeIds.length > 200) return 0
    const requested = new Set(
      nodeIds.filter((id): id is string => typeof id === 'string' && id.length > 0 && id.length <= 64)
    )
    // 主进程复核候选资格，绝不按渲染层声明直接删真实联系人。
    const safe = emptyCleanupCandidates()
      .filter((candidate) => requested.has(candidate.nodeId))
      .map((candidate) => candidate.nodeId)
    if (safe.length === 0) return 0
    const deleted = peersRepo.deleteMany(safe)
    for (const id of safe) {
      registry.remove(id)
      remarks.delete(id)
    }
    broadcastEvent(IpcEvents.peersUpdated, peerViews())
    return deleted
  })

  ipcMain.handle(IpcChannels.uiOpenSettings, () => {
    suppressBlurLockUntil = Date.now() + 10_000
    openSettingsWindow(mainWindow, settingsView().fontScale, () => {
      suppressBlurLockUntil = Date.now() + 600
    })
  })

  ipcMain.handle(IpcChannels.gameOpenGuandan, () => {
    openGuandanWindow(mainWindow, guandanContext())
  })

  // 文件柜（决议 #283，形态改为主窗页签见 #284）：把主窗切到文件柜页签，
  // 带 peerId 时直接定位到该同事的柜子。设置窗与托盘等非主窗调用方都走这里。
  ipcMain.handle(IpcChannels.uiOpenCabinet, (_event, peerId: unknown) => {
    const target =
      typeof peerId === 'string' && peerId.length > 0 && peerId.length <= LIMITS.id ? peerId : ''
    showMainWindow()
    mainWindow?.webContents.send(IpcEvents.cabinetFocusPeer, target)
  })

  ipcMain.handle(IpcChannels.imgOpenViewer, async (_event, transferId: unknown): Promise<boolean> => {
    if (typeof transferId !== 'string' || transferId.length > 64) return false
    const media = await managedInlineImageView(transferId)
    if (!media) return false
    openImageViewerWindow(transferId, media.view.name)
    return true
  })

  ipcMain.handle(IpcChannels.imgViewerNavigation, async (event, transferId: unknown) => {
    if (typeof transferId !== 'string' || !transferId || transferId.length > 64) return null
    if (!event.sender.getURL().includes('#/image-viewer?') || !msgRepoRef) return null
    return getImageViewerNavigation(transferId, msgRepoRef, async (id) => {
      const media = await managedInlineImageView(id)
      return media ? { msgId: media.view.msgId, name: media.view.name } : null
    })
  })

  ipcMain.handle(IpcChannels.imgFitViewerWindow, (event, width: unknown, height: unknown): number => {
    const viewerWindow = BrowserWindow.fromWebContents(event.sender)
    if (!viewerWindow || viewerWindow === mainWindow) return 1
    if (!event.sender.getURL().includes('#/image-viewer?')) return 1
    const imageWidth = parseImageDimension(width)
    const imageHeight = parseImageDimension(height)
    if (!imageWidth || !imageHeight) return 1

    const display = screen.getDisplayMatching(viewerWindow.getBounds())
    const fit = fitImageViewerContent({
      imageWidth,
      imageHeight,
      workAreaWidth: display.workAreaSize.width,
      workAreaHeight: display.workAreaSize.height
    })

    if (viewerWindow.isMaximized()) viewerWindow.unmaximize()
    viewerWindow.setContentSize(fit.contentWidth, fit.contentHeight)
    viewerWindow.center()
    return fit.scale
  })

  ipcMain.handle(IpcChannels.imgOcrSource, async (event, transferId: unknown): Promise<ImageOcrSource | null> => {
    if (typeof transferId !== 'string' || transferId.length === 0 || transferId.length > 64) return null
    if (!event.sender.getURL().includes('#/image-viewer?')) return null
    const media = await managedInlineImageView(transferId)
    if (!media) return null
    const { view } = media
    if (view.totalSize <= 0 || view.totalSize > IMAGE_SOURCE_MAX_BYTES) return null
    try {
      const buf = await readFile(view.savedPath)
      if (buf.length === 0 || buf.length > IMAGE_SOURCE_MAX_BYTES) return null
      if (!imagePreview.isInlineNamedBytes(view.savedPath, buf)) return null
      const bytes = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer
      return { name: view.name, size: buf.length, bytes }
    } catch {
      return null
    }
  })

  ipcMain.handle(IpcChannels.imgOcrResultGet, (event, transferId: unknown, cacheKey: unknown): ImageOcrResult | null => {
    if (typeof transferId !== 'string' || typeof cacheKey !== 'string') return null
    if (!event.sender.getURL().includes('#/image-viewer?')) return null
    if (!managedTransferMediaView(transferId)) return null
    return imageOcrCache.get(transferId, cacheKey)
  })

  ipcMain.handle(
    IpcChannels.imgOcrResultSet,
    (event, transferId: unknown, cacheKey: unknown, result: unknown): boolean => {
      if (typeof transferId !== 'string' || typeof cacheKey !== 'string') return false
      if (!event.sender.getURL().includes('#/image-viewer?')) return false
      const view = files?.transferView(transferId)
      if (!view?.savedPath || view.status !== 'done') return false
      return imageOcrCache.set(transferId, cacheKey, result)
    }
  )

  ipcMain.handle(
    IpcChannels.groupCreate,
    (
      _event,
      name: unknown,
      memberIds: unknown,
      adminPassword: unknown,
      adminHint: unknown
    ) => {
      if (typeof name !== 'string' || name.length > 32) return null
      if (!Array.isArray(memberIds) || memberIds.length === 0 || memberIds.length > GROUP_MAX_MEMBERS) {
        return null
      }
      if (!memberIds.every((m) => typeof m === 'string' && m.length > 0 && m.length <= 64)) {
        return null
      }
      const secret = typeof adminPassword === 'string' && adminPassword.length <= 64 ? adminPassword : ''
      const hint = typeof adminHint === 'string' && adminHint.length <= 40 ? adminHint : ''
      return groups?.createGroup(name, memberIds as string[], secret, hint) ?? null
    }
  )

  ipcMain.handle(IpcChannels.groupUpdate, (_event, groupId: unknown, patch: unknown) => {
    if (typeof groupId !== 'string' || groupId.length > 64) return null
    if (typeof patch !== 'object' || patch === null) return null
    const p = patch as Record<string, unknown>
    const password = (): string | undefined =>
      p.adminPassword === undefined
        ? undefined
        : typeof p.adminPassword === 'string' && p.adminPassword.length <= 64
          ? p.adminPassword
          : undefined
    const ids = (value: unknown): string[] | null =>
      Array.isArray(value) &&
      value.length > 0 &&
      value.length <= GROUP_MAX_MEMBERS &&
      value.every((id) => typeof id === 'string' && id.length > 0 && id.length <= 64)
        ? (value as string[])
        : null
    const hasOnly = (keys: string[]): boolean => Object.keys(p).every((key) => keys.includes(key))
    let clean: GroupPatch
    if (
      p.kind === 'rename' &&
      hasOnly(['kind', 'name', 'adminPassword']) &&
      typeof p.name === 'string' &&
      p.name.length <= 32
    ) {
      const adminPassword = password()
      if (p.adminPassword !== undefined && adminPassword === undefined) return null
      clean = { kind: 'rename', name: p.name, ...(adminPassword ? { adminPassword } : {}) }
    } else if (p.kind === 'invite' && hasOnly(['kind', 'memberIds'])) {
      const memberIds = ids(p.memberIds)
      if (!memberIds) return null
      clean = { kind: 'invite', memberIds }
    } else if (p.kind === 'remove' && hasOnly(['kind', 'memberIds', 'adminPassword'])) {
      const memberIds = ids(p.memberIds)
      const adminPassword = password()
      if (!memberIds || (p.adminPassword !== undefined && adminPassword === undefined)) return null
      clean = { kind: 'remove', memberIds, ...(adminPassword ? { adminPassword } : {}) }
    } else if (
      p.kind === 'set-avatar' &&
      hasOnly(['kind', 'avatarHash', 'adminPassword']) &&
      (p.avatarHash === '' || isAvatarHash(p.avatarHash))
    ) {
      const adminPassword = password()
      if (p.adminPassword !== undefined && adminPassword === undefined) return null
      clean = {
        kind: 'set-avatar',
        avatarHash: p.avatarHash,
        ...(adminPassword ? { adminPassword } : {})
      }
    } else if (
      p.kind === 'set-admin' &&
      hasOnly(['kind', 'memberId', 'enabled']) &&
      typeof p.memberId === 'string' &&
      p.memberId.length > 0 &&
      p.memberId.length <= 64 &&
      typeof p.enabled === 'boolean'
    ) {
      clean = { kind: 'set-admin', memberId: p.memberId, enabled: p.enabled }
    } else if (
      p.kind === 'set-description' &&
      hasOnly(['kind', 'description', 'adminPassword']) &&
      typeof p.description === 'string' &&
      p.description.length <= LIMITS.groupDescription
    ) {
      const adminPassword = password()
      if (p.adminPassword !== undefined && adminPassword === undefined) return null
      clean = { kind: 'set-description', description: p.description, ...(adminPassword ? { adminPassword } : {}) }
    } else if (
      p.kind === 'set-announce' &&
      hasOnly(['kind', 'announce', 'adminPassword']) &&
      typeof p.announce === 'string' &&
      p.announce.length <= LIMITS.groupAnnounce
    ) {
      const adminPassword = password()
      if (p.adminPassword !== undefined && adminPassword === undefined) return null
      clean = { kind: 'set-announce', announce: p.announce, ...(adminPassword ? { adminPassword } : {}) }
    } else {
      return null
    }
    return groups?.updateGroup(groupId, clean) ?? null
  })

  ipcMain.handle(
    IpcChannels.groupSetAvatar,
    async (
      _event,
      groupId: unknown,
      bytes: unknown,
      adminPassword: unknown
    ) => {
      if (typeof groupId !== 'string' || groupId.length === 0 || groupId.length > LIMITS.id) {
        return null
      }
      if (
        adminPassword !== undefined &&
        (typeof adminPassword !== 'string' || adminPassword.length > LIMITS.groupAdminPassword)
      ) {
        return null
      }
      let avatarHash = ''
      if (bytes !== null) {
        if (!(bytes instanceof ArrayBuffer) || bytes.byteLength > AVATAR_MAX_BYTES) return null
        avatarHash = (await avatarStore.save(bytes)) ?? ''
        if (!avatarHash) return null
      }
      const updated = groups?.updateGroup(groupId, {
        kind: 'set-avatar',
        avatarHash,
        ...(typeof adminPassword === 'string' && adminPassword
          ? { adminPassword }
          : {})
      }) ?? null
      if (updated && avatarHash) broadcastAvatarReady(avatarHash)
      scheduleAvatarPrune()
      return updated
    }
  )

  ipcMain.handle(IpcChannels.groupLeave, (_event, groupId: unknown) => {
    if (typeof groupId === 'string' && groupId.length <= 64) groups?.leaveGroup(groupId)
  })

  ipcMain.handle(IpcChannels.groupGet, (_event, groupId: unknown) => {
    if (typeof groupId !== 'string' || groupId.length > 64) return null
    return groups?.get(groupId) ?? null
  })

  ipcMain.handle(IpcChannels.groupList, () => groups?.list() ?? [])

  ipcMain.handle(IpcChannels.groupSend, (_event, groupId: unknown, text: unknown, mentions: unknown, replyTo: unknown) => {
    if (typeof groupId !== 'string' || groupId.length > 64) return null
    if (typeof text !== 'string' || text.length === 0 || text.length > 4096) return null
    const cleanMentions =
      Array.isArray(mentions) && mentions.every((m) => typeof m === 'string' && m.length <= 64)
        ? (mentions as string[]).slice(0, GROUP_MAX_MEMBERS)
        : []
    // IPC 只允许携带源消息 ID；senderName/text 由主进程在当前群会话内查询生成
    const replyMeta: string | undefined =
        replyTo && typeof replyTo === 'string' && replyTo.length > 0 && replyTo.length <= LIMITS.id
        ? replyTo
        : undefined
    return groups?.sendText(groupId, text, cleanMentions, replyMeta) ?? null
  })

  ipcMain.handle(IpcChannels.captureStart, () => startCapture())

  ipcMain.handle(IpcChannels.captureReady, (event) => {
    showCaptureWindow(event.sender)
  })

  ipcMain.handle(IpcChannels.captureDone, (_event, bytes: unknown, send: unknown) => {
    closeCaptureWindow()
    if (!(bytes instanceof ArrayBuffer) || bytes.byteLength === 0) return
    if (bytes.byteLength > 30 * 1024 * 1024) return
    if (!writeClipboardImage(bytes)) return // 始终进剪贴板（随处可贴）
    if (send === true && mainWindow) {
      showMainWindow({ forceForeground: true })
      mainWindow.webContents.send(IpcEvents.captured, bytes)
    }
  })

  ipcMain.handle(IpcChannels.clipboardWriteImage, (_event, bytes: unknown) => {
    if (!(bytes instanceof ArrayBuffer)) return false
    return writeClipboardImage(bytes)
  })

  ipcMain.handle(IpcChannels.clipboardReadImage, () => readClipboardImage())

  ipcMain.handle(IpcChannels.stickerFetchSource, async (_event, transferId: unknown) => {
    if (typeof transferId !== 'string' || transferId.length > 64) return null
    const media = await managedInlineImageView(transferId)
    if (!media) return null
    return readStickerSource(media.view.savedPath)
  })

  ipcMain.handle(IpcChannels.stickerImportSource, async (event, pathValue: unknown) => {
    if (typeof pathValue !== 'string') return null
    const path = filterImagePickerPaths([pathValue])[0]
    if (!path || !stickerImportPathGrants.consume(event.sender.id, [path])) return null
    return readStickerSource(path)
  })

  ipcMain.handle(IpcChannels.imgThumbnailHas, async (_event, transferId: unknown): Promise<boolean> => {
    if (typeof transferId !== 'string' || transferId.length === 0 || transferId.length > 64) {
      return false
    }
    if (!(await managedInlineImageView(transferId))) return false
    return imagePreview.hasThumbnail(transferId)
  })

  ipcMain.handle(
    IpcChannels.imgThumbnailCache,
    async (_event, transferId: unknown, bytes: unknown): Promise<boolean> => {
      if (typeof transferId !== 'string' || transferId.length === 0 || transferId.length > 64) {
        return false
      }
      if (!(bytes instanceof ArrayBuffer)) return false
      const media = await managedInlineImageView(transferId)
      if (!media || media.animated) return false
      return imagePreview.cacheThumbnail(transferId, bytes)
    }
  )

  ipcMain.handle(
    IpcChannels.stickerAdd,
    (_event, bytes: unknown, ext: unknown, w: unknown, h: unknown) => {
      if (!stickerRepo) return null
      if (!(bytes instanceof ArrayBuffer) || bytes.byteLength === 0) return null
      if (bytes.byteLength > 2 * 1024 * 1024) return null // GIF ≤2MB / 静图压缩后远小于此
      if (ext !== '.webp' && ext !== '.gif' && ext !== '.png') return null
      const width = typeof w === 'number' && w > 0 ? Math.round(w) : 0
      const height = typeof h === 'number' && h > 0 ? Math.round(h) : 0
      const id = randomUUID()
      mkdirSync(stickersDir(), { recursive: true })
      const path = join(stickersDir(), `${id}${ext}`)
      writeFileSync(path, Buffer.from(bytes))
      stickerRepo.insert(id, path, width, height, ext === '.gif')
      return { id, w: width, h: height, animated: ext === '.gif' }
    }
  )

  ipcMain.handle(IpcChannels.stickerList, () =>
    (stickerRepo?.list() ?? []).map((r) => ({
      id: r.id,
      w: r.w,
      h: r.h,
      animated: r.animated !== 0
    }))
  )

  ipcMain.handle(IpcChannels.stickerRemove, (_event, id: unknown) => {
    if (typeof id !== 'string' || id.length > 64 || !stickerRepo) return
    const path = stickerRepo.remove(id)
    if (path && isPathInsideAny(path, managedStickerRoots())) rmSync(path, { force: true })
  })

  ipcMain.handle(IpcChannels.stickerReorder, (_event, ids: unknown) => {
    if (!stickerRepo || !Array.isArray(ids)) return []
    const clean = ids.filter((id): id is string => typeof id === 'string' && id.length <= 64)
    stickerRepo.reorder(clean)
    return stickerRepo.list().map((r) => ({
      id: r.id,
      w: r.w,
      h: r.h,
      animated: r.animated !== 0
    }))
  })

  ipcMain.handle(IpcChannels.stickerSend, async (_event, targetId: unknown, id: unknown, isGroup: unknown) => {
    if (typeof targetId !== 'string' || targetId.length === 0 || targetId.length > 64) return null
    if (typeof id !== 'string' || id.length > 64 || !stickerRepo) return null
    if (typeof isGroup !== 'boolean') return null
    const row = stickerRepo.get(id)
    if (!row) return null
    if (!isPathInsideAny(row.path, managedStickerRoots())) return null
    return (
      (await (isGroup
        ? files?.offerGroupPaths(targetId, [row.path], 'sticker')
        : files?.offerPaths(targetId, [row.path], 'sticker'))) ?? null
    )
  })

  ipcMain.handle(IpcChannels.searchQuery, (_event, query: unknown) => {
    if (typeof query !== 'string' || query.length > 64 || !search) {
      return { peers: [], messageGroups: [], files: [] }
    }
    return search.query(query)
  })

  ipcMain.handle(IpcChannels.msgSearch, (_event, options: unknown) => {
    const clean = normalizeConversationSearch(options)
    if (!clean || !search) return []
    return search.conversation(clean)
  })

  ipcMain.handle(IpcChannels.msgContext, (_event, convId: unknown, seq: unknown) => {
    if (typeof convId !== 'string' || convId.length > 128 || !msgRepoRef) return []
    if (typeof seq !== 'number' || !Number.isInteger(seq) || seq < 0) return []
    return msgRepoRef.around(convId, seq, 25).map(msgRowToView)
  })

  ipcMain.handle(IpcChannels.msgGet, (_event, msgId: unknown) => {
    if (typeof msgId !== 'string' || msgId.length === 0 || msgId.length > LIMITS.id || !msgRepoRef) return null
    const row = msgRepoRef.get(msgId)
    if (!row) return null
    return msgRowToView(row)
  })

  ipcMain.handle(IpcChannels.imgSaveAs, async (event, transferId: unknown): Promise<boolean> => {
    if (typeof transferId !== 'string' || transferId.length > 64) return false
    const view = managedTransferMediaView(transferId)
    if (!view) return false
    const owner = BrowserWindow.fromWebContents(event.sender) ?? mainWindow ?? undefined
    const options = {
      title: tr('图片另存为'),
      defaultPath: basename(view.savedPath)
    }
    const result = owner
      ? await dialog.showSaveDialog(owner, options)
      : await dialog.showSaveDialog(options)
    if (result.canceled || !result.filePath) return false
    try {
      await copyFile(view.savedPath, result.filePath)
      return true
    } catch (err) {
      console.warn('[files] 图片另存失败：', err)
      return false
    }
  })

  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.focus()
    }
  })

  app.whenReady().then(async () => {
    remoteView.start()
    void imagePreview.prune()
    registerGuandanProtocol(guandanRoot(app.getAppPath(), process.resourcesPath, app.isPackaged))
    protocol.registerFileProtocol('yangge-face', (request, callback) => {
      try {
        const url = new URL(request.url)
        if (url.hostname !== 'models') {
          callback({ error: -6 })
          return
        }
        const root = resolve(app.getAppPath(), 'out', 'renderer', 'face-models')
        const relative = decodeURIComponent(url.pathname).replace(/^\/+/, '')
        const target = resolve(root, relative)
        if (target !== root && !target.startsWith(`${root}${sep}`)) {
          callback({ error: -6 })
          return
        }
        callback({ path: target })
      } catch {
        callback({ error: -6 })
      }
    })
    session.defaultSession.setPermissionRequestHandler((contents, permission, callback) => {
      const win = BrowserWindow.fromWebContents(contents)
      const trusted = win === mainWindow || win === getSettingsWindow()
      if (permission !== 'media' || !trusted) {
        callback(false)
        return
      }
      if (process.platform === 'darwin') {
        void systemPreferences.askForMediaAccess('camera').then(callback).catch(() => callback(false))
        return
      }
      callback(true)
    })
    session.defaultSession.setPermissionCheckHandler((contents, permission) => {
      if (!contents) return false
      const win = BrowserWindow.fromWebContents(contents)
      return permission === 'media' && (win === mainWindow || win === getSettingsWindow())
    })
    startGuandanServer({
      scriptPath: app.isPackaged
        ? join(process.resourcesPath, 'guandan-server', 'server.cjs')
        : join(app.getAppPath(), 'build', 'guandan-server', 'server.cjs'),
      scoresPath: join(app.getPath('userData'), 'data', 'guandan-scores.json')
    })
    const updateCaps = canAdvertiseUpdateSource() ? [CAPS.updateSource] : []
    appState = loadAppState(app.getPath('userData'), app.getVersion(), tcpPort, udpPort, [
      DISCOVERY_PROBE_CAP,
      CAPS.mediaRecall,
      CAPS.fileDirect,
      CAPS.tableText,
      CAPS.transferWait,
      CAPS.transferAck,
      CAPS.groupRoles,
      CAPS.avatarImages,
      CAPS.fileCabinet,
      CAPS.taskSharing,
      CAPS.taskAssign,
      CAPS.duel,
      CAPS.forum,
      ...updateCaps
    ], app.getPreferredSystemLanguages()[0] || app.getLocale())
    lockScreenActive = appState.config.lockEnabled
    await setLanguage(appState.config.language)
    udpPort = envUdpPort ?? appState.config.udpPort
    tcpPort = envTcpPort ?? appState.config.tcpPort
    netState.udpPort = udpPort
    appState.profile.tcpPort = tcpPort
    applyAutoLaunch(appState.config.autoLaunch)
    // 文件柜权限判定只依赖本机配置，库不可用时例外退化为内存态（决议 #271/#277）
    share = new ShareService({
      getRoot: () => appState?.config.fileCabinet.root ?? '',
      getDefaultMode: () => appState?.config.fileCabinet.mode ?? 'off',
      getGrants: () => shareGrantsRepo
    })

    // pantry-img://<transferId> —— 渲染层取图的唯一通道（绕开 file:// 的 CSP/安全限制，
    // 且只放行 transfers 表里登记过的路径，不开任意文件读取口子）
    protocol.registerFileProtocol('pantry-img', (request, callback) => {
      try {
        const transferId = new URL(request.url).hostname
        void managedInlineImageView(transferId)
          .then((media) => {
            callback(media ? { path: media.view.savedPath } : { error: -6 })
          })
          .catch(() => callback({ error: -6 }))
        return
      } catch {
        // fallthrough
      }
      callback({ error: -6 }) // net::ERR_FILE_NOT_FOUND
    })

    // forum-media://<attachmentId> —— 只放行论坛附件表里已缓存到本机的文件。
    protocol.registerFileProtocol('forum-media', (request, callback) => {
      try {
        const attachmentId = new URL(request.url).hostname
        const path = forumService?.mediaPath(attachmentId) ?? null
        if (path) {
          callback({ path })
          return
        }
      } catch {
        // fallthrough
      }
      callback({ error: -6 })
    })

    // pantry-thumb://<transferId> —— 仅服务可重建的受限派生缩略图；未命中安全回退原图。
    protocol.registerFileProtocol('pantry-thumb', (request, callback) => {
      try {
        const transferId = new URL(request.url).hostname
        void managedInlineImageView(transferId)
          .then(async (media) => {
            if (!media) {
              callback({ error: -6 })
              return
            }
            const path = await imagePreview.resolvePreviewPath(transferId, media.view.savedPath)
            callback(path ? { path } : { error: -6 })
          })
          .catch(() => callback({ error: -6 }))
        return
      } catch {
        // fallthrough
      }
      callback({ error: -6 })
    })

    // pantry-sticker://<id> —— 同理，只放行表情库登记过的路径
    protocol.registerFileProtocol('pantry-sticker', (request, callback) => {
      try {
        const id = new URL(request.url).hostname
        const row = stickerRepo?.get(id)
        if (row && isPathInsideAny(row.path, managedStickerRoots())) {
          callback({ path: row.path })
          return
        }
      } catch {
        // fallthrough
      }
      callback({ error: -6 })
    })

    // pantry-avatar://asset/<sha256> —— 只映射受管目录中的已校验 WebP，不暴露任意本地路径。
    protocol.registerFileProtocol('pantry-avatar', (request, callback) => {
      try {
        const hash = avatarHashFromUrl(request.url)
        if (!hash) {
          callback({ error: -6 })
          return
        }
        void avatarStore
          .resolvePath(hash)
          .then((path) => callback(path ? { path } : { error: -6 }))
          .catch(() => callback({ error: -6 }))
        return
      } catch {
        // fallthrough
      }
      callback({ error: -6 })
    })

    remotePcService = new RemotePcService({
      userDataDir: app.getPath('userData'),
      desktopDir: app.getPath('desktop'),
      version: app.getVersion(),
      captureScreenshot: captureRemoteScreens
    })
    void remotePcService.init()
    createMainWindow()
    tray = setupTray({
      showWindow: showMainWindow,
      quit: () => {
        isQuitting = true
        app.quit()
      }
    })
    void startNet()
    registerGlobalShortcuts()

    // 冒烟模式：窗口能起、1.5s 后干净退出即算通过（tech-design §10 的 CI 烟测同款）
    if (process.env['PANTRY_SMOKE']) {
      setTimeout(() => {
        isQuitting = true
        app.quit()
      }, 1500)
    }
  })

  app.on('activate', () => showMainWindow()) // macOS 点 Dock 唤起

  app.on('will-quit', () => {
    stopGuandanServer()
    globalShortcut.unregisterAll()
    duel?.dispose()
  })

  let diagnosticQuit = false
  let diagnosticClosing = false
  app.on('before-quit', event => {
    if (diagnosticQuit) return
    event.preventDefault()
    if (diagnosticClosing) return
    diagnosticClosing = true
    remoteView.close()
    isQuitting = true
    const localApiStopped = stopLocalApiOnChain()
    const remotePcStopped = remotePcService ? remotePcService.stop() : Promise.resolve()
    remotePcService = null
    stopTrayUnreadFlash(tray)
    rangeSync?.stop()
    rangeSync = null
    rangeScanner?.stop()
    rangeScanner = null
    if (globalScanProgress.running) {
      globalScanProgress = {
        ...globalScanProgress,
        status: 'idle',
        running: false,
        finishedAt: Date.now()
      }
    }
    discovery?.stop() // 广播 + 单播 exit，让对端立刻变灰而不是等 90s 超时
    discovery = null
    if (pruneTimer) clearInterval(pruneTimer)
    if (forumSyncTimer) clearInterval(forumSyncTimer)
    if (persistTimer) clearTimeout(persistTimer)
    if (avatarPruneTimer) clearTimeout(avatarPruneTimer)
    // 先 checkpoint 协调任务，再收口 Agent 子进程树并关 DB，避免退出后任务显示为仍在运行。
    agentCoordinator?.checkpointAndDispose()
    agentCoordinator = null
    agentTaskController = null
    workTaskController = null
    workTaskReminders?.stop()
    workTaskReminders = null
    workTaskService = null
    workTaskSync = null
    agentService?.dispose()
    agentService = null
    piService?.dispose()
    piService = null
    void files?.stop()
    void fast?.stop()
    fast = null
    try {
      if (registry && peersRepo) peersRepo.upsertMany(registry.values()) // 离场前最后一次落库
      db?.close()
    } catch (err) {
      console.error('[store] 退出落库失败：', err)
    }
    db = null
    let timer: ReturnType<typeof setTimeout>
    void Promise.race([
      Promise.all([diagnostics.close(), localApiStopped, remotePcStopped]),
      new Promise<void>(resolve => { timer = setTimeout(resolve, 2000) })
    ])
      .finally(() => { clearTimeout(timer); diagnosticQuit = true; app.quit() })
  })

  // 所有窗口都关闭时退出；主窗关闭到托盘由 createMainWindow 的 close 事件拦截。
  app.on('window-all-closed', () => {
    app.quit()
  })
}

function resolveNpmCommand(): string | null {
  const names = process.platform === 'win32' ? ['npm.cmd', 'npm.exe'] : ['npm']
  const dirs = (process.env.PATH ?? process.env.Path ?? '')
    .split(delimiter)
    .filter(Boolean)
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA
    const programFiles = process.env.ProgramFiles
    if (appData) dirs.push(join(appData, 'npm'))
    if (programFiles) dirs.push(join(programFiles, 'nodejs'))
  }
  for (const dir of dirs) {
    for (const name of names) {
      const candidate = join(dir, name)
      try {
        accessSync(candidate, fsConstants.F_OK)
        return candidate
      } catch {
        // continue
      }
    }
  }
  return null
}

async function probeVersion(command: string): Promise<string> {
  try {
    const child = spawnAgentProcess({
      command,
      args: ['--version'],
      cwd: process.cwd(),
      env: { NO_UPDATE_NOTIFIER: '1' }
    })
    let output = ''
    child.stdout.on('data', (chunk: Buffer) => {
      output += chunk.toString('utf8')
    })
    child.stderr.on('data', (chunk: Buffer) => {
      output += chunk.toString('utf8')
    })
    return await new Promise<string>((resolve) => {
      const timer = setTimeout(() => {
        void killProcessTree(child.pid)
        resolve('')
      }, 5000)
      child.once('error', () => {
        clearTimeout(timer)
        resolve('')
      })
      child.once('exit', (code) => {
        clearTimeout(timer)
        resolve(code === 0 ? output.trim().split(/\r?\n/)[0] ?? '' : '')
      })
    })
  } catch {
    return ''
  }
}

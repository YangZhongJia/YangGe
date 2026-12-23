import type { Language, SystemMessage } from './i18n'
import type { ScanRangeImportOutcome } from './cidr'
// IPC 契约：main 与 renderer 之间唯一的对话词汇表（tech-design §4）。
// 通道名、请求/响应类型、preload 暴露的 API 形状都只在这里定义。

import type { NudgeStyle, Platform, PresenceStatus, ShareDenyReason, ShareEntry, ShareMode, TransferFailureReason } from './protocol'
import type { WorkTaskAssignmentState, WorkTaskDeliveryState, WorkTaskStatus } from './work-task'
import type { PkGame, PkRefView } from './pk'
import type { DuelAction, DuelCommandResult, DuelStateEvent, DuelView } from './duel'
import type { ForumBoard, ForumEmoji, ForumIdentity } from './forum'
import type { ToolEditPreview } from './tool-edit'
import type { RemotePcConfig, RemotePcCopyResult, RemotePcSaveResult, RemotePcStatus } from './remote-pc'
export type { ForumBoard, ForumEmoji, ForumIdentity } from './forum'
import type { ScreenAvailability, ScreenState, ScreenSource, ScreenMode, ScreenImage, ScreenSample, ScreenRequestResult, ScreenMark, ScreenCursorMark } from './remote-view'
export interface RecordingSource { id: string; name: string; thumbnail: string; appIcon: string }
export interface RecordingStart { id: string; path: string }
export interface RecordingView { name: string; path: string; size: number; mtime: number; format: 'mp4' | 'webm' }

export const IpcChannels = {
  diagnosticsExport: 'diagnostics:export',
  diagnosticsCopy: 'diagnostics:copy',
  diagnosticsReveal: 'diagnostics:reveal',
  diagnosticsError: 'diagnostics:error',
  screenRequest: 'screen:request',
  screenOffer: 'screen:offer',
  screenOfferRespond: 'screen:offer-respond',
  screenSources: 'screen:sources',
  screenRespond: 'screen:respond',
  screenReady: 'screen:ready',
  screenFail: 'screen:fail',
  screenStop: 'screen:stop',
  screenState: 'screen:get-state',
  screenAvailability: 'screen:availability',
  screenFrame: 'screen:frame',
  screenConsumed: 'screen:consumed',
  screenMode: 'screen:set-mode',
  screenMark: 'screen:mark',
  screenCursor: 'screen:cursor',
  screenClear: 'screen:clear',
  screenWhiteboard: 'screen:whiteboard',
  recordSources: 'record:sources',
  recordStart: 'record:start',
  recordChunk: 'record:chunk',
  recordFinish: 'record:finish',
  recordList: 'record:list',
  recordOpen: 'record:open',
  recordReveal: 'record:reveal',
  recordDelete: 'record:delete',
  appInfo: 'app:info',
  appOpenUrl: 'app:open-url',
  netState: 'net:get-state',
  transferImageFailed: 'transfer:image-failed',
  peersList: 'peers:list',
  peersProbe: 'peers:probe',
  convList: 'conv:list',
  convOpen: 'conv:open',
  convMarkRead: 'conv:mark-read',
  convPin: 'conv:pin',
  convMute: 'conv:mute',
  convRemove: 'conv:remove',
  msgPage: 'msg:page',
  msgSend: 'msg:send',
  msgResend: 'msg:resend',
  msgRecall: 'msg:recall',
  msgFavoriteToggle: 'msg:favorite-toggle',
  msgFavoriteIds: 'msg:favorite-ids',
  msgFavoriteList: 'msg:favorite-list',
  msgNudge: 'msg:nudge',
  desktopNudgeShow: 'desktop-nudge:show',
  groupNudge: 'group:nudge',
  msgPk: 'msg:pk',
  /** 双人角斗场：会话只在内存存活，不写聊天库。 */
  duelInvite: 'duel:invite',
  duelRespond: 'duel:respond',
  duelMove: 'duel:move',
  duelQuit: 'duel:quit',
  duelClose: 'duel:close',
  duelGet: 'duel:get',
  msgForward: 'msg:forward',
  settingsGet: 'settings:get',
  settingsSaveProfile: 'settings:save-profile',
  avatarPickSource: 'avatar:pick-source',
  profileSetAvatar: 'profile:set-avatar',
  groupSetAvatar: 'group:set-avatar',
  settingsPickDir: 'settings:pick-dir',
  filePick: 'file:pick',
  fileGrantPaths: 'file:grant-paths',
  fileOffer: 'file:offer',
  fileDirect: 'file:direct',
  groupFileOffer: 'group-file:offer',
  fileAccept: 'file:accept',
  fileDecline: 'file:decline',
  fileCancel: 'file:cancel',
  fileReveal: 'file:reveal',
  transferGet: 'transfer:get',
  transferList: 'transfer:list',
  /** 高速传输（lansend）：与旧栈并存，按对端能力/探测结果选择 */
  fastState: 'fast:state',
  fastPeers: 'fast:peers',
  fastProbe: 'fast:probe',
  fastSend: 'fast:send',
  fastAccept: 'fast:accept',
  fastDecline: 'fast:decline',
  fastCancel: 'fast:cancel',
  fastList: 'fast:list',
  fastGet: 'fast:get',
  dataExport: 'data:export',
  dataImport: 'data:import',
  imgPick: 'img:pick',
  imgSendBytes: 'img:send-bytes',
  imgOfferPath: 'img:offer-path',
  groupImgSendBytes: 'group-img:send-bytes',
  groupImgOfferPath: 'group-img:offer-path',
  imgOpenViewer: 'img:open-viewer',
  imgViewerNavigation: 'img:viewer-navigation',
  imgFitViewerWindow: 'img:fit-viewer-window',
  imgOcrSource: 'img:ocr-source',
  imgOcrResultGet: 'img:ocr-result-get',
  imgOcrResultSet: 'img:ocr-result-set',
  imgSaveAs: 'img:save-as',
  imgThumbnailHas: 'img:thumbnail-has',
  imgThumbnailCache: 'img:thumbnail-cache',
  searchQuery: 'search:query',
  msgSearch: 'msg:search',
  msgContext: 'msg:context',
  msgGet: 'msg:get',
  settingsSaveApp: 'settings:save-app',
  lockVerify: 'lock:verify',
  lockSetPin: 'lock:set-pin',
  lockSetEnabled: 'lock:set-enabled',
  lockNow: 'lock:now',
  faceStatus: 'face:status',
  faceEnroll: 'face:enroll',
  faceVerify: 'face:verify',
  faceRemove: 'face:remove',
  /** 我的文件柜（决议 #271/#277）：共享根与默认档随 settings:get / settings:updated 下发 */
  shareMySetRoot: 'share:my-set-root',
  shareMySetMode: 'share:my-set-mode',
  shareMyReveal: 'share:my-reveal',
  shareGrantList: 'share:grant-list',
  shareGrantSet: 'share:grant-set',
  /** 对方的文件柜（决议 #273/#275）：列目录与下载 */
  shareBrowse: 'share:browse',
  shareDownload: 'share:download',
  shareUpload: 'share:upload',
  /** 「最近有人放进来」（决议 #283）：读既有 transfers 里 purpose='share-put' 的入站完成记录 */
  shareRecentUploads: 'share:recent-uploads',
  netAddPeer: 'net:add-peer',
  netScan: 'net:scan',
  netImportRanges: 'net:import-ranges',
  netScanAllRanges: 'net:scan-all-ranges',
  peersSetRemark: 'peers:set-remark',
  peersCleanupCandidates: 'peers:cleanup-candidates',
  peersCleanup: 'peers:cleanup',
  uiOpenSettings: 'ui:open-settings',
  /** 内嵌掼蛋游戏窗口 */
  gameOpenGuandan: 'game:open-guandan',
  /** 文件柜独立窗口（决议 #283）：懒创建 / 聚焦，可带 peerId 直接定位到某位同事 */
  uiOpenCabinet: 'ui:open-cabinet',
  groupCreate: 'group:create',
  groupUpdate: 'group:update',
  groupLeave: 'group:leave',
  groupGet: 'group:get',
  groupList: 'group:list',
  groupSend: 'group:send',
  captureStart: 'capture:start',
  /** 截图位图解码与首帧完成，主进程此时再显示截图窗（决议 #221） */
  captureReady: 'capture:ready',
  captureDone: 'capture:done',
  clipboardWriteImage: 'clipboard:write-image',
  clipboardReadImage: 'clipboard:read-image',
  stickerFetchSource: 'sticker:fetch-source',
  stickerImportSource: 'sticker:import-source',
  stickerAdd: 'sticker:add',
  stickerList: 'sticker:list',
  stickerRemove: 'sticker:remove',
  stickerReorder: 'sticker:reorder',
  stickerSend: 'sticker:send',
  /** 沉浸式无标题栏（决议 #49）：Windows/Linux 自绘窗口控制按钮用 */
  winMinimize: 'win:minimize',
  winToggleMaximize: 'win:toggle-maximize',
  winIsMaximized: 'win:is-maximized',
  /** 关闭必须走主进程（决议 #59）：DOM window.close() 会绕过 close 事件直接销毁 */
  winClose: 'win:close',
  /** 主窗 Esc 隐藏（决议 #293），不执行关闭 / 退出流程。 */
  winHideMain: 'win:hide-main',
  /** Linux JS 拖拽（决议 #52）：CSS 拖拽区在 Linux 不可靠，主进程跟随光标移窗 */
  winBeginDrag: 'win:begin-drag',
  winEndDrag: 'win:end-drag',
  /** 局域网自更新：查询当前可用更新源（决议 #166） */
  updateCheck: 'update:check',
  /** 局域网自更新：向当前最佳更新源请求安装包（决议 #170） */
  updateRequest: 'update:request',
  /** 局域网自更新：安装包已就绪后静默安装并重启（决议 #166 第三步） */
  updateInstall: 'update:install',
  /** 输入中提示：渲染层节流后上报（决议 #321） */
  typingSend: 'typing:send',
  /** 发剪贴板：把本机剪贴板文本发给对方（决议 #321） */
  clipboardSend: 'clipboard:send',
  /** AI 群总结：总结今天该群的本地消息，结果只回请求者（决议 #321） */
  aiSummarize: 'ai:summarize',
  /** 分享阳鸽：把本机自留的安装包发给同事（决议 #322） */
  appSharePackage: 'app:share-package',
  /** 分享阳鸽：复制当前版本的 GitHub Release 链接（决议 #322） */
  appShareCopyLink: 'app:share-copy-link',
  /** AI 润色：改写输入框文本（决议 #324） */
  aiPolish: 'ai:polish',
  /** 消息稍后提醒（决议 #325） */
  reminderAdd: 'reminder:add',
  /** Pi 编程：独立于旧 ACP Agent，直接控制 pi --mode rpc 子进程。 */
  piPickProject: 'pi:pick-project',
  piPickFiles: 'pi:pick-files',
  piPickImages: 'pi:pick-images',
  piStart: 'pi:start',
  piStop: 'pi:stop',
  piPrompt: 'pi:prompt',
  piFollowUp: 'pi:follow-up',
  piAbort: 'pi:abort',
  piGetState: 'pi:get-state',
  piListSessions: 'pi:list-sessions',
  piNewSession: 'pi:new-session',
  piSwitchSession: 'pi:switch-session',
  forumList: 'forum:list',
  forumGet: 'forum:get',
  forumCreate: 'forum:create',
  forumReply: 'forum:reply',
  forumEdit: 'forum:edit',
  forumRemove: 'forum:remove',
  forumReact: 'forum:react',
  forumHide: 'forum:hide',
  forumBlock: 'forum:block',
  forumBlocks: 'forum:blocks',
  forumMarkRead: 'forum:mark-read',
  forumView: 'forum:view',
  forumSearch: 'forum:search',
  forumUnread: 'forum:unread',
  forumPickMedia: 'forum:pick-media',
  forumAttachMedia: 'forum:attach-media',
  piSetModel: 'pi:set-model',
  piSetThinking: 'pi:set-thinking',
  piMagpieModels: 'pi:magpie-models',
  piConfigScan: 'pi:config-scan',
  piRuntimeStatus: 'pi:runtime-status',
  piRuntimeInstall: 'pi:runtime-install',
  externalSyncSend: 'external:sync-send',
  /** ACP Agent：本机 CLI 扫描、会话、提示、取消与权限应答 */
  agentList: 'agent:list',
  agentProfileUpdate: 'agent:profile-update',
  agentModels: 'agent:models',
  agentScan: 'agent:scan',
  agentProbe: 'agent:probe',
  agentPickCommand: 'agent:pick-command',
  agentPickCwd: 'agent:pick-cwd',
  agentSessionNew: 'agent:session-new',
  agentSessionList: 'agent:session-list',
  agentSessionClose: 'agent:session-close',
  agentPrompt: 'agent:prompt',
  agentCancel: 'agent:cancel',
  agentPermissionRespond: 'agent:permission-respond',
  agentAuditList: 'agent:audit-list',
  agentTaskList: 'agent-task:list',
  agentTaskCreate: 'agent-task:create',
  agentTaskGet: 'agent-task:get',
  agentTaskStart: 'agent-task:start',
  agentTaskApprovePlan: 'agent-task:approve-plan',
  agentTaskPause: 'agent-task:pause',
  agentTaskResume: 'agent-task:resume',
  agentTaskCancel: 'agent-task:cancel',
  agentTaskChat: 'agent-task:chat',
  agentTaskEvents: 'agent-task:events',
  agentTaskDiff: 'agent-task:diff',
  agentTaskApply: 'agent-task:apply',
  agentTaskRemoveWorktree: 'agent-task:remove-worktree',
  agentTaskPermissionRespond: 'agent-task:permission-respond',
  /** 个人/共享任务记录（独立于 Agent 编码任务） */
  workTaskProjectList: 'work-task:project-list',
  workTaskProjectCreate: 'work-task:project-create',
  workTaskProjectRename: 'work-task:project-rename',
  workTaskProjectDelete: 'work-task:project-delete',
  workTaskList: 'work-task:list',
  workTaskCreate: 'work-task:create',
  workTaskUpdate: 'work-task:update',
  workTaskDelete: 'work-task:delete',
  workTaskShare: 'work-task:share',
  workTaskUnshare: 'work-task:unshare',
  workTaskBadgeGet: 'work-task:badge-get',
  workTaskAssign: 'work-task:assign',
  workTaskAssignmentRespond: 'work-task:assignment-respond',
  workTaskAssignmentStatus: 'work-task:assignment-status',
  /** 远程电脑：内置被控端 MCP 服务配置与状态 */
  remotePcStatus: 'remote-pc:status',
  remotePcSave: 'remote-pc:save',
  remotePcNewToken: 'remote-pc:new-token',
  remotePcCopyConfig: 'remote-pc:copy-config',
  remotePcOpenInfo: 'remote-pc:open-info'
} as const

/** main → renderer 的事件推送 */
export const IpcEvents = {
  screenState: 'screen:state',
  screenSample: 'screen:sample',
  screenImage: 'screen:image',
  screenAnnotation: 'screen:annotation',
  screenCursor: 'screen:cursor-in',
  screenCleared: 'screen:cleared',
  peersUpdated: 'peers:updated',
  netState: 'net:state',
  msgNew: 'msg:new',
  msgUpdated: 'msg:updated',
  msgStatus: 'msg:status',
  nudgeReceived: 'msg:nudge-received',
  /** 桌面互动特效播放（主进程 → 独立透明窗）。 */
  desktopNudge: 'desktop-nudge:play',
  /** 角斗场视图变化（含邀请、回合、结算、离线中断）。 */
  duelState: 'duel:state',
  convsUpdated: 'convs:updated',
  transferUpdated: 'transfer:updated',
  transferSendBlocked: 'transfer:send-blocked',
  groupUpdated: 'group:updated',
  /** 截图框选窗初始化（本地 PNG 字节） */
  captureInit: 'capture:init',
  /** 截图完成且选择"发送"→ 主窗（发到当前会话） */
  captured: 'ui:captured',
  /** 内置截图无法继续时给主窗的可见提示（系统通知不可用时也不能静默） */
  captureFailed: 'capture:failed',
  /** 点击系统通知/托盘 → 主窗定位到会话 */
  openConv: 'ui:open-conv',
  /** 设置页保存后广播给所有窗口，统一主题/字体等外观 */
  settingsUpdated: 'settings:updated',
  /** 主进程要求主窗立即切换到锁屏（隐藏/最小化/系统锁屏/手动）。 */
  lockRequested: 'lock:requested',
  /** 自定义头像文件到达缓存，渲染层按哈希重试图片。 */
  avatarReady: 'avatar:ready',
  /** Windows / Linux 设置模态窗开关状态，主窗据此显示静态暗色遮罩（决议 #222） */
  settingsWindowState: 'ui:settings-window-state',
  /** 主界面全局网段刷新进度 */
  netScanProgress: 'net:scan-progress',
  /** 主窗收到 Command/Ctrl+V；renderer 只在输入框聚焦时兜底读图片剪贴板 */
  clipboardPasteImage: 'clipboard:paste-image',
  /** 窗口最大化状态变化 → 自绘控制按钮切换图标（决议 #49） */
  winMaximizeChanged: 'win:maximized-changed',
  /** 局域网自更新：可用更新源变化（决议 #166） */
  updateAvailable: 'update:available',
  /** 局域网自更新：安装包接收完成，可一键安装重启（决议 #166 第三步） */
  updatePackageReady: 'update:package-ready',
  /** Pi 编程会话的流式事件。 */
  piEvent: 'pi:event',
  forumChanged: 'forum:changed',
  /** 输入中提示：对方开始输入（决议 #321），短时展示由渲染层超时收尾 */
  typing: 'typing:incoming',
  /** 文件柜窗口已开着时再次请求打开某位同事的柜子（决议 #283） */
  cabinetFocusPeer: 'cabinet:focus-peer',
  /** ACP Agent：流式 session/update 与运行状态 */
  agentUpdate: 'agent:update',
  agentStatus: 'agent:status',
  agentPermissionRequest: 'agent:permission-request',
  agentPermissionResolved: 'agent:permission-resolved',
  agentExit: 'agent:exit',
  agentError: 'agent:error',
  agentTaskUpdated: 'agent-task:updated',
  agentTaskEvent: 'agent-task:event',
  agentTaskPermissionRequest: 'agent-task:permission-request',
  agentTaskPermissionResolved: 'agent-task:permission-resolved',
  agentTaskError: 'agent-task:error',
  workTaskUpdated: 'work-task:updated',
  workTaskBadge: 'work-task:badge',
  /** 任务提醒被点击：主窗切到任务页 */
  openTasks: 'ui:open-tasks',
  /** 主窗首次显示 / 从托盘、最小化恢复：渲染层据此播放一次启动动效 */
  mainWindowShown: 'ui:main-window-shown'
} as const

export interface MainWindowShownEvent {
  /** startup = 首次 ready-to-show；restore = 托盘唤起或窗口 restore */
  reason: 'startup' | 'restore'
}

/** 全局快捷键出厂默认（决议 #57）：设置页"恢复默认"与主进程默认值的唯一来源 */
export const DEFAULT_CAPTURE_SHORTCUT = 'CommandOrControl+Alt+A'
export const DEFAULT_SHOWHIDE_SHORTCUT = 'CommandOrControl+Alt+P'

export type DiagnosticExportResult = { status: 'saved'; name: string } | { status: 'canceled' | 'busy' | 'failed' }

export interface AppInfo {
  version: string
  electron: string
  chrome: string
  node: string
  platform: string
  /** Win7 主聊天输入框启用 IMM32 caret 几何刷新（决议 #258）。 */
  windows7: boolean
  /** Win7 / Linux 默认禁用硬件加速时为 true，renderer 据此收敛高开销效果。 */
  softwareRendering: boolean
  /** 本机节点 ID（群成员面板等需区分"我"） */
  nodeId: string
  /** 当前用于局域网身份展示的本机 IPv4。 */
  localIp: string
}

/** 通讯录条目（renderer 视图模型，由主进程的 PeerRecord 投影而来） */
export interface PeerCleanupCandidate {
  nodeId: string
  nick: string
  remark: string
  ip: string
  lastSeen: number
  ver: string
}

export interface PeerView {
  nodeId: string
  nick: string
  /** 本地备注名（F-DISC-9），展示时优先于 nick */
  remark: string
  company: string
  dept: string
  team: string
  host: string
  avatar: number
  avatarHash: string
  platform: Platform
  ip: string
  online: boolean
  /** 离开状态（锁屏 / 闲置，决议 #323）；仅 online 时有意义 */
  away?: boolean
  /** 手动状态；仅 online 且非 online 时存在 */
  status?: PresenceStatus
  /** 对端高速传输端口；未启用时缺省 */
  fastPort?: number
  lastSeen: number
  /** 应用版本（决议 #166，自更新版本比对依据） */
  ver: string
  /** 对端声明的能力位；未知位渲染层忽略。 */
  caps: string[]
}

/** 局域网自更新：当前可用的更新源（决议 #166）；无更新源时主进程返回 null。 */
export interface UpdateAvailability {
  /** 来源节点 nodeId */
  nodeId: string
  /** 来源节点展示名（备注优先，其次昵称） */
  fromName: string
  /** 来源节点的应用版本（高于本机） */
  version: string
  /** 本机当前版本 */
  currentVersion: string
}

/** 安装包接收完成，可一键静默安装并重启（决议 #166 第三步） */
export interface UpdatePackageReady {
  /** 安装包内解析出的版本（高于本机才推送） */
  version: string
}

/** Pi 编程模型条目；provider/id 直接来自 Pi 的 get_available_models。 */
export interface PiModelView {
  provider: string
  id: string
  name: string
  /** Pi 模型声明的上下文窗口；未知时缺省。 */
  contextWindow?: number
}

export interface PiUsageView {
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  totalTokens: number
  contextWindow: number
  /** provider 报告的累计费用（美元）；未知时缺省。 */
  cost?: number
}

/** Pi 模型路由配置：Pi 默认、本机 Magpie，或用户自定义 OpenAI/Anthropic 兼容端点。 */
export interface PiRouterView {
  mode: 'pi' | 'magpie' | 'custom'
  /** 自定义服务显示名，也用于写入 Pi models.json。 */
  name: string
  /** 自定义服务的 API 协议。 */
  api: 'openai-completions' | 'anthropic-messages'
  baseUrl: string
  apiKey: string
  /** 选择的具体模型 ID；空 = 自动取第一个。 */
  modelId: string
  /** 自定义服务可用模型 ID。 */
  models: string[]
}

/** 本地扫描到的可导入 AI 服务配置。密钥只在主进程与本次 IPC 中传递，不写日志。 */
export interface PiConfigSuggestion {
  id: string
  source: 'pi-switch' | 'magpie' | 'cc-switch' | 'claude' | 'codex'
  label: string
  detail: string
  router: PiRouterView
}

export interface ExternalSyncResult {
  ok: boolean
  error?: string
}

export interface PiRuntimeStatus {
  found: boolean
  command: string
  nodeVersion: string
  npmVersion: string
  canInstall: boolean
}

export interface PiStartInput {
  projectPath: string
  router: PiRouterView
}

/** 图片以 base64 通过 Pi RPC 发送；只在本机内存和本次请求中传递。 */
export interface PiImageAttachment {
  name: string
  mimeType: string
  data: string
}

export type PiHistoryEntry =
  | { kind: 'user'; text: string }
  | { kind: 'assistant'; text: string }
  | {
      kind: 'tool'
      toolCallId: string
      toolName: string
      args: string
      result?: string
      durationMs?: number
      state: 'done' | 'error'
      /** 截断前算好的差异预览；args 已截断，不能再解析。 */
      editPreview?: ToolEditPreview
    }
  | { kind: 'thinking'; text: string }

/** Pi 会话文件；由主进程从真实 session JSONL 读取。 */
export interface PiSessionView {
  id: string
  file: string
  createdAt: number
  title: string
}

/** 项目根目录下的真实文件/目录，用于右侧详情面板。 */
export interface PiProjectFileView {
  name: string
  path: string
  size: number
  modifiedAt: number
  isDirectory: boolean
}

export interface PiStateView {
  projectPath: string
  models: PiModelView[]
  currentModel: PiModelView | null
  thinkingLevel: string
  thinkingLevels: string[]
  /** 当前 Pi 会话的活动分支；随项目会话文件持久化。 */
  history: PiHistoryEntry[]
  /** 最近一次 provider usage；上下文进度按 totalTokens/contextWindow 展示。 */
  usage?: PiUsageView
  running: boolean
  /** 当前活动会话；新会话/切换会话后更新。 */
  session?: PiSessionView | null
  /** 项目根目录文件快照；不递归、不读取文件内容。 */
  files?: PiProjectFileView[]
}

export type PiStartResult =
  | { ok: true; state: PiStateView }
  | { ok: false; error: string }

export type PiEvent =
  | { type: 'assistant_delta'; delta: string }
  | { type: 'assistant_end'; text: string }
  | { type: 'thinking_start'; startedAt: number }
  | { type: 'thinking_delta'; delta: string }
  | { type: 'thinking_end'; text: string }
  | { type: 'tool_start'; toolCallId: string; toolName: string; args: unknown; startedAt?: number }
  | { type: 'tool_end'; toolCallId: string; toolName: string; isError: boolean; result?: string; durationMs?: number }
  | { type: 'usage'; usage: PiUsageView }
  | { type: 'settled'; aborted: boolean }
  | { type: 'error'; message: string }
  | { type: 'status'; message: string }


// ——— 小树林论坛：本机视图与命令契约（渲染层只读投影） ———

export interface ForumAttachmentView {
  id: string
  kind: 'image' | 'video'
  name: string
  mime: string
  size: number
  width?: number
  height?: number
  durationMs?: number
  /** 本机是否已缓存；未缓存时界面显示占位与「点击加载」。 */
  cacheState: 'missing' | 'fetching' | 'ready' | 'failed'
  /** 缓存完成后的本地路径；渲染层用 forum-media://<id> 取图。 */
  localPath: string | null
}

export interface ForumReactionView {
  emoji: ForumEmoji
  count: number
  actors: Array<{ displayName: string; identity: ForumIdentity }>
  mine: boolean
}

export interface ForumPostSummaryView {
  id: string
  board: ForumBoard
  title: string
  excerpt: string
  identity: ForumIdentity
  displayName: string
  replyCount: number
  likeCount: number
  viewCount: number
  updatedAt: number
  lastReplyTs: number
  unread: boolean
}

export interface ForumReplyView {
  id: string
  postId: string
  body: string
  identity: ForumIdentity
  displayName: string
  replyToSeq: number | null
  revision: number
  createdAt: number
  updatedAt: number
  isMine: boolean
  attachments: ForumAttachmentView[]
  reactions: ForumReactionView[]
}

export interface ForumPostView {
  id: string
  board: ForumBoard
  title: string
  body: string
  identity: ForumIdentity
  displayName: string
  revision: number
  createdAt: number
  updatedAt: number
  isMine: boolean
  likeCount: number
  viewCount: number
  attachments: ForumAttachmentView[]
  reactions: ForumReactionView[]
  replies: ForumReplyView[]
  hasMoreReplies: boolean
}

export interface ForumCreateInput {
  board: ForumBoard
  title: string
  body: string
  identity: ForumIdentity
  aliasId?: string
  aliasName?: string
  attachments?: Array<{ path: string; name: string }>
}

export interface ForumReplyInput {
  body: string
  identity: ForumIdentity
  aliasId?: string
  aliasName?: string
  replyToSeq?: number
  attachments?: Array<{ path: string; name: string }>
}

export interface ForumListInput {
  board?: ForumBoard
  sort: 'latest' | 'active' | 'mine' | 'replied'
  cursor?: string
  limit?: number
}

export interface ForumSearchHit {
  postId: string
  title: string
  board: ForumBoard
  snippet: string
}

export interface ForumMediaPick {
  path: string
  name: string
  kind: 'image' | 'video'
  size: number
  mime: string
}

export type ForumResult<T> = { ok: true; value: T } | { ok: false; error: string }

/** 本机 ACP Agent 来源：启动扫描命中的目录类型或用户手动指定。 */
export type AgentSource = 'path' | 'windows-dir' | 'manual'

/** ACP Agent 启动配置（不含凭据）。 */
export interface AgentView {
  id: string
  name: string
  /** 用户设置的显示名称；空串时回退到扫描名称 */
  displayName: string
  /** 用户设置的本机简介，仅用于界面展示 */
  description: string
  /** 每次由阳鸽发起 Agent 提示时注入的角色说明 */
  instructions: string
  /** 用户为该 Agent 指定的模型；空串表示使用 CLI 默认模型 */
  model: string
  /** 绝对路径；禁止从聊天内容动态写入 */
  command: string
  args: string[]
  cwd: string
  /** `--version` 探测结果，失败时为空串 */
  version: string
  source: AgentSource
  /** 探测失败原因（已脱敏、截断），成功时为空串 */
  probeError: string
  enabled: boolean
  createdAt: number
  lastUsedAt: number
  lastProbeTs: number
}

/** 只更新阳鸽本地的 Agent 档案，不修改命令、参数或环境。 */
/** 从 Agent 实时探测到的可选模型（ACP models 或 configOptions.model）。 */
export interface AgentModelOption {
  id: string
  name: string
  description: string
}

export interface AgentModelList {
  models: AgentModelOption[]
  currentModel: string
}

export interface AgentProfileUpdate {
  id: string
  displayName: string
  description: string
  instructions: string
  model: string
  enabled: boolean
}

export interface AgentScanFailure {
  command: string
  error: string
}

/** 已安装的基础 CLI；只有 adapterReady 的实现才会出现在可连接 Agent 列表。 */
export interface AgentCliInfo {
  id: string
  name: string
  command: string
  version: string
  source: AgentSource
  adapterCommand: string
  adapterReady: boolean
}

export interface AgentScanResult {
  agents: AgentView[]
  found: number
  clients: AgentCliInfo[]
  failures: AgentScanFailure[]
  scannedAt: number
}

export type AgentProbeResult =
  | { ok: true; agent: AgentView }
  | { ok: false; error: string }

export type AgentSessionStatus = 'starting' | 'idle' | 'running' | 'failed' | 'closed'

export interface AgentSessionView {
  id: string
  agentId: string
  agentName: string
  acpSessionId: string | null
  cwd: string
  title: string
  status: AgentSessionStatus
  createdAt: number
  updatedAt: number
}

export type AgentPermissionDecision = 'allow_once' | 'allow_session' | 'reject_once' | 'reject_session'

export interface AgentPermissionOptionView {
  optionId: string
  name: string
  /** ACP PermissionOptionKind；未知值只展示，不参与自动批准 */
  kind: string
}

export interface AgentToolLocation {
  path?: string
  line?: number
}

/** 权限弹窗数据；`title` 是 Agent 自报文案，渲染层必须标记为不可信。 */
export interface AgentPermissionRequestView {
  requestId: string
  sessionId: string
  runId: string | null
  toolCallId: string
  title: string
  toolKind: string
  status: string
  locations: AgentToolLocation[]
  /** 仅展示，用于用户判断；不参与自动批准 */
  command: string
  options: AgentPermissionOptionView[]
  createdAt: number
}

export interface AgentUpdateEvent {
  sessionId: string
  runId: string | null
  update: AgentSessionUpdate
}

/** ACP `session/update` 常用字段；未知 `sessionUpdate` 由渲染层忽略。 */
export interface AgentSessionUpdate {
  sessionUpdate: string
  messageId?: string
  content?: { type: string; text?: string }
  toolCallId?: string
  title?: string
  name?: string
  kind?: string
  status?: string
  locations?: AgentToolLocation[]
  entries?: unknown[]
  rawInput?: unknown
  rawOutput?: unknown
  [key: string]: unknown
}

export interface AgentStatusEvent {
  session: AgentSessionView
  runId: string | null
  running: boolean
}

export interface AgentExitEvent {
  sessionId: string
  code: number | null
  signal: string | null
  message: string
  /** 主动关闭时为 true，UI 不当作崩溃 */
  expected: boolean
}

export interface AgentErrorEvent {
  sessionId: string | null
  message: string
}

export interface AgentPermissionResolvedEvent {
  requestId: string
  sessionId: string
  /** `cancelled` 表示超时/取消/默认拒绝；`selected` 表示用户或会话策略选定 */
  outcome: 'selected' | 'cancelled'
  optionId: string | null
}

export interface AgentRunResult {
  runId: string
  stopReason: string | null
}

export type AgentResult<T> = { ok: true; value: T } | { ok: false; error: string }

export interface AgentAuditView {
  id: string
  runId: string
  ts: number
  method: string
  toolCallId: string
  optionKind: string
  decision: string
  path: string
  command: string
  detail: string
}

export type AgentTaskStatus =
  | 'draft' | 'planning' | 'awaiting_approval' | 'running' | 'review'
  | 'paused' | 'completed' | 'failed' | 'cancelled'
export type AgentTaskStepStatus = 'queued' | 'running' | 'awaiting_approval' | 'completed' | 'failed' | 'cancelled'
export type AgentTaskRole = 'coordinator' | 'research' | 'implement' | 'review'

export interface AgentCoordinatorPlanStep {
  id: string
  title: string
  role: Exclude<AgentTaskRole, 'coordinator'>
  agentId: string
  dependsOn: string[]
  input: string
  expectedOutput: string
}

export interface AgentCoordinatorPlan {
  summary: string
  steps: AgentCoordinatorPlanStep[]
}

export interface AgentTaskCreateInput {
  repoPath: string
  prompt: string
  coordinatorAgentId: string
  teamAgentIds: string[]
  /** 任务工作模式：git = 源仓库 worktree 隔离；plain = 直接在所选目录内工作 */
  mode?: 'git' | 'plain'
}

export interface AgentTaskView {
  id: string
  prompt: string
  repoPath: string
  /** 任务工作模式：git = worktree 隔离；plain = 直接在所选目录内工作 */
  mode: 'git' | 'plain'
  /** git 任务：源分支；plain 任务为空串 */
  sourceBranch: string
  /** git 任务：基线提交；plain 任务为空串 */
  baseCommit: string
  /** git 任务：worktree 目录；plain 任务与 repoPath 相同 */
  worktreePath: string
  /** git 任务：任务分支；plain 任务为空串 */
  taskBranch: string
  coordinatorAgentId: string
  teamAgentIds: string[]
  status: AgentTaskStatus
  plan: AgentCoordinatorPlan | null
  reviewRound: number
  error: string | null
  createdAt: number
  updatedAt: number
}

export interface AgentTaskStepView {
  id: string
  taskId: string
  ordinal: number
  role: Exclude<AgentTaskRole, 'coordinator'>
  agentId: string
  title: string
  input: string
  expectedOutput: string
  dependsOn: string[]
  status: AgentTaskStepStatus
  attempt: number
  sessionId: string | null
  runId: string | null
  result: string
  error: string | null
  createdAt: number
  updatedAt: number
}

export interface AgentTaskEventView {
  id: string
  taskId: string
  stepId: string | null
  kind: string
  agentId: string | null
  text: string
  createdAt: number
}

export interface AgentTaskDetailView {
  task: AgentTaskView
  steps: AgentTaskStepView[]
  events: AgentTaskEventView[]
}

export interface AgentTaskDiffView {
  taskId: string
  patch: string
  changedFiles: string[]
  bytes: number
  truncated: boolean
}

export type WorkTaskResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: string }

/** 本地项目，或从共享任务同步来的只读项目影子记录。 */
export interface WorkTaskProjectView {
  id: string
  ownerNodeId: string
  name: string
  /** true = 来自其他节点的只读项目 */
  isShared: boolean
  createdAt: number
  updatedAt: number
}

export interface WorkTaskShareView {
  peerId: string
  state: WorkTaskDeliveryState
  revision: number
  updatedAt: number
}

export interface WorkTaskView {
  id: string
  ownerNodeId: string
  projectId: string
  title: string
  description: string
  startDate: string | null
  dueDate: string | null
  status: WorkTaskStatus
  /** 负责人节点；null 表示未指派。 */
  assigneeNodeId: string | null
  /** 指派状态；未指派为 null。 */
  assignmentState: WorkTaskAssignmentState | null
  /** 主进程判定：当前任务是否指派给本机。 */
  assignedToMe: boolean
  revision: number
  active: boolean
  /**
   * true = 由其他节点创建、只有只读权限的副本。
   * 由主进程用 appState.nodeId 判定，渲染层不得自行比较 owner 或缓存身份。
   */
  isShared: boolean
  createdAt: number
  updatedAt: number
  /** 仅本机拥有的任务携带共享投递状态；远端副本为空数组。 */
  shares: WorkTaskShareView[]
}

export interface WorkTaskBadgeEvent {
  dueToday: number
  overdue: number
}

export interface WorkTaskFilter {
  scope: 'all' | 'owned' | 'shared'
  projectId?: string
  startFrom?: string
  startTo?: string
  dueFrom?: string
  dueTo?: string
}

export interface WorkTaskCreateInput {
  projectId: string
  title: string
  description: string
  startDate: string | null
  dueDate: string | null
}

export interface WorkTaskPatch {
  projectId?: string
  title?: string
  description?: string
  startDate?: string | null
  dueDate?: string | null
  status?: WorkTaskStatus
}

export type { WorkTaskDeliveryState, WorkTaskStatus } from './work-task'

export interface AgentTaskPermissionRequestEvent {
  taskId: string
  request: AgentPermissionRequestView
}

export interface AgentTaskPermissionResolvedEvent {
  taskId: string
  requestId: string
  outcome: 'selected' | 'cancelled'
  optionId: string | null
}

export interface AgentTaskErrorEvent {
  taskId: string
  message: string
}

export interface RepositoryState {
  repoRoot: string
  sourceBranch: string
  baseCommit: string
  clean: boolean
}

export interface TaskWorkspace {
  repoRoot: string
  sourceBranch: string
  baseCommit: string
  worktreePath: string
  taskBranch: string
}

/** 对方开始输入（决议 #321）：渲染层按超时收尾展示 */
export interface TypingEvent {
  peerId: string
}

export type ClipboardSendResult =
  | { ok: true }
  | { ok: false; reason: 'empty' | 'too-long' | 'undelivered' | 'invalid' | 'peer-version' }

export type SummarizeResult =
  | { ok: true; summary: string }
  | { ok: false; reason: 'no-ai' | 'empty' | 'failed' | 'invalid' }

export type SharePackageResult =
  | { ok: true }
  | { ok: false; reason: 'no-package' | 'offline' | 'failed' | 'invalid' }

export type PolishMode = 'formal' | 'concise' | 'zh2en' | 'en2zh'

export type PolishResult =
  | { ok: true; text: string }
  | { ok: false; reason: 'no-ai' | 'failed' | 'invalid' }

export interface ReminderInput {
  msgId: string
  convId: string
  remindAt: number
  preview: string
}

export interface NetState {
  ok: boolean
  udpPort: number
  /** 端口被占等启动失败原因；ok 时为空 */
  error: string
  /** TCP 监听独立于 UDP 消息；不可用时禁止发出文件 offer。 */
  transfer?: { available: boolean; port: number }
}

export type ScanProgressStatus = 'idle' | 'running' | 'done' | 'empty' | 'unavailable'

export interface ScanProgressView {
  scanId: number
  status: ScanProgressStatus
  running: boolean
  done: number
  total: number
  rangeCount: number
  startedAt: number
  finishedAt: number
}

/** 会话视图：单聊（peerId=节点）或讨论组（peerId=groupId） */
export interface ConversationView {
  id: string
  type: 'single' | 'group'
  peerId: string
  lastTs: number
  unread: number
  pinned: boolean
  muted: boolean
  mentioned: boolean
  preview: string
  previewMessage?: MessagePreview
}

export interface TableTextMeta {
  /** 表格图片消息的原始 TSV 文字视图；仅图片消息可有。 */
  tableText: string
  /** tableText 因上限被截断时为 true。 */
  tableTextTruncated?: boolean
}

/** 文件消息引用（messages.file_ref 的 JSON 结构） */
export interface FileRefView {
  transferId: string
  /** 群聊发送侧：同一条群消息对应的多个点对点 transfer */
  transferIds?: string[]
  name: string
  size: number
  count: number
  dir: boolean
  /** 表格图片消息的原始 TSV 文字视图；仅图片消息可有。 */
  tableText?: string
  /** tableText 因上限被截断时为 true。 */
  tableTextTruncated?: boolean
  /** 是否由发送方文件卡片请求直接发送，接收方按本地设置自动保存。 */
  direct?: boolean
}

export type { PkRefView }

export type MessagePreview = Pick<MessageView, 'kind' | 'text' | 'pkRef' | 'systemRef' | 'screenRef'> & {
  fileRef?: Pick<FileRefView, 'name' | 'dir'>
}

export interface MessageView {
  id: string
  convId: string
  senderId: string
  isMine: boolean
  kind: 'text' | 'file' | 'image' | 'sticker' | 'system' | 'pk'
  text: string
  fileRef?: FileRefView
  pkRef?: PkRefView
  systemRef?: SystemMessage
  screenRef?: import('./remote-view').ScreenRecord
  ts: number
  seq: number
  status: 'sending' | 'sent' | 'queued' | 'failed' | 'canceled' | 'recalled'
  /** 入站群消息是否 @ 到本机；用于本次事件的加强提醒 */
  mentioned?: boolean
  /** 本条消息引用的源消息（仅群聊文本消息携带） */
  replyTo?: string
}

/** 被引用消息的元数据：发送者展示名 + 首行文本摘要 */
export interface ReplyMeta {
  /** 源消息 id；接收方可用于查找原文或定位跳转 */
  id: string
  /** 源消息发送者显示名（备注优先，其次昵称）*/
  senderName: string
  /** 源消息文本；超长时截断并追加省略号 */
  text: string
}

/** 高速传输通道状态（lansend 栈）；未启用时 enabled=false，UI 回退到旧栈。 */
export interface FastTransferState {
  enabled: boolean
  /** TCP 端口；0 = 未启动 */
  port: number
  /** 浏览器/手机可访问的 HTTP 端口；0 = 未启用 */
  httpPort: number
}

/** 传输状态视图（文件卡片的数据源） */
export interface TransferView {
  transferId: string
  msgId: string
  convId: string
  /** 对端节点 id：出站=接收人，入站=发送人（群聊文件接收名单用，决议 #75） */
  peerId: string
  /** 对端显示名；高速通道的独立身份无法从旧栈 PeerView 反查时使用。 */
  peerName?: string
  direction: 'in' | 'out'
  status: 'offering' | 'accepted' | 'done' | 'declined' | 'canceled' | 'failed' | 'expired'
  bytesDone: number
  /** 当前接收尝试实际传输的字节，排除已有断点；仅本地测速，不进入线上协议或数据库。 */
  bytesTransferred?: number
  totalSize: number
  fileCount: number
  name: string
  /** 普通文件领取截止时间；图片、表情和更新包为 0。 */
  expiresAt: number
  /** 完成后：接收侧的落盘根路径（用于"打开所在文件夹"） */
  savedPath: string
  /** 是否为直接发送传输；群文件不会为 true。 */
  direct: boolean
  /** 传输通道；缺省=旧栈，fast=lansend 高速通道。 */
  transport?: 'legacy' | 'fast'
  /** 高速通道失败原因（仅 fast 且失败时）；用于决定是否回退普通传输。 */
  fastError?: string
  /** 入站传输在发送端并发预算内排队中（决议 #211）：进度行显示「排队等待发送方」 */
  queued?: boolean
  /** 入站失败/取消后能否继续或重新下载（决议 #211）：本会话传输上下文仍在且对端语义支持 */
  retryable?: boolean
  /** 直接发送入站保存目录使用的发送人目录名。 */
  directPeerName?: string
  notified?: boolean
  /** true 为接收端回执确认；false 的 done 为完整供流后的兼容回退。 */
  deliveryConfirmed?: boolean
  failureReason?: TransferFailureReason
}

/** 同一会话相邻的可用图片；边界为 null，不暴露本地路径。 */
export interface ImageViewerNavigation {
  name: string
  previous: string | null
  next: string | null
}

/** 图片 OCR 只读源：主进程按 transferId 返回受限字节，不向渲染层暴露本地路径 */
export interface ImageOcrSource {
  name: string
  size: number
  bytes: ArrayBuffer
}

export interface ImageSourceBytes {
  bytes: ArrayBuffer
  ext: string
  width: number
  height: number
  animated: boolean
}

export interface ImageOcrBox {
  x0: number
  y0: number
  x1: number
  y1: number
}

export interface ImageOcrToken {
  id: string
  text: string
  confidence: number
  bbox: ImageOcrBox
  lineIndex: number
  wordIndex: number
  tokenIndex: number
}

export interface ImageOcrLine {
  id: string
  text: string
  bbox: ImageOcrBox
  tokenIds: string[]
  lineIndex: number
}

export interface ImageOcrResult {
  text: string
  tokens: ImageOcrToken[]
  lines: ImageOcrLine[]
  scale: number
}

export interface MsgStatusEvent {
  id: string
  convId: string
  status: MessageView['status']
}

export interface NudgeResult {
  ok: boolean
  reason?: 'rate-limited' | 'undelivered' | 'invalid' | 'unsupported'
  retryAfterMs?: number
}

export interface LockVerifyResult {
  ok: boolean
  /** 连续失败后的冷却剩余时间 */
  retryAfterMs?: number
}

export interface FaceStatusView {
  enrolled: boolean
  sampleCount: number
  updatedAt: number | null
}

export interface FaceVerifyResult {
  ok: boolean
  /** 与已录入人脸的最小欧氏距离；未录入或输入无效时为 null。 */
  distance: number | null
  /** 锁屏连续失败后的冷却剩余时间。 */
  retryAfterMs?: number
}

export interface LockRequestedEvent {
  reason: 'hidden' | 'minimize' | 'system' | 'manual' | 'blur'
}

export interface DesktopNudgeEvent {
  style: NudgeStyle
}

export interface NudgeEvent {
  peerId: string
  convId: string
  ts: number
  /** 纸飞机 / 墨弹 / 打水漂；缺省为普通震动 */
  style?: NudgeStyle
}

export interface ForwardTarget {
  type: 'single' | 'group'
  id: string
}

export interface ForwardResult {
  ok: number
  total: number
  messages: MessageView[]
}

export type ExportFormat = 'backup' | 'html' | 'txt'

export interface DataExportOptions {
  convId?: string
  fromTs?: number
  toTs?: number
}

export interface DataImportResult {
  imported: number
  skipped: number
  /** 备份中的本机头像；主进程确认受管文件已恢复后应用。 */
  profileAvatarHash?: string
}

/** 讨论组视图（F-MSG-4）：amMember=false 表示已退出/被移出（历史保留、禁发） */
export type GroupRole = 'owner' | 'admin' | 'member' | 'left'

export interface GroupView {
  groupId: string
  name: string
  members: string[]
  rev: number
  amMember: boolean
  creatorIp: string
  ownerId: string
  adminIds: string[]
  avatarHash: string
  selfRole: GroupRole
  hasAdminPassword: boolean
  adminHint: string
  /** 当前本机是否可不输入密码直接执行群管理动作（群主或管理员） */
  canManage: boolean
  /** 群简介；空串表示未设置 */
  description: string
  /** 群公告；空串表示未设置 */
  announce: string
}

/** 讨论组单操作变更；一次 IPC 只允许一种行为，防邀请权限与管理权限混用。 */
export type GroupPatch =
  | { kind: 'rename'; name: string; adminPassword?: string }
  | { kind: 'invite'; memberIds: string[] }
  | { kind: 'remove'; memberIds: string[]; adminPassword?: string }
  | { kind: 'set-admin'; memberId: string; enabled: boolean }
  | { kind: 'set-avatar'; avatarHash: string; adminPassword?: string }
  | { kind: 'set-description'; description: string; adminPassword?: string }
  | { kind: 'set-announce'; announce: string; adminPassword?: string }

/** 全局搜索（ui-design §6）：联系人 / 聊天记录（按会话聚合）/ 文件 */
export interface MessageGroupHit {
  convId: string
  peerId: string
  count: number
  snippet: string
  previewMessage?: MessagePreview
  latestSeq: number
  latestMsgId: string
  ts: number
}

export interface FileHit {
  msgId: string
  convId: string
  peerId: string
  name: string
  ts: number
  seq: number
}

export interface SearchResult {
  peers: PeerView[]
  messageGroups: MessageGroupHit[]
  files: FileHit[]
}

export type ConversationSearchKind = 'all' | 'image' | 'file'

export interface ConversationSearchOptions {
  convId: string
  query: string
  kind: ConversationSearchKind
  fromTs?: number
  toTs?: number
  limit?: number
}

export interface ConversationMessageHit {
  msgId: string
  convId: string
  senderId: string
  isMine: boolean
  kind: 'text' | 'file' | 'image' | 'pk'
  title: string
  snippet: string
  fileRef?: FileRefView
  ts: number
  seq: number
}

/** 我的资料 + 首启向导状态（F-SYS-6） */
export interface AiReplierSettings {
  enabled: boolean
  baseUrl: string
  apiKey: string
  model: string
  persona: string
  replyPrivate: boolean
  replyGroup: boolean
}

export interface SettingsView {
  nick: string
  company: string
  dept: string
  team: string
  host: string
  avatar: number
  avatarHash: string
  setupDone: boolean
  /** 手动状态；锁屏/闲置的自动离开不覆盖它 */
  presenceStatus: PresenceStatus
  /** 用户自选的文件保存目录；空 = 跟随默认 */
  fileDir: string
  /** 系统默认下载目录（向导第三步展示用） */
  defaultFileDir: string
  /** AI 分身配置 */
  ai: AiReplierSettings
  /** 本地 MCP / Agent 接口：设置开关与运行状态 */
  localApi: {
    enabled: boolean
    running: boolean
    port: number | null
  }
  clipboardFollow: { enabled: boolean; peerId: string }
  accent: 'indigo' | 'teal' | 'rose' | 'amber' | 'forest'
  chatBackground: 'plain' | 'dove' | 'dots' | 'aurora'
  notifications: boolean
  manualPeers: string[]
  scanRanges: string[]
  scanRangeItems: ScanRangeItemView[]
  udpPort: number
  tcpPort: number
  /** 截图时隐藏茶话间窗口（决议 #22） */
  hideOnCapture: boolean
  autoLaunch: boolean
  closeToTray: boolean
  /** 启动/托盘唤起时的粒子动效（默认开） */
  startupMotion: boolean
  /** 收到纸飞机 / 墨弹时播放飞行动画（默认开） */
  nudgeEffects: boolean
  /** 互动特效位置：聊天窗口内 / 接收方桌面全屏 */
  nudgeEffectSurface: 'chat' | 'desktop'
  /** 启动 / 从托盘或最小化恢复时要求输入 6 位数字密码 */
  lockEnabled: boolean
  /** 是否已设置锁屏密码；哈希本身不进入渲染层 */
  lockHasPin: boolean
  language: Language
  theme: 'light' | 'dark' | 'auto'
  fontScale: 100 | 110 | 125
  showMessagePreview: boolean
  /** 是否允许私聊直接发送；默认接收落点为“保存位置/联系人名称”。 */
  allowDirectFileSend: boolean
  /** 我的文件柜（决议 #271）：共享根与默认权限档，按人例外走 share:grant-list。 */
  fileCabinet: FileCabinetView
  sound: 'none' | 'drop' | 'wood' | 'ding'
  sendKey: 'enter' | 'ctrlEnter'
  /** Electron accelerator；空串 = 禁用 */
  captureShortcut: string
  /** Electron accelerator；空串 = 禁用 */
  showHideShortcut: string
  /** 全局快捷键注册结果（决议 #57）：false = 被系统占用注册失败；禁用（空串）视为 true */
  shortcutStatus: {
    capture: boolean
    showHide: boolean
  }
}

export interface ScanRangeItemView {
  cidr: string
  source: 'self' | 'remote'
  sourceNodeId?: string
  sourceName?: string
  addedAt: number
  lastAutoScanAt?: number
  /** 该网段当前在线节点数（决议 #160）：online 且 IP ∈ CIDR 的节点计数 */
  nodeCount: number
}

/** 我的文件柜配置投影（决议 #271/#277） */
export interface FileCabinetView {
  /** 共享根绝对路径；空串 = 未设置，同事看不到任何内容 */
  root: string
  /** 默认权限档 */
  mode: ShareMode
  /** 按人例外条数，用于设置页概览 */
  grantCount: number
}

/** 例外列表的一行（决议 #271）：权限 + 联系人展示信息 */
export interface ShareGrantView {
  nodeId: string
  /** 显示名：本地备注优先，其次昵称 */
  name: string
  avatar: number
  avatarHash: string
  online: boolean
  mode: ShareMode
}

/** 共享根被拒原因（决议 #276），与 main/services/share.ts 的 ShareRootRejectReason 同域 */
export type ShareRootRejectReason = 'empty' | 'relative' | 'fs-root' | 'home' | 'app-data' | 'unreadable'

/** 共享根拒绝文案：主进程只回原因码，展示文字集中在此，避免两端各写一套 */
export const SHARE_ROOT_REJECT_TEXT: Record<ShareRootRejectReason, string> = {
  empty: '没有选择目录',
  relative: '请选择一个完整的目录路径',
  'fs-root': '不能共享整个磁盘根目录，请选择其中一个文件夹',
  home: '不能共享整个用户主目录，请选择其中一个文件夹',
  'app-data': '不能共享阳鸽自己的数据目录，请换一个文件夹',
  unreadable: '这个目录读不到，请确认它还在且有访问权限'
}

/** 浏览失败的原因：协议侧 deny 原因码 + 三个本机侧原因 */
export type ShareBrowseFailReason = ShareDenyReason | 'offline' | 'unsupported' | 'timeout'

export const SHARE_FAIL_TEXT: Record<ShareBrowseFailReason, string> = {
  off: '对方没有对你开放文件柜',
  'no-perm': '对方没有给你这个权限',
  'not-found': '这个位置已经不在了，刷新试试',
  'too-deep': '目录层级太深，打不开',
  busy: '操作太频繁，稍等一下再试',
  gone: '列表已过期，正在重新获取',
  offline: '对方当前不在线',
  unsupported: '对方的版本还不支持文件柜',
  timeout: '对方没有响应，稍后重试'
}

export type ShareBrowseResult =
  | {
      ok: true
      path: string
      /** 对方判定的权限，仅用于本机 UI 决定是否显示上传入口 */
      perm: 'read' | 'write'
      snapshotId: string
      offset: number
      total: number
      truncated: boolean
      entries: ShareEntry[]
    }
  | { ok: false; reason: ShareBrowseFailReason }

export type ShareUploadResult =
  | { ok: true; canceled?: false; fileCount: number }
  | { ok: true; canceled: true }
  | { ok: false; reason: ShareUploadFailReason }

/** 上传失败原因：三个本机侧原因 + 对端拒绝 / 超限 */
export type ShareUploadFailReason =
  | 'offline'
  | 'unsupported'
  | 'no-perm'
  | 'too-large'
  | 'unreadable'
  | 'rejected'

export const SHARE_UPLOAD_FAIL_TEXT: Record<ShareUploadFailReason, string> = {
  offline: '对方当前不在线',
  unsupported: '对方的版本还不支持文件柜',
  'no-perm': '对方没有开放上传',
  'too-large': '这次选的内容超过 2 GB，分几次传',
  unreadable: '有文件读不到，检查一下是否被移动或删除',
  rejected: '对方拒收了这次上传'
}

export type ShareDownloadResult =
  | { ok: true; canceled?: false }
  | { ok: true; canceled: true }
  | { ok: false; reason: ShareBrowseFailReason }

/**
 * 「最近有人放进来」的一行（决议 #283）：由既有 `transfers` 里 `purpose='share-put'` 的
 * 入站完成记录汇总而来，不新增表也不新增列。
 */
export interface ShareRecentUploadView {
  transferId: string
  /** 上传者 nodeId */
  nodeId: string
  /** 上传者显示名：本地备注优先，其次昵称 */
  name: string
  avatar: number
  avatarHash: string
  fileCount: number
  totalSize: number
  /** 完成时间（毫秒） */
  ts: number
}

export type ShareRootPickResult =
  | { ok: true; canceled: false; view: SettingsView }
  | { ok: true; canceled: true }
  | { ok: false; reason: ShareRootRejectReason }

export type ScanRangeImportResult = ScanRangeImportOutcome & { view: SettingsView }

export interface AppSettingsPatch {
  notifications?: boolean
  presenceStatus?: PresenceStatus
  manualPeers?: string[]
  scanRanges?: string[]
  udpPort?: number
  tcpPort?: number
  hideOnCapture?: boolean
  autoLaunch?: boolean
  closeToTray?: boolean
  startupMotion?: boolean
  nudgeEffects?: boolean
  nudgeEffectSurface?: 'chat' | 'desktop'
  language?: Language
  theme?: SettingsView['theme']
  fontScale?: SettingsView['fontScale']
  showMessagePreview?: boolean
  ai?: AiReplierSettings
  clipboardFollow?: { enabled: boolean; peerId: string }
  accent?: 'indigo' | 'teal' | 'rose' | 'amber' | 'forest'
  chatBackground?: 'plain' | 'dove' | 'dots' | 'aurora'
  allowDirectFileSend?: boolean
  /** 本地 MCP / Agent 接口开关 */
  localApiEnabled?: boolean
  sound?: SettingsView['sound']
  sendKey?: SettingsView['sendKey']
  captureShortcut?: string
  showHideShortcut?: string
}

export interface StickerView {
  id: string
  w: number
  h: number
  animated: boolean
}

export interface ProfileSubmit {
  nick: string
  company: string
  dept: string
  team: string
  avatar: number
  /** 显式空串表示切回数字头像；缺省用于首启向导兼容。 */
  avatarHash?: string
  fileDir: string
}

export type AvatarSourcePick =
  | {
      ok: true
      bytes: ArrayBuffer
      mime: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/bmp'
      width: number
      height: number
    }
  | { ok: false; error: string }

export type ProfileAvatarChoice =
  | { kind: 'preset'; avatar: number }
  | { kind: 'custom'; bytes: ArrayBuffer }

export type CaptureFailureReason =
  | 'window-hide-failed'
  | 'screen-unavailable'
  | 'image-empty'
  | 'unexpected'

export interface CaptureFailureNotice {
  reason: CaptureFailureReason
  message: string
}

/** preload 经 contextBridge 暴露到 window.pantry 的 API 形状 */
export interface PantryApi {
  requestScreen(peerId: string, focusOnly?: boolean): Promise<ScreenRequestResult>
  offerScreen(peerId: string): Promise<ScreenRequestResult>
  respondScreenOffer(sessionId: string, accepted: boolean): Promise<boolean>
  getScreenSources(sessionId: string): Promise<ScreenSource[]>
  respondScreen(sessionId: string, accepted: boolean, sourceId?: string): Promise<boolean>
  screenReady(sessionId: string): Promise<boolean>
  failScreen(sessionId: string, reason: 'permission-denied' | 'capture-failed'): Promise<void>
  stopScreen(sessionId: string): Promise<void>
  getScreenState(): Promise<ScreenState | null>
  getScreenAvailability(): Promise<ScreenAvailability>
  sendScreenFrame(sessionId: string, seq: number, bytes: ArrayBuffer): Promise<boolean>
  consumeScreenFrame(sessionId: string, seq: number): Promise<boolean>
  setScreenMode(sessionId: string, mode: ScreenMode): Promise<boolean>
  sendScreenMark(sessionId: string, mark: ScreenMark): Promise<boolean>
  sendScreenCursor(sessionId: string, mark: ScreenCursorMark): Promise<boolean>
  clearScreenMarks(sessionId: string): Promise<boolean>
  setScreenWhiteboard(sessionId: string, open: boolean): Promise<boolean>
  listRecordingSources(): Promise<RecordingSource[]>
  startRecording(label?: string): Promise<RecordingStart | null>
  appendRecordingChunk(id: string, bytes: ArrayBuffer): Promise<boolean>
  finishRecording(id: string): Promise<{ ok: boolean; path?: string; bytes?: number; format?: 'mp4' | 'webm' }>
  listRecordings(): Promise<RecordingView[]>
  openRecording(path: string): Promise<boolean>
  revealRecording(path: string): Promise<boolean>
  deleteRecording(path: string): Promise<boolean>
  onScreenState(listener: (state: ScreenState) => void): () => void
  onScreenSample(listener: (sample: ScreenSample) => void): () => void
  onScreenImage(listener: (image: ScreenImage) => void): () => void
  onScreenAnnotation(listener: (mark: ScreenMark) => void): () => void
  onScreenCursorMark(listener: (mark: ScreenCursorMark) => void): () => void
  onScreenCleared(listener: () => void): () => void
  exportDiagnostics(includeNetwork: boolean): Promise<DiagnosticExportResult>
  copyDiagnosticEnvironment(): Promise<boolean>
  revealDiagnostics(): Promise<boolean>
  reportDiagnosticError(kind: 'error' | 'rejection' | 'vue' | 'bootstrap', name: string, line?: number, column?: number): void
  getAppInfo(): Promise<AppInfo>
  /** 用户点击聊天链接后交给系统浏览器；仅允许 http/https */
  openUrl(url: string): Promise<boolean>
  getPeers(): Promise<PeerView[]>
  /** 可安全清理的离线空联系人：无会话、无任务共享、无备注。 */
  getPeerCleanupCandidates(): Promise<PeerCleanupCandidate[]>
  cleanupPeers(nodeIds: string[]): Promise<number>
  getNetState(): Promise<NetState>
  reportImageDecodeFailure(transferId: string): Promise<void>
  /** 局域网自更新：查询当前可用更新源，无则 null（决议 #166） */
  checkUpdate(): Promise<UpdateAvailability | null>
  /** 局域网自更新：向当前最佳更新源请求安装包，返回请求是否已送达 */
  requestUpdate(): Promise<boolean>
  /** 局域网自更新：安装已就绪的安装包（静默装完自动退出重启）；无就绪包返回 false */
  installUpdate(): Promise<boolean>
  /** 局域网自更新：可用更新源变化推送（决议 #166） */
  onUpdateAvailable(listener: (info: UpdateAvailability | null) => void): () => void
  /** 局域网自更新：安装包接收完成推送（决议 #166 第三步） */
  onUpdatePackageReady(listener: (info: UpdatePackageReady) => void): () => void
  /** 输入中提示（决议 #321）：渲染层输入时节流上报；仅单聊 */
  sendTyping(peerId: string): void
  /** 发剪贴板（决议 #321）：把本机剪贴板文本发给对方并写系统提示 */
  sendClipboard(peerId: string): Promise<ClipboardSendResult>
  /** AI 群总结（决议 #321）：总结今天该群本地消息，仅返回给请求者 */
  summarizeGroup(convId: string): Promise<SummarizeResult>
  /** 输入中提示：对方开始输入 */
  onTyping(listener: (event: TypingEvent) => void): () => void
  /** 分享阳鸽（决议 #322）：把自留安装包发给指定同事 */
  sharePackageTo(peerId: string): Promise<SharePackageResult>
  /** 分享阳鸽：复制当前版本的下载链接 */
  copyReleaseLink(): Promise<void>
  /** AI 润色（决议 #324）：改写文本，结果仅回请求者 */
  polishText(text: string, mode: PolishMode): Promise<PolishResult>
  /** 消息稍后提醒（决议 #325）：到点弹系统通知，点击直达会话 */
  addReminder(input: ReminderInput): Promise<{ ok: true }>
  /** 按需探活（F-DISC-8）；返回是否已发出 */
  probePeer(nodeId: string): Promise<boolean>
  listConversations(): Promise<ConversationView[]>
  /** 打开（或创建）与某节点的会话：清未读 + 触发探活；存储不可用时返回 null */
  openConversation(peerNodeId: string): Promise<ConversationView | null>
  markRead(convId: string): Promise<void>
  pinConversation(convId: string, pinned: boolean): Promise<void>
  muteConversation(convId: string, muted: boolean): Promise<void>
  removeConversation(convId: string): Promise<void>
  /** 倒序游标分页；beforeSeq 传 null 取最新一页，返回按时间升序 */
  pageMessages(convId: string, beforeSeq: number | null, limit?: number): Promise<MessageView[]>
  /** 发文本；超长（>800 字节）或空白返回 null */
  sendText(peerNodeId: string, text: string): Promise<MessageView | null>
  resendMessage(msgId: string): Promise<boolean>
  recallMessage(msgId: string): Promise<boolean>
  /** 本机消息收藏：返回切换后的状态。 */
  toggleMessageFavorite(msgId: string): Promise<boolean>
  listMessageFavoriteIds(): Promise<string[]>
  listFavoriteMessages(): Promise<MessageView[]>
  sendNudge(peerNodeId: string, style?: NudgeStyle): Promise<NudgeResult>
  /** 在本机桌面显示纸飞机 / 墨弹特效（需开启桌面互动）。 */
  playDesktopNudge(style: NudgeStyle): Promise<boolean>
  /** 桌面特效窗口接收播放指令。 */
  onDesktopNudge(listener: (event: DesktopNudgeEvent) => void): () => void
  /** 群聊纸飞机 / 墨弹：广播给当前在线成员。 */
  sendGroupNudge(groupId: string, style: NudgeStyle): Promise<NudgeResult>
  sendPk(convId: string, game: PkGame): Promise<MessageView | null>
  /** 从私聊 PK 菜单发起双人角斗邀请（仅在线且支持 duel1 的对端）。 */
  duelInvite(peerNodeId: string): Promise<DuelCommandResult>
  /** 接受 / 拒绝收到的角斗邀请。 */
  duelRespond(matchId: string, accept: boolean): Promise<DuelCommandResult>
  /** 每回合锁定一个招式；重复点击同一招式为幂等。 */
  duelMove(matchId: string, action: DuelAction): Promise<DuelCommandResult>
  /** 主动退出 / 取消邀请；结算阶段调用会直接关闭画面。 */
  duelQuit(matchId: string): Promise<DuelCommandResult>
  /** 关闭已结束的角斗结算画面。 */
  duelClose(matchId: string): Promise<DuelCommandResult>
  /** 当前内存中的角斗会话（刷新 / 切换会话后恢复用）。 */
  getDuel(): Promise<DuelView | null>
  onDuelState(listener: (event: DuelStateEvent) => void): () => void
  forwardMessage(msgId: string, targets: ForwardTarget[]): Promise<ForwardResult>
  getSettings(): Promise<SettingsView>
  /** 保存资料（向导/设置）：资料有变自动广播刷新全网 */
  saveProfile(submit: ProfileSubmit): Promise<SettingsView>
  /** 选择并预校验单张本地静态头像源图；取消返回 null。 */
  pickAvatarSource(): Promise<AvatarSourcePick | null>
  /** 应用图片头像或切回数字头像。 */
  setProfileAvatar(choice: ProfileAvatarChoice): Promise<SettingsView>
  /** 弹系统目录选择框；取消返回 null */
  pickDirectory(): Promise<string | null>
  /** 弹文件/文件夹选择框（发送用）；取消返回 null */
  pickFiles(directory: boolean): Promise<string[] | null>
  /** 弹图片多选框；仅返回受支持图片路径，取消返回 null。 */
  pickImages(): Promise<string[] | null>
  /** 弹图片多选框并签发表情导入专用的一次性路径授权。 */
  pickStickerImages(): Promise<string[] | null>
  /** 授权用户拖拽 / 粘贴产生的本地文件路径用于一次发送。 */
  grantFilePaths(paths: string[]): Promise<string[]>
  /** 发起文件传输（对方离线直接失败，不入队——决议 #4）；返回本地文件消息 */
  offerFiles(peerNodeId: string, paths: string[]): Promise<MessageView | null>
  /** 发送方在已有私聊文件卡片上请求直接发送。 */
  directTransfer(transferId: string): Promise<boolean>
  /** 发起群聊文件传输：只投递给当前在线群成员 */
  offerGroupFiles(groupId: string, paths: string[]): Promise<MessageView | null>
  /** 接收（saveAs=true 先弹目录选择）；返回是否开始 */
  acceptTransfer(transferId: string, saveAs: boolean): Promise<boolean>
  declineTransfer(transferId: string): Promise<void>
  cancelTransfer(transferId: string): Promise<void>
  /** 完成后在文件管理器中显示 */
  revealTransfer(transferId: string): Promise<void>
  getTransfer(transferId: string): Promise<TransferView | null>
  listTransfers(limit?: number): Promise<TransferView[]>
  /** 高速传输通道：先探测当前会话对端，再走 lansend；不可用时由渲染层回退。 */
  fastState(): Promise<FastTransferState>
  fastPeers(): Promise<PeerView[]>
  fastProbe(host: string, port: number): Promise<PeerView | null>
  fastSend(peerId: string, paths: string[]): Promise<string | null>
  fastAccept(transferId: string): Promise<boolean>
  fastDecline(transferId: string): Promise<boolean>
  fastCancel(transferId: string): Promise<boolean>
  fastList(): Promise<TransferView[]>
  fastGet(transferId: string): Promise<TransferView | null>
  exportData(format: ExportFormat, options?: DataExportOptions): Promise<string | null>
  importData(): Promise<DataImportResult | null>
  /** 粘贴的图片字节 → 落本机图片缓存 → 以 purpose:image 发起传输 */
  sendImageBytes(
    peerNodeId: string,
    name: string,
    bytes: ArrayBuffer,
    tableText?: TableTextMeta
  ): Promise<MessageView | null>
  /** 磁盘上的图片文件按图片消息发送（拖拽/选择器入口） */
  offerImagePath(peerNodeId: string, path: string): Promise<MessageView | null>
  /** 群聊图片：≤10MB 按图片 offer，超限退化为普通文件 offer */
  sendGroupImageBytes(
    groupId: string,
    name: string,
    bytes: ArrayBuffer,
    tableText?: TableTextMeta
  ): Promise<MessageView | null>
  offerGroupImagePath(groupId: string, path: string): Promise<MessageView | null>
  /** 在独立图片窗口中查看，不遮挡主聊天窗口 */
  openImageViewer(transferId: string): Promise<boolean>
  /** 图片窗口按当前消息查询同一会话的前后图片。 */
  getImageViewerNavigation(transferId: string): Promise<ImageViewerNavigation | null>
  /** 独立图片窗口按图片自然尺寸适配内容区，返回初始缩放比例 */
  fitImageViewerWindow(width: number, height: number): Promise<number>
  /** 图片窗口 OCR：读取已完成图片的受限字节源，不暴露路径 */
  getImageOcrSource(transferId: string): Promise<ImageOcrSource | null>
  /** 图片窗口 OCR：读取主进程会话级缓存结果，避免重新打开图片后重复识别 */
  getImageOcrResult(transferId: string, cacheKey: string): Promise<ImageOcrResult | null>
  /** 图片窗口 OCR：保存主进程会话级缓存结果，不落库 */
  saveImageOcrResult(transferId: string, cacheKey: string, result: ImageOcrResult): Promise<boolean>
  /** 大图查看器"另存为" */
  saveImageAs(transferId: string): Promise<boolean>
  /** 查询聊天流派生缩略图是否已存在。 */
  hasImageThumbnail(transferId: string): Promise<boolean>
  /** 写入 renderer 生成的 320px WebP 派生缩略图。 */
  cacheImageThumbnail(transferId: string, bytes: ArrayBuffer): Promise<boolean>
  /** 全局搜索（防抖在渲染层做） */
  search(query: string): Promise<SearchResult>
  /** 当前会话历史搜索：关键词 + 图片/文件/日期筛选 */
  searchMessages(options: ConversationSearchOptions): Promise<ConversationMessageHit[]>
  /** 搜索跳转：取目标 seq 前后窗口（按时间升序），用于会话内定位 */
  getMessageContext(convId: string, seq: number): Promise<MessageView[]>
  /** 按消息 ID 查询所在会话与 seq，供 jumpToMessage 跳转使用 */
  getMessageById(msgId: string): Promise<MessageView | null>
  /** 应用级设置（通知/手动节点/扫描网段） */
  saveAppSettings(patch: AppSettingsPatch): Promise<SettingsView>
  /** 远程电脑：读取内置被控端 MCP 服务状态（含 Token，仅本地渲染层可见） */
  getRemotePcStatus(): Promise<RemotePcStatus>
  /** 远程电脑：保存配置并按 enabled 启动/停止服务 */
  saveRemotePcSettings(config: RemotePcConfig): Promise<RemotePcSaveResult>
  /** 远程电脑：生成新的 64 位十六进制 Token（需保存后生效） */
  newRemotePcToken(): Promise<string>
  /** 远程电脑：复制给控制端 AI 的 mcpServers 配置（含 Token） */
  copyRemotePcConfig(): Promise<RemotePcCopyResult>
  /** 远程电脑：打开桌面接入信息文件 */
  openRemotePcInfo(): Promise<boolean>
  /** 校验 6 位锁屏密码；连续失败会返回冷却时间。 */
  verifyLockPin(pin: string): Promise<LockVerifyResult>
  /** 设置 / 修改 6 位锁屏密码（主进程只保存 scrypt 哈希）。 */
  setLockPin(pin: string): Promise<SettingsView>
  /** 开启 / 关闭锁屏；未设置密码时开启会被拒绝。 */
  setLockEnabled(enabled: boolean): Promise<SettingsView>
  /** 立即锁定主窗；未启用锁屏时返回 false。 */
  lockNow(): Promise<boolean>
  /** 本机人脸解锁状态；只保存特征，不保存照片。 */
  getFaceStatus(): Promise<FaceStatusView>
  enrollFace(descriptors: number[][]): Promise<FaceStatusView>
  verifyFace(descriptor: number[]): Promise<FaceVerifyResult>
  removeFace(): Promise<FaceStatusView>
  onLockRequested(listener: (event: LockRequestedEvent) => void): () => void
  /** 我的文件柜：选共享根（打开目录选择器并校验）；clear=true 表示清除共享根 */
  setShareRoot(clear?: boolean): Promise<ShareRootPickResult>
  /** 我的文件柜：切换默认权限档 */
  setShareMode(mode: ShareMode): Promise<SettingsView>
  /** 我的文件柜：在系统文件管理器中打开共享根 */
  revealShareRoot(): Promise<boolean>
  /** 按联系人例外列表（含显示名与在线状态） */
  listShareGrants(): Promise<ShareGrantView[]>
  /** 写入例外；mode 传 null 表示恢复"跟随默认档" */
  setShareGrant(nodeId: string, mode: ShareMode | null): Promise<ShareGrantView[]>
  /** 浏览对方文件柜的一页；翻页须原样带回上次的 snapshotId */
  browseShare(
    peerId: string,
    path: string,
    offset: number,
    snapshotId?: string
  ): Promise<ShareBrowseResult>
  /** 下载对方文件柜里的若干条目；saveAs=true 时先弹目录选择器 */
  downloadShare(peerId: string, paths: string[], saveAs?: boolean): Promise<ShareDownloadResult>
  /**
   * 上传到对方文件柜。localPaths 省略时先弹选择器（directory=true 选文件夹）；
   * 传入拖拽得到的本地路径时须先经 grantFilePaths 授权。
   */
  uploadShare(
    peerId: string,
    localPaths?: string[],
    directory?: boolean
  ): Promise<ShareUploadResult>
  /** 「最近有人放进来」（决议 #283）：最近若干条别人上传到我文件柜的记录，新的在前 */
  listRecentShareUploads(limit?: number): Promise<ShareRecentUploadView[]>
  /** 手动添加节点（"ip" 或 "ip:port"）：持久化 + 立即探测 */
  addManualPeer(addr: string): Promise<boolean>
  /** 扫描一个 CIDR 网段；返回探测地址数，非法网段返回 -1 */
  scanRange(cidr: string): Promise<number>
  /** 按行校验并添加 CIDR；保留已有列表，不立即扫描。 */
  importScanRanges(input: string): Promise<ScanRangeImportResult>
  /** 扫描所有已保存 CIDR 网段；运行中重复调用返回当前进度 */
  scanAllRanges(): Promise<ScanProgressView>
  /** 设置联系人本地备注（空串=清除） */
  setPeerRemark(nodeId: string, remark: string): Promise<void>
  /** 打开设置窗口 */
  openSettings(): Promise<void>
  /** 打开内嵌掼蛋游戏窗口 */
  openGuandan(): Promise<void>
  /** 打开文件柜窗口（决议 #283）；带 peerId 时直接定位到该同事的柜子 */
  openCabinet(peerId?: string): Promise<void>
  /** 建讨论组（自动含自己，≥2 人）；adminPassword/adminHint 可空；返回 null 表示参数不足 */
  createGroup(
    name: string,
    memberIds: string[],
    adminPassword?: string,
    adminHint?: string
  ): Promise<GroupView | null>
  /** 改名/邀请/移出/任免管理员/头像元数据；主进程按单操作权限矩阵校验 */
  updateGroup(groupId: string, patch: GroupPatch): Promise<GroupView | null>
  /** 应用裁剪后的群头像；bytes=null 恢复默认。 */
  setGroupAvatar(
    groupId: string,
    bytes: ArrayBuffer | null,
    adminPassword?: string
  ): Promise<GroupView | null>
  leaveGroup(groupId: string): Promise<void>
  getGroup(groupId: string): Promise<GroupView | null>
  listGroups(): Promise<GroupView[]>
  sendGroupText(groupId: string, text: string, mentions?: string[], replyTo?: string): Promise<MessageView | null>
  /** 触发截图（等价全局快捷键） */
  startCapture(): Promise<void>
  /** 截图窗：桌面位图已解码并完成首帧布局 */
  captureReady(): Promise<void>
  /** 截图框选完成：写剪贴板；send=true 时同时回推主窗发送到当前会话 */
  captureDone(bytes: ArrayBuffer, send: boolean): Promise<void>
  /** 写系统图片剪贴板；表情 / 图片消息复制用 */
  writeImageToClipboard(bytes: ArrayBuffer): Promise<boolean>
  /** 读系统图片剪贴板 PNG；输入框 Command+V 兜底用 */
  readImageFromClipboard(): Promise<ArrayBuffer | null>
  /** 读取通过像素门禁的原始字节与元数据（缩略图 / 复制 / 收藏使用）。 */
  fetchStickerSource(transferId: string): Promise<ImageSourceBytes | null>
  /** 读取刚由用户选择且持有一次性授权的本地表情源图。 */
  fetchStickerImportSource(path: string): Promise<ImageSourceBytes | null>
  /** 保存收藏（bytes 已经渲染层压缩）；返回新表情 */
  addSticker(bytes: ArrayBuffer, ext: string, w: number, h: number): Promise<StickerView | null>
  listStickers(): Promise<StickerView[]>
  removeSticker(id: string): Promise<void>
  reorderStickers(ids: string[]): Promise<StickerView[]>
  /** 发送收藏的表情到单聊节点或群聊。 */
  sendSticker(targetId: string, stickerId: string, isGroup: boolean): Promise<MessageView | null>
  /** 订阅通讯录变化；返回退订函数 */
  onPeersUpdated(listener: (peers: PeerView[]) => void): () => void
  onMsgNew(listener: (msg: MessageView) => void): () => void
  onMsgUpdated(listener: (msg: MessageView) => void): () => void
  onMsgStatus(listener: (event: MsgStatusEvent) => void): () => void
  onNudgeReceived(listener: (event: NudgeEvent) => void): () => void
  onConvsUpdated(listener: (convs: ConversationView[]) => void): () => void
  onTransferUpdated(listener: (transfer: TransferView) => void): () => void
  onTransferSendBlocked(listener: (state: { available: boolean; port: number }) => void): () => void
  onNetState(listener: (state: NetState) => void): () => void
  onGroupUpdated(listener: (group: GroupView) => void): () => void
  /** 截图窗：接收本地 PNG 字节 */
  onCaptureInit(listener: (pngBytes: ArrayBuffer) => void): () => void
  /** 主窗：截图选择"发送"后的字节流 */
  onCaptured(listener: (bytes: ArrayBuffer) => void): () => void
  /** 主窗：截图未能启动时显示可见反馈。 */
  onCaptureFailed(listener: (notice: CaptureFailureNotice) => void): () => void
  /** 点通知/托盘后主进程要求打开某会话 */
  onOpenConv(listener: (convId: string) => void): () => void
  /** 设置变更后同步主窗/设置窗外观 */
  onSettingsUpdated(listener: (settings: SettingsView) => void): () => void
  onAvatarReady(listener: (hash: string) => void): () => void
  /** Windows / Linux 设置模态窗开关状态；主窗用来控制遮罩与交互层级 */
  onSettingsWindowState(listener: (open: boolean) => void): () => void
  /** 文件柜窗口：已开着时被要求切到某位同事的柜子（决议 #283） */
  onCabinetFocusPeer(listener: (peerId: string) => void): () => void
  /** 主窗首次显示或从托盘/最小化恢复 */
  onMainWindowShown(listener: (event: MainWindowShownEvent) => void): () => void
  /** 主界面全局网段刷新进度 */
  onScanProgress(listener: (progress: ScanProgressView) => void): () => void
  /** 主窗 Command/Ctrl+V 图片剪贴板兜底 */
  onClipboardPasteImage(listener: () => void): () => void
  /** 沉浸式无标题栏（决议 #49）：最小化当前窗口 */
  minimizeWindow(): Promise<void>
  /** 最大化/还原当前窗口；返回切换后是否处于最大化 */
  toggleMaximizeWindow(): Promise<boolean>
  isWindowMaximized(): Promise<boolean>
  /** 当前窗口最大化状态变化（自绘按钮切图标用） */
  onWinMaximizeChanged(listener: (maximized: boolean) => void): () => void
  /** 关闭当前窗口（决议 #59）：走主进程标准 close 流程，主窗会被拦截进托盘 */
  closeWindow(): Promise<void>
  /** 仅主窗口可调用；托盘不可用时最小化，保留恢复入口。 */
  hideMainWindow(): Promise<void>
  /** Linux JS 拖拽（决议 #52）：按住拖拽带时主进程跟随光标移窗 */
  beginWindowDrag(): Promise<void>
  endWindowDrag(): Promise<void>

  // ——— ACP Agent（本机 CLI，独立于群聊/peers） ———
  listAgents(): Promise<AgentView[]>
  updateAgentProfile(input: AgentProfileUpdate): Promise<AgentResult<AgentView>>
  /** 探测某个 Agent 支持的模型清单（临时 ACP 会话，完成后立即关闭） */
  listAgentModels(agentId: string): Promise<AgentResult<AgentModelList>>
  /** 扫描 PATH 与 Windows 常见安装目录，并把结果落库 */
  scanAgents(): Promise<AgentResult<AgentScanResult>>
  /** 手动指定可执行文件绝对路径（.exe/.cmd/.bat） */
  probeAgent(path: string): Promise<AgentProbeResult>
  /** 弹文件选择框挑可执行文件；取消返回 null */
  pickAgentCommand(): Promise<string | null>
  /** 弹目录选择框作为会话 cwd；取消返回 null */
  pickAgentCwd(): Promise<string | null>
  listAgentSessions(): Promise<AgentSessionView[]>
  newAgentSession(agentId: string, cwd?: string): Promise<AgentResult<AgentSessionView>>
  sendAgentPrompt(sessionId: string, text: string): Promise<AgentResult<AgentRunResult>>
  cancelAgent(sessionId: string): Promise<void>
  closeAgentSession(sessionId: string): Promise<void>
  respondAgentPermission(requestId: string, decision: AgentPermissionDecision): Promise<AgentResult<null>>
  listAgentAudit(limit?: number): Promise<AgentAuditView[]>
  onAgentUpdate(listener: (event: AgentUpdateEvent) => void): () => void
  onAgentStatus(listener: (event: AgentStatusEvent) => void): () => void
  onAgentPermissionRequest(listener: (request: AgentPermissionRequestView) => void): () => void
  onAgentPermissionResolved(listener: (event: AgentPermissionResolvedEvent) => void): () => void
  onAgentExit(listener: (event: AgentExitEvent) => void): () => void
  onAgentError(listener: (event: AgentErrorEvent) => void): () => void

  // ——— 小树林论坛 ———
  forumList(input: ForumListInput): Promise<ForumPostSummaryView[]>
  forumGet(postId: string, replyCursor?: number): Promise<ForumPostView | null>
  forumCreate(input: ForumCreateInput): Promise<ForumResult<ForumPostView>>
  forumReply(postId: string, input: ForumReplyInput): Promise<ForumResult<ForumPostView>>
  forumEdit(kind: 'post' | 'reply', id: string, body: string, title?: string): Promise<ForumResult<null>>
  forumRemove(kind: 'post' | 'reply', id: string): Promise<ForumResult<null>>
  forumReact(kind: 'post' | 'reply', id: string, emoji: ForumEmoji | null): Promise<ForumResult<null>>
  forumHide(postId: string, hidden: boolean): Promise<void>
  forumBlock(authorKey: string, blocked: boolean): Promise<void>
  forumBlocks(): Promise<string[]>
  forumMarkRead(postId: string): Promise<void>
  forumView(postId: string): Promise<number>
  forumSearch(query: string): Promise<ForumSearchHit[]>
  forumUnread(): Promise<number>
  forumPickMedia(): Promise<ForumMediaPick[] | null>
  forumAttachMedia(attachmentId: string): Promise<ForumResult<null>>
  onForumChanged(listener: () => void): () => void

  // ——— Pi 编程（独立于 ACP Agent） ———
  pickPiProject(): Promise<string | null>
  pickPiFiles(): Promise<string[] | null>
  pickPiImages(): Promise<PiImageAttachment[] | null>
  startPi(input: PiStartInput): Promise<PiStartResult>
  stopPi(): Promise<void>
  promptPi(text: string, images?: PiImageAttachment[]): Promise<PiStartResult | { ok: true; state: null }>
  followUpPi(text: string, mode: 'steer' | 'followUp', images?: PiImageAttachment[]): Promise<PiStartResult>
  abortPi(): Promise<boolean>
  getPiState(): Promise<PiStateView | null>
  listPiSessions(): Promise<PiSessionView[]>
  newPiSession(): Promise<PiStartResult>
  switchPiSession(file: string): Promise<PiStartResult>
  setPiModel(provider: string, modelId: string): Promise<PiStartResult>
  setPiThinking(level: string): Promise<PiStartResult>
  listMagpieModels(baseUrl: string, apiKey: string): Promise<PiModelView[]>
  scanPiConfigs(): Promise<PiConfigSuggestion[]>
  getPiRuntimeStatus(): Promise<PiRuntimeStatus>
  installPiRuntime(): Promise<{ ok: boolean; error?: string; status: PiRuntimeStatus }>
  externalSyncSend(platform: 'wechat' | 'dingtalk', nickname: string, text: string): Promise<ExternalSyncResult>
  onPiEvent(listener: (event: PiEvent) => void): () => void

  listAgentTasks(limit?: number): Promise<AgentTaskView[]>
  createAgentTask(input: AgentTaskCreateInput): Promise<AgentResult<AgentTaskView>>
  getAgentTask(taskId: string): Promise<AgentTaskDetailView | null>
  chatAgentTask(taskId: string, text: string): Promise<AgentResult<AgentTaskEventView>>
  startAgentTask(taskId: string): Promise<AgentResult<AgentTaskView>>
  approveAgentTaskPlan(taskId: string): Promise<AgentResult<AgentTaskView>>
  pauseAgentTask(taskId: string): Promise<AgentResult<AgentTaskView>>
  resumeAgentTask(taskId: string): Promise<AgentResult<AgentTaskView>>
  cancelAgentTask(taskId: string): Promise<AgentResult<AgentTaskView>>
  listAgentTaskEvents(taskId: string, limit?: number): Promise<AgentTaskEventView[]>
  getAgentTaskDiff(taskId: string): Promise<AgentResult<AgentTaskDiffView>>
  applyAgentTask(taskId: string): Promise<AgentResult<null>>
  removeAgentTaskWorktree(taskId: string): Promise<AgentResult<null>>
  respondAgentTaskPermission(
    taskId: string,
    requestId: string,
    decision: AgentPermissionDecision
  ): Promise<AgentResult<null>>
  onAgentTaskUpdated(listener: (task: AgentTaskView) => void): () => void
  onAgentTaskEvent(listener: (event: AgentTaskEventView) => void): () => void
  onAgentTaskPermissionRequest(
    listener: (event: AgentTaskPermissionRequestEvent) => void
  ): () => void
  onAgentTaskPermissionResolved(
    listener: (event: AgentTaskPermissionResolvedEvent) => void
  ): () => void
  onAgentTaskError(listener: (event: AgentTaskErrorEvent) => void): () => void

  // ——— 个人/共享任务记录（独立导航页） ———
  listWorkTaskProjects(): Promise<WorkTaskProjectView[]>
  listWorkTasks(filter?: WorkTaskFilter): Promise<WorkTaskView[]>
  createWorkTask(input: WorkTaskCreateInput): Promise<WorkTaskResult<WorkTaskView>>
  updateWorkTask(taskId: string, patch: WorkTaskPatch): Promise<WorkTaskResult<WorkTaskView>>
  deleteWorkTask(taskId: string): Promise<WorkTaskResult<null>>
  shareWorkTask(taskId: string, peerIds: string[]): Promise<WorkTaskResult<WorkTaskView>>
  unshareWorkTask(taskId: string, peerId: string): Promise<WorkTaskResult<WorkTaskView>>
  /** owner：指派给同事；peerId=null 取消指派。 */
  assignWorkTask(taskId: string, peerId: string | null): Promise<WorkTaskResult<WorkTaskView>>
  /** assignee：接受/拒绝指派。 */
  respondWorkTaskAssignment(taskId: string, accept: boolean): Promise<WorkTaskResult<null>>
  /** assignee：更新被指派任务的状态。 */
  setAssignedWorkTaskStatus(taskId: string, status: WorkTaskStatus): Promise<WorkTaskResult<null>>
  createWorkTaskProject(name: string): Promise<WorkTaskResult<WorkTaskProjectView>>
  renameWorkTaskProject(projectId: string, name: string): Promise<WorkTaskResult<WorkTaskProjectView>>
  deleteWorkTaskProject(projectId: string): Promise<WorkTaskResult<null>>
  onWorkTaskUpdated(listener: (task: WorkTaskView) => void): () => void
  getWorkTaskBadge(): Promise<WorkTaskBadgeEvent>
  onWorkTaskBadge(listener: (badge: WorkTaskBadgeEvent) => void): () => void
  onOpenTasks(listener: () => void): () => void
}

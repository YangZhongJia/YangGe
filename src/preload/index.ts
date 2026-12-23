import { contextBridge, ipcRenderer } from 'electron'
import {
  IpcChannels,
  IpcEvents,
  type AgentAuditView,
  type AgentErrorEvent,
  type AgentExitEvent,
  type AgentPermissionDecision,
  type AgentPermissionRequestView,
  type AgentPermissionResolvedEvent,
  type AgentModelList,
  type AgentProfileUpdate,
  type AgentProbeResult,
  type AgentResult,
  type AgentRunResult,
  type AgentScanResult,
  type AgentSessionView,
  type AgentStatusEvent,
  type AgentTaskCreateInput,
  type AgentTaskDetailView,
  type AgentTaskDiffView,
  type AgentTaskErrorEvent,
  type AgentTaskEventView,
  type AgentTaskPermissionRequestEvent,
  type AgentTaskPermissionResolvedEvent,
  type AgentTaskView,
  type AgentUpdateEvent,
  type AgentView,
  type AppInfo,
  type AppSettingsPatch,
  type AvatarSourcePick,
  type ConversationMessageHit,
  type ConversationSearchOptions,
  type ConversationView,
  type CaptureFailureNotice,
  type DataExportOptions,
  type DataImportResult,
  type DesktopNudgeEvent,
  type ExportFormat,
  type FastTransferState,
  type ForwardResult,
  type ForwardTarget,
  type GroupPatch,
  type GroupView,
  type ImageOcrResult,
  type ImageOcrSource,
  type ImageSourceBytes,
  type LockRequestedEvent,
  type LockVerifyResult,
  type FaceStatusView,
  type FaceVerifyResult,
  type ImageViewerNavigation,
  type MessageView,
  type MsgStatusEvent,
  type MainWindowShownEvent,
  type NetState,
  type NudgeEvent,
  type NudgeResult,
  type PantryApi,
  type PeerCleanupCandidate,
  type PeerView,
  type ProfileSubmit,
  type ProfileAvatarChoice,
  type SearchResult,
  type ScanProgressView,
  type ScanRangeImportResult,
  type ForumCreateInput,
  type ForumEmoji,
  type ForumListInput,
  type ForumMediaPick,
  type ForumPostSummaryView,
  type ForumPostView,
  type ForumReplyInput,
  type ForumResult,
  type ForumSearchHit,
  type PiEvent,
  type PiImageAttachment,
  type PiModelView,
  type PiConfigSuggestion,
  type PiRuntimeStatus,
  type PiSessionView,
  type ExternalSyncResult,
  type PiStartInput,
  type PiStartResult,
  type PiStateView,
  type SettingsView,
  type ShareBrowseResult,
  type ShareDownloadResult,
  type ShareGrantView,
  type ShareRecentUploadView,
  type ShareRootPickResult,
  type ShareUploadResult,
  type StickerView,
  type TableTextMeta,
  type TransferView,
  type TypingEvent,
  type ClipboardSendResult,
  type PolishMode,
  type PolishResult,
  type ReminderInput,
  type SharePackageResult,
  type SummarizeResult,
  type UpdateAvailability,
  type UpdatePackageReady,
  type WorkTaskBadgeEvent,
  type WorkTaskCreateInput,
  type WorkTaskFilter,
  type WorkTaskPatch,
  type WorkTaskProjectView,
  type WorkTaskResult,
  type WorkTaskStatus,
  type WorkTaskView
} from '../shared/ipc'
import type { RemotePcConfig, RemotePcCopyResult, RemotePcSaveResult, RemotePcStatus } from '../shared/remote-pc'
import type { NudgeStyle, ShareMode } from '../shared/protocol'
import type { DuelAction, DuelCommandResult, DuelStateEvent, DuelView } from '../shared/duel'
import { createCaptureInitReplay } from './capture-init-replay'

function subscribe<T>(channel: string, listener: (data: T) => void): () => void {
  const wrapped = (_event: unknown, data: T): void => listener(data)
  ipcRenderer.on(channel, wrapped)
  return () => ipcRenderer.removeListener(channel, wrapped)
}

// preload 早于 renderer 动态入口执行，先缓存截图初始化，避免 CaptureApp 晚订阅丢事件（决议 #218）。
const captureInitReplay = createCaptureInitReplay()
ipcRenderer.on(IpcEvents.captureInit, (_event, pngBytes: ArrayBuffer) => {
  captureInitReplay.publish(pngBytes)
})

// 首次 ready-to-show 的窗口事件可能早于 App 订阅，缓存最后一条；订阅时补发一次。
const mainWindowShownListeners = new Set<(event: MainWindowShownEvent) => void>()
let pendingMainWindowShown: MainWindowShownEvent | null = null
ipcRenderer.on(IpcEvents.mainWindowShown, (_event, payload: MainWindowShownEvent) => {
  if (mainWindowShownListeners.size === 0) {
    pendingMainWindowShown = payload
    return
  }
  for (const listener of mainWindowShownListeners) listener(payload)
})
function subscribeMainWindowShown(listener: (event: MainWindowShownEvent) => void): () => void {
  mainWindowShownListeners.add(listener)
  if (pendingMainWindowShown) {
    const pending = pendingMainWindowShown
    pendingMainWindowShown = null
    queueMicrotask(() => {
      if (mainWindowShownListeners.has(listener)) listener(pending)
    })
  }
  return () => mainWindowShownListeners.delete(listener)
}

// 渲染进程一切能力的唯一入口（tech-design §2 安全基线：sandbox + contextBridge）
const api: PantryApi = {
  requestScreen: (peerId, focusOnly = false) => ipcRenderer.invoke(IpcChannels.screenRequest, peerId, focusOnly),
  offerScreen: peerId => ipcRenderer.invoke(IpcChannels.screenOffer, peerId),
  respondScreenOffer: (id, accepted) => ipcRenderer.invoke(IpcChannels.screenOfferRespond, id, accepted),
  getScreenSources: id => ipcRenderer.invoke(IpcChannels.screenSources, id),
  respondScreen: (id, accepted, source) => ipcRenderer.invoke(IpcChannels.screenRespond, id, accepted, source),
  screenReady: id => ipcRenderer.invoke(IpcChannels.screenReady, id),
  failScreen: (id, reason) => ipcRenderer.invoke(IpcChannels.screenFail, id, reason),
  stopScreen: id => ipcRenderer.invoke(IpcChannels.screenStop, id),
  getScreenState: () => ipcRenderer.invoke(IpcChannels.screenState),
  getScreenAvailability: () => ipcRenderer.invoke(IpcChannels.screenAvailability),
  sendScreenFrame: (id, seq, bytes) => ipcRenderer.invoke(IpcChannels.screenFrame, id, seq, bytes),
  consumeScreenFrame: (id, seq) => ipcRenderer.invoke(IpcChannels.screenConsumed, id, seq),
  setScreenMode: (id, mode) => ipcRenderer.invoke(IpcChannels.screenMode, id, mode),
  sendScreenMark: (id, mark) => ipcRenderer.invoke(IpcChannels.screenMark, id, mark),
  sendScreenCursor: (id, mark) => ipcRenderer.invoke(IpcChannels.screenCursor, id, mark),
  clearScreenMarks: id => ipcRenderer.invoke(IpcChannels.screenClear, id),
  setScreenWhiteboard: (id, open) => ipcRenderer.invoke(IpcChannels.screenWhiteboard, id, open),
  listRecordingSources: () => ipcRenderer.invoke(IpcChannels.recordSources),
  startRecording: label => ipcRenderer.invoke(IpcChannels.recordStart, label),
  appendRecordingChunk: (id, bytes) => ipcRenderer.invoke(IpcChannels.recordChunk, id, bytes),
  finishRecording: id => ipcRenderer.invoke(IpcChannels.recordFinish, id),
  listRecordings: () => ipcRenderer.invoke(IpcChannels.recordList),
  openRecording: path => ipcRenderer.invoke(IpcChannels.recordOpen, path),
  revealRecording: path => ipcRenderer.invoke(IpcChannels.recordReveal, path),
  deleteRecording: path => ipcRenderer.invoke(IpcChannels.recordDelete, path),
  onScreenState: listener => subscribe(IpcEvents.screenState, listener),
  onScreenSample: listener => subscribe(IpcEvents.screenSample, listener),
  onScreenImage: listener => subscribe(IpcEvents.screenImage, listener),
  onScreenAnnotation: listener => subscribe(IpcEvents.screenAnnotation, listener),
  onScreenCursorMark: listener => subscribe(IpcEvents.screenCursor, listener),
  onScreenCleared: listener => subscribe(IpcEvents.screenCleared, listener),
  exportDiagnostics: includeNetwork => ipcRenderer.invoke(IpcChannels.diagnosticsExport, includeNetwork),
  copyDiagnosticEnvironment: () => ipcRenderer.invoke(IpcChannels.diagnosticsCopy),
  revealDiagnostics: () => ipcRenderer.invoke(IpcChannels.diagnosticsReveal),
  reportDiagnosticError: (kind, name, line, column) => ipcRenderer.send(IpcChannels.diagnosticsError, kind, name, line, column),
  getAppInfo: (): Promise<AppInfo> => ipcRenderer.invoke(IpcChannels.appInfo),
  openUrl: (url: string): Promise<boolean> => ipcRenderer.invoke(IpcChannels.appOpenUrl, url),
  getNetState: (): Promise<NetState> => ipcRenderer.invoke(IpcChannels.netState),
  reportImageDecodeFailure: (transferId) => ipcRenderer.invoke(IpcChannels.transferImageFailed, transferId),
  getPeers: (): Promise<PeerView[]> => ipcRenderer.invoke(IpcChannels.peersList),
  getPeerCleanupCandidates: (): Promise<PeerCleanupCandidate[]> =>
    ipcRenderer.invoke(IpcChannels.peersCleanupCandidates),
  cleanupPeers: (nodeIds: string[]): Promise<number> =>
    ipcRenderer.invoke(IpcChannels.peersCleanup, [...nodeIds]),
  checkUpdate: (): Promise<UpdateAvailability | null> => ipcRenderer.invoke(IpcChannels.updateCheck),
  requestUpdate: (): Promise<boolean> => ipcRenderer.invoke(IpcChannels.updateRequest),
  installUpdate: (): Promise<boolean> => ipcRenderer.invoke(IpcChannels.updateInstall),
  sendTyping: (peerNodeId: string): void => {
    if (typeof peerNodeId === 'string' && peerNodeId.length > 0 && peerNodeId.length <= 64) {
      ipcRenderer.send(IpcChannels.typingSend, peerNodeId)
    }
  },
  sendClipboard: (peerNodeId: string): Promise<ClipboardSendResult> =>
    ipcRenderer.invoke(IpcChannels.clipboardSend, peerNodeId),
  summarizeGroup: (convId: string): Promise<SummarizeResult> =>
    ipcRenderer.invoke(IpcChannels.aiSummarize, convId),
  sharePackageTo: (peerNodeId: string): Promise<SharePackageResult> =>
    ipcRenderer.invoke(IpcChannels.appSharePackage, peerNodeId),
  copyReleaseLink: (): Promise<void> => ipcRenderer.invoke(IpcChannels.appShareCopyLink),
  polishText: (text: string, mode: PolishMode): Promise<PolishResult> =>
    ipcRenderer.invoke(IpcChannels.aiPolish, { text, mode }),
  addReminder: (input: ReminderInput): Promise<{ ok: true }> =>
    ipcRenderer.invoke(IpcChannels.reminderAdd, input),
  probePeer: (nodeId: string): Promise<boolean> =>
    ipcRenderer.invoke(IpcChannels.peersProbe, nodeId),
  listConversations: (): Promise<ConversationView[]> => ipcRenderer.invoke(IpcChannels.convList),
  openConversation: (peerNodeId: string): Promise<ConversationView | null> =>
    ipcRenderer.invoke(IpcChannels.convOpen, peerNodeId),
  markRead: (convId: string): Promise<void> => ipcRenderer.invoke(IpcChannels.convMarkRead, convId),
  pinConversation: (convId: string, pinned: boolean): Promise<void> =>
    ipcRenderer.invoke(IpcChannels.convPin, convId, pinned),
  muteConversation: (convId: string, muted: boolean): Promise<void> =>
    ipcRenderer.invoke(IpcChannels.convMute, convId, muted),
  removeConversation: (convId: string): Promise<void> =>
    ipcRenderer.invoke(IpcChannels.convRemove, convId),
  pageMessages: (convId: string, beforeSeq: number | null, limit?: number): Promise<MessageView[]> =>
    ipcRenderer.invoke(IpcChannels.msgPage, convId, beforeSeq, limit),
  sendText: (peerNodeId: string, text: string): Promise<MessageView | null> =>
    ipcRenderer.invoke(IpcChannels.msgSend, peerNodeId, text),
  resendMessage: (msgId: string): Promise<boolean> =>
    ipcRenderer.invoke(IpcChannels.msgResend, msgId),
  recallMessage: (msgId: string): Promise<boolean> =>
    ipcRenderer.invoke(IpcChannels.msgRecall, msgId),
  toggleMessageFavorite: (msgId: string): Promise<boolean> =>
    ipcRenderer.invoke(IpcChannels.msgFavoriteToggle, msgId),
  listMessageFavoriteIds: (): Promise<string[]> =>
    ipcRenderer.invoke(IpcChannels.msgFavoriteIds),
  listFavoriteMessages: (): Promise<MessageView[]> =>
    ipcRenderer.invoke(IpcChannels.msgFavoriteList),
  sendNudge: (peerNodeId: string, style?: NudgeStyle): Promise<NudgeResult> =>
    ipcRenderer.invoke(IpcChannels.msgNudge, peerNodeId, style),
  sendGroupNudge: (groupId: string, style: NudgeStyle): Promise<NudgeResult> =>
    ipcRenderer.invoke(IpcChannels.groupNudge, groupId, style),
  playDesktopNudge: (style: NudgeStyle): Promise<boolean> =>
    ipcRenderer.invoke(IpcChannels.desktopNudgeShow, style),
  onDesktopNudge: (listener: (event: DesktopNudgeEvent) => void): (() => void) =>
    subscribe<DesktopNudgeEvent>(IpcEvents.desktopNudge, listener),
  sendPk: (convId, game) => ipcRenderer.invoke(IpcChannels.msgPk, convId, game),
  duelInvite: (peerNodeId: string): Promise<DuelCommandResult> =>
    ipcRenderer.invoke(IpcChannels.duelInvite, peerNodeId),
  duelRespond: (matchId: string, accept: boolean): Promise<DuelCommandResult> =>
    ipcRenderer.invoke(IpcChannels.duelRespond, matchId, accept),
  duelMove: (matchId: string, action: DuelAction): Promise<DuelCommandResult> =>
    ipcRenderer.invoke(IpcChannels.duelMove, matchId, action),
  duelQuit: (matchId: string): Promise<DuelCommandResult> =>
    ipcRenderer.invoke(IpcChannels.duelQuit, matchId),
  duelClose: (matchId: string): Promise<DuelCommandResult> =>
    ipcRenderer.invoke(IpcChannels.duelClose, matchId),
  getDuel: (): Promise<DuelView | null> => ipcRenderer.invoke(IpcChannels.duelGet),
  onDuelState: (listener) => subscribe<DuelStateEvent>(IpcEvents.duelState, listener),
  forwardMessage: (msgId: string, targets: ForwardTarget[]): Promise<ForwardResult> =>
    ipcRenderer.invoke(IpcChannels.msgForward, msgId, targets),
  getSettings: (): Promise<SettingsView> => ipcRenderer.invoke(IpcChannels.settingsGet),
  saveProfile: (submit: ProfileSubmit): Promise<SettingsView> =>
    ipcRenderer.invoke(IpcChannels.settingsSaveProfile, submit),
  pickAvatarSource: (): Promise<AvatarSourcePick | null> =>
    ipcRenderer.invoke(IpcChannels.avatarPickSource),
  setProfileAvatar: (choice: ProfileAvatarChoice): Promise<SettingsView> =>
    ipcRenderer.invoke(IpcChannels.profileSetAvatar, choice),
  pickDirectory: (): Promise<string | null> => ipcRenderer.invoke(IpcChannels.settingsPickDir),
  pickFiles: (directory: boolean): Promise<string[] | null> =>
    ipcRenderer.invoke(IpcChannels.filePick, directory),
  pickImages: (): Promise<string[] | null> => ipcRenderer.invoke(IpcChannels.imgPick),
  pickStickerImages: (): Promise<string[] | null> =>
    ipcRenderer.invoke(IpcChannels.imgPick, 'sticker'),
  grantFilePaths: (paths: string[]): Promise<string[]> =>
    ipcRenderer.invoke(IpcChannels.fileGrantPaths, paths),
  offerFiles: (peerNodeId: string, paths: string[]): Promise<MessageView | null> =>
    ipcRenderer.invoke(IpcChannels.fileOffer, peerNodeId, paths),
  directTransfer: (transferId: string): Promise<boolean> =>
    ipcRenderer.invoke(IpcChannels.fileDirect, transferId),
  offerGroupFiles: (groupId: string, paths: string[]): Promise<MessageView | null> =>
    ipcRenderer.invoke(IpcChannels.groupFileOffer, groupId, paths),
  acceptTransfer: (transferId: string, saveAs: boolean): Promise<boolean> =>
    ipcRenderer.invoke(IpcChannels.fileAccept, transferId, saveAs),
  declineTransfer: (transferId: string): Promise<void> =>
    ipcRenderer.invoke(IpcChannels.fileDecline, transferId),
  cancelTransfer: (transferId: string): Promise<void> =>
    ipcRenderer.invoke(IpcChannels.fileCancel, transferId),
  revealTransfer: (transferId: string): Promise<void> =>
    ipcRenderer.invoke(IpcChannels.fileReveal, transferId),
  getTransfer: (transferId: string): Promise<TransferView | null> =>
    ipcRenderer.invoke(IpcChannels.transferGet, transferId),
  listTransfers: (limit?: number): Promise<TransferView[]> =>
    ipcRenderer.invoke(IpcChannels.transferList, limit),
  fastState: (): Promise<FastTransferState> => ipcRenderer.invoke(IpcChannels.fastState),
  fastPeers: (): Promise<PeerView[]> => ipcRenderer.invoke(IpcChannels.fastPeers),
  fastProbe: (host: string, port: number): Promise<PeerView | null> =>
    ipcRenderer.invoke(IpcChannels.fastProbe, host, port),
  fastSend: (peerId: string, paths: string[]): Promise<string | null> =>
    ipcRenderer.invoke(IpcChannels.fastSend, peerId, paths),
  fastAccept: (transferId: string): Promise<boolean> =>
    ipcRenderer.invoke(IpcChannels.fastAccept, transferId),
  fastDecline: (transferId: string): Promise<boolean> =>
    ipcRenderer.invoke(IpcChannels.fastDecline, transferId),
  fastCancel: (transferId: string): Promise<boolean> =>
    ipcRenderer.invoke(IpcChannels.fastCancel, transferId),
  fastList: (): Promise<TransferView[]> => ipcRenderer.invoke(IpcChannels.fastList),
  fastGet: (transferId: string): Promise<TransferView | null> =>
    ipcRenderer.invoke(IpcChannels.fastGet, transferId),
  exportData: (format: ExportFormat, options?: DataExportOptions): Promise<string | null> =>
    ipcRenderer.invoke(IpcChannels.dataExport, format, options),
  importData: (): Promise<DataImportResult | null> => ipcRenderer.invoke(IpcChannels.dataImport),
  sendImageBytes: (
    peerNodeId: string,
    name: string,
    bytes: ArrayBuffer,
    tableText?: TableTextMeta
  ): Promise<MessageView | null> =>
    ipcRenderer.invoke(IpcChannels.imgSendBytes, peerNodeId, name, bytes, tableText),
  offerImagePath: (peerNodeId: string, path: string): Promise<MessageView | null> =>
    ipcRenderer.invoke(IpcChannels.imgOfferPath, peerNodeId, path),
  sendGroupImageBytes: (
    groupId: string,
    name: string,
    bytes: ArrayBuffer,
    tableText?: TableTextMeta
  ): Promise<MessageView | null> =>
    ipcRenderer.invoke(IpcChannels.groupImgSendBytes, groupId, name, bytes, tableText),
  offerGroupImagePath: (groupId: string, path: string): Promise<MessageView | null> =>
    ipcRenderer.invoke(IpcChannels.groupImgOfferPath, groupId, path),
  openImageViewer: (transferId: string): Promise<boolean> =>
    ipcRenderer.invoke(IpcChannels.imgOpenViewer, transferId),
  getImageViewerNavigation: (transferId: string): Promise<ImageViewerNavigation | null> =>
    ipcRenderer.invoke(IpcChannels.imgViewerNavigation, transferId),
  fitImageViewerWindow: (width: number, height: number): Promise<number> =>
    ipcRenderer.invoke(IpcChannels.imgFitViewerWindow, width, height),
  getImageOcrSource: (transferId: string): Promise<ImageOcrSource | null> =>
    ipcRenderer.invoke(IpcChannels.imgOcrSource, transferId),
  getImageOcrResult: (transferId: string, cacheKey: string): Promise<ImageOcrResult | null> =>
    ipcRenderer.invoke(IpcChannels.imgOcrResultGet, transferId, cacheKey),
  saveImageOcrResult: (
    transferId: string,
    cacheKey: string,
    result: ImageOcrResult
  ): Promise<boolean> =>
    ipcRenderer.invoke(IpcChannels.imgOcrResultSet, transferId, cacheKey, result),
  saveImageAs: (transferId: string): Promise<boolean> =>
    ipcRenderer.invoke(IpcChannels.imgSaveAs, transferId),
  hasImageThumbnail: (transferId: string): Promise<boolean> =>
    ipcRenderer.invoke(IpcChannels.imgThumbnailHas, transferId),
  cacheImageThumbnail: (transferId: string, bytes: ArrayBuffer): Promise<boolean> =>
    ipcRenderer.invoke(IpcChannels.imgThumbnailCache, transferId, bytes),
  search: (query: string): Promise<SearchResult> =>
    ipcRenderer.invoke(IpcChannels.searchQuery, query),
  searchMessages: (options: ConversationSearchOptions): Promise<ConversationMessageHit[]> =>
    ipcRenderer.invoke(IpcChannels.msgSearch, options),
  getMessageContext: (convId: string, seq: number): Promise<MessageView[]> =>
    ipcRenderer.invoke(IpcChannels.msgContext, convId, seq),
  getMessageById: (msgId: string): Promise<MessageView | null> =>
    ipcRenderer.invoke(IpcChannels.msgGet, msgId),
  saveAppSettings: (patch: AppSettingsPatch): Promise<SettingsView> =>
    ipcRenderer.invoke(IpcChannels.settingsSaveApp, patch),
  getRemotePcStatus: (): Promise<RemotePcStatus> =>
    ipcRenderer.invoke(IpcChannels.remotePcStatus),
  saveRemotePcSettings: (config: RemotePcConfig): Promise<RemotePcSaveResult> =>
    ipcRenderer.invoke(IpcChannels.remotePcSave, config),
  newRemotePcToken: (): Promise<string> =>
    ipcRenderer.invoke(IpcChannels.remotePcNewToken),
  copyRemotePcConfig: (): Promise<RemotePcCopyResult> =>
    ipcRenderer.invoke(IpcChannels.remotePcCopyConfig),
  openRemotePcInfo: (): Promise<boolean> =>
    ipcRenderer.invoke(IpcChannels.remotePcOpenInfo),
  verifyLockPin: (pin: string): Promise<LockVerifyResult> =>
    ipcRenderer.invoke(IpcChannels.lockVerify, pin),
  setLockPin: (pin: string): Promise<SettingsView> =>
    ipcRenderer.invoke(IpcChannels.lockSetPin, pin),
  setLockEnabled: (enabled: boolean): Promise<SettingsView> =>
    ipcRenderer.invoke(IpcChannels.lockSetEnabled, enabled),
  lockNow: (): Promise<boolean> => ipcRenderer.invoke(IpcChannels.lockNow),
  getFaceStatus: (): Promise<FaceStatusView> => ipcRenderer.invoke(IpcChannels.faceStatus),
  enrollFace: (descriptors: number[][]): Promise<FaceStatusView> =>
    ipcRenderer.invoke(IpcChannels.faceEnroll, descriptors),
  verifyFace: (descriptor: number[]): Promise<FaceVerifyResult> =>
    ipcRenderer.invoke(IpcChannels.faceVerify, descriptor),
  removeFace: (): Promise<FaceStatusView> => ipcRenderer.invoke(IpcChannels.faceRemove),
  onLockRequested: (listener: (event: LockRequestedEvent) => void): (() => void) =>
    subscribe<LockRequestedEvent>(IpcEvents.lockRequested, listener),
  setShareRoot: (clear?: boolean): Promise<ShareRootPickResult> =>
    ipcRenderer.invoke(IpcChannels.shareMySetRoot, clear === true),
  setShareMode: (mode: ShareMode): Promise<SettingsView> =>
    ipcRenderer.invoke(IpcChannels.shareMySetMode, mode),
  revealShareRoot: (): Promise<boolean> => ipcRenderer.invoke(IpcChannels.shareMyReveal),
  listShareGrants: (): Promise<ShareGrantView[]> =>
    ipcRenderer.invoke(IpcChannels.shareGrantList),
  setShareGrant: (nodeId: string, mode: ShareMode | null): Promise<ShareGrantView[]> =>
    ipcRenderer.invoke(IpcChannels.shareGrantSet, nodeId, mode),
  browseShare: (
    peerId: string,
    path: string,
    offset: number,
    snapshotId?: string
  ): Promise<ShareBrowseResult> =>
    ipcRenderer.invoke(IpcChannels.shareBrowse, peerId, path, offset, snapshotId),
  downloadShare: (
    peerId: string,
    paths: string[],
    saveAs?: boolean
  ): Promise<ShareDownloadResult> =>
    ipcRenderer.invoke(IpcChannels.shareDownload, peerId, paths, saveAs === true),
  uploadShare: (
    peerId: string,
    localPaths?: string[],
    directory?: boolean
  ): Promise<ShareUploadResult> =>
    ipcRenderer.invoke(IpcChannels.shareUpload, peerId, localPaths ?? null, directory === true),
  listRecentShareUploads: (limit?: number): Promise<ShareRecentUploadView[]> =>
    ipcRenderer.invoke(IpcChannels.shareRecentUploads, limit ?? 10),
  addManualPeer: (addr: string): Promise<boolean> =>
    ipcRenderer.invoke(IpcChannels.netAddPeer, addr),
  scanRange: (cidr: string): Promise<number> => ipcRenderer.invoke(IpcChannels.netScan, cidr),
  importScanRanges: (input: string): Promise<ScanRangeImportResult> =>
    ipcRenderer.invoke(IpcChannels.netImportRanges, input),
  scanAllRanges: (): Promise<ScanProgressView> =>
    ipcRenderer.invoke(IpcChannels.netScanAllRanges),
  setPeerRemark: (nodeId: string, remark: string): Promise<void> =>
    ipcRenderer.invoke(IpcChannels.peersSetRemark, nodeId, remark),
  openSettings: (): Promise<void> => ipcRenderer.invoke(IpcChannels.uiOpenSettings),
  openGuandan: (): Promise<void> => ipcRenderer.invoke(IpcChannels.gameOpenGuandan),
  openCabinet: (peerId?: string): Promise<void> =>
    ipcRenderer.invoke(IpcChannels.uiOpenCabinet, peerId ?? null),
  createGroup: (
    name: string,
    memberIds: string[],
    adminPassword?: string,
    adminHint?: string
  ): Promise<GroupView | null> =>
    ipcRenderer.invoke(IpcChannels.groupCreate, name, memberIds, adminPassword, adminHint),
  updateGroup: (groupId: string, patch: GroupPatch): Promise<GroupView | null> =>
    ipcRenderer.invoke(IpcChannels.groupUpdate, groupId, patch),
  setGroupAvatar: (
    groupId: string,
    bytes: ArrayBuffer | null,
    adminPassword?: string
  ): Promise<GroupView | null> =>
    ipcRenderer.invoke(IpcChannels.groupSetAvatar, groupId, bytes, adminPassword),
  leaveGroup: (groupId: string): Promise<void> => ipcRenderer.invoke(IpcChannels.groupLeave, groupId),
  getGroup: (groupId: string): Promise<GroupView | null> =>
    ipcRenderer.invoke(IpcChannels.groupGet, groupId),
  listGroups: (): Promise<GroupView[]> => ipcRenderer.invoke(IpcChannels.groupList),
  sendGroupText: (groupId: string, text: string, mentions?: string[], replyTo?: string): Promise<MessageView | null> =>
    // 剥离 Vue/Pinia 响应式代理：结构化克隆无法克隆 Proxy，会抛 "An object could not be cloned"
    ipcRenderer.invoke(
      IpcChannels.groupSend,
      groupId,
      text,
      mentions ? JSON.parse(JSON.stringify(mentions)) : mentions,
      replyTo
    ),
  startCapture: (): Promise<void> => ipcRenderer.invoke(IpcChannels.captureStart),
  captureReady: (): Promise<void> => ipcRenderer.invoke(IpcChannels.captureReady),
  captureDone: (bytes: ArrayBuffer, send: boolean): Promise<void> =>
    ipcRenderer.invoke(IpcChannels.captureDone, bytes, send),
  writeImageToClipboard: (bytes: ArrayBuffer): Promise<boolean> =>
    ipcRenderer.invoke(IpcChannels.clipboardWriteImage, bytes),
  readImageFromClipboard: (): Promise<ArrayBuffer | null> =>
    ipcRenderer.invoke(IpcChannels.clipboardReadImage),
  fetchStickerSource: (transferId: string): Promise<ImageSourceBytes | null> =>
    ipcRenderer.invoke(IpcChannels.stickerFetchSource, transferId),
  fetchStickerImportSource: (path: string): Promise<ImageSourceBytes | null> =>
    ipcRenderer.invoke(IpcChannels.stickerImportSource, path),
  addSticker: (bytes: ArrayBuffer, ext: string, w: number, h: number): Promise<StickerView | null> =>
    ipcRenderer.invoke(IpcChannels.stickerAdd, bytes, ext, w, h),
  listStickers: (): Promise<StickerView[]> => ipcRenderer.invoke(IpcChannels.stickerList),
  removeSticker: (id: string): Promise<void> => ipcRenderer.invoke(IpcChannels.stickerRemove, id),
  reorderStickers: (ids: string[]): Promise<StickerView[]> =>
    ipcRenderer.invoke(IpcChannels.stickerReorder, ids),
  sendSticker: (targetId: string, stickerId: string, isGroup: boolean): Promise<MessageView | null> =>
    ipcRenderer.invoke(IpcChannels.stickerSend, targetId, stickerId, isGroup),
  onPeersUpdated: (listener) => subscribe<PeerView[]>(IpcEvents.peersUpdated, listener),
  onUpdateAvailable: (listener) =>
    subscribe<UpdateAvailability | null>(IpcEvents.updateAvailable, listener),
  onUpdatePackageReady: (listener) =>
    subscribe<UpdatePackageReady>(IpcEvents.updatePackageReady, listener),
  onTyping: (listener) => subscribe<TypingEvent>(IpcEvents.typing, listener),
  onMsgNew: (listener) => subscribe<MessageView>(IpcEvents.msgNew, listener),
  onMsgUpdated: (listener) => subscribe<MessageView>(IpcEvents.msgUpdated, listener),
  onMsgStatus: (listener) => subscribe<MsgStatusEvent>(IpcEvents.msgStatus, listener),
  onNudgeReceived: (listener) => subscribe<NudgeEvent>(IpcEvents.nudgeReceived, listener),
  onConvsUpdated: (listener) => subscribe<ConversationView[]>(IpcEvents.convsUpdated, listener),
  onTransferUpdated: (listener) => subscribe<TransferView>(IpcEvents.transferUpdated, listener),
  onTransferSendBlocked: (listener) => subscribe(IpcEvents.transferSendBlocked, listener),
  onNetState: (listener) => subscribe<NetState>(IpcEvents.netState, listener),
  onGroupUpdated: (listener) => subscribe<GroupView>(IpcEvents.groupUpdated, listener),
  onCaptureInit: (listener) => captureInitReplay.subscribe(listener),
  onCaptured: (listener) => subscribe<ArrayBuffer>(IpcEvents.captured, listener),
  onCaptureFailed: (listener) =>
    subscribe<CaptureFailureNotice>(IpcEvents.captureFailed, listener),
  onOpenConv: (listener) => subscribe<string>(IpcEvents.openConv, listener),
  onSettingsUpdated: (listener) => subscribe<SettingsView>(IpcEvents.settingsUpdated, listener),
  onAvatarReady: (listener) => subscribe<string>(IpcEvents.avatarReady, listener),
  onSettingsWindowState: (listener) =>
    subscribe<boolean>(IpcEvents.settingsWindowState, listener),
  onCabinetFocusPeer: (listener) => subscribe<string>(IpcEvents.cabinetFocusPeer, listener),
  onMainWindowShown: (listener) => subscribeMainWindowShown(listener),
  onScanProgress: (listener) => subscribe<ScanProgressView>(IpcEvents.netScanProgress, listener),
  onClipboardPasteImage: (listener): (() => void) =>
    subscribe<void>(IpcEvents.clipboardPasteImage, listener),
  minimizeWindow: (): Promise<void> => ipcRenderer.invoke(IpcChannels.winMinimize),
  toggleMaximizeWindow: (): Promise<boolean> =>
    ipcRenderer.invoke(IpcChannels.winToggleMaximize),
  isWindowMaximized: (): Promise<boolean> => ipcRenderer.invoke(IpcChannels.winIsMaximized),
  onWinMaximizeChanged: (listener) => subscribe<boolean>(IpcEvents.winMaximizeChanged, listener),
  beginWindowDrag: (): Promise<void> => ipcRenderer.invoke(IpcChannels.winBeginDrag),
  endWindowDrag: (): Promise<void> => ipcRenderer.invoke(IpcChannels.winEndDrag),
  closeWindow: (): Promise<void> => ipcRenderer.invoke(IpcChannels.winClose),
  hideMainWindow: (): Promise<void> => ipcRenderer.invoke(IpcChannels.winHideMain),

  listAgents: (): Promise<AgentView[]> => ipcRenderer.invoke(IpcChannels.agentList),
  updateAgentProfile: (input: AgentProfileUpdate): Promise<AgentResult<AgentView>> =>
    ipcRenderer.invoke(IpcChannels.agentProfileUpdate, input),
  listAgentModels: (agentId: string): Promise<AgentResult<AgentModelList>> =>
    ipcRenderer.invoke(IpcChannels.agentModels, agentId),
  scanAgents: (): Promise<AgentResult<AgentScanResult>> => ipcRenderer.invoke(IpcChannels.agentScan),
  probeAgent: (path: string): Promise<AgentProbeResult> =>
    ipcRenderer.invoke(IpcChannels.agentProbe, path),
  pickAgentCommand: (): Promise<string | null> => ipcRenderer.invoke(IpcChannels.agentPickCommand),
  pickAgentCwd: (): Promise<string | null> => ipcRenderer.invoke(IpcChannels.agentPickCwd),
  listAgentSessions: (): Promise<AgentSessionView[]> => ipcRenderer.invoke(IpcChannels.agentSessionList),
  newAgentSession: (agentId: string, cwd?: string): Promise<AgentResult<AgentSessionView>> =>
    ipcRenderer.invoke(IpcChannels.agentSessionNew, agentId, cwd),
  sendAgentPrompt: (sessionId: string, text: string): Promise<AgentResult<AgentRunResult>> =>
    ipcRenderer.invoke(IpcChannels.agentPrompt, sessionId, text),
  cancelAgent: (sessionId: string): Promise<void> =>
    ipcRenderer.invoke(IpcChannels.agentCancel, sessionId),
  closeAgentSession: (sessionId: string): Promise<void> =>
    ipcRenderer.invoke(IpcChannels.agentSessionClose, sessionId),
  respondAgentPermission: (
    requestId: string,
    decision: AgentPermissionDecision
  ): Promise<AgentResult<null>> =>
    ipcRenderer.invoke(IpcChannels.agentPermissionRespond, requestId, decision),
  listAgentAudit: (limit?: number): Promise<AgentAuditView[]> =>
    ipcRenderer.invoke(IpcChannels.agentAuditList, limit),
  onAgentUpdate: (listener) => subscribe<AgentUpdateEvent>(IpcEvents.agentUpdate, listener),
  onAgentStatus: (listener) => subscribe<AgentStatusEvent>(IpcEvents.agentStatus, listener),
  onAgentPermissionRequest: (listener) =>
    subscribe<AgentPermissionRequestView>(IpcEvents.agentPermissionRequest, listener),
  onAgentPermissionResolved: (listener) =>
    subscribe<AgentPermissionResolvedEvent>(IpcEvents.agentPermissionResolved, listener),
  onAgentExit: (listener) => subscribe<AgentExitEvent>(IpcEvents.agentExit, listener),
  onAgentError: (listener) => subscribe<AgentErrorEvent>(IpcEvents.agentError, listener),

  // ——— Pi 编程（独立于旧 ACP Agent） ———
  pickPiProject: (): Promise<string | null> => ipcRenderer.invoke(IpcChannels.piPickProject),
  pickPiFiles: (): Promise<string[] | null> => ipcRenderer.invoke(IpcChannels.piPickFiles),
  pickPiImages: (): Promise<PiImageAttachment[] | null> => ipcRenderer.invoke(IpcChannels.piPickImages),
  startPi: (input: PiStartInput): Promise<PiStartResult> =>
    ipcRenderer.invoke(IpcChannels.piStart, input),
  stopPi: (): Promise<void> => ipcRenderer.invoke(IpcChannels.piStop),
  promptPi: (text: string, images?: PiImageAttachment[]): Promise<PiStartResult> =>
    ipcRenderer.invoke(IpcChannels.piPrompt, text, images),
  followUpPi: (text: string, mode: 'steer' | 'followUp', images?: PiImageAttachment[]): Promise<PiStartResult> =>
    ipcRenderer.invoke(IpcChannels.piFollowUp, text, mode, images),
  abortPi: (): Promise<boolean> => ipcRenderer.invoke(IpcChannels.piAbort),
  getPiState: (): Promise<PiStateView | null> => ipcRenderer.invoke(IpcChannels.piGetState),
  listPiSessions: (): Promise<PiSessionView[]> => ipcRenderer.invoke(IpcChannels.piListSessions),
  newPiSession: (): Promise<PiStartResult> => ipcRenderer.invoke(IpcChannels.piNewSession),
  switchPiSession: (file: string): Promise<PiStartResult> =>
    ipcRenderer.invoke(IpcChannels.piSwitchSession, file),
  setPiModel: (provider: string, modelId: string): Promise<PiStartResult> =>
    ipcRenderer.invoke(IpcChannels.piSetModel, provider, modelId),
  setPiThinking: (level: string): Promise<PiStartResult> =>
    ipcRenderer.invoke(IpcChannels.piSetThinking, level),
  listMagpieModels: (baseUrl: string, apiKey: string): Promise<PiModelView[]> =>
    ipcRenderer.invoke(IpcChannels.piMagpieModels, baseUrl, apiKey),
  scanPiConfigs: (): Promise<PiConfigSuggestion[]> => ipcRenderer.invoke(IpcChannels.piConfigScan),
  getPiRuntimeStatus: (): Promise<PiRuntimeStatus> => ipcRenderer.invoke(IpcChannels.piRuntimeStatus),
  installPiRuntime: (): Promise<{ ok: boolean; error?: string; status: PiRuntimeStatus }> =>
    ipcRenderer.invoke(IpcChannels.piRuntimeInstall),
  externalSyncSend: (platform: 'wechat' | 'dingtalk', nickname: string, text: string): Promise<ExternalSyncResult> =>
    ipcRenderer.invoke(IpcChannels.externalSyncSend, platform, nickname, text),

  // ——— 小树林论坛 ———
  forumList: (input: ForumListInput): Promise<ForumPostSummaryView[]> =>
    ipcRenderer.invoke(IpcChannels.forumList, input),
  forumGet: (postId: string, replyCursor?: number): Promise<ForumPostView | null> =>
    ipcRenderer.invoke(IpcChannels.forumGet, postId, replyCursor),
  forumCreate: (input: ForumCreateInput): Promise<ForumResult<ForumPostView>> =>
    ipcRenderer.invoke(IpcChannels.forumCreate, input),
  forumReply: (postId: string, input: ForumReplyInput): Promise<ForumResult<ForumPostView>> =>
    ipcRenderer.invoke(IpcChannels.forumReply, postId, input),
  forumEdit: (kind: 'post' | 'reply', id: string, body: string, title?: string): Promise<ForumResult<null>> =>
    ipcRenderer.invoke(IpcChannels.forumEdit, kind, id, body, title),
  forumRemove: (kind: 'post' | 'reply', id: string): Promise<ForumResult<null>> =>
    ipcRenderer.invoke(IpcChannels.forumRemove, kind, id),
  forumReact: (kind: 'post' | 'reply', id: string, emoji: ForumEmoji | null): Promise<ForumResult<null>> =>
    ipcRenderer.invoke(IpcChannels.forumReact, kind, id, emoji),
  forumHide: (postId: string, hidden: boolean): Promise<void> =>
    ipcRenderer.invoke(IpcChannels.forumHide, postId, hidden),
  forumBlock: (authorKey: string, blocked: boolean): Promise<void> =>
    ipcRenderer.invoke(IpcChannels.forumBlock, authorKey, blocked),
  forumBlocks: (): Promise<string[]> => ipcRenderer.invoke(IpcChannels.forumBlocks),
  forumMarkRead: (postId: string): Promise<void> =>
    ipcRenderer.invoke(IpcChannels.forumMarkRead, postId),
  forumView: (postId: string): Promise<number> =>
    ipcRenderer.invoke(IpcChannels.forumView, postId),
  forumSearch: (query: string): Promise<ForumSearchHit[]> =>
    ipcRenderer.invoke(IpcChannels.forumSearch, query),
  forumUnread: (): Promise<number> => ipcRenderer.invoke(IpcChannels.forumUnread),
  forumPickMedia: (): Promise<ForumMediaPick[] | null> =>
    ipcRenderer.invoke(IpcChannels.forumPickMedia),
  forumAttachMedia: (attachmentId: string): Promise<ForumResult<null>> =>
    ipcRenderer.invoke(IpcChannels.forumAttachMedia, attachmentId),
  onForumChanged: (listener: () => void): (() => void) =>
    subscribe(IpcEvents.forumChanged, listener),
  onPiEvent: (listener) => subscribe<PiEvent>(IpcEvents.piEvent, listener),

  listAgentTasks: (limit?: number): Promise<AgentTaskView[]> =>
    ipcRenderer.invoke(IpcChannels.agentTaskList, limit),
  createAgentTask: (input: AgentTaskCreateInput): Promise<AgentResult<AgentTaskView>> =>
    ipcRenderer.invoke(IpcChannels.agentTaskCreate, input),
  getAgentTask: (taskId: string): Promise<AgentTaskDetailView | null> =>
    ipcRenderer.invoke(IpcChannels.agentTaskGet, taskId),
  chatAgentTask: (taskId: string, text: string): Promise<AgentResult<AgentTaskEventView>> =>
    ipcRenderer.invoke(IpcChannels.agentTaskChat, taskId, text),
  startAgentTask: (taskId: string): Promise<AgentResult<AgentTaskView>> =>
    ipcRenderer.invoke(IpcChannels.agentTaskStart, taskId),
  approveAgentTaskPlan: (taskId: string): Promise<AgentResult<AgentTaskView>> =>
    ipcRenderer.invoke(IpcChannels.agentTaskApprovePlan, taskId),
  pauseAgentTask: (taskId: string): Promise<AgentResult<AgentTaskView>> =>
    ipcRenderer.invoke(IpcChannels.agentTaskPause, taskId),
  resumeAgentTask: (taskId: string): Promise<AgentResult<AgentTaskView>> =>
    ipcRenderer.invoke(IpcChannels.agentTaskResume, taskId),
  cancelAgentTask: (taskId: string): Promise<AgentResult<AgentTaskView>> =>
    ipcRenderer.invoke(IpcChannels.agentTaskCancel, taskId),
  listAgentTaskEvents: (taskId: string, limit?: number): Promise<AgentTaskEventView[]> =>
    ipcRenderer.invoke(IpcChannels.agentTaskEvents, taskId, limit),
  getAgentTaskDiff: (taskId: string): Promise<AgentResult<AgentTaskDiffView>> =>
    ipcRenderer.invoke(IpcChannels.agentTaskDiff, taskId),
  applyAgentTask: (taskId: string): Promise<AgentResult<null>> =>
    ipcRenderer.invoke(IpcChannels.agentTaskApply, taskId),
  removeAgentTaskWorktree: (taskId: string): Promise<AgentResult<null>> =>
    ipcRenderer.invoke(IpcChannels.agentTaskRemoveWorktree, taskId),
  respondAgentTaskPermission: (
    taskId: string,
    requestId: string,
    decision: AgentPermissionDecision
  ): Promise<AgentResult<null>> =>
    ipcRenderer.invoke(IpcChannels.agentTaskPermissionRespond, taskId, requestId, decision),
  onAgentTaskUpdated: (listener) =>
    subscribe<AgentTaskView>(IpcEvents.agentTaskUpdated, listener),
  onAgentTaskEvent: (listener) =>
    subscribe<AgentTaskEventView>(IpcEvents.agentTaskEvent, listener),
  onAgentTaskPermissionRequest: (listener) =>
    subscribe<AgentTaskPermissionRequestEvent>(IpcEvents.agentTaskPermissionRequest, listener),
  onAgentTaskPermissionResolved: (listener) =>
    subscribe<AgentTaskPermissionResolvedEvent>(IpcEvents.agentTaskPermissionResolved, listener),
  onAgentTaskError: (listener) =>
    subscribe<AgentTaskErrorEvent>(IpcEvents.agentTaskError, listener),
  listWorkTaskProjects: (): Promise<WorkTaskProjectView[]> =>
    ipcRenderer.invoke(IpcChannels.workTaskProjectList),
  listWorkTasks: (filter?: WorkTaskFilter): Promise<WorkTaskView[]> =>
    ipcRenderer.invoke(IpcChannels.workTaskList, filter),
  createWorkTask: (input: WorkTaskCreateInput): Promise<WorkTaskResult<WorkTaskView>> =>
    ipcRenderer.invoke(IpcChannels.workTaskCreate, input),
  updateWorkTask: (taskId: string, patch: WorkTaskPatch): Promise<WorkTaskResult<WorkTaskView>> =>
    ipcRenderer.invoke(IpcChannels.workTaskUpdate, taskId, patch),
  deleteWorkTask: (taskId: string): Promise<WorkTaskResult<null>> =>
    ipcRenderer.invoke(IpcChannels.workTaskDelete, taskId),
  shareWorkTask: (taskId: string, peerIds: string[]): Promise<WorkTaskResult<WorkTaskView>> =>
    // 渲染层的 ref/reactive 数组是 Proxy，结构化克隆会失败；复制成普通数组。
    ipcRenderer.invoke(IpcChannels.workTaskShare, taskId, [...peerIds]),
  unshareWorkTask: (taskId: string, peerId: string): Promise<WorkTaskResult<WorkTaskView>> =>
    ipcRenderer.invoke(IpcChannels.workTaskUnshare, taskId, peerId),
  assignWorkTask: (taskId: string, peerId: string | null): Promise<WorkTaskResult<WorkTaskView>> =>
    ipcRenderer.invoke(IpcChannels.workTaskAssign, taskId, peerId),
  respondWorkTaskAssignment: (taskId: string, accept: boolean): Promise<WorkTaskResult<null>> =>
    ipcRenderer.invoke(IpcChannels.workTaskAssignmentRespond, taskId, accept),
  setAssignedWorkTaskStatus: (
    taskId: string,
    status: WorkTaskStatus
  ): Promise<WorkTaskResult<null>> =>
    ipcRenderer.invoke(IpcChannels.workTaskAssignmentStatus, taskId, status),
  createWorkTaskProject: (name: string): Promise<WorkTaskResult<WorkTaskProjectView>> =>
    ipcRenderer.invoke(IpcChannels.workTaskProjectCreate, name),
  renameWorkTaskProject: (
    projectId: string,
    name: string
  ): Promise<WorkTaskResult<WorkTaskProjectView>> =>
    ipcRenderer.invoke(IpcChannels.workTaskProjectRename, projectId, name),
  deleteWorkTaskProject: (projectId: string): Promise<WorkTaskResult<null>> =>
    ipcRenderer.invoke(IpcChannels.workTaskProjectDelete, projectId),
  onWorkTaskUpdated: (listener) => subscribe<WorkTaskView>(IpcEvents.workTaskUpdated, listener),
  getWorkTaskBadge: (): Promise<WorkTaskBadgeEvent> =>
    ipcRenderer.invoke(IpcChannels.workTaskBadgeGet),
  onWorkTaskBadge: (listener) => subscribe<WorkTaskBadgeEvent>(IpcEvents.workTaskBadge, listener),
  onOpenTasks: (listener) => subscribe<void>(IpcEvents.openTasks, listener)
}

contextBridge.exposeInMainWorld('pantry', api)

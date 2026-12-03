import { makeEnvelope } from '../net/codec'
import { MSG_TYPES, type Envelope } from '../../shared/protocol'
import {
  FORUM_LIMITS,
  type ForumPayload,
  type ForumPostWire,
  type ForumReplyWire,
  type ForumReactionWire,
  type ForumViewWire
} from '../../shared/forum'
import type { ForumService } from './forum'

export interface ForumSyncMessenger {
  sendReliable(peerId: string, env: Envelope): Promise<boolean>
  sendUserMessage(peerId: string, env: Envelope): Promise<'sent' | 'queued'>
}

export interface ForumSyncPeerRegistry {
  values(): Array<{ profile: { nodeId: string; caps: string[] }; online: boolean }>
  get(peerId: string): { online: boolean; profile: { caps: string[] } } | undefined
}

export interface ForumSyncOptions {
  selfId: string
  messenger: ForumSyncMessenger
  registry: ForumSyncPeerRegistry
  service: ForumService
  /** 允许发送论坛报文的远端能力位。 */
  forumCap: string
  /** 附件请求回调：由主进程发起 fileCtl 拉取。 */
  requestMedia: (peerId: string, attachmentId: string) => Promise<boolean>
  onChanged?: () => void
}

interface RateState {
  windowStart: number
  count: number
}

/**
 * 小树林论坛的点对点同步：只做收发、合并与转发，不理解业务规则。
 * 合并幂等依赖 (id, revision)；回应只发「我这一行」，各节点本地聚合。
 */
export class ForumSyncService {
  private readonly rates = new Map<string, RateState>()
  private readonly pendingMedia = new Map<string, { peerId: string; expiresAt: number }>()

  constructor(private readonly options: ForumSyncOptions) {}

  /** 已问候过的对端：同一进程内只问候一次，避免每次注册表更新都重发。 */
  private readonly greeted = new Set<string>()

  /** 对当前所有可同步的在线节点补发问候；启动晚于对端时也能补齐。 */
  greetOnline(): void {
    for (const peer of this.options.registry.values()) {
      const peerId = peer.profile.nodeId
      if (!peer.online || peerId === this.options.selfId) continue
      if (!peer.profile.caps.includes(this.options.forumCap)) continue
      if (this.greeted.has(peerId)) continue
      this.greeted.add(peerId)
      void this.hello(peerId)
    }
  }

  canSync(peerId: string): boolean {
    const record = this.options.registry.get(peerId)
    return Boolean(record?.online && record.profile.caps.includes(this.options.forumCap))
  }

  /** 本机新增/修改后广播给在线论坛节点。 */
  broadcast(payload: {
    post?: ForumPostWire
    reply?: ForumReplyWire
    reaction?: ForumReactionWire
    view?: ForumViewWire
  }): void {
    const body: ForumPayload = { op: 'upsert', ...payload }
    for (const peer of this.options.registry.values()) {
      if (!peer.online || peer.profile.nodeId === this.options.selfId) continue
      if (!peer.profile.caps.includes(this.options.forumCap)) continue
      void this.send(peer.profile.nodeId, body)
    }
  }

  /**
   * 上线问候：告诉对端「我已经收到你 seq=N 为止的变更」，请它从 N+1 继续推。
   * 旧版这里传的是本机数据的时间戳，对端却拿它筛自己的数据：
   * 时钟一偏或对端数据更旧，离线期间的新帖就被永久跳过。
   */
  async hello(peerId: string): Promise<void> {
    if (!this.canSync(peerId)) return
    await this.send(peerId, { op: 'hello', watermark: this.options.service.peerCursor(peerId) })
  }

  /** 处理入站论坛报文；返回是否消费。 */
  handleEnvelope(env: Envelope<ForumPayload>): void {
    if (!this.allow(env.from)) return
    const payload = env.payload
    if (payload.op === 'hello') {
      // 对端报的是它已收到的「我方序号」，据此从下一条开始补发。
      void this.pushSince(env.from, this.sanitizeCursor(payload.watermark))
      return
    }
    if (payload.op === 'pull') {
      void this.pushSince(env.from, this.sanitizeCursor(payload.since), payload.limit)
      return
    }
    if (payload.op === 'batch') {
      for (const post of payload.posts) {
        if (post.author.nodeId === this.options.selfId) continue
        this.options.service.applyRemotePost(post)
      }
      for (const reply of payload.replies) {
        if (reply.author.nodeId === this.options.selfId) continue
        this.options.service.applyRemoteReply(reply)
      }
      for (const reaction of payload.reactions) {
        if (reaction.actor.nodeId === this.options.selfId) continue
        this.options.service.applyRemoteReaction(reaction)
      }
      // views 是可选键：旧端 batch 不带，按空数组处理。
      for (const view of payload.views ?? []) {
        this.options.service.applyRemoteView(view)
      }
      // 记下已收到的对端序号：重连时 hello 从这里续，不重复拉全量。
      this.options.service.setPeerCursor(env.from, payload.cursor)
      this.options.onChanged?.()
      if (payload.more) void this.send(env.from, { op: 'pull', since: payload.cursor, limit: FORUM_LIMITS.batchItems })
      return
    }
    if (payload.op === 'upsert') {
      if (payload.post) {
        if (payload.post.author.nodeId !== this.options.selfId) this.options.service.applyRemotePost(payload.post)
        this.forward(env.from, { op: 'upsert', post: payload.post })
      }
      if (payload.reply) {
        if (payload.reply.author.nodeId !== this.options.selfId) this.options.service.applyRemoteReply(payload.reply)
        this.forward(env.from, { op: 'upsert', reply: payload.reply })
      }
      if (payload.reaction) {
        if (payload.reaction.actor.nodeId !== this.options.selfId) {
          this.options.service.applyRemoteReaction(payload.reaction)
        }
        this.forward(env.from, { op: 'upsert', reaction: payload.reaction })
      }
      if (payload.view) {
        this.options.service.applyRemoteView(payload.view)
        this.forward(env.from, { op: 'upsert', view: payload.view })
      }
      this.options.onChanged?.()
      return
    }
    if (payload.op === 'tombstone') {
      this.options.service.applyRemoteTombstone(payload.kind, payload.id, payload.revision, payload.updatedAt)
      this.forward(env.from, payload)
      this.options.onChanged?.()
      return
    }
    if (payload.op === 'media-request') {
      void this.serveMedia(env.from, payload.attachmentId)
      return
    }
    if (payload.op === 'media-answer') {
      const pending = this.pendingMedia.get(payload.attachmentId)
      if (!pending || pending.peerId !== env.from) return
      this.pendingMedia.delete(payload.attachmentId)
      if (!payload.accepted) this.options.service.markMediaFailed(payload.attachmentId)
      return
    }
  }

  /** 请求附件；15 秒内没有应答则标记失败。 */
  async requestMedia(peerId: string, attachmentId: string): Promise<boolean> {
    if (!this.canSync(peerId)) return false
    this.pendingMedia.set(attachmentId, { peerId, expiresAt: Date.now() + 15_000 })
    const sent = await this.send(peerId, { op: 'media-request', attachmentId })
    if (!sent) {
      this.pendingMedia.delete(attachmentId)
      return false
    }
    return true
  }

  /**
   * 周期性补推：广播是一次性的，对端当时离线或丢包就永久缺失。
   * 每轮对每个可同步节点按各自游标补发未送达的变更。
   */
  tick(): void {
    for (const peer of this.options.registry.values()) {
      const peerId = peer.profile.nodeId
      if (!peer.online || peerId === this.options.selfId) continue
      if (!peer.profile.caps.includes(this.options.forumCap)) continue
      void this.pushSince(peerId, this.options.service.peerCursor(peerId))
    }
  }

  /** 周期清理过期的附件请求。 */
  prune(): void {
    const now = Date.now()
    for (const [id, entry] of this.pendingMedia) {
      if (entry.expiresAt <= now) {
        this.pendingMedia.delete(id)
        this.options.service.markMediaFailed(id)
      }
    }
  }

  private async serveMedia(peerId: string, attachmentId: string): Promise<void> {
    const path = this.options.service.mediaPath(attachmentId)
    const accepted = Boolean(path) && (await this.options.requestMedia(peerId, attachmentId))
    await this.send(peerId, { op: 'media-answer', attachmentId, accepted })
  }

  private async pushSince(peerId: string, since: number, limit: number = FORUM_LIMITS.batchItems): Promise<void> {
    if (!this.canSync(peerId)) return
    const changes = this.options.service.changesSince(since, limit)
    if (
      changes.posts.length === 0 &&
      changes.replies.length === 0 &&
      changes.reactions.length === 0 &&
      changes.views.length === 0
    ) {
      return
    }
    await this.send(peerId, {
      op: 'batch',
      posts: changes.posts.map((item) => this.options.service.toWirePost(item)),
      replies: changes.replies.map((item) => this.options.service.toWireReply(item)),
      reactions: changes.reactions.map((item) => ({
        targetKind: item.targetKind,
        targetId: item.targetId,
        emoji: item.emoji,
        actor: {
          nodeId: item.actorNodeId,
          identity: item.identity,
          displayName: item.displayName
        },
        updatedAt: item.updatedAt
      })),
      views: changes.views,
      cursor: changes.cursor,
      more: changes.more
    })
    this.options.service.setPeerCursor(peerId, changes.cursor)
  }

  private forward(from: string, payload: ForumPayload): void {
    const hops = 'post' in payload ? (payload.post?.hops ?? 0) : 'reply' in payload ? (payload.reply?.hops ?? 0) : 0
    if (hops >= FORUM_LIMITS.maxHops) return
    for (const peer of this.options.registry.values()) {
      if (!peer.online || peer.profile.nodeId === this.options.selfId || peer.profile.nodeId === from) continue
      if (!peer.profile.caps.includes(this.options.forumCap)) continue
      void this.send(peer.profile.nodeId, payload)
    }
  }

  private allow(peerId: string): boolean {
    const record = this.options.registry.get(peerId)
    if (!record?.online || !record.profile.caps.includes(this.options.forumCap)) return false
    const now = Date.now()
    const state = this.rates.get(peerId)
    if (!state || now - state.windowStart > FORUM_LIMITS.inboundWindowMs) {
      this.rates.set(peerId, { windowStart: now, count: 1 })
      return true
    }
    state.count += 1
    return state.count <= FORUM_LIMITS.inboundPerWindow
  }

  /**
   * 旧版（1.15.0）把「本机最大时间戳」当游标发过来，是 13 位毫秒数。
   * 新版序号很小，直接拿来比较会跳过全部变更，一条都推不出去。
   * 超过本机最大序号的游标一律按 0 处理，退回全量补发（幂等合并，不会重复展示）。
   */
  private sanitizeCursor(cursor: number): number {
    const max = this.options.service.watermark()
    if (!Number.isFinite(cursor) || cursor < 0) return 0
    return cursor > max ? 0 : cursor
  }

  private async send(peerId: string, payload: ForumPayload): Promise<boolean> {
    try {
      return await this.options.messenger.sendReliable(
        peerId,
        makeEnvelope<ForumPayload>(MSG_TYPES.forum, this.options.selfId, payload)
      )
    } catch {
      return false
    }
  }
}

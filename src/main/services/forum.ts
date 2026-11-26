import { createHash, createHmac, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import type {
  ForumCreateInput,
  ForumListInput,
  ForumPostSummaryView,
  ForumPostView,
  ForumReplyInput,
  ForumReplyView,
  ForumReactionView,
  ForumResult,
  ForumSearchHit
} from '../../shared/ipc'
import {
  FORUM_LIMITS,
  forumAuthorKey,
  isForumEmoji,
  type ForumActorWire,
  type ForumBoard,
  type ForumEmoji,
  type ForumIdentity,
  type ForumPostWire,
  type ForumReactionWire,
  type ForumReplyWire,
  type ForumViewWire
} from '../../shared/forum'
import type {
  ForumAttachmentRecord,
  ForumPostRecord,
  ForumReactionRecord,
  ForumReplyRecord,
  ForumRepo
} from '../store/forum-repo'

export interface ForumServiceOptions {
  repo: ForumRepo
  selfId: string
  selfName: () => string
  nodeSecret: () => string
  mediaDir: () => string
  /** 广播本地新增/修改；实现由 sync 层提供。 */
  broadcast: (payload: {
    post?: ForumPostWire
    reply?: ForumReplyWire
    reaction?: ForumReactionWire
    view?: ForumViewWire
  }) => void
  /** 附件按需请求。 */
  requestMedia?: (attachmentId: string, peerId: string) => Promise<boolean>
  onChange?: () => void
}

export interface ForumAlias {
  id: string
  name: string
}

const MEDIA_MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm'
}

function fail<T>(error: unknown): ForumResult<T> {
  return { ok: false, error: (error instanceof Error ? error.message : String(error)).slice(0, 2_000) }
}

function ok<T>(value: T): ForumResult<T> {
  return { ok: true, value }
}

function readText(value: unknown, max: number, label: string, allowEmpty = false): string {
  if (typeof value !== 'string') throw new Error(`${label}不合法`)
  const text = value.trim()
  if (!allowEmpty && text.length === 0) throw new Error(`${label}不能为空`)
  if (text.length > max) throw new Error(`${label}不能超过 ${max} 个字符`)
  return text
}

export class ForumService {
  constructor(private readonly options: ForumServiceOptions) {}

  list(input: ForumListInput): ForumPostSummaryView[] {
    return this.options.repo.list({
      board: input.board,
      sort: input.sort,
      viewerNodeId: this.options.selfId,
      limit: input.limit ?? FORUM_LIMITS.pageSize
    })
  }

  get(postId: string, replyCursor?: number): ForumPostView | null {
    const post = this.options.repo.getPost(postId)
    if (!post || post.deleted) return null
    const replies = this.options.repo.listReplies(postId, FORUM_LIMITS.replyPageSize + 1, replyCursor)
    const hasMoreReplies = replies.length > FORUM_LIMITS.replyPageSize
    const visible = replies.slice(0, FORUM_LIMITS.replyPageSize)
    return {
      ...this.toPostView(post),
      replies: visible.map((reply) => this.toReplyView(reply)),
      hasMoreReplies
    }
  }

  create(input: ForumCreateInput): ForumResult<ForumPostView> {
    try {
      const title = readText(input.title, FORUM_LIMITS.title, '标题')
      const body = readText(input.body, FORUM_LIMITS.body, '正文')
      const board = input.board as ForumBoard
      if (!['general', 'tech', 'notice', 'help', 'chat'].includes(board)) throw new Error('版块不合法')
      const actor = this.actorFor(input.identity, input.aliasId, input.aliasName, 'pending')
      const id = randomUUID()
      const now = Date.now()
      if (actor.identity === 'anon') actor.anonHandle = this.anonHandle(id)
      const attachments = this.importAttachments(input.attachments ?? [], 'post', id)
      const record: ForumPostRecord = {
        id,
        board,
        title,
        body,
        authorNodeId: this.options.selfId,
        identity: actor.identity,
        displayName: actor.displayName,
        anonHandle: actor.anonHandle ?? null,
        aliasId: actor.aliasId ?? null,
        revision: 1,
        createdAt: now,
        updatedAt: now,
        deleted: false,
        syncState: 'pending',
        replyCount: 0,
        lastReplyTs: 0,
        viewCount: 0,
        attachments,
        reactions: []
      }
      this.options.repo.upsertPost(record)
      this.options.repo.appendChange('post', record.id, this.options.selfId)
      const view = this.get(id)
      if (!view) throw new Error('帖子写入失败')
      this.options.broadcast({ post: this.toWire(record) })
      this.options.onChange?.()
      return ok(view)
    } catch (error) {
      return fail(error)
    }
  }

  reply(postId: string, input: ForumReplyInput): ForumResult<ForumPostView> {
    try {
      const post = this.options.repo.getPost(postId)
      if (!post || post.deleted) throw new Error('帖子不存在')
      const body = readText(input.body, FORUM_LIMITS.body, '回复')
      const actor = this.actorFor(input.identity, input.aliasId, input.aliasName, postId)
      const id = randomUUID()
      const now = Date.now()
      if (actor.identity === 'anon') actor.anonHandle = this.anonHandle(postId)
      const attachments = this.importAttachments(input.attachments ?? [], 'reply', id)
      const record: ForumReplyRecord = {
        id,
        postId,
        body,
        authorNodeId: this.options.selfId,
        identity: actor.identity,
        displayName: actor.displayName,
        anonHandle: actor.anonHandle ?? null,
        aliasId: actor.aliasId ?? null,
        replyToSeq: input.replyToSeq ?? null,
        revision: 1,
        createdAt: now,
        updatedAt: now,
        deleted: false,
        syncState: 'pending',
        attachments,
        reactions: []
      }
      this.options.repo.upsertReply(record)
      this.options.repo.appendChange('reply', record.id, this.options.selfId)
      const view = this.get(postId)
      if (!view) throw new Error('回复写入失败')
      this.options.broadcast({ reply: this.toWireReplyWire(record) })
      this.options.onChange?.()
      return ok(view)
    } catch (error) {
      return fail(error)
    }
  }

  edit(kind: 'post' | 'reply', id: string, body: string, title?: string): ForumResult<null> {
    try {
      if (kind === 'post') {
        const post = this.options.repo.getPost(id)
        if (!post) throw new Error('帖子不存在')
        if (post.authorNodeId !== this.options.selfId) throw new Error('只能编辑自己的帖子')
        const next: ForumPostRecord = {
          ...post,
          title: title === undefined ? post.title : readText(title, FORUM_LIMITS.title, '标题'),
          body: readText(body, FORUM_LIMITS.body, '正文'),
          revision: post.revision + 1,
          updatedAt: Date.now(),
          syncState: 'pending'
        }
        this.options.repo.upsertPost(next)
        this.options.repo.appendChange('post', next.id, this.options.selfId)
        this.options.broadcast({ post: this.toWire(next) })
      } else {
        const reply = this.findReply(id)
        if (!reply) throw new Error('回复不存在')
        if (reply.authorNodeId !== this.options.selfId) throw new Error('只能编辑自己的回复')
        const next: ForumReplyRecord = {
          ...reply,
          body: readText(body, FORUM_LIMITS.body, '回复'),
          revision: reply.revision + 1,
          updatedAt: Date.now(),
          syncState: 'pending'
        }
        this.options.repo.upsertReply(next)
        this.options.repo.appendChange('reply', next.id, this.options.selfId)
        this.options.broadcast({ reply: this.toWireReply(next) })
      }
      this.options.onChange?.()
      return ok(null)
    } catch (error) {
      return fail(error)
    }
  }

  remove(kind: 'post' | 'reply', id: string): ForumResult<null> {
    try {
      if (kind === 'post') {
        const post = this.options.repo.getPost(id)
        if (!post) throw new Error('帖子不存在')
        if (post.authorNodeId !== this.options.selfId) throw new Error('只能删除自己的帖子')
        const next: ForumPostRecord = {
          ...post,
          deleted: true,
          revision: post.revision + 1,
          updatedAt: Date.now(),
          syncState: 'pending'
        }
        this.options.repo.upsertPost(next)
        this.options.repo.appendChange('post', next.id, this.options.selfId)
        this.options.broadcast({ post: this.toWire(next) })
      } else {
        const reply = this.findReply(id)
        if (!reply) throw new Error('回复不存在')
        if (reply.authorNodeId !== this.options.selfId) throw new Error('只能删除自己的回复')
        const next: ForumReplyRecord = {
          ...reply,
          deleted: true,
          revision: reply.revision + 1,
          updatedAt: Date.now(),
          syncState: 'pending'
        }
        this.options.repo.upsertReply(next)
        this.options.repo.appendChange('reply', next.id, this.options.selfId)
        this.options.broadcast({ reply: this.toWireReply(next) })
      }
      this.options.onChange?.()
      return ok(null)
    } catch (error) {
      return fail(error)
    }
  }

  react(kind: 'post' | 'reply', id: string, emoji: ForumEmoji | null): ForumResult<null> {
    try {
      if (emoji !== null && !isForumEmoji(emoji)) throw new Error('表情不合法')
      const target = kind === 'post' ? this.options.repo.getPost(id) : this.findReply(id)
      if (!target || target.deleted) throw new Error('目标不存在')
      const actor = this.actorFor('real', undefined, undefined, id)
      const record: ForumReactionRecord | null =
        emoji === null
          ? null
          : {
              targetKind: kind,
              targetId: id,
              emoji,
              actorNodeId: this.options.selfId,
              actorKey: forumAuthorKey(actor) ?? `node:${this.options.selfId}`,
              identity: actor.identity,
              displayName: actor.displayName,
              createdAt: Date.now(),
              updatedAt: Date.now()
            }
      this.options.repo.upsertReaction(record, kind, id, this.options.selfId)
      this.options.repo.appendChange('reaction', id, this.options.selfId)
      this.options.broadcast({
        reaction: {
          targetKind: kind,
          targetId: id,
          emoji,
          actor,
          updatedAt: Date.now()
        }
      })
      this.options.onChange?.()
      return ok(null)
    } catch (error) {
      return fail(error)
    }
  }

  hide(postId: string, hidden: boolean): void {
    this.options.repo.setHidden(postId, hidden)
    this.options.onChange?.()
  }

  block(authorKey: string, blocked: boolean): void {
    this.options.repo.setBlocked(authorKey, blocked)
    this.options.onChange?.()
  }

  blocks(): string[] {
    return this.options.repo.blocks()
  }

  /**
   * 记一次浏览足迹：同节点只记一次，作者本人不记，并把足迹广播给其他节点，
   * 因此浏览量反映的是「有多少同事看过」，不是本机打开次数。
   */
  view(postId: string): number {
    const post = this.options.repo.getPost(postId)
    if (!post || post.deleted) return 0
    const viewedAt = Date.now()
    const recorded = this.options.repo.recordView(postId, this.options.selfId, viewedAt)
    if (recorded) {
      this.options.repo.appendChange('view', postId, this.options.selfId)
      this.options.broadcast({ view: { postId, nodeId: this.options.selfId, viewedAt } })
      this.options.onChange?.()
    }
    return this.options.repo.viewCount(postId, post.authorNodeId)
  }

  /** 入站浏览足迹：只登记，不再转发（避免环形放大）。 */
  applyRemoteView(wire: ForumViewWire): void {
    if (wire.nodeId === this.options.selfId) return
    this.options.repo.recordView(wire.postId, wire.nodeId, wire.viewedAt)
  }

  markRead(postId: string): void {
    this.options.repo.markRead(postId, Date.now())
    this.options.onChange?.()
  }

  unread(): number {
    return this.options.repo.unreadCount(this.options.selfId)
  }

  search(query: string): ForumSearchHit[] {
    return this.options.repo.search(query, FORUM_LIMITS.searchLimit)
  }

  async attachMedia(attachmentId: string): Promise<ForumResult<null>> {
    try {
      const attachment = this.options.repo.getAttachment(attachmentId)
      if (!attachment) throw new Error('附件不存在')
      if (attachment.cacheState === 'ready' && attachment.localPath) return ok(null)
      if (attachment.cacheState === 'fetching') return ok(null)
      const owner = this.attachmentOwner(attachment)
      if (!owner) throw new Error('找不到附件来源')
      this.options.repo.setAttachmentCache(attachmentId, { cacheState: 'fetching' })
      const started = (await this.options.requestMedia?.(attachmentId, owner)) ?? false
      if (!started) {
        this.options.repo.setAttachmentCache(attachmentId, { cacheState: 'failed' })
        throw new Error('作者离线或拒绝了附件请求')
      }
      this.options.onChange?.()
      return ok(null)
    } catch (error) {
      return fail(error)
    }
  }

  /** 入站合并：由 sync 层调用；返回是否写入。 */
  applyRemotePost(wire: ForumPostWire): boolean {
    const record: ForumPostRecord = {
      id: wire.id,
      board: wire.board,
      title: wire.title,
      body: wire.body,
      authorNodeId: wire.author.nodeId,
      identity: wire.author.identity,
      displayName: wire.author.displayName,
      anonHandle: wire.author.anonHandle ?? null,
      aliasId: wire.author.aliasId ?? null,
      revision: wire.revision,
      createdAt: wire.createdAt,
      updatedAt: wire.updatedAt,
      deleted: wire.deleted === true,
      syncState: 'synced',
      replyCount: this.options.repo.getPost(wire.id)?.replyCount ?? 0,
      lastReplyTs: this.options.repo.getPost(wire.id)?.lastReplyTs ?? 0,
      // 浏览量是本机统计，远端帖子落地时保留本地已有值（新帖从 0 起）。
      viewCount: this.options.repo.getPost(wire.id)?.viewCount ?? 0,
      attachments: wire.attachments.map((item) => ({
        ...item,
        postId: wire.id,
        replyId: null,
        localPath: null,
        cacheState: 'missing'
      })),
      reactions: []
    }
    return this.options.repo.upsertPost(record)
  }

  applyRemoteReply(wire: ForumReplyWire): boolean {
    const record: ForumReplyRecord = {
      id: wire.id,
      postId: wire.postId,
      body: wire.body,
      authorNodeId: wire.author.nodeId,
      identity: wire.author.identity,
      displayName: wire.author.displayName,
      anonHandle: wire.author.anonHandle ?? null,
      aliasId: wire.author.aliasId ?? null,
      replyToSeq: wire.replyToSeq ?? null,
      revision: wire.revision,
      createdAt: wire.createdAt,
      updatedAt: wire.updatedAt,
      deleted: wire.deleted === true,
      syncState: 'synced',
      attachments: wire.attachments.map((item) => ({
        ...item,
        postId: null,
        replyId: wire.id,
        localPath: null,
        cacheState: 'missing'
      })),
      reactions: []
    }
    return this.options.repo.upsertReply(record)
  }

  applyRemoteReaction(wire: ForumReactionWire): void {
    const record: ForumReactionRecord | null =
      wire.emoji === null
        ? null
        : {
            targetKind: wire.targetKind,
            targetId: wire.targetId,
            emoji: wire.emoji,
            actorNodeId: wire.actor.nodeId,
            actorKey: forumAuthorKey(wire.actor) ?? `node:${wire.actor.nodeId}`,
            identity: wire.actor.identity,
            displayName: wire.actor.displayName,
            createdAt: wire.updatedAt,
            updatedAt: wire.updatedAt
          }
    this.options.repo.upsertReaction(record, wire.targetKind, wire.targetId, wire.actor.nodeId)
  }

  mediaPath(attachmentId: string): string | null {
    const attachment = this.options.repo.getAttachment(attachmentId)
    if (!attachment) return null
    if (attachment.localPath && existsSync(attachment.localPath)) return attachment.localPath
    return null
  }

  markMediaReady(attachmentId: string, path: string): void {
    this.options.repo.setAttachmentCache(attachmentId, { localPath: path, cacheState: 'ready' })
    this.options.onChange?.()
  }

  markMediaFailed(attachmentId: string): void {
    this.options.repo.setAttachmentCache(attachmentId, { cacheState: 'failed' })
    this.options.onChange?.()
  }

  private findReply(id: string): ForumReplyRecord | null {
    return this.options.repo.getReply(id)
  }

  private actorFor(
    identity: ForumIdentity,
    aliasId: string | undefined,
    aliasName: string | undefined,
    seed: string
  ): ForumActorWire {
    if (identity === 'anon') {
      return {
        nodeId: this.options.selfId,
        identity: 'anon',
        displayName: '匿名同事',
        anonHandle: this.anonHandle(seed)
      }
    }
    if (identity === 'alias') {
      const id = (aliasId ?? '').trim()
      const name = (aliasName ?? '').trim()
      if (!id || !name) throw new Error('请先填写别名')
      return {
        nodeId: this.options.selfId,
        identity: 'alias',
        displayName: readText(name, FORUM_LIMITS.alias, '别名'),
        aliasId: id
      }
    }
    return {
      nodeId: this.options.selfId,
      identity: 'real',
      displayName: readText(this.options.selfName(), FORUM_LIMITS.displayName, '昵称')
    }
  }

  private anonHandle(seed: string): string {
    return createHmac('sha256', this.options.nodeSecret())
      .update(`forum-anon:${seed}`)
      .digest('hex')
      .slice(0, 4)
      .toUpperCase()
  }

  private importAttachments(
    input: Array<{ path: string; name: string }>,
    kind: 'post' | 'reply',
    ownerId: string
  ): ForumAttachmentRecord[] {
    if (input.length > FORUM_LIMITS.attachments) throw new Error('附件数量超出上限')
    const dir = this.options.mediaDir()
    mkdirSync(dir, { recursive: true })
    const result: ForumAttachmentRecord[] = []
    let total = 0
    for (const item of input.slice(0, FORUM_LIMITS.attachments)) {
      const source = resolve(item.path)
      if (!existsSync(source) || !statSync(source).isFile()) throw new Error(`附件不存在：${item.name}`)
      const size = statSync(source).size
      const mime = MEDIA_MIME[source.slice(source.lastIndexOf('.')).toLowerCase()]
      if (!mime) throw new Error(`不支持的附件格式：${item.name}`)
      const isImage = mime.startsWith('image/')
      if (isImage && size > FORUM_LIMITS.imageBytes) throw new Error(`图片过大：${item.name}`)
      if (!isImage && size > FORUM_LIMITS.videoBytes) throw new Error(`视频过大：${item.name}`)
      total += size
      if (total > FORUM_LIMITS.totalAttachmentBytes) throw new Error('附件总大小超出上限')
      const bytes = readFileSync(source)
      const sha256 = createHash('sha256').update(bytes).digest('hex')
      const target = join(dir, sha256)
      writeFileSync(target, bytes)
      result.push({
        id: randomUUID(),
        kind: isImage ? 'image' : 'video',
        name: basename(item.name).slice(0, 200),
        mime,
        size,
        sha256,
        postId: kind === 'post' ? ownerId : null,
        replyId: kind === 'reply' ? ownerId : null,
        localPath: target,
        cacheState: 'ready'
      })
    }
    return result
  }

  private attachmentOwner(attachment: ForumAttachmentRecord): string | null {
    if (attachment.postId) {
      const post = this.options.repo.getPost(attachment.postId)
      return post?.authorNodeId ?? null
    }
    if (attachment.replyId) {
      const reply = this.options.repo.getReply(attachment.replyId)
      return reply?.authorNodeId ?? null
    }
    return null
  }

  private toPostView(record: ForumPostRecord): Omit<ForumPostView, 'replies' | 'hasMoreReplies'> {
    return {
      id: record.id,
      board: record.board,
      title: record.title,
      body: record.body,
      identity: record.identity,
      displayName: record.identity === 'anon' ? `匿名同事 · ${record.anonHandle ?? '????'}` : record.displayName,
      revision: record.revision,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
      isMine: record.authorNodeId === this.options.selfId,
      likeCount: record.reactions.find((item) => item.emoji === 'like')?.count ?? 0,
      viewCount: record.viewCount,
      attachments: record.attachments.map((item) => this.toAttachmentView(item)),
      reactions: record.reactions.map((item) => this.toReactionView(item, 'post', record.id))
    }
  }

  private toReplyView(record: ForumReplyRecord): ForumReplyView {
    return {
      id: record.id,
      postId: record.postId,
      body: record.body,
      identity: record.identity,
      displayName: record.identity === 'anon' ? `匿名同事 · ${record.anonHandle ?? '????'}` : record.displayName,
      replyToSeq: record.replyToSeq,
      revision: record.revision,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
      isMine: record.authorNodeId === this.options.selfId,
      attachments: record.attachments.map((item) => this.toAttachmentView(item)),
      reactions: record.reactions.map((item) => this.toReactionView(item, 'reply', record.id))
    }
  }

  private toAttachmentView(item: ForumAttachmentRecord) {
    return {
      id: item.id,
      kind: item.kind,
      name: item.name,
      mime: item.mime,
      size: item.size,
      ...(item.width === undefined ? {} : { width: item.width }),
      ...(item.height === undefined ? {} : { height: item.height }),
      ...(item.durationMs === undefined ? {} : { durationMs: item.durationMs }),
      cacheState: item.cacheState,
      localPath: item.localPath
    }
  }

  private toReactionView(
    summary: { emoji: ForumEmoji; count: number; actors: Array<{ displayName: string; identity: ForumIdentity }> },
    kind: 'post' | 'reply',
    id: string
  ): ForumReactionView {
    return {
      emoji: summary.emoji,
      count: summary.count,
      actors: summary.actors,
      mine: this.options.repo.myReaction(kind, id, this.options.selfId) === summary.emoji
    }
  }

  watermark(): number {
    return this.options.repo.watermark()
  }

  /** 已推送到某对端的序号（重启后续传，不重发历史）。 */
  peerCursor(peerId: string): number {
    return this.options.repo.peerWatermark(peerId)
  }

  setPeerCursor(peerId: string, seq: number): void {
    this.options.repo.setPeerWatermark(peerId, seq)
  }

  changesSince(since: number, limit: number) {
    return this.options.repo.changesSince(since, limit)
  }

  toWirePost(record: ForumPostRecord): ForumPostWire {
    return this.toWire(record)
  }

  toWireReply(record: ForumReplyRecord): ForumReplyWire {
    return this.toWireReplyWire(record)
  }

  /** 入站墓碑：只置删除位，保留行以避免复活。 */
  applyRemoteTombstone(kind: 'post' | 'reply', id: string, revision: number, updatedAt: number): boolean {
    if (kind === 'post') {
      const post = this.options.repo.getPost(id)
      if (!post) return false
      return this.options.repo.upsertPost({ ...post, deleted: true, revision, updatedAt, syncState: 'synced' })
    }
    const reply = this.options.repo.getReply(id)
    if (!reply) return false
    return this.options.repo.upsertReply({ ...reply, deleted: true, revision, updatedAt, syncState: 'synced' })
  }

  private toWire(record: ForumPostRecord): ForumPostWire {
    return {
      id: record.id,
      board: record.board,
      title: record.title,
      body: record.body,
      author: {
        nodeId: record.authorNodeId,
        identity: record.identity,
        displayName: record.displayName,
        ...(record.aliasId ? { aliasId: record.aliasId } : {}),
        ...(record.anonHandle ? { anonHandle: record.anonHandle } : {})
      },
      revision: record.revision,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
      ...(record.deleted ? { deleted: true as const } : {}),
      attachments: record.attachments.map((item) => ({
        id: item.id,
        kind: item.kind,
        name: item.name,
        mime: item.mime,
        size: item.size,
        sha256: item.sha256,
        ...(item.width === undefined ? {} : { width: item.width }),
        ...(item.height === undefined ? {} : { height: item.height }),
        ...(item.durationMs === undefined ? {} : { durationMs: item.durationMs })
      })),
      hops: 0
    }
  }

  private toWireReplyWire(record: ForumReplyRecord): ForumReplyWire {
    return {
      id: record.id,
      postId: record.postId,
      body: record.body,
      author: {
        nodeId: record.authorNodeId,
        identity: record.identity,
        displayName: record.displayName,
        ...(record.aliasId ? { aliasId: record.aliasId } : {}),
        ...(record.anonHandle ? { anonHandle: record.anonHandle } : {})
      },
      revision: record.revision,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
      ...(record.deleted ? { deleted: true as const } : {}),
      ...(record.replyToSeq === null ? {} : { replyToSeq: record.replyToSeq }),
      attachments: record.attachments.map((item) => ({
        id: item.id,
        kind: item.kind,
        name: item.name,
        mime: item.mime,
        size: item.size,
        sha256: item.sha256,
        ...(item.width === undefined ? {} : { width: item.width }),
        ...(item.height === undefined ? {} : { height: item.height }),
        ...(item.durationMs === undefined ? {} : { durationMs: item.durationMs })
      })),
      hops: 0
    }
  }
}

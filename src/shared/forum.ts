// 小树林论坛的领域契约：版块、署名、表情、载荷校验与匿名句柄派生。
// 这里只做纯函数与常量，主进程、渲染层与测试共用；不依赖 Electron 或数据库。
// 注意：本文件会被渲染层打包，禁止引入 node: 模块；HMAC 句柄派生放在主进程。

export const FORUM_BOARDS = ['general', 'tech', 'notice', 'help', 'chat'] as const
export type ForumBoard = (typeof FORUM_BOARDS)[number]

export const FORUM_IDENTITIES = ['real', 'alias', 'anon'] as const
export type ForumIdentity = (typeof FORUM_IDENTITIES)[number]

/** 点赞就是 like 表情，不单独建一套数据。 */
export const FORUM_EMOJI = ['like', 'love', 'funny', 'surprised', 'sad', 'celebrate', 'watching', 'thinking'] as const
export type ForumEmoji = (typeof FORUM_EMOJI)[number]

export const FORUM_EMOJI_GLYPH: Record<ForumEmoji, string> = {
  like: '👍',
  love: '❤️',
  funny: '😂',
  surprised: '😮',
  sad: '😢',
  celebrate: '🎉',
  watching: '👀',
  thinking: '🤔'
}

export const FORUM_LIMITS = {
  title: 120,
  body: 20_000,
  alias: 40,
  displayName: 40,
  attachments: 9,
  imageBytes: 8 * 1024 * 1024,
  videoBytes: 100 * 1024 * 1024,
  totalAttachmentBytes: 120 * 1024 * 1024,
  batchItems: 200,
  searchLimit: 20,
  pageSize: 30,
  replyPageSize: 50,
  /** 同步最多转发 3 跳，避免环状扩散。 */
  maxHops: 3,
  /** 单节点 10 秒内最多接受的论坛条目，超过即丢弃。 */
  inboundPerWindow: 20,
  inboundWindowMs: 10_000
} as const

export interface ForumActorWire {
  nodeId: string
  identity: ForumIdentity
  displayName: string
  aliasId?: string
  anonHandle?: string
}

export interface ForumAttachmentWire {
  id: string
  kind: 'image' | 'video'
  name: string
  mime: string
  size: number
  sha256: string
  width?: number
  height?: number
  durationMs?: number
}

export interface ForumPostWire {
  id: string
  board: ForumBoard
  title: string
  body: string
  author: ForumActorWire
  revision: number
  createdAt: number
  updatedAt: number
  deleted?: true
  attachments: ForumAttachmentWire[]
  /** 仅用于转发去重；接收方写库时重置为 0。 */
  hops?: number
}

export interface ForumReplyWire {
  id: string
  postId: string
  body: string
  author: ForumActorWire
  revision: number
  createdAt: number
  updatedAt: number
  deleted?: true
  replyToSeq?: number
  attachments: ForumAttachmentWire[]
  hops?: number
}

/** 浏览足迹：每个节点对每帖只记一次，作者本人不计入浏览量。 */
export interface ForumViewWire {
  postId: string
  nodeId: string
  viewedAt: number
}

export interface ForumReactionWire {
  targetKind: 'post' | 'reply'
  targetId: string
  emoji: ForumEmoji | null
  actor: ForumActorWire
  updatedAt: number
}

export type ForumPayload =
  | { op: 'hello'; watermark: number }
  | { op: 'pull'; since: number; limit: number }
  | {
      op: 'batch'
      posts: ForumPostWire[]
      replies: ForumReplyWire[]
      reactions: ForumReactionWire[]
      /** 1.15.1 起才有；旧端不带此键。 */
      views?: ForumViewWire[]
      cursor: number
      more: boolean
    }
  | {
      op: 'upsert'
      post?: ForumPostWire
      reply?: ForumReplyWire
      reaction?: ForumReactionWire
      view?: ForumViewWire
    }
  | { op: 'tombstone'; kind: 'post' | 'reply'; id: string; revision: number; updatedAt: number }
  | { op: 'media-request'; attachmentId: string }
  | { op: 'media-answer'; attachmentId: string; accepted: boolean }

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/
const HASH_RE = /^[a-f0-9]{64}$/
const MIME_RE = /^image\/(?:png|jpeg|webp|gif)$|^video\/(?:mp4|webm)$/

export function isForumBoard(value: unknown): value is ForumBoard {
  return (FORUM_BOARDS as readonly unknown[]).includes(value)
}

export function isForumIdentity(value: unknown): value is ForumIdentity {
  return (FORUM_IDENTITIES as readonly unknown[]).includes(value)
}

export function isForumEmoji(value: unknown): value is ForumEmoji {
  return (FORUM_EMOJI as readonly unknown[]).includes(value)
}

export function isForumId(value: unknown): value is string {
  return typeof value === 'string' && ID_RE.test(value)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isInt(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max
}

function isStr(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= max
}

function hasOnlyKeys(record: Record<string, unknown>, keys: readonly string[]): boolean {
  return Object.keys(record).every((key) => keys.includes(key))
}

/**
 * 匿名句柄的展示格式。派生在主进程完成（HMAC(nodeSecret, postId)），
 * 这里只负责校验与格式化，避免渲染层引入 node:crypto。
 */
export function isForumAnonHandle(value: unknown): value is string {
  return typeof value === 'string' && /^[A-F0-9]{4}$/.test(value)
}

/** 匿名/别名作者的稳定键，用于本地屏蔽；匿名帖没有稳定身份，返回 null。 */
export function forumAuthorKey(actor: Pick<ForumActorWire, 'identity' | 'nodeId' | 'aliasId'>): string | null {
  if (actor.identity === 'anon') return null
  if (actor.identity === 'alias') return actor.aliasId ? `alias:${actor.aliasId}` : null
  return `node:${actor.nodeId}`
}

function validateActor(value: unknown): value is ForumActorWire {
  if (!isRecord(value)) return false
  if (!hasOnlyKeys(value, ['nodeId', 'identity', 'displayName', 'aliasId', 'anonHandle'])) return false
  if (!isForumId(value.nodeId)) return false
  if (!isForumIdentity(value.identity)) return false
  if (!isStr(value.displayName, FORUM_LIMITS.displayName)) return false
  if (value.identity === 'alias' && !isForumId(value.aliasId)) return false
  if (value.identity === 'anon' && !isForumAnonHandle(value.anonHandle)) {
    return false
  }
  if (value.identity !== 'alias' && value.aliasId !== undefined) return false
  if (value.identity !== 'anon' && value.anonHandle !== undefined) return false
  return true
}

function validateAttachment(value: unknown): value is ForumAttachmentWire {
  if (!isRecord(value)) return false
  if (
    !hasOnlyKeys(value, ['id', 'kind', 'name', 'mime', 'size', 'sha256', 'width', 'height', 'durationMs'])
  ) {
    return false
  }
  if (!isForumId(value.id)) return false
  if (value.kind !== 'image' && value.kind !== 'video') return false
  if (!isStr(value.name, 200)) return false
  if (typeof value.mime !== 'string' || !MIME_RE.test(value.mime)) return false
  if (!isInt(value.size, 1, FORUM_LIMITS.totalAttachmentBytes)) return false
  if (value.kind === 'image' && value.size > FORUM_LIMITS.imageBytes) return false
  if (value.kind === 'video' && value.size > FORUM_LIMITS.videoBytes) return false
  if (typeof value.sha256 !== 'string' || !HASH_RE.test(value.sha256)) return false
  if (value.width !== undefined && !isInt(value.width, 1, 20_000)) return false
  if (value.height !== undefined && !isInt(value.height, 1, 20_000)) return false
  if (value.durationMs !== undefined && !isInt(value.durationMs, 0, 24 * 60 * 60 * 1000)) return false
  return true
}

function validateAttachmentList(value: unknown): value is ForumAttachmentWire[] {
  if (!Array.isArray(value) || value.length > FORUM_LIMITS.attachments) return false
  if (!value.every(validateAttachment)) return false
  return value.reduce((sum, item) => sum + item.size, 0) <= FORUM_LIMITS.totalAttachmentBytes
}

function validatePost(value: unknown): value is ForumPostWire {
  if (!isRecord(value)) return false
  if (
    !hasOnlyKeys(value, [
      'id',
      'board',
      'title',
      'body',
      'author',
      'revision',
      'createdAt',
      'updatedAt',
      'deleted',
      'attachments',
      'hops'
    ])
  ) {
    return false
  }
  return (
    isForumId(value.id) &&
    isForumBoard(value.board) &&
    isStr(value.title, FORUM_LIMITS.title) &&
    typeof value.body === 'string' &&
    value.body.length <= FORUM_LIMITS.body &&
    validateActor(value.author) &&
    isInt(value.revision, 1, 1_000_000) &&
    isInt(value.createdAt, 1, Number.MAX_SAFE_INTEGER) &&
    isInt(value.updatedAt, 1, Number.MAX_SAFE_INTEGER) &&
    (value.deleted === undefined || value.deleted === true) &&
    validateAttachmentList(value.attachments) &&
    (value.hops === undefined || isInt(value.hops, 0, FORUM_LIMITS.maxHops))
  )
}

function validateReply(value: unknown): value is ForumReplyWire {
  if (!isRecord(value)) return false
  if (
    !hasOnlyKeys(value, [
      'id',
      'postId',
      'body',
      'author',
      'revision',
      'createdAt',
      'updatedAt',
      'deleted',
      'replyToSeq',
      'attachments',
      'hops'
    ])
  ) {
    return false
  }
  return (
    isForumId(value.id) &&
    isForumId(value.postId) &&
    typeof value.body === 'string' &&
    value.body.length <= FORUM_LIMITS.body &&
    validateActor(value.author) &&
    isInt(value.revision, 1, 1_000_000) &&
    isInt(value.createdAt, 1, Number.MAX_SAFE_INTEGER) &&
    isInt(value.updatedAt, 1, Number.MAX_SAFE_INTEGER) &&
    (value.deleted === undefined || value.deleted === true) &&
    (value.replyToSeq === undefined || isInt(value.replyToSeq, 1, 1_000_000)) &&
    validateAttachmentList(value.attachments) &&
    (value.hops === undefined || isInt(value.hops, 0, FORUM_LIMITS.maxHops))
  )
}

function validateView(value: unknown): value is ForumViewWire {
  if (!isRecord(value)) return false
  if (!hasOnlyKeys(value, ['postId', 'nodeId', 'viewedAt'])) return false
  return (
    isForumId(value.postId) &&
    isForumId(value.nodeId) &&
    isInt(value.viewedAt, 1, Number.MAX_SAFE_INTEGER)
  )
}

function validateReaction(value: unknown): value is ForumReactionWire {
  if (!isRecord(value)) return false
  if (!hasOnlyKeys(value, ['targetKind', 'targetId', 'emoji', 'actor', 'updatedAt'])) return false
  return (
    (value.targetKind === 'post' || value.targetKind === 'reply') &&
    isForumId(value.targetId) &&
    (value.emoji === null || isForumEmoji(value.emoji)) &&
    validateActor(value.actor) &&
    isInt(value.updatedAt, 1, Number.MAX_SAFE_INTEGER)
  )
}

/** 入站白名单：任何未知字段或越界值都拒绝整条。 */
export function validateForumPayload(payload: unknown): payload is ForumPayload {
  if (!isRecord(payload)) return false
  const op = payload.op
  if (op === 'hello') {
    return (
      hasOnlyKeys(payload, ['op', 'watermark']) &&
      isInt(payload.watermark, 0, Number.MAX_SAFE_INTEGER)
    )
  }
  if (op === 'pull') {
    return (
      hasOnlyKeys(payload, ['op', 'since', 'limit']) &&
      isInt(payload.since, 0, Number.MAX_SAFE_INTEGER) &&
      isInt(payload.limit, 1, FORUM_LIMITS.batchItems)
    )
  }
  if (op === 'batch') {
    if (!hasOnlyKeys(payload, ['op', 'posts', 'replies', 'reactions', 'views', 'cursor', 'more'])) return false
    if (
      !Array.isArray(payload.posts) ||
      !Array.isArray(payload.replies) ||
      !Array.isArray(payload.reactions)
    ) {
      return false
    }
    // views 是 1.15.1 新增的可选键：旧端 batch 不带它，必须照常接受，
    // 否则新端会把旧端的整包判为非法，一条都收不到。
    if (payload.views !== undefined && !Array.isArray(payload.views)) return false
    const views = (payload.views ?? []) as unknown[]
    if (
      payload.posts.length + payload.replies.length + payload.reactions.length + views.length >
      FORUM_LIMITS.batchItems
    ) {
      return false
    }
    return (
      payload.posts.every(validatePost) &&
      payload.replies.every(validateReply) &&
      payload.reactions.every(validateReaction) &&
      views.every(validateView) &&
      isInt(payload.cursor, 0, Number.MAX_SAFE_INTEGER) &&
      typeof payload.more === 'boolean'
    )
  }
  if (op === 'upsert') {
    if (!hasOnlyKeys(payload, ['op', 'post', 'reply', 'reaction', 'view'])) return false
    const provided = [payload.post, payload.reply, payload.reaction, payload.view].filter(
      (item) => item !== undefined
    )
    if (provided.length !== 1) return false
    if (payload.post !== undefined) return validatePost(payload.post)
    if (payload.reply !== undefined) return validateReply(payload.reply)
    if (payload.view !== undefined) return validateView(payload.view)
    return validateReaction(payload.reaction)
  }
  if (op === 'tombstone') {
    return (
      hasOnlyKeys(payload, ['op', 'kind', 'id', 'revision', 'updatedAt']) &&
      (payload.kind === 'post' || payload.kind === 'reply') &&
      isForumId(payload.id) &&
      isInt(payload.revision, 1, 1_000_000) &&
      isInt(payload.updatedAt, 1, Number.MAX_SAFE_INTEGER)
    )
  }
  if (op === 'media-request') {
    return hasOnlyKeys(payload, ['op', 'attachmentId']) && isForumId(payload.attachmentId)
  }
  if (op === 'media-answer') {
    return (
      hasOnlyKeys(payload, ['op', 'attachmentId', 'accepted']) &&
      isForumId(payload.attachmentId) &&
      typeof payload.accepted === 'boolean'
    )
  }
  return false
}

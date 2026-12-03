import type DatabaseT from 'better-sqlite3'
import { toFtsQuery, toFtsTokens } from './fts'
import type {
  ForumAttachmentWire,
  ForumBoard,
  ForumEmoji,
  ForumIdentity,
  ForumPostWire,
  ForumReactionWire,
  ForumReplyWire
} from '../../shared/forum'

export interface ForumAttachmentRecord extends ForumAttachmentWire {
  postId: string | null
  replyId: string | null
  localPath: string | null
  cacheState: 'missing' | 'fetching' | 'ready' | 'failed'
}

export interface ForumPostRecord {
  id: string
  board: ForumBoard
  title: string
  body: string
  authorNodeId: string
  identity: ForumIdentity
  displayName: string
  anonHandle: string | null
  aliasId: string | null
  revision: number
  createdAt: number
  updatedAt: number
  deleted: boolean
  syncState: 'pending' | 'synced'
  replyCount: number
  lastReplyTs: number
  viewCount: number
  attachments: ForumAttachmentRecord[]
  reactions: ForumReactionSummary[]
}

export interface ForumReplyRecord {
  id: string
  postId: string
  body: string
  authorNodeId: string
  identity: ForumIdentity
  displayName: string
  anonHandle: string | null
  aliasId: string | null
  replyToSeq: number | null
  revision: number
  createdAt: number
  updatedAt: number
  deleted: boolean
  syncState: 'pending' | 'synced'
  attachments: ForumAttachmentRecord[]
  reactions: ForumReactionSummary[]
}

export interface ForumReactionSummary {
  emoji: ForumEmoji
  count: number
  actors: Array<{ displayName: string; identity: ForumIdentity }>
}

export interface ForumReactionRecord {
  targetKind: 'post' | 'reply'
  targetId: string
  emoji: ForumEmoji
  actorNodeId: string
  actorKey: string
  identity: ForumIdentity
  displayName: string
  createdAt: number
  updatedAt: number
}

export interface ForumListRow {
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

export interface ForumListQuery {
  board?: ForumBoard
  sort: 'latest' | 'active' | 'mine' | 'replied'
  viewerNodeId: string
  cursor?: string
  limit: number
}

interface PostRow {
  id: string
  board: string
  title: string
  body: string
  author_node_id: string
  identity: string
  display_name: string
  anon_handle: string | null
  alias_id: string | null
  revision: number
  created_ts: number
  updated_ts: number
  deleted: number
  sync_state: string
  reply_count: number
  last_reply_ts: number
  view_count: number
}

interface ReplyRow {
  id: string
  post_id: string
  body: string
  author_node_id: string
  identity: string
  display_name: string
  anon_handle: string | null
  alias_id: string | null
  reply_to_seq: number | null
  revision: number
  created_ts: number
  updated_ts: number
  deleted: number
  sync_state: string
}

interface AttachmentRow {
  id: string
  post_id: string | null
  reply_id: string | null
  kind: string
  name: string
  mime: string
  size: number
  width: number | null
  height: number | null
  duration_ms: number | null
  sha256: string
  local_path: string | null
  cache_state: string
}

interface ReactionRow {
  target_kind: string
  target_id: string
  emoji: string
  actor_node_id: string
  actor_key: string
  identity: string
  display_name: string
  created_ts: number
  updated_ts: number
}

function toAttachment(row: AttachmentRow): ForumAttachmentRecord {
  return {
    id: row.id,
    kind: row.kind === 'video' ? 'video' : 'image',
    name: row.name,
    mime: row.mime,
    size: row.size,
    sha256: row.sha256,
    ...(row.width === null ? {} : { width: row.width }),
    ...(row.height === null ? {} : { height: row.height }),
    ...(row.duration_ms === null ? {} : { durationMs: row.duration_ms }),
    postId: row.post_id,
    replyId: row.reply_id,
    localPath: row.local_path,
    cacheState:
      row.cache_state === 'ready' || row.cache_state === 'fetching' || row.cache_state === 'failed'
        ? row.cache_state
        : 'missing'
  }
}

function toReaction(row: ReactionRow): ForumReactionRecord {
  return {
    targetKind: row.target_kind === 'reply' ? 'reply' : 'post',
    targetId: row.target_id,
    emoji: row.emoji as ForumEmoji,
    actorNodeId: row.actor_node_id,
    actorKey: row.actor_key,
    identity: row.identity as ForumIdentity,
    displayName: row.display_name,
    createdAt: row.created_ts,
    updatedAt: row.updated_ts
  }
}

export class ForumRepo {
  private readonly listLatest: DatabaseT.Statement
  private readonly listActive: DatabaseT.Statement
  private readonly listMine: DatabaseT.Statement
  private readonly listReplied: DatabaseT.Statement
  private readonly listByBoardLatest: DatabaseT.Statement
  private readonly listByBoardActive: DatabaseT.Statement
  private readonly listByBoardMine: DatabaseT.Statement
  private readonly listByBoardReplied: DatabaseT.Statement

  constructor(private readonly db: DatabaseT.Database) {
    const base = `
      SELECT p.id, p.board, p.title, p.body, p.identity, p.display_name, p.reply_count,
             p.updated_ts, p.last_reply_ts,
             (SELECT COUNT(*) FROM forum_views v
               WHERE v.post_id = p.id AND v.node_id <> p.author_node_id) AS view_count,
             (SELECT COUNT(*) FROM forum_reactions r
               WHERE r.target_kind = 'post' AND r.target_id = p.id AND r.emoji = 'like') AS like_count,
             CASE
               WHEN p.author_node_id = ? THEN 1
               WHEN EXISTS (SELECT 1 FROM forum_reads r WHERE r.post_id = p.id AND r.read_ts >= p.updated_ts) THEN 1
               ELSE 0
             END AS is_read
        FROM forum_posts p
       WHERE p.deleted = 0
         AND NOT EXISTS (SELECT 1 FROM forum_hidden h WHERE h.post_id = p.id)
         AND NOT EXISTS (
           SELECT 1 FROM forum_blocks b
            WHERE b.author_key = 'node:' || p.author_node_id
               OR (p.alias_id IS NOT NULL AND b.author_key = 'alias:' || p.alias_id)
         )`
    this.listLatest = db.prepare(`${base} ORDER BY p.updated_ts DESC, p.id DESC LIMIT ?`)
    this.listActive = db.prepare(`${base} ORDER BY MAX(p.updated_ts, p.last_reply_ts) DESC, p.id DESC LIMIT ?`)
    this.listMine = db.prepare(`${base} AND p.author_node_id = ? ORDER BY p.created_ts DESC, p.id DESC LIMIT ?`)
    this.listReplied = db.prepare(
      `${base} AND EXISTS (
         SELECT 1 FROM forum_replies r2
          WHERE r2.post_id = p.id AND r2.deleted = 0 AND r2.author_node_id = ?
       ) ORDER BY p.updated_ts DESC, p.id DESC LIMIT ?`
    )
    this.listByBoardLatest = db.prepare(`${base} AND p.board = ? ORDER BY p.updated_ts DESC, p.id DESC LIMIT ?`)
    this.listByBoardActive = db.prepare(
      `${base} AND p.board = ? ORDER BY MAX(p.updated_ts, p.last_reply_ts) DESC, p.id DESC LIMIT ?`
    )
    this.listByBoardMine = db.prepare(
      `${base} AND p.board = ? AND p.author_node_id = ? ORDER BY p.created_ts DESC, p.id DESC LIMIT ?`
    )
    this.listByBoardReplied = db.prepare(
      `${base} AND p.board = ? AND EXISTS (
         SELECT 1 FROM forum_replies r2
          WHERE r2.post_id = p.id AND r2.deleted = 0 AND r2.author_node_id = ?
       ) ORDER BY p.updated_ts DESC, p.id DESC LIMIT ?`
    )
  }

  list(query: ForumListQuery): ForumListRow[] {
    const limit = Math.min(Math.max(1, query.limit), 100)
    let rows: unknown[]
    if (query.board) {
      if (query.sort === 'mine') rows = this.listByBoardMine.all(query.viewerNodeId, query.board, query.viewerNodeId, limit)
      else if (query.sort === 'replied') rows = this.listByBoardReplied.all(query.viewerNodeId, query.board, query.viewerNodeId, limit)
      else if (query.sort === 'active') rows = this.listByBoardActive.all(query.viewerNodeId, query.board, limit)
      else rows = this.listByBoardLatest.all(query.viewerNodeId, query.board, limit)
    } else if (query.sort === 'mine') rows = this.listMine.all(query.viewerNodeId, query.viewerNodeId, limit)
    else if (query.sort === 'replied') rows = this.listReplied.all(query.viewerNodeId, query.viewerNodeId, limit)
    else if (query.sort === 'active') rows = this.listActive.all(query.viewerNodeId, limit)
    else rows = this.listLatest.all(query.viewerNodeId, limit)
    return rows.map((raw) => {
      const row = raw as Record<string, unknown>
      const body = typeof row.body === 'string' ? row.body : ''
      return {
        id: String(row.id),
        board: String(row.board) as ForumBoard,
        title: String(row.title),
        excerpt: body.replace(/\s+/g, ' ').slice(0, 140),
        identity: String(row.identity) as ForumIdentity,
        displayName: String(row.display_name),
        replyCount: Number(row.reply_count) || 0,
        likeCount: Number(row.like_count) || 0,
        viewCount: Number(row.view_count) || 0,
        updatedAt: Number(row.updated_ts) || 0,
        lastReplyTs: Number(row.last_reply_ts) || 0,
        unread: Number(row.is_read) !== 1
      }
    })
  }

  getPost(id: string): ForumPostRecord | null {
    const row = this.db
      .prepare(
        `SELECT id, board, title, body, author_node_id, identity, display_name, anon_handle, alias_id,
                revision, created_ts, updated_ts, deleted, sync_state, reply_count, last_reply_ts
           FROM forum_posts WHERE id = ?`
      )
      .get(id) as PostRow | undefined
    if (!row) return null
    return {
      id: row.id,
      board: row.board as ForumBoard,
      title: row.title,
      body: row.body,
      authorNodeId: row.author_node_id,
      identity: row.identity as ForumIdentity,
      displayName: row.display_name,
      anonHandle: row.anon_handle,
      aliasId: row.alias_id,
      revision: row.revision,
      createdAt: row.created_ts,
      updatedAt: row.updated_ts,
      deleted: row.deleted === 1,
      syncState: row.sync_state === 'synced' ? 'synced' : 'pending',
      replyCount: row.reply_count,
      lastReplyTs: row.last_reply_ts,
      viewCount: this.viewCount(row.id, row.author_node_id),
      attachments: this.attachments('post', row.id),
      reactions: this.reactions('post', row.id)
    }
  }

  listReplies(postId: string, limit: number, cursor?: number): ForumReplyRecord[] {
    const rows = this.db
      .prepare(
        `SELECT id, post_id, body, author_node_id, identity, display_name, anon_handle, alias_id,
                reply_to_seq, revision, created_ts, updated_ts, deleted, sync_state
           FROM forum_replies
          WHERE post_id = ? AND deleted = 0 ${cursor ? 'AND created_ts > ?' : ''}
          ORDER BY created_ts ASC, id ASC
          LIMIT ?`
      )
      .all(...(cursor ? [postId, cursor, limit] : [postId, limit])) as ReplyRow[]
    return rows.map((row) => ({
      id: row.id,
      postId: row.post_id,
      body: row.body,
      authorNodeId: row.author_node_id,
      identity: row.identity as ForumIdentity,
      displayName: row.display_name,
      anonHandle: row.anon_handle,
      aliasId: row.alias_id,
      replyToSeq: row.reply_to_seq,
      revision: row.revision,
      createdAt: row.created_ts,
      updatedAt: row.updated_ts,
      deleted: row.deleted === 1,
      syncState: row.sync_state === 'synced' ? 'synced' : 'pending',
      attachments: this.attachments('reply', row.id),
      reactions: this.reactions('reply', row.id)
    }))
  }

  getReply(id: string): ForumReplyRecord | null {
    const row = this.db
      .prepare(
        `SELECT id, post_id, body, author_node_id, identity, display_name, anon_handle, alias_id,
                reply_to_seq, revision, created_ts, updated_ts, deleted, sync_state
           FROM forum_replies WHERE id = ?`
      )
      .get(id) as ReplyRow | undefined
    if (!row) return null
    return {
      id: row.id,
      postId: row.post_id,
      body: row.body,
      authorNodeId: row.author_node_id,
      identity: row.identity as ForumIdentity,
      displayName: row.display_name,
      anonHandle: row.anon_handle,
      aliasId: row.alias_id,
      replyToSeq: row.reply_to_seq,
      revision: row.revision,
      createdAt: row.created_ts,
      updatedAt: row.updated_ts,
      deleted: row.deleted === 1,
      syncState: row.sync_state === 'synced' ? 'synced' : 'pending',
      attachments: this.attachments('reply', row.id),
      reactions: this.reactions('reply', row.id)
    }
  }

  attachments(kind: 'post' | 'reply', id: string): ForumAttachmentRecord[] {
    const column = kind === 'post' ? 'post_id' : 'reply_id'
    const rows = this.db
      .prepare(
        `SELECT id, post_id, reply_id, kind, name, mime, size, width, height, duration_ms,
                sha256, local_path, cache_state
           FROM forum_attachments WHERE ${column} = ? ORDER BY created_ts ASC`
      )
      .all(id) as AttachmentRow[]
    return rows.map(toAttachment)
  }

  getAttachment(id: string): ForumAttachmentRecord | null {
    const row = this.db
      .prepare(
        `SELECT id, post_id, reply_id, kind, name, mime, size, width, height, duration_ms,
                sha256, local_path, cache_state
           FROM forum_attachments WHERE id = ?`
      )
      .get(id) as AttachmentRow | undefined
    return row ? toAttachment(row) : null
  }

  reactions(kind: 'post' | 'reply', id: string): ForumReactionSummary[] {
    const rows = this.db
      .prepare(
        `SELECT target_kind, target_id, emoji, actor_node_id, actor_key, identity, display_name,
                created_ts, updated_ts
           FROM forum_reactions WHERE target_kind = ? AND target_id = ?
          ORDER BY updated_ts DESC`
      )
      .all(kind, id) as ReactionRow[]
    const byEmoji = new Map<ForumEmoji, ForumReactionSummary>()
    for (const row of rows.map(toReaction)) {
      const current = byEmoji.get(row.emoji) ?? { emoji: row.emoji, count: 0, actors: [] }
      current.count += 1
      current.actors.push({ displayName: row.displayName, identity: row.identity })
      byEmoji.set(row.emoji, current)
    }
    return [...byEmoji.values()]
  }

  myReaction(kind: 'post' | 'reply', id: string, actorNodeId: string): ForumEmoji | null {
    const row = this.db
      .prepare(
        `SELECT emoji FROM forum_reactions
          WHERE target_kind = ? AND target_id = ? AND actor_node_id = ?`
      )
      .get(kind, id, actorNodeId) as { emoji: string } | undefined
    return row ? (row.emoji as ForumEmoji) : null
  }

  upsertPost(record: ForumPostRecord): boolean {
    const current = this.db
      .prepare('SELECT revision, updated_ts FROM forum_posts WHERE id = ?')
      .get(record.id) as { revision: number; updated_ts: number } | undefined
    if (current && (current.revision > record.revision || (current.revision === record.revision && current.updated_ts > record.updatedAt))) {
      return false
    }
    const tx = this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO forum_posts (
             id, board, title, body, author_node_id, identity, display_name, anon_handle, alias_id,
             revision, created_ts, updated_ts, deleted, sync_state, reply_count, last_reply_ts
           ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
           ON CONFLICT(id) DO UPDATE SET
             board=excluded.board, title=excluded.title, body=excluded.body,
             identity=excluded.identity, display_name=excluded.display_name,
             anon_handle=excluded.anon_handle, alias_id=excluded.alias_id,
             revision=excluded.revision, updated_ts=excluded.updated_ts,
             deleted=excluded.deleted, sync_state=excluded.sync_state`
        )
        .run(
          record.id,
          record.board,
          record.title,
          record.body,
          record.authorNodeId,
          record.identity,
          record.displayName,
          record.anonHandle,
          record.aliasId,
          record.revision,
          record.createdAt,
          record.updatedAt,
          record.deleted ? 1 : 0,
          record.syncState,
          record.replyCount,
          record.lastReplyTs
        )
      this.replaceAttachments('post', record.id, record.attachments)
      this.rebuildFts(record.id)
    })
    tx()
    return true
  }

  upsertReply(record: ForumReplyRecord): boolean {
    const current = this.db
      .prepare('SELECT revision, updated_ts FROM forum_replies WHERE id = ?')
      .get(record.id) as { revision: number; updated_ts: number } | undefined
    if (current && (current.revision > record.revision || (current.revision === record.revision && current.updated_ts > record.updatedAt))) {
      return false
    }
    const post = this.db.prepare('SELECT id FROM forum_posts WHERE id = ?').get(record.postId)
    if (!post) return false
    const tx = this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO forum_replies (
             id, post_id, body, author_node_id, identity, display_name, anon_handle, alias_id,
             reply_to_seq, revision, created_ts, updated_ts, deleted, sync_state
           ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
           ON CONFLICT(id) DO UPDATE SET
             body=excluded.body, identity=excluded.identity, display_name=excluded.display_name,
             anon_handle=excluded.anon_handle, alias_id=excluded.alias_id,
             reply_to_seq=excluded.reply_to_seq, revision=excluded.revision,
             updated_ts=excluded.updated_ts, deleted=excluded.deleted, sync_state=excluded.sync_state`
        )
        .run(
          record.id,
          record.postId,
          record.body,
          record.authorNodeId,
          record.identity,
          record.displayName,
          record.anonHandle,
          record.aliasId,
          record.replyToSeq,
          record.revision,
          record.createdAt,
          record.updatedAt,
          record.deleted ? 1 : 0,
          record.syncState
        )
      this.replaceAttachments('reply', record.id, record.attachments)
      this.refreshPostCounters(record.postId)
      this.rebuildFts(record.postId)
    })
    tx()
    return true
  }

  upsertReaction(record: ForumReactionRecord | null, kind: 'post' | 'reply', id: string, actorNodeId: string): void {
    if (!record) {
      this.db
        .prepare('DELETE FROM forum_reactions WHERE target_kind = ? AND target_id = ? AND actor_node_id = ?')
        .run(kind, id, actorNodeId)
      return
    }
    this.db
      .prepare(
        `INSERT INTO forum_reactions (
           target_kind, target_id, emoji, actor_node_id, actor_key, identity, display_name, created_ts, updated_ts
         ) VALUES (?,?,?,?,?,?,?,?,?)
         ON CONFLICT(target_kind, target_id, actor_node_id) DO UPDATE SET
           emoji=excluded.emoji, actor_key=excluded.actor_key, identity=excluded.identity,
           display_name=excluded.display_name, updated_ts=excluded.updated_ts`
      )
      .run(
        record.targetKind,
        record.targetId,
        record.emoji,
        record.actorNodeId,
        record.actorKey,
        record.identity,
        record.displayName,
        record.createdAt,
        record.updatedAt
      )
  }

  reactionCounts(kind: 'post' | 'reply', ids: string[]): Map<string, ForumReactionSummary[]> {
    const result = new Map<string, ForumReactionSummary[]>()
    if (ids.length === 0) return result
    const placeholders = ids.map(() => '?').join(',')
    const rows = this.db
      .prepare(
        `SELECT target_id, emoji, identity, display_name
           FROM forum_reactions
          WHERE target_kind = ? AND target_id IN (${placeholders})
          ORDER BY updated_ts DESC`
      )
      .all(kind, ...ids) as Array<{ target_id: string; emoji: string; identity: string; display_name: string }>
    for (const row of rows) {
      const list = result.get(row.target_id) ?? []
      let summary = list.find((item) => item.emoji === row.emoji)
      if (!summary) {
        summary = { emoji: row.emoji as ForumEmoji, count: 0, actors: [] }
        list.push(summary)
      }
      summary.count += 1
      summary.actors.push({ displayName: row.display_name, identity: row.identity as ForumIdentity })
      result.set(row.target_id, list)
    }
    return result
  }

  /** 浏览量 = 除作者外的浏览足迹数。 */
  viewCount(postId: string, authorNodeId: string): number {
    const row = this.db
      .prepare('SELECT COUNT(*) AS n FROM forum_views WHERE post_id = ? AND node_id <> ?')
      .get(postId, authorNodeId) as { n: number }
    return Number(row.n) || 0
  }

  /** 记一次浏览足迹；同节点重复打开不重复计数，作者本人不记。返回是否新写入。 */
  recordView(postId: string, nodeId: string, viewedAt: number): boolean {
    const post = this.db.prepare('SELECT author_node_id FROM forum_posts WHERE id = ?').get(postId) as
      | { author_node_id: string }
      | undefined
    if (!post) return false
    if (post.author_node_id === nodeId) return false
    const result = this.db
      .prepare('INSERT OR IGNORE INTO forum_views (post_id, node_id, viewed_ts) VALUES (?,?,?)')
      .run(postId, nodeId, viewedAt)
    return result.changes > 0
  }

  viewsSince(since: number, limit: number): Array<{ postId: string; nodeId: string; viewedAt: number }> {
    return (
      this.db
        .prepare(
          `SELECT post_id, node_id, viewed_ts FROM forum_views
            WHERE viewed_ts > ? ORDER BY viewed_ts ASC, post_id ASC LIMIT ?`
        )
        .all(since, limit) as Array<{ post_id: string; node_id: string; viewed_ts: number }>
    ).map((row) => ({ postId: row.post_id, nodeId: row.node_id, viewedAt: row.viewed_ts }))
  }

  markRead(postId: string, ts: number): void {
    this.db
      .prepare(
        `INSERT INTO forum_reads (post_id, read_ts, last_seq) VALUES (?,?,0)
         ON CONFLICT(post_id) DO UPDATE SET read_ts = MAX(forum_reads.read_ts, excluded.read_ts)`
      )
      .run(postId, ts)
  }

  unreadCount(viewerNodeId: string): number {
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS n FROM forum_posts p
          WHERE p.deleted = 0
            AND p.author_node_id <> ?
            AND NOT EXISTS (SELECT 1 FROM forum_hidden h WHERE h.post_id = p.id)
            AND NOT EXISTS (
              SELECT 1 FROM forum_blocks b
               WHERE b.author_key = 'node:' || p.author_node_id
                  OR (p.alias_id IS NOT NULL AND b.author_key = 'alias:' || p.alias_id)
            )
            AND NOT EXISTS (
              SELECT 1 FROM forum_reads r WHERE r.post_id = p.id AND r.read_ts >= p.updated_ts
            )`
      )
      .get(viewerNodeId) as { n: number }
    return row.n
  }

  setHidden(postId: string, hidden: boolean): void {
    if (hidden) {
      this.db.prepare('INSERT OR REPLACE INTO forum_hidden (post_id, created_ts) VALUES (?,?)').run(postId, Date.now())
    } else {
      this.db.prepare('DELETE FROM forum_hidden WHERE post_id = ?').run(postId)
    }
  }

  setBlocked(authorKey: string, blocked: boolean): void {
    if (blocked) {
      this.db
        .prepare('INSERT OR REPLACE INTO forum_blocks (author_key, created_ts) VALUES (?,?)')
        .run(authorKey, Date.now())
    } else {
      this.db.prepare('DELETE FROM forum_blocks WHERE author_key = ?').run(authorKey)
    }
  }

  blocks(): string[] {
    return (this.db.prepare('SELECT author_key FROM forum_blocks ORDER BY created_ts DESC').all() as Array<{
      author_key: string
    }>).map((row) => row.author_key)
  }

  hidden(): string[] {
    return (this.db.prepare('SELECT post_id FROM forum_hidden ORDER BY created_ts DESC').all() as Array<{
      post_id: string
    }>).map((row) => row.post_id)
  }

  /**
   * 本机变更日志的最大序号。序号只在本机自增、与时钟无关：
   * 旧版拿墙上时间当游标，两台机器时钟一偏，对方离线期间的新帖会被永久跳过。
   */
  watermark(): number {
    const row = this.db.prepare('SELECT MAX(seq) AS seq FROM forum_changes').get() as { seq: number | null }
    return row.seq ?? 0
  }

  /** 记一条本机变更，供增量同步按序号取用。 */
  appendChange(kind: 'post' | 'reply' | 'reaction' | 'view', targetId: string, actorNodeId: string): number {
    const result = this.db
      .prepare('INSERT INTO forum_changes (kind, target_id, actor_node_id, at) VALUES (?,?,?,?)')
      .run(kind, targetId, actorNodeId, Date.now())
    return Number(result.lastInsertRowid) || 0
  }

  changesSince(since: number, limit: number): {
    posts: ForumPostRecord[]
    replies: ForumReplyRecord[]
    reactions: ForumReactionRecord[]
    views: Array<{ postId: string; nodeId: string; viewedAt: number }>
    cursor: number
    more: boolean
  } {
    const rows = this.db
      .prepare(
        `SELECT seq, kind, target_id, actor_node_id FROM forum_changes
          WHERE seq > ? ORDER BY seq ASC LIMIT ?`
      )
      .all(since, limit) as Array<{ seq: number; kind: string; target_id: string; actor_node_id: string }>

    const posts: ForumPostRecord[] = []
    const replies: ForumReplyRecord[] = []
    const reactions: ForumReactionRecord[] = []
    const views: Array<{ postId: string; nodeId: string; viewedAt: number }> = []
    const seen = new Set<string>()
    let cursor = since

    for (const row of rows) {
      cursor = row.seq
      const key = `${row.kind}:${row.target_id}:${row.actor_node_id}`
      if (seen.has(key)) continue
      seen.add(key)
      if (row.kind === 'post') {
        const post = this.getPost(row.target_id)
        if (post) posts.push(post)
      } else if (row.kind === 'reply') {
        const reply = this.getReply(row.target_id)
        if (reply) replies.push(reply)
      } else if (row.kind === 'reaction') {
        const found = this.db
          .prepare(
            `SELECT target_kind, target_id, emoji, actor_node_id, actor_key, identity, display_name,
                    created_ts, updated_ts
               FROM forum_reactions
              WHERE target_id = ? AND actor_node_id = ? LIMIT 1`
          )
          .get(row.target_id, row.actor_node_id) as ReactionRow | undefined
        if (found) reactions.push(toReaction(found))
      } else {
        const found = this.db
          .prepare('SELECT post_id, node_id, viewed_ts FROM forum_views WHERE post_id = ? AND node_id = ?')
          .get(row.target_id, row.actor_node_id) as
          | { post_id: string; node_id: string; viewed_ts: number }
          | undefined
        if (found) views.push({ postId: found.post_id, nodeId: found.node_id, viewedAt: found.viewed_ts })
      }
    }

    return {
      posts,
      replies,
      reactions,
      views,
      cursor,
      more: rows.length >= limit
    }
  }

  search(query: string, limit: number): Array<{
    postId: string
    title: string
    board: ForumBoard
    snippet: string
  }> {
    const fts = toFtsQuery(query)
    if (!fts) return []
    const rows = this.db
      .prepare(
        `SELECT f.post_id AS post_id, p.title AS title, p.board AS board, p.body AS body
           FROM forum_fts f
           JOIN forum_posts p ON p.id = f.post_id
          WHERE forum_fts MATCH ? AND p.deleted = 0
          ORDER BY p.updated_ts DESC
          LIMIT ?`
      )
      .all(fts, Math.min(Math.max(1, limit), 50)) as Array<{
      post_id: string
      title: string
      board: string
      body: string
    }>
    // FTS 列存的是按字切分后的文本，直接 snippet() 会带空格；这里回到原文截取。
    const needle = query.trim()
    return rows.map((row) => ({
      postId: row.post_id,
      title: row.title,
      board: row.board as ForumBoard,
      snippet: excerptAround(row.body, needle)
    }))
  }

  /** 待同步的本地内容，用于上线补发。 */
  pendingPosts(limit: number): ForumPostRecord[] {
    const rows = this.db
      .prepare(`SELECT id FROM forum_posts WHERE sync_state = 'pending' ORDER BY updated_ts ASC LIMIT ?`)
      .all(limit) as Array<{ id: string }>
    return rows.map((row) => this.getPost(row.id)).filter((item): item is ForumPostRecord => item !== null)
  }

  pendingReplies(limit: number): ForumReplyRecord[] {
    const rows = this.db
      .prepare(
        `SELECT id, post_id, body, author_node_id, identity, display_name, anon_handle, alias_id,
                reply_to_seq, revision, created_ts, updated_ts, deleted, sync_state
           FROM forum_replies WHERE sync_state = 'pending' ORDER BY updated_ts ASC LIMIT ?`
      )
      .all(limit) as ReplyRow[]
    return rows.map((row) => ({
      id: row.id,
      postId: row.post_id,
      body: row.body,
      authorNodeId: row.author_node_id,
      identity: row.identity as ForumIdentity,
      displayName: row.display_name,
      anonHandle: row.anon_handle,
      aliasId: row.alias_id,
      replyToSeq: row.reply_to_seq,
      revision: row.revision,
      createdAt: row.created_ts,
      updatedAt: row.updated_ts,
      deleted: row.deleted === 1,
      syncState: row.sync_state === 'synced' ? 'synced' : 'pending',
      attachments: this.attachments('reply', row.id),
      reactions: this.reactions('reply', row.id)
    }))
  }

  markSynced(kind: 'post' | 'reply', id: string): void {
    this.db
      .prepare(`UPDATE forum_${kind === 'post' ? 'posts' : 'replies'} SET sync_state = 'synced' WHERE id = ?`)
      .run(id)
  }

  setAttachmentCache(
    id: string,
    patch: { localPath?: string | null; cacheState?: 'missing' | 'fetching' | 'ready' | 'failed' }
  ): void {
    const current = this.getAttachment(id)
    if (!current) return
    this.db
      .prepare('UPDATE forum_attachments SET local_path = ?, cache_state = ? WHERE id = ?')
      .run(
        patch.localPath === undefined ? current.localPath : patch.localPath,
        patch.cacheState ?? current.cacheState,
        id
      )
  }

  deleteLocal(kind: 'post' | 'reply', id: string): void {
    if (kind === 'post') {
      this.db.prepare('DELETE FROM forum_posts WHERE id = ?').run(id)
    } else {
      this.db.prepare('DELETE FROM forum_replies WHERE id = ?').run(id)
    }
  }

  meta(key: string): string | null {
    const row = this.db.prepare('SELECT value FROM forum_meta WHERE key = ?').get(key) as
      | { value: string }
      | undefined
    return row?.value ?? null
  }

  setMeta(key: string, value: string): void {
    this.db
      .prepare('INSERT INTO forum_meta (key, value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .run(key, value)
  }

  /** 已推送到某对端的序号；未知对端返回 0（从第一条变更开始补发）。 */
  peerWatermark(peerId: string): number {
    const row = this.db
      .prepare('SELECT last_sync_ts FROM forum_sync_peers WHERE peer_id = ?')
      .get(peerId) as { last_sync_ts: number } | undefined
    return row?.last_sync_ts ?? 0
  }

  setPeerWatermark(peerId: string, ts: number): void {
    this.db
      .prepare(
        `INSERT INTO forum_sync_peers (peer_id, last_sync_ts, last_ok_ts) VALUES (?,?,?)
         ON CONFLICT(peer_id) DO UPDATE SET last_sync_ts = excluded.last_sync_ts, last_ok_ts = excluded.last_ok_ts`
      )
      .run(peerId, ts, Date.now())
  }

  private replaceAttachments(kind: 'post' | 'reply', id: string, attachments: ForumAttachmentRecord[]): void {
    const column = kind === 'post' ? 'post_id' : 'reply_id'
    this.db.prepare(`DELETE FROM forum_attachments WHERE ${column} = ?`).run(id)
    const insert = this.db.prepare(
      `INSERT INTO forum_attachments (
         id, post_id, reply_id, kind, name, mime, size, width, height, duration_ms,
         sha256, local_path, cache_state, created_ts
       ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
    )
    const now = Date.now()
    for (const item of attachments) {
      insert.run(
        item.id,
        kind === 'post' ? id : null,
        kind === 'reply' ? id : null,
        item.kind,
        item.name,
        item.mime,
        item.size,
        item.width ?? null,
        item.height ?? null,
        item.durationMs ?? null,
        item.sha256,
        item.localPath,
        item.cacheState,
        now
      )
    }
  }

  private refreshPostCounters(postId: string): void {
    this.db
      .prepare(
        `UPDATE forum_posts SET
           reply_count = (SELECT COUNT(*) FROM forum_replies WHERE post_id = ? AND deleted = 0),
           last_reply_ts = COALESCE((SELECT MAX(created_ts) FROM forum_replies WHERE post_id = ? AND deleted = 0), 0)
         WHERE id = ?`
      )
      .run(postId, postId, postId)
  }

  private rebuildFts(postId: string): void {
    this.db.prepare('DELETE FROM forum_fts WHERE post_id = ?').run(postId)
    const post = this.db
      .prepare('SELECT title, body FROM forum_posts WHERE id = ? AND deleted = 0')
      .get(postId) as { title: string; body: string } | undefined
    if (!post) return
    const replies = this.db
      .prepare('SELECT body FROM forum_replies WHERE post_id = ? AND deleted = 0 ORDER BY created_ts ASC')
      .all(postId) as Array<{ body: string }>
    this.db
      .prepare('INSERT INTO forum_fts (post_id, title, body, replies) VALUES (?,?,?,?)')
      .run(
        postId,
        toFtsTokens(post.title),
        toFtsTokens(post.body),
        toFtsTokens(replies.map((row) => row.body).join('\n'))
      )
  }
}

/** 原文摘要：命中词附近 90 字；未命中（仅回复命中）时取正文开头。 */
function excerptAround(body: string, needle: string): string {
  const text = body.replace(/\s+/g, ' ').trim()
  if (!text) return ''
  const index = needle ? text.indexOf(needle) : -1
  const start = index > 40 ? index - 40 : 0
  const slice = text.slice(start, start + 90)
  return `${start > 0 ? '…' : ''}${slice}${start + 90 < text.length ? '…' : ''}`
}

export type ForumWireLike = {
  post?: ForumPostWire
  reply?: ForumReplyWire
  reaction?: ForumReactionWire
}

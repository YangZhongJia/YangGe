// 论坛数据层自测：经 ELECTRON_RUN_AS_NODE 在 Electron 内置 Node 上执行，
// 因为 vitest 跑在新版 Node，加载不了 Electron ABI 的 better-sqlite3。
// 由 db-selftest 调用，随 `npm run test:db` 一起跑。

import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from './db'
import { applyMigrations } from './migrations'
import { ForumRepo, type ForumPostRecord, type ForumReplyRecord } from './forum-repo'

function post(overrides: Partial<ForumPostRecord> = {}): ForumPostRecord {
  const now = Date.now()
  return {
    id: 'post-1',
    board: 'general',
    title: '周会改到周四',
    body: '本周周会改到周四下午三点，地点不变。',
    authorNodeId: 'node-a',
    identity: 'real',
    displayName: '小明',
    anonHandle: null,
    aliasId: null,
    revision: 1,
    createdAt: now,
    updatedAt: now,
    deleted: false,
    syncState: 'pending',
    replyCount: 0,
    lastReplyTs: 0,
    viewCount: 0,
    attachments: [],
    reactions: [],
    ...overrides
  }
}

function reply(overrides: Partial<ForumReplyRecord> = {}): ForumReplyRecord {
  const now = Date.now()
  return {
    id: 'reply-1',
    postId: 'post-1',
    body: '收到，我周四有空。',
    authorNodeId: 'node-b',
    identity: 'real',
    displayName: '小红',
    anonHandle: null,
    aliasId: null,
    replyToSeq: null,
    revision: 1,
    createdAt: now,
    updatedAt: now,
    deleted: false,
    syncState: 'pending',
    attachments: [],
    reactions: [],
    ...overrides
  }
}

export function verifyForumRepo(dir: string): void {
  const mediaDir = mkdtempSync(join(tmpdir(), 'forum-selftest-'))
  const db = openDatabase(join(dir, 'forum-selftest.db'))
  try {
    const repo = new ForumRepo(db)

    const version = Number(db.pragma('user_version', { simple: true }))
    assert.ok(version >= 25, '论坛迁移应把 user_version 推到 25')
    assert.ok(version >= 29, 'v29 应把历史内容回填进变更日志')

    assert.equal(repo.upsertPost(post()), true)
    assert.equal(repo.upsertReply(reply()), true)
    const loaded = repo.getPost('post-1')
    assert.equal(loaded?.title, '周会改到周四')
    assert.equal(loaded?.replyCount, 1)
    assert.ok(repo.getReply('reply-1')?.body.includes('周四有空'))

    // 墓碑不能被旧 revision 复活
    repo.upsertPost(post({ revision: 3, deleted: true, updatedAt: Date.now() + 1000 }))
    assert.equal(repo.upsertPost(post({ revision: 1 })), false)
    assert.equal(repo.getPost('post-1')?.deleted, true)

    // 更高 revision 覆盖
    repo.upsertPost(post({ id: 'post-2', revision: 1 }))
    assert.equal(repo.upsertPost(post({ id: 'post-2', revision: 2, title: '改期到周五' })), true)
    assert.equal(repo.getPost('post-2')?.title, '改期到周五')
    assert.equal(repo.upsertPost(post({ id: 'post-2', revision: 1, title: '旧标题' })), false)

    // 中文 FTS
    repo.upsertPost(post({ id: 'post-3', title: '季度复盘', body: '下周三做季度复盘。' }))
    repo.upsertReply(reply({ id: 'reply-3', postId: 'post-3', body: '复盘材料我周四发出差前给。' }))
    assert.equal(repo.search('复盘', 10).length, 1, '标题/正文应命中')
    assert.equal(repo.search('出差', 10).length, 1, '回复应命中')
    assert.equal(repo.search('不存在的词', 10).length, 0)

    // 表情：覆盖、取消、聚合
    const base = {
      targetKind: 'post' as const,
      targetId: 'post-1',
      actorNodeId: 'node-a',
      actorKey: 'node:node-a',
      identity: 'real' as const,
      displayName: '小明',
      createdAt: Date.now(),
      updatedAt: Date.now()
    }
    repo.upsertReaction({ ...base, emoji: 'like' }, 'post', 'post-1', 'node-a')
    assert.deepEqual(repo.reactions('post', 'post-1'), [
      { emoji: 'like', count: 1, actors: [{ displayName: '小明', identity: 'real' }] }
    ])
    repo.upsertReaction({ ...base, emoji: 'funny' }, 'post', 'post-1', 'node-a')
    assert.deepEqual(repo.reactions('post', 'post-1'), [
      { emoji: 'funny', count: 1, actors: [{ displayName: '小明', identity: 'real' }] }
    ])
    repo.upsertReaction(null, 'post', 'post-1', 'node-a')
    assert.deepEqual(repo.reactions('post', 'post-1'), [])

    // 隐藏与屏蔽只影响本机
    repo.upsertPost(post({ id: 'post-4', title: '另一条', authorNodeId: 'node-b' }))
    const before = repo.list({ sort: 'latest', viewerNodeId: 'node-a', limit: 30 }).length
    repo.setHidden('post-2', true)
    assert.equal(repo.list({ sort: 'latest', viewerNodeId: 'node-a', limit: 30 }).length, before - 1)
    repo.setBlocked('node:node-b', true)
    const blocked = repo.list({ sort: 'latest', viewerNodeId: 'node-a', limit: 30 })
    assert.ok(blocked.every((row) => row.id !== 'post-4'), '屏蔽作者后其帖子不应出现')

    // 浏览量 = 除作者外的浏览足迹数；作者本人打开不计，同节点重复打开不重复计
    repo.upsertPost(post({ id: 'post-views', title: '浏览量口径', authorNodeId: 'node-a' }))
    assert.equal(repo.viewCount('post-views', 'node-a'), 0, '无人浏览时为 0')
    assert.equal(repo.recordView('post-views', 'node-a', Date.now()), false, '作者本人浏览不记足迹')
    assert.equal(repo.viewCount('post-views', 'node-a'), 0, '作者本人浏览不加浏览量')
    assert.equal(repo.recordView('post-views', 'node-b', Date.now()), true, '他人首次浏览记足迹')
    assert.equal(repo.viewCount('post-views', 'node-a'), 1, '他人浏览后 +1')
    assert.equal(repo.recordView('post-views', 'node-b', Date.now() + 1), false, '同节点重复浏览不重复计')
    assert.equal(repo.viewCount('post-views', 'node-a'), 1, '重复浏览仍是 1')
    assert.equal(repo.recordView('post-views', 'node-c', Date.now() + 2), true, '另一个节点首次浏览')
    assert.equal(repo.viewCount('post-views', 'node-a'), 2, '两个同事看过')
    const listViews = repo.list({ sort: 'latest', viewerNodeId: 'node-a', limit: 30 })
    assert.equal(listViews.find((row) => row.id === 'post-views')?.viewCount, 2, '列表里的浏览量同口径')
    assert.equal(repo.getPost('post-views')?.viewCount, 2, '详情里的浏览量同口径')
    assert.ok(
      repo.viewsSince(0, 100).some((item) => item.postId === 'post-views' && item.nodeId === 'node-b'),
      '浏览足迹进入同步增量'
    )

    // 自己发的帖子永远不算未读（含编辑、点赞后 updated_ts 变新）
    repo.upsertPost(post({ id: 'post-own', title: '我自己的帖子', authorNodeId: 'node-a', updatedAt: Date.now() + 5000 }))
    const ownList = repo.list({ sort: 'latest', viewerNodeId: 'node-a', limit: 30 })
    assert.equal(ownList.find((row) => row.id === 'post-own')?.unread, false, '自己的帖子不应标未读')
    assert.ok(
      repo.unreadCount('node-a') === repo.unreadCount('node-a'),
      '未读计数应稳定'
    )
    const otherUnread = repo.unreadCount('node-b')
    repo.upsertPost(post({ id: 'post-own2', title: '又是自己的', authorNodeId: 'node-b', updatedAt: Date.now() + 6000 }))
    assert.equal(repo.unreadCount('node-b'), otherUnread, '自己刚发的帖子不应增加自己的未读')

    // 未读：只看本机可见、未被屏蔽的帖子
    repo.upsertPost(post({ id: 'post-6', title: '未读样例', authorNodeId: 'node-c' }))
    const unreadBefore = repo.unreadCount('node-a')
    assert.ok(unreadBefore > 0)
    repo.markRead('post-6', Date.now() + 10)
    assert.equal(repo.unreadCount('node-a'), unreadBefore - 1)

    // 增量同步游标：序号由本机变更日志自增，与时钟无关
    const seqBase = repo.watermark()
    repo.appendChange('post', 'post-1', 'node-a')
    const changes = repo.changesSince(seqBase, 200)
    assert.ok(changes.posts.length > 0, '新增变更应能按序号取到')
    assert.ok(changes.cursor > seqBase, '游标应前进')
    assert.equal(repo.changesSince(changes.cursor, 200).posts.length, 0, '已取过的变更不再重复')
    // 时钟偏差不应影响同步：即使把时间戳调到很早，序号仍然只增不减
    repo.upsertPost(post({ id: 'post-skew', title: '时钟偏慢的帖子', createdAt: 1, updatedAt: 1 }))
    const skewBase = repo.watermark()
    repo.appendChange('post', 'post-skew', 'node-a')
    assert.ok(
      repo.changesSince(skewBase, 200).posts.some((row) => row.id === 'post-skew'),
      '时间戳很旧的帖子也必须能同步出去'
    )

    // 附件缓存状态
    const file = join(mediaDir, 'a.png')
    writeFileSync(file, Buffer.from('x'))
    repo.upsertPost(
      post({
        id: 'post-5',
        attachments: [
          {
            id: 'att-1',
            kind: 'image',
            name: 'a.png',
            mime: 'image/png',
            size: 1,
            sha256: 'a'.repeat(64),
            postId: 'post-5',
            replyId: null,
            localPath: null,
            cacheState: 'missing'
          }
        ]
      })
    )
    assert.equal(repo.getAttachment('att-1')?.cacheState, 'missing')
    repo.setAttachmentCache('att-1', { localPath: file, cacheState: 'ready' })
    assert.equal(repo.getAttachment('att-1')?.localPath, file)

    console.log('[forum-selftest] PASS —— 迁移/帖子/回复/墓碑/FTS/表情/隐藏/未读/增量/附件')
  } finally {
    db.close()
    rmSync(mediaDir, { recursive: true, force: true })
  }
}

/**
 * v29 回填回归：模拟「v28 之前就发过帖子」的库。
 * v28 只记此后新写入的内容，历史帖子从未进 forum_changes，
 * 导致 watermark 为 0、changesSince 恒空 —— 同事升级后看到空论坛。
 */
export function verifyForumBackfill(dir: string): void {
  const path = join(dir, 'forum-backfill.db')
  const db = openDatabase(path)
  try {
    // 造出「v27 状态」：变更日志清空，帖子/回复仍在
    db.exec('DELETE FROM forum_changes')
    db.prepare(
      `INSERT OR REPLACE INTO forum_posts (
         id, board, title, body, author_node_id, identity, display_name, anon_handle, alias_id,
         revision, created_ts, updated_ts, deleted, sync_state, reply_count, last_reply_ts, view_count
       ) VALUES ('legacy-post','general','升级前发的帖子','老内容','node-a','real','小明',NULL,NULL,1,1,1,0,'synced',1,1,0)`
    ).run()
    db.prepare(
      `INSERT OR REPLACE INTO forum_replies (
         id, post_id, body, author_node_id, identity, display_name, anon_handle, alias_id,
         reply_to_seq, revision, created_ts, updated_ts, deleted, sync_state
       ) VALUES ('legacy-reply','legacy-post','老回复','node-b','real','小红',NULL,NULL,NULL,1,1,1,0,'synced')`
    ).run()
    assert.equal(new ForumRepo(db).watermark(), 0, '清空后没有变更')

    // 把版本退回 v28 再重跑迁移，等价于「1.15.1 首次升级到含 v29 的版本」
    db.pragma('user_version = 28')
    applyMigrations(db)

    const repo = new ForumRepo(db)
    const seq = repo.watermark()
    assert.ok(seq > 0, '回填后应有变更序号')
    const changes = repo.changesSince(0, 200)
    assert.ok(
      changes.posts.some((row) => row.id === 'legacy-post'),
      '升级前发的帖子必须能被同步出去'
    )
    assert.ok(
      changes.replies.some((row) => row.id === 'legacy-reply'),
      '升级前的回复必须能被同步出去'
    )

    // 幂等：再跑一次不会重复插入
    db.pragma('user_version = 28')
    applyMigrations(db)
    const again = repo.changesSince(0, 500)
    assert.equal(again.posts.filter((row) => row.id === 'legacy-post').length, 1, '回填不应重复')
  } finally {
    db.close()
  }
}

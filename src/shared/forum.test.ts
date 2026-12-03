import { describe, expect, it } from 'vitest'
import {
  FORUM_LIMITS,
  forumAuthorKey,
  isForumAnonHandle,
  validateForumPayload,
  type ForumPostWire
} from './forum'

function actor(overrides: Record<string, unknown> = {}) {
  return { nodeId: 'node-a1', identity: 'real', displayName: '小明', ...overrides }
}

function post(overrides: Record<string, unknown> = {}): ForumPostWire {
  return {
    id: 'post-1',
    board: 'general',
    title: '周会改到周四',
    body: '请同步',
    author: actor() as ForumPostWire['author'],
    revision: 1,
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
    attachments: [],
    ...overrides
  } as ForumPostWire
}

describe('论坛载荷校验', () => {
  it('接受合法的帖子与批量', () => {
    expect(validateForumPayload({ op: 'upsert', post: post() })).toBe(true)
    expect(
      validateForumPayload({
        op: 'batch',
        posts: [post()],
        replies: [],
        reactions: [],
        views: [{ postId: post().id, nodeId: 'node-b', viewedAt: 1 }],
        cursor: 1,
        more: false
      })
    ).toBe(true)
  })

  it('旧版 batch 不带 views 也必须接受（向前兼容）', () => {
    // 1.15.0 的 batch 没有 views 键；新端若强制要求，旧端整包会被拒，一条都收不到。
    expect(
      validateForumPayload({ op: 'batch', posts: [post()], replies: [], reactions: [], cursor: 1, more: false })
    ).toBe(true)
    // 但类型不对仍然拒绝
    expect(
      validateForumPayload({
        op: 'batch',
        posts: [post()],
        replies: [],
        reactions: [],
        views: 'nope',
        cursor: 1,
        more: false
      })
    ).toBe(false)
  })

  it('浏览足迹只接受合法的帖子 id、节点 id 与时间戳', () => {
    const base = { op: 'upsert' as const }
    expect(validateForumPayload({ ...base, view: { postId: 'post-1', nodeId: 'node-b', viewedAt: 1 } })).toBe(true)
    expect(validateForumPayload({ ...base, view: { postId: 'post-1', nodeId: 'node-b', viewedAt: 0 } })).toBe(false)
    expect(validateForumPayload({ ...base, view: { postId: '', nodeId: 'node-b', viewedAt: 1 } })).toBe(false)
    expect(
      validateForumPayload({ ...base, view: { postId: 'post-1', nodeId: 'node-b', viewedAt: 1, extra: 1 } })
    ).toBe(false)
  })

  it('拒绝未知字段、越界标题和非法版块', () => {
    expect(validateForumPayload({ op: 'upsert', post: { ...post(), extra: 1 } })).toBe(false)
    expect(validateForumPayload({ op: 'upsert', post: post({ board: 'random' }) })).toBe(false)
    expect(validateForumPayload({ op: 'upsert', post: post({ title: 'x'.repeat(FORUM_LIMITS.title + 1) }) })).toBe(
      false
    )
  })

  it('拒绝越界 revision 与伪造匿名身份', () => {
    expect(validateForumPayload({ op: 'upsert', post: post({ revision: 0 }) })).toBe(false)
    expect(validateForumPayload({ op: 'upsert', post: post({ author: actor({ identity: 'anon' }) }) })).toBe(false)
    expect(
      validateForumPayload({
        op: 'upsert',
        post: post({ author: actor({ identity: 'anon', anonHandle: 'ABCD' }) })
      })
    ).toBe(true)
  })

  it('限制附件数量、大小与类型', () => {
    const image = {
      id: 'att-1',
      kind: 'image',
      name: 'a.png',
      mime: 'image/png',
      size: 1024,
      sha256: 'a'.repeat(64)
    }
    expect(validateForumPayload({ op: 'upsert', post: post({ attachments: [image] }) })).toBe(true)
    expect(
      validateForumPayload({ op: 'upsert', post: post({ attachments: [{ ...image, mime: 'image/svg+xml' }] }) })
    ).toBe(false)
    expect(
      validateForumPayload({ op: 'upsert', post: post({ attachments: [{ ...image, size: FORUM_LIMITS.imageBytes + 1 }] }) })
    ).toBe(false)
    expect(
      validateForumPayload({
        op: 'upsert',
        post: post({ attachments: Array.from({ length: FORUM_LIMITS.attachments + 1 }, (_v, i) => ({ ...image, id: `att-${i}` })) })
      })
    ).toBe(false)
  })

  it('接受点赞/表情回应，拒绝非法表情', () => {
    const reaction = {
      targetKind: 'post',
      targetId: 'post-1',
      emoji: 'like',
      actor: actor(),
      updatedAt: 1_700_000_000_000
    }
    expect(validateForumPayload({ op: 'upsert', reaction })).toBe(true)
    expect(validateForumPayload({ op: 'upsert', reaction: { ...reaction, emoji: 'thumb' } })).toBe(false)
    expect(validateForumPayload({ op: 'upsert', reaction: { ...reaction, emoji: null } })).toBe(true)
  })

  it('匿名句柄只接受 4 位大写十六进制', () => {
    expect(isForumAnonHandle('7C1D')).toBe(true)
    expect(isForumAnonHandle('7c1d')).toBe(false)
    expect(isForumAnonHandle('7C1')).toBe(false)
  })

  it('屏蔽键：实名按节点、别名按别名、匿名不可屏蔽', () => {
    expect(forumAuthorKey({ identity: 'real', nodeId: 'node-a1' })).toBe('node:node-a1')
    expect(forumAuthorKey({ identity: 'alias', nodeId: 'node-a1', aliasId: 'alias-9' })).toBe('alias:alias-9')
    expect(forumAuthorKey({ identity: 'anon', nodeId: 'node-a1' })).toBeNull()
  })
})

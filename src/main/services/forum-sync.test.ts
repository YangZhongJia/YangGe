import { describe, expect, it } from 'vitest'
import { FORUM_LIMITS, type ForumPayload, type ForumPostWire } from '../../shared/forum'
import { ForumSyncService } from './forum-sync'
import type { ForumService } from './forum'

interface FakePeer {
  profile: { nodeId: string; caps: string[] }
  online: boolean
}

function makeHarness(
  options: {
    peers?: FakePeer[]
    cap?: string
    onCursor?: (peerId: string, seq: number) => void
    sent?: Array<{ peerId: string; payload: ForumPayload }>
    changes?: (since: number) => {
      posts: unknown[]
      replies: unknown[]
      reactions: unknown[]
      views: unknown[]
      cursor: number
      more: boolean
    }
  } = {}
) {
  const sent: Array<{ peerId: string; payload: ForumPayload }> = options.sent ?? []
  const peers = new Map<string, FakePeer>()
  for (const peer of options.peers ?? []) peers.set(peer.profile.nodeId, peer)
  const applied: {
    posts: string[]
    replies: string[]
    reactions: string[]
    views: string[]
    tombstones: string[]
  } = { posts: [], replies: [], reactions: [], views: [], tombstones: [] }
  const service = {
    watermark: () => 100,
    peerCursor: () => 0,
    setPeerCursor: (peerId: string, seq: number) => options.onCursor?.(peerId, seq),
    changesSince: (since: number) =>
      options.changes?.(since) ?? { posts: [], replies: [], reactions: [], views: [], cursor: 100, more: false },
    applyRemotePost: (wire: ForumPostWire) => {
      applied.posts.push(wire.id)
      return true
    },
    applyRemoteReply: (wire: { id: string }) => {
      applied.replies.push(wire.id)
      return true
    },
    applyRemoteReaction: (wire: { targetId: string }) => {
      applied.reactions.push(wire.targetId)
    },
    applyRemoteView: (wire: { postId: string; nodeId: string }) => {
      applied.views.push(`${wire.postId}@${wire.nodeId}`)
    },
    applyRemoteTombstone: (kind: string, id: string) => {
      applied.tombstones.push(`${kind}:${id}`)
      return true
    },
    mediaPath: () => null,
    markMediaFailed: () => undefined,
    toWirePost: (record: unknown) => record as ForumPostWire,
    toWireReply: (record: unknown) => record as never
  } as unknown as ForumService
  const sync = new ForumSyncService({
    selfId: 'node-self',
    messenger: {
      sendReliable: async (peerId: string, env: { payload: unknown }) => {
        sent.push({ peerId, payload: env.payload as ForumPayload })
        return true
      },
      sendUserMessage: async () => 'sent' as const
    },
    registry: {
      values: () => [...peers.values()],
      get: (peerId: string) => peers.get(peerId)
    },
    service,
    forumCap: options.cap ?? 'frm1',
    requestMedia: async () => true
  })
  return { sync, sent, peers, applied }
}

function post(id: string, overrides: Partial<ForumPostWire> = {}): ForumPostWire {
  return {
    id,
    board: 'general',
    title: '标题',
    body: '正文',
    author: { nodeId: 'node-a', identity: 'real', displayName: '小明' },
    revision: 1,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    attachments: [],
    ...overrides
  }
}

describe('论坛同步', () => {
  it('只向声明 frm1 的在线节点广播', () => {
    const { sync, sent } = makeHarness({
      peers: [
        { profile: { nodeId: 'node-a', caps: ['frm1'] }, online: true },
        { profile: { nodeId: 'node-b', caps: [] }, online: true },
        { profile: { nodeId: 'node-c', caps: ['frm1'] }, online: false }
      ]
    })
    sync.broadcast({ post: post('post-1') })
    expect(sent.map((item) => item.peerId)).toEqual(['node-a'])
  })

  it('入站 upsert 合并并向其他节点转发，跳过来源', () => {
    const { sync, sent, applied } = makeHarness({
      peers: [
        { profile: { nodeId: 'node-a', caps: ['frm1'] }, online: true },
        { profile: { nodeId: 'node-b', caps: ['frm1'] }, online: true }
      ]
    })
    sync.handleEnvelope({
      v: 1,
      type: 'forum',
      id: 'env-1',
      from: 'node-a',
      ts: Date.now(),
      payload: { op: 'upsert', post: post('post-1') }
    })
    expect(applied.posts).toEqual(['post-1'])
    expect(sent.map((item) => item.peerId)).toEqual(['node-b'])
  })

  it('自己发的回环不重复应用', () => {
    const { sync, applied } = makeHarness({
      peers: [{ profile: { nodeId: 'node-a', caps: ['frm1'] }, online: true }]
    })
    sync.handleEnvelope({
      v: 1,
      type: 'forum',
      id: 'env-2',
      from: 'node-a',
      ts: Date.now(),
      payload: { op: 'upsert', post: post('post-1', { author: { nodeId: 'node-self', identity: 'real', displayName: '我' } }) }
    })
    expect(applied.posts).toEqual([])
  })

  it('超过 3 跳不再转发', () => {
    const { sync, sent } = makeHarness({
      peers: [
        { profile: { nodeId: 'node-a', caps: ['frm1'] }, online: true },
        { profile: { nodeId: 'node-b', caps: ['frm1'] }, online: true }
      ]
    })
    sync.handleEnvelope({
      v: 1,
      type: 'forum',
      id: 'env-3',
      from: 'node-a',
      ts: Date.now(),
      payload: { op: 'upsert', post: post('post-1', { hops: FORUM_LIMITS.maxHops }) }
    })
    expect(sent).toEqual([])
  })

  it('批量入站逐条合并并请求下一页', () => {
    const { sync, sent, applied } = makeHarness({
      peers: [{ profile: { nodeId: 'node-a', caps: ['frm1'] }, online: true }]
    })
    sync.handleEnvelope({
      v: 1,
      type: 'forum',
      id: 'env-4',
      from: 'node-a',
      ts: Date.now(),
      payload: {
        op: 'batch',
        posts: [post('post-1'), post('post-2')],
        replies: [],
        reactions: [],
        views: [],
        cursor: 500,
        more: true
      }
    })
    expect(applied.posts).toEqual(['post-1', 'post-2'])
    expect(sent[0]?.payload).toMatchObject({ op: 'pull', since: 500 })
  })

  it('浏览足迹随批量入站登记，并转发给第三方', () => {
    const { sync, sent, applied } = makeHarness({
      peers: [
        { profile: { nodeId: 'node-a', caps: ['frm1'] }, online: true },
        { profile: { nodeId: 'node-c', caps: ['frm1'] }, online: true }
      ]
    })
    sync.handleEnvelope({
      v: 1,
      type: 'forum',
      id: 'env-view-batch',
      from: 'node-a',
      ts: Date.now(),
      payload: {
        op: 'batch',
        posts: [],
        replies: [],
        reactions: [],
        views: [{ postId: 'post-1', nodeId: 'node-a', viewedAt: Date.now() }],
        cursor: 700,
        more: false
      }
    })
    expect(applied.views).toEqual(['post-1@node-a'])

    sync.handleEnvelope({
      v: 1,
      type: 'forum',
      id: 'env-view-upsert',
      from: 'node-a',
      ts: Date.now(),
      payload: {
        op: 'upsert',
        view: { postId: 'post-1', nodeId: 'node-a', viewedAt: Date.now() }
      }
    })
    expect(applied.views).toEqual(['post-1@node-a', 'post-1@node-a'])
    expect(sent.some((item) => item.peerId === 'node-c' && item.payload.op === 'upsert')).toBe(true)
  })

  it('hello 报的是已收到的对端序号，不是本机时间戳', () => {
    const { sync, sent } = makeHarness({
      peers: [{ profile: { nodeId: 'node-a', caps: ['frm1'] }, online: true }]
    })
    sync.hello('node-a')
    expect(sent[0]?.payload).toMatchObject({ op: 'hello', watermark: 0 })
  })

  it('批量入站后记录已收到的对端序号', () => {
    const cursors: Array<[string, number]> = []
    const { sync } = makeHarness({
      peers: [{ profile: { nodeId: 'node-a', caps: ['frm1'] }, online: true }],
      onCursor: (peerId, seq) => cursors.push([peerId, seq])
    })
    sync.handleEnvelope({
      v: 1,
      type: 'forum',
      id: 'env-cursor',
      from: 'node-a',
      ts: Date.now(),
      payload: {
        op: 'batch',
        posts: [],
        replies: [],
        reactions: [],
        views: [],
        cursor: 42,
        more: false
      }
    })
    expect(cursors).toContainEqual(['node-a', 42])
  })

  it('启动晚于对端时也能向已在线节点补发问候', () => {
    const { sync, sent } = makeHarness({
      peers: [
        { profile: { nodeId: 'node-a', caps: ['frm1'] }, online: true },
        { profile: { nodeId: 'node-b', caps: [] }, online: true }
      ]
    })
    sync.greetOnline()
    sync.greetOnline()
    expect(sent.filter((item) => item.payload.op === 'hello').map((item) => item.peerId)).toEqual(['node-a'])
  })

  it('周期性补推按各节点游标重发未送达变更', async () => {
    const cursors = new Map<string, number>([['node-a', 5]])
    const sent: Array<{ peerId: string; payload: ForumPayload }> = []
    const { sync } = makeHarness({
      peers: [
        { profile: { nodeId: 'node-a', caps: ['frm1'] }, online: true },
        { profile: { nodeId: 'node-b', caps: [] }, online: true }
      ],
      onCursor: (peerId, seq) => cursors.set(peerId, seq),
      sent,
      changes: (since) => ({
        posts: since < 9 ? [{ id: 'post-late' } as never] : [],
        replies: [],
        reactions: [],
        views: [],
        cursor: 9,
        more: false
      })
    })
    sync.tick()
    await new Promise((resolve) => setTimeout(resolve, 0))
    const batch = sent.find((item) => item.peerId === 'node-a' && item.payload.op === 'batch')
    expect(batch).toBeTruthy()
    expect(cursors.get('node-a')).toBe(9)
    expect(sent.some((item) => item.peerId === 'node-b')).toBe(false)
  })

  it('旧版时间戳游标不会把变更全部跳过', async () => {
    const cursors: Array<[string, number]> = []
    const { sync, sent } = makeHarness({
      peers: [{ profile: { nodeId: 'node-a', caps: ['frm1'] }, online: true }],
      onCursor: (peerId, seq) => cursors.push([peerId, seq]),
      changes: () => ({
        posts: [{ id: 'post-x' } as never],
        replies: [],
        reactions: [],
        views: [],
        cursor: 3,
        more: false
      })
    })
    // 1.15.0 发来的是毫秒时间戳，远大于本机序号
    sync.handleEnvelope({
      v: 1,
      type: 'forum',
      id: 'env-legacy-hello',
      from: 'node-a',
      ts: Date.now(),
      payload: { op: 'hello', watermark: Date.now() }
    })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(sent.some((item) => item.payload.op === 'batch')).toBe(true)
  })

  it('墓碑转交服务层处理', () => {
    const { sync, applied } = makeHarness({
      peers: [{ profile: { nodeId: 'node-a', caps: ['frm1'] }, online: true }]
    })
    sync.handleEnvelope({
      v: 1,
      type: 'forum',
      id: 'env-5',
      from: 'node-a',
      ts: Date.now(),
      payload: { op: 'tombstone', kind: 'post', id: 'post-1', revision: 2, updatedAt: Date.now() }
    })
    expect(applied.tombstones).toEqual(['post:post-1'])
  })

  it('未声明能力的节点报文被忽略', () => {
    const { sync, applied } = makeHarness({
      peers: [{ profile: { nodeId: 'node-a', caps: [] }, online: true }]
    })
    sync.handleEnvelope({
      v: 1,
      type: 'forum',
      id: 'env-6',
      from: 'node-a',
      ts: Date.now(),
      payload: { op: 'upsert', post: post('post-1') }
    })
    expect(applied.posts).toEqual([])
  })
})

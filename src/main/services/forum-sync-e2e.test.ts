import { describe, expect, it } from 'vitest'
import { CAPS } from '../../shared/protocol'
import type { Envelope } from '../../shared/protocol'
import type { ForumPayload } from '../../shared/forum'
import { ForumSyncService } from './forum-sync'

// 端到端同步回归：两个节点用内存信使互联。
// 这里只验证「谁在什么时机补推什么」，不碰数据库与真实网络。

interface Node {
  id: string
  cursors: Map<string, number>
  online: boolean
  caps: string[]
  received: ForumPayload[]
}

function makeNetwork() {
  const nodes = new Map<string, Node>()
  const add = (id: string, caps: string[] = [CAPS.forum]) => {
    nodes.set(id, { id, cursors: new Map(), online: true, caps, received: [] })
  }
  const make = (id: string, localChanges: Array<{ seq: number; postId: string }>) => {
    const self = nodes.get(id)!
    const sync = new ForumSyncService({
      selfId: id,
      messenger: {
        sendReliable: async (peerId: string, env: Envelope) => {
          const peer = nodes.get(peerId)
          if (!peer?.online) return false
          peer.received.push(env.payload as ForumPayload)
          peer.received.at(-1)!
          return true
        },
        sendUserMessage: async () => 'sent' as const
      },
      registry: {
        values: () => [...nodes.values()].map((node) => ({
          profile: { nodeId: node.id, caps: node.caps },
          online: node.online
        })),
        get: (peerId: string) => {
          const node = nodes.get(peerId)
          return node ? { online: node.online, profile: { caps: node.caps } } : undefined
        }
      },
      service: {
        watermark: () => localChanges.at(-1)?.seq ?? 0,
        peerCursor: (peerId: string) => self.cursors.get(peerId) ?? 0,
        setPeerCursor: (peerId: string, seq: number) => self.cursors.set(peerId, seq),
        changesSince: (since: number, limit: number) => {
          const rows = localChanges.filter((row) => row.seq > since).slice(0, limit)
          return {
            posts: rows.map((row) => ({ id: row.postId, updatedAt: 1 })) as never[],
            replies: [],
            reactions: [],
            views: [],
            cursor: rows.at(-1)?.seq ?? since,
            more: rows.length >= limit
          }
        },
        applyRemotePost: (wire: { id: string }) => {
          self.received.push({ op: 'upsert', post: wire as never })
          return true
        },
        applyRemoteReply: () => true,
        applyRemoteReaction: () => undefined,
        applyRemoteView: () => undefined,
        applyRemoteTombstone: () => true,
        mediaPath: () => null,
        markMediaFailed: () => undefined,
        toWirePost: (record: unknown) => record as never,
        toWireReply: (record: unknown) => record as never
      } as never,
      forumCap: CAPS.forum,
      requestMedia: async () => true
    })
    return sync
  }
  return { nodes, add, make }
}

describe('论坛同步端到端', () => {
  it('对端离线期间发的帖子，在它上线后补推送达', async () => {
    const net = makeNetwork()
    net.add('A')
    net.add('B')
    const changes = [{ seq: 1, postId: 'post-1' }, { seq: 2, postId: 'post-2' }]
    const syncA = net.make('A', changes)

    // B 离线：广播发不出去
    net.nodes.get('B')!.online = false
    syncA.tick()
    await new Promise((r) => setTimeout(r, 0))
    expect(net.nodes.get('B')!.received).toEqual([])

    // B 上线后按游标补推
    net.nodes.get('B')!.online = true
    syncA.tick()
    await new Promise((r) => setTimeout(r, 0))
    const batches = net.nodes.get('B')!.received.filter((item) => item.op === 'batch')
    expect(batches).toHaveLength(1)
    expect((batches[0] as { posts: Array<{ id: string }> }).posts.map((p) => p.id)).toEqual(['post-1', 'post-2'])
    expect(net.nodes.get('A')!.cursors.get('B')).toBe(2)
  })

  it('补推不重复发送已送达的变更', async () => {
    const net = makeNetwork()
    net.add('A')
    net.add('B')
    const changes = [{ seq: 1, postId: 'post-1' }]
    const syncA = net.make('A', changes)
    syncA.tick()
    await new Promise((r) => setTimeout(r, 0))
    syncA.tick()
    await new Promise((r) => setTimeout(r, 0))
    expect(net.nodes.get('B')!.received.filter((item) => item.op === 'batch')).toHaveLength(1)
  })

  it('时钟偏慢的新帖也照样补推（不依赖时间戳）', async () => {
    const net = makeNetwork()
    net.add('A')
    net.add('B')
    // 序号在，时间戳再旧也必须送达
    const syncA = net.make('A', [{ seq: 1, postId: 'post-old-clock' }])
    syncA.tick()
    await new Promise((r) => setTimeout(r, 0))
    const batch = net.nodes.get('B')!.received.find((item) => item.op === 'batch') as {
      posts: Array<{ id: string }>
    }
    expect(batch.posts.map((p) => p.id)).toEqual(['post-old-clock'])
  })

  it('hello 只把已收到的对端序号告知对方', async () => {
    const net = makeNetwork()
    net.add('A')
    net.add('B')
    const syncA = net.make('A', [])
    net.nodes.get('A')!.cursors.set('B', 7)
    await syncA.hello('B')
    expect(net.nodes.get('B')!.received[0]).toMatchObject({ op: 'hello', watermark: 7 })
  })
})

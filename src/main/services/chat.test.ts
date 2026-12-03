import type { ScreenRecord, ScreenState } from '../../shared/remote-view'
import { screenRecordText } from '../../i18n/messages'
import { EventEmitter } from 'node:events'
import { describe, expect, it } from 'vitest'
import { MSG_TYPES, type ClipboardPayload, type Envelope, type GroupMeta, type MsgPayload } from '../../shared/protocol'
import type { ConversationView } from '../../shared/ipc'
import { ChatService } from './chat'
import type { Messenger, SendOutcome } from '../net/messenger'
import type { ConvRepo } from '../store/conv-repo'
import type { GroupRepo } from '../store/group-repo'
import type { MsgRepo, MsgRow, NewMessage } from '../store/msg-repo'

class FakeMessenger extends EventEmitter {
  sent: Array<{ peerId: string; env: Envelope<MsgPayload> }> = []
  reliableSent: Array<{ peerId: string; env: Envelope<MsgPayload> }> = []
  dropped: Array<{ msgId: string; peerIds: string[] }> = []
  reliableResult = true

  async sendUserMessage(peerId: string, env: Envelope<MsgPayload>): Promise<SendOutcome> {
    this.sent.push({ peerId, env })
    return 'queued'
  }

  async sendReliable(peerId: string, env: Envelope<MsgPayload>): Promise<boolean> {
    this.reliableSent.push({ peerId, env })
    return this.reliableResult
  }

  dropQueuedMessage(msgId: string, peerIds: string[]): void {
    this.dropped.push({ msgId, peerIds })
  }

  prune(): Array<{ msgId: string; peerId: string }> {
    return []
  }
}

class FakeMsgRepo {
  rows = new Map<string, MsgRow>()
  inserted: NewMessage[] = []

  get(msgId: string): MsgRow | undefined {
    return this.rows.get(msgId)
  }

  insert(msg: NewMessage): boolean {
    this.inserted.push(msg)
    this.rows.set(msg.id, {
      id: msg.id,
      conv_id: msg.convId,
      sender_id: msg.senderId,
      is_mine: msg.isMine ? 1 : 0,
      kind: msg.kind,
      content: msg.content,
      file_ref: msg.fileRef ?? null,
      ts: msg.ts,
      seq: this.rows.size + 1,
      status: msg.status,
      reply_to: msg.replyTo
    })
    return true
  }

  recall(msgId: string): boolean {
    const row = this.rows.get(msgId)
    if (!row) return false
    row.status = 'recalled'
    row.content = ''
    row.file_ref = null
    return true
  }

  updateStatus(msgId: string, status: MsgRow['status']): void {
    const row = this.rows.get(msgId)
    if (row) row.status = status
  }

  updateScreen(id: string, screen: ScreenRecord): void {
    const row = this.rows.get(id)!
    row.file_ref = JSON.stringify({ screen })
    row.content = screenRecordText(screen)
  }

  resetStaleSending(): number {
    return 0
  }
}

class FakeConvRepo {
  bumped: Array<{ convId: string; ts: number }> = []
  unread: string[] = []
  ensured: string[] = []
  muted = new Set<string>()

  ensureSingle(peerId: string): string {
    this.ensured.push(peerId)
    return `single:${peerId}`
  }

  markRead(): void {
    // no-op
  }

  bump(convId: string, ts: number): void {
    this.bumped.push({ convId, ts })
  }

  incUnread(convId: string): void {
    this.unread.push(convId)
  }

  get(convId: string): { muted: number } | undefined {
    return { muted: this.muted.has(convId) ? 1 : 0 }
  }

  list(): ConversationView[] {
    return []
  }
}

class FakeGroupRepo {
  constructor(private readonly meta: GroupMeta | null = null) {}

  get(): GroupMeta | null {
    return this.meta
  }
}

function makeRow(overrides: Partial<MsgRow> = {}): MsgRow {
  return {
    id: 'msg-original',
    conv_id: 'single:node-peer',
    sender_id: 'node-self',
    is_mine: 1,
    kind: 'text',
    content: '准备撤回的内容',
    file_ref: null,
    ts: Date.now(),
    seq: 1,
    status: 'queued',
    ...overrides
  }
}

describe('ChatService 会话设置', () => {
  it('同一同步批次内合并会话列表事件', async () => {
    const chat = new ChatService({
      selfId: 'node-self',
      convRepo: new FakeConvRepo() as unknown as ConvRepo,
      msgRepo: new FakeMsgRepo() as unknown as MsgRepo,
      messenger: new FakeMessenger() as unknown as Messenger
    })
    const events: ConversationView[][] = []
    chat.on('convs', (convs: ConversationView[]) => events.push(convs))

    chat.sendText('node-a', '第一条')
    chat.sendText('node-b', '第二条')

    expect(events).toHaveLength(0)
    await Promise.resolve()
    expect(events).toHaveLength(1)
  })

  it('可直接查询单个会话的免打扰状态', () => {
    const convRepo = new FakeConvRepo()
    convRepo.muted.add('single:node-peer')
    const chat = new ChatService({
      selfId: 'node-self',
      convRepo: convRepo as unknown as ConvRepo,
      msgRepo: new FakeMsgRepo() as unknown as MsgRepo,
      messenger: new FakeMessenger() as unknown as Messenger
    })

    expect(chat.isMuted('single:node-peer')).toBe(true)
    expect(chat.isMuted('single:node-other')).toBe(false)
  })
})

describe('ChatService 撤回', () => {
  it('撤回已排队的单聊消息时，先移除原文补发队列再发送 recall 指令', async () => {
    const msgRepo = new FakeMsgRepo()
    msgRepo.rows.set('msg-original', makeRow())
    const messenger = new FakeMessenger()
    const chat = new ChatService({
      selfId: 'node-self',
      convRepo: new FakeConvRepo() as unknown as ConvRepo,
      msgRepo: msgRepo as unknown as MsgRepo,
      groupRepo: new FakeGroupRepo() as unknown as GroupRepo,
      messenger: messenger as unknown as Messenger
    })

    expect(chat.recall('msg-original')).toBe(true)

    expect(messenger.dropped).toEqual([{ msgId: 'msg-original', peerIds: ['node-peer'] }])
    expect(messenger.sent).toHaveLength(1)
    expect(messenger.sent[0].peerId).toBe('node-peer')
    expect(messenger.sent[0].env.payload).toMatchObject({
      kind: 'recall',
      targetId: 'msg-original'
    })
    expect(msgRepo.get('msg-original')?.status).toBe('recalled')
    expect(msgRepo.get('msg-original')?.content).toBe('')
    expect(msgRepo.inserted[0]).toMatchObject({
      convId: 'single:node-peer',
      kind: 'system',
      content: '你撤回了一条消息',
      status: 'sent'
    })
  })

  it('自己的未完成文件消息可通过媒体撤回适配器撤回', () => {
    const msgRepo = new FakeMsgRepo()
    msgRepo.rows.set(
      'msg-file',
      makeRow({
        id: 'msg-file',
        kind: 'file',
        content: '[文件] 资料.txt',
        file_ref: JSON.stringify({
          transferId: 't-file',
          name: '资料.txt',
          size: 5,
          count: 1,
          dir: false
        }),
        status: 'sent'
      })
    )
    const messenger = new FakeMessenger()
    const recalled: string[] = []
    const chat = new ChatService({
      selfId: 'node-self',
      convRepo: new FakeConvRepo() as unknown as ConvRepo,
      msgRepo: msgRepo as unknown as MsgRepo,
      groupRepo: new FakeGroupRepo() as unknown as GroupRepo,
      messenger: messenger as unknown as Messenger,
      mediaRecall: {
        canRecall: (row: MsgRow) => row.id === 'msg-file',
        applyLocalRecall: (row: MsgRow) => recalled.push(row.id),
        applyIncomingRecall: () => true
      }
    } as never)

    expect(chat.recall('msg-file')).toBe(true)

    expect(recalled).toEqual(['msg-file'])
    expect(messenger.sent).toHaveLength(1)
    expect(messenger.sent[0].env.payload).toMatchObject({
      kind: 'recall',
      targetId: 'msg-file'
    })
    expect(msgRepo.get('msg-file')?.status).toBe('recalled')
  })

  it('收到已完成文件的迟到撤回时不隐藏本地消息', () => {
    const msgRepo = new FakeMsgRepo()
    msgRepo.rows.set(
      'msg-file-done',
      makeRow({
        id: 'msg-file-done',
        conv_id: 'single:node-bob',
        sender_id: 'node-bob',
        is_mine: 0,
        kind: 'file',
        content: '[文件] 资料.txt',
        file_ref: JSON.stringify({
          transferId: 't-file-done',
          name: '资料.txt',
          size: 5,
          count: 1,
          dir: false
        }),
        status: 'sent'
      })
    )
    const messenger = new FakeMessenger()
    new ChatService({
      selfId: 'node-self',
      convRepo: new FakeConvRepo() as unknown as ConvRepo,
      msgRepo: msgRepo as unknown as MsgRepo,
      groupRepo: new FakeGroupRepo() as unknown as GroupRepo,
      messenger: messenger as unknown as Messenger,
      mediaRecall: {
        canRecall: () => false,
        applyLocalRecall: () => undefined,
        applyIncomingRecall: () => false
      }
    } as never)

    messenger.emit('incoming', {
      v: 1,
      type: 'msg',
      id: 'recall-file-done',
      from: 'node-bob',
      ts: Date.now(),
      payload: { kind: 'recall', targetId: 'msg-file-done' }
    } satisfies Envelope<MsgPayload>)

    expect(msgRepo.get('msg-file-done')?.status).toBe('sent')
  })
})

describe('ChatService 私聊窗口震动', () => {
  it('发送震动走可靠通道并写本地系统提示，连续发送会被限流', async () => {
    const msgRepo = new FakeMsgRepo()
    const messenger = new FakeMessenger()
    const convRepo = new FakeConvRepo()
    const chat = new ChatService({
      selfId: 'node-self',
      convRepo: convRepo as unknown as ConvRepo,
      msgRepo: msgRepo as unknown as MsgRepo,
      groupRepo: new FakeGroupRepo() as unknown as GroupRepo,
      messenger: messenger as unknown as Messenger
    })

    await expect(chat.sendNudge('node-peer')).resolves.toEqual({ ok: true })
    expect(messenger.reliableSent).toHaveLength(1)
    expect(messenger.reliableSent[0]).toMatchObject({
      peerId: 'node-peer',
      env: { type: 'msg', payload: { kind: 'nudge' } }
    })
    expect(msgRepo.inserted).toHaveLength(1)
    expect(msgRepo.inserted[0]).toMatchObject({
      id: messenger.reliableSent[0].env.id,
      convId: 'single:node-peer',
      senderId: 'node-self',
      kind: 'system',
      content: '你发送了一次窗口震动',
      status: 'sent'
    })
    expect(convRepo.bumped).toHaveLength(1)
    expect(messenger.sent).toHaveLength(0)

    const limited = await chat.sendNudge('node-peer')
    expect(limited.ok).toBe(false)
    expect(limited.reason).toBe('rate-limited')
    expect(limited.retryAfterMs).toBeGreaterThan(0)
    expect(messenger.reliableSent).toHaveLength(1)
    expect(msgRepo.inserted).toHaveLength(1)
  })

  it('纸飞机与墨弹沿用可靠通道、限流和各自提示', async () => {
    const msgRepo = new FakeMsgRepo()
    const messenger = new FakeMessenger()
    const convRepo = new FakeConvRepo()
    const chat = new ChatService({
      selfId: 'node-self',
      convRepo: convRepo as unknown as ConvRepo,
      msgRepo: msgRepo as unknown as MsgRepo,
      groupRepo: new FakeGroupRepo() as unknown as GroupRepo,
      messenger: messenger as unknown as Messenger
    })

    await expect(chat.sendNudge('node-peer', 'plane')).resolves.toEqual({ ok: true })
    await expect(chat.sendNudge('node-peer', 'ink')).resolves.toEqual({ ok: true })
    expect(messenger.reliableSent).toHaveLength(2)
    expect(messenger.reliableSent[0]).toMatchObject({
      peerId: 'node-peer',
      env: { type: 'msg', payload: { kind: 'nudge', style: 'plane' } }
    })
    expect(messenger.reliableSent[1]).toMatchObject({
      peerId: 'node-peer',
      env: { type: 'msg', payload: { kind: 'nudge', style: 'ink' } }
    })
    expect(msgRepo.inserted.map((row) => row.content)).toEqual([
      '你向对方扔了一架纸飞机',
      '你向对方扔了一颗墨弹'
    ])
  })

  it('打水漂先校验对端能力，未声明则拒绝发送', async () => {
    const msgRepo = new FakeMsgRepo()
    const messenger = new FakeMessenger()
    const convRepo = new FakeConvRepo()
    let peerCaps: readonly string[] = ['nst1']
    const chat = new ChatService({
      selfId: 'node-self',
      convRepo: convRepo as unknown as ConvRepo,
      msgRepo: msgRepo as unknown as MsgRepo,
      groupRepo: new FakeGroupRepo() as unknown as GroupRepo,
      messenger: messenger as unknown as Messenger,
      peerCaps: () => peerCaps
    })

    await expect(chat.sendNudge('node-peer', 'stone')).resolves.toEqual({ ok: true })
    expect(messenger.reliableSent[0].env.payload).toMatchObject({ kind: 'nudge', style: 'stone' })
    expect(msgRepo.inserted[0]).toMatchObject({ content: '你向对方打了一个水漂' })

    peerCaps = []
    await expect(chat.sendNudge('node-peer', 'stone')).resolves.toEqual({ ok: false, reason: 'unsupported' })
    expect(messenger.reliableSent).toHaveLength(1)
  })

  it('未知样式退回普通震动，不阻塞消息', async () => {
    const msgRepo = new FakeMsgRepo()
    const messenger = new FakeMessenger()
    const convRepo = new FakeConvRepo()
    const chat = new ChatService({
      selfId: 'node-self',
      convRepo: convRepo as unknown as ConvRepo,
      msgRepo: msgRepo as unknown as MsgRepo,
      groupRepo: new FakeGroupRepo() as unknown as GroupRepo,
      messenger: messenger as unknown as Messenger
    })

    await expect(chat.sendNudge('node-peer', 'firework' as never)).resolves.toEqual({ ok: true })
    expect(messenger.reliableSent[0].env.payload).toEqual({ kind: 'nudge' })
    expect(msgRepo.inserted[0]).toMatchObject({ content: '你发送了一次窗口震动' })
  })

  it('收到震动写本地系统提示并触发定位事件；重复入站被接收端限流', () => {
    const msgRepo = new FakeMsgRepo()
    const messenger = new FakeMessenger()
    const convRepo = new FakeConvRepo()
    const chat = new ChatService({
      selfId: 'node-self',
      convRepo: convRepo as unknown as ConvRepo,
      msgRepo: msgRepo as unknown as MsgRepo,
      groupRepo: new FakeGroupRepo() as unknown as GroupRepo,
      messenger: messenger as unknown as Messenger
    })
    const nudges: Array<{ peerId: string; convId: string }> = []
    const messages: Array<{ kind: string; text: string; convId: string }> = []
    chat.on('nudge', (event: { peerId: string; convId: string }) => nudges.push(event))
    chat.on('message', (msg: { kind: string; text: string; convId: string }) => messages.push(msg))

    const env: Envelope<MsgPayload> = {
      v: 1,
      type: 'msg',
      id: 'nudge-1',
      from: 'node-peer',
      ts: Date.now(),
      payload: { kind: 'nudge' }
    }
    messenger.emit('incoming', env)
    messenger.emit('incoming', { ...env, id: 'nudge-2' })

    expect(nudges).toHaveLength(1)
    expect(nudges[0]).toMatchObject({ peerId: 'node-peer', convId: 'single:node-peer' })
    expect(msgRepo.inserted).toHaveLength(1)
    expect(msgRepo.inserted[0]).toMatchObject({
      id: 'nudge-1',
      convId: 'single:node-peer',
      senderId: 'node-peer',
      kind: 'system',
      content: '对方发来一次窗口震动',
      status: 'sent'
    })
    expect(messages).toHaveLength(1)
    expect(messages[0]).toMatchObject({
      kind: 'system',
      text: '对方发来一次窗口震动',
      convId: 'single:node-peer'
    })
    expect(convRepo.bumped).toHaveLength(1)
    expect(convRepo.unread).toHaveLength(0)
  })

  it('收到带样式的互动写入对应提示并透传样式', () => {
    const msgRepo = new FakeMsgRepo()
    const messenger = new FakeMessenger()
    const convRepo = new FakeConvRepo()
    const chat = new ChatService({
      selfId: 'node-self',
      convRepo: convRepo as unknown as ConvRepo,
      msgRepo: msgRepo as unknown as MsgRepo,
      groupRepo: new FakeGroupRepo() as unknown as GroupRepo,
      messenger: messenger as unknown as Messenger
    })
    const nudges: Array<{ peerId: string; convId: string; style?: string }> = []
    chat.on('nudge', (event: { peerId: string; convId: string; style?: string }) => nudges.push(event))

    const env: Envelope<MsgPayload> = {
      v: 1,
      type: 'msg',
      id: 'nudge-ink',
      from: 'node-peer',
      ts: Date.now(),
      payload: { kind: 'nudge', style: 'ink' }
    }
    messenger.emit('incoming', env)

    messenger.emit('incoming', { ...env, id: 'nudge-ink-2' })

    expect(nudges).toHaveLength(2)
    expect(nudges[0]).toMatchObject({ peerId: 'node-peer', style: 'ink' })
    expect(nudges[1]).toMatchObject({ peerId: 'node-peer', style: 'ink' })
    expect(msgRepo.inserted).toHaveLength(2)
    expect(msgRepo.inserted[0]).toMatchObject({ content: '对方向你扔了一颗墨弹' })
  })

  it('未知样式的入站互动按普通震动处理', () => {
    const msgRepo = new FakeMsgRepo()
    const messenger = new FakeMessenger()
    const convRepo = new FakeConvRepo()
    const chat = new ChatService({
      selfId: 'node-self',
      convRepo: convRepo as unknown as ConvRepo,
      msgRepo: msgRepo as unknown as MsgRepo,
      groupRepo: new FakeGroupRepo() as unknown as GroupRepo,
      messenger: messenger as unknown as Messenger
    })
    const nudges: Array<{ peerId: string; convId: string; style?: string }> = []
    chat.on('nudge', (event: { peerId: string; convId: string; style?: string }) => nudges.push(event))

    const env: Envelope<MsgPayload> = {
      v: 1,
      type: 'msg',
      id: 'nudge-unknown',
      from: 'node-peer',
      ts: Date.now(),
      payload: { kind: 'nudge', style: 'firework' as never }
    }
    messenger.emit('incoming', env)

    expect(nudges).toHaveLength(1)
    expect(nudges[0].style).toBeUndefined()
    expect(msgRepo.inserted[0]).toMatchObject({ content: '对方发来一次窗口震动' })
  })

  it('免打扰会话收到震动只写提示，不触发窗口震动事件', () => {
    const msgRepo = new FakeMsgRepo()
    const messenger = new FakeMessenger()
    const convRepo = new FakeConvRepo()
    convRepo.muted.add('single:node-peer')
    const chat = new ChatService({
      selfId: 'node-self',
      convRepo: convRepo as unknown as ConvRepo,
      msgRepo: msgRepo as unknown as MsgRepo,
      groupRepo: new FakeGroupRepo() as unknown as GroupRepo,
      messenger: messenger as unknown as Messenger
    })
    const nudges: Array<{ peerId: string; convId: string }> = []
    chat.on('nudge', (event: { peerId: string; convId: string }) => nudges.push(event))

    const env: Envelope<MsgPayload> = {
      v: 1,
      type: 'msg',
      id: 'nudge-muted',
      from: 'node-peer',
      ts: Date.now(),
      payload: { kind: 'nudge' }
    }
    messenger.emit('incoming', env)

    expect(nudges).toHaveLength(0)
    expect(msgRepo.inserted).toHaveLength(1)
    expect(msgRepo.inserted[0]).toMatchObject({
      id: 'nudge-muted',
      convId: 'single:node-peer',
      kind: 'system',
      content: '对方发来一次窗口震动'
    })
    expect(convRepo.unread).toHaveLength(0)
  })
})

describe('ChatService 发剪贴板（决议 #321）', () => {
  function buildChat(messenger: FakeMessenger, msgRepo = new FakeMsgRepo(), convRepo = new FakeConvRepo()): ChatService {
    return new ChatService({
      selfId: 'node-self',
      convRepo: convRepo as unknown as ConvRepo,
      msgRepo: msgRepo as unknown as MsgRepo,
      groupRepo: new FakeGroupRepo() as unknown as GroupRepo,
      messenger: messenger as unknown as Messenger
    })
  }

  it('发送走可靠通道并写系统提示', async () => {
    const messenger = new FakeMessenger()
    const msgRepo = new FakeMsgRepo()
    const chat = buildChat(messenger, msgRepo)

    await expect(chat.sendClipboard('node-peer', '你好，这是剪贴板内容')).resolves.toEqual({ ok: true })
    expect(messenger.reliableSent).toHaveLength(1)
    const env = messenger.reliableSent[0].env as unknown as Envelope<ClipboardPayload>
    expect(env.type).toBe(MSG_TYPES.clipboard)
    expect(env.payload.text).toBe('你好，这是剪贴板内容')
    expect(msgRepo.inserted.some((m) => m.kind === 'system' && m.content.includes('剪贴板'))).toBe(true)
  })

  it('空文本 / 超长文本 / 对端不可达都拒绝且不写提示', async () => {
    const messenger = new FakeMessenger()
    messenger.reliableResult = false
    const msgRepo = new FakeMsgRepo()
    const chat = buildChat(messenger, msgRepo)

    await expect(chat.sendClipboard('node-peer', '   ')).resolves.toEqual({ ok: false, reason: 'invalid' })
    await expect(chat.sendClipboard('node-peer', 'x'.repeat(16 * 1024 + 1))).resolves.toEqual({ ok: false, reason: 'invalid' })
    await expect(chat.sendClipboard('node-peer', '正常内容')).resolves.toEqual({ ok: false, reason: 'undelivered' })
    expect(msgRepo.inserted).toHaveLength(0)
  })

  it('接收端写收到的系统提示并带对方名字', () => {
    const msgRepo = new FakeMsgRepo()
    const chat = buildChat(new FakeMessenger(), msgRepo)

    chat.receiveClipboardTip('node-peer', '贾洋', 12345)
    expect(msgRepo.inserted).toHaveLength(1)
    const tip = msgRepo.inserted[0]
    expect(tip.kind).toBe('system')
    expect(tip.content).toContain('贾洋')
    expect(tip.content).toContain('剪贴板')
  })
})

describe('ChatService PK', () => {
  it('发送 PK 走在线即时可靠通道，失败重试复用同一结果', async () => {
    const msgRepo = new FakeMsgRepo()
    const messenger = new FakeMessenger()
    messenger.reliableResult = false
    const chat = new ChatService({
      selfId: 'node-self',
      convRepo: new FakeConvRepo() as unknown as ConvRepo,
      msgRepo: msgRepo as unknown as MsgRepo,
      groupRepo: new FakeGroupRepo() as unknown as GroupRepo,
      messenger: messenger as unknown as Messenger,
      isOnline: (id) => id === 'node-peer'
    })

    const view = chat.sendPk('node-peer', 'dice')
    expect(view).toMatchObject({ kind: 'pk', text: '[PK] 骰子', status: 'sending' })
    expect(messenger.reliableSent).toHaveLength(1)
    const firstPayload = messenger.reliableSent[0].env.payload
    expect(firstPayload).toMatchObject({ kind: 'pk', game: 'dice' })
    await Promise.resolve()
    expect(msgRepo.get(view!.id)?.status).toBe('failed')

    messenger.reliableResult = true
    expect(chat.resend(view!.id)).toBe(true)
    expect(messenger.reliableSent).toHaveLength(2)
    expect(messenger.reliableSent[1].env.id).toBe(view!.id)
    expect(messenger.reliableSent[1].env.payload).toEqual(firstPayload)
  })

  it('角斗结果写入对应聊天，重复结算不重复写入', () => {
    const msgRepo = new FakeMsgRepo()
    const chat = new ChatService({
      selfId: 'node-self',
      convRepo: new FakeConvRepo() as unknown as ConvRepo,
      msgRepo: msgRepo as unknown as MsgRepo,
      messenger: new FakeMessenger() as unknown as Messenger
    })
    chat.recordDuelResult('node-peer', 'match-12345678', 'win')
    chat.recordDuelResult('node-peer', 'match-12345678', 'win')
    expect(msgRepo.inserted).toHaveLength(1)
    expect(msgRepo.inserted[0]).toMatchObject({ convId: 'single:node-peer', kind: 'system', content: '角斗结束：你获胜了' })
  })

  it('收到 PK 落库为安全摘要，真实结果只放 file_ref', () => {
    const msgRepo = new FakeMsgRepo()
    const messenger = new FakeMessenger()
    const chat = new ChatService({
      selfId: 'node-self',
      convRepo: new FakeConvRepo() as unknown as ConvRepo,
      msgRepo: msgRepo as unknown as MsgRepo,
      groupRepo: new FakeGroupRepo() as unknown as GroupRepo,
      messenger: messenger as unknown as Messenger
    })
    const messages: Array<{ kind: string; text: string; pkRef?: unknown }> = []
    chat.on('message', (msg: { kind: string; text: string; pkRef?: unknown }) => messages.push(msg))

    messenger.emit('incoming', {
      v: 1,
      type: 'msg',
      id: 'pk-1',
      from: 'node-peer',
      ts: Date.now(),
      payload: { kind: 'pk', game: 'rps', result: 'scissors' }
    } satisfies Envelope<MsgPayload>)

    expect(msgRepo.inserted[0]).toMatchObject({
      id: 'pk-1',
      convId: 'single:node-peer',
      kind: 'pk',
      content: '[PK] 猜拳',
      status: 'sent'
    })
    expect(JSON.parse(msgRepo.inserted[0].fileRef ?? '{}')).toEqual({
      game: 'rps',
      result: 'scissors'
    })
    expect(messages[0]).toMatchObject({
      kind: 'pk',
      text: '[PK] 猜拳',
      pkRef: { game: 'rps', result: 'scissors' }
    })
  })
})


it('屏幕协助每场一张本地卡片：原位更新、重复幂等，不计未读且删除后不复活', async () => {
  const msgRepo = new FakeMsgRepo(), convRepo = new FakeConvRepo(), messenger = new FakeMessenger()
  const chat = new ChatService({ selfId: 'self', msgRepo: msgRepo as unknown as MsgRepo,
    convRepo: convRepo as unknown as ConvRepo, messenger: messenger as unknown as Messenger })
  const messages: unknown[] = [], updates: unknown[] = []
  chat.on('message', msg => messages.push(msg))
  chat.on('message-updated', msg => updates.push(msg))
  const state: ScreenState = { revision: 1, sessionId: 'session', peerId: 'peer', peerName: '同事', peerIp: '127.0.0.1',
    role: 'viewer', phase: 'requesting', mode: 'auto', targetFps: 10, requestedAt: 1000 }
  chat.recordScreen(state, true)
  chat.recordScreen(state, true)
  chat.recordScreen({ ...state, phase: 'active', startedAt: 3000 }, false)
  const end = { ...state, phase: 'ended' as const, startedAt: 3000, endedAt: 5500, durationMs: 2500, reason: 'user' as const }
  chat.recordScreen(end, false)
  chat.recordScreen(end, false)
  chat.recordScreen(state, true)
  expect(messages).toHaveLength(1)
  expect(updates).toHaveLength(2)
  expect(msgRepo.rows.size).toBe(1)
  expect([...msgRepo.rows.values()][0]).toMatchObject({ ts: 1000, seq: 1, status: 'sent' })
  expect(JSON.parse([...msgRepo.rows.values()][0].file_ref!).screen.phase).toBe('ended')
  expect(convRepo.unread).toEqual([])
  expect(messenger.sent).toEqual([])
  msgRepo.rows.clear()
  chat.recordScreen({ ...end, reason: 'unsupported' }, false)
  expect(msgRepo.rows.size).toBe(0)
  chat.recordScreen({ ...state, sessionId: 'inbound', role: 'sharer', phase: 'ended', endedAt: 1000, reason: 'busy' }, true)
  expect(messages).toHaveLength(2)
  expect([...msgRepo.rows.values()][0].is_mine).toBe(0)
  await Promise.resolve()
})

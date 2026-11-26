import { defineStore } from 'pinia'
import type {
  ForumBoard,
  ForumCreateInput,
  ForumEmoji,
  ForumIdentity,
  ForumListInput,
  ForumMediaPick,
  ForumPostSummaryView,
  ForumPostView,
  ForumReplyInput,
  ForumReplyView,
  ForumSearchHit
} from '../../../shared/ipc'
import { FORUM_LIMITS, isForumBoard, isForumIdentity } from '../../../shared/forum'

// 小树林论坛（渲染层状态编排）：列表、当前帖子、草稿与屏蔽全部集中在这里，
// 组件只读状态并调用动作。所有数据都来自 main 的真实投影，失败只落到 error，
// 绝不在渲染层编造帖子或回复。

export type ForumSort = ForumListInput['sort']

export interface ForumDraft {
  board: ForumBoard
  title: string
  body: string
  identity: ForumIdentity
  aliasId: string
  aliasName: string
}

const DRAFT_KEY = 'yangge.forum.draft'

let forumListener: (() => void) | null = null
let draftRestored = false

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function defaultDraft(): ForumDraft {
  return { board: 'general', title: '', body: '', identity: 'real', aliasId: '', aliasName: '' }
}

function clampText(value: unknown, max: number): string {
  return typeof value === 'string' ? value.slice(0, max) : ''
}

function readSavedDraft(): ForumDraft {
  const fallback = defaultDraft()
  try {
    const raw = localStorage.getItem(DRAFT_KEY)
    if (!raw) return fallback
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return fallback
    const record = parsed as Record<string, unknown>
    return {
      board: isForumBoard(record.board) ? record.board : fallback.board,
      title: clampText(record.title, FORUM_LIMITS.title),
      body: clampText(record.body, FORUM_LIMITS.body),
      identity: isForumIdentity(record.identity) ? record.identity : fallback.identity,
      aliasId: clampText(record.aliasId, 64),
      aliasName: clampText(record.aliasName, FORUM_LIMITS.alias)
    }
  } catch {
    return fallback
  }
}

/** 合并已加载的回复与新一页：同 id 以新数据为准，按 createdAt 升序（主进程的排序）。 */
function mergeReplies(current: ForumReplyView[], incoming: ForumReplyView[]): ForumReplyView[] {
  if (current.length === 0) return incoming
  const byId = new Map<string, ForumReplyView>()
  for (const reply of incoming) byId.set(reply.id, reply)
  for (const reply of current) {
    if (!byId.has(reply.id)) byId.set(reply.id, reply)
  }
  return [...byId.values()].sort(
    (a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id)
  )
}

export const useForumStore = defineStore('forum', {
  state: () => ({
    summaries: [] as ForumPostSummaryView[],
    listLoading: false,
    board: null as ForumBoard | null,
    sort: 'latest' as ForumSort,
    searchQuery: '',
    searchHits: [] as ForumSearchHit[],
    searching: false,
    activePost: null as ForumPostView | null,
    postLoading: false,
    repliesLoading: false,
    unread: 0,
    blocks: [] as string[],
    error: '',
    draft: defaultDraft()
  }),
  actions: {
    /** 首次进入论坛：恢复草稿、订阅变更、加载屏蔽与列表。重复调用不会重复订阅。 */
    async init(): Promise<() => void> {
      if (!draftRestored) {
        draftRestored = true
        this.draft = readSavedDraft()
      }
      if (!forumListener) {
        forumListener = window.pantry.onForumChanged(() => {
          void this.refresh()
        })
      }
      try {
        this.blocks = await window.pantry.forumBlocks()
      } catch (error) {
        this.error = errorText(error)
      }
      await this.refresh()
      return () => {
        forumListener?.()
        forumListener = null
      }
    },

    /** 重新拉取列表与未读数；若已打开帖子则同步刷新它（保留已加载的回复）。 */
    async refresh(): Promise<void> {
      this.listLoading = true
      this.error = ''
      try {
        const [summaries, unread] = await Promise.all([
          window.pantry.forumList({
            ...(this.board ? { board: this.board } : {}),
            sort: this.sort,
            limit: FORUM_LIMITS.pageSize
          }),
          window.pantry.forumUnread()
        ])
        this.summaries = summaries
        this.unread = unread
      } catch (error) {
        this.error = errorText(error)
      } finally {
        this.listLoading = false
      }
      if (!this.activePost) return
      try {
        await this.reloadActivePost()
      } catch (error) {
        this.error = errorText(error)
      }
    },

    /** 从已加载回复的尾部继续取页；失败只记 error，不清空已有内容。 */
    async reloadActivePost(): Promise<void> {
      const current = this.activePost
      if (!current) return
      // 不带 cursor 重取首页：表情/点赞会改已有回复，增量取页只回新回复会让旧对象永远陈旧。
      const fetched = await window.pantry.forumGet(current.id)
      if (!fetched) {
        this.activePost = null
        return
      }
      // 已翻到更后面时保留多加载的回复，避免回滚分页。
      const replies =
        current.replies.length > fetched.replies.length
          ? mergeReplies(current.replies, fetched.replies)
          : fetched.replies
      this.activePost = { ...fetched, replies, hasMoreReplies: fetched.hasMoreReplies }
    },

    async setBoard(board: ForumBoard | null): Promise<void> {
      this.board = board
      await this.refresh()
    },

    async setSort(sort: ForumSort): Promise<void> {
      this.sort = sort
      await this.refresh()
    },

    async search(query: string): Promise<void> {
      this.searchQuery = query
      const trimmed = query.trim()
      if (!trimmed) {
        this.searchHits = []
        this.searching = false
        return
      }
      this.searching = true
      try {
        this.searchHits = await window.pantry.forumSearch(query)
      } catch (error) {
        this.error = errorText(error)
        this.searchHits = []
      } finally {
        this.searching = false
      }
    },

    async openPost(id: string): Promise<void> {
      this.postLoading = true
      this.error = ''
      try {
        const post = await window.pantry.forumGet(id)
        this.activePost = post
        if (!post) {
          this.error = '帖子不存在或已被删除'
          return
        }
        const summary = this.summaries.find((item) => item.id === id)
        if (summary) summary.unread = false
        try {
          await window.pantry.forumMarkRead(id)
          const count = await window.pantry.forumView(id)
          if (this.activePost?.id === id) this.activePost = { ...this.activePost, viewCount: count }
          this.unread = await window.pantry.forumUnread()
        } catch {
          // 已读同步失败不影响阅读；下一次 refresh 会校正未读数。
        }
      } catch (error) {
        this.error = errorText(error)
        this.activePost = null
      } finally {
        this.postLoading = false
      }
    },

    closePost(): void {
      this.activePost = null
      this.repliesLoading = false
    },

    /** 本地校验草稿后发帖；失败保留草稿，成功后清空正文并打开新帖。 */
    async createPost(attachments: Array<{ path: string; name: string }> = []): Promise<boolean> {
      const title = this.draft.title.trim()
      const body = this.draft.body.trim()
      const aliasName = this.draft.aliasName.trim()
      if (!title) {
        this.error = '标题不能为空'
        return false
      }
      if (title.length > FORUM_LIMITS.title) {
        this.error = `标题不能超过 ${FORUM_LIMITS.title} 个字符`
        return false
      }
      if (!body) {
        this.error = '正文不能为空'
        return false
      }
      if (body.length > FORUM_LIMITS.body) {
        this.error = `正文不能超过 ${FORUM_LIMITS.body} 个字符`
        return false
      }
      if (this.draft.identity === 'alias') {
        if (!aliasName) {
          this.error = '别名不能为空'
          return false
        }
        if (aliasName.length > FORUM_LIMITS.alias) {
          this.error = `别名不能超过 ${FORUM_LIMITS.alias} 个字符`
          return false
        }
      }
      const input: ForumCreateInput = {
        board: this.draft.board,
        title,
        body,
        identity: this.draft.identity
      }
      if (this.draft.identity === 'alias') {
        if (this.draft.aliasId.trim()) input.aliasId = this.draft.aliasId.trim()
        input.aliasName = aliasName
      }
      if (attachments.length) input.attachments = attachments
      try {
        const result = await window.pantry.forumCreate(input)
        if (!result.ok) {
          this.error = result.error
          return false
        }
        this.error = ''
        this.draft = { ...this.draft, title: '', body: '' }
        this.saveDraft()
        await this.refresh()
        await this.openPost(result.value.id)
        return true
      } catch (error) {
        this.error = errorText(error)
        return false
      }
    },

    async reply(
      body: string,
      replyToSeq?: number,
      attachments: Array<{ path: string; name: string }> = []
    ): Promise<boolean> {
      const post = this.activePost
      if (!post) {
        this.error = '请先打开帖子'
        return false
      }
      const text = body.trim()
      if (!text) {
        this.error = '回复不能为空'
        return false
      }
      if (text.length > FORUM_LIMITS.body) {
        this.error = `回复不能超过 ${FORUM_LIMITS.body} 个字符`
        return false
      }
      const input: ForumReplyInput = { body: text, identity: this.draft.identity }
      if (this.draft.identity === 'alias') {
        if (!this.draft.aliasName.trim()) {
          this.error = '别名不能为空'
          return false
        }
        if (this.draft.aliasId.trim()) input.aliasId = this.draft.aliasId.trim()
        input.aliasName = this.draft.aliasName.trim()
      }
      if (typeof replyToSeq === 'number') input.replyToSeq = replyToSeq
      if (attachments.length) input.attachments = attachments
      try {
        const result = await window.pantry.forumReply(post.id, input)
        if (!result.ok) {
          this.error = result.error
          return false
        }
        this.error = ''
        this.activePost = result.value
        return true
      } catch (error) {
        this.error = errorText(error)
        return false
      }
    },

    /** 表情是开关：已表态则撤回（null），否则加上；不关闭详情。 */
    async toggleReaction(kind: 'post' | 'reply', id: string, emoji: ForumEmoji): Promise<void> {
      const post = this.activePost
      if (!post) return
      const target =
        kind === 'post'
          ? post.id === id
            ? post.reactions.find((reaction) => reaction.emoji === emoji)
            : undefined
          : post.replies
              .find((reply) => reply.id === id)
              ?.reactions.find((reaction) => reaction.emoji === emoji)
      const next: ForumEmoji | null = target?.mine ? null : emoji
      try {
        const result = await window.pantry.forumReact(kind, id, next)
        if (!result.ok) {
          this.error = result.error
          return
        }
        this.error = ''
        await this.reloadActivePost()
      } catch (error) {
        this.error = errorText(error)
      }
    },

    async editPost(body: string, title?: string): Promise<boolean> {
      const post = this.activePost
      if (!post) return false
      try {
        const result = await window.pantry.forumEdit('post', post.id, body, title)
        if (!result.ok) {
          this.error = result.error
          return false
        }
        this.error = ''
        await this.refresh()
        return true
      } catch (error) {
        this.error = errorText(error)
        return false
      }
    },

    async removePost(): Promise<boolean> {
      const post = this.activePost
      if (!post) return false
      try {
        const result = await window.pantry.forumRemove('post', post.id)
        if (!result.ok) {
          this.error = result.error
          return false
        }
        this.error = ''
        this.activePost = null
        await this.refresh()
        return true
      } catch (error) {
        this.error = errorText(error)
        return false
      }
    },

    async hidePost(id: string): Promise<boolean> {
      try {
        await window.pantry.forumHide(id, true)
        if (this.activePost?.id === id) this.activePost = null
        this.error = ''
        await this.refresh()
        return true
      } catch (error) {
        this.error = errorText(error)
        return false
      }
    },

    async blockAuthor(authorKey: string): Promise<boolean> {
      try {
        await window.pantry.forumBlock(authorKey, true)
        this.error = ''
        this.blocks = await window.pantry.forumBlocks()
        await this.refresh()
        return true
      } catch (error) {
        this.error = errorText(error)
        return false
      }
    },

    async loadMoreReplies(): Promise<void> {
      const post = this.activePost
      if (!post || !post.hasMoreReplies || this.repliesLoading) return
      const last = post.replies[post.replies.length - 1]
      this.repliesLoading = true
      try {
        const fetched = await window.pantry.forumGet(post.id, last?.createdAt)
        if (!fetched) {
          this.activePost = null
          return
        }
        if (this.activePost?.id !== post.id) return
        this.activePost = {
          ...this.activePost,
          replies: mergeReplies(this.activePost.replies, fetched.replies),
          hasMoreReplies: fetched.hasMoreReplies
        }
      } catch (error) {
        this.error = errorText(error)
      } finally {
        this.repliesLoading = false
      }
    },

    async attachMedia(attachmentId: string): Promise<boolean> {
      try {
        const result = await window.pantry.forumAttachMedia(attachmentId)
        if (!result.ok) {
          this.error = result.error
          return false
        }
        this.error = ''
        await this.reloadActivePost()
        return true
      } catch (error) {
        this.error = errorText(error)
        return false
      }
    },

    /** 选择媒体只返回待发列表，附件归属由组件暂存到发帖/回复载荷里。 */
    async pickMedia(): Promise<ForumMediaPick[]> {
      try {
        return (await window.pantry.forumPickMedia()) ?? []
      } catch (error) {
        this.error = errorText(error)
        return []
      }
    },

    /** 草稿变更后由组件调用；写 localStorage 失败不影响内存状态。 */
    saveDraft(): void {
      try {
        localStorage.setItem(DRAFT_KEY, JSON.stringify(this.draft))
      } catch {
        // 隐私模式或配额不足时静默降级为仅内存草稿。
      }
    },

    updateDraft(patch: Partial<ForumDraft>): void {
      this.draft = { ...this.draft, ...patch }
      this.saveDraft()
    }
  }
})

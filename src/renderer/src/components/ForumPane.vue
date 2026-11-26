<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import PantryIcon from './PantryIcon.vue'
import PiMarkdown from './PiMarkdown.vue'
import ForumComposer from './forum/ForumComposer.vue'
import ForumAttachments from './forum/ForumAttachments.vue'
import ForumReactions from './forum/ForumReactions.vue'
import { useForumStore, type ForumDraft } from '../stores/forum'
import { FORUM_BOARDS, type ForumBoard, type ForumEmoji, type ForumIdentity } from '../../../shared/forum'
import { tr } from '../utils/i18n'

const store = useForumStore()

const BOARD_LABELS: Record<ForumBoard, string> = {
  general: '综合讨论',
  tech: '技术',
  notice: '公告',
  help: '互助',
  chat: '闲聊'
}

const SORT_LABELS: Array<{ value: 'latest' | 'active' | 'mine' | 'replied'; label: string }> = [
  { value: 'latest', label: '最新' },
  { value: 'active', label: '最近回复' },
  { value: 'mine', label: '我发的' },
  { value: 'replied', label: '我回复的' }
]

const composerOpen = ref(false)
const composerMode = ref<'post' | 'reply'>('post')
const replyToSeq = ref<number | null>(null)
const submitting = ref(false)
const editing = ref(false)
const editBody = ref('')
const editTitle = ref('')
const searchInput = ref<HTMLInputElement | null>(null)
const detailEl = ref<HTMLElement | null>(null)
const confirmDelete = ref(false)
const composerKey = ref(0)
let unsubscribe: (() => void) | null = null

const boardLabel = (board: ForumBoard): string => tr(BOARD_LABELS[board])
const boards = computed(() => FORUM_BOARDS.map((board) => ({ value: board, label: boardLabel(board) })))
const post = computed(() => store.activePost)
const summaryList = computed(() => (store.searchQuery.trim() ? store.searchHits : store.summaries))
const isSearching = computed(() => Boolean(store.searchQuery.trim()))

function identityBadge(identity: ForumIdentity, displayName: string): string {
  return identity === 'anon' ? displayName : displayName
}

function timeLabel(ts: number): string {
  if (!Number.isFinite(ts) || ts <= 0) return ''
  const diff = Date.now() - ts
  if (diff < 60_000) return tr('刚刚')
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} ${tr('分钟前')}`
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} ${tr('小时前')}`
  if (diff < 7 * 86_400_000) return `${Math.floor(diff / 86_400_000)} ${tr('天前')}`
  return new Date(ts).toLocaleDateString()
}

async function openPost(id: string): Promise<void> {
  // 点列表即离开编辑器，避免发帖页与帖子详情互相盖住。
  composerOpen.value = false
  await store.openPost(id)
  await nextTick()
  if (detailEl.value) detailEl.value.scrollTop = 0
}

function startPost(): void {
  composerMode.value = 'post'
  replyToSeq.value = null
  composerOpen.value = true
  composerKey.value += 1
  void nextTick(() => {
    if (detailEl.value) detailEl.value.scrollTop = 0
  })
}

function startReply(seq?: number): void {
  if (!post.value) return
  composerMode.value = 'reply'
  replyToSeq.value = typeof seq === 'number' ? seq : null
  composerOpen.value = true
  composerKey.value += 1
}

function closeComposer(): void {
  composerOpen.value = false
  composerMode.value = 'post'
  replyToSeq.value = null
}

async function submitComposer(payload: {
  board: ForumBoard
  title: string
  body: string
  identity: ForumIdentity
  aliasId: string
  aliasName: string
  attachments: Array<{ path: string; name: string }>
  replyToSeq: number | null
}): Promise<void> {
  if (submitting.value) return
  submitting.value = true
  try {
    store.updateDraft({
      board: payload.board,
      title: payload.title,
      body: payload.body,
      identity: payload.identity,
      aliasId: payload.aliasId,
      aliasName: payload.aliasName
    })
    const ok =
      composerMode.value === 'post'
        ? await store.createPost(payload.attachments)
        : await store.reply(payload.body, payload.replyToSeq ?? undefined, payload.attachments)
    if (ok) closeComposer()
  } finally {
    submitting.value = false
  }
}

function updateDraft(next: ForumDraft): void {
  store.updateDraft({
    board: next.board,
    title: next.title,
    body: next.body,
    identity: next.identity,
    aliasId: next.aliasId,
    aliasName: next.aliasName
  })
}

function beginEdit(): void {
  if (!post.value) return
  editing.value = true
  editBody.value = post.value.body
  editTitle.value = post.value.title
}

async function saveEdit(): Promise<void> {
  if (!editing.value) return
  const ok = await store.editPost(editBody.value, editTitle.value)
  if (ok) editing.value = false
}

async function confirmRemove(): Promise<void> {
  confirmDelete.value = false
  await store.removePost()
}

function onSearchInput(): void {
  void store.search(store.searchQuery)
}

function clearSearch(): void {
  store.searchQuery = ''
  void store.search('')
  void nextTick(() => searchInput.value?.focus())
}

function react(kind: 'post' | 'reply', id: string, emoji: ForumEmoji): void {
  void store.toggleReaction(kind, id, emoji)
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    if (confirmDelete.value) confirmDelete.value = false
    else if (editing.value) editing.value = false
    else if (composerOpen.value) closeComposer()
  }
}

watch(
  () => post.value?.id,
  () => {
    editing.value = false
    confirmDelete.value = false
  }
)

onMounted(async () => {
  document.addEventListener('keydown', onKeydown)
  unsubscribe = await store.init()
})

onBeforeUnmount(() => {
  document.removeEventListener('keydown', onKeydown)
  unsubscribe?.()
  unsubscribe = null
})

defineExpose({})
</script>

<template>
  <section class="forum-pane">
    <aside class="forum-list">
      <header class="list-head">
        <div class="list-title">
          <span class="list-mark" aria-hidden="true">{{ tr('林') }}</span>
          <div class="list-title-copy">
            <strong>{{ tr('小树林论坛') }}</strong>
            <small v-if="store.unread > 0" class="list-unread">{{ tr('{0} 条未读', { 0: store.unread }) }}</small>
            <small v-else>{{ tr('公司内网的公开讨论区') }}</small>
          </div>
        </div>
        <button class="post-btn" type="button" @click="startPost">
          <PantryIcon name="plus" :size="14" />
          <span>{{ tr('发帖') }}</span>
        </button>
      </header>

      <div class="search-row">
        <PantryIcon name="search" :size="14" />
        <input
          ref="searchInput"
          v-model="store.searchQuery"
          type="search"
          spellcheck="false"
          :placeholder="tr('搜索标题、正文和回复')"
          :aria-label="tr('搜索论坛')"
          @input="onSearchInput"
        />
        <button v-if="store.searchQuery" class="clear-btn" type="button" :aria-label="tr('清空搜索')" @click="clearSearch">
          <PantryIcon name="x" :size="12" />
        </button>
      </div>

      <div class="board-row" role="tablist" :aria-label="tr('版块')">
        <button
          type="button"
          role="tab"
          :aria-selected="store.board === null"
          :class="{ active: store.board === null }"
          @click="store.setBoard(null)"
        >
          {{ tr('全部') }}
        </button>
        <button
          v-for="board in boards"
          :key="board.value"
          type="button"
          role="tab"
          :aria-selected="store.board === board.value"
          :class="{ active: store.board === board.value }"
          @click="store.setBoard(board.value)"
        >
          {{ board.label }}
        </button>
      </div>

      <div class="sort-row">
        <button
          v-for="item in SORT_LABELS"
          :key="item.value"
          type="button"
          class="sort-btn"
          :class="{ active: store.sort === item.value }"
          @click="store.setSort(item.value)"
        >
          {{ tr(item.label) }}
        </button>
      </div>

      <div class="list-scroll">
        <button
          v-for="item in summaryList"
          :key="'postId' in item ? item.postId : item.id"
          type="button"
          class="list-item"
          :class="{ active: post?.id === ('postId' in item ? item.postId : item.id), unread: 'unread' in item && item.unread }"
          @click="openPost('postId' in item ? item.postId : item.id)"
        >
          <span class="item-top">
            <span class="item-board">{{ boardLabel(item.board) }}</span>
            <span class="item-time">{{ 'updatedAt' in item ? timeLabel(item.updatedAt) : '' }}</span>
          </span>
          <span class="item-title">{{ item.title }}</span>
          <span class="item-excerpt">{{ 'snippet' in item ? item.snippet : item.excerpt }}</span>
          <span v-if="'displayName' in item" class="item-meta">
            <span class="item-author" :class="{ anon: item.identity === 'anon' }">{{ identityBadge(item.identity, item.displayName) }}</span>
            <span v-if="item.replyCount > 0" class="item-stat">{{ tr('{0} 回复', { 0: item.replyCount }) }}</span>
            <span v-if="item.likeCount > 0" class="item-stat">{{ tr('{0} 赞', { 0: item.likeCount }) }}</span>
            <span v-if="item.viewCount > 0" class="item-stat">{{ tr('{0} 浏览', { 0: item.viewCount }) }}</span>
            <i v-if="item.unread" class="unread-dot" aria-hidden="true"></i>
          </span>
        </button>

        <div v-if="store.listLoading" class="list-empty">{{ tr('正在加载…') }}</div>
        <div v-else-if="!summaryList.length" class="list-empty">
          <p>{{ isSearching ? tr('没有匹配的帖子') : tr('还没有帖子') }}</p>
          <p>{{ isSearching ? tr('换个关键词试试') : tr('发第一帖，聊聊工作或生活') }}</p>
        </div>
      </div>

      <p v-if="store.error" class="list-error" role="status">{{ store.error }}</p>
    </aside>

    <main class="forum-detail">
      <!-- 发帖是独立页面：占满详情区，不叠在帖子下面，也不与回复坞同屏。 -->
      <div v-if="composerOpen && composerMode === 'post'" class="composer-page">
        <ForumComposer
          :key="composerKey"
          mode="post"
          :busy="submitting"
          :error="store.error"
          :reply-to="null"
          :draft="store.draft"
          @submit="submitComposer"
          @cancel="closeComposer"
          @update:draft="updateDraft"
        />
      </div>

      <template v-else>
      <div ref="detailEl" class="detail-scroll">
      <template v-if="post">
        <header class="detail-head">
          <div class="detail-title">
            <span class="detail-board">{{ boardLabel(post.board) }}</span>
            <h1>{{ post.title }}</h1>
            <div class="detail-meta">
              <span class="author" :class="{ anon: post.identity === 'anon' }">{{ post.displayName }}</span>
              <span>{{ timeLabel(post.createdAt) }}</span>
              <span v-if="post.revision > 1">{{ tr('已编辑') }}</span>
              <span>{{ tr('{0} 赞', { 0: post.likeCount }) }}</span>
              <span v-if="post.viewCount > 0" :title="tr('除你以外看过这篇帖子的同事数')">{{ tr('{0} 浏览', { 0: post.viewCount }) }}</span>
            </div>
          </div>
          <div class="detail-actions">
            <button v-if="post.isMine" class="ghost-btn" type="button" @click="beginEdit">{{ tr('编辑') }}</button>
            <button v-if="post.isMine" class="ghost-btn danger" type="button" @click="confirmDelete = true">{{ tr('删除') }}</button>
            <button class="ghost-btn" type="button" @click="store.hidePost(post.id)">{{ tr('隐藏') }}</button>
            <button class="icon-btn" type="button" :title="tr('关闭帖子')" :aria-label="tr('关闭帖子')" @click="store.closePost()">
              <PantryIcon name="x" :size="15" />
            </button>
          </div>
        </header>

        <div v-if="confirmDelete" class="confirm-bar" role="alertdialog">
          <span>{{ tr('删除后同事端也会隐藏这条帖子。') }}</span>
          <button type="button" class="ghost-btn" @click="confirmDelete = false">{{ tr('取消') }}</button>
          <button type="button" class="danger-btn" @click="confirmRemove">{{ tr('确认删除') }}</button>
        </div>

        <div class="detail-body">
          <template v-if="editing">
            <input v-model="editTitle" class="edit-title" type="text" maxlength="120" :aria-label="tr('标题')" />
            <textarea v-model="editBody" class="edit-body" rows="10" :aria-label="tr('正文')"></textarea>
            <div class="edit-actions">
              <button type="button" class="ghost-btn" @click="editing = false">{{ tr('取消') }}</button>
              <button type="button" class="primary-btn" @click="saveEdit">{{ tr('保存') }}</button>
            </div>
          </template>
          <PiMarkdown v-else class="post-body" :text="post.body" />
          <ForumAttachments :attachments="post.attachments" @load="store.attachMedia" />
          <ForumReactions
            :reactions="post.reactions"
            @react="react('post', post.id, $event)"
            @remove="react('post', post.id, $event)"
          />
        </div>

        <section class="reply-section">
          <header class="reply-head">
            <strong>{{ tr('{0} 条回复', { 0: post.replies.length }) }}</strong>
            <button class="ghost-btn" type="button" @click="startReply()">
              <PantryIcon name="plus" :size="13" />
              <span>{{ tr('回复') }}</span>
            </button>
          </header>

          <article v-for="(reply, index) in post.replies" :key="reply.id" class="reply-item">
            <div class="reply-meta">
              <span class="reply-index">#{{ index + 1 }}</span>
              <span class="author" :class="{ anon: reply.identity === 'anon' }">{{ reply.displayName }}</span>
              <span class="reply-time">{{ timeLabel(reply.createdAt) }}</span>
              <span v-if="reply.revision > 1" class="edited">{{ tr('已编辑') }}</span>
              <button class="reply-btn" type="button" @click="startReply(index + 1)">{{ tr('回复') }}</button>
            </div>
            <PiMarkdown class="reply-body" :text="reply.body" />
            <ForumAttachments :attachments="reply.attachments" @load="store.attachMedia" />
            <ForumReactions
              :reactions="reply.reactions"
              @react="react('reply', reply.id, $event)"
              @remove="react('reply', reply.id, $event)"
            />
          </article>

          <div v-if="!post.replies.length" class="reply-empty">{{ tr('还没有回复，来说两句。') }}</div>
          <button v-if="post.hasMoreReplies" class="more-btn" type="button" @click="store.loadMoreReplies()">
            {{ tr('加载更多回复') }}
          </button>
        </section>

      </template>

      <div v-else class="detail-empty">
        <span class="empty-mark" aria-hidden="true">{{ tr('林') }}</span>
        <h2>{{ tr('小树林论坛') }}</h2>
        <p>{{ tr('同事之间的公开讨论区，帖子只在内网同步。') }}</p>
        <button class="primary-btn" type="button" @click="startPost">{{ tr('发第一帖') }}</button>
      </div>
      </div>

      <!-- 回复坞固定在详情区底部：不随内容滚动，也不与内容重叠。 -->
      <footer v-if="post" class="reply-dock">
        <ForumComposer
          v-if="composerOpen && composerMode === 'reply'"
          :key="composerKey"
          mode="reply"
          :busy="submitting"
          :error="store.error"
          :reply-to="replyToSeq"
          :draft="store.draft"
          @submit="submitComposer"
          @cancel="closeComposer"
          @update:draft="updateDraft"
        />
        <button v-else class="reply-cta" type="button" @click="startReply()">
          <span>{{ tr('写下你的回复…') }}</span>
        </button>
      </footer>
      </template>
    </main>
  </section>
</template>

<style scoped>
.forum-pane {
  display: flex;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  padding-top: 32px;
  box-sizing: border-box;
  background: var(--bg-window);
  color: var(--text-1);
  --primary: #2f6f5e;
  --primary-hover: #275c4e;
  --primary-weak: rgba(47, 111, 94, 0.1);
  --on-primary: #fff;
  --font-xs: 12px;
  --font-sm: 13px;
  --font-md: 14px;
}
.forum-list {
  display: flex;
  flex: 0 0 288px;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  border-right: 1px solid var(--line);
  background: var(--bg-list);
}
.list-head {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 12px 12px 9px 14px;
  border-bottom: 1px solid var(--line);
}
.list-title { display: flex; align-items: center; gap: 9px; flex: 1; min-width: 0; }
.list-mark {
  display: grid;
  place-items: center;
  width: 30px;
  height: 30px;
  flex: 0 0 30px;
  border-radius: 9px;
  background: var(--primary);
  color: var(--on-primary);
  font-size: 13px;
  font-weight: 700;
}
.list-title-copy { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
.list-title-copy strong { font-size: 13px; font-weight: 700; }
.list-title-copy small { color: var(--text-3); font-size: 10px; }
.post-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 29px;
  padding: 0 9px;
  border: 0;
  border-radius: 7px;
  background: var(--primary);
  color: var(--on-primary);
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}
.post-btn:hover { background: var(--primary-hover); }
.search-row {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 9px 10px 6px;
  padding: 0 8px;
  height: 32px;
  border: 1px solid transparent;
  border-radius: 8px;
  background: var(--bg-window);
  color: var(--text-3);
}
.search-row:focus-within { border-color: var(--primary); }
.search-row input {
  width: 100%;
  min-width: 0;
  height: 30px;
  border: 0;
  background: transparent;
  color: var(--text-1);
  font: inherit;
  font-size: 11px;
  outline: none;
}
.search-row input::-webkit-search-cancel-button { display: none; }
.clear-btn {
  display: grid;
  place-items: center;
  width: 20px;
  height: 20px;
  padding: 0;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--text-3);
  cursor: pointer;
}
.board-row {
  display: flex;
  flex-wrap: wrap;
  gap: 3px;
  padding: 0 10px 6px;
}
.board-row button {
  height: 24px;
  padding: 0 7px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--text-3);
  font: inherit;
  font-size: 10px;
  cursor: pointer;
}
.board-row button:hover { color: var(--text-1); background: var(--bg-window); }
.board-row button.active {
  border-color: color-mix(in srgb, var(--primary) 24%, var(--line));
  background: var(--primary-weak);
  color: var(--primary);
  font-weight: 600;
}
.sort-row {
  display: flex;
  align-items: center;
  gap: 2px;
  min-width: 0;
  padding: 0 10px 7px;
  border-bottom: 1px solid var(--line);
  flex-wrap: nowrap;
  overflow: hidden;
}
.sort-btn {
  height: 23px;
  flex: 0 0 auto;
  padding: 0 6px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--text-3);
  font: inherit;
  font-size: 10px;
  cursor: pointer;
}
.sort-btn:hover { color: var(--text-1); }
.sort-btn.active { background: var(--bg-window); color: var(--text-1); font-weight: 600; }
.list-unread { overflow: hidden; text-overflow: ellipsis; color: var(--primary); font-size: 10px; font-weight: 600; white-space: nowrap; }
.list-scroll { flex: 1; min-height: 0; overflow-y: auto; padding: 5px 7px 8px; }
.list-item {
  display: flex;
  flex-direction: column;
  gap: 2px;
  width: 100%;
  min-width: 0;
  padding: 8px 8px;
  border: 1px solid transparent;
  border-radius: 8px;
  background: transparent;
  color: var(--text-2);
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.list-item:hover { background: var(--bg-window); }
.list-item.active {
  border-color: color-mix(in srgb, var(--primary) 18%, var(--line));
  background: var(--bg-window);
  box-shadow: inset 2px 0 0 var(--primary);
}
.item-top { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
.item-board { color: var(--primary); font-size: 9px; font-weight: 650; }
.item-time { color: var(--text-3); font-size: 9px; }
.item-title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text-1);
  font-size: 12px;
  font-weight: 600;
}
.item-excerpt {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  color: var(--text-3);
  font-size: 10px;
  line-height: 1.5;
}
.item-meta { display: flex; align-items: center; gap: 7px; margin-top: 1px; color: var(--text-3); font-size: 9px; }
.item-stat { flex: 0 0 auto; white-space: nowrap; }
.item-author { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.item-author.anon { color: var(--text-3); font-style: italic; }
.unread-dot { width: 5px; height: 5px; border-radius: 50%; background: var(--primary); }
.list-empty { padding: 18px 12px; color: var(--text-3); font-size: 10px; line-height: 1.7; text-align: center; }
.list-empty p { margin: 0 0 2px; }
.list-error { margin: 0; padding: 6px 12px; color: var(--danger); font-size: 10px; }
.forum-detail {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  background: var(--bg-window);
}
/* 内容独立滚动，回复坞占独立一行：两者不重叠，图片也不会从底下穿出来。 */
.detail-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 18px 26px 18px;
}
.reply-dock {
  flex: 0 0 auto;
  padding: 10px 26px 14px;
  border-top: 1px solid var(--line);
  background: var(--bg-window);
}
.composer-page {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
  padding: 18px 26px 26px;
}
/* 发帖是整页编辑：编辑器撑满详情区，正文随窗口拉伸，底部按钮贴页脚。 */
.composer-page :deep(.composer) {
  flex: 1;
  min-height: 0;
}
.composer-page :deep(.main) {
  flex: 1;
  min-height: 0;
}
.composer-page :deep(.body-input) {
  flex: 1;
  max-height: none;
}
.detail-head { display: flex; align-items: flex-start; gap: 12px; }
.detail-title { flex: 1; min-width: 0; }
.detail-board { color: var(--primary); font-size: 10px; font-weight: 650; }
.detail-title h1 { margin: 3px 0 5px; color: var(--text-1); font-size: 19px; font-weight: 700; line-height: 1.35; }
.detail-meta { display: flex; align-items: center; gap: 9px; color: var(--text-3); font-size: 10px; }
.author { color: var(--text-2); font-weight: 600; }
.author.anon { color: var(--text-3); font-style: italic; font-weight: 500; }
.detail-actions { display: flex; align-items: center; gap: 3px; flex: 0 0 auto; }
.detail-body { padding: 14px 0 4px; font-size: 13.5px; }
.post-body { line-height: 1.75; }
.confirm-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 10px;
  padding: 7px 9px;
  border: 1px solid color-mix(in srgb, var(--danger) 22%, var(--line));
  border-radius: 8px;
  background: color-mix(in srgb, var(--danger) 6%, var(--bg-list));
  color: var(--text-2);
  font-size: 11px;
}
.confirm-bar span { flex: 1; }
.edit-title {
  width: 100%;
  height: 34px;
  margin-bottom: 8px;
  padding: 0 10px;
  border: 1px solid var(--line);
  border-radius: 7px;
  background: var(--bg-input);
  color: var(--text-1);
  font: inherit;
  font-size: 13px;
}
.edit-body {
  width: 100%;
  min-height: 180px;
  padding: 9px 10px;
  border: 1px solid var(--line);
  border-radius: 7px;
  background: var(--bg-input);
  color: var(--text-1);
  font: inherit;
  font-size: 13px;
  line-height: 1.7;
  resize: vertical;
}
.edit-actions { display: flex; justify-content: flex-end; gap: 6px; margin-top: 8px; }
.reply-section { margin-top: 16px; padding-top: 12px; border-top: 1px solid var(--line); }
.reply-head { display: flex; align-items: center; justify-content: space-between; }
.reply-head strong { font-size: 12px; }
.reply-item { padding: 10px 0; border-bottom: 1px solid var(--line); }
.reply-item:last-of-type { border-bottom: 0; }
.reply-meta { display: flex; align-items: center; gap: 7px; color: var(--text-3); font-size: 10px; }
.reply-index { color: var(--text-3); font-family: ui-monospace, SFMono-Regular, Consolas, monospace; }
.reply-time { color: var(--text-3); }
.edited { color: var(--text-3); font-style: italic; }
.reply-btn {
  margin-left: auto;
  border: 0;
  background: none;
  color: var(--primary);
  font: inherit;
  font-size: 10px;
  cursor: pointer;
}
.reply-body { margin: 5px 0 6px; font-size: 13px; line-height: 1.72; }
.reply-empty { padding: 14px 0; color: var(--text-3); font-size: 11px; }
.more-btn {
  display: block;
  width: 100%;
  height: 30px;
  margin-top: 8px;
  border: 1px solid var(--line);
  border-radius: 7px;
  background: var(--bg-list);
  color: var(--text-2);
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}
.reply-cta {
  display: block;
  width: 100%;
  margin-top: 14px;
  padding: 10px 12px;
  border: 1px solid var(--line);
  border-radius: 9px;
  background: var(--bg-list);
  color: var(--text-3);
  font: inherit;
  font-size: 11px;
  text-align: left;
  cursor: text;
}
.reply-cta:hover { border-color: var(--primary); color: var(--text-2); }
.detail-empty {
  display: flex;
  flex: 1;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  color: var(--text-3);
  text-align: center;
}
.empty-mark {
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  border-radius: 12px;
  background: var(--primary-weak);
  color: var(--primary);
  font-size: 16px;
  font-weight: 700;
}
.detail-empty h2 { margin: 0; color: var(--text-1); font-size: 15px; }
.detail-empty p { margin: 0; font-size: 11px; }
.ghost-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 27px;
  padding: 0 8px;
  border: 1px solid var(--line);
  border-radius: 6px;
  background: transparent;
  color: var(--text-2);
  font: inherit;
  font-size: 10px;
  cursor: pointer;
}
.ghost-btn:hover { background: var(--surface-hover); color: var(--text-1); }
.ghost-btn.danger:hover { color: var(--danger); border-color: var(--danger); }
.icon-btn {
  display: grid;
  place-items: center;
  width: 27px;
  height: 27px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--text-3);
  cursor: pointer;
}
.icon-btn:hover { background: var(--surface-hover); color: var(--text-1); }
.primary-btn {
  height: 29px;
  padding: 0 12px;
  border: 0;
  border-radius: 7px;
  background: var(--primary);
  color: var(--on-primary);
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}
.danger-btn {
  height: 29px;
  padding: 0 12px;
  border: 0;
  border-radius: 7px;
  background: var(--danger);
  color: #fff;
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}
@media (max-width: 1080px) {
  .forum-list { flex-basis: 250px; }
  .forum-detail { padding: 16px 18px 22px; }
}
@media (max-width: 860px) {
  .forum-pane { flex-direction: column; }
  .forum-list { flex: 0 0 42%; border-right: 0; border-bottom: 1px solid var(--line); }
}
</style>

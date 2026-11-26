<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { tr } from '../../utils/i18n'
import { formatBytes } from '../../utils/format'
import { FORUM_BOARDS, FORUM_LIMITS } from '../../../../shared/forum'
import type { ForumBoard, ForumIdentity } from '../../../../shared/forum'
import ForumIdentityPicker from './ForumIdentityPicker.vue'

// 论坛发帖/回复编辑器：只负责收集与本机文件路径，上传与落库交给主进程。

interface ComposerDraft {
  board: ForumBoard
  title: string
  body: string
  identity: ForumIdentity
  aliasId: string
  aliasName: string
}

interface PickedAttachment {
  path: string
  name: string
  size: number
  kind: 'image' | 'video'
}

interface SubmitPayload {
  board: ForumBoard
  title: string
  body: string
  identity: ForumIdentity
  aliasId: string
  aliasName: string
  attachments: Array<{ path: string; name: string }>
  replyToSeq: number | null
}

const props = defineProps<{
  mode: 'post' | 'reply'
  busy: boolean
  error: string
  replyTo: number | null
  draft: ComposerDraft
}>()

const emit = defineEmits<{
  submit: [SubmitPayload]
  cancel: []
  'update:draft': [ComposerDraft]
}>()

const ACCEPT = '.png,.jpg,.jpeg,.webp,.gif,.mp4,.webm'
const MAX_BODY_HEIGHT = 320

const BOARD_LABELS: Record<ForumBoard, string> = {
  general: '综合讨论',
  tech: '技术',
  notice: '公告',
  help: '互助',
  chat: '闲聊'
}

const boards = computed(() => FORUM_BOARDS.map((board) => ({ value: board, label: tr(BOARD_LABELS[board]) })))

const attachments = ref<PickedAttachment[]>([])
const notice = ref('')
const replyCleared = ref(false)
const bodyEl = ref<HTMLTextAreaElement | null>(null)
const fileInput = ref<HTMLInputElement | null>(null)

const isPost = computed(() => props.mode === 'post')
const shownReplyTo = computed(() => (props.mode === 'reply' && !replyCleared.value ? props.replyTo : null))
const tooManyAttachments = computed(() => attachments.value.length > FORUM_LIMITS.attachments)
const canSubmit = computed(() => {
  if (props.busy || tooManyAttachments.value) return false
  if (!props.draft.body.trim()) return false
  if (isPost.value && !props.draft.title.trim()) return false
  return true
})

const identityValue = computed(() => ({
  identity: props.draft.identity,
  aliasId: props.draft.aliasId,
  aliasName: props.draft.aliasName
}))

// 用 v-model 代理让输入法组词不被中途改写打断。
const titleModel = computed({
  get: () => props.draft.title,
  set: (value: string) => patchDraft({ title: value.slice(0, FORUM_LIMITS.title) })
})

const bodyModel = computed({
  get: () => props.draft.body,
  set: (value: string) => patchDraft({ body: value.slice(0, FORUM_LIMITS.body) })
})

function patchDraft(patch: Partial<ComposerDraft>): void {
  emit('update:draft', { ...props.draft, ...patch })
}

function onIdentityUpdate(value: { identity: ForumIdentity; aliasId: string; aliasName: string }): void {
  patchDraft({ identity: value.identity, aliasId: value.aliasId, aliasName: value.aliasName })
}

function onBoardChange(event: Event): void {
  patchDraft({ board: (event.target as HTMLSelectElement).value as ForumBoard })
}

function resizeBody(): void {
  const el = bodyEl.value
  if (!el) return
  el.style.height = 'auto'
  el.style.height = `${Math.min(el.scrollHeight, MAX_BODY_HEIGHT)}px`
}

function attachmentKind(file: File): 'image' | 'video' {
  return /\.(?:mp4|webm)$/i.test(file.name) ? 'video' : 'image'
}

function attachmentLimit(kind: 'image' | 'video'): number {
  return kind === 'video' ? FORUM_LIMITS.videoBytes : FORUM_LIMITS.imageBytes
}

function totalBytes(list: PickedAttachment[]): number {
  return list.reduce((sum, item) => sum + item.size, 0)
}

function addFiles(files: FileList | null): void {
  if (!files) return
  const next = [...attachments.value]
  let rejected = ''
  for (const file of Array.from(files)) {
    const path = (file as File & { path?: unknown }).path
    // 浏览器里没有 path，绝不在这里读取或上传字节。
    if (typeof path !== 'string' || !path) continue
    if (next.some((item) => item.path === path)) continue
    if (!/\.(?:png|jpe?g|webp|gif|mp4|webm)$/i.test(file.name)) {
      rejected = tr('只支持图片（PNG/JPG/WebP/GIF）与视频（MP4/WebM）')
      continue
    }
    if (next.length >= FORUM_LIMITS.attachments) {
      rejected = tr('最多添加 {0} 个附件', { 0: FORUM_LIMITS.attachments })
      break
    }
    const kind = attachmentKind(file)
    if (file.size > attachmentLimit(kind)) {
      rejected = tr('{0} 超过单个附件大小限制', { 0: file.name })
      continue
    }
    if (totalBytes(next) + file.size > FORUM_LIMITS.totalAttachmentBytes) {
      rejected = tr('附件总大小超过限制')
      break
    }
    next.push({ path, name: file.name, size: file.size, kind })
  }
  attachments.value = next
  notice.value = rejected
}

function onFileChange(event: Event): void {
  const input = event.target as HTMLInputElement
  addFiles(input.files)
  input.value = ''
}

function pickFiles(): void {
  fileInput.value?.click()
}

function removeAttachment(index: number): void {
  attachments.value = attachments.value.filter((_, current) => current !== index)
  if (!tooManyAttachments.value) notice.value = ''
}

function clearReplyTarget(): void {
  replyCleared.value = true
}

function submit(): void {
  if (!canSubmit.value) return
  const aliasSelected = props.draft.identity === 'alias'
  emit('submit', {
    board: props.draft.board,
    title: isPost.value ? props.draft.title.trim() : '',
    body: props.draft.body.trim(),
    identity: props.draft.identity,
    aliasId: aliasSelected ? props.draft.aliasId : '',
    aliasName: aliasSelected ? props.draft.aliasName.trim() : '',
    attachments: attachments.value.map(({ path, name }) => ({ path, name })),
    replyToSeq: props.mode === 'reply' ? shownReplyTo.value : null
  })
}

watch(
  () => props.draft.body,
  () => void nextTick(resizeBody)
)
watch(
  () => props.replyTo,
  () => {
    replyCleared.value = false
  }
)
onMounted(resizeBody)
</script>

<template>
  <section class="composer" :class="{ 'is-reply': !isPost }" :aria-label="isPost ? tr('发布新帖') : tr('回复帖子')">
    <header class="head">
      <span class="mode-label">{{ isPost ? tr('发布新帖') : tr('回复帖子') }}</span>
      <button type="button" class="close" :aria-label="tr('关闭')" :title="tr('关闭')" @click="emit('cancel')">
        ×
      </button>
    </header>

    <div class="main">
      <div v-if="isPost" class="row">
        <label class="field board-field">
          <span class="field-label">{{ tr('版块') }}</span>
          <select
            class="field-input"
            :value="draft.board"
            @change="onBoardChange"
          >
            <option v-for="board in boards" :key="board.value" :value="board.value">{{ board.label }}</option>
          </select>
        </label>
        <label class="field title-field">
          <span class="field-label">
            {{ tr('标题') }}
            <span class="counter">{{ draft.title.length }}/{{ FORUM_LIMITS.title }}</span>
          </span>
          <input
            v-model="titleModel"
            class="field-input"
            type="text"
            :maxlength="FORUM_LIMITS.title"
            :placeholder="tr('一句话说清楚你想聊什么')"
          />
        </label>
      </div>

      <div v-if="shownReplyTo !== null" class="reply-target">
        <span>{{ tr('回复 #{0}', { 0: shownReplyTo ?? '' }) }}</span>
        <button type="button" class="clear" :aria-label="tr('取消回复该楼层')" :title="tr('取消回复该楼层')" @click="clearReplyTarget">
          ×
        </button>
      </div>

      <textarea
        ref="bodyEl"
        v-model="bodyModel"
        class="field-input body-input"
        :maxlength="FORUM_LIMITS.body"
        :rows="isPost ? 5 : 3"
        :aria-label="isPost ? tr('正文') : tr('回复内容')"
        :placeholder="isPost ? tr('正文内容，支持换行') : tr('写下你的回复')"
      />

      <div class="attachments">
        <button
          type="button"
          class="attach-button"
          :disabled="attachments.length >= FORUM_LIMITS.attachments || busy"
          @click="pickFiles"
        >
          {{ tr('添加图片或视频') }}
        </button>
        <span class="attach-hint">{{ tr('最多 {0} 个', { 0: FORUM_LIMITS.attachments }) }}</span>
        <input
          ref="fileInput"
          class="file-input"
          type="file"
          multiple
          hidden
          :accept="ACCEPT"
          @change="onFileChange"
        />
        <ul v-if="attachments.length" class="chips">
          <li v-for="(item, index) in attachments" :key="item.path" class="chip">
            <span class="chip-kind">{{ item.kind === 'video' ? tr('视频') : tr('图片') }}</span>
            <span class="chip-name" :title="item.name">{{ item.name }}</span>
            <span class="chip-size">{{ formatBytes(item.size) }}</span>
            <button
              type="button"
              class="chip-remove"
              :aria-label="tr('移除 {0}', { 0: item.name })"
              :title="tr('移除 {0}', { 0: item.name })"
              @click="removeAttachment(index)"
            >
              ×
            </button>
          </li>
        </ul>
      </div>

      <p v-if="error" class="error" role="alert">{{ error }}</p>
      <p v-else-if="notice" class="error" role="status">{{ notice }}</p>
    </div>

    <footer class="foot">
      <ForumIdentityPicker class="identity" :model-value="identityValue" @update:model-value="onIdentityUpdate" />
      <div class="actions">
        <button type="button" class="btn ghost" :disabled="busy" @click="emit('cancel')">
          {{ tr('取消') }}
        </button>
        <button type="button" class="btn primary" :disabled="!canSubmit || busy" @click="submit">
          {{ busy ? tr('提交中') : isPost ? tr('发布') : tr('回复') }}
        </button>
      </div>
    </footer>
  </section>
</template>

<style scoped>
.composer {
  display: flex;
  flex-direction: column;
  background: var(--bg-window);
  border: 1px solid var(--line);
  border-radius: 10px;
  box-shadow: var(--shadow-soft);
  color: var(--text-1);
  font-size: 12px;
  overflow: hidden;
}

.head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 12px;
  border-bottom: 1px solid var(--line);
}

.mode-label {
  font-size: 13px;
  font-weight: 600;
}

.close {
  border: none;
  background: transparent;
  color: var(--text-3);
  font: inherit;
  font-size: 16px;
  line-height: 1;
  padding: 2px 4px;
  border-radius: var(--radius-control);
  cursor: pointer;
}

.close:hover {
  color: var(--text-1);
  background: var(--bg-list);
}

.main {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px;
}

.row {
  display: flex;
  gap: 8px;
}

.field {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.board-field {
  flex: 0 0 116px;
}

.title-field {
  flex: 1 1 auto;
}

.field-label {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  font-size: 11px;
  color: var(--text-3);
}

.counter {
  margin-left: auto;
  font-variant-numeric: tabular-nums;
}

.field-input {
  width: 100%;
  box-sizing: border-box;
  font: inherit;
  font-size: 13px;
  color: var(--text-1);
  background: var(--bg-input);
  border: 1px solid var(--line);
  border-radius: var(--radius-control);
  padding: 5px 8px;
}

.field-input::placeholder {
  color: var(--text-3);
}

.field-input:focus-visible {
  outline: none;
  border-color: var(--primary);
  box-shadow: 0 0 0 2px var(--primary-weak);
}

select.field-input {
  cursor: pointer;
}

.body-input {
  display: block;
  min-height: 76px;
  max-height: 320px;
  line-height: 1.6;
  resize: none;
  overflow-y: auto;
  font-family: inherit;
}

.is-reply .body-input {
  min-height: 62px;
}

.reply-target {
  display: inline-flex;
  align-items: center;
  align-self: flex-start;
  gap: 4px;
  padding: 1px 4px 1px 8px;
  border-radius: 999px;
  background: var(--primary-weak);
  color: var(--primary);
  font-size: 11px;
}

.clear {
  border: none;
  background: transparent;
  color: inherit;
  font: inherit;
  font-size: 13px;
  line-height: 1;
  cursor: pointer;
  padding: 1px 3px;
  border-radius: 999px;
}

.clear:hover {
  background: var(--bg-window);
}

.attachments {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.attach-button {
  font: inherit;
  font-size: 12px;
  color: var(--text-2);
  background: transparent;
  border: 1px dashed var(--line);
  border-radius: var(--radius-control);
  padding: 3px 9px;
  cursor: pointer;
}

.attach-button:hover:not(:disabled) {
  color: var(--primary);
  border-color: var(--primary);
}

.attach-button:disabled {
  opacity: 0.55;
  cursor: default;
}

.attach-hint {
  font-size: 11px;
  color: var(--text-3);
}

.file-input {
  display: none;
}

.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  width: 100%;
  margin: 0;
  padding: 0;
  list-style: none;
}

.chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  max-width: 100%;
  padding: 2px 4px 2px 8px;
  border: 1px solid var(--line);
  border-radius: 6px;
  background: var(--bg-list);
  font-size: 11px;
  color: var(--text-2);
}

.chip-kind {
  color: var(--text-3);
}

.chip-name {
  max-width: 200px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text-1);
}

.chip-size {
  color: var(--text-3);
  font-variant-numeric: tabular-nums;
}

.chip-remove {
  border: none;
  background: transparent;
  color: var(--text-3);
  font: inherit;
  font-size: 13px;
  line-height: 1;
  padding: 1px 3px;
  border-radius: 4px;
  cursor: pointer;
}

.chip-remove:hover {
  color: var(--text-1);
  background: var(--bg-window);
}

.error {
  margin: 0;
  font-size: 12px;
  line-height: 1.5;
  color: var(--danger);
}

.foot {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  justify-content: space-between;
  gap: 8px 12px;
  padding: 8px 12px;
  border-top: 1px solid var(--line);
  background: var(--bg-list);
}

.identity {
  flex: 1 1 260px;
  min-width: 0;
}

.actions {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-left: auto;
}

.btn {
  font: inherit;
  font-size: 12px;
  line-height: 1.4;
  padding: 5px 14px;
  border-radius: var(--radius-control);
  border: 1px solid var(--line);
  background: var(--bg-window);
  color: var(--text-2);
  cursor: pointer;
}

.btn:hover:not(:disabled) {
  color: var(--text-1);
  border-color: var(--text-3);
}

.btn.primary {
  background: var(--primary);
  border-color: var(--primary);
  color: var(--on-primary);
}

.btn.primary:hover:not(:disabled) {
  background: var(--primary);
  border-color: var(--primary);
  color: var(--on-primary);
  filter: brightness(1.05);
}

.btn:disabled {
  opacity: 0.5;
  cursor: default;
}

.btn:focus-visible,
.close:focus-visible,
.clear:focus-visible,
.attach-button:focus-visible,
.chip-remove:focus-visible {
  outline: 2px solid var(--primary-weak);
  outline-offset: 1px;
}
</style>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref } from 'vue'
import { FORUM_LIMITS } from '../../../../shared/forum'
import type { ForumAttachmentView } from '../../../../shared/ipc'
import { tr } from '../../utils/i18n'

// 论坛附件区：最多 9 个的 3 列网格。图片/视频只有在主进程缓存完成后才用
// forum-media://<id> 取流；未就绪时显示占位与「点击加载」，加载失败提示作者可能离线。
// 图片点击在本组件内开灯箱，不依赖公共 ImageViewer。

const props = withDefaults(
  defineProps<{
    attachments: ForumAttachmentView[]
    disabled?: boolean
  }>(),
  { disabled: false }
)

const emit = defineEmits<{ load: [id: string] }>()

const visible = computed(() => props.attachments.slice(0, FORUM_LIMITS.attachments))
const lightboxId = ref<string | null>(null)
const lightboxCloseEl = ref<HTMLButtonElement | null>(null)

const lightboxAttachment = computed<ForumAttachmentView | null>(() => {
  if (!lightboxId.value) return null
  const item = visible.value.find((attachment) => attachment.id === lightboxId.value)
  return item && item.cacheState === 'ready' && item.kind === 'image' ? item : null
})

function mediaUrl(id: string): string {
  return `forum-media://${id}`
}

/** 附件面板只关心 KB/MB 两档：图片/视频不可能以字节为单位展示。 */
function formatSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return ''
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`
  }
  const mb = bytes / (1024 * 1024)
  return `${mb >= 10 ? Math.round(mb) : mb.toFixed(1)} MB`
}

function statusText(attachment: ForumAttachmentView): string {
  return attachment.cacheState === 'failed' ? tr('作者可能离线') : ''
}

function openLightbox(attachment: ForumAttachmentView): void {
  if (attachment.cacheState !== 'ready') return
  lightboxId.value = attachment.id
  document.addEventListener('keydown', onLightboxKeyDown)
  void nextTick(() => lightboxCloseEl.value?.focus())
}

function closeLightbox(): void {
  if (!lightboxId.value) return
  lightboxId.value = null
  document.removeEventListener('keydown', onLightboxKeyDown)
}

function onLightboxKeyDown(event: KeyboardEvent): void {
  if (event.key !== 'Escape') return
  event.stopPropagation()
  closeLightbox()
}

onBeforeUnmount(closeLightbox)
</script>

<template>
  <div v-if="visible.length > 0" class="forum-attachments">
    <div
      v-for="attachment in visible"
      :key="attachment.id"
      class="tile"
      :class="`tile--${attachment.kind}`"
    >
      <!-- 已缓存图片：缩略图即灯箱入口 -->
      <button
        v-if="attachment.kind === 'image' && attachment.cacheState === 'ready'"
        type="button"
        class="thumb"
        :title="tr('查看大图')"
        :aria-label="`${tr('查看大图')} ${attachment.name}`"
        @click="openLightbox(attachment)"
      >
        <img class="thumb__img" :src="mediaUrl(attachment.id)" :alt="attachment.name" loading="lazy" />
      </button>

      <!-- 已缓存视频：直接内嵌播放 -->
      <video
        v-else-if="attachment.kind === 'video' && attachment.cacheState === 'ready'"
        class="video"
        controls
        preload="metadata"
        :src="mediaUrl(attachment.id)"
        :title="attachment.name"
      ></video>

      <!-- 未缓存：中性占位 + 加载动作 -->
      <div v-else class="placeholder">
        <span v-if="attachment.kind === 'video'" class="placeholder__glyph" aria-hidden="true">▶</span>
        <span class="placeholder__name" :title="attachment.name">{{ attachment.name }}</span>
        <span v-if="formatSize(attachment.size)" class="placeholder__meta">
          {{ formatSize(attachment.size) }}
        </span>
        <span v-if="statusText(attachment)" class="placeholder__state">{{ statusText(attachment) }}</span>
        <button
          v-if="attachment.cacheState === 'fetching'"
          type="button"
          class="placeholder__action"
          disabled
        >
          {{ tr('正在加载…') }}
        </button>
        <button
          v-else
          type="button"
          class="placeholder__action"
          :disabled="disabled"
          @click="emit('load', attachment.id)"
        >
          {{ attachment.cacheState === 'failed' ? tr('重试') : tr('点击加载') }}
        </button>
      </div>
    </div>

    <Teleport to="body">
      <div
        v-if="lightboxAttachment"
        class="lightbox"
        role="dialog"
        aria-modal="true"
        :aria-label="tr('查看大图')"
        @click.self="closeLightbox"
      >
        <button
          ref="lightboxCloseEl"
          type="button"
          class="lightbox__close"
          :aria-label="tr('关闭')"
          :title="tr('关闭')"
          @click="closeLightbox"
        >
          ×
        </button>
        <img
          class="lightbox__img"
          :src="mediaUrl(lightboxAttachment.id)"
          :alt="lightboxAttachment.name"
        />
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.forum-attachments {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
  max-width: 520px;
}

.tile {
  position: relative;
  display: flex;
  min-width: 0;
  border: 1px solid var(--line);
  border-radius: var(--radius-control);
  background: var(--bg-list);
  overflow: hidden;
}

.tile--image {
  aspect-ratio: 1 / 1;
}

.thumb {
  display: block;
  width: 100%;
  height: 100%;
  padding: 0;
  border: 0;
  background: transparent;
  cursor: zoom-in;
}

.thumb__img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.video {
  display: block;
  width: 100%;
  max-height: 240px;
  background: var(--bg-window);
}

.placeholder {
  display: flex;
  flex: 1;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4px;
  min-height: 88px;
  padding: 8px;
  text-align: center;
}

.placeholder__glyph {
  color: var(--text-3);
  font-size: 18px;
  line-height: 1;
}

.placeholder__name {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
  max-width: 100%;
  color: var(--text-2);
  font-size: 11px;
  line-height: 1.35;
  overflow-wrap: anywhere;
}

.placeholder__meta {
  color: var(--text-3);
  font-size: 10px;
  line-height: 1.2;
}

.placeholder__state {
  color: var(--text-3);
  font-size: 10px;
  line-height: 1.2;
}

.placeholder__action {
  height: 22px;
  margin-top: 2px;
  padding: 0 10px;
  border: 1px solid var(--line);
  border-radius: var(--radius-control);
  background: var(--bg-window);
  color: var(--text-2);
  font-size: 11px;
  line-height: 1;
  cursor: pointer;
}

.placeholder__action:hover:not(:disabled) {
  border-color: var(--text-3);
  color: var(--text-1);
}

.placeholder__action:disabled {
  opacity: 0.55;
  cursor: default;
}

.lightbox {
  position: fixed;
  inset: 0;
  z-index: 3000;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 32px;
  background: rgba(10, 12, 18, 0.72);
}

.lightbox__img {
  max-width: min(92vw, 1200px);
  max-height: 88vh;
  object-fit: contain;
  border-radius: var(--radius-panel);
  background: var(--bg-window);
}

.lightbox__close {
  position: absolute;
  top: 16px;
  right: 16px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  padding: 0;
  border: 1px solid rgba(255, 255, 255, 0.28);
  border-radius: var(--radius-control);
  background: rgba(0, 0, 0, 0.35);
  color: #fff;
  font-size: 18px;
  line-height: 1;
  cursor: pointer;
}

.lightbox__close:hover {
  background: rgba(0, 0, 0, 0.55);
}
</style>

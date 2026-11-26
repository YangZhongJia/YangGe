<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref } from 'vue'
import { FORUM_EMOJI, FORUM_EMOJI_GLYPH } from '../../../../shared/forum'
import { emojiToTwemojiCode, twemojiUrl } from '../../utils/twemoji-assets'
import type { ForumEmoji } from '../../../../shared/forum'
import type { ForumReactionView } from '../../../../shared/ipc'
import { tr } from '../../utils/i18n'

// 帖子/回复的表情回应条：已有回应是紧凑药丸（我的高亮），末尾「+」开小面板选表情。
// 药丸的悬停提示列出参与者；匿名参与者在主进程已格式化为「匿名同事 · XXXX」。

const props = withDefaults(
  defineProps<{
    reactions: ForumReactionView[]
    disabled?: boolean
  }>(),
  { disabled: false }
)

const emit = defineEmits<{
  react: [emoji: ForumEmoji]
  remove: [emoji: ForumEmoji]
}>()

const EMOJI_LABEL: Record<ForumEmoji, string> = {
  like: '赞',
  love: '喜欢',
  funny: '好笑',
  surprised: '惊讶',
  sad: '难过',
  celebrate: '庆祝',
  watching: '关注',
  thinking: '思考'
}

const ACTOR_TITLE_LIMIT = 6

const open = ref(false)
const rootEl = ref<HTMLElement | null>(null)
const popEl = ref<HTMLElement | null>(null)
const addBtnEl = ref<HTMLButtonElement | null>(null)

const isEmpty = computed(() => props.reactions.length === 0)

function emojiLabel(emoji: ForumEmoji): string {
  return tr(EMOJI_LABEL[emoji])
}

/** 本机字体缺部分 emoji 字形（如 😮/😢），统一走内置 Twemoji 图，避免显示成 ⚠。 */
function glyphUrl(emoji: ForumEmoji): string {
  return twemojiUrl(emojiToTwemojiCode(FORUM_EMOJI_GLYPH[emoji]))
}

/** 「张三、李四、王五 等 9 人」；未超出上限且人数与计数一致时只列名字。 */
function actorTitle(reaction: ForumReactionView): string {
  const names = reaction.actors.map((actor) => actor.displayName).filter((name) => name.length > 0)
  if (names.length === 0) return `${emojiLabel(reaction.emoji)} ${reaction.count}`
  const total = Math.max(reaction.count, names.length)
  const shown = names.slice(0, ACTOR_TITLE_LIMIT)
  const text = shown.join('、')
  return total > shown.length ? `${text} ${tr('等 {n} 人', { n: total })}` : text
}

function onPillClick(reaction: ForumReactionView): void {
  if (props.disabled) return
  if (reaction.mine) emit('remove', reaction.emoji)
  else emit('react', reaction.emoji)
}

function onDocumentPointerDown(event: PointerEvent): void {
  const target = event.target
  if (rootEl.value && target instanceof Node && rootEl.value.contains(target)) return
  closePopover()
}

function onDocumentKeyDown(event: KeyboardEvent): void {
  if (event.key !== 'Escape') return
  event.stopPropagation()
  closePopover()
  addBtnEl.value?.focus()
}

function openPopover(): void {
  if (props.disabled || open.value) return
  open.value = true
  document.addEventListener('pointerdown', onDocumentPointerDown)
  document.addEventListener('keydown', onDocumentKeyDown)
  void nextTick(() => {
    popEl.value?.querySelector('button')?.focus()
  })
}

function closePopover(): void {
  if (!open.value) return
  open.value = false
  document.removeEventListener('pointerdown', onDocumentPointerDown)
  document.removeEventListener('keydown', onDocumentKeyDown)
}

function togglePopover(): void {
  if (open.value) closePopover()
  else openPopover()
}

function choose(emoji: ForumEmoji): void {
  closePopover()
  if (props.disabled) return
  emit('react', emoji)
}

onBeforeUnmount(closePopover)
</script>

<template>
  <div ref="rootEl" class="forum-reactions">
    <button
      v-for="reaction in reactions"
      :key="reaction.emoji"
      type="button"
      class="pill"
      :class="{ 'pill--mine': reaction.mine }"
      :disabled="disabled"
      :title="actorTitle(reaction)"
      :aria-label="`${emojiLabel(reaction.emoji)} ${reaction.count}`"
      :aria-pressed="reaction.mine"
      @click="onPillClick(reaction)"
    >
      <img
        v-if="glyphUrl(reaction.emoji)"
        class="pill__glyph"
        :src="glyphUrl(reaction.emoji)"
        alt=""
        aria-hidden="true"
        draggable="false"
      />
      <span v-else class="pill__glyph" aria-hidden="true">{{ FORUM_EMOJI_GLYPH[reaction.emoji] }}</span>
      <span class="pill__count">{{ reaction.count }}</span>
    </button>

    <div class="picker">
      <button
        ref="addBtnEl"
        type="button"
        class="add"
        :class="{ 'add--empty': isEmpty }"
        :disabled="disabled"
        :title="tr('添加表情')"
        :aria-label="tr('添加表情')"
        aria-haspopup="true"
        :aria-expanded="open"
        @click="togglePopover"
      >
        +
      </button>

      <div v-if="open" ref="popEl" class="pop" role="group" :aria-label="tr('选择表情')">
        <button
          v-for="emoji in FORUM_EMOJI"
          :key="emoji"
          type="button"
          class="pop__item"
          :class="{ 'pop__item--mine': reactions.some((item) => item.emoji === emoji && item.mine) }"
          :title="emojiLabel(emoji)"
          :aria-label="emojiLabel(emoji)"
          @click="choose(emoji)"
        >
          <img
            v-if="glyphUrl(emoji)"
            class="pop__glyph"
            :src="glyphUrl(emoji)"
            alt=""
            aria-hidden="true"
            draggable="false"
          />
          <span v-else class="pop__glyph" aria-hidden="true">{{ FORUM_EMOJI_GLYPH[emoji] }}</span>
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.forum-reactions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 20px;
  padding: 0 8px;
  border: 1px solid var(--line);
  border-radius: var(--radius-pill, 999px);
  background: transparent;
  color: var(--text-2);
  font-size: 11px;
  line-height: 1;
  cursor: pointer;
  box-shadow: none;
  transition: background-color 0.12s ease, border-color 0.12s ease, color 0.12s ease;
}

.pill:hover:not(:disabled) {
  border-color: var(--text-3);
  color: var(--text-1);
}

.pill--mine {
  background: var(--primary-weak);
  border-color: var(--primary-border, var(--primary-weak));
  color: var(--primary);
}

.pill--mine:hover:not(:disabled) {
  border-color: var(--primary);
  color: var(--primary);
}

.pill:disabled {
  opacity: 0.55;
  cursor: default;
}

.pill__glyph {
  display: block;
  width: 13px;
  height: 13px;
  font-size: 12px;
  line-height: 1;
  object-fit: contain;
}

.pill__count {
  font-variant-numeric: tabular-nums;
}

.picker {
  position: relative;
  display: inline-flex;
}

.add {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  padding: 0;
  border: 1px solid var(--line);
  border-radius: var(--radius-pill, 999px);
  background: transparent;
  color: var(--text-3);
  font-size: 13px;
  line-height: 1;
  cursor: pointer;
  transition: background-color 0.12s ease, border-color 0.12s ease, color 0.12s ease;
}

.add--empty {
  color: var(--text-3);
  opacity: 0.75;
}

.add:hover:not(:disabled) {
  border-color: var(--text-3);
  color: var(--text-1);
  background: var(--surface-hover, transparent);
}

.add:disabled {
  opacity: 0.45;
  cursor: default;
}

.pop {
  position: absolute;
  top: calc(100% + 6px);
  left: 0;
  z-index: 20;
  display: grid;
  grid-template-columns: repeat(4, 28px);
  gap: 2px;
  padding: 6px;
  border: 1px solid var(--line);
  border-radius: var(--radius-panel);
  background: var(--bg-window);
  box-shadow: var(--shadow-soft);
}

.pop__glyph {
  display: block;
  width: 16px;
  height: 16px;
  font-size: 13px;
  object-fit: contain;
}

.pop__item {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: var(--radius-control);
  background: transparent;
  font-size: 16px;
  line-height: 1;
  cursor: pointer;
}

.pop__item:hover,
.pop__item:focus-visible {
  background: var(--surface-hover, var(--bg-list));
}

.pop__item--mine {
  background: var(--primary-weak);
  border-color: var(--primary-border, var(--primary-weak));
}
</style>

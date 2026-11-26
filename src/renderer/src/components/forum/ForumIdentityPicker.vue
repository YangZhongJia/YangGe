<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { tr } from '../../utils/i18n'
import { FORUM_LIMITS } from '../../../../shared/forum'
import type { ForumIdentity } from '../../../../shared/forum'

// 论坛署名选择：实名 / 别名 / 匿名。只产出署名信息，不发送任何请求。

interface IdentityDraft {
  identity: ForumIdentity
  aliasId: string
  aliasName: string
}

const props = defineProps<{ modelValue: IdentityDraft }>()
const emit = defineEmits<{ 'update:modelValue': [IdentityDraft] }>()

const OPTIONS: Array<{ value: ForumIdentity; label: string }> = [
  { value: 'real', label: '实名' },
  { value: 'alias', label: '别名' },
  { value: 'anon', label: '匿名' }
]

const buttons = ref<HTMLButtonElement[]>([])

const identity = computed(() => props.modelValue.identity)
const aliasName = computed(() => props.modelValue.aliasName)
const aliasId = computed(() => props.modelValue.aliasId)
const isAlias = computed(() => identity.value === 'alias')
const isAnon = computed(() => identity.value === 'anon')

// v-model 代理：输入法组词期间不打断，组词结束后再写入草稿。
const nameModel = computed({
  get: () => props.modelValue.aliasName,
  set: (value: string) => {
    const name = value.slice(0, FORUM_LIMITS.alias)
    // 当前 ID 为空或恰好是上一个名称的自动派生值时随名称更新；手填的 ID 保留。
    const auto = !aliasId.value || aliasId.value === aliasIdFor(aliasName.value)
    emitPatch({ aliasName: name, aliasId: auto ? aliasIdFor(name) : aliasId.value })
  }
})

const idModel = computed({
  get: () => props.modelValue.aliasId,
  set: (value: string) => emitPatch({ aliasId: sanitizeAliasId(value) })
})

function setButton(el: unknown, index: number): void {
  if (el instanceof HTMLButtonElement) buttons.value[index] = el
}

/** 名称里没有 ASCII 可读字符时退回稳定的名称哈希，保证同一名称得到同一 ID。 */
function slugFromName(name: string): string {
  const readable = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 56)
  if (readable) return readable
  let hash = 5381
  for (const char of name.trim()) {
    hash = ((hash * 33) ^ (char.codePointAt(0) ?? 0)) >>> 0
  }
  return `n${hash.toString(36)}`
}

function aliasIdFor(name: string): string {
  const trimmed = name.trim()
  return trimmed ? `alias-${slugFromName(trimmed)}`.slice(0, 64) : ''
}

function sanitizeAliasId(value: string): string {
  return value.replace(/[^A-Za-z0-9_-]/g, '-').slice(0, 40)
}

function emitPatch(patch: Partial<IdentityDraft>): void {
  emit('update:modelValue', { ...props.modelValue, ...patch })
}

function select(next: ForumIdentity): void {
  if (next === identity.value) return
  const patch: Partial<IdentityDraft> = { identity: next }
  if (next === 'alias' && !aliasId.value && aliasName.value.trim()) {
    patch.aliasId = aliasIdFor(aliasName.value)
  }
  emitPatch(patch)
}

function moveFocus(step: number): void {
  const index = OPTIONS.findIndex((option) => option.value === identity.value)
  const nextIndex = (index + step + OPTIONS.length) % OPTIONS.length
  select(OPTIONS[nextIndex].value)
  void nextTick(() => buttons.value[nextIndex]?.focus())
}

function onKeydown(event: KeyboardEvent, index: number): void {
  if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
    event.preventDefault()
    moveFocus(1)
  } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
    event.preventDefault()
    moveFocus(-1)
  } else if (event.key === ' ' || event.key === 'Enter') {
    event.preventDefault()
    select(OPTIONS[index].value)
  }
}

function onIdBlur(): void {
  if (!aliasId.value && aliasName.value.trim()) {
    emitPatch({ aliasId: aliasIdFor(aliasName.value) })
  }
}
</script>

<template>
  <div class="identity-picker">
    <div class="segments" role="radiogroup" :aria-label="tr('署名方式')">
      <button
        v-for="(option, index) in OPTIONS"
        :key="option.value"
        :ref="(el) => setButton(el, index)"
        type="button"
        role="radio"
        class="segment"
        :class="{ active: identity === option.value }"
        :aria-checked="identity === option.value"
        :tabindex="identity === option.value ? 0 : -1"
        @click="select(option.value)"
        @keydown="onKeydown($event, index)"
      >
        {{ tr(option.label) }}
      </button>
    </div>

    <div v-if="isAlias" class="alias-fields">
      <label class="alias-field">
        <span class="field-label">{{ tr('别名名称') }}</span>
        <input
          v-model="nameModel"
          class="field-input"
          type="text"
          :maxlength="FORUM_LIMITS.alias"
          :placeholder="tr('例如：夜里种树')"
        />
      </label>
      <label class="alias-field">
        <span class="field-label">{{ tr('别名 ID') }}<span class="optional">{{ tr('选填') }}</span></span>
        <input
          v-model="idModel"
          class="field-input"
          type="text"
          maxlength="40"
          :placeholder="tr('留空则按名称自动生成')"
          @blur="onIdBlur"
        />
      </label>
    </div>

    <template v-if="isAnon">
      <p class="anon-handle">{{ tr('匿名同事') }} · XXXX</p>
      <p class="anon-note">{{ tr('匿名只对界面生效，不承诺对抓包或管理员不可追溯。') }}</p>
    </template>
  </div>
</template>

<style scoped>
.identity-picker {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}

.segments {
  display: inline-flex;
  align-self: flex-start;
  padding: 2px;
  border: 1px solid var(--line);
  border-radius: var(--radius-control);
  background: var(--bg-list);
}

.segment {
  border: none;
  background: transparent;
  color: var(--text-2);
  font: inherit;
  font-size: 12px;
  line-height: 1.4;
  padding: 2px 10px;
  border-radius: calc(var(--radius-control) - 2px);
  cursor: pointer;
}

.segment:hover {
  color: var(--text-1);
}

.segment.active {
  background: var(--bg-window);
  color: var(--primary);
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.06);
}

.segment:focus-visible {
  outline: 2px solid var(--primary-weak);
  outline-offset: 1px;
}

.alias-fields {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.alias-field {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
  flex: 1 1 150px;
}

.field-label {
  font-size: 11px;
  color: var(--text-3);
}

.optional {
  margin-left: 4px;
  color: var(--text-3);
  opacity: 0.75;
}

.field-input {
  width: 100%;
  box-sizing: border-box;
  font: inherit;
  font-size: 12px;
  color: var(--text-1);
  background: var(--bg-input);
  border: 1px solid var(--line);
  border-radius: var(--radius-control);
  padding: 3px 7px;
}

.field-input::placeholder {
  color: var(--text-3);
}

.field-input:focus-visible {
  outline: none;
  border-color: var(--primary);
  box-shadow: 0 0 0 2px var(--primary-weak);
}

.anon-handle {
  font-size: 12px;
  color: var(--text-2);
}

.anon-note {
  font-size: 11px;
  line-height: 1.5;
  color: var(--text-3);
}
</style>

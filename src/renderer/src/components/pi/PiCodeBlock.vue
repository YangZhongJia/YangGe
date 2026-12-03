<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, watch } from 'vue'
import { tr } from '../../utils/i18n'

defineOptions({ name: 'PiCodeBlock' })

type CodeLanguage = 'bash' | 'python' | 'json' | 'text'
type TokenType = 'plain' | 'comment' | 'string' | 'key' | 'number' | 'keyword' | 'var' | 'op' | 'lit' | 'func'
type Tone = 'default' | 'error'

interface Token {
  text: string
  type: TokenType
}
interface Segment {
  text: string
  cls: string
}
interface Row {
  no: number
  segments: Segment[]
  hit: boolean
}

const props = withDefaults(
  defineProps<{
    code: string
    language?: CodeLanguage
    maxLines?: number
    searchable?: boolean
    tone?: Tone
    label?: string
  }>(),
  {
    language: 'text',
    maxLines: 18,
    searchable: true,
    tone: 'default',
    label: ''
  }
)

/** 单次渲染行数上限，超出时提示改用复制，避免长日志卡住渲染进程。 */
const RENDER_LIMIT = 3000
/** 搜索时最多展示的匹配行数。 */
const MATCH_ROW_LIMIT = 100

const uid = `pi-code-${Math.random().toString(36).slice(2, 9)}`
const searchOpen = ref(false)
const query = ref('')
const expanded = ref(false)
const copied = ref(false)
const searchInput = ref<HTMLInputElement | null>(null)
const rootEl = ref<HTMLElement | null>(null)
let copyTimer: ReturnType<typeof setTimeout> | undefined

const toneClass = computed(() => (props.tone === 'error' ? 'tone-error' : 'tone-default'))

const allLines = computed<string[]>(() => {
  if (props.code === '') return []
  const parts = props.code.split(/\r?\n/)
  if (parts.length > 1 && parts[parts.length - 1] === '') parts.pop()
  return parts
})

const totalLines = computed(() => allLines.value.length)

const previewLines = computed(() => Math.max(1, Math.floor(props.maxLines) || 1))

const normalizedQuery = computed(() => query.value.trim().toLowerCase())

const activeQuery = computed(() => props.searchable && normalizedQuery.value.length > 0)

const match = computed<{ count: number; lines: number[] }>(() => {
  const needle = normalizedQuery.value
  if (!needle || !props.searchable) return { count: 0, lines: [] }
  const lines = allLines.value
  const hits: number[] = []
  let count = 0
  for (let i = 0; i < lines.length; i += 1) {
    const haystack = lines[i].toLowerCase()
    let from = 0
    let perLine = 0
    for (;;) {
      const at = haystack.indexOf(needle, from)
      if (at < 0) break
      perLine += 1
      from = at + needle.length
      if (perLine >= 5000) break
    }
    if (perLine > 0) {
      count += perLine
      hits.push(i)
    }
  }
  return { count, lines: hits }
})

const renderLines = computed(() => {
  const total = totalLines.value
  if (expanded.value) return Math.min(total, RENDER_LIMIT)
  return Math.min(total, previewLines.value)
})

const truncated = computed(() => expanded.value && totalLines.value > RENDER_LIMIT)

const rows = computed<Row[]>(() => {
  if (activeQuery.value) {
    return match.value.lines.slice(0, MATCH_ROW_LIMIT).map((index) => buildRow(index))
  }
  const out: Row[] = []
  for (let i = 0; i < renderLines.value; i += 1) out.push(buildRow(i))
  return out
})

const gutter = computed(() => `${Math.max(2, String(totalLines.value).length)}ch`)

const showExpandToggle = computed(() => !activeQuery.value && totalLines.value > previewLines.value)
// 折叠态：还有内容没显示。用于底部渐隐，展开后立即消失。
const folded = computed(() => !activeQuery.value && !expanded.value && totalLines.value > previewLines.value)

const showFooter = computed(
  () =>
    showExpandToggle.value ||
    truncated.value ||
    (activeQuery.value && match.value.lines.length > MATCH_ROW_LIMIT)
)

const matchLabel = computed(() => tr('{0} 处匹配', { '0': match.value.count }))

/* ---------- 轻量语法着色：逐行规则匹配，只产生纯文本片段，绝不拼接 HTML ---------- */

interface Rule {
  type: TokenType
  re: RegExp
}

const BASH_RULES: Rule[] = [
  { type: 'comment', re: /#[^\n]*/y },
  { type: 'string', re: /"(?:\\.|[^"\\])*"?|'(?:\\.|[^'\\])*'?/y },
  { type: 'var', re: /\$\{[^}]*\}?|\$[A-Za-z_][\w]*|\$[0-9@*#?$!]/y },
  {
    type: 'keyword',
    re: /\b(?:if|then|elif|else|fi|for|while|until|do|done|case|esac|in|function|return|exit|export|local|readonly|declare|shift|unset|source|trap|eval|exec|break|continue)\b/y
  },
  { type: 'number', re: /\b\d+(?:\.\d+)?\b/y },
  { type: 'op', re: /--?[A-Za-z][\w-]*|>>|<<|&&|\|\||[|&;<>(){}[\]=!+\-*\/%]+/y }
]

const PYTHON_RULES: Rule[] = [
  { type: 'comment', re: /#[^\n]*/y },
  { type: 'func', re: /\b[A-Za-z_]\w*(?=\s*\()/y },
  { type: 'string', re: /(?:[rRbBuUfF]{1,2})?(?:"(?:\\.|[^"\\])*"?|'(?:\\.|[^'\\])*'?)/y },
  { type: 'lit', re: /\b(?:True|False|None|self|cls)\b/y },
  {
    type: 'keyword',
    re: /\b(?:and|as|assert|async|await|break|class|continue|def|del|elif|else|except|finally|for|from|global|if|import|in|is|lambda|nonlocal|not|or|pass|raise|return|try|while|with|yield|match|case)\b/y
  },
  { type: 'number', re: /\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b/y },
  { type: 'op', re: /@[A-Za-z_][\w.]*|:=|->|[+\-*\/%=<>!&|^~]+/y }
]

const JSON_RULES: Rule[] = [
  { type: 'key', re: /"(?:\\.|[^"\\])*"(?=\s*:)/y },
  { type: 'string', re: /"(?:\\.|[^"\\])*"?/y },
  { type: 'number', re: /-?\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b/y },
  { type: 'lit', re: /\b(?:true|false|null)\b/y },
  { type: 'op', re: /[{}[\],:]/y }
]

const RULES: Record<Exclude<CodeLanguage, 'text'>, Rule[]> = {
  bash: BASH_RULES,
  python: PYTHON_RULES,
  json: JSON_RULES
}

const CLASS_NAMES: Record<TokenType, string> = {
  plain: '',
  comment: 'tk-comment',
  string: 'tk-string',
  key: 'tk-key',
  number: 'tk-number',
  keyword: 'tk-keyword',
  var: 'tk-var',
  op: 'tk-op',
  lit: 'tk-lit',
  func: 'tk-func'
}

function tokenize(line: string, language: CodeLanguage): Token[] {
  if (language === 'text') return [{ text: line, type: 'plain' }]
  const rules = RULES[language]
  const tokens: Token[] = []
  let plain = ''
  let index = 0
  const flush = (): void => {
    if (plain) {
      tokens.push({ text: plain, type: 'plain' })
      plain = ''
    }
  }
  while (index < line.length) {
    let matched = false
    for (const rule of rules) {
      rule.re.lastIndex = index
      const found = rule.re.exec(line)
      if (found && found[0].length > 0) {
        flush()
        tokens.push({ text: found[0], type: rule.type })
        index += found[0].length
        matched = true
        break
      }
    }
    if (!matched) {
      plain += line[index]
      index += 1
    }
  }
  flush()
  return tokens
}

function searchRanges(line: string): Array<[number, number]> {
  const needle = normalizedQuery.value
  if (!needle || !props.searchable) return []
  const haystack = line.toLowerCase()
  const ranges: Array<[number, number]> = []
  let from = 0
  for (;;) {
    const at = haystack.indexOf(needle, from)
    if (at < 0) break
    ranges.push([at, at + needle.length])
    from = at + needle.length
    if (ranges.length >= 5000) break
  }
  return ranges
}

function buildSegments(tokens: Token[], ranges: Array<[number, number]>): Segment[] {
  if (!ranges.length) {
    return tokens.map((token) => ({ text: token.text, cls: CLASS_NAMES[token.type] }))
  }
  const segments: Segment[] = []
  let offset = 0
  for (const token of tokens) {
    const start = offset
    const end = offset + token.text.length
    const base = CLASS_NAMES[token.type]
    let cursor = start
    for (const [rangeStart, rangeEnd] of ranges) {
      if (rangeEnd <= start) continue
      if (rangeStart >= end) break
      const from = Math.max(rangeStart, start)
      const to = Math.min(rangeEnd, end)
      if (from > cursor) {
        segments.push({ text: token.text.slice(cursor - start, from - start), cls: base })
      }
      const hitClass = base ? `${base} tk-hit` : 'tk-hit'
      segments.push({ text: token.text.slice(from - start, to - start), cls: hitClass })
      cursor = to
    }
    if (cursor < end) segments.push({ text: token.text.slice(cursor - start), cls: base })
    offset = end
  }
  return segments
}

function buildRow(index: number): Row {
  const text = allLines.value[index] ?? ''
  const ranges = searchRanges(text)
  return {
    no: index + 1,
    segments: buildSegments(tokenize(text, props.language), ranges),
    hit: ranges.length > 0
  }
}

/* ---------- 交互 ---------- */

async function toggleSearch(): Promise<void> {
  if (searchOpen.value) {
    closeSearch()
    return
  }
  if (!props.searchable) return
  searchOpen.value = true
  await nextTick()
  searchInput.value?.focus()
}

function closeSearch(): void {
  searchOpen.value = false
  query.value = ''
}

async function copy(): Promise<void> {
  try {
    await navigator.clipboard.writeText(props.code)
  } catch {
    // 剪贴板被拒绝时保持静默，不打断阅读。
    return
  }
  copied.value = true
  if (copyTimer) clearTimeout(copyTimer)
  copyTimer = setTimeout(() => {
    copied.value = false
  }, 1200)
}

/**
 * 折叠/展开会瞬间改变高度，视口会跳。Prism 的做法是记住卡片在滚动容器里的
 * 相对位置，改完高度再补回同样的偏移，视觉上内容原地不动。
 */
function toggleFold(): void {
  const root = rootEl.value
  if (!root) return
  const viewport = findScrollParent(root)
  // 只有卡片顶部已经滚出视口时才需要补偿；否则用户在看的就是卡片本身，
  // 高度变化不会造成误跳，强行滚动反而把人往下拽。
  const beforeHeight = root.getBoundingClientRect().height
  const aboveViewport = viewport ? root.getBoundingClientRect().top < viewport.getBoundingClientRect().top : false
  expanded.value = !expanded.value
  if (!viewport || !aboveViewport) return
  void nextTick(() => {
    // 折叠/展开改变的是卡片内部高度，卡片顶部位置不动；视口里下方内容会
    // 整体上移或下移 (afterHeight - beforeHeight)。补回同样的偏移即可原地不动。
    const delta = root.getBoundingClientRect().height - beforeHeight
    if (delta !== 0) viewport.scrollTop = Math.max(0, viewport.scrollTop + delta)
  })
}

/** 最近的纵向滚动祖先；没有就返回 null，由调用方跳过补偿。 */
function findScrollParent(el: HTMLElement | null): HTMLElement | null {
  let node = el?.parentElement ?? null
  while (node) {
    const style = getComputedStyle(node)
    if (/(auto|scroll)/.test(style.overflowY) && node.scrollHeight > node.clientHeight) return node
    node = node.parentElement
  }
  return null
}

watch(
  () => props.code,
  () => {
    expanded.value = false
  }
)

onUnmounted(() => {
  if (copyTimer) clearTimeout(copyTimer)
})
</script>

<template>
  <section
    ref="rootEl"
    class="pi-code"
    :class="[toneClass, { 'is-folded': folded }]"
    :style="{ '--gutter': gutter }"
    :aria-label="label || tr('代码')"
  >
    <header class="head">
      <div class="head-left">
        <span v-if="label" class="label" :title="label">{{ label }}</span>
        <span class="lang">{{ language }}</span>
        <span v-if="activeQuery" class="hits" aria-live="polite">{{ matchLabel }}</span>
      </div>
      <div class="head-right">
        <button
          v-if="searchable"
          type="button"
          class="icon-btn"
          :class="{ on: searchOpen }"
          :aria-label="searchOpen ? tr('关闭搜索') : tr('搜索代码')"
          :title="searchOpen ? tr('关闭搜索') : tr('搜索代码')"
          :aria-expanded="searchOpen"
          :aria-controls="`${uid}-search`"
          @click="toggleSearch"
        >
          <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false">
            <circle cx="7" cy="7" r="4.25" fill="none" stroke="currentColor" stroke-width="1.4" />
            <path d="M10.2 10.2 13.4 13.4" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" />
          </svg>
        </button>
        <button
          type="button"
          class="copy"
          :class="{ done: copied }"
          :title="tr('复制全部')"
          :aria-label="tr('复制全部')"
          @click="copy"
        >
          <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true" focusable="false">
            <rect x="5.2" y="5.2" width="8" height="8" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.3" />
            <path d="M10.6 3.6a1.4 1.4 0 0 0-1.4-1.2H3.8A1.4 1.4 0 0 0 2.4 3.8v5.4c0 .7.5 1.3 1.2 1.4" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" />
          </svg>
          <span>{{ copied ? tr('已复制') : tr('复制') }}</span>
        </button>
      </div>
    </header>

    <div v-if="searchOpen && searchable" class="search-row">
      <input
        :id="`${uid}-search`"
        ref="searchInput"
        v-model="query"
        type="text"
        class="search-input"
        :aria-label="tr('搜索代码')"
        :placeholder="tr('搜索代码…')"
        spellcheck="false"
        autocomplete="off"
        @keydown.esc.prevent="closeSearch"
      />
      <button
        v-if="query"
        type="button"
        class="clear"
        :aria-label="tr('清空搜索')"
        :title="tr('清空搜索')"
        @click="query = ''"
      >
        ×
      </button>
    </div>

    <div class="surface" tabindex="0" role="region" :aria-label="tr('代码内容')">
      <div v-for="row in rows" :key="row.no" class="line" :class="{ match: row.hit }">
        <span class="no" aria-hidden="true">{{ row.no }}</span>
        <code class="src"><span v-for="(segment, i) in row.segments" :key="i" :class="segment.cls">{{ segment.text }}</span></code>
      </div>
      <p v-if="rows.length === 0" class="empty">{{ activeQuery ? tr('没有匹配项') : tr('（空）') }}</p>
    </div>

    <footer v-if="showFooter" class="foot">
      <span v-if="truncated" class="note">
        {{ tr('已显示前 {0} 行，完整内容请复制后查看', { '0': RENDER_LIMIT }) }}
      </span>
      <span v-else-if="activeQuery && match.lines.length > MATCH_ROW_LIMIT" class="note">
        {{ tr('仅显示前 {0} 行匹配', { '0': MATCH_ROW_LIMIT }) }}
      </span>
      <span v-else class="note">{{ tr('共 {0} 行', { '0': totalLines }) }}</span>
      <button
        v-if="showExpandToggle"
        type="button"
        class="toggle"
        :aria-expanded="expanded"
        @click="toggleFold"
      >
        {{ expanded ? tr('收起') : tr('展开全部 {0} 行', { '0': totalLines }) }}
      </button>
    </footer>
  </section>
</template>

<style scoped>
.pi-code {
  overflow: hidden;
  border: 1px solid var(--line);
  border-radius: var(--radius-panel);
  background: var(--bg-window);
  color: var(--text-1);
  font-size: var(--font-sm);
}

.pi-code.tone-error {
  border-color: #e9c7c4;
}

.pi-code.tone-error .head {
  border-bottom-color: #f0d6d3;
  background: #fdf5f4;
}

html[data-theme='dark'] .pi-code.tone-error {
  border-color: #503133;
}

html[data-theme='dark'] .pi-code.tone-error .head {
  border-bottom-color: #4a2b2d;
  background: #241a1b;
}

.head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: 32px;
  padding: 4px 8px 4px 10px;
  border-bottom: 1px solid var(--line);
  /* 顶栏做成压在代码区上的一块亮条：上亮下暗 + 底缘投影，和深色代码区拉开。 */
  background: linear-gradient(180deg, var(--bg-window), var(--bg-list));
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.85), 0 1px 2px rgba(15, 18, 30, 0.05);
}

.head-left {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
}

.label {
  overflow: hidden;
  max-width: 60%;
  color: var(--text-1);
  font-size: var(--font-xs);
  font-weight: 600;
  letter-spacing: 0.01em;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tone-error .label {
  color: var(--danger);
}

.lang {
  flex-shrink: 0;
  padding: 1.5px 7px;
  border: 1px solid var(--primary-border);
  border-radius: var(--radius-pill, 999px);
  background: var(--primary-weak);
  color: var(--primary);
  font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
  font-size: 10px;
  font-weight: 650;
  letter-spacing: 0.05em;
  text-transform: uppercase;
  line-height: 1.4;
}

.hits {
  flex-shrink: 0;
  color: var(--text-2);
  font-size: var(--font-xs);
  font-variant-numeric: tabular-nums;
}

.head-right {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 4px;
}

.icon-btn {
  display: grid;
  place-items: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--text-2);
  cursor: pointer;
}

.icon-btn:hover {
  background: var(--surface-hover);
  color: var(--text-1);
}

.icon-btn.on {
  border-color: var(--line);
  background: var(--bg-window);
  color: var(--primary);
}

.copy {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 24px;
  padding: 0 8px;
  border: 1px solid var(--line);
  border-radius: var(--radius-pill, 999px);
  background: var(--bg-window);
  color: var(--text-2);
  font-size: var(--font-xs);
  transition: border-color 140ms ease, color 140ms ease, box-shadow 140ms ease;
  cursor: pointer;
}

.copy:hover {
  border-color: var(--primary-border, var(--line));
  color: var(--text-1);
  box-shadow: 0 1px 3px rgba(15, 18, 30, 0.08);
}

.copy.done {
  border-color: var(--online);
  color: var(--online);
}

.icon-btn:focus-visible,
.copy:focus-visible,
.toggle:focus-visible,
.clear:focus-visible {
  outline: 2px solid var(--primary);
  outline-offset: 1px;
}

.search-row {
  position: relative;
  display: flex;
  align-items: center;
  padding: 6px 10px;
  border-bottom: 1px solid var(--line);
  background: var(--bg-list);
}

.search-input {
  width: 100%;
  height: 26px;
  padding: 0 26px 0 8px;
  border: 1px solid var(--line);
  border-radius: var(--radius-control);
  background: var(--bg-input);
  color: var(--text-1);
  font-family: inherit;
  font-size: var(--font-sm);
}

.search-input::placeholder {
  color: var(--text-placeholder, var(--text-3));
}

.search-input:focus {
  border-color: var(--primary);
  outline: none;
  box-shadow: 0 0 0 2px var(--primary-weak);
}

.clear {
  position: absolute;
  right: 14px;
  display: grid;
  place-items: center;
  width: 18px;
  height: 18px;
  padding: 0;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-3);
  font-size: 14px;
  line-height: 1;
  cursor: pointer;
}

.clear:hover {
  background: var(--surface-hover);
  color: var(--text-1);
}

/* 折叠态（未展开且行数超过预览）在底部渐隐，让「被截断」可感知；
   Prism 用同一手法，比硬截断更明确。 */
.pi-code.is-folded .surface {
  mask-image: linear-gradient(#000 72%, transparent);
  -webkit-mask-image: linear-gradient(#000 72%, transparent);
}

.surface {
  max-height: 60vh;
  overflow: auto;
  padding: 7px 0;
  /* 纯 CSS 滚动阴影：只有真正滚到顶/底时才消失，Chromium 108 支持这套
     background-attachment 技法，不需要脚本监听 scroll。 */
  background:
    linear-gradient(#0f1a15 30%, rgba(15, 26, 21, 0)) center top / 100% 24px no-repeat local,
    linear-gradient(rgba(15, 26, 21, 0), #0f1a15 70%) center bottom / 100% 24px no-repeat local,
    radial-gradient(farthest-side at 50% 0, rgba(0, 0, 0, 0.4), rgba(0, 0, 0, 0)) center top / 100% 7px no-repeat scroll,
    radial-gradient(farthest-side at 50% 100%, rgba(0, 0, 0, 0.4), rgba(0, 0, 0, 0)) center bottom / 100% 7px no-repeat scroll,
    #0f1a15;
  color: #e3ece7;
  font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
  font-size: 12.5px;
  line-height: 1.62;
  tab-size: 2;
}

.surface:focus-visible {
  outline: 2px solid var(--primary);
  outline-offset: -2px;
}

.surface::-webkit-scrollbar {
  width: 8px;
  height: 8px;
}

.surface::-webkit-scrollbar-thumb {
  border-radius: 4px;
  background: #2c453a;
}

.surface::-webkit-scrollbar-track {
  background: transparent;
}

.line {
  display: grid;
  grid-template-columns: var(--gutter) minmax(0, 1fr);
  gap: 10px;
  padding: 0 10px 0 6px;
}

.line.match {
  background: rgba(255, 209, 102, 0.055);
}

.no {
  padding-right: 2px;
  border-right: 1px solid rgba(255, 255, 255, 0.06);
  color: #5d7568;
  font-variant-numeric: tabular-nums;
  text-align: right;
  user-select: none;
}

.line.match .no {
  color: #c9a856;
}

.src {
  min-width: 0;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.empty {
  margin: 0;
  padding: 2px 12px;
  color: #7d9488;
  font-size: 12px;
}

.tk-comment {
  color: #7f9a8b;
  font-style: italic;
}

.tk-string {
  color: #cfe0a8;
}

.tk-key {
  color: #9fd7c4;
}

.tk-number {
  color: #e5c07b;
}

.tk-keyword {
  color: #86c9a8;
  font-weight: 600;
}

.tk-var {
  color: #8ecae6;
}

.tk-op {
  color: #a7b8ae;
}

.tk-lit {
  color: #d9a6c0;
}

.tk-func {
  color: #c3a6e0;
}

.tk-hit {
  border-radius: 2px;
  background: rgba(255, 209, 102, 0.26);
  box-shadow: inset 0 0 0 1px rgba(255, 209, 102, 0.34);
}

.foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 4px 10px;
  border-top: 1px solid var(--line);
  /* 与顶栏呼应的收口条：上暗下亮。 */
  background: linear-gradient(180deg, var(--bg-list), var(--bg-window));
  color: var(--text-2);
  font-size: var(--font-xs);
  box-shadow: inset 0 -1px 0 rgba(255, 255, 255, 0.7);
}

.note {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.toggle {
  flex-shrink: 0;
  padding: 2px 0;
  border: none;
  background: none;
  color: var(--primary);
  font-size: var(--font-xs);
  cursor: pointer;
}

.toggle:hover {
  text-decoration: underline;
}
</style>

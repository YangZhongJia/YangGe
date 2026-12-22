<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { tr } from '../utils/i18n'
import PantryIcon from './PantryIcon.vue'
import type { ScreenMark, ScreenMarkTool, ScreenPoint } from '../../../shared/remote-view'
import { makeMark, pointFromClient, type ScreenRect } from '../utils/screen-whiteboard'

const props = defineProps<{
  target: HTMLElement | null
  peerName: string
  role: 'viewer' | 'sharer'
}>()
const emit = defineEmits<{
  mark: [mark: ScreenMark]
  cursor: [point: ScreenPoint]
  clear: []
  save: []
}>()

const host = ref<HTMLElement | null>(null)
const canvas = ref<HTMLCanvasElement | null>(null)
const tool = ref<'select' | ScreenMarkTool>('select')
const color = ref('#5850ec')
const width = ref(3)
const marks = ref<ScreenMark[]>([])
const draft = ref<ScreenMark | null>(null)
const localCursor = ref<ScreenPoint | null>(null)
const remoteCursor = ref<ScreenPoint | null>(null)
const laser = reactive(new Map<string, number>())
const note = ref<{ x: number; y: number; value: string; style: Record<string, string> } | null>(null)
const noteInput = ref<HTMLInputElement | null>(null)
const colors = ['#5850ec', '#e5484d', '#e8a13c', '#10b981', '#1677ff', '#1b1e24']
let drawing = false
let frame: number | null = null
let lastFrame = 0
let lastCursorSent = 0
let disposed = false

const tools: Array<{ id: 'select' | ScreenMarkTool; label: string; icon?: string; text?: string }> = [
  { id: 'select', label: tr('选择'), icon: 'capture-select' },
  { id: 'pen', label: tr('画笔'), icon: 'edit' },
  { id: 'arrow', label: tr('箭头'), icon: 'capture-arrow' },
  { id: 'rect', label: tr('框选'), icon: 'capture-rect' },
  { id: 'mosaic', label: tr('遮挡'), icon: 'capture-mosaic' },
  { id: 'laser', label: tr('激光'), text: '●' },
  { id: 'note', label: tr('便签'), text: 'T' }
]

function contentRect(target: HTMLElement): ScreenRect {
  const raw = target.getBoundingClientRect()
  const intrinsicWidth = target instanceof HTMLVideoElement ? target.videoWidth : target instanceof HTMLCanvasElement ? target.width : target.clientWidth
  const intrinsicHeight = target instanceof HTMLVideoElement ? target.videoHeight : target instanceof HTMLCanvasElement ? target.height : target.clientHeight
  if (!intrinsicWidth || !intrinsicHeight) return { left: raw.left, top: raw.top, width: raw.width, height: raw.height }
  const scale = Math.min(raw.width / intrinsicWidth, raw.height / intrinsicHeight)
  const width = intrinsicWidth * scale
  const height = intrinsicHeight * scale
  return { left: raw.left + (raw.width - width) / 2, top: raw.top + (raw.height - height) / 2, width, height }
}

const targetRect = computed(() => {
  const target = props.target
  const stage = host.value
  if (!target || !stage) return null
  const t = contentRect(target)
  const s = stage.getBoundingClientRect()
  return { left: t.left - s.left, top: t.top - s.top, width: t.width, height: t.height }
})

function eventPoint(event: PointerEvent | MouseEvent): ScreenPoint | null {
  const target = props.target
  if (!target) return null
  return pointFromClient(event.clientX, event.clientY, contentRect(target))
}

function setTool(next: 'select' | ScreenMarkTool): void {
  tool.value = next
  note.value = null
}

function redraw(): void {
  const el = canvas.value
  const stage = host.value
  if (!el || !stage) return
  const rect = stage.getBoundingClientRect()
  const dpr = Math.min(2, window.devicePixelRatio || 1)
  const widthPx = Math.max(1, Math.round(rect.width * dpr))
  const heightPx = Math.max(1, Math.round(rect.height * dpr))
  if (el.width !== widthPx || el.height !== heightPx) { el.width = widthPx; el.height = heightPx }
  const ctx = el.getContext('2d')
  if (!ctx) return
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, rect.width, rect.height)
  const area = targetRect.value
  if (!area) return
  const now = performance.now()
  for (const mark of marks.value) drawMark(ctx, mark, area, now)
  if (draft.value) drawMark(ctx, draft.value, area, now)
  drawCursor(ctx, area, localCursor.value, tr('我'), '#5850ec')
  drawCursor(ctx, area, remoteCursor.value, props.peerName, '#10b981')
}

function drawMark(ctx: CanvasRenderingContext2D, mark: ScreenMark, area: { left: number; top: number; width: number; height: number }, now: number): void {
  const points = mark.points.map(p => ({ x: area.left + p.x * area.width, y: area.top + p.y * area.height }))
  if (!points.length) return
  const alpha = mark.tool === 'laser' ? Math.max(0, 1 - (now - (laser.get(mark.id) ?? now)) / 1200) : 1
  if (alpha <= 0) return
  ctx.save()
  ctx.globalAlpha = alpha
  ctx.strokeStyle = mark.color
  ctx.fillStyle = mark.color
  ctx.lineWidth = mark.width
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  if (mark.tool === 'pen') {
    ctx.beginPath(); ctx.moveTo(points[0].x, points[0].y)
    for (let i = 1; i < points.length; i++) ctx.lineTo(points[i].x, points[i].y)
    ctx.stroke()
  } else if (mark.tool === 'arrow') {
    const from = points[0], to = points[points.length - 1]
    ctx.beginPath(); ctx.moveTo(from.x, from.y); ctx.lineTo(to.x, to.y); ctx.stroke()
    const angle = Math.atan2(to.y - from.y, to.x - from.x)
    const head = Math.max(10, mark.width * 4)
    ctx.beginPath(); ctx.moveTo(to.x, to.y)
    ctx.lineTo(to.x - head * Math.cos(angle - Math.PI / 6), to.y - head * Math.sin(angle - Math.PI / 6))
    ctx.lineTo(to.x - head * Math.cos(angle + Math.PI / 6), to.y - head * Math.sin(angle + Math.PI / 6))
    ctx.closePath(); ctx.fill()
  } else if (mark.tool === 'rect') {
    const from = points[0], to = points[points.length - 1]
    ctx.strokeRect(Math.min(from.x, to.x), Math.min(from.y, to.y), Math.abs(to.x - from.x), Math.abs(to.y - from.y))
  } else if (mark.tool === 'mosaic') {
    const from = points[0], to = points[points.length - 1]
    const x = Math.min(from.x, to.x), y = Math.min(from.y, to.y)
    const w = Math.max(4, Math.abs(to.x - from.x)), h = Math.max(4, Math.abs(to.y - from.y))
    ctx.globalAlpha = 0.82; ctx.fillStyle = '#0f172a'
    const cell = 10
    for (let yy = 0; yy < h; yy += cell) for (let xx = 0; xx < w; xx += cell) {
      if (((xx / cell) + (yy / cell)) % 2 === 0) ctx.fillRect(x + xx, y + yy, Math.min(cell, w - xx), Math.min(cell, h - yy))
    }
  } else if (mark.tool === 'note') {
    const p = points[0]
    const lines = (mark.text ?? '').split('\n').slice(0, 4)
    const boxW = Math.min(240, Math.max(120, area.width * 0.22))
    const boxH = 34 + lines.length * 18
    const x = Math.max(area.left + 4, Math.min(area.left + area.width - boxW - 4, p.x))
    const y = Math.max(area.top + 4, Math.min(area.top + area.height - boxH - 4, p.y))
    ctx.globalAlpha = 0.94; ctx.fillStyle = 'rgba(255,255,255,.96)'
    ctx.strokeStyle = mark.color; ctx.lineWidth = 1.5
    ctx.beginPath(); ctx.roundRect(x, y, boxW, boxH, 8); ctx.fill(); ctx.stroke()
    ctx.fillStyle = '#1b1e24'; ctx.font = '13px "Microsoft YaHei", sans-serif'
    lines.forEach((line, i) => ctx.fillText(line, x + 10, y + 22 + i * 18))
  } else if (mark.tool === 'laser') {
    ctx.globalAlpha = alpha * 0.9; ctx.strokeStyle = '#e5484d'; ctx.lineWidth = Math.max(2, mark.width)
    ctx.beginPath(); ctx.moveTo(points[0].x, points[0].y)
    for (let i = 1; i < points.length; i++) ctx.lineTo(points[i].x, points[i].y)
    ctx.stroke()
  }
  ctx.restore()
}

function drawCursor(ctx: CanvasRenderingContext2D, area: { left: number; top: number; width: number; height: number }, point: ScreenPoint | null, name: string, color: string): void {
  if (!point) return
  const x = area.left + point.x * area.width, y = area.top + point.y * area.height
  ctx.save(); ctx.fillStyle = color; ctx.strokeStyle = 'rgba(255,255,255,.92)'; ctx.lineWidth = 2
  ctx.beginPath(); ctx.arc(x, y, 5, 0, Math.PI * 2); ctx.fill(); ctx.stroke()
  const label = name.slice(0, 12) || tr('协作')
  ctx.font = '11px "Microsoft YaHei", sans-serif'
  const w = ctx.measureText(label).width + 10
  ctx.fillStyle = color; ctx.beginPath(); ctx.roundRect(x + 7, y + 7, w, 19, 5); ctx.fill()
  ctx.fillStyle = '#fff'; ctx.fillText(label, x + 12, y + 20)
  ctx.restore()
}

function addMark(mark: ScreenMark): void {
  marks.value.push(mark)
  if (mark.tool === 'laser') {
    laser.set(mark.id, performance.now())
    window.setTimeout(() => { marks.value = marks.value.filter(m => m.id !== mark.id); laser.delete(mark.id) }, 1300)
  }
}

function pointerDown(event: PointerEvent): void {
  if (event.button !== 0) return
  const point = eventPoint(event)
  if (!point) return
  localCursor.value = point
  if (tool.value === 'select') return
  if (tool.value === 'note') {
    const stage = host.value
    if (!stage) return
    const s = stage.getBoundingClientRect()
    note.value = { x: (event.clientX - s.left), y: (event.clientY - s.top), value: '', style: { left: `${event.clientX - s.left}px`, top: `${event.clientY - s.top}px` } }
    void nextTick(() => noteInput.value?.focus())
    return
  }
  drawing = true
  const mark = makeMark({ id: crypto.randomUUID(), tool: tool.value, color: color.value, width: width.value, points: [point] })
  draft.value = mark
  ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
}

function pointerMove(event: PointerEvent): void {
  const point = eventPoint(event)
  if (point) {
    localCursor.value = point
    const now = performance.now()
    if (now - lastCursorSent > 60) { lastCursorSent = now; emit('cursor', point) }
  }
  if (!drawing || !draft.value || !point) return
  const last = draft.value.points[draft.value.points.length - 1]
  if (tool.value === 'pen') {
    if (!last || Math.hypot(point.x - last.x, point.y - last.y) > 0.0015) draft.value.points.push(point)
    if (draft.value.points.length > 512) draft.value.points.shift()
  } else if (tool.value === 'laser') {
    draft.value.points.push(point)
    if (draft.value.points.length > 80) draft.value.points.shift()
  } else {
    draft.value.points = [draft.value.points[0], point]
  }
}

function pointerUp(event: PointerEvent): void {
  if (!drawing || !draft.value) return
  drawing = false
  const mark = draft.value
  draft.value = null
  try { (event.currentTarget as HTMLElement).releasePointerCapture(event.pointerId) } catch { /* ignore */ }
  if (mark.points.length < 1) return
  addMark(mark)
  emit('mark', mark)
}

function commitNote(): void {
  const current = note.value
  if (!current) return
  const target = props.target
  if (!target) { note.value = null; return }
  const t = contentRect(target), s = host.value!.getBoundingClientRect()
  const normalized = { x: Math.max(0, Math.min(1, (current.x + s.left - t.left) / t.width)), y: Math.max(0, Math.min(1, (current.y + s.top - t.top) / t.height)) }
  const text = current.value.trim()
  note.value = null
  if (!text) return
  const mark = makeMark({ id: crypto.randomUUID(), tool: 'note', color: color.value, width: 2, points: [normalized], text })
  addMark(mark); emit('mark', mark)
}

function clearBoard(): void {
  marks.value = []
  draft.value = null
  note.value = null
  emit('clear')
}

function addRemoteMark(mark: ScreenMark): void { addMark(mark) }
function addRemoteCursor(point: ScreenPoint): void { remoteCursor.value = point }
function clearRemote(): void { marks.value = []; remoteCursor.value = null }

async function exportMarks(imageWidth: number, imageHeight: number): Promise<ArrayBuffer | null> {
  const out = document.createElement('canvas')
  out.width = imageWidth; out.height = imageHeight
  const ctx = out.getContext('2d')
  if (!ctx) return null
  const area = { left: 0, top: 0, width: imageWidth, height: imageHeight }
  for (const mark of marks.value) if (mark.tool !== 'laser') drawMark(ctx, mark, area, performance.now())
  return new Promise(resolve => out.toBlob(blob => resolve(blob ? blob.arrayBuffer() : null), 'image/png'))
}

function tick(now: number): void {
  if (disposed) return
  if (now - lastFrame > 33) { lastFrame = now; redraw() }
  frame = requestAnimationFrame(tick)
}

onMounted(() => { frame = requestAnimationFrame(tick) })
onBeforeUnmount(() => { disposed = true; if (frame !== null) cancelAnimationFrame(frame) })
watch(() => props.target, () => redraw())

defineExpose({ addRemoteMark, addRemoteCursor, clearRemote, exportMarks })
</script>

<template>
  <div ref="host" class="screen-board" @pointerdown.stop>
    <canvas
      ref="canvas"
      class="board-canvas"
      @pointerdown="pointerDown"
      @pointermove="pointerMove"
      @pointerup="pointerUp"
      @pointercancel="pointerUp"
      @pointerleave="localCursor = null"
    ></canvas>
    <div class="board-toolbar" role="toolbar" :aria-label="tr('屏幕白板工具')">
      <button v-for="item in tools" :key="item.id" type="button" class="board-tool" :class="{ active: tool === item.id }"
        :aria-pressed="tool === item.id" :title="item.label" :aria-label="item.label" @click="setTool(item.id)">
        <PantryIcon v-if="item.icon" :name="item.icon" :size="16" />
        <span v-else>{{ item.text }}</span>
      </button>
      <span class="board-sep"></span>
      <button v-for="c in colors" :key="c" type="button" class="color-dot" :class="{ active: color === c }"
        :style="{ background: c }" :aria-label="tr('颜色 {0}', { 0: c })" @click="color = c"></button>
      <span class="board-sep"></span>
      <button type="button" class="board-tool" :title="tr('清除')" :aria-label="tr('清除')" @click="clearBoard">{{ tr('清') }}</button>
      <button type="button" class="board-tool save" :title="tr('保存并发送到聊天')" :aria-label="tr('保存并发送到聊天')" @click="emit('save')">
        <PantryIcon name="download" :size="15" />
      </button>
    </div>
    <input v-if="note" ref="noteInput" v-model="note.value" class="board-note-input" maxlength="120"
      :style="note.style" :placeholder="tr('输入便签，回车确认')" @keydown.enter.prevent="commitNote" @keydown.esc.prevent="note = null" />
  </div>
</template>

<style scoped>
.screen-board { position: absolute; inset: 0; z-index: 3; pointer-events: none; }
.board-canvas { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: auto; touch-action: none; cursor: crosshair; }
.board-toolbar { position: absolute; top: 10px; left: 50%; transform: translateX(-50%); display: flex; align-items: center; gap: 4px; padding: 5px 7px; border: 1px solid var(--line); border-radius: 11px; background: var(--material-strong); box-shadow: var(--shadow-float); pointer-events: auto; }
.board-tool { width: 28px; height: 28px; min-height: 0; padding: 0; border: 0; border-radius: 7px; display: grid; place-items: center; background: transparent; color: var(--text-2); font: inherit; font-size: 12px; cursor: pointer; }
.board-tool:hover, .board-tool.active { background: var(--primary-weak); color: var(--primary); }
.board-tool.save { margin-left: 2px; color: var(--primary); }
.board-sep { width: 1px; height: 18px; background: var(--line); margin: 0 2px; }
.color-dot { width: 15px; height: 15px; padding: 0; border: 2px solid transparent; border-radius: 50%; cursor: pointer; }
.color-dot.active { border-color: var(--text-1); }
.board-note-input { position: absolute; width: 220px; height: 32px; padding: 0 9px; border: 1px solid var(--primary); border-radius: 7px; background: var(--bg-window); color: var(--text-1); font: inherit; font-size: 13px; outline: none; pointer-events: auto; box-shadow: var(--shadow-soft); }
</style>

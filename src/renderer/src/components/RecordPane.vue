<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { tr } from '../utils/i18n'
import PantryIcon from './PantryIcon.vue'
import type { RecordingSource, RecordingView } from '../../../shared/ipc'

const sources = ref<RecordingSource[]>([])
const selected = ref('')
const loadingSources = ref(false)
const recordings = ref<RecordingView[]>([])
const previewEl = ref<HTMLVideoElement | null>(null)
const mic = ref(false)
const quality = ref<'native' | '1080' | '720'>('1080')
const fps = ref(30)
const active = ref(false)
const busy = ref(false)
const paused = ref(false)
const elapsed = ref(0)
const status = ref('')
const error = ref('')
let sourceStream: MediaStream | null = null
let microphoneStream: MediaStream | null = null
let audioContext: AudioContext | null = null
let recorder: MediaRecorder | null = null
let recordingId: string | null = null
let startedAt = 0
let pausedAt = 0
let pausedTotal = 0
let timer: ReturnType<typeof setInterval> | null = null
let writeChain: Promise<void> = Promise.resolve()

const selectedSource = computed(() => sources.value.find(source => source.id === selected.value) ?? null)
const timerLabel = computed(() => {
  const total = Math.max(0, Math.floor(elapsed.value / 1000))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`
})
const canStart = computed(() => Boolean(selected.value) && !busy.value && !active.value)
const recordingLabel = computed(() => selectedSource.value?.name || tr('屏幕录制'))

function sizeLabel(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

function dateLabel(ms: number): string {
  return new Date(ms).toLocaleString()
}

function clearTimer(): void {
  if (timer) clearInterval(timer)
  timer = null
}

function startClock(): void {
  clearTimer()
  startedAt = Date.now()
  pausedTotal = 0
  pausedAt = 0
  elapsed.value = 0
  timer = setInterval(() => {
    if (paused.value) return
    elapsed.value = Date.now() - startedAt - pausedTotal
  }, 250)
}

function stopTracks(stream: MediaStream | null): void {
  stream?.getTracks().forEach(track => track.stop())
}

function cleanup(): void {
  clearTimer()
  if (previewEl.value) previewEl.value.srcObject = null
  stopTracks(sourceStream)
  stopTracks(microphoneStream)
  sourceStream = null
  microphoneStream = null
  void audioContext?.close().catch(() => undefined)
  audioContext = null
  recorder = null
  recordingId = null
  active.value = false
  paused.value = false
}

async function loadSources(): Promise<void> {
  if (loadingSources.value) return
  loadingSources.value = true
  error.value = ''
  try {
    const list = await window.pantry.listRecordingSources()
    sources.value = list
    if (!selected.value || !list.some(source => source.id === selected.value)) {
      selected.value = list.find(source => source.name.includes('屏幕'))?.id ?? list[0]?.id ?? ''
    }
  } catch { error.value = tr('无法读取屏幕和窗口列表') }
  finally { loadingSources.value = false }
}

async function loadRecordings(): Promise<void> {
  try { recordings.value = await window.pantry.listRecordings() } catch { recordings.value = [] }
}

function chooseSource(id: string): void {
  if (active.value) return
  selected.value = id
}

function videoConstraints(): MediaTrackConstraints {
  const edge = quality.value === 'native' ? 0 : Number(quality.value)
  return {
    mandatory: {
      chromeMediaSource: 'desktop',
      chromeMediaSourceId: selected.value,
      maxFrameRate: fps.value,
      ...(edge > 0 ? { maxWidth: edge, maxHeight: edge } : {})
    }
  } as unknown as MediaTrackConstraints
}

function pickMime(hasAudio: boolean): string {
  const candidates = hasAudio
    ? ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm']
    : ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm']
  return candidates.find(type => MediaRecorder.isTypeSupported(type)) ?? 'video/webm'
}

async function start(): Promise<void> {
  if (!canStart.value) return
  busy.value = true
  error.value = ''
  status.value = ''
  try {
    const started = await window.pantry.startRecording(recordingLabel.value)
    if (!started) { error.value = tr('无法创建录制文件'); return }
    recordingId = started.id
    sourceStream = await navigator.mediaDevices.getUserMedia({ audio: false, video: videoConstraints() })
    if (!sourceStream.getVideoTracks().length) throw new Error('屏幕视频轨道不可用')
    const output = new MediaStream([sourceStream.getVideoTracks()[0]])
    if (mic.value) {
      microphoneStream = await navigator.mediaDevices.getUserMedia({ audio: true })
      audioContext = new AudioContext()
      const destination = audioContext.createMediaStreamDestination()
      audioContext.createMediaStreamSource(microphoneStream).connect(destination)
      destination.stream.getAudioTracks().forEach(track => output.addTrack(track))
    }
    recorder = new MediaRecorder(output, {
      mimeType: pickMime(output.getAudioTracks().length > 0),
      videoBitsPerSecond: quality.value === '720' ? 3_000_000 : 8_000_000
    })
    const id = started.id
    recorder.ondataavailable = (event: BlobEvent) => {
      if (!event.data.size) return
      const blob = event.data
      writeChain = writeChain.then(async () => {
        if (!recordingId) return
        const bytes = await blob.arrayBuffer()
        await window.pantry.appendRecordingChunk(id, bytes)
      }).catch(() => undefined)
    }
    recorder.onstop = () => { void finishRecording() }
    recorder.onerror = () => { error.value = tr('录制编码失败'); void stop() }
    recorder.start(1000)
    active.value = true
    paused.value = false
    startClock()
    await nextTick()
    if (previewEl.value) {
      previewEl.value.srcObject = output
      await previewEl.value.play().catch(() => undefined)
    }
    status.value = tr('正在录制，文件会在停止后保存')
  } catch (cause) {
    error.value = cause instanceof DOMException && cause.name === 'NotAllowedError'
      ? tr('没有获得屏幕录制权限')
      : tr('无法开始录制，请重新选择屏幕或关闭占用摄像头的程序')
    if (recordingId) { await window.pantry.finishRecording(recordingId).catch(() => undefined); recordingId = null }
    cleanup()
  } finally { busy.value = false }
}

async function togglePause(): Promise<void> {
  if (!recorder || !active.value || busy.value) return
  if (paused.value) {
    recorder.resume()
    paused.value = false
    pausedTotal += Date.now() - pausedAt
    pausedAt = 0
  } else {
    recorder.pause()
    paused.value = true
    pausedAt = Date.now()
  }
}

async function stop(): Promise<void> {
  if (busy.value) return
  busy.value = true
  try {
    if (recorder && recorder.state !== 'inactive') recorder.stop()
  } finally { busy.value = false }
}

async function finishRecording(): Promise<void> {
  const id = recordingId
  clearTimer()
  status.value = tr('正在保存并转换为 MP4…')
  try {
    await writeChain
    if (id) {
      const result = await window.pantry.finishRecording(id)
      if (result.ok) {
        status.value = result.format === 'webm'
          ? tr('MP4 转换器不可用，已保留 WebM：{0}', { 0: result.path ?? '' })
          : tr('已保存 MP4：{0}', { 0: result.path ?? '' })
        await loadRecordings()
      } else error.value = tr('录制文件为空，未保存')
    }
  } catch { error.value = tr('保存录制失败') }
  cleanup()
  elapsed.value = 0
}

async function openRecording(path: string): Promise<void> {
  if (!await window.pantry.openRecording(path)) error.value = tr('无法打开录制文件')
}

function revealRecording(path: string): void { void window.pantry.revealRecording(path) }

async function removeRecording(path: string): Promise<void> {
  if (!await window.pantry.deleteRecording(path)) { error.value = tr('删除失败'); return }
  await loadRecordings()
}

onMounted(() => { void loadSources(); void loadRecordings() })
onBeforeUnmount(() => {
  if (recorder && recorder.state !== 'inactive') recorder.stop()
  clearTimer()
  stopTracks(sourceStream); stopTracks(microphoneStream)
  void audioContext?.close().catch(() => undefined)
})
</script>

<template>
  <main class="record-page">
    <header class="record-head">
      <div class="record-title">
        <span class="record-mark"><span class="record-dot"></span></span>
        <div><h1>{{ tr('录屏') }}</h1><p>{{ tr('录制屏幕或窗口，文件只保存在本机') }}</p></div>
      </div>
      <button class="record-refresh" type="button" :disabled="active || loadingSources" @click="loadSources">
        <PantryIcon name="refresh" :size="15" />{{ loadingSources ? tr('刷新中…') : tr('刷新来源') }}
      </button>
    </header>

    <div class="record-layout">
      <section class="record-main">
        <div class="record-stage" :class="{ live: active }">
          <video ref="previewEl" class="record-preview" muted playsinline></video>
          <div v-if="!active" class="record-stage-empty">
            <span class="record-stage-icon"><PantryIcon name="screen" :size="28" /></span>
            <strong>{{ selectedSource?.name || tr('选择要录制的屏幕或窗口') }}</strong>
            <span>{{ tr('画面只在录制时读取，不会上传到外网') }}</span>
          </div>
          <div v-else class="record-live-badge"><span class="record-dot"></span>{{ paused ? tr('已暂停') : tr('录制中') }} · {{ timerLabel }}</div>
        </div>

        <div class="record-controls">
          <button v-if="!active" class="record-start" type="button" :disabled="!canStart" @click="start">
            <span class="record-dot"></span>{{ busy ? tr('准备中…') : tr('开始录制') }}
          </button>
          <template v-else>
            <span class="record-time">{{ timerLabel }}</span>
            <button class="record-pause" type="button" @click="togglePause">{{ paused ? tr('继续') : tr('暂停') }}</button>
            <button class="record-stop" type="button" :disabled="busy" @click="stop">{{ tr('停止并保存') }}</button>
          </template>
          <label class="record-option"><input v-model="mic" type="checkbox" :disabled="active" />{{ tr('麦克风') }}</label>
          <label class="record-option">{{ tr('画质') }}
            <select v-model="quality" :disabled="active">
              <option value="1080">1080p</option><option value="720">720p</option><option value="native">{{ tr('原尺寸') }}</option>
            </select>
          </label>
          <label class="record-option">{{ tr('帧率') }}
            <select v-model.number="fps" :disabled="active"><option :value="30">30 fps</option><option :value="60">60 fps</option></select>
          </label>
        </div>

        <p v-if="error" class="record-error" role="alert">{{ error }}</p>
        <p v-else-if="status" class="record-status" role="status" :title="status">{{ status }}</p>

        <div class="record-sources">
          <div class="record-section-head"><strong>{{ tr('屏幕和窗口') }}</strong><span>{{ sources.length }} {{ tr('个来源') }}</span></div>
          <div v-if="!sources.length && !loadingSources" class="record-empty">{{ tr('没有找到可录制来源，请刷新或检查系统屏幕权限') }}</div>
          <div v-else class="source-grid">
            <button v-for="source in sources" :key="source.id" type="button" class="source-card" :class="{ selected: selected === source.id }"
              :disabled="active" @click="chooseSource(source.id)">
              <img v-if="source.thumbnail" :src="source.thumbnail" alt="" />
              <span class="source-name" :title="source.name">{{ source.name }}</span>
            </button>
          </div>
        </div>
      </section>

      <aside class="record-library">
        <div class="record-section-head"><strong>{{ tr('最近录像') }}</strong><span>{{ recordings.length }}</span></div>
        <div v-if="!recordings.length" class="record-empty">{{ tr('还没有录像') }}</div>
        <div v-else class="recording-list">
          <div v-for="item in recordings" :key="item.path" class="recording-row">
            <button class="recording-open" type="button" @click="openRecording(item.path)">
              <span class="recording-icon"><PantryIcon name="screen" :size="15" /></span>
              <span class="recording-copy"><strong>{{ item.name }}</strong><small>{{ item.format.toUpperCase() }} · {{ dateLabel(item.mtime) }} · {{ sizeLabel(item.size) }}</small></span>
            </button>
            <button class="recording-more" type="button" :title="tr('在文件夹中显示')" :aria-label="tr('在文件夹中显示')" @click="revealRecording(item.path)">
              <PantryIcon name="folder" :size="14" />
            </button>
            <button class="recording-more danger" type="button" :title="tr('删除')" :aria-label="tr('删除')" @click="removeRecording(item.path)">×</button>
          </div>
        </div>
        <p class="record-library-hint">{{ tr('录像保存在系统的“视频/YangGe Recordings”目录') }}</p>
      </aside>
    </div>
  </main>
</template>

<style scoped>
.record-page { height: 100%; min-height: 0; display: flex; flex-direction: column; padding: 24px 28px 20px; background: var(--bg-chat); color: var(--text-1); box-sizing: border-box; overflow: auto; }
.record-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; flex-shrink: 0; margin-bottom: 18px; }
.record-title { display: flex; align-items: center; gap: 12px; }
.record-title h1 { margin: 0; font-size: 22px; line-height: 1.25; letter-spacing: -.2px; }
.record-title p { margin: 4px 0 0; color: var(--text-3); font-size: 12px; }
.record-mark { width: 40px; height: 40px; display: grid; place-items: center; border-radius: 12px; background: rgba(229, 72, 77, .1); color: var(--danger); }
.record-dot { width: 9px; height: 9px; border-radius: 50%; background: currentColor; display: inline-block; }
.record-refresh { display: inline-flex; align-items: center; gap: 6px; height: 32px; padding: 0 10px; border: 1px solid var(--line); border-radius: 8px; background: var(--bg-window); color: var(--text-2); font: inherit; font-size: 12px; cursor: pointer; }
.record-refresh:hover:not(:disabled) { background: var(--surface-hover); color: var(--text-1); }
.record-refresh:disabled { opacity: .5; cursor: default; }
.record-layout { display: grid; grid-template-columns: minmax(0, 1fr) 300px; gap: 18px; align-items: start; }
.record-main { min-width: 0; }
.record-stage { position: relative; aspect-ratio: 16 / 9; display: grid; place-items: center; overflow: hidden; border: 1px solid var(--line); border-radius: 14px; background: var(--bg-window); box-shadow: var(--shadow-soft); }
.record-stage.live { border-color: rgba(var(--danger-rgb, 229, 72, 77), .4); }
.record-preview { width: 100%; height: 100%; object-fit: contain; background: var(--bg-list); }
.record-stage-empty { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 7px; padding: 24px; color: var(--text-2); text-align: center; }
.record-stage-empty strong { max-width: 90%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 14px; }
.record-stage-empty span:last-child { color: var(--text-3); font-size: 12px; }
.record-stage-icon { display: grid; place-items: center; width: 52px; height: 52px; margin-bottom: 4px; border-radius: 16px; background: var(--primary-weak); color: var(--primary); }
.record-live-badge { position: absolute; top: 12px; left: 12px; display: flex; align-items: center; gap: 7px; padding: 6px 9px; border-radius: 8px; background: var(--bg-window); border: 1px solid var(--line); color: var(--text-1); font-size: 12px; box-shadow: var(--shadow-soft); }
.record-live-badge .record-dot { color: var(--danger); background: var(--danger); }
.record-controls { display: flex; align-items: center; flex-wrap: wrap; gap: 10px; padding: 12px 0 2px; }
.record-controls button { min-height: 34px; border-radius: 8px; font: inherit; font-size: 13px; cursor: pointer; }
.record-start, .record-stop { display: inline-flex; align-items: center; gap: 8px; padding: 0 14px; border: 1px solid var(--danger); background: var(--danger); color: #fff; font-weight: 600; }
.record-start:disabled, .record-stop:disabled { opacity: .5; cursor: default; }
.record-start .record-dot { background: #fff; }
.record-pause { padding: 0 12px; border: 1px solid var(--line); background: var(--bg-window); color: var(--text-1); }
.record-time { min-width: 54px; font-variant-numeric: tabular-nums; font-size: 15px; font-weight: 600; }
.record-option { display: inline-flex; align-items: center; gap: 5px; color: var(--text-3); font-size: 12px; }
.record-option input { accent-color: var(--primary); }
.record-option select { height: 30px; padding: 0 7px; border: 1px solid var(--line); border-radius: 7px; background: var(--bg-window); color: var(--text-1); font: inherit; font-size: 12px; }
.record-error { margin: 8px 0 0; color: var(--danger); font-size: 12px; }
.record-status { margin: 8px 0 0; color: var(--text-3); font-size: 12px; line-height: 1.5; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.record-sources { margin-top: 16px; }
.record-section-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 8px; color: var(--text-2); font-size: 12px; }
.record-section-head strong { color: var(--text-1); font-size: 13px; }
.source-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
.source-card { position: relative; min-width: 0; overflow: hidden; display: flex; flex-direction: column; gap: 5px; min-width: 0; padding: 5px; border: 1px solid var(--line); border-radius: 9px; background: var(--bg-window); color: var(--text-2); text-align: left; cursor: pointer; }
.source-card:hover:not(:disabled) { border-color: rgba(var(--primary-rgb), .45); }
.source-card.selected { border-color: var(--primary); box-shadow: 0 0 0 2px rgba(var(--primary-rgb), .12); }
.source-card:disabled { cursor: default; opacity: .62; }
.source-card img { width: 100%; aspect-ratio: 16 / 9; object-fit: contain; background: var(--bg-list); border-radius: 5px; }
.source-name { display: block; min-width: 0; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 11px; }
.record-library { min-width: 0; padding: 12px; border: 1px solid var(--line); border-radius: 12px; background: var(--bg-window); box-shadow: var(--shadow-soft); }
.record-empty { padding: 18px 8px; color: var(--text-3); font-size: 12px; line-height: 1.5; text-align: center; }
.recording-list { display: flex; flex-direction: column; gap: 2px; max-height: 470px; overflow: auto; }
.recording-row { display: flex; align-items: center; gap: 2px; }
.recording-open { min-width: 0; flex: 1; display: flex; align-items: center; gap: 8px; padding: 7px 5px; border: 0; border-radius: 7px; background: transparent; color: var(--text-1); text-align: left; cursor: pointer; }
.recording-open:hover { background: var(--surface-hover); }
.recording-icon { flex: 0 0 auto; display: grid; place-items: center; width: 28px; height: 28px; border-radius: 7px; background: var(--primary-weak); color: var(--primary); }
.recording-copy { min-width: 0; display: grid; gap: 2px; }
.recording-copy strong, .recording-copy small { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.recording-copy strong { font-size: 12px; font-weight: 500; }
.recording-copy small { color: var(--text-3); font-size: 10px; }
.recording-more { flex: 0 0 auto; width: 24px; height: 28px; padding: 0; border: 0; border-radius: 6px; background: transparent; color: var(--text-3); font: inherit; cursor: pointer; }
.recording-more:hover { background: var(--surface-hover); color: var(--text-1); }
.recording-more.danger:hover { color: var(--danger); }
.record-library-hint { margin: 10px 5px 0; color: var(--text-3); font-size: 11px; line-height: 1.45; }
@media (max-width: 900px) { .record-layout { grid-template-columns: minmax(0, 1fr); }.record-library { order: 2; }.record-page { padding: 18px; } }
</style>

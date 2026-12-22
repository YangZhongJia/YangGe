import type { MessageView } from '../../shared/ipc'

export type LocalApiEventPayload =
  | { type: 'message'; message: MessageView }
  | { type: 'message-status'; id: string; status: MessageView['status'] }

export type LocalApiEvent = { cursor: number } & LocalApiEventPayload

export interface LocalApiWaitResult {
  cursor: number
  events: LocalApiEvent[]
  resync?: boolean
}

/** 与 AbortSignal 结构兼容的最小取消令牌；用于客户端断开时清理等待者。 */
export interface LocalApiCancelSignal {
  readonly aborted: boolean
  addEventListener(type: string, listener: () => void): void
  removeEventListener(type: string, listener: () => void): void
}

interface Waiter {
  since: number
  resolve: (result: LocalApiWaitResult) => void
  timer: ReturnType<typeof setTimeout> | null
  signal: LocalApiCancelSignal | null
  onAbort: (() => void) | null
}

const MAX_EVENTS = 500

export class LocalApiEventHub {
  private events: LocalApiEvent[] = []
  private nextCursor = 0
  private trimmed = false
  private waiters: Waiter[] = []
  private disposed = false

  get head(): number {
    return this.nextCursor
  }

  publish(payload: LocalApiEventPayload): number {
    if (this.disposed) return this.nextCursor
    const cursor = ++this.nextCursor
    this.events.push({ cursor, ...payload })
    if (this.events.length > MAX_EVENTS) {
      this.events.splice(0, this.events.length - MAX_EVENTS)
      this.trimmed = true
    }
    this.flushWaiters()
    return cursor
  }

  wait(since: number, timeoutMs: number, signal?: LocalApiCancelSignal): Promise<LocalApiWaitResult> {
    if (this.disposed) {
      return Promise.resolve({ cursor: this.nextCursor, events: [] })
    }
    if (this.needsResync(since)) {
      return Promise.resolve({ cursor: this.nextCursor, events: [], resync: true })
    }
    if (this.nextCursor > since) {
      return Promise.resolve({
        cursor: this.nextCursor,
        events: this.eventsAfter(since)
      })
    }
    if (timeoutMs <= 0) {
      return Promise.resolve({ cursor: this.nextCursor, events: [] })
    }
    if (signal && signal.aborted) {
      return Promise.resolve({ cursor: this.nextCursor, events: [] })
    }

    return new Promise<LocalApiWaitResult>((resolve) => {
      const waiter: Waiter = {
        since,
        resolve,
        timer: null,
        signal: signal ?? null,
        onAbort: null
      }
      const finish = (result: LocalApiWaitResult): void => {
        this.removeWaiter(waiter)
        this.cleanupWaiter(waiter)
        resolve(result)
      }
      if (signal) {
        waiter.onAbort = () => finish({ cursor: this.nextCursor, events: [] })
        signal.addEventListener('abort', waiter.onAbort)
      }
      waiter.timer = setTimeout(() => {
        finish({ cursor: this.nextCursor, events: [] })
      }, timeoutMs)
      this.waiters.push(waiter)
    })
  }

  /** 结束所有等待者并清空缓冲；保留单调递增的 cursor。 */
  clear(): void {
    const waiters = this.waiters
    this.waiters = []
    for (const waiter of waiters) {
      this.cleanupWaiter(waiter)
      waiter.resolve({ cursor: this.nextCursor, events: [] })
    }
    if (this.events.length > 0) {
      this.events = []
      this.trimmed = true
    }
  }

  /** 永久结束：唤醒所有等待者，之后的 wait/publish 不再阻塞或产生事件。 */
  dispose(): void {
    this.disposed = true
    this.clear()
  }

  private needsResync(since: number): boolean {
    if (!Number.isFinite(since) || since < 0) return true
    if (since > this.nextCursor) return true
    if (this.trimmed) {
      const oldest = this.events.length > 0 ? this.events[0].cursor : this.nextCursor + 1
      if (since < oldest - 1) return true
    }
    return false
  }

  private eventsAfter(since: number): LocalApiEvent[] {
    return this.events.filter((event) => event.cursor > since).map((event) => ({ ...event }))
  }

  private flushWaiters(): void {
    if (this.waiters.length === 0) return
    const pending = this.waiters
    this.waiters = []
    for (const waiter of pending) {
      if (this.needsResync(waiter.since)) {
        this.cleanupWaiter(waiter)
        waiter.resolve({ cursor: this.nextCursor, events: [], resync: true })
        continue
      }
      if (this.nextCursor > waiter.since) {
        this.cleanupWaiter(waiter)
        waiter.resolve({
          cursor: this.nextCursor,
          events: this.eventsAfter(waiter.since)
        })
        continue
      }
      this.waiters.push(waiter)
    }
  }

  private removeWaiter(waiter: Waiter): void {
    const index = this.waiters.indexOf(waiter)
    if (index >= 0) this.waiters.splice(index, 1)
  }

  private cleanupWaiter(waiter: Waiter): void {
    if (waiter.timer) {
      clearTimeout(waiter.timer)
      waiter.timer = null
    }
    if (waiter.signal && waiter.onAbort) {
      waiter.signal.removeEventListener('abort', waiter.onAbort)
    }
    waiter.onAbort = null
  }
}

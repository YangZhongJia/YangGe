import { defineStore } from 'pinia'

export type ActivityKind = 'update' | 'external'

/** 全局活动提示：只在内存里记录正在进行的更新/外部同步，不写业务数据。 */
export const useActivityStore = defineStore('activity', {
  state: () => ({
    kind: null as ActivityKind | null,
    label: '',
    detail: '',
    progress: null as number | null
  }),
  actions: {
    begin(kind: ActivityKind, label: string, detail = ''): void {
      this.kind = kind
      this.label = label
      this.detail = detail
      this.progress = null
    },
    update(kind: ActivityKind, label: string, detail: string, progress: number | null): void {
      this.kind = kind
      this.label = label
      this.detail = detail
      this.progress = progress
    },
    end(): void {
      this.kind = null
      this.label = ''
      this.detail = ''
      this.progress = null
    }
  }
})

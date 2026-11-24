import { defineStore } from 'pinia'
import type { UpdateAvailability, UpdatePackageReady } from '../../../shared/ipc'

// 局域网自更新提示（决议 #166 第一步：发现与提示）。
// 主进程在节点变化时推送当前可用更新源（同平台、版本更高、声明可作源的在线节点）；无则 null。
// 第三步：安装包接收完成后主进程推送 updatePackageReady，UI 换出「重启并完成更新」。
export const useUpdateStore = defineStore('update', {
  state: () => ({
    available: null as UpdateAvailability | null,
    packageReady: null as UpdatePackageReady | null,
    downloading: false,
    received: 0,
    total: 0,
    initialized: false
  }),
  actions: {
    async init(): Promise<void> {
      if (this.initialized) return
      this.initialized = true
      this.available = await window.pantry.checkUpdate()
      window.pantry.onUpdateAvailable((info) => {
        this.available = info
        // 新源版本变化时，作废此前下载的旧版“已就绪”状态。
        if (info && this.packageReady && this.packageReady.version !== info.version) {
          this.packageReady = null
        }
        if (!info) { this.downloading = false; this.received = 0; this.total = 0 }
      })
      window.pantry.onUpdatePackageReady((info) => {
        if (!this.available || info.version === this.available.version) {
          this.packageReady = info
          this.downloading = false
          this.received = this.total
        }
      })
      // 隐藏的 update 传输仍会广播 TransferView；按当前更新源的文件名过滤。
      window.pantry.onTransferUpdated((transfer) => {
        const version = this.available?.version
        if (!version || transfer.direction !== 'in') return
        if (transfer.name !== `YangGe-${version}-win-x64-setup.exe` && transfer.name !== `YangGe-${version}-win-ia32-setup.exe` && transfer.name !== `YangGe-${version}-win-arm64-setup.exe`) return
        if (transfer.status === 'accepted' || transfer.status === 'offering') {
          this.downloading = true
          this.received = transfer.bytesDone
          this.total = transfer.totalSize
        }
        if (transfer.status === 'failed' || transfer.status === 'canceled' || transfer.status === 'declined' || transfer.status === 'expired') {
          this.downloading = false
          this.received = 0
          this.total = 0
        }
        if (transfer.status === 'done') {
          this.downloading = false
          this.received = transfer.totalSize
          this.total = transfer.totalSize
        }
      })
    }
  }
})

import { desktopCapturer, screen } from 'electron'

const MAX_EDGE = 1568

/** 用 Electron 自带桌面捕获抓取每个显示器，返回 PNG base64 与元数据。 */
export async function captureRemoteScreens(): Promise<{ text: string; images: string[] }> {
  const displays = screen.getAllDisplays()
  const sources = await desktopCapturer.getSources({
    types: ['screen'],
    thumbnailSize: { width: MAX_EDGE, height: MAX_EDGE },
    fetchWindowIcons: false
  })
  const images: string[] = []
  const screens: Array<Record<string, unknown>> = []
  for (const source of sources) {
    const thumb = source.thumbnail
    const size = thumb.getSize()
    if (size.width <= 0 || size.height <= 0) continue
    const png = thumb.toPNG()
    if (png.length === 0) continue
    images.push(png.toString('base64'))
    const display = displays.find((item) => String(item.id) === source.display_id)
    screens.push({
      id: source.display_id || String(screens.length),
      name: source.name,
      image_width: size.width,
      image_height: size.height,
      scale_factor: display?.scaleFactor ?? 1,
      bounds: display?.bounds ?? null
    })
  }
  if (images.length === 0) {
    throw new Error('未获取到屏幕画面（可能处于锁屏、远程会话或无桌面权限）')
  }
  return {
    text: JSON.stringify({ screens, image_count: images.length }, null, 2),
    images
  }
}

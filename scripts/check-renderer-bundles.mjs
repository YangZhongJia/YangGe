import { existsSync, readFileSync, statSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const REQUIRED_ROOTS = ['App.vue', 'SettingsApp.vue', 'CaptureApp.vue', 'ImageViewerApp.vue', 'RemoteViewApp.vue']
const DEFAULT_MAX_BOOTSTRAP_BYTES = 200 * 1024
const DEFAULT_ROOT_BUDGETS = {
  // 会话背景水印改用应用图标 WebP（明暗双版，构建期内联进公共 CSS），闭包增加约 4 KiB；
  // 叠加 Iris 2.0 的公共 token 与背景规则，非主窗入口闭包整体抬升，按实测现值上调。
  // 屏幕协作白板工具栏、批注画布和邀请状态复用 RemoteViewApp 静态入口，新增约 1.1 KiB CSS。
  // v1.15.8：公共入口随远程电脑页与文案同步增长，按实测现值上调至 130 KiB。
  'RemoteViewApp.vue': { js: 130 * 1024, css: 24 * 1024 },
  // 主窗（决议 #284）：文件柜进主窗后带来 NSelect 与两块视图，静态闭包较 v0.49 抬了约 150 KiB。
  // 不改用动态 import——App 内再套动态 import 会让 Rollup 把 App 的 facade 并进匿名共享块，
  // manifest 里就没有 src/App.vue 这个动态入口了，四入口契约（决议 #210）随之失效。
  // 决议 #319：输入区附件预览新增约 3 KiB CSS，保持静态入口契约。
  // Issue #62：长文件名即时浮层与自适应文件卡新增约 0.6 KiB CSS。
  // 二开 Iris 主题：靛蓝气泡白字、悬浮输入卡与协助/PK 卡片对比度修正新增约 1 KiB CSS。
  // 决议 #323/#324：离开状态点、AI 改写弹层与系统提示新增约 2 KiB CSS。
  // 决议 #327：主题色换装色卡、会话背景选项与空态卡片新增约 10 KiB CSS。
  // 会话背景水印改为应用图标 WebP（明暗双版内联，替代原 SVG 路径），公共闭包增加约 4 KiB；
  // 弹窗 8% 圆角与 Iris 2.0 公共规则同批计入，按实测现值上调。
  // 个人/共享任务页必须静态进 App（App 内第二个动态入口会让 Rollup 把 App facade 并入共享块，
  // 破坏 App.vue 动态入口契约）；任务页样式新增约 8 KiB，按实测现值上调 CSS 预算。
  // 纸飞机 / 墨弹互动特效（静态进主窗，保证首次互动零延迟）新增约 5 KiB CSS，按实测现值上调。
  // 双人角斗场含角色、血条与响应式动画，静态接入增加约 16 KiB CSS。
  // 消息收藏、离线联系人清理与任务指派面板新增约 6 KiB CSS，按实测现值上调至 180 KiB。
  // 启动锁屏含粒子蒙面、6 位密码槽与设置表单，新增约 4.3 KiB CSS，按实测现值上调至 188 KiB。
  // 面条表情的巨型面碗特效静态进主窗（首次触发零延迟），新增约 7 KiB CSS，按实测现值上调至 196 KiB。
  // 状态牌（头像菜单 + 状态徽标 + 通讯录/聊天头部状态色）新增约 3.5 KiB CSS，按实测现值上调至 200 KiB。
  // 高速传输（闪电菜单 + 接收确认 + 进度坞）新增约 3.7 KiB CSS，按实测现值上调至 208 KiB。
  // 锁屏人脸识别入口与摄像头预览样式静态进主窗，按实测现值上调至 212 KiB。
  // 录屏页（来源选择、录制控制、最近录像）静态进入主窗，新增约 10 KiB JS。
  // 全局更新/同步进度浮层（阳鸽 icon 轨道与进度条）新增约 2 KiB CSS。
  // 小树林论坛页与工具箱首页静态进主窗（App 内再开动态入口会破坏 App.vue 动态入口契约），
  // 论坛列表/详情/发帖/附件/表情与工具箱卡片合计新增约 3 KiB JS、3 KiB CSS，按实测现值上调。
  // v1.15.3：版本亮点文案静态进主窗（发版弹窗），新增约 0.5 KiB JS，按实测现值上调至 826 KiB。
  // 打水漂互动（第三项菜单、弹跳轨迹与涟漪样式）静态进主窗，新增约 1.7 KiB JS、1.3 KiB CSS，按实测现值上调。
  // v1.15.8：工具箱远程电脑页（配置表单、状态轮询与安全提示）静态进主窗，新增约 9 KiB JS、3 KiB CSS；
  // Local API 图片发送亮点文案同批计入，按实测现值上调。
  'App.vue': { js: 840 * 1024, css: 224 * 1024 },
  // 决议 #327：主题色/背景选择行与跟随目标下拉新增约 2 KiB CSS。
  // 弹窗 8% 圆角（设置窗透明衬距 + 主题三段控件）新增约 1.3 KiB CSS。
  // 锁屏密码设置面板与色卡换行新增约 1.3 KiB CSS，按实测现值上调至 52 KiB。
  'SettingsApp.vue': { js: 704 * 1024, css: 52 * 1024 },
  // 人脸模块的按需翻译注册与异步组件运行时进入公共启动闭包，抬升非主窗入口基线。
  // v1.15.8：英文文案与公共运行时同步增长，按实测现值上调至 118 KiB。
  'CaptureApp.vue': { js: 118 * 1024, css: 21 * 1024 },
  'ImageViewerApp.vue': { js: 160 * 1024, css: 22 * 1024 }
}

function sourceBaseName(key, item) {
  const source = String(item?.src ?? key).replace(/\\/g, '/')
  const parts = source.split('/')
  return parts[parts.length - 1]
}

function readManifest(path, errors) {
  if (!existsSync(path)) {
    errors.push(`${path} manifest.json 不存在`)
    return null
  }
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8'))
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      errors.push('renderer manifest 必须是对象')
      return null
    }
    return parsed
  } catch (error) {
    errors.push(`renderer manifest 无法读取：${error instanceof Error ? error.message : String(error)}`)
    return null
  }
}

function collectStaticClosure(manifest, entryKey, errors) {
  const visited = new Set()
  const pending = [entryKey]

  while (pending.length > 0) {
    const key = pending.pop()
    if (visited.has(key)) continue
    visited.add(key)
    const item = manifest[key]
    if (!item) {
      errors.push(`manifest 静态依赖 ${key} 缺少记录`)
      continue
    }
    for (const imported of item.imports ?? []) pending.push(imported)
  }
  return visited
}

function collectReachableDynamicEntries(manifest, staticClosure) {
  const dynamic = new Set()
  for (const key of staticClosure) {
    const item = manifest[key]
    for (const imported of item?.dynamicImports ?? []) dynamic.add(imported)
  }
  return dynamic
}

function fileSize(outDir, file, errors) {
  if (typeof file !== 'string' || file.length === 0) {
    errors.push('manifest 条目缺少输出文件名')
    return 0
  }
  const path = resolve(outDir, file)
  if (!existsSync(path)) {
    errors.push(`renderer 输出文件 ${file} 不存在`)
    return 0
  }
  return statSync(path).size
}

function closureSizes(outDir, manifest, keys, errors) {
  const jsFiles = new Set()
  const cssFiles = new Set()
  let js = 0
  let css = 0

  for (const key of keys) {
    const item = manifest[key]
    if (!item) continue
    if (typeof item.file === 'string' && item.file.endsWith('.js') && !jsFiles.has(item.file)) {
      jsFiles.add(item.file)
      js += fileSize(outDir, item.file, errors)
    }
    for (const cssFile of item.css ?? []) {
      if (cssFiles.has(cssFile)) continue
      cssFiles.add(cssFile)
      css += fileSize(outDir, cssFile, errors)
    }
  }
  return { js, css }
}

export function checkRendererBundles({
  outDir = resolve(process.cwd(), 'out/renderer'),
  maxBootstrapBytes = DEFAULT_MAX_BOOTSTRAP_BYTES,
  rootBudgets = DEFAULT_ROOT_BUDGETS
} = {}) {
  const errors = []
  const manifest = readManifest(resolve(outDir, '.vite/manifest.json'), errors)
  if (!manifest) return { errors, bootstrapBytes: 0, roots: {} }

  const entryKeys = Object.entries(manifest)
    .filter(([, item]) => item?.isEntry === true)
    .map(([key]) => key)
  if (entryKeys.length !== 1) {
    errors.push(`renderer manifest 必须且只能包含一个公共入口，当前为 ${entryKeys.length} 个`)
    return { errors, bootstrapBytes: 0, roots: {} }
  }

  const staticClosure = collectStaticClosure(manifest, entryKeys[0], errors)
  const reachableDynamic = collectReachableDynamicEntries(manifest, staticClosure)
  const rootEntries = new Map()

  for (const rootName of REQUIRED_ROOTS) {
    const matches = Object.entries(manifest)
      .filter(([key, item]) => sourceBaseName(key, item) === rootName)
    if (matches.length !== 1) {
      errors.push(`${rootName} 必须且只能有一个 manifest 动态入口，当前为 ${matches.length} 个`)
      continue
    }
    const [key, item] = matches[0]
    rootEntries.set(rootName, { key, item })
    if (item.isDynamicEntry !== true) errors.push(`${rootName} 未标记为动态入口`)
    if (!reachableDynamic.has(key)) errors.push(`${rootName} 动态入口从公共入口不可达`)
    fileSize(outDir, item.file, errors)
  }

  const rootFiles = [...rootEntries.values()]
    .map(({ item }) => item.file)
    .filter((file) => typeof file === 'string' && file.length > 0)
  if (rootFiles.length === REQUIRED_ROOTS.length && new Set(rootFiles).size !== rootFiles.length) {
    errors.push('五个根组件的输出文件必须互异')
  }

  const countedFiles = new Set()
  let bootstrapBytes = 0
  for (const key of staticClosure) {
    const item = manifest[key]
    if (!item || typeof item.file !== 'string' || !item.file.endsWith('.js')) continue
    if (countedFiles.has(item.file)) continue
    countedFiles.add(item.file)
    bootstrapBytes += fileSize(outDir, item.file, errors)
  }
  if (bootstrapBytes > maxBootstrapBytes) {
    errors.push(`renderer 公共启动闭包 ${bootstrapBytes} 字节，超过 ${maxBootstrapBytes} 字节预算`)
  }

  const roots = {}
  for (const [rootName, { key }] of rootEntries) {
    const closure = collectStaticClosure(manifest, key, errors)
    for (const commonKey of staticClosure) closure.add(commonKey)
    const sizes = closureSizes(outDir, manifest, closure, errors)
    roots[rootName] = sizes
    const budget = rootBudgets[rootName]
    if (budget?.js !== undefined && sizes.js > budget.js) {
      errors.push(`${rootName} 完整静态 JS 闭包 ${sizes.js} 字节，超过 ${budget.js} 字节预算`)
    }
    if (budget?.css !== undefined && sizes.css > budget.css) {
      errors.push(`${rootName} 完整静态 CSS 闭包 ${sizes.css} 字节，超过 ${budget.css} 字节预算`)
    }
  }

  return { errors, bootstrapBytes, roots }
}

function main() {
  const result = checkRendererBundles()
  if (result.errors.length > 0) {
    for (const error of result.errors) console.error(`[renderer-bundles] ${error}`)
    process.exitCode = 1
    return
  }
  console.log(`[renderer-bundles] 五入口检查通过，公共启动闭包 ${result.bootstrapBytes} 字节`)
  for (const rootName of REQUIRED_ROOTS) {
    const sizes = result.roots[rootName]
    console.log(`[renderer-bundles] ${rootName} 完整静态闭包 JS ${sizes.js} 字节 / CSS ${sizes.css} 字节`)
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main()

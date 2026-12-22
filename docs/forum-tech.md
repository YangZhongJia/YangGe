# 公司内网论坛（技术方案）

> **简体中文** · [English](en/forum-tech.md)

> 状态：**待批准**。需求见 [论坛需求](forum.md)。本文覆盖实施路径、数据模型、协议与验证。
> 拟用决议编号：#329。

## 1. 结论先行

**不采用 NodeBB、Discourse、Flarum、liteBB 等第三方论坛运行时。**

不是偏好自己写，而是架构不匹配：

| 现有方案假设 | 阳鸽假设 |
|---|---|
| 常驻 Web 服务 | 无服务器；节点随时上下线 |
| 账号、密码、会话 | 只有节点身份；无注册 |
| 服务器权威数据 | 数据在各节点；最终一致 |
| 浏览器访问 | 带自有设计体系的 Electron 渲染层 |

在 Electron 里嵌入 Express + Web 前端，会把「无服务器」产品变成「自带隐藏服务器」，继而需要端口处理、进程守护、账号、CSRF、反向代理等；省下几千行 CRUD，却引入了与产品前提矛盾的运行时不变量。

**采用薄论坛层**：复用现有 SQLite、FTS5、可靠消息、文件通道、能力位、Markdown 渲染器与 ffmpeg。新增代码为数据表、一个同步服务和一个页面。

## 2. 复用清单

| 能力 | 现有位置 | 论坛中的用法 |
|---|---|---|
| SQLite 与迁移 | `src/main/store/db.ts`、`migrations.ts` | 追加迁移 v25 |
| 中文全文搜索 | `src/main/store/fts.ts` | 新增 `forum_fts`，沿用同一分词 |
| 带 ACK 重试的可靠消息 | `src/main/net/messenger.ts` | 把 `forum` 加入可靠控制类型 |
| 入站白名单校验 | `src/main/net/codec.ts` | 增加 `case MSG_TYPES.forum` |
| 能力位 | `src/shared/protocol.ts` `CAPS` | 新增 `forum: 'frm1'` |
| 文件通道 | `src/main/services/files.ts` | `purpose: 'forum-media'` |
| 图片查看器 | `src/renderer/src/components/ImageViewer.vue` | 详情内缩放查看图片 |
| 安全 Markdown | `src/renderer/src/utils/pi-markdown.ts` | 复用转义与允许标签 |
| ffmpeg | `build/ffmpeg` | 封面帧与元数据剥离 |
| 头像哈希 | `src/main/services/avatar-store.ts` | 实名帖头像 |
| 节点身份 | `src/main/store/app-state.ts` | 作者身份与编辑授权 |

## 3. 分层与文件

```
src/shared/
  forum.ts                 # 类型、常量、入站校验、匿名代号派生
src/main/store/
  forum-migrations (in migrations.ts v25)
  forum-repo.ts            # 帖子/回复/附件/已读/隐藏/屏蔽 CRUD + FTS
src/main/services/
  forum.ts                 # 业务：发帖、回复、编辑、删除、可见性
  forum-sync.ts            # P2P：水位交换、批量、转发去重、媒体请求
src/main/
  index.ts                 # IPC 注册、能力位、生命周期
src/preload/index.ts       # 桥接
src/renderer/src/
  stores/forum.ts          # 只读投影与命令代理
  components/ForumPane.vue         # 标签壳：列表 + 详情
  components/forum/ForumList.vue
  components/forum/ForumPost.vue
  components/forum/ForumComposer.vue
  components/forum/ForumAttachments.vue
  components/forum/ForumIdentityPicker.vue
src/i18n/en.ts             # 英文文案
```

**边界**：`forum-sync.ts` 只负责收发与去重，不解释业务规则；`forum.ts` 持有本地数据与规则，从不接触 socket；渲染层只调 IPC，不直接读数据库。

## 4. 数据模型（迁移 v25）

```sql
CREATE TABLE forum_posts (
  id             TEXT PRIMARY KEY CHECK(length(id) BETWEEN 1 AND 64),
  board          TEXT NOT NULL CHECK(board IN ('general','tech','notice','help','chat')),
  title          TEXT NOT NULL CHECK(length(title) BETWEEN 1 AND 120),
  body           TEXT NOT NULL CHECK(length(body) <= 20000),
  author_node_id TEXT NOT NULL CHECK(length(author_node_id) BETWEEN 1 AND 64),
  identity       TEXT NOT NULL CHECK(identity IN ('real','alias','anon')),
  display_name   TEXT NOT NULL CHECK(length(display_name) BETWEEN 1 AND 40),
  anon_handle    TEXT,
  alias_id       TEXT,
  revision       INTEGER NOT NULL DEFAULT 1 CHECK(revision >= 1),
  created_ts     INTEGER NOT NULL,
  updated_ts     INTEGER NOT NULL,
  deleted        INTEGER NOT NULL DEFAULT 0 CHECK(deleted IN (0,1)),
  sync_state     TEXT NOT NULL DEFAULT 'pending' CHECK(sync_state IN ('pending','synced')),
  CHECK((identity = 'anon') = (anon_handle IS NOT NULL)),
  CHECK((identity = 'alias') = (alias_id IS NOT NULL))
);
CREATE INDEX idx_forum_posts_board ON forum_posts(deleted, board, updated_ts DESC);
CREATE INDEX idx_forum_posts_author ON forum_posts(author_node_id, created_ts DESC);

CREATE TABLE forum_replies (
  id             TEXT PRIMARY KEY CHECK(length(id) BETWEEN 1 AND 64),
  post_id        TEXT NOT NULL REFERENCES forum_posts(id) ON DELETE CASCADE,
  body           TEXT NOT NULL CHECK(length(body) <= 20000),
  author_node_id TEXT NOT NULL,
  identity       TEXT NOT NULL CHECK(identity IN ('real','alias','anon')),
  display_name   TEXT NOT NULL,
  anon_handle    TEXT,
  alias_id       TEXT,
  reply_to_seq   INTEGER,
  revision       INTEGER NOT NULL DEFAULT 1,
  created_ts     INTEGER NOT NULL,
  updated_ts     INTEGER NOT NULL,
  deleted        INTEGER NOT NULL DEFAULT 0,
  sync_state     TEXT NOT NULL DEFAULT 'pending'
);
CREATE INDEX idx_forum_replies_post ON forum_replies(post_id, created_ts);

CREATE TABLE forum_attachments (
  id          TEXT PRIMARY KEY CHECK(length(id) BETWEEN 1 AND 64),
  post_id     TEXT REFERENCES forum_posts(id) ON DELETE CASCADE,
  reply_id    TEXT REFERENCES forum_replies(id) ON DELETE CASCADE,
  kind        TEXT NOT NULL CHECK(kind IN ('image','video')),
  name        TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 200),
  mime        TEXT NOT NULL,
  size        INTEGER NOT NULL CHECK(size > 0),
  width       INTEGER,
  height      INTEGER,
  duration_ms INTEGER,
  sha256      TEXT NOT NULL CHECK(length(sha256) = 64),
  local_path  TEXT,
  cache_state TEXT NOT NULL DEFAULT 'missing' CHECK(cache_state IN ('missing','fetching','ready','failed')),
  created_ts  INTEGER NOT NULL,
  CHECK((post_id IS NULL) <> (reply_id IS NULL))
);
CREATE INDEX idx_forum_attachments_post ON forum_attachments(post_id);
CREATE INDEX idx_forum_attachments_reply ON forum_attachments(reply_id);

CREATE TABLE forum_reads (
  post_id    TEXT PRIMARY KEY,
  read_ts    INTEGER NOT NULL,
  last_seq   INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE forum_hidden (
  post_id    TEXT PRIMARY KEY,
  created_ts INTEGER NOT NULL
);

CREATE TABLE forum_blocks (
  author_key TEXT PRIMARY KEY,   -- real: node:<id>; alias: alias:<id>
  created_ts INTEGER NOT NULL
);

CREATE TABLE forum_sync_peers (
  peer_id       TEXT PRIMARY KEY,
  last_sync_ts  INTEGER NOT NULL DEFAULT 0,
  last_ok_ts    INTEGER
);

CREATE VIRTUAL TABLE forum_fts USING fts5(
  post_id UNINDEXED,
  title,
  body,
  replies
);

CREATE TABLE forum_reactions (
  target_kind   TEXT NOT NULL CHECK(target_kind IN ('post','reply')),
  target_id     TEXT NOT NULL,
  emoji         TEXT NOT NULL CHECK(length(emoji) BETWEEN 1 AND 16),
  actor_node_id TEXT NOT NULL,
  actor_key     TEXT NOT NULL,
  identity      TEXT NOT NULL CHECK(identity IN ('real','alias','anon')),
  display_name  TEXT NOT NULL,
  created_ts    INTEGER NOT NULL,
  updated_ts    INTEGER NOT NULL,
  PRIMARY KEY (target_kind, target_id, actor_node_id)
);
CREATE INDEX idx_forum_reactions_target ON forum_reactions(target_kind, target_id);

CREATE TABLE forum_meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
```

要点：

- **删除即墓碑**：`deleted=1` 保留行，没收到过删除的对端无法把内容「复活」。
- **同步水位**用 `updated_ts`，同值以 `id` 作为次序；本地 `seq` 跨节点无意义。
- **FTS 维护**在 `forum-repo` 内完成：发帖、回复、编辑、删除都重建该帖的单行 FTS，避免每个回复增长一行。
- **附件不存 blob**：只存路径与哈希；接收方按需缓存到 `userData/forum-media/<sha256>`。

## 5. 协议

### 5.1 消息

新增 `MSG_TYPES.forum = 'forum'` 并加入可靠控制类型，自动获得 ACK、重传、TCP 回退与离线队列。

```ts
export type ForumPayload =
  | { op: 'hello'; caps: string[]; watermark: number }
  | { op: 'pull'; since: number; limit: number }
  | { op: 'batch'; posts: ForumPostWire[]; replies: ForumReplyWire[]; attachments: ForumAttachmentWire[]; cursor: number; more: boolean }
  | { op: 'upsert'; post?: ForumPostWire; reply?: ForumReplyWire }
  | { op: 'tombstone'; kind: 'post' | 'reply'; id: string; revision: number; updatedAt: number }
  | { op: 'media-request'; attachmentId: string }
  | { op: 'media-answer'; attachmentId: string; accepted: boolean }
  | { op: 'react'; targetKind: 'post' | 'reply'; targetId: string; emoji: string | null; actor: ForumActorWire; updatedAt: number }
```

- 每批上限 200；正文超过 8KB 的帖子单独发送，避免超出 TCP 控制帧。
- `media-request` 只做请求；字节走现有 `fileCtl`（`purpose: 'forum-media'`），`transferId` 与 `attachmentId` 一一对应。
- 入站校验位于 `src/shared/forum.ts`：字段白名单、长度、枚举、单调 `revision`、ID 格式、哈希格式；出现未知字段整条拒绝。

### 5.2 同步时序

```
A online ── hello{watermark} ──▶ B
A ◀── batch{posts..., more:true} ── B
A ── pull{since} ──▶ B          # A pushes what B lacks
B ◀── batch ── A
```

规则：

1. 只有对端 `caps` 含 `frm1` 才发送 `hello`。
2. 收到 `batch` 按 `(id, revision)` 合并：更大 revision 胜出，相同忽略，更小拒绝。
3. 合并后把 `upsert` 转发给除来源外的其它在线 `frm1` 节点，最多 3 跳（`hops` 默认 0）。
4. 每 5 分钟或有新内容时向在线对端推增量；不轮询全网。
5. 重连时从 `max(local updated_ts) - 10min` 拉一次 `pull`，依赖幂等去重。

### 5.3 匿名与别名实现

| 模式 | 存储 | 广播 | UI |
|---|---|---|---|
| 实名 | `author_node_id` + 当前昵称 | 节点 ID + 昵称 | 昵称 + 头像 |
| 别名 | `author_node_id` + `alias_id` + 别名 | 节点 ID + 别名 | 别名，无头像 |
| 匿名 | `author_node_id` + 每帖 `anon_handle` | 节点 ID + 代号 | 「匿名同事 · 7C1D」 |

`anon_handle` 派生：

```ts
handle = hmacSha256(nodeSecret, `forum-anon:${postId}`).slice(0, 4).toUpperCase()
```

- 楼主回复复用同一代号；不同帖之间除非持有 `nodeSecret` 否则不可关联。
- **传输层仍携带 `from: nodeId`**（Envelope 必填字段），因此匿名是**展示级**而非密码学匿名。
- 编辑/删除授权：接收方要求 `payload.author_node_id === env.from` 且 `revision` 递增，否则丢弃；匿名帖无法被他人冒名或篡改。
- 元数据剥离：匿名与别名图片上传前去掉 EXIF、GPS、XMP；视频去掉容器元数据；实名帖保持原样。

### 5.3.1 点赞与回应

- 表情为固定枚举 `FORUM_EMOJI`，`like` 即 👍；不支持自定义字符，避免字体/编码差异与注入。
- 每个 `(target_kind, target_id, actor_node_id)` 一行；改 `emoji` 覆盖，`emoji=null` 删除。
- 同步只发送「我这一行」，绝不发送聚合计数；各节点本地聚合，天然幂等且不受重复广播放大。
- 匿名与别名回应复用发帖时的身份选择；匿名仍带节点 ID 用于去重与鉴权，界面只显示「匿名同事」。
- 计数使用 `idx_forum_reactions_target`；详情页一次 `GROUP BY emoji` 取回，避免 N+1。
- 删除帖子或回复按 `target_id` 级联；不设单独墓碑。

### 5.4 能力与兼容

```ts
CAPS.forum = 'frm1'
```

- 旧客户端不识别 `forum`：codec 白名单拒绝、messenger 不 ACK、业务层不可见。
- 仅在 `caps` 含 `frm1` 时发送，旧客户端完全不受影响。
- 不升协议版本；新增消息类型向后兼容。
- `FileCtlOffer.purpose` 增加 `'forum-media'`；旧客户端会把未知 purpose 当普通文件或拒绝但不崩溃，为免混淆只对 `frm1` 对端使用。

## 6. 主进程实现

### 6.1 服务接口

```ts
export class ForumService {
  list(input: { board?: Board; sort: 'latest' | 'active' | 'mine'; cursor?: string; limit: number }): ForumListView
  get(postId: string): ForumPostView | null
  create(input: ForumCreateInput): ForumPostView
  reply(postId: string, input: ForumReplyInput): ForumReplyView
  edit(kind: 'post' | 'reply', id: string, patch: { title?: string; body: string }): ForumPostView | ForumReplyView
  remove(kind: 'post' | 'reply', id: string): void
  hide(postId: string, hidden: boolean): void
  block(authorKey: string, blocked: boolean): void
  markRead(postId: string): void
  search(query: string, limit: number): ForumSearchHit[]
  unreadCount(): number
  attachMedia(attachmentId: string): Promise<{ ok: boolean; error?: string }>
}
```

`ForumSyncService` 接收 `messenger`、`registry`、`repo`、`files`；订阅 `messenger.on('incoming')` 处理 `forum` 载荷，订阅 `registry.on('online')` 触发增量同步。

### 6.2 媒体流程

```
Author posts with attachments
  → files stored in userData/forum-media/<sha256>
  → broadcast upsert (attachment metadata only, no bytes)
Reader opens the detail view
  → cache_state=missing, placeholder shown
  → click to load → forum-sync sends media-request
  → author replies media-answer{accepted:true} and starts fileCtl offer(purpose=forum-media)
  → reader stores the file, verifies sha256, cache_state=ready
  → renderer refreshes on forum:attachment
```

失败与离线：`media-answer{accepted:false}` 或 15 秒无响应标记 `failed`，界面提示「重试 / 作者可能离线」。

### 6.3 性能

- 列表查询走 `idx_forum_posts_board`，只取 `id,title,board,identity,display_name,reply_count,updated_ts`；`reply_count` 作为触发器维护的冗余列（读多写少）。
- 详情页用三次查询加载帖子、回复（每页 50）与附件元数据，绝不 N+1。
- 搜索使用 `forum_fts MATCH ?` 与 `snippet()`，最多返回 20 条。
- 渲染层使用分页或 `v-memo`；附件懒加载。
- 同步以 `setImmediate` 分批执行，每 50ms 让出事件循环，避免阻塞 IPC。

## 7. 渲染层

- 入口：在 `App.vue` 的 `Tab` 联合类型加入 `'forum'`，在通讯录后插入侧栏按钮，并渲染 `v-else-if="tab === 'forum'"`。
- 布局复用现有 `aside.list` 与 `main.content`：左侧列表、右侧详情，不开新窗口。
- 详情复用 `PiMarkdown`（已转义 HTML）与 `PiCodeBlock` 渲染代码。
- 图片复用 `ImageViewer`；视频使用原生 `<video controls preload="metadata">` 与 ffmpeg 生成的封面帧。
- 署名选择器为三选一单选框加别名输入；匿名模式显示只读代号预览。
- 未读数经 `IpcEvents.forumUnread` 推送；侧栏角标复用 `.rail-badge`。

## 8. 测试计划

| 层 | 用例 |
|---|---|
| `src/shared/forum.test.ts` | 载荷白名单：未知字段、超长标题、非法板块、revision<1、匿名缺代号、别名缺 alias ID 均拒绝；`anon_handle` 同帖稳定、跨帖不同 |
| `src/main/store/forum-repo.test.ts` | 迁移可重复；CRUD；墓碑不复活；FTS 中文命中；游标分页无缺口无重复；回应替换/删除与聚合 |
| `src/main/services/forum.test.ts` | 发帖/回复/编辑/删除；作者授权；隐藏与屏蔽仅本地；未读计算 |
| `src/main/services/forum-sync.test.ts` | 两节点批量合并幂等；revision 冲突取大；3 跳转发；旧版无 ACK 不破坏同步；离线队列；重复回应广播不重复计数 |
| `src/main/net/codec.test.ts` | `forum` 进入可靠白名单；非法载荷拒绝 |
| 手动 | 两台机器：图文/视频帖、作者离线、离线发帖、旧版共存、缩放窗口、锁定/解锁 |

## 9. 阶段

| 阶段 | 内容 | 估算 |
|---|---|---|
| P1 | 迁移 v25、repo、FTS、IPC、列表/详情/发帖/回复、三种署名、图片、隐藏 | 2–3 天 |
| P2 | `forum` 消息、能力位、增量同步、转发去重、视频、懒加载附件、未读、点赞与回应 | 3–4 天 |
| P3 | 作者屏蔽、系统通知、证据导出、缓存上限与 LRU、性能打磨 | 1–2 天 |

## 10. 风险与取舍

| 风险 | 处理 |
|---|---|
| 把匿名当强匿名 | 传输必须带节点 ID；界面常驻提示；文档写明「展示级匿名」 |
| 无服务器意味着无治理 | 仅本地隐藏与屏蔽；不做举报或全局删除，避免虚假处置感 |
| 转发风暴 | 3 跳上限、`(id, revision)` 去重、每节点每 10 秒最多接受 20 条 |
| 大视频占磁盘 | 2GB 缓存上限、LRU 淘汰、设置页查看/清理 |
| 时钟偏移 | 展示用作者时间；排序用 `updated_ts` + `id`；拒绝超前 5 分钟的时戳 |
| 迁移风险 | 只追加 v25，不修改历史迁移；启动检查 `user_version`；失败回滚 |

## 11. 实施状态（2026-11-26）

已按设计交付；与设计的差异记录为事实：

| 项 | 状态 |
|---|---|
| 迁移 v25：帖子、回复、附件、回应、已读、隐藏、屏蔽 | 已完成 |
| 标题 + 正文 + 回复的中文 FTS | 已完成；摘要直接切片原文，避免逐字切分泄漏空格 |
| 发帖、回复、编辑、墓碑删除 | 已完成 |
| 实名 / 别名 / 匿名（HMAC 代号，同帖稳定） | 已完成 |
| 点赞与 8 种固定表情，每人每目标一个 | 已完成，跨节点收敛 |
| 图片/视频附件、按需拉取、`forum-media://` 播放 | 已完成；CSP 允许 `forum-media:` |
| `forum` 可靠消息、`frm1` 能力、3 跳转发、限流 | 已完成 |
| 离线发帖与补齐 | 已完成（双节点验证） |
| 搜索、未读角标、隐藏、屏蔽 | 已完成 |
| 入口 | 通讯录与 AI 编程之间的「小树林论坛」 |

未做 / 已知限制：

- 未实现全局管理员删除（Q2 维持原决定）。
- 视频需先下载再本地播放，没有流式播放。
- 匿名仍为展示级；传输层 `from` 始终携带节点 ID。
- 媒体请求 15 秒超时标记失败，需要手动重试。

## 12. 明确不在范围

- 不做服务端渲染与 Web 论坛。
- 不做账号、密码或 SSO。
- 不做嵌套盖楼、投票、声望或等级；点赞与固定表情在范围内（§5.3.1）。
- 不做跨网段或公网中继。
- 不承诺强匿名；强匿名需要可信中继，属于另一个项目。

## 12. 确认清单

实施前确认：

1. 接受「匿名 = 展示级匿名」、不做密码学匿名？（Q1）
2. v1 不做全局管理员删除？（Q2）
3. 五个固定板块？（Q3）
4. 100MB 视频、先下载后播放？（Q4）
5. 只保留 `revision` 与「已编辑」标记，不保留编辑历史？（Q5）
6. 点赞与回应：**已确认**，8 种固定表情，每人每目标一个。（Q6）
7. 不做「仅本部门可见」？（Q7）
8. 入口名称：**已确认「小树林论坛」（Grove Forum）**。（Q8）

确认后按 P1 → P2 → P3 实施，每个阶段结束运行 `npm test` 并做双机手动验收。

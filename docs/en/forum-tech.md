# Intranet forum (technical design)

> [简体中文](../forum-tech.md) · **English**

> Status: **pending approval**. Requirements are in [Forum requirements](forum.md). This document covers the implementation path, data model, protocol, and verification.
> Proposed decision number: #329.

## 1. Conclusion first

**Do not adopt a third-party forum runtime such as NodeBB, Discourse, Flarum, or liteBB.**

Not out of a preference for writing everything ourselves, but because the architectures do not match:

| Existing solutions assume | YangGe assumes |
|---|---|
| A resident web service | No server; peers come and go |
| Accounts, passwords, sessions | Only node identity; no registration |
| Server-authoritative data | Data lives on each node; eventual consistency |
| Browser access | An Electron renderer with its own design system |

Embedding Express plus a web frontend inside Electron turns a "serverless" product into "a hidden server bundled with the app", and then demands port handling, process supervision, accounts, CSRF, and reverse-proxy care. The saving is a few thousand CRUD lines; the cost is a runtime that contradicts the product premise.

**Adopt a thin forum layer**: reuse the existing SQLite, FTS5, reliable messages, file channel, capability flags, Markdown renderer, and ffmpeg. New code is tables, one sync service, and one page.

## 2. Reuse inventory

| Capability | Existing location | Use in the forum |
|---|---|---|
| SQLite and migrations | `src/main/store/db.ts`, `migrations.ts` | Append migration v25 |
| Chinese full-text search | `src/main/store/fts.ts` | Add `forum_fts` with the same tokenization |
| Reliable messages with ACK retry | `src/main/net/messenger.ts` | Add `forum` to the reliable control types |
| Inbound whitelist validation | `src/main/net/codec.ts` | Add `case MSG_TYPES.forum` |
| Capability flags | `src/shared/protocol.ts` `CAPS` | Add `forum: 'frm1'` |
| File channel | `src/main/services/files.ts` | `purpose: 'forum-media'` |
| Image viewer | `src/renderer/src/components/ImageViewer.vue` | Zoom images in the detail view |
| Safe Markdown | `src/renderer/src/utils/pi-markdown.ts` | Reuse escaping and allowed tags |
| ffmpeg | `build/ffmpeg` | Poster frames and metadata stripping |
| Avatar hashing | `src/main/services/avatar-store.ts` | Avatars on real-name posts |
| Node identity | `src/main/store/app-state.ts` | Author identity and edit authorization |

## 3. Layers and files

```
src/shared/
  forum.ts                 # types, constants, inbound validation, anonymous handle derivation
src/main/store/
  forum-migrations (in migrations.ts v25)
  forum-repo.ts            # posts/replies/attachments/read/hidden/blocks CRUD + FTS
src/main/services/
  forum.ts                 # business: create, reply, edit, delete, visibility
  forum-sync.ts            # P2P: watermark exchange, batches, forward dedupe, media requests
src/main/
  index.ts                 # IPC registration, capability, lifecycle
src/preload/index.ts       # bridge
src/renderer/src/
  stores/forum.ts          # read-only projection plus command proxy
  components/ForumPane.vue         # tab shell: list + detail
  components/forum/ForumList.vue
  components/forum/ForumPost.vue
  components/forum/ForumComposer.vue
  components/forum/ForumAttachments.vue
  components/forum/ForumIdentityPicker.vue
src/i18n/en.ts             # English strings
```

**Boundaries**: `forum-sync.ts` only sends, receives, and deduplicates; it does not interpret business rules. `forum.ts` owns local data and rules and never touches sockets. The renderer only calls IPC and never reads the database directly.

## 4. Data model (migration v25)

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

Key points:

- **Deletion is a tombstone**: `deleted=1` keeps the row so a peer that never saw the delete cannot resurrect it.
- **Sync watermark** uses `updated_ts`, with `id` as a tiebreaker; local `seq` is meaningless across nodes.
- **FTS maintenance** happens inside `forum-repo`: create, reply, edit, and delete rebuild that post's single FTS row, avoiding row growth per reply.
- **Attachments are not blobs**: only path and hash are stored; receivers cache under `userData/forum-media/<sha256>` on demand.

## 5. Protocol

### 5.1 Messages

Add `MSG_TYPES.forum = 'forum'` and include it in the reliable control types, which grants ACK, retransmission, TCP fallback, and offline queueing for free.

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

- Batch cap is 200; posts whose body exceeds 8KB are sent alone to stay comfortably within TCP control frames.
- `media-request` only asks; the bytes flow through the existing `fileCtl` with `purpose: 'forum-media'` and a `transferId` mapped one-to-one with `attachmentId`.
- Inbound validation lives in `src/shared/forum.ts`: field whitelist, length, enum, monotonic `revision`, ID format, hash format; any unknown field rejects the whole item.

### 5.2 Sync sequence

```
A online ── hello{watermark} ──▶ B
A ◀── batch{posts..., more:true} ── B
A ── pull{since} ──▶ B          # A pushes what B lacks
B ◀── batch ── A
```

Rules:

1. Send `hello` only when the peer's `caps` contains `frm1`.
2. On `batch`, merge per `(id, revision)`: a larger revision wins, an equal revision is ignored, a smaller one is rejected.
3. After merging, forward `upsert` to other online `frm1` peers except the source, at most 3 hops (`hops`, default 0).
4. Push deltas to online peers every 5 minutes or when new content appears; never poll the whole network.
5. A reconnect triggers one `pull` from `max(local updated_ts) - 10min`, relying on idempotent dedupe.

### 5.3 Anonymous and alias implementation

| Mode | Stored | Broadcast | UI |
|---|---|---|---|
| Real | `author_node_id` + current nickname | Node ID + nickname | Nickname + avatar |
| Alias | `author_node_id` + `alias_id` + alias | Node ID + alias | Alias, no avatar |
| Anonymous | `author_node_id` + per-post `anon_handle` | Node ID + handle | "Anonymous colleague · 7C1D" |

`anon_handle` derivation:

```ts
handle = hmacSha256(nodeSecret, `forum-anon:${postId}`).slice(0, 4).toUpperCase()
```

- Replies by the original poster reuse the same handle; different posts are unlinkable unless the peer holds `nodeSecret`.
- **The transport still carries `from: nodeId`**, a required Envelope field. Anonymity is therefore **display-level**, not cryptographic.
- Edit and delete authorization: the receiver requires `payload.author_node_id === env.from` and an increasing `revision`; otherwise it drops the update. Anonymous posts cannot be impersonated or edited by others.
- Metadata stripping: anonymous and alias images lose EXIF, GPS, and XMP before upload; videos lose container metadata. Real-name posts are untouched.

### 5.3.1 Likes and reactions

- Emoji is a fixed enum `FORUM_EMOJI`; `like` is 👍. No custom characters, avoiding font/encoding differences and injection.
- One row per `(target_kind, target_id, actor_node_id)`; changing `emoji` overwrites, `emoji=null` deletes.
- Sync sends only "my row", never aggregate counts; each node aggregates locally, making it naturally idempotent and immune to count inflation from duplicate broadcasts.
- Anonymous and alias reactions reuse the identity chosen for the post; anonymous still carries the node ID for dedupe and authorization, while the UI only shows "Anonymous colleague".
- Counts use `idx_forum_reactions_target`; the detail view fetches them in one `GROUP BY emoji`, never N+1.
- Deleting a post or reply cascades by `target_id`; no separate tombstones.

### 5.4 Capability and compatibility

```ts
CAPS.forum = 'frm1'
```

- Older clients do not recognize `forum`: the codec whitelist rejects it, `messenger` never ACKs, and the business layer never sees it.
- Send only when `caps` contains `frm1`; older clients are entirely unaffected.
- No protocol version bump; a new message type is backward compatible.
- `FileCtlOffer.purpose` gains `'forum-media'`; an older client treats an unknown purpose as a normal file or rejects it without crashing, but to avoid confusion it is only used with `frm1` peers.

## 6. Main-process implementation

### 6.1 Service interface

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

`ForumSyncService` receives `messenger`, `registry`, `repo`, and `files`; it subscribes to `messenger.on('incoming')` for `forum` payloads and `registry.on('online')` for incremental sync.

### 6.2 Media flow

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

Failure and offline: `media-answer{accepted:false}` or no response within 15 seconds marks `failed`, and the UI offers "retry / author may be offline".

### 6.3 Performance

- List queries use `idx_forum_posts_board` and select only `id,title,board,identity,display_name,reply_count,updated_ts`; keep `reply_count` as a redundant column maintained by triggers (read-heavy, write-light).
- The detail view loads post, replies (50 per page), and attachment metadata in three queries, never N+1.
- Search uses `forum_fts MATCH ?` with `snippet()`, capped at 20 hits.
- The renderer uses pagination or `v-memo`; attachments load lazily.
- Sync runs in `setImmediate` batches and yields after 50ms to avoid blocking IPC.

## 7. Renderer

- Entry: add `'forum'` to the `Tab` union in `App.vue`, insert a rail button after Contacts, and render `v-else-if="tab === 'forum'"`.
- Layout reuses the existing `aside.list` plus `main.content`: list on the left, detail on the right, no new window.
- Detail reuses the renderer from `PiMarkdown` (already escapes HTML) and `PiCodeBlock` for code.
- Images reuse `ImageViewer`; video uses native `<video controls preload="metadata">` with the attachment poster from ffmpeg.
- The identity picker is a three-way radio plus an alias input; anonymous mode shows a read-only handle preview.
- Unread counts arrive through `IpcEvents.forumUnread`; the rail badge reuses `.rail-badge`.

## 8. Test plan

| Layer | Cases |
|---|---|
| `src/shared/forum.test.ts` | Payload whitelist: unknown fields, over-long title, invalid board, revision<1, anonymous without handle, alias without alias ID are rejected; `anon_handle` is stable within a post and differs across posts |
| `src/main/store/forum-repo.test.ts` | Migration is repeatable; CRUD; tombstones never resurrect; FTS matches Chinese; cursor pagination has no gaps or duplicates; reaction replace/remove and aggregation |
| `src/main/services/forum.test.ts` | Create/reply/edit/delete; author authorization; hiding and blocking are local-only; unread computation |
| `src/main/services/forum-sync.test.ts` | Two-node batch merge is idempotent; revision conflicts take the larger; 3-hop forwarding; an old peer without ACK does not break sync; offline queueing; duplicate reaction broadcasts never double-count |
| `src/main/net/codec.test.ts` | `forum` joins the reliable whitelist; invalid payloads are rejected |
| Manual | Two machines: image and video posts, offline author, offline posting, old-version coexistence, window resize, lock/unlock |

## 9. Phasing

| Phase | Content | Estimate |
|---|---|---|
| P1 | Migration v25, repo, FTS, IPC, list/detail/compose/reply, three signing modes, images, hiding | 2–3 days |
| P2 | `forum` messages, capability, incremental sync, forward dedupe, video, lazy attachments, unread, likes and reactions | 3–4 days |
| P3 | Author blocking, system notifications, evidence export, cache cap and LRU, performance polish | 1–2 days |

## 10. Risks and tradeoffs

| Risk | Handling |
|---|---|
| Anonymity read as strong anonymity | Transport must carry the node ID; permanent UI note; docs state "display-level anonymity" |
| No server means no governance | Local hide and block only; no report or global delete, avoiding a false sense that something was handled |
| Forwarding storms | 3-hop cap, `(id, revision)` dedupe, at most 20 inbound items per node every 10 seconds |
| Large videos fill the disk | 2GB cache cap, LRU eviction, a settings view to inspect and clear |
| Clock drift | Author time for display; `updated_ts` plus `id` for ordering; reject timestamps more than 5 minutes in the future |
| Migration risk | Only append v25, never edit old migrations; check `user_version` at startup; roll back on failure |

## 11. Implementation status (2026-11-26)

Shipped as designed; differences are recorded as facts:

| Item | Status |
|---|---|
| Migration v25: posts, replies, attachments, reactions, reads, hidden, blocks | Done |
| Chinese FTS over title + body + replies | Done; excerpts slice the original body so per-character tokenization does not leak spaces |
| Create, reply, edit, tombstone delete | Done |
| Real / alias / anonymous (HMAC handle, stable per post) | Done |
| Likes plus eight fixed emoji, one per person per target | Done, converges across peers |
| Image/video attachments, fetch on demand, `forum-media://` streaming | Done; CSP allows `forum-media:` |
| `forum` reliable message, `frm1` capability, 3-hop forwarding, rate limit | Done |
| Offline posting and catch-up | Done (verified with two peers) |
| Search, unread badge, hide, block | Done |
| Entry | "Grove Forum" between Contacts and AI coding |

Not done / known limits:

- Global admin deletion is not implemented (Q2 keeps the original decision).
- Video plays only after a local download; no streaming.
- Anonymity remains display-level; the transport `from` always carries the node ID.
- A media request that times out after 15 seconds is marked failed and needs a manual retry.

## 12. Explicitly out of scope

- No server-side rendering and no web forum.
- No accounts, passwords, or SSO.
- No nested threads, votes, reputation, or levels; likes and a fixed emoji set are in scope (§5.3.1).
- No cross-subnet or public relay.
- No promise of strong anonymity; that requires a trusted relay and is a separate project.

## 12. Confirmation checklist

Before implementation, confirm:

1. Accept "anonymous = display-level anonymity" without cryptographic anonymity? (Q1)
2. No global admin deletion in v1? (Q2)
3. Five fixed boards? (Q3)
4. 100MB video, download before play? (Q4)
5. Keep only `revision` and the "edited" marker, no edit history? (Q5)
6. Likes and reactions: **confirmed**, eight fixed emoji, one per person per target. (Q6)
7. No "visible to my department only"? (Q7)
8. Entry name: **confirmed "小树林论坛" (Grove Forum)**. (Q8)

After confirmation, implement P1 → P2 → P3, running `npm test` and a two-machine manual acceptance at the end of each phase.

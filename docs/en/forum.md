# Intranet forum (requirements proposal)

> [简体中文](../forum.md) · **English**

> Status: **pending approval**. This document defines requirements and boundaries only. The implementation plan is in [Technical design](forum-tech.md).
> Proposed decision number: #329.

## 1. Background and goal

YangGe is already a LAN-only, serverless desktop tool built on peer discovery. Colleagues lack a place to discuss things publicly without adding contacts or creating a group: announcements, know-how, questions, and casual talk.

Goals:

- Post and reply on the company LAN, with images and video.
- Three signing modes: current nickname, temporary alias, anonymous.
- No new server, no new account, no Internet access.
- Posts remain readable offline; online nodes sync automatically.

## 2. Non-goals

- No public forum, no multi-tenant SaaS.
- No content moderation, AI review, or banned-word filtering.
- No complex permission model (moderators, section admins, reputation, levels).
- No separate mobile app; reuse the existing desktop client.
- No promise of strong anonymity (see §5.4 and §7).

## 3. Placement and entry

- A new **Grove Forum** entry in the left rail, between **Contacts** and **AI coding**.
- The forum is a tab inside the main window, not a separate window and not a chat conversation.
- Forum content is **not written into chat history**; chat search does not return it. The forum has its own search.

## 4. Roles and visibility

| Role | Capabilities |
|---|---|
| Local user | Create posts and replies, edit/delete own content, hide any post locally, block real/alias authors, search, mark read |
| Online colleague node | Receives and forwards posts and replies; participates only when the `frm1` capability is present |
| Offline colleague | Receives nothing until online, then catches up by incremental sync |
| Administrator (optional, pending) | If enabled, can hide a post globally and broadcast the action; off by default |

There is no "join" step: every discovered node on the same LAN can see forum content. **Whether a colleague sees it depends on being online or having synced before**; there is no server-side single view.

## 5. Requirements

### 5.1 Boards and list

- FR-FORUM-01 Fixed boards: General, Tech, Announcements, Help, Chat. No user-created boards in v1 (Q3).
- FR-FORUM-02 Sorting: Latest (default), Recently active, Mine, Replied by me.
- FR-FORUM-03 Each row shows title, excerpt, board, display name, reply count, last activity, unread dot.
- FR-FORUM-04 Filter by board; filter to unread only.
- FR-FORUM-05 Cursor pagination, 30 rows per page, load more on scroll.
- FR-FORUM-06 When new posts arrive while the user is at the top, insert them and show "N new posts"; never force-scroll.

### 5.2 Posts and replies

- FR-FORUM-07 Post fields: board, title (≤120 chars), body (Markdown, ≤20000 chars), attachments (§5.3), signing mode.
- FR-FORUM-08 Body supports paragraphs, headings, lists, quotes, code blocks, links, bold/italic. Rendering must escape HTML and forbid scripts.
- FR-FORUM-09 Replies are a flat list (no nested threads); a reply may reference "reply #N".
- FR-FORUM-10 Authors may edit their own post or reply; `revision` increments and the UI shows "edited".
- FR-FORUM-11 Authors may delete their own content; deletion is a tombstone that propagates and hides the content elsewhere.
- FR-FORUM-12 Reply counts and last-reply time update through sync.

### 5.3 Images and video

- FR-FORUM-13 Up to 9 attachments per post; image ≤8MB; video ≤100MB; total per post ≤120MB.
- FR-FORUM-14 Images: JPG/PNG/WebP/GIF; inline preview; click to open the existing image viewer.
- FR-FORUM-15 Video: MP4/WebM; show poster frame and duration; play locally after click.
- FR-FORUM-16 Attachments are **fetched on demand**: placeholder plus "load" action; cached locally afterwards.
- FR-FORUM-17 If the author is offline, attachments are unavailable with an explicit "author offline, try later" message — never a broken image.
- FR-FORUM-18 Anonymous and alias attachments strip metadata (EXIF/GPS) before upload; real-name posts keep the original file.
- FR-FORUM-19 Attachment transfer reuses the existing file channel: no new port, no Internet.

### 5.4 Signing modes

- FR-FORUM-20 Three modes, chosen per post, remembering the last choice:
  - **Real name**: current nickname and avatar.
  - **Alias**: a user-defined alias (for example "Wang from Product"), multiple aliases allowed; stable across posts.
  - **Anonymous**: shown as "Anonymous colleague · 3F2A"; a **fresh handle per post**, not linkable across posts; replies inside the same post reuse the handle so the original poster is recognizable.
- FR-FORUM-21 Anonymous posts show a placeholder graphic instead of an avatar.
- FR-FORUM-22 The UI must never show the real node ID, IP, or hostname for anonymous or alias posts.
- FR-FORUM-23 A permanent note beside the anonymous option: **"Anonymity applies to the interface only; it is not a guarantee against packet capture or administrators."**

### 5.5 Search and notifications

- FR-FORUM-24 Dedicated search over title, body, and replies using SQLite FTS5, with the existing character-based Chinese tokenization.
- FR-FORUM-25 Results show a matched snippet and the owning post; clicking opens the post with the match highlighted.
- FR-FORUM-26 Unread is computed from the local last-read time; the rail badge caps at 99+.
- FR-FORUM-27 Optional system notification when the main window is unfocused and the forum tab is inactive; can be turned off.

### 5.6 Local governance

- FR-FORUM-28 Any user can hide a post locally; this never syncs.
- FR-FORUM-29 Users can block an author by real name or alias. Anonymous posts have no stable identity, so they can only be hidden one by one.
- FR-FORUM-30 The block list is visible and editable in settings.
- FR-FORUM-31 v1 has no report or global deletion (no server; see Q2). Provide "copy post evidence" for offline handling.

### 5.7 Likes and emoji reactions

- FR-FORUM-36 Posts and replies support **likes** and **emoji reactions**; a like is the `like` reaction, not a separate store.
- FR-FORUM-37 Fixed set of eight: 👍 like, ❤️ love, 😂 funny, 😮 surprised, 😢 sad, 🎉 celebrate, 👀 watching, 🤔 thinking. No custom emoji in v1, avoiding image sync and review.
- FR-FORUM-38 Each user has at most one reaction per target per emoji; clicking again removes it. Choosing another emoji replaces the previous one rather than adding a second.
- FR-FORUM-39 The UI shows aggregated counts plus the reaction the local user picked; hovering lists who reacted (anonymous posts show "Anonymous colleague").
- FR-FORUM-40 Reactions sync with the post; offline reactions are stored locally and sent when back online.
- FR-FORUM-41 Reactions never create unread state or system notifications, avoiding noise.
- FR-FORUM-42 Deleting a post or reply invalidates its reactions; reactions have no tombstones of their own.

### 5.8 Offline and multiple devices

- FR-FORUM-32 Synced posts are readable offline; cached attachments remain viewable.
- FR-FORUM-33 Posts and replies can be created offline, stored locally as "pending", and broadcast when back online.
- FR-FORUM-34 Forum data is per machine under `userData`; reinstall or machine change does not migrate it.
- FR-FORUM-35 Older clients without `frm1` never receive forum messages and never see forum content; no errors, no unknown-message prompts.

## 6. Key flows

### 6.1 Creating a post

1. Click **New post** → dialog: board, title, body, attachments, signing mode.
2. Choosing anonymous immediately generates and previews a handle (for example "Anonymous colleague · 7C1D").
3. Attachments go to a local temp directory; anonymous and alias images have metadata stripped here.
4. Submit → write locally as `pending` → broadcast a `forum` message → mark `synced`.
5. With no online peers the post stays `pending` and is sent on the next online event.

### 6.2 Reading and replying

1. Open a post from the list → body, attachments, replies.
2. Uncached attachments show a placeholder; clicking requests them from the author with visible progress.
3. The reply box sits at the bottom of the detail view and supports Markdown and attachments.

### 6.3 Sync

1. A node comes online with `frm1` → both sides exchange their content watermark.
2. The peer returns posts, replies, edits, and tombstones newer than the watermark in batches (≤200).
3. After merging, forward to other online `frm1` peers except the source, with at most 3 hops and ID-based deduplication.
4. Opening a detail view that references missing posts triggers a targeted pull.

## 7. Non-functional requirements

| Area | Requirement |
|---|---|
| Capacity | 50 nodes, 20k posts, 50k replies, 9 attachments per post; local DB ≤500MB excluding video cache |
| Performance | List first paint ≤300ms; search ≤400ms; local insert ≤100ms |
| Sync | Batch ≤200; full 20k-post catch-up ≤60s on gigabit LAN; never blocks chat or transfers |
| Stability | Any node crash does not affect others; duplicate and out-of-order messages are idempotent |
| Security | Inbound field whitelist; HTML fully escaped; attachment paths confined to `userData/forum-media`; per-node rate limit |
| Privacy | Interface-level anonymity; metadata stripping; logs never contain post bodies or the anonymity mapping |
| Compatibility | Isolated by the `frm1` capability; zero impact on older clients; no protocol version bump |

## 8. Acceptance

1. A posts under a real name; online B receives it and opens it; after A goes offline, B still reads the synced body.
2. A posts anonymously; B sees "Anonymous colleague · XXXX" and cannot see A's nickname in the UI or DB; a packet capture still shows A's node ID (per §5.4).
3. A posts with an alias; B sees the alias, identical across two posts from the same alias.
4. A posts 3 images and 1 video; B loads only the poster first and fetches media on click; offline author yields a clear message.
5. A edits a post; B receives the new revision and sees "edited"; A deletes it and B stops showing it.
6. Offline post → online later → B receives it; repeated broadcasts never duplicate it.
7. An older client shows no error, no popup, and is unaffected in chat.
8. Searching a Chinese keyword matches titles, bodies, and replies.
9. A likes B's post; B sees the count increase by one; liking again removes it; switching to 😂 decreases 👍 and increases 😂.
10. An anonymous colleague's reaction shows as "Anonymous colleague" without exposing the nickname.
11. Hiding a post affects only the local machine and survives restart.
12. Switching tabs, resizing the window, and locking/unlocking never lose a draft.

## 9. Phasing

| Phase | Content | Estimate |
|---|---|---|
| P1 | Local forum: boards, posts, replies, three signing modes, images, Markdown, search, hiding | 2–3 days |
| P2 | P2P sync: capability, incremental sync, forward dedupe, video, lazy attachments, unread, likes and reactions | 3–4 days |
| P3 | Governance and polish: author blocking, optional admin, notifications, evidence export, performance | 1–2 days |

## 10. Open decisions

| ID | Question | Recommendation |
|---|---|---|
| Q1 | Is "interface anonymity, technically traceable to a node" acceptable? | Yes. True anonymity needs a relay, which adds a trusted third party; evaluate later |
| Q2 | Is a global admin delete needed? | Not in v1; local hiding only. If needed, add a designated admin node and trust list |
| Q3 | Five fixed boards, or user-created boards? | Fixed in v1 to avoid sync conflicts |
| Q4 | Is a 100MB video cap right? Streaming playback? | 100MB; download then play to avoid streaming complexity |
| Q5 | Keep edit history? | Keep only `revision` and the "edited" marker |
| Q6 | Likes or emoji reactions? | **Confirmed: yes.** Posts and replies support likes and a fixed emoji set; one reaction per person per target per emoji, counts aggregated locally |
| Q7 | "Visible to my department only"? | No. Without a server it cannot be enforced and creates false safety |
| Q8 | Name it "Forum" or "Colleagues' circle"? | **Confirmed: "小树林论坛" (Grove Forum)** |

## 11. Survey of existing solutions

Conclusion: **do not adopt a third-party forum runtime**; borrow only data models and interaction ideas. Every mainstream open-source forum assumes a central server, a web frontend, and accounts, while this product assumes no server, no accounts, and pure P2P.

| Option | Stack | License | Why not adopted |
|---|---|---|---|
| [NodeBB](https://github.com/NodeBB/NodeBB) | Node + MongoDB/Redis/Postgres | GPL-3.0 | Requires a resident service and database with its own accounts/SSO; embedding means shipping a web server |
| [Discourse](https://github.com/discourse/discourse) | Ruby + Postgres + Redis + Sidekiq | GPL-2.0 | Heavy footprint (community reports around 2GB RAM) and operational cost conflict with the product premise |
| [Flarum](https://github.com/flarum/flarum) | PHP + MySQL | MIT | Needs PHP-FPM and a database; cannot ship inside Electron |
| [liteBB](https://github.com/aktsbot/litebb) | Node + Express + Sequelize + SQLite, SSR | GPL-3.0 | Closest stack, but a standalone web site with its own users/sessions/migrations; no P2P or desktop UI, so adaptation costs more than a thin layer |
| [vision-forum-lite](https://github.com/lamng206/vision-forum-lite) | Express + better-sqlite3 + FTS5 | MIT | Also a centralized API service; API-key auth does not match node identity. Worth borrowing FTS5 and upload handling |
| [GooseForum](https://github.com/leancodebox/GooseForum), [casnode](https://github.com/casnode/casnode), [pocket-homelab-forum](https://github.com/abjelosevic88/pocket-homelab-forum) | Go single binary + SQLite | MIT / Apache | Still a central server; requires shipping a Go program and hosting a WebView, breaking the pure-LAN shape |
| [soliloquy](https://github.com/skorokithakis/soliloquy) | Go + SQLite | AGPL-3.0 | Same as above; AGPL also widens distribution obligations |

Existing capabilities this repository already has: SQLite FTS5 with Chinese pre-tokenization, reliable UDP control frames with ACK retransmission, the file transfer channel, ffmpeg video handling, safe Markdown rendering, avatar hashing, node identity, and capability flags.

## 12. Risks

| Risk | Impact | Mitigation |
|---|---|---|
| Anonymity mistaken for strong anonymity | Sensitive content traced back | Permanent UI note plus a confirmation when posting |
| No global governance | Inappropriate content cannot be removed everywhere | Local hiding, author blocking, offline handling; add an admin node only if needed |
| Author offline breaks attachments | Half-broken posts | Clear placeholder and retry; optional local cache of frequently used media |
| Large videos fill the disk | Disk alarms | 2GB cache cap with LRU eviction |
| Forwarding storms | Network and CPU jitter | Dedupe table, 3-hop cap, per-node rate limit, batching |
| Clock drift | Wrong ordering | Author time for display, local receive time as a stable fallback |

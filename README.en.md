<div align="center">

<p><a href="README.md">简体中文</a> · <b>English</b></p>

<img src="build/icons/pantry-logo-icon.png" alt="YangGe logo" width="120" height="120" />

<h1>阳鸽 &nbsp;·&nbsp; YangGe</h1>

<p><b>Chat, transfer files, and play local games across a LAN — no Internet connection or server required</b></p>

> **Fork notice**: YangGe is a secondary-development fork of the open-source [Teahouse](https://github.com/skyjt/teahouse) project (GPL-3.0-only).
> It goes far beyond a rebrand: rebuilt brand & UI, new features (AI avatar, clipboard send, typing indicator, AI group summary, task center, two-player arena, playful avatar interactions), one-click LAN self-update, multi-platform packaging with CI auto-release — see the [fork content](#fork-contentwhat-yangge-changes-upstream) for the full list. Thanks to the upstream authors.

<p>
  <a href="https://github.com/YangZhongJia/YangGe/releases">
    <img src="https://img.shields.io/badge/version-1.15.10-3D8B6B?style=flat-square" alt="Version 1.15.10" />
  </a>
  <a href="LICENSE">
    <img src="https://img.shields.io/badge/License-GPL--3.0--only-3D8B6B?style=flat-square" alt="GPL-3.0-only" />
  </a>
  <a href="https://github.com/YangZhongJia/YangGe/releases">
    <img src="https://img.shields.io/badge/platform-Windows%207%2B%20%7C%20Linux%20%7C%20macOS-0366d6?style=flat-square" alt="Supported platforms" />
  </a>
  <img src="https://img.shields.io/badge/Electron-22-47848F?style=flat-square&logo=electron&logoColor=white" alt="Electron 22" />
</p>

<p>
  <a href="#why-yangge">Why YangGe</a>
  &nbsp;·&nbsp;
  <a href="#features">Features</a>
  &nbsp;·&nbsp;
  <a href="#game-center">Game center</a>
  &nbsp;·&nbsp;
  <a href="#platform-support">Platforms</a>
  &nbsp;·&nbsp;
  <a href="#installation">Installation</a>
  &nbsp;·&nbsp;
  <a href="#usage">Usage</a>
  &nbsp;·&nbsp;
  <a href="#how-it-works">How it works</a>
  &nbsp;·&nbsp;
  <a href="#security">Security</a>
  &nbsp;·&nbsp;
  <a href="#development">Development</a>
</p>

</div>

---

Start YangGe on computers connected to the same local network and they discover each other automatically. Open a peer to chat, transfer files, browse shared folders, or challenge them to a quick duel. No cloud account, central server, telemetry, or Internet access is involved. YangGe is designed for corporate intranets, isolated networks, and laboratories where external connectivity is limited or prohibited.

> **1.15.8 status**: Toolbox adds **Remote PC** — a built-in controlled-end MCP service with configurable port, allowed sources and token. A controller AI can run PowerShell, read/write files, manage background processes and take screenshots remotely. Use it only on a LAN or a private network such as Tailscale, never expose it to the public internet. See [recent updates](#recent-updates).

> **1.15.4 recap**: Chat interactions include **stone skipping** — a stone hops along the line between your message avatar and your contact's, throwing a ripple at every touch before landing on their avatar. Both sides need 1.15.4+; the menu entry is disabled with an explanation against older versions. This release also fixes forum history backfill and old-client sync cursors, and smooths code-block folding in AI coding. See [recent updates](#recent-updates).

## Recent updates (v1.15.10)

**v1.15.10**

- **Fix missing update prompts for some peers**: since 1.15.4 the node profile carried 17 capability flags, exceeding the legacy protocol limit of 16. Older clients dropped the whole profile packet and kept stale version/update-source data. Stone-skip support now uses version compatibility, restoring the profile to 16 flags.

**v1.15.9**

- **Fix missing update prompts on some clients**: when the application version changes, the node profile revision now increments automatically, so peers refresh the version and update-source capability instead of keeping cached profile data.

**v1.15.8**

- **Remote PC in Toolbox**: includes a built-in controlled-end MCP service (`/mcp`) and settings page; no separate RemotePcClient install or bundled Python/Qt. Ten tools: `shell_exec`, `read_file`, `write_file`, `tail_file`, `list_directory`, `system_info`, `start_process`, `get_process_output`, `kill_process`, `take_screenshot`.
- **Configuration and onboarding**: configure port, allowed sources (IPv4 / CIDR, default local `/24`), display address and token (random 64-hex generated). Copy the `mcpServers` snippet or export `RemotePcClient-AI配置.json` and connection info to the desktop.
- **Safety boundary**: listens on LAN interfaces only, requires Bearer token auth, and enforces an application-level source allowlist. The service starts with YangGe and stops when YangGe or the feature is closed. The token equals remote command and file permissions — private networks only.
- **No protocol or database migration**.

**v1.15.7**

- **Image sending in the local API**: adds `POST /v1/images` so agents can send an image message to a contact or group using an absolute local image path.
- **CLI / MCP tool**: adds the CLI command `send-image (--peer|--group) --path <file>` and the MCP tool `yangge_send_image`, with updated guidance in `skills/yangge-messaging/SKILL.md`.
- **Validation and safety**: only absolute local image paths are accepted (png/jpg/jpeg/gif/webp/bmp); format, previewability, and size limits reuse YangGe's existing image validation and file service. Confirm the target and content before sending; untrusted-message rules still apply.
- **Upgrade notes**: no protocol or database migration; existing chat, file transfer, forum, and AI features are unaffected.

**v1.15.6**

- **Local MCP / Agent API**: builds on 1.15.5 and merges a loopback-only (127.0.0.1) local API with a random Bearer token for status, contacts, groups, conversations, message history, direct/group sending (including @ mentions and quote replies), and long-polling message and status events.
- **Settings switch**: Settings → General adds a "Local MCP / Agent API" switch that is on by default; turning it off stops listening immediately and removes the runtime file, and the panel shows live running status and port.
- **CLI / MCP / Skill**: ships a zero-dependency CLI (`node cli/yangge.mjs`), a stdio MCP bridge (`node mcp/yangge-mcp.mjs`), and `skills/yangge-messaging/SKILL.md`; installers now bundle the `cli/`, `mcp/`, and `skills/` directories.
- **Upgrade notes**: no protocol or database migration is required; also adds the Chinese `docs/duel-arena.md` to fix the bilingual documentation check.

**v1.15.5**

- **Offline false positive**: a peer that is online and delivering messages is no longer shown as offline with image/file sending disabled.
- **Liveness evidence**: message ACKs and TCP control frames now refresh the online state too, so a lost LAN presence broadcast no longer makes an active chat look offline.

**v1.15.4**

- **Stone skipping**: right-click a contact's avatar and pick Stone skip. The stone hops along the line between your latest message avatar and theirs, throws a ripple at every touch, and lands on their avatar. Works in group chats too.
- **Version negotiation**: stone skipping requires both sides on 1.15.4 or newer. With an older peer the entry is disabled and explains why, so no unknown packet is ever sent; in groups it is delivered only to online members that support it.
- **Forum history backfill**: posts, replies, reactions, and view records created before 1.15.0 are queued for sync automatically, so upgrading no longer shows an empty forum.
- **Old cursor compatibility**: a 13-digit millisecond cursor from an older peer is no longer treated as a new sequence number, so forum changes are not skipped wholesale.
- **AI coding**: folding or expanding a code block no longer jumps the viewport, and long code shows a fade hint when more content remains.

**v1.15.3**

- **Line-level diffs**: editing tools show before/after line comparison with tinted and marked removed/added lines instead of raw parameters.
- **Context usage tube**: the context chip opens a breakdown of input, output, cache read/write, cache hit rate, and accumulated cost.
- **Thinking slider**: replaced the dropdown with a slider, one notch per step, arrow-key adjustable, applied on release.
- **Code block shadows**: long content gains top/bottom shadows while scrolling.

**v1.15.2**

- **Forum backfill**: peers now see posts you made before upgrading; older content is queued for sync automatically.
- **Cross-version sync**: fixes the case where 1.15.0 and 1.15.1 could not sync a single item when mixed.
- **Cursor fix**: an old peer's sync position is no longer mistaken for a new sequence number.

**v1.15.1**

- **Local sequence cursors**: forum sync uses per-machine sequence numbers, so clock skew no longer drops posts.
- **Automatic retry**: offline or dropped peers are re-pushed, corrected once a minute.
- **Startup order independent**: the first-started peer no longer misses the sync greeting.
- **Continuous probing**: manually added peers are probed continuously and discovered when they come online later.
- **Fixes**: view counts exclude your own reads; reply boxes, reaction clicks, and forum list counters are fixed.

**v1.15.0**

- **Grove forum**: post, reply, and share images/videos inside the intranet; content syncs only between LAN peers, with search, unread badges, hiding, and author blocking.
- **Three identities**: real name, alias, and anonymous; each anonymous post gets its own handle and never reveals your nickname.
- **Reactions**: posts and replies support likes and eight emoji reactions with cross-node convergence.
- **Offline posting**: queued locally and delivered when peers come online; attachments are fetched on demand and cached.

**v1.14.1**

- **Y Agent composer**: context is shown as used/limit/percentage in the toolbar; the composer is drag-resizable and double-click restores auto height.
- **Image upload**: PNG/JPEG/WebP/GIF with thumbnails, sent through Pi's native ImageContent.

**v1.14.0**

- **Three-pane Pi workspace**: project/session navigation, execution timeline, and a collapsible detail pane; switching projects restores each session.
- **Tool cards**: real status, duration, input/output, line highlighting, copy, expandable logs, and search; failed cards show the original error summary.
- **Run report**: failed/succeeded/running/cancelled counts come from Pi tool events, with no fake percentages.
- **Composer control center**: model, thinking level, tokens, runtime, stop, plus queue/steer, new session, and session switching.

**v1.13.0**

- **AI service setup**: the routing popover is now a setup center for Pi, Magpie, and custom OpenAI/Anthropic-compatible APIs.
- **Local config scan**: on first use or after upgrade, import services/models from pi-switch, cc-switch, Magpie, and Claude Code settings automatically.
- **API key entry**: enter a base URL, protocol, key, and model IDs directly instead of relying on preconfigured Pi models.
- **Pi runtime**: detect Pi/Node/npm and install Pi with one click when Node 22.19+ and network are available.

**v1.12.9**

- **Model picker**: replaced the native dropdown with an in-app searchable popover with scrolling, selected state, keyboard navigation, and outside-click dismissal.
- **Thinking picker**: uses the same lightweight popover language as the rest of the composer.
- **Switch feedback**: model and thinking changes now show progress while applying.

**v1.12.8**

- **Centered AI icon**: the AI coding rail entry now uses a symmetrical AI chip mark, optically aligned with Chat and Contacts.

**v1.12.7**

- **Fix post-reply lockup**: Pi stays ready after a turn finishes, so model/thinking controls and the composer remain usable.

**v1.12.6**

- **Fix Pi/chat overlap**: switching to AI coding with an active conversation no longer leaves the chat header and composer rendered underneath.

**v1.12.5**

- **UI refinement**: preserves the palette while polishing Pi headers, model controls, Markdown reading, lock-screen actions, and Settings scrolling.
- **Session stability**: switching main tabs no longer clears Pi chat/tool state; fixes the Pi/empty-chat overlap.
- **Locking fix**: Pi does not load or start in the background before unlock.

**v1.12.4**

- **Persistent Pi sessions**: each project has a stable Pi session; transcripts and model context are stored locally and survive restarts.
- **Return to the last project**: opening AI coding again restores the last project and its messages/tool activity.
- **Markdown history**: restored assistant replies keep their rendered Markdown formatting.
- **Face unlock**: enroll in Settings → General → Lock-screen PIN, then click Face recognition on the lock screen. Failures show a prompt and the PIN remains available.
- **Local only**: only face features are stored, never photos. Face unlock is a convenience; photos/videos can spoof cameras, so keep the PIN as a fallback.

**v1.12.3**

- **Games moved to Settings**: the rail no longer shows the gamepad; use Settings → Games. "Open game" still opens the standalone Guandan window.
- **Cleaner rail**: only Chat, Contacts, AI coding, File cabinet, and Settings remain.

**v1.12.2**

- **Composer toolbar**: model and thinking-level controls now sit at the bottom-left of the composer; the header keeps only project, status, and routing.
- **Markdown replies**: responses render as documents with headings, lists, tables, code fences, quotes, links, and inline styles.
- **Thinking level**: Magpie models enable reasoning, so the composer can switch Off / Minimal / Low / Medium / High / Max and applies the change to the Pi child process.

**v1.12.1**

- **Pi page top inset**: reserves 32px for the window controls, so the model selector and Routing button are no longer covered by the close button; the drag strip and project add button also work normally.

**v1.12.0**

- **AI coding**: a new independent Pi entry with projects on the left, streamed conversation/tool activity on the right, and a bottom composer. The old Agent page is not reused.
- **Direct Pi control**: the main process drives `pi --mode rpc` as a child process, with project folders, model switching, streaming replies, tool status, and stop.
- **Models and Magpie**: choose Pi's configured models or switch to the local Magpie gateway (default `127.0.0.1:3425/v1`) and load its model list.
- **Requirements**: Pi and Node 22.19+ must be installed; Pi can read/write files and run commands in the selected project, so only open trusted folders.

**v1.11.19**

- **Right-side overlay removed**: no more floating transfer history panel. Active transfers show as a slim strip above the composer with filename, percentage, and live speed.
- **No receive prompt retained**: 1:1 normal and fast files are still accepted automatically; pending offers within the claim window resume after launch.
- **Speed note**: this machine's active wired adapter is 100 Mbps (about 11.8 MB/s theoretical), so 10 MB/s is the link limit, not an app throttle.
- **Version bump**: 1.11.18 and older clients see the LAN update entry again.

**v1.11.18**

- **No receive prompt**: 1:1 normal and fast files are accepted automatically; disable "allow colleagues to send files directly" in Settings to restore the prompt.
- **Unified progress**: the bottom-right dock now shows normal and fast transfers, including waiting, sending, receiving, and completion.
- **Resume on launch**: pending 1:1 offers still within their claim window are accepted and resumed after restart.
- **Version bump**: 1.11.17 and older clients see the LAN update entry again.

**v1.11.17**

- **Version bump**: 1.11.16 and older clients see the LAN update entry again; fast transfer still requires both sides on 1.11.15+.
- **Release roll-up**: keeps the 1.11.16 failure fallback, older-peer skip, and default-port probing logic in a newly packaged build.

**v1.11.16**

- **Failure fallback**: if the fast handshake, connection, or receive confirmation fails, the same files are retried once over the normal transfer path.
- **Older-peer fast skip**: peers older than 1.11.15 go straight to the normal path, with a status hint explaining why.
- **Port probing**: a 1.11.15 peer without an advertised `fastPort` is probed on the default 53318 instead of accidentally using the local port.
- **Version bump**: 1.11.15 and older clients see the LAN update entry again.

**v1.11.15**

- **Lightning send**: the separate image/file/folder buttons are now one lightning menu, with all three send modes still available.
- **Fast LAN transfer**: 1:1 chats probe the peer's fast channel and use multi-connection, ranged, resumable transfer. Groups, offline peers, and older clients fall back to the normal path.
- **Receive and progress**: fast offers get an accept/decline dialog plus live progress, cancel, and completion feedback; files land in the local save folder.
- **History search**: the left filter column in the history dialog now scrolls in short windows.
- **Version bump**: 1.11.14 and older clients see the LAN update entry again.

**v1.11.14**

- **Status badges**: click your avatar in the left rail to switch between Online, Focus, In a meeting, Lunch, Slacking off, and Off work. Status is broadcast over the LAN immediately and appears in the chat header, peer profile, and contacts.
- **Status icons**: each state has its own small icon and color in both the settings picker and avatar menu. Automatic away while locked or idle never overwrites the manually selected state.
- **Version bump**: 1.11.13 and older clients see the LAN update entry again.

**v1.11.13**

- **Settings**: removed the dashed border from empty states such as no transfers, no manual peers, and no saved scan ranges.

**v1.11.12**

- **Lock-screen focus**: removed the outer highlight around the whole PIN row; only the active slot border and blinking caret remain.

**v1.11.11**

- **Theme-aware lock screen**: follows light / dark / system and the five accent palettes; the dark version keeps the same morning-light composition, glass panel, dove, and PIN row.
- **Focus state**: the whole PIN row gets an accent outline and the current empty slot shows a blinking caret while the hidden input is focused.
- **Version bump**: 1.11.10 and older clients see the LAN update entry again.

**v1.11.10**

- **Lock screen**: minimal morning background, a dove that follows the active PIN slot and returns to the icon, a single "Enter password" label, and a translucent glass panel.
- **Mahjong**: softened room background, loose flower tiles hidden, and a smaller table so the hand fits fully.
- **Navigation**: Task and Agent entries are temporarily hidden; implementation and data remain.
- **Version bump**: 1.11.9 and older clients see the LAN update entry again.

**v1.11.9**

- **Game center**: the left-rail entry is now a gamepad that opens a center with Guandan and Mahjong.
- **Mahjong**: four-player Chinese Mahjong against three AI opponents, with chi/peng/gang/hu, fan scoring, and a four-wind game; bundled locally with no network access.
- **Version bump**: 1.11.8 and older clients see the LAN update entry again.

**v1.11.8**

- **Guandan fixes**: bundled background artwork restored, black suits visible again, and tutorial contrast fixed.
- **LAN table**: seats show each colleague's YangGe avatar and nickname; tighter top bar and seat layout.
- **LAN update**: version bumped so 1.11.7 and older clients see the update entry again.

<details>
<summary>Earlier releases (v1.11.7 and before)</summary>

**v1.11.7**

- **Guandan rooms**: a new Guandan entry in the left rail; open a LAN room and play 4-player partnership Guandan. The host keeps a "Guandan King" leaderboard.
- **Scoring**: everyone starts at 1000. Double-down (1st+2nd) +40/−20, 1st+3rd +30/−15, 1st+4th +20/−10, floor 0.
- **Calmer UI**: warm paper background with tea-green accents; dark-gold glows and radar animations removed.

**v1.11.6**

- **Noodle effect catch-up**: a 🍜 received while you were in another chat, with the window hidden, or before a restart now plays when you open that conversation; the same message never replays.

**v1.11.5**

- **Message sound**: a new switch in Settings → Notifications with three tones (water drop / wood block / chime) and a preview button; muted chats stay silent.
- **Lock screen close button**: the top-right corner of the lock screen now closes the window like the title bar (hides to tray by default, never bypasses the lock).
- **Noodle effect**: sending or receiving 🍜 in the active chat triggers a giant ramen-bowl animation with beef, egg, and naruto toppings.

**v1.11.4**

- **Lock screen**: with lock enabled, switching to another application locks YangGe automatically; opening YangGe's own settings or image viewer does not.

**v1.11.3**

- **Fix**: your own sent messages no longer trigger the unread prompt, and the prompt clears after viewing or sending in the chat.

**v1.11.2**

- **Unread indicators**: conversation avatars show a red count and a "new messages" prompt after returning.
- **Desktop interaction effects**: paper planes / ink bombs can play inside chat or full-screen on the desktop.
- **Notification privacy**: while locked, system notifications only show "You received a new message".
- **Fixes**: dark-mode settings sidebar frame and delayed group interaction animations.

**v1.11.1**

- **Group avatar opens private chat**: click a member avatar in a group message to open a private chat directly.
- **Known bug fixes**.

**v1.11.0**

- **Two-player duel arena**: invite a contact from the PK menu; both players have 100 HP, pick attack / guard / goofy skill in 10-second rounds, and the result is saved to each player's chat. Disconnects never invent a winner.
- **Task center**: projects, tasks, start/due dates, reminders, completion badges, and LAN task sharing with offline queueing and delivery status.
- **Paper plane / ink bomb**: right-click a contact's avatar to send a playful animation. Unlimited, never shakes the window, and can be disabled in Settings.
- **Agent improvements**: refresh the Windows PATH before scanning, cover more harness install locations, and allow slower ACP cold starts.

</details>

## Why YangGe

Moving a file or sending a short message inside an office network should be effortless. Existing tools often miss at least one requirement: commercial solutions require licensing fees, Neiwangtong provides only Windows binaries without support for domestic UOS or macOS, and iptux presents a steeper learning curve for regular office users. YangGe aims for an open-source, serverless, zero-configuration experience across Windows 7, domestic UOS deployments, Linux, and macOS.

## Features

- **Zero-configuration peer discovery** — UDP broadcast discovers online peers on the same subnet automatically. Peers communicate directly without deploying a central server or manually configuring IP addresses.
- **Cross-subnet communication & LAN self-updates** — Supports manual peer IP addition and CIDR subnet scanning; saved scan ranges are shared among online peers at a low rate; provides a global subnet scan trigger with real-time progress; supports P2P package requests for LAN-based self-updating. Installers self-retain their package (the first upgraded machine becomes the update source), and after pulling a package one click installs silently and restarts.
- **Messaging & group collaboration** — Direct chats and multi-user discussion groups; text, local images, pasted screenshots, Twemoji SVG graphics, and custom sticker collections; delivery acknowledgments, offline queuing with automatic retry upon reconnection, 2-minute message recall, message forwarding, quote replies with jump-to-source navigation, and @ mentions in groups; synchronized group descriptions (≤200 characters) and announcements (≤1024 characters); window nudge alerts.
- **Task center (entry temporarily hidden in 1.11.10)** — Organize tasks by project with start and due dates, automatic deadline groups, due-today and overdue reminders, unread badges, and read-only LAN task sharing with offline delivery and revocation.
- **Paper plane / ink bomb / stone skip** — Right-click a contact avatar to throw a looping paper plane, an indigo ink bomb, or a stone skip that hops along the line between your message avatar and theirs with a ripple at every touch. Purely visual, unlimited, and respectful of focus and reduced-motion settings; stone skipping requires a capable peer. Animations can be turned off in Settings → Reminders.
- **Grove forum** — Post, reply, and share images or videos inside the intranet, synced only between LAN peers. Supports real-name/alias/anonymous posting, likes and eight emoji reactions, search, unread badges, hiding, and author blocking; offline posts are delivered when peers come online.
- **Two-player duel arena** — Invite a peer from the PK menu; each side has 100 HP and privately picks attack, guard, or a goofy skill in 10-second rounds. Six rounds, KO or remaining-HP scoring, with results saved to chat.
- **High-speed P2P file transfers** — Direct TCP peer-to-peer transfers maximize LAN physical bandwidth; supports single files, multi-file selections, and full directory trees; resume interrupted transfers and review comprehensive transfer history; 24-hour expiration window closes outdated transfers automatically.
- **Shared file cabinet (third main tab)** — Built natively into the third tab of the main window; publish a local folder with configurable global permissions (disabled, read-only, read-write) and granular per-peer grants; browse colleagues' shared cabinets with breadcrumb navigation and pagination; multi-select download and save-as; drag-and-drop upload of files or folders into dedicated subdirectories to avoid overwriting existing data; aggregate recent upload activity.
- **Standalone image viewer & offline OCR** — Independent image viewer with smooth zooming, double-click mouse-anchored zooming, rotation, and window centering; browse chat image history seamlessly using previous/next navigation buttons; built-in PaddleOCR (PP-OCRv6 tiny + onnxruntime-web WASM) fully offline text recognition engine; directly select, drag across lines, and copy text on top of the original image, plus one-click copy of all recognized text; session-level in-memory caching restores the text selection layer instantly.
- **Cross-machine clipboard** — send your clipboard text to a peer with one click in a single chat; the peer can paste it immediately, with automatic audit tips on both sides. Live "typing…" indicator while the peer is composing.
- **AI group summary (optional)** — right-click in a group to summarize today's messages into key points, shown locally only and never posted to the group. Pairs with the AI avatar.
- **Built-in screenshot utility** — One-key global shortcut capture; rectangular selection, pencil, arrows, mosaic, and in-place single-line text annotations; includes a magnifier and coordinate/color inspector; compatible with Linux Wayland and X11 environments.
- **View-only screen assistance** — Request from a private chat; the peer consents and selects a screen each time. An independent viewer provides Auto and 3/5/10 fps modes with immediate stop. Plaintext LAN transport; local loopback and synthetic Electron capture are validated, while physical-screen permissions and target performance remain pending. See [technical boundaries](docs/en/tech-design.md#remote-view).
- **Screen recorder tool** — screen/window, microphone, 1080p/720p/native, 30/60 fps, pause; stops into MP4 with a recent-recordings list.
- **Remote PC** — Toolbox includes a controlled-end MCP server (`/mcp`) that lets a controller AI run PowerShell, read/write files, manage background processes and take screenshots; configurable port, allowed sources, display address and token. Ten tools: `shell_exec` / `read_file` / `write_file` / `tail_file` / `list_directory` / `system_info` / `start_process` / `get_process_output` / `kill_process` / `take_screenshot`. Private networks such as LAN or Tailscale only.
- **Local history & full-text search** — Powered by SQLite WAL mode and FTS full-text index; quickly search contacts, groups, and message history globally or filter within a specific chat; supports local backup export and device migration.
- **Lock screen & what's new** — Optional 6-digit lock screen with a minimal morning background; a dove follows the active PIN slot and returns to the icon after six digits; the PIN is stored only as a salted hash. After an update, the first visit summarizes new features and known bug fixes for the current version.
- **Bilingual interface switching** — Native support for Simplified Chinese and English; switch instantly across all active windows via Settings → General → Language; fresh installations initialize automatically based on system locale.
- **LAN security boundary** — Globally appends `--no-proxy-server` at startup to bypass any system or environment proxies; zero external network requests, zero telemetry, and zero remote CDN dependencies; context isolation and Chromium sandboxing enabled in renderers; strict network packet allowlist validation; destination path traversal sanitization; inline chat images bounded to ≤8192px and ≤32 megapixels; strict log sanitization keeping message bodies and file contents out of logs.

## Game center

- The gamepad entry in the left rail opens a center for Guandan and Mahjong.
- **Guandan**: four-player partnership play over the LAN; the host keeps the leaderboard.
- **Mahjong**: four-player Chinese Mahjong against three local AI opponents, with chi/peng/gang/hu, fan scoring, and a four-wind match. All assets ship with the app; no Internet access.

## Fork content (what YangGe changes upstream)

**Brand & UI**

- New brand "YangGe" with an original "ribbon dove" mark: app icons, tray (color + macOS template), installer, notifications and in-app brand bitmap all redrawn; the icon pipeline is scripted from a single 1024px master (ico/icns/Linux sizes).
- **Original Iris indigo UI**: graphite neutrals, indigo accent, solid indigo bubbles with directional corners, floating composer, reworked nav rail; light & dark themes.

**New features**

- **AI avatar**: auto-replies to single chats and group mentions via any OpenAI-compatible LLM (LAN Ollama/vLLM or cloud API), with anti-loop guard, cooldown and serial queue. Off by default.
- **AI group summary**: right-click to summarize today's group messages; local dialog only, never posted to the group.
- **Clipboard send**: one-click cross-machine clipboard text sharing.
- **Typing indicator**: live "typing…" in single chats.
- **Task center**: projects, tasks, deadline grouping, due/overdue reminders, badges, and read-only LAN sharing with offline retry.
- **Two-player duel arena**: invite, accept, private move selection, 100 HP, six 10-second rounds, KO/score results saved to chat.
- **Paper plane / ink bomb interactions**: playful avatar-to-avatar effects with reduced-motion fallback.
- **One-click LAN self-update**: completes upstream decision #166 — installers self-retain to become update sources; after pulling a package, one click installs silently and restarts. Zero servers, zero internet.

**Fixes & engineering**

- WeChat-style notification policy: a focused window suppresses toasts only for the conversation you are looking at.
- Installers add firewall rules automatically (idempotent, zero UAC on silent upgrades), fixing screen-assist timeouts caused by inbound blocks after rebranding.
- Restored macOS (arm64/x64 dmg) and Linux (deb/AppImage) packaging; five-platform CI builds and tag-triggered releases with checksums.
- 1247 automated tests maintained; key chains (self-update, notifications, AI, clipboard, typing) covered by unit and real-instance E2E tests.

## Platform support

| Platform | Supported versions | Architectures | Packages | Hardware-tested coverage |
|---|---|---|---|---|
| Windows | Windows 7 SP1 through Windows 11 | x64 / ia32 | NSIS installer, portable executable | Windows 7 x64; ia32 build verified |
| UnionTech UOS / Kylin | UOS 20 and later, Kylin V10 | x64 / arm64 | `.deb` | UOS 20 x64; arm64 build verified |
| macOS | macOS 12 Monterey and later | Apple Silicon | `.dmg`, `.zip` | macOS 12+ / Apple Silicon |
| Debian / Ubuntu and related distributions | Debian 10 Buster and later | x64 / arm64 | `.deb`, AppImage | Build verified |

The hardware-tested column distinguishes an installation and messaging test on the named operating system from CI-only package validation.

Electron is pinned to **22.3.27**, the final major release supporting Windows 7. This compatibility baseline is permanent. See [Contributing](CONTRIBUTING.en.md#hard-constraints) before changing dependencies or runtime code.

## Installation

This fork targets **Windows 10+ x64** only. Two package forms:

- **NSIS installer** `YangGe-<version>-win-x64-setup.exe` — run to install, with custom install directory and desktop shortcut support;
- **Portable** `YangGe-<version>-win-x64-portable.exe` — no installation, single executable.

Packages are built from this repository via `npm run dist:win` and placed under `release/`; distribute them over an intranet share or USB drive.

> If the operating-system firewall prompts on first run, allow it (default ports: UDP `17878` and TCP `17879`).

## Usage

1. Start YangGe on each device connected to the LAN. Peers on the same subnet appear automatically in the left contact list.
2. Select a peer to start a private chat, click the plus icon to create a discussion group, or drag files and folders into the chat window to send them.
3. Switch to the File Cabinet tab in the navigation rail to browse files shared by colleagues, or publish your own shared folder with custom access permissions.
4. **Cross-subnet communication**: For routed subnets where UDP broadcast does not cross boundaries, add peer IPs or configure CIDR scan ranges in Settings → Network. Saved ranges are shared at a low rate among online peers. Click the refresh button at the bottom of the navigation rail to scan all ranges with live progress.
5. **Image viewing & text recognition**: Double-click an image in chat to open the standalone viewer, use the side arrows to navigate session image history, or click "Recognize Text" to select and copy text directly from the image.
6. Allow the application through the operating-system firewall when prompted. Default ports are UDP `17878` and TCP `17879`.

## Local agent coding collaboration

> The Agent entry is temporarily hidden in 1.11.10; scanning, sessions, and team-task implementation remain in the codebase.

The Agent page scans the local PATH and common installation directories, and can also register a manually selected ACP executable. The first time it opens with no stored scan result, it scans automatically. On Windows every scan re-reads the user and machine PATH from the registry, so a CLI installed or upgraded after YangGe started is found without restarting the app; handshakes run with a fixed concurrency cap (two at a time) so slower machines are not misreported as failing when every candidate cold-starts at once. Base CLIs and connectable ACP agents are shown separately: when Codex CLI, Claude Code, Pi, OpenCode, Gemini CLI, GitHub Copilot, or another local CLI is installed without its ACP adapter, YangGe shows the required command instead of treating the plain CLI as connectable. Only implementations that complete the ACP handshake can create sessions. A failed probe reports the executable name and error; CLIs installed in a custom directory can still be added with “Add ACP executable…”. YangGe never installs, signs in to, or downloads an agent automatically.

Each detected agent can have a display name, local description, role prompt, and enabled state. The display name, description, and enabled state stay on this machine and drive the interface and task selection. YangGe sends the role prompt with each single-agent message or coordinated task step to the model provider configured by that CLI. The prompt grants no tool permission and is not an operating-system sandbox. An agent whose enabled state is off cannot start a new session or join a task team, and rescanning preserves these user settings.

The first version handles coding tasks only in Git repositories. You choose one coordinator and a team containing at least one implementer and one reviewer. The coordinator must produce a 1–5 step plan, and work starts only after you approve it. One writer at a time modifies a dedicated worktree; implementation and review must use different agents, with at most two review rounds. After the final review, you inspect the changed-file list and diff, then explicitly confirm before YangGe applies the patch to the source working tree. YangGe never commits, merges, or pushes automatically.

The source repository must be clean and cannot be on a detached HEAD. Task creation adds a dedicated branch and worktree from the current `HEAD`; apply checks the source branch and base commit again. If the branch moved or the source tree became dirty, apply is refused and the worktree is retained. A Git worktree isolates the coding workspace; it is not an operating-system sandbox, so the agent process retains its own system permissions.

Tool permissions default to per-request approval. A user may approve the current session; timeout, cancellation, and session close resolve access as denied. After restart, YangGe restores tasks, steps, and events from disk and retries an interrupted step in a new ACP session rather than claiming the old process is still active. Task records and final diffs stay on the local machine.

An agent's model request may send task context to the cloud provider configured by that CLI. YangGe does not store those credentials or change the provider's data policy for you.

## How it works

Each client is an equal peer (P2P), with **no central server**:

```text
Renderer process (UI) — session list, chat panel, shared file cabinet, image viewer, settings
   │  IPC exposed exclusively through context-isolated preload bridges
Main process
   ├─ Network (Net)     : UDP discovery & heartbeat, UDP+ACK / TCP message channel, TCP file transfer
   ├─ Services          : contacts, groups, file cabinet service, offline delivery queue
   ├─ Storage (Store)   : SQLite (WAL mode + FTS index, persisting history, groups, grants, and transfers)
   └─ Desktop (System)  : tray, notifications, global shortcuts, OCR coordination & window management
```

| Channel / Component | Transport | Default ports | Purpose |
|---|---|---|---|
| Peer Discovery | UDP broadcast & unicast | 17878 | Online announcement, response, heartbeat, offline exit, and subnet exchange |
| Control & Short Messages | UDP with ACK/retry | 17878 | Text messages, delivery receipts, recall, window nudges, group events, cabinet metadata |
| Long Message Channel | Direct TCP | 17879 | Fallback channel for lengthy messages exceeding UDP MTU |
| File & Data Transfer | Direct TCP | 17879 | Chunked verified file/folder transfers, cabinet uploads/downloads, LAN P2P self-updates |

The discovery sequence takes inspiration from IP Messenger, while YangGe uses its own UTF-8 JSON protocol and does not claim wire compatibility with legacy ipmsg clients.

## Security

- **Strict LAN boundary** — All communication is strictly bounded to the local network; `--no-proxy-server` is appended at startup to bypass system proxies; zero external calls, telemetry, or remote updates.
- **Minimal renderer attack surface** — Renderers load locally packaged resources only. `contextIsolation` and Chromium sandboxing are enforced, `nodeIntegration` is disabled, window navigation and opening are denied, and strict CSP is applied.
- **Untrusted input validation** — Incoming network packets undergo strict schema and length allowlist validation; unknown message types are ignored gracefully; inline images are bounded to ≤8192px and ≤32 megapixels to prevent decoder OOM.
- **Safe file persistence** — Incoming file names are sanitized against path traversal; files are saved exclusively to user-selected or isolated subdirectories with automatic conflict renaming to prevent overwrites; cabinet uploads are restricted to dedicated peer folders.
- **Operational log sanitization** — Message contents and transferred file data are never written to disk logs; only transaction IDs, status codes, and file byte sizes are recorded.
- **Physical LAN trust model** — YangGe adopts the unencrypted LAN transmission model of classic tools like IP Messenger and iptux, intended for operation within trusted intranet perimeters and isolated laboratory networks.

## Development

- [Contributing](CONTRIBUTING.en.md) covers setup, builds, tests, hard constraints, and release packaging.
- [Development guide](DEVELOPMENT.en.md) explains architecture, data flow, and extension points.
- [Documentation index](docs/en/README.md) links the English requirements, protocol, UI, technical design, handoff, compatibility, and optimization documents.

Please report bugs and feature requests through [GitHub Issues](https://github.com/skyjt/teahouse/issues).

## Related projects

- [IP Messenger](https://ipmsg.org/) — the original LAN messaging protocol that inspired the discovery model.
- [iptux](https://github.com/iptux-src/iptux) — an open-source IP Messenger-compatible client for Linux.
- FeiQ and Neiwangtong — popular Windows LAN messengers used as product references.

## Third-party resources

Standard renderer controls use [Naive UI](https://github.com/tusen-ai/naive-ui) 2.43.2 (locally bundled, MIT). Built-in avatar and emoji compatibility rendering uses a locally bundled subset of [Twemoji](https://github.com/jdecked/twemoji) (CC-BY 4.0). Built-in offline OCR uses PaddleOCR models and onnxruntime-web. See [Third-party notices](THIRD_PARTY_NOTICES.en.md).

## License

Copyright © 2026 skyjt and YangGe fork contributors.

YangGe is a secondary-development fork of [Teahouse](https://github.com/skyjt/teahouse), licensed under the [GNU General Public License v3.0 only](LICENSE), SPDX identifier `GPL-3.0-only`. The upstream project has used GPL-3.0-only since version 0.37.0; MIT rights granted for version 0.36.8 and earlier remain valid. Third-party components and artwork retain the licenses listed in [Third-party notices](THIRD_PARTY_NOTICES.en.md).


## Diagnostics and feedback (since v0.60.0)

After a problem, open **Settings → About → Diagnostics and feedback → Export diagnostics**, save a local ZIP and attach it to your Issue manually. **Copy environment info** supplies a redacted summary. Include the time, steps and expected result; for file/image issues, export from both peers and label sender/receiver.

Bundles include versions, OS/architecture/session details, known listener/permission status and recent events. Logs retain up to **seven days and 10 MiB**, excluding chat text, filenames/file contents, screen images, clipboard contents, credentials and raw error messages. Nodes and addresses are aliased by default. The unchecked **Include real network addresses** option adds addresses observed during this run only; confirm they can be shared before posting public attachments. Copied information always stays redacted. The app never uploads or contacts an external service.

If the app cannot open, retrieve `.jsonl` files from `logs`, not the complete data directory, database or `identity-salt`:

| Platform | Default log location |
|---|---|
| Windows | `%APPDATA%\茶话间\logs` |
| Linux / UOS / Kylin | `${XDG_CONFIG_HOME:-~/.config}/茶话间/logs` |
| macOS | `~/Library/Application Support/茶话间/logs` |

Development instances use `PANTRY_USER_DATA/logs` when overridden. Restarted apps can export retained previous-run records. An unclean marker does not establish a crash cause; native crashes/power loss may leave no stack. If logging fails, bounded in-memory records last until exit and the summary reports persistence errors. Packaging runs only during export, with no per-frame logging or continuous performance monitoring.

import type DatabaseT from 'better-sqlite3'

// 库表迁移：PRAGMA user_version 递增（tech-design §5）。
// 只追加新迁移，永不修改已发布的旧迁移。本文件只引类型，不引驱动运行时。

export const MIGRATIONS: ReadonlyArray<string> = [
  // v1：发现层 + 消息层地基
  `
  CREATE TABLE peers (
    node_id     TEXT PRIMARY KEY,
    nick        TEXT NOT NULL,
    remark      TEXT,                -- 本地备注名（F-DISC-9），不入协议
    company     TEXT NOT NULL DEFAULT '',
    dept        TEXT NOT NULL DEFAULT '',
    team        TEXT NOT NULL DEFAULT '',
    avatar      INTEGER NOT NULL DEFAULT -1,
    host        TEXT NOT NULL DEFAULT '',
    platform    TEXT NOT NULL DEFAULT 'linux',
    ip          TEXT NOT NULL DEFAULT '',
    udp_port    INTEGER NOT NULL DEFAULT 0,
    tcp_port    INTEGER NOT NULL DEFAULT 0,
    profile_rev INTEGER NOT NULL DEFAULT 0,
    caps        TEXT NOT NULL DEFAULT '[]',
    ver         TEXT NOT NULL DEFAULT '',
    first_seen  INTEGER NOT NULL,
    last_seen   INTEGER NOT NULL
  );
  CREATE INDEX idx_peers_last_seen ON peers(last_seen);

  CREATE TABLE conversations (
    id               TEXT PRIMARY KEY,
    type             TEXT NOT NULL,            -- 'single' | 'group'
    peer_or_group_id TEXT NOT NULL,
    last_ts          INTEGER NOT NULL DEFAULT 0,
    unread           INTEGER NOT NULL DEFAULT 0,
    pinned           INTEGER NOT NULL DEFAULT 0,
    muted            INTEGER NOT NULL DEFAULT 0,
    draft            TEXT NOT NULL DEFAULT ''
  );
  CREATE UNIQUE INDEX idx_conv_target ON conversations(type, peer_or_group_id);

  CREATE TABLE messages (
    id        TEXT PRIMARY KEY,                -- 协议 msgId，全局唯一（去重/撤回/补发的锚点）
    conv_id   TEXT NOT NULL,
    sender_id TEXT NOT NULL,
    is_mine   INTEGER NOT NULL,
    kind      TEXT NOT NULL,                   -- text | image | sticker | group-text ...
    content   TEXT NOT NULL DEFAULT '',
    file_ref  TEXT,                            -- JSON
    ts        INTEGER NOT NULL,
    seq       INTEGER NOT NULL,                -- 本地单调递增，时钟漂移兜底排序
    status    TEXT NOT NULL                    -- sending | sent | queued | failed | recalled
  );
  CREATE INDEX idx_messages_conv ON messages(conv_id, ts, seq);

  CREATE VIRTUAL TABLE messages_fts USING fts5(
    msg_id UNINDEXED,
    text                                        -- 入库时中文已按字预切（store/fts.ts）
  );

  CREATE TABLE send_queue (
    msg_id   TEXT PRIMARY KEY,
    peer_id  TEXT NOT NULL,
    envelope TEXT NOT NULL,                     -- 完整信封 JSON，上线后原样补发
    created  INTEGER NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX idx_queue_peer ON send_queue(peer_id, created);

  CREATE TABLE dedup (
    msg_id  TEXT PRIMARY KEY,
    recv_ts INTEGER NOT NULL
  );
  CREATE INDEX idx_dedup_ts ON dedup(recv_ts);
  `,

  // v2：文件传输记录（v0.2）
  `
  CREATE TABLE transfers (
    transfer_id TEXT PRIMARY KEY,
    msg_id      TEXT NOT NULL,
    peer_id     TEXT NOT NULL,
    direction   TEXT NOT NULL,              -- 'in' | 'out'
    files       TEXT NOT NULL DEFAULT '{}', -- 服务层 JSON：{name, savedPath?}
    status      TEXT NOT NULL,              -- offering|accepted|done|declined|canceled|failed
    bytes_done  INTEGER NOT NULL DEFAULT 0,
    total       INTEGER NOT NULL DEFAULT 0,
    ts          INTEGER NOT NULL
  );
  CREATE INDEX idx_transfers_status ON transfers(status);
  `,

  // v3：补发队列改复合主键（群消息同一 msgId 给多个收件人各排一条，§7.4）
  `
  CREATE TABLE send_queue_v2 (
    msg_id   TEXT NOT NULL,
    peer_id  TEXT NOT NULL,
    envelope TEXT NOT NULL,
    created  INTEGER NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (msg_id, peer_id)
  );
  INSERT INTO send_queue_v2 (msg_id, peer_id, envelope, created, attempts)
    SELECT msg_id, peer_id, envelope, created, attempts FROM send_queue;
  DROP TABLE send_queue;
  ALTER TABLE send_queue_v2 RENAME TO send_queue;
  CREATE INDEX idx_queue_peer ON send_queue(peer_id, created);
  `,

  // v4：讨论组元数据（§7.4）
  `
  CREATE TABLE groups (
    group_id   TEXT PRIMARY KEY,
    name       TEXT NOT NULL,
    members    TEXT NOT NULL DEFAULT '[]',  -- JSON: nodeId[]
    rev        INTEGER NOT NULL,
    updated_by TEXT NOT NULL DEFAULT '',
    updated_ts INTEGER NOT NULL DEFAULT 0
  );
  `,

  // v5：自定义表情包（F-MSG-7）
  `
  CREATE TABLE stickers (
    id       TEXT PRIMARY KEY,
    path     TEXT NOT NULL,
    w        INTEGER NOT NULL DEFAULT 0,
    h        INTEGER NOT NULL DEFAULT 0,
    animated INTEGER NOT NULL DEFAULT 0,
    sort     INTEGER NOT NULL DEFAULT 0,
    added    INTEGER NOT NULL
  );
  `,

  // v6：群内 @ 本地会话标记（打开会话即清除）
  `
  ALTER TABLE conversations ADD COLUMN mentioned INTEGER NOT NULL DEFAULT 0;
  `,

  // v7：讨论组管理门槛（决议 #27）：创建 IP + 管理密码摘要
  `
  ALTER TABLE groups ADD COLUMN creator_ip TEXT NOT NULL DEFAULT '';
  ALTER TABLE groups ADD COLUMN admin_secret_hash TEXT NOT NULL DEFAULT '';
  `,

  // v8：讨论组管理密码提示（决议 #30）：仅展示，不参与鉴权
  `
  ALTER TABLE groups ADD COLUMN admin_hint TEXT NOT NULL DEFAULT '';
  `,

  // v9：无密码群多网卡管理校验（决议 #113）：记录创建者 nodeId
  `
  ALTER TABLE groups ADD COLUMN creator_id TEXT NOT NULL DEFAULT '';
  UPDATE groups
    SET creator_id = updated_by
    WHERE admin_secret_hash = '' AND creator_id = '' AND updated_by <> '';
  `,

  // v10：消息 seq 索引（决议 #200 / OPT-5）：MAX(seq) 取号与按 seq 分页/预览不再全表扫
  `
  CREATE INDEX idx_messages_seq ON messages(seq);
  CREATE INDEX idx_messages_conv_seq ON messages(conv_id, seq);
  `,

  // v11：讨论组显式群主/管理员角色（决议 #241）
  `
  ALTER TABLE groups ADD COLUMN owner_id TEXT NOT NULL DEFAULT '';
  ALTER TABLE groups ADD COLUMN admin_ids TEXT NOT NULL DEFAULT '[]';
  `,

  // v12：自定义用户/群头像内容哈希（决议 #243）
  `
  ALTER TABLE peers ADD COLUMN avatar_hash TEXT NOT NULL DEFAULT '';
  ALTER TABLE groups ADD COLUMN avatar_hash TEXT NOT NULL DEFAULT '';
  `,

  // v13：普通文件 24 小时领取期限与可重启恢复的出站源清单（决议 #263）
  `
  ALTER TABLE transfers ADD COLUMN expires_at INTEGER NOT NULL DEFAULT 0;
  CREATE INDEX idx_transfers_expiry ON transfers(expires_at, status);

  CREATE TABLE outgoing_file_manifests (
    msg_id     TEXT PRIMARY KEY,
    files      TEXT NOT NULL,
    expires_at INTEGER NOT NULL
  );
  `,

  // v14：共享文件柜按联系人例外（决议 #271/#277）
  // 只存与默认档不同的例外；恢复"跟随默认"即删行。共享根与默认档在 config.json，不入库。
  `
  CREATE TABLE share_grants (
    node_id    TEXT PRIMARY KEY,
    mode       TEXT NOT NULL,              -- 'off' | 'read' | 'write'
    updated_ts INTEGER NOT NULL
  );
  `,

  // v15：群聊引用回复（群消息可选携带被引用消息 id）
  `
  ALTER TABLE messages ADD COLUMN reply_to TEXT;
  `,

  // v16：群简介与群公告（群主、管理员或正确密码持有者可设置）
  `
  ALTER TABLE groups ADD COLUMN description TEXT NOT NULL DEFAULT '';
  ALTER TABLE groups ADD COLUMN announce TEXT NOT NULL DEFAULT '';
  `,

  // v17：本机 ACP Agent（独立表；不改群聊/消息/peers 语义）
  // 只存启动配置，不存凭据；env_names 只存变量名。
  `
  CREATE TABLE agent_agents (
    id            TEXT PRIMARY KEY,
    name          TEXT NOT NULL,
    command       TEXT NOT NULL,
    args          TEXT NOT NULL DEFAULT '[]',
    cwd           TEXT NOT NULL DEFAULT '',
    version       TEXT NOT NULL DEFAULT '',
    source        TEXT NOT NULL DEFAULT 'path',
    probe_error   TEXT NOT NULL DEFAULT '',
    env_names     TEXT NOT NULL DEFAULT '[]',
    enabled       INTEGER NOT NULL DEFAULT 1,
    created_ts    INTEGER NOT NULL,
    last_used_ts  INTEGER NOT NULL DEFAULT 0,
    last_probe_ts INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE agent_sessions (
    id             TEXT PRIMARY KEY,
    agent_id       TEXT NOT NULL,
    acp_session_id TEXT,
    cwd            TEXT NOT NULL,
    title          TEXT NOT NULL DEFAULT '',
    status         TEXT NOT NULL,
    created_ts     INTEGER NOT NULL,
    updated_ts     INTEGER NOT NULL
  );
  CREATE INDEX idx_agent_sessions_agent ON agent_sessions(agent_id, updated_ts);

  CREATE TABLE agent_runs (
    id          TEXT PRIMARY KEY,
    session_id  TEXT NOT NULL,
    prompt      TEXT NOT NULL,
    stop_reason TEXT,
    started_ts  INTEGER NOT NULL,
    ended_ts    INTEGER,
    error       TEXT
  );
  CREATE INDEX idx_agent_runs_session ON agent_runs(session_id, started_ts);

  CREATE TABLE agent_audit (
    id           TEXT PRIMARY KEY,
    run_id       TEXT NOT NULL DEFAULT '',
    ts           INTEGER NOT NULL,
    method       TEXT NOT NULL,
    tool_call_id TEXT,
    option_kind  TEXT,
    decision     TEXT NOT NULL,
    path         TEXT,
    command      TEXT,
    detail       TEXT
  );
  CREATE INDEX idx_agent_audit_ts ON agent_audit(ts);
  `,

  // v18：协调式 Agent 编码任务、执行步骤与可恢复时间线。
  `
  CREATE TABLE agent_tasks (
    id                  TEXT PRIMARY KEY CHECK(length(id) BETWEEN 1 AND 64),
    prompt              TEXT NOT NULL CHECK(length(prompt) BETWEEN 1 AND 128000),
    repo_root           TEXT NOT NULL,
    source_branch       TEXT NOT NULL,
    base_commit         TEXT NOT NULL,
    worktree_path       TEXT NOT NULL,
    task_branch         TEXT NOT NULL,
    coordinator_agent_id TEXT NOT NULL,
    team_agent_ids      TEXT NOT NULL DEFAULT '[]',
    status              TEXT NOT NULL CHECK(status IN ('draft','planning','awaiting_approval','running','review','paused','completed','failed','cancelled')),
    plan_json           TEXT,
    review_round        INTEGER NOT NULL DEFAULT 0 CHECK(review_round BETWEEN 0 AND 2),
    error               TEXT,
    created_ts          INTEGER NOT NULL,
    updated_ts          INTEGER NOT NULL
  );
  CREATE INDEX idx_agent_tasks_updated ON agent_tasks(updated_ts DESC);

  CREATE TABLE agent_task_steps (
    id              TEXT PRIMARY KEY CHECK(length(id) BETWEEN 1 AND 64),
    task_id         TEXT NOT NULL REFERENCES agent_tasks(id) ON DELETE CASCADE,
    ordinal         INTEGER NOT NULL CHECK(ordinal BETWEEN 0 AND 4),
    role            TEXT NOT NULL CHECK(role IN ('research','implement','review')),
    agent_id        TEXT NOT NULL CHECK(length(agent_id) BETWEEN 1 AND 64),
    title           TEXT NOT NULL CHECK(length(title) BETWEEN 1 AND 500),
    input           TEXT NOT NULL CHECK(length(input) <= 32000),
    expected_output TEXT NOT NULL CHECK(length(expected_output) <= 8000),
    depends_on      TEXT NOT NULL DEFAULT '[]',
    status          TEXT NOT NULL CHECK(status IN ('queued','running','awaiting_approval','completed','failed','cancelled')),
    attempt         INTEGER NOT NULL DEFAULT 0 CHECK(attempt BETWEEN 0 AND 3),
    session_id      TEXT,
    run_id          TEXT,
    result          TEXT NOT NULL DEFAULT '',
    error           TEXT,
    created_ts      INTEGER NOT NULL,
    updated_ts      INTEGER NOT NULL,
    UNIQUE(task_id, ordinal)
  );
  CREATE INDEX idx_agent_task_steps_task ON agent_task_steps(task_id, ordinal);

  CREATE TABLE agent_task_events (
    id         TEXT PRIMARY KEY CHECK(length(id) BETWEEN 1 AND 64),
    task_id    TEXT NOT NULL REFERENCES agent_tasks(id) ON DELETE CASCADE,
    step_id    TEXT REFERENCES agent_task_steps(id) ON DELETE SET NULL,
    kind       TEXT NOT NULL CHECK(length(kind) BETWEEN 1 AND 48),
    agent_id   TEXT,
    text       TEXT NOT NULL CHECK(length(text) <= 32000),
    created_ts INTEGER NOT NULL
  );
  CREATE INDEX idx_agent_task_events_order ON agent_task_events(task_id, created_ts, id);
  `,

  // v19：用户为本机 ACP Agent 配置的展示名称、简介与角色提示词。
  `
  ALTER TABLE agent_agents ADD COLUMN display_name TEXT NOT NULL DEFAULT '';
  ALTER TABLE agent_agents ADD COLUMN description TEXT NOT NULL DEFAULT '';
  ALTER TABLE agent_agents ADD COLUMN instructions TEXT NOT NULL DEFAULT '';
  `,

  // v20：每个 Agent 可指定模型（空串 = 使用 CLI 默认；会话建立后经 ACP 切换）。
  `
  ALTER TABLE agent_agents ADD COLUMN model TEXT NOT NULL DEFAULT '';
  `,

  // v21：任务支持普通目录模式（git 任务沿用 worktree 字段；普通目录模式这些字段为空/占位）。
  `
  ALTER TABLE agent_tasks ADD COLUMN mode TEXT NOT NULL DEFAULT 'git'
    CHECK(mode IN ('git','plain'));
  `,

  // v22：个人/共享任务记录（独立于 Agent 编码任务；owner_node_id 区分本机任务与只读副本）。
  `
  CREATE TABLE work_task_projects (
    id            TEXT NOT NULL CHECK(length(id) BETWEEN 1 AND 64),
    owner_node_id TEXT NOT NULL CHECK(length(owner_node_id) BETWEEN 1 AND 64),
    name          TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 100),
    created_ts    INTEGER NOT NULL,
    updated_ts    INTEGER NOT NULL,
    PRIMARY KEY (owner_node_id, id)
  );
  CREATE INDEX idx_work_task_projects_owner ON work_task_projects(owner_node_id, updated_ts DESC);

  CREATE TABLE work_tasks (
    id            TEXT NOT NULL CHECK(length(id) BETWEEN 1 AND 64),
    owner_node_id TEXT NOT NULL CHECK(length(owner_node_id) BETWEEN 1 AND 64),
    project_id    TEXT NOT NULL CHECK(length(project_id) BETWEEN 1 AND 64),
    title         TEXT NOT NULL CHECK(length(title) BETWEEN 1 AND 200),
    description   TEXT NOT NULL DEFAULT '' CHECK(length(description) <= 8000),
    start_date    TEXT,
    due_date      TEXT,
    status        TEXT NOT NULL CHECK(status IN ('not_started','in_progress','completed')),
    revision      INTEGER NOT NULL DEFAULT 1 CHECK(revision >= 1),
    active        INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
    created_ts    INTEGER NOT NULL,
    updated_ts    INTEGER NOT NULL,
    PRIMARY KEY (owner_node_id, id)
  );
  CREATE INDEX idx_work_tasks_owner_updated ON work_tasks(owner_node_id, updated_ts DESC);
  CREATE INDEX idx_work_tasks_project ON work_tasks(owner_node_id, project_id);

  CREATE TABLE work_task_shares (
    task_id         TEXT NOT NULL CHECK(length(task_id) BETWEEN 1 AND 64),
    peer_id         TEXT NOT NULL CHECK(length(peer_id) BETWEEN 1 AND 64),
    revision        INTEGER NOT NULL DEFAULT 1 CHECK(revision >= 1),
    last_message_id TEXT,
    delivery_state  TEXT NOT NULL CHECK(delivery_state IN ('sent','queued','failed','unsupported','revoked')),
    created_ts      INTEGER NOT NULL,
    updated_ts      INTEGER NOT NULL,
    PRIMARY KEY (task_id, peer_id)
  );
  CREATE INDEX idx_work_task_shares_peer ON work_task_shares(peer_id);
  `,

  // v23：任务提醒。due_reminded_on 记录本机最近一次到期提醒日期；汇总表记录每日逾期提醒去重。
  `
  ALTER TABLE work_tasks ADD COLUMN due_reminded_on TEXT;
  CREATE TABLE work_task_reminder_state (
    key        TEXT PRIMARY KEY CHECK(length(key) BETWEEN 1 AND 64),
    value      TEXT NOT NULL CHECK(length(value) BETWEEN 1 AND 64),
    updated_ts INTEGER NOT NULL
  );
  `,

  // v24：本地消息收藏 + 任务指派。
  `
  CREATE TABLE message_favorites (
    msg_id     TEXT PRIMARY KEY CHECK(length(msg_id) BETWEEN 1 AND 64),
    conv_id    TEXT NOT NULL CHECK(length(conv_id) BETWEEN 1 AND 128),
    created_ts INTEGER NOT NULL
  );
  CREATE INDEX idx_message_favorites_created ON message_favorites(created_ts DESC);

  ALTER TABLE work_tasks ADD COLUMN assignee_node_id TEXT;
  ALTER TABLE work_tasks ADD COLUMN assignment_state TEXT
    CHECK(assignment_state IS NULL OR assignment_state IN ('pending','accepted','declined'));
  `,

  // v25：小树林论坛。帖子/回复用墓碑删除；回应按「目标 + 节点」唯一；附件只存路径与哈希。
  `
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
    reply_count    INTEGER NOT NULL DEFAULT 0,
    last_reply_ts  INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX idx_forum_posts_board ON forum_posts(deleted, board, updated_ts DESC);
  CREATE INDEX idx_forum_posts_author ON forum_posts(author_node_id, created_ts DESC);

  CREATE TABLE forum_replies (
    id             TEXT PRIMARY KEY CHECK(length(id) BETWEEN 1 AND 64),
    post_id        TEXT NOT NULL REFERENCES forum_posts(id) ON DELETE CASCADE,
    body           TEXT NOT NULL CHECK(length(body) <= 20000),
    author_node_id TEXT NOT NULL CHECK(length(author_node_id) BETWEEN 1 AND 64),
    identity       TEXT NOT NULL CHECK(identity IN ('real','alias','anon')),
    display_name   TEXT NOT NULL CHECK(length(display_name) BETWEEN 1 AND 40),
    anon_handle    TEXT,
    alias_id       TEXT,
    reply_to_seq   INTEGER,
    revision       INTEGER NOT NULL DEFAULT 1 CHECK(revision >= 1),
    created_ts     INTEGER NOT NULL,
    updated_ts     INTEGER NOT NULL,
    deleted        INTEGER NOT NULL DEFAULT 0 CHECK(deleted IN (0,1)),
    sync_state     TEXT NOT NULL DEFAULT 'pending' CHECK(sync_state IN ('pending','synced'))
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

  CREATE TABLE forum_reactions (
    target_kind   TEXT NOT NULL CHECK(target_kind IN ('post','reply')),
    target_id     TEXT NOT NULL CHECK(length(target_id) BETWEEN 1 AND 64),
    emoji         TEXT NOT NULL CHECK(length(emoji) BETWEEN 1 AND 16),
    actor_node_id TEXT NOT NULL CHECK(length(actor_node_id) BETWEEN 1 AND 64),
    actor_key     TEXT NOT NULL,
    identity      TEXT NOT NULL CHECK(identity IN ('real','alias','anon')),
    display_name  TEXT NOT NULL CHECK(length(display_name) BETWEEN 1 AND 40),
    created_ts    INTEGER NOT NULL,
    updated_ts    INTEGER NOT NULL,
    PRIMARY KEY (target_kind, target_id, actor_node_id)
  );
  CREATE INDEX idx_forum_reactions_target ON forum_reactions(target_kind, target_id);

  CREATE TABLE forum_reads (
    post_id    TEXT PRIMARY KEY CHECK(length(post_id) BETWEEN 1 AND 64),
    read_ts    INTEGER NOT NULL,
    last_seq   INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE forum_hidden (
    post_id    TEXT PRIMARY KEY CHECK(length(post_id) BETWEEN 1 AND 64),
    created_ts INTEGER NOT NULL
  );

  CREATE TABLE forum_blocks (
    author_key TEXT PRIMARY KEY CHECK(length(author_key) BETWEEN 1 AND 128),
    created_ts INTEGER NOT NULL
  );

  CREATE TABLE forum_sync_peers (
    peer_id      TEXT PRIMARY KEY CHECK(length(peer_id) BETWEEN 1 AND 64),
    last_sync_ts INTEGER NOT NULL DEFAULT 0,
    last_ok_ts   INTEGER
  );

  CREATE VIRTUAL TABLE forum_fts USING fts5(
    post_id UNINDEXED,
    title,
    body,
    replies
  );

  CREATE TABLE forum_meta (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  `,

  // v26：论坛帖子浏览量本机计数（1.15.0 首版；v27 改为按节点的浏览足迹，此列保留不再使用）
  `
  ALTER TABLE forum_posts ADD COLUMN view_count INTEGER NOT NULL DEFAULT 0;
  `,

  // v27：论坛浏览足迹。每个节点对每帖只记一次（PK 去重），作者本人不计入；
  // 浏览数由足迹行数算出，随 P2P 同步，因此「别人看过」才会 +1。
  // 与 v26 的 view_count 无关：那列只在本机自增，会把自己打开也算进去。
  `
  CREATE TABLE forum_views (
    post_id   TEXT NOT NULL CHECK(length(post_id) BETWEEN 1 AND 64),
    node_id   TEXT NOT NULL CHECK(length(node_id) BETWEEN 1 AND 64),
    viewed_ts INTEGER NOT NULL,
    PRIMARY KEY (post_id, node_id)
  );
  CREATE INDEX idx_forum_views_post ON forum_views(post_id, viewed_ts DESC);
  `,

  // v28：论坛同步改用本机单调序号（forum_changes 日志）。
  // 旧版拿「对方数据的最大时间戳」当游标，两台机器时钟一偏，离线期间的新帖会被永久跳过。
  // 序号只在本机自增，与时钟无关；每对节点各记「已发/已收」两个游标，重启后可续传。
  `
  CREATE TABLE forum_changes (
    seq           INTEGER PRIMARY KEY AUTOINCREMENT,
    kind          TEXT NOT NULL CHECK(kind IN ('post','reply','reaction','view')),
    target_id     TEXT NOT NULL CHECK(length(target_id) BETWEEN 1 AND 64),
    actor_node_id TEXT NOT NULL CHECK(length(actor_node_id) BETWEEN 1 AND 64),
    at            INTEGER NOT NULL
  );
  CREATE INDEX idx_forum_changes_seq ON forum_changes(seq);

  ALTER TABLE forum_sync_peers ADD COLUMN recv_seq INTEGER NOT NULL DEFAULT 0;
  `,

  // v29：把 v28 之前就存在的帖子/回复/回应/浏览足迹回填进变更日志。
  // v28 只记录「此后新写入」的内容：1.15.0 发的帖子从未进过 forum_changes，
  // watermark() 为 0，changesSince() 恒空 —— 同事升级后看到的是空论坛。
  // 回填后这些历史内容也会按序号补推给对端。
  `
  INSERT INTO forum_changes (kind, target_id, actor_node_id, at)
  SELECT 'post', id, author_node_id, updated_ts FROM forum_posts
   WHERE NOT EXISTS (
     SELECT 1 FROM forum_changes c WHERE c.kind = 'post' AND c.target_id = forum_posts.id
   )
   ORDER BY updated_ts ASC;

  INSERT INTO forum_changes (kind, target_id, actor_node_id, at)
  SELECT 'reply', id, author_node_id, updated_ts FROM forum_replies
   WHERE NOT EXISTS (
     SELECT 1 FROM forum_changes c WHERE c.kind = 'reply' AND c.target_id = forum_replies.id
   )
   ORDER BY updated_ts ASC;

  INSERT INTO forum_changes (kind, target_id, actor_node_id, at)
  SELECT 'reaction', target_id, actor_node_id, updated_ts FROM forum_reactions
   WHERE NOT EXISTS (
     SELECT 1 FROM forum_changes c
      WHERE c.kind = 'reaction' AND c.target_id = forum_reactions.target_id
        AND c.actor_node_id = forum_reactions.actor_node_id
   )
   ORDER BY updated_ts ASC;

  INSERT INTO forum_changes (kind, target_id, actor_node_id, at)
  SELECT 'view', post_id, node_id, viewed_ts FROM forum_views
   WHERE NOT EXISTS (
     SELECT 1 FROM forum_changes c
      WHERE c.kind = 'view' AND c.target_id = forum_views.post_id
        AND c.actor_node_id = forum_views.node_id
   )
   ORDER BY viewed_ts ASC;
  `
]

export function applyMigrations(db: DatabaseT.Database): void {
  const current = db.pragma('user_version', { simple: true }) as number
  for (let v = current; v < MIGRATIONS.length; v++) {
    db.exec('BEGIN')
    try {
      db.exec(MIGRATIONS[v])
      db.pragma(`user_version = ${v + 1}`)
      db.exec('COMMIT')
    } catch (err) {
      db.exec('ROLLBACK')
      throw err
    }
  }
}

import type {
  AiQuota,
  Channel,
  Conversation,
  KnowledgeEntry,
  Message,
  MessageAction,
  MessageDirection,
  MessageStatus,
  Rule,
  Settings,
} from '../shared/types'

export const PRIMARY_WORKSPACE = 'primary'

export const DEFAULT_SETTINGS: Settings = {
  enabled: true,
  autoComments: true,
  autoPrivateReplies: true,
  autoDms: true,
  autoStories: true,
  replyMode: 'auto',
  persona:
    'صمیمی، محترم و کوتاه. مثل ادمین خوش‌برخورد یک کسب‌وکار کوچک حرف می‌زنم و همیشه راه حل پیشنهاد می‌دهم.',
  language: 'auto',
  fallbackReply: 'ممنون که پیام دادی! 🙌 تیم ما به‌زودی همین‌جا جوابت را می‌دهد.',
  blacklist: [],
  businessHoursEnabled: false,
  businessHoursStart: '09:00',
  businessHoursEnd: '22:00',
  timezoneOffset: 210,
  offlineReply: '',
  aiModel: '',
}

const schema = [
  `CREATE TABLE IF NOT EXISTS workspaces (
    id TEXT PRIMARY KEY,
    owner_sub TEXT,
    ig_user_id TEXT,
    ig_username TEXT,
    login_type TEXT NOT NULL DEFAULT 'instagram',
    page_id TEXT,
    access_token TEXT,
    verify_token TEXT,
    app_secret TEXT,
    connected_at INTEGER,
    created_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS settings (
    workspace_id TEXT PRIMARY KEY,
    enabled INTEGER NOT NULL DEFAULT 1,
    auto_comments INTEGER NOT NULL DEFAULT 1,
    auto_private_replies INTEGER NOT NULL DEFAULT 1,
    auto_dms INTEGER NOT NULL DEFAULT 1,
    auto_stories INTEGER NOT NULL DEFAULT 1,
    reply_mode TEXT NOT NULL DEFAULT 'auto',
    persona TEXT NOT NULL DEFAULT '',
    language TEXT NOT NULL DEFAULT 'auto',
    fallback_reply TEXT NOT NULL DEFAULT '',
    blacklist TEXT NOT NULL DEFAULT '[]',
    business_hours_enabled INTEGER NOT NULL DEFAULT 0,
    business_hours_start TEXT NOT NULL DEFAULT '09:00',
    business_hours_end TEXT NOT NULL DEFAULT '22:00',
    timezone_offset INTEGER NOT NULL DEFAULT 210,
    offline_reply TEXT NOT NULL DEFAULT '',
    ai_model TEXT NOT NULL DEFAULT '',
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS knowledge (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    title TEXT NOT NULL,
    content TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS knowledge_workspace ON knowledge(workspace_id, created_at)`,
  `CREATE TABLE IF NOT EXISTS rules (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    keyword TEXT NOT NULL,
    answer TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS rules_workspace ON rules(workspace_id, created_at)`,
  `CREATE TABLE IF NOT EXISTS conversations (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    channel TEXT NOT NULL,
    participant_id TEXT NOT NULL,
    participant_name TEXT NOT NULL DEFAULT '',
    last_message_at INTEGER NOT NULL,
    unread INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS conversations_participant ON conversations(workspace_id, channel, participant_id)`,
  `CREATE INDEX IF NOT EXISTS conversations_recent ON conversations(workspace_id, last_message_at DESC)`,
  `CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    conversation_id TEXT NOT NULL,
    direction TEXT NOT NULL,
    channel TEXT NOT NULL,
    text TEXT NOT NULL,
    status TEXT NOT NULL,
    action TEXT,
    target_id TEXT,
    external_id TEXT,
    error TEXT,
    created_at INTEGER NOT NULL
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS messages_external ON messages(workspace_id, external_id)`,
  `CREATE INDEX IF NOT EXISTS messages_conversation ON messages(conversation_id, created_at)`,
  `CREATE INDEX IF NOT EXISTS messages_workspace_created ON messages(workspace_id, created_at)`,
  `CREATE TABLE IF NOT EXISTS admins (
    id TEXT PRIMARY KEY,
    username TEXT NOT NULL UNIQUE,
    display_name TEXT NOT NULL DEFAULT '',
    role TEXT NOT NULL DEFAULT 'admin',
    password_hash TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    last_login_at INTEGER
  )`,
  `CREATE TABLE IF NOT EXISTS admin_sessions (
    token_hash TEXT PRIMARY KEY,
    admin_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS admin_sessions_admin ON admin_sessions(admin_id)`,
  `CREATE TABLE IF NOT EXISTS login_throttle (
    username TEXT NOT NULL,
    ip TEXT NOT NULL,
    failures INTEGER NOT NULL DEFAULT 0,
    window_start INTEGER NOT NULL,
    PRIMARY KEY (username, ip)
  )`,
  `CREATE TABLE IF NOT EXISTS activity_log (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    external_id TEXT NOT NULL,
    channel TEXT NOT NULL,
    status TEXT NOT NULL,
    detail TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS ai_status (
    workspace_id TEXT PRIMARY KEY,
    ok INTEGER NOT NULL DEFAULT 0,
    status INTEGER,
    message TEXT NOT NULL DEFAULT '',
    model TEXT NOT NULL DEFAULT '',
    checked_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS ai_quota (
    workspace_id TEXT PRIMARY KEY,
    requests_limit INTEGER,
    requests_remaining INTEGER,
    tokens_limit INTEGER,
    tokens_remaining INTEGER,
    reset_requests TEXT NOT NULL DEFAULT '',
    reset_tokens TEXT NOT NULL DEFAULT '',
    updated_at INTEGER NOT NULL
  )`,
]

const ready = new WeakMap<D1Database, Promise<void>>()
export function ensureSchema(db: D1Database): Promise<void> {
  let pending = ready.get(db)
  if (!pending) {
    pending = db
      .batch(schema.map((sql) => db.prepare(sql)))
      .then(() => undefined)
      .catch((error) => {
        ready.delete(db)
        throw error
      })
    ready.set(db, pending)
  }
  return pending
}

export type WorkspaceRow = {
  id: string
  owner_sub: string | null
  ig_user_id: string | null
  ig_username: string | null
  login_type: string
  page_id: string | null
  access_token: string | null
  verify_token: string | null
  app_secret: string | null
  connected_at: number | null
  created_at: number
}

export type SettingsRow = {
  workspace_id: string
  enabled: number
  auto_comments: number
  auto_private_replies: number
  auto_dms: number
  auto_stories: number
  reply_mode: string
  persona: string
  language: string
  fallback_reply: string
  blacklist: string
  business_hours_enabled: number
  business_hours_start: string
  business_hours_end: string
  timezone_offset: number
  offline_reply: string
  ai_model: string
  updated_at: number
}

const bool = (value: number | null | undefined, fallback: boolean) =>
  value === null || value === undefined ? fallback : value === 1

function parseBlacklist(raw: string): string[] {
  try {
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === 'string').slice(0, 100)
      : []
  } catch {
    return []
  }
}

export function mapSettings(row: SettingsRow): Settings {
  return {
    enabled: bool(row.enabled, true),
    autoComments: bool(row.auto_comments, true),
    autoPrivateReplies: bool(row.auto_private_replies, true),
    autoDms: bool(row.auto_dms, true),
    autoStories: bool(row.auto_stories, true),
    replyMode: row.reply_mode === 'draft' ? 'draft' : 'auto',
    persona: row.persona,
    language:
      row.language === 'fa' || row.language === 'en' ? row.language : 'auto',
    fallbackReply: row.fallback_reply,
    blacklist: parseBlacklist(row.blacklist),
    businessHoursEnabled: bool(row.business_hours_enabled, false),
    businessHoursStart: row.business_hours_start,
    businessHoursEnd: row.business_hours_end,
    timezoneOffset: Number.isFinite(row.timezone_offset)
      ? row.timezone_offset
      : 210,
    offlineReply: row.offline_reply,
    aiModel: row.ai_model,
  }
}

export function findWorkspace(db: D1Database): Promise<WorkspaceRow | null> {
  return db
    .prepare('SELECT * FROM workspaces WHERE id = ?')
    .bind(PRIMARY_WORKSPACE)
    .first<WorkspaceRow>()
}

export async function ensureWorkspace(
  db: D1Database,
  ownerSub: string,
): Promise<WorkspaceRow> {
  const existing = await findWorkspace(db)
  if (!existing) {
    const now = Date.now()
    await db.batch([
      db
        .prepare(
          'INSERT OR IGNORE INTO workspaces (id, owner_sub, login_type, created_at) VALUES (?, ?, ?, ?)',
        )
        .bind(PRIMARY_WORKSPACE, ownerSub, 'instagram', now),
      db
        .prepare(
          'INSERT OR IGNORE INTO settings (workspace_id, persona, fallback_reply, updated_at) VALUES (?, ?, ?, ?)',
        )
        .bind(
          PRIMARY_WORKSPACE,
          DEFAULT_SETTINGS.persona,
          DEFAULT_SETTINGS.fallbackReply,
          now,
        ),
    ])
    const created = await findWorkspace(db)
    if (!created) throw new Error('Could not create the workspace.')
    return created
  }
  if (!existing.owner_sub) {
    await db
      .prepare(
        'UPDATE workspaces SET owner_sub = ? WHERE id = ? AND owner_sub IS NULL',
      )
      .bind(ownerSub, PRIMARY_WORKSPACE)
      .run()
    return { ...existing, owner_sub: ownerSub }
  }
  return existing
}

export async function loadSettings(
  db: D1Database,
  workspaceId: string,
): Promise<Settings> {
  const row = await db
    .prepare('SELECT * FROM settings WHERE workspace_id = ?')
    .bind(workspaceId)
    .first<SettingsRow>()
  return row ? mapSettings(row) : DEFAULT_SETTINGS
}

export async function saveSettings(
  db: D1Database,
  workspaceId: string,
  settings: Settings,
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO settings (
        workspace_id, enabled, auto_comments, auto_private_replies, auto_dms,
        auto_stories, reply_mode, persona, language, fallback_reply, blacklist,
        business_hours_enabled, business_hours_start, business_hours_end,
        timezone_offset, offline_reply, ai_model, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(workspace_id) DO UPDATE SET
        enabled = excluded.enabled,
        auto_comments = excluded.auto_comments,
        auto_private_replies = excluded.auto_private_replies,
        auto_dms = excluded.auto_dms,
        auto_stories = excluded.auto_stories,
        reply_mode = excluded.reply_mode,
        persona = excluded.persona,
        language = excluded.language,
        fallback_reply = excluded.fallback_reply,
        blacklist = excluded.blacklist,
        business_hours_enabled = excluded.business_hours_enabled,
        business_hours_start = excluded.business_hours_start,
        business_hours_end = excluded.business_hours_end,
        timezone_offset = excluded.timezone_offset,
        offline_reply = excluded.offline_reply,
        ai_model = excluded.ai_model,
        updated_at = excluded.updated_at`,
    )
    .bind(
      workspaceId,
      settings.enabled ? 1 : 0,
      settings.autoComments ? 1 : 0,
      settings.autoPrivateReplies ? 1 : 0,
      settings.autoDms ? 1 : 0,
      settings.autoStories ? 1 : 0,
      settings.replyMode,
      settings.persona,
      settings.language,
      settings.fallbackReply,
      JSON.stringify(settings.blacklist),
      settings.businessHoursEnabled ? 1 : 0,
      settings.businessHoursStart,
      settings.businessHoursEnd,
      settings.timezoneOffset,
      settings.offlineReply,
      settings.aiModel,
      Date.now(),
    )
    .run()
}

/** The newest answer of the AI provider, shown in the panel AI card. */
export type AiStatus = {
  ok: boolean
  status: number | null
  message: string
  model: string
  at: number
}

export async function saveAiStatus(
  db: D1Database,
  workspaceId: string,
  status: { ok: boolean; status: number | null; message: string; model: string },
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO ai_status (workspace_id, ok, status, message, model, checked_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(workspace_id) DO UPDATE SET
         ok = excluded.ok,
         status = excluded.status,
         message = excluded.message,
         model = excluded.model,
         checked_at = excluded.checked_at`,
    )
    .bind(
      workspaceId,
      status.ok ? 1 : 0,
      status.status,
      status.message.slice(0, 400),
      status.model.slice(0, 120),
      Date.now(),
    )
    .run()
}

export async function loadAiStatus(
  db: D1Database,
  workspaceId: string,
): Promise<AiStatus | null> {
  const row = await db
    .prepare('SELECT * FROM ai_status WHERE workspace_id = ?')
    .bind(workspaceId)
    .first<{
      ok: number
      status: number | null
      message: string
      model: string
      checked_at: number
    }>()
  if (!row) return null
  return {
    ok: row.ok === 1,
    status: row.status,
    message: row.message,
    model: row.model,
    at: row.checked_at,
  }
}

/** Saves the remaining allowance the provider reported. */
export async function saveAiQuota(
  db: D1Database,
  workspaceId: string,
  quota: AiQuota,
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO ai_quota (
        workspace_id, requests_limit, requests_remaining, tokens_limit,
        tokens_remaining, reset_requests, reset_tokens, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(workspace_id) DO UPDATE SET
        requests_limit = excluded.requests_limit,
        requests_remaining = excluded.requests_remaining,
        tokens_limit = excluded.tokens_limit,
        tokens_remaining = excluded.tokens_remaining,
        reset_requests = excluded.reset_requests,
        reset_tokens = excluded.reset_tokens,
        updated_at = excluded.updated_at`,
    )
    .bind(
      workspaceId,
      quota.requestsLimit,
      quota.requestsRemaining,
      quota.tokensLimit,
      quota.tokensRemaining,
      quota.resetRequests.slice(0, 40),
      quota.resetTokens.slice(0, 40),
      quota.at,
    )
    .run()
}

export async function loadAiQuota(
  db: D1Database,
  workspaceId: string,
): Promise<AiQuota | null> {
  const row = await db
    .prepare('SELECT * FROM ai_quota WHERE workspace_id = ?')
    .bind(workspaceId)
    .first<{
      requests_limit: number | null
      requests_remaining: number | null
      tokens_limit: number | null
      tokens_remaining: number | null
      reset_requests: string
      reset_tokens: string
      updated_at: number
    }>()
  if (!row) return null
  return {
    requestsLimit: row.requests_limit,
    requestsRemaining: row.requests_remaining,
    tokensLimit: row.tokens_limit,
    tokensRemaining: row.tokens_remaining,
    resetRequests: row.reset_requests,
    resetTokens: row.reset_tokens,
    at: row.updated_at,
  }
}

export type KnowledgeRow = {
  id: string
  title: string
  content: string
  created_at: number
  updated_at: number
}
export const mapKnowledge = (row: KnowledgeRow): KnowledgeEntry => ({
  id: row.id,
  title: row.title,
  content: row.content,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
})

export type RuleRow = {
  id: string
  kind: string
  keyword: string
  answer: string
  created_at: number
}
export const mapRule = (row: RuleRow): Rule => ({
  id: row.id,
  kind: row.kind === 'block' ? 'block' : 'reply',
  keyword: row.keyword,
  answer: row.answer,
  createdAt: row.created_at,
})

export type ConversationRow = {
  id: string
  channel: string
  participant_id: string
  participant_name: string
  last_message_at: number
  unread: number
  last_text: string | null
  last_direction: string | null
}
const asChannel = (value: string): Channel =>
  value === 'dm' || value === 'story' ? value : 'comment'
export const mapConversation = (row: ConversationRow): Conversation => ({
  id: row.id,
  channel: asChannel(row.channel),
  participantId: row.participant_id,
  participantName: row.participant_name,
  lastMessageAt: row.last_message_at,
  unread: row.unread,
  lastText: row.last_text ?? '',
  lastDirection:
    row.last_direction === 'in' || row.last_direction === 'out'
      ? row.last_direction
      : null,
})

export type MessageRow = {
  id: string
  conversation_id: string
  direction: string
  channel: string
  text: string
  status: string
  action: string | null
  error: string | null
  created_at: number
}
export const mapMessage = (row: MessageRow): Message => ({
  id: row.id,
  conversationId: row.conversation_id,
  direction: row.direction === 'out' ? 'out' : 'in',
  channel: asChannel(row.channel),
  text: row.text,
  status: row.status as MessageStatus,
  action: row.action as MessageAction | null,
  error: row.error,
  createdAt: row.created_at,
})

export type NewMessage = {
  workspaceId: string
  conversationId: string
  direction: MessageDirection
  channel: Channel
  text: string
  status: MessageStatus
  action?: MessageAction | null
  targetId?: string | null
  externalId?: string | null
  error?: string | null
}

export async function insertMessage(
  db: D1Database,
  input: NewMessage,
): Promise<Message> {
  const id = crypto.randomUUID()
  const createdAt = Date.now()
  await db
    .prepare(
      `INSERT INTO messages (id, workspace_id, conversation_id, direction, channel, text, status, action, target_id, external_id, error, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      id,
      input.workspaceId,
      input.conversationId,
      input.direction,
      input.channel,
      input.text,
      input.status,
      input.action ?? null,
      input.targetId ?? null,
      input.externalId ?? null,
      input.error ?? null,
      createdAt,
    )
    .run()
  return {
    id,
    conversationId: input.conversationId,
    direction: input.direction,
    channel: input.channel,
    text: input.text,
    status: input.status,
    action: input.action ?? null,
    error: input.error ?? null,
    createdAt,
  }
}

export async function logActivity(
  db: D1Database,
  input: {
    workspaceId: string
    externalId: string
    channel: Channel
    status: string
    detail?: string
  },
): Promise<void> {
  await db
    .prepare(
      'INSERT INTO activity_log (id, workspace_id, external_id, channel, status, detail, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    )
    .bind(
      crypto.randomUUID(),
      input.workspaceId,
      input.externalId,
      input.channel,
      input.status,
      input.detail ?? '',
      Date.now(),
    )
    .run()
}

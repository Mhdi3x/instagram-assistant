import { isSameOriginRequest } from '@freebuff/auth'
import { Hono, type Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import type {
  Channel,
  Language,
  Message,
  Session,
  Settings,
  Stats,
  WorkspaceState,
  AdminAccount,
} from '../shared/types'
import {
  adminView,
  clearAdminSessions,
  clearFailures,
  createSession,
  endSession,
  hashPassword,
  loginBlocked,
  MAX_ADMINS,
  normalizeSetupCode,
  normalizeUsername,
  passwordProblem,
  recordFailure,
  safeEqual,
  sessionAdmin,
  SESSION_COOKIE,
  SESSION_TTL_MS,
  usernameProblem,
  verifyPassword,
  type AdminRow,
} from './admin'
import { aiConfig, checkProvider, modelFor, modelRejected } from './ai'
import { appOrigin, isLocalRequest, type Env } from './auth'
import {
  ensureSchema,
  ensureWorkspace,
  insertMessage,
  loadAiQuota,
  loadAiStatus,
  loadSettings,
  logActivity,
  mapConversation,
  mapKnowledge,
  mapMessage,
  mapRule,
  saveAiQuota,
  saveAiStatus,
  saveSettings,
  type ConversationRow,
  type KnowledgeRow,
  type MessageRow,
  type RuleRow,
  type WorkspaceRow,
} from './db'
import { verifySignature } from './instagram'
import { deliver, handleIncoming, replyTargetFor, type Incoming } from './pipeline'

type AppContext = {
  Bindings: Env
  Variables: {
    admin: AdminAccount
    db: D1Database
    workspace: WorkspaceRow
    settings: Settings
  }
}


const text = (value: unknown, max: number): string =>
  typeof value === 'string' ? value.trim().slice(0, max) : ''
const bool = (value: unknown, fallback: boolean): boolean =>
  typeof value === 'boolean' ? value : fallback
const object = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null

function readSettings(body: unknown, base: Settings): Settings {
  const value = object(body) ?? {}
  const clock = (key: 'businessHoursStart' | 'businessHoursEnd') => {
    const raw = text(value[key], 5)
    return /^([01]\d|2[0-3]):([0-5]\d)$/.test(raw) ? raw : base[key]
  }
  const mode = text(value.replyMode, 10)
  const language = text(value.language, 10)
  const offset = Number(value.timezoneOffset)
  const blacklistRaw = Array.isArray(value.blacklist) ? value.blacklist : null
  const blacklist = blacklistRaw
    ? [
        ...new Set(
          blacklistRaw
            .filter((word): word is string => typeof word === 'string')
            .map((word) => word.trim().slice(0, 60))
            .filter(Boolean),
        ),
      ].slice(0, 100)
    : base.blacklist

  return {
    enabled: bool(value.enabled, base.enabled),
    autoComments: bool(value.autoComments, base.autoComments),
    autoPrivateReplies: bool(value.autoPrivateReplies, base.autoPrivateReplies),
    autoDms: bool(value.autoDms, base.autoDms),
    autoStories: bool(value.autoStories, base.autoStories),
    replyMode: mode === 'draft' ? 'draft' : 'auto',
    persona: text(value.persona, 1000) || base.persona,
    language:
      language === 'fa' || language === 'en'
        ? (language as Language)
        : ('auto' as Language),
    fallbackReply:
      typeof value.fallbackReply === 'string'
        ? text(value.fallbackReply, 500)
        : base.fallbackReply,
    blacklist,
    businessHoursEnabled: bool(
      value.businessHoursEnabled,
      base.businessHoursEnabled,
    ),
    businessHoursStart: clock('businessHoursStart'),
    businessHoursEnd: clock('businessHoursEnd'),
    timezoneOffset: Number.isFinite(offset)
      ? Math.max(-720, Math.min(840, Math.round(offset)))
      : base.timezoneOffset,
    offlineReply:
      typeof value.offlineReply === 'string'
        ? text(value.offlineReply, 500)
        : base.offlineReply,
    aiModel:
      typeof value.aiModel === 'string'
        ? text(value.aiModel, 80)
        : base.aiModel,
  }
}

const INSERT_ADMIN =
  'INSERT INTO admins (id, username, display_name, role, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)'

// Only the platform-provided address is trusted; headers a client can set are not.
const clientIp = (c: Context<AppContext>): string =>
  c.req.header('cf-connecting-ip') ?? 'unknown'

const cookieOptions = (request: Request, env: Env) => ({
  path: '/',
  httpOnly: true,
  sameSite: 'Lax' as const,
  secure: (appOrigin(request, env) ?? new URL(request.url).origin).startsWith(
    'https:',
  ),
})

async function countAdmins(db: D1Database): Promise<number> {
  const row = await db
    .prepare('SELECT COUNT(*) AS total FROM admins')
    .first<{ total: number }>()
  return row?.total ?? 0
}

type NewAdminInput = {
  username: string
  password: string
  displayName: string
  role: 'owner' | 'admin'
}

/** Shared validation for the setup form and the admins API. */
function readNewAdmin(
  body: Record<string, unknown> | null,
  fallbackRole: 'owner' | 'admin',
): NewAdminInput | string {
  const username = normalizeUsername(text(body?.username, 40))
  const userIssue = usernameProblem(username)
  if (userIssue) return userIssue
  const password = typeof body?.password === 'string' ? body.password : ''
  const passIssue = passwordProblem(password)
  if (passIssue) return passIssue
  const role =
    body?.role === 'owner' || body?.role === 'admin' ? body.role : fallbackRole
  return {
    username,
    password,
    displayName: text(body?.displayName, 60),
    role,
  }
}

export function createApp() {
  const app = new Hono<AppContext>()

  app.use('/api/*', async (c, next) => {
    c.header('Cache-Control', 'private, no-store')
    await next()
  })
  app.get('/api/health', (c) => c.json({ ok: true }))
  app.get('/api/session', async (c) => {
    const db = c.env.DB
    if (!db)
      return c.json({
        admin: null,
        setupRequired: false,
        database: false,
      } satisfies Session)
    await ensureSchema(db)
    return c.json({
      admin: await sessionAdmin(db, getCookie(c, SESSION_COOKIE) ?? null),
      setupRequired: (await countAdmins(db)) === 0,
      database: true,
    } satisfies Session)
  })

  app.use(
    '/api/*',
    bodyLimit({
      maxSize: 256 * 1024,
      onError: (c) => c.json({ error: 'حجم درخواست بیش از حد مجاز است.' }, 413),
    }),
  )

  const sameOrigin = (c: Context<AppContext>): boolean => {
    const origin = appOrigin(c.req.raw, c.env)
    return Boolean(origin && isSameOriginRequest(c.req.raw, origin))
  }

  // ---- Local admin accounts (username + password) ----

  app.post('/api/auth/setup', async (c) => {
    if (!sameOrigin(c))
      return c.json({ error: 'درخواست از منبع ناشناس رد شد.' }, 403)
    const db = c.env.DB
    if (!db) return c.json({ error: 'دیتابیس هنوز آماده نیست.' }, 503)
    await ensureSchema(db)
    if ((await countAdmins(db)) > 0)
      return c.json({ error: 'پنل قبلاً راه‌اندازی شده است. وارد شوید.' }, 409)

    const body = object(await c.req.json().catch(() => null))
    if (!body) return c.json({ error: 'اطلاعات نادرست است.' }, 400)
    const owner = readNewAdmin(body, 'owner')
    if (typeof owner === 'string') return c.json({ error: owner }, 400)

    // On a public origin the first owner needs the one-time bootstrap code.
    if (!isLocalRequest(c.req.raw)) {
      const expected = c.env.SETUP_CODE?.trim()
      if (!expected)
        return c.json(
          {
            error:
              'کد راه‌اندازی روی سرور تنظیم نشده است. ابتدا SETUP_CODE را در Sites ← Secrets بگذارید.',
          },
          503,
        )
      if (
        !safeEqual(
          normalizeSetupCode(text(body.code, 200)),
          normalizeSetupCode(expected),
        )
      )
        return c.json({ error: 'کد راه‌اندازی نادرست است.' }, 403)
    }

    // An optional second admin is created together with the owner, so the
    // panel starts with two working accounts.
    const rawSecond = object(body.secondAdmin)
    const second =
      rawSecond && (text(rawSecond.username, 40) || rawSecond.password)
        ? readNewAdmin(rawSecond, 'owner')
        : null
    if (typeof second === 'string') return c.json({ error: second }, 400)
    if (second && second.username === owner.username)
      return c.json(
        { error: 'نام کاربری مدیر دوم باید با نام کاربری مالک متفاوت باشد.' },
        400,
      )

    const now = Date.now()
    const records = [
      { id: crypto.randomUUID(), input: owner, role: 'owner' as const },
      ...(second
        ? [{ id: crypto.randomUUID(), input: second, role: second.role }]
        : []),
    ]
    const statements = []
    for (const record of records)
      statements.push(
        db
          .prepare(INSERT_ADMIN)
          .bind(
            record.id,
            record.input.username,
            record.input.displayName,
            record.role,
            await hashPassword(record.input.password),
            now,
          ),
      )
    await db.batch(statements)
    await ensureWorkspace(db, 'local-admins')
    const token = await createSession(db, records[0]!.id)

    const view = (record: (typeof records)[number]): AdminAccount => ({
      id: record.id,
      username: record.input.username,
      displayName: record.input.displayName,
      role: record.role,
      lastLoginAt: null,
    })
    const secondRecord = records[1]
    setCookie(c, SESSION_COOKIE, token, {
      ...cookieOptions(c.req.raw, c.env),
      maxAge: SESSION_TTL_MS / 1000,
    })
    return c.json(
      {
        admin: view(records[0]!),
        secondAdmin: secondRecord ? view(secondRecord) : null,
      },
      201,
    )
  })

  app.post('/api/auth/login', async (c) => {
    if (!sameOrigin(c))
      return c.json({ error: 'درخواست از منبع ناشناس رد شد.' }, 403)
    const db = c.env.DB
    if (!db) return c.json({ error: 'دیتابیس هنوز آماده نیست.' }, 503)
    await ensureSchema(db)

    const body = object(await c.req.json().catch(() => null))
    const username = normalizeUsername(text(body?.username, 40))
    const password = typeof body?.password === 'string' ? body.password : ''
    if (!username || !password)
      return c.json({ error: 'نام کاربری و رمز عبور را وارد کنید.' }, 400)

    const ip = clientIp(c)
    if (await loginBlocked(db, username, ip))
      return c.json(
        { error: 'تلاش‌های ناموفق زیاد بود. ۱۵ دقیقه بعد دوباره تلاش کنید.' },
        429,
      )
    const row = await db
      .prepare('SELECT * FROM admins WHERE username = ?')
      .bind(username)
      .first<AdminRow>()
    if (!row || !(await verifyPassword(password, row.password_hash))) {
      await recordFailure(db, username, ip)
      return c.json({ error: 'نام کاربری یا رمز عبور نادرست است.' }, 401)
    }

    const now = Date.now()
    await clearFailures(db, username, ip)
    await db
      .prepare('UPDATE admins SET last_login_at = ? WHERE id = ?')
      .bind(now, row.id)
      .run()
    const token = await createSession(db, row.id)
    setCookie(c, SESSION_COOKIE, token, {
      ...cookieOptions(c.req.raw, c.env),
      maxAge: SESSION_TTL_MS / 1000,
    })
    return c.json({ admin: adminView({ ...row, last_login_at: now }) })
  })

  app.post('/api/auth/logout', async (c) => {
    if (!sameOrigin(c))
      return c.json({ error: 'درخواست از منبع ناشناس رد شد.' }, 403)
    if (c.env.DB) {
      await ensureSchema(c.env.DB)
      await endSession(c.env.DB, getCookie(c, SESSION_COOKIE) ?? null)
    }
    deleteCookie(c, SESSION_COOKIE, cookieOptions(c.req.raw, c.env))
    return c.json({ ok: true })
  })
  app.use('/api/*', async (c, next) => {
    const db = c.env.DB
    if (!db)
      return c.json(
        { error: 'دیتابیس هنوز آماده نیست. لطفاً بعداً تلاش کنید.' },
        503,
      )
    await ensureSchema(db)
    const admin = await sessionAdmin(db, getCookie(c, SESSION_COOKIE) ?? null)
    if (!admin) return c.json({ error: 'ورود به پنل لازم است.' }, 401)
    if (!['GET', 'HEAD'].includes(c.req.method) && !sameOrigin(c))
      return c.json({ error: 'درخواست از منبع ناشناس رد شد.' }, 403)
    const workspace = await ensureWorkspace(db, 'local-admins')
    c.set('admin', admin)
    c.set('db', db)
    c.set('workspace', workspace)
    c.set('settings', await loadSettings(db, workspace.id))
    await next()
  })

  // Owner-only check of the AI provider, behind the panel login. It answers
  // with the real status the provider sends, so a failing key, region or quota
  // is visible in the panel. The key itself is never part of the answer.
  app.get('/api/diag-ai', async (c) => {
    const ai = aiConfig(c.env)
    if (!ai) return c.json({ configured: false, ok: false }, 200)
    const model = modelFor(c.get('settings'), ai)
    const check = await checkProvider(ai, model)
    await saveAiStatus(c.get('db'), c.get('workspace').id, {
      ok: check.ok,
      status: check.status,
      message: check.ok ? '' : check.message,
      model,
    })
    if (check.quota) await saveAiQuota(c.get('db'), c.get('workspace').id, check.quota)
    return c.json({
      configured: true,
      ok: check.ok,
      status: check.status,
      baseUrl: check.baseUrl,
      model,
      savedModel: c.get('settings').aiModel,
      message: check.ok ? '' : check.message,
      modelRejected: modelRejected(check),
      rejectedSource: modelRejected(check)
        ? c.get('settings').aiModel.trim()
          ? 'saved'
          : 'server'
        : null,
      ms: check.ms,
      quota: check.quota,
    })
  })

  const workspaceState = async (
    c: Context<AppContext>,
  ): Promise<WorkspaceState> => {
    const workspace = c.get('workspace')
    const settings = c.get('settings')
    const ai = aiConfig(c.env)
    return {
      settings,
      connection: {
        connected: Boolean(workspace.access_token && workspace.ig_user_id),
        igUserId: workspace.ig_user_id ?? '',
        igUsername: workspace.ig_username ?? '',
        loginType:
          workspace.login_type === 'facebook' ? 'facebook' : 'instagram',
        pageId: workspace.page_id ?? '',
        hasAccessToken: Boolean(workspace.access_token),
        hasVerifyToken: Boolean(workspace.verify_token),
        hasAppSecret: Boolean(workspace.app_secret),
      },
      ai: {
        configured: Boolean(ai),
        model: ai ? modelFor(settings, ai) : '',
        savedModel: settings.aiModel,
        baseUrl: ai?.baseUrl ?? '',
        lastCheck: await loadAiStatus(c.get('db'), workspace.id),
        quota: await loadAiQuota(c.get('db'), workspace.id),
      },
      webhook: {
        path: '/webhook/instagram',
        verifyToken: Boolean(workspace.verify_token),
        appSecret: Boolean(workspace.app_secret),
      },
    }
  }

  app.get('/api/workspace', async (c) => c.json(await workspaceState(c)))

  app.put('/api/settings', async (c) => {
    const body = await c.req.json().catch(() => null)
    if (!object(body))
      return c.json({ error: 'تنظیمات نامعتبر است.' }, 400)
    const next = readSettings(body, c.get('settings'))
    await saveSettings(c.get('db'), c.get('workspace').id, next)
    c.set('settings', next)
    return c.json({ settings: next })
  })

  app.put('/api/connection', async (c) => {
    const body = object(await c.req.json().catch(() => null))
    if (!body) return c.json({ error: 'اطلاعات اتصال نامعتبر است.' }, 400)
    const db = c.get('db')
    const workspace = c.get('workspace')
    const igUserId = text(body.igUserId, 60)
    if (!igUserId)
      return c.json({ error: 'شناسه اکانت اینستاگرام الزامی است.' }, 400)
    const loginType = body.loginType === 'facebook' ? 'facebook' : 'instagram'
    const pageId = text(body.pageId, 60)
    if (loginType === 'facebook' && !pageId)
      return c.json(
        { error: 'برای ورود با فیسبوک، شناسه پیج الزامی است.' },
        400,
      )
    const accessToken = text(body.accessToken, 4000)
    const verifyToken = text(body.verifyToken, 200)
    const appSecret = text(body.appSecret, 300)
    const igUsername = text(body.igUsername, 80).replace(/^@/, '')

    await db
      .prepare(
        `UPDATE workspaces SET
           ig_user_id = ?, ig_username = ?, login_type = ?, page_id = ?,
           access_token = COALESCE(NULLIF(?, ''), access_token),
           verify_token = COALESCE(NULLIF(?, ''), verify_token),
           app_secret = COALESCE(NULLIF(?, ''), app_secret),
           connected_at = CASE WHEN NULLIF(?, '') IS NOT NULL THEN ? ELSE connected_at END
         WHERE id = ?`,
      )
      .bind(
        igUserId,
        igUsername,
        loginType,
        pageId,
        accessToken,
        verifyToken,
        appSecret,
        accessToken,
        Date.now(),
        workspace.id,
      )
      .run()

    const updated = await db
      .prepare('SELECT * FROM workspaces WHERE id = ?')
      .bind(workspace.id)
      .first<WorkspaceRow>()
    c.set('workspace', updated ?? workspace)
    return c.json(await workspaceState(c))
  })

  app.delete('/api/connection', async (c) => {
    const workspace = c.get('workspace')
    await c
      .get('db')
      .prepare(
        `UPDATE workspaces SET ig_user_id = NULL, ig_username = NULL, page_id = NULL,
           access_token = NULL, verify_token = NULL, app_secret = NULL, connected_at = NULL
         WHERE id = ?`,
      )
      .bind(workspace.id)
      .run()
    c.set('workspace', {
      ...workspace,
      ig_user_id: null,
      ig_username: null,
      page_id: null,
      access_token: null,
      verify_token: null,
      app_secret: null,
      connected_at: null,
    })
    return c.json(await workspaceState(c))
  })

  app.get('/api/knowledge', async (c) => {
    const rows = await c
      .get('db')
      .prepare(
        'SELECT * FROM knowledge WHERE workspace_id = ? ORDER BY created_at DESC LIMIT 100',
      )
      .bind(c.get('workspace').id)
      .all<KnowledgeRow>()
    return c.json({ entries: rows.results.map(mapKnowledge) })
  })

  app.post('/api/knowledge', async (c) => {
    const body = object(await c.req.json().catch(() => null))
    const title = text(body?.title, 120)
    const content = text(body?.content, 4000)
    if (!title || !content)
      return c.json({ error: 'عنوان و محتوا را کامل وارد کنید.' }, 400)
    const now = Date.now()
    const id = crypto.randomUUID()
    await c
      .get('db')
      .prepare(
        'INSERT INTO knowledge (id, workspace_id, title, content, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .bind(id, c.get('workspace').id, title, content, now, now)
      .run()
    return c.json(
      { entry: { id, title, content, createdAt: now, updatedAt: now } },
      201,
    )
  })

  app.patch('/api/knowledge/:id', async (c) => {
    const body = object(await c.req.json().catch(() => null))
    const title = text(body?.title, 120)
    const content = text(body?.content, 4000)
    if (!title || !content)
      return c.json({ error: 'عنوان و محتوا را کامل وارد کنید.' }, 400)
    const row = await c
      .get('db')
      .prepare(
        'UPDATE knowledge SET title = ?, content = ?, updated_at = ? WHERE id = ? AND workspace_id = ? RETURNING *',
      )
      .bind(title, content, Date.now(), c.req.param('id'), c.get('workspace').id)
      .first<KnowledgeRow>()
    return row
      ? c.json({ entry: mapKnowledge(row) })
      : c.json({ error: 'این مورد پیدا نشد.' }, 404)
  })

  app.delete('/api/knowledge/:id', async (c) => {
    const row = await c
      .get('db')
      .prepare('DELETE FROM knowledge WHERE id = ? AND workspace_id = ? RETURNING id')
      .bind(c.req.param('id'), c.get('workspace').id)
      .first()
    return row ? c.json({ ok: true }) : c.json({ error: 'این مورد پیدا نشد.' }, 404)
  })

  app.get('/api/rules', async (c) => {
    const rows = await c
      .get('db')
      .prepare(
        'SELECT * FROM rules WHERE workspace_id = ? ORDER BY created_at DESC LIMIT 200',
      )
      .bind(c.get('workspace').id)
      .all<RuleRow>()
    return c.json({ rules: rows.results.map(mapRule) })
  })

  app.post('/api/rules', async (c) => {
    const body = object(await c.req.json().catch(() => null))
    const kind = body?.kind === 'block' ? 'block' : 'reply'
    const keyword = text(body?.keyword, 80)
    const answer = kind === 'block' ? '' : text(body?.answer, 500)
    if (!keyword)
      return c.json({ error: 'کلیدواژه را وارد کنید.' }, 400)
    if (kind === 'reply' && !answer)
      return c.json({ error: 'پاسخ ثابت این قاعده را وارد کنید.' }, 400)
    const now = Date.now()
    const id = crypto.randomUUID()
    await c
      .get('db')
      .prepare(
        'INSERT INTO rules (id, workspace_id, kind, keyword, answer, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .bind(id, c.get('workspace').id, kind, keyword, answer, now)
      .run()
    return c.json({ rule: { id, kind, keyword, answer, createdAt: now } }, 201)
  })

  app.delete('/api/rules/:id', async (c) => {
    const row = await c
      .get('db')
      .prepare('DELETE FROM rules WHERE id = ? AND workspace_id = ? RETURNING id')
      .bind(c.req.param('id'), c.get('workspace').id)
      .first()
    return row ? c.json({ ok: true }) : c.json({ error: 'این قاعده پیدا نشد.' }, 404)
  })

  const CONVERSATION_SELECT = `SELECT c.*,
      (SELECT text FROM messages m WHERE m.conversation_id = c.id ORDER BY m.created_at DESC LIMIT 1) AS last_text,
      (SELECT direction FROM messages m WHERE m.conversation_id = c.id ORDER BY m.created_at DESC LIMIT 1) AS last_direction
    FROM conversations c`

  app.get('/api/conversations', async (c) => {
    const rows = await c
      .get('db')
      .prepare(
        `${CONVERSATION_SELECT} WHERE c.workspace_id = ? ORDER BY c.last_message_at DESC LIMIT 100`,
      )
      .bind(c.get('workspace').id)
      .all<ConversationRow>()
    return c.json({ conversations: rows.results.map(mapConversation) })
  })

  app.get('/api/conversations/:id', async (c) => {
    const db = c.get('db')
    const workspace = c.get('workspace')
    const conversation = await db
      .prepare(`${CONVERSATION_SELECT} WHERE c.workspace_id = ? AND c.id = ?`)
      .bind(workspace.id, c.req.param('id'))
      .first<ConversationRow>()
    if (!conversation)
      return c.json({ error: 'این مکالمه پیدا نشد.' }, 404)
    const messages = await db
      .prepare(
        'SELECT * FROM messages WHERE conversation_id = ? AND workspace_id = ? ORDER BY created_at ASC LIMIT 300',
      )
      .bind(conversation.id, workspace.id)
      .all<MessageRow>()
    return c.json({
      conversation: mapConversation(conversation),
      messages: messages.results.map(mapMessage),
    })
  })

  app.post('/api/conversations/:id/read', async (c) => {
    const row = await c
      .get('db')
      .prepare(
        'UPDATE conversations SET unread = 0 WHERE id = ? AND workspace_id = ? RETURNING id',
      )
      .bind(c.req.param('id'), c.get('workspace').id)
      .first()
    return row ? c.json({ ok: true }) : c.json({ error: 'این مکالمه پیدا نشد.' }, 404)
  })

  app.post('/api/conversations/:id/messages', async (c) => {
    const db = c.get('db')
    const workspace = c.get('workspace')
    const conversation = await db
      .prepare('SELECT * FROM conversations WHERE id = ? AND workspace_id = ?')
      .bind(c.req.param('id'), workspace.id)
      .first<ConversationRow>()
    if (!conversation)
      return c.json({ error: 'این مکالمه پیدا نشد.' }, 404)
    const body = object(await c.req.json().catch(() => null))
    const message = text(body?.text, 2000)
    if (!message) return c.json({ error: 'متن پیام خالی است.' }, 400)

    const channel = conversation.channel as Channel
    const target = await replyTargetFor(
      db,
      workspace.id,
      conversation.id,
      conversation.participant_id,
      channel === 'dm' || channel === 'story' ? channel : 'comment',
    )
    if (!target)
      return c.json(
        { error: 'کامنت مرجعی برای پاسخ پیدا نشد.' },
        400,
      )

    const delivered = await deliver(
      workspace,
      target.action,
      target.targetId,
      message,
    )
    const saved: Message = await insertMessage(db, {
      workspaceId: workspace.id,
      conversationId: conversation.id,
      direction: 'out',
      channel: channel === 'dm' || channel === 'story' ? channel : 'comment',
      text: message,
      status: delivered.status,
      action: target.action,
      targetId: target.targetId,
      error: delivered.error,
    })
    await db
      .prepare('UPDATE conversations SET last_message_at = ? WHERE id = ?')
      .bind(Date.now(), conversation.id)
      .run()
    return c.json({ message: saved }, 201)
  })

  app.post('/api/messages/:id/approve', async (c) => {
    const db = c.get('db')
    const workspace = c.get('workspace')
    const row = await db
      .prepare(
        "SELECT * FROM messages WHERE id = ? AND workspace_id = ? AND direction = 'out' AND status = 'draft'",
      )
      .bind(c.req.param('id'), workspace.id)
      .first<MessageRow & { target_id: string | null; action: string | null }>()
    if (!row) return c.json({ error: 'این پیش‌نویس پیدا نشد.' }, 404)
    const body = object(await c.req.json().catch(() => null))
    const message = text(body?.text, 2000) || row.text
    if (!row.action || !row.target_id)
      return c.json({ error: 'مقصد این پیش‌نویس مشخص نیست.' }, 400)

    const delivered = await deliver(
      workspace,
      row.action as 'comment_reply' | 'private_reply' | 'message',
      row.target_id,
      message,
    )
    const updated = await db
      .prepare(
        'UPDATE messages SET text = ?, status = ?, error = ?, created_at = ? WHERE id = ? RETURNING *',
      )
      .bind(message, delivered.status, delivered.error, Date.now(), row.id)
      .first<MessageRow>()
    return c.json({
      message: updated ? mapMessage(updated) : null,
      error: delivered.error,
    })
  })

  app.delete('/api/messages/:id', async (c) => {
    const row = await c
      .get('db')
      .prepare(
        "DELETE FROM messages WHERE id = ? AND workspace_id = ? AND status = 'draft' RETURNING id",
      )
      .bind(c.req.param('id'), c.get('workspace').id)
      .first()
    return row ? c.json({ ok: true }) : c.json({ error: 'این پیش‌نویس پیدا نشد.' }, 404)
  })

  app.get('/api/stats', async (c) => {
    const db = c.get('db')
    const workspaceId = c.get('workspace').id
    const counts = await db
      .prepare(
        `SELECT
          (SELECT COUNT(*) FROM messages WHERE workspace_id = ? AND direction = 'in') AS inbound,
          (SELECT COUNT(*) FROM messages WHERE workspace_id = ? AND direction = 'out' AND status IN ('sent', 'demo')) AS replies,
          (SELECT COUNT(*) FROM messages WHERE workspace_id = ? AND status = 'draft') AS drafts,
          (SELECT COUNT(*) FROM messages WHERE workspace_id = ? AND status = 'failed') AS failed,
          (SELECT COUNT(*) FROM conversations WHERE workspace_id = ?) AS conversations`,
      )
      .bind(workspaceId, workspaceId, workspaceId, workspaceId, workspaceId)
      .first<{
        inbound: number
        replies: number
        drafts: number
        failed: number
        conversations: number
      }>()
    const perChannel = await db
      .prepare(
        "SELECT channel, COUNT(*) AS total FROM messages WHERE workspace_id = ? AND direction = 'in' GROUP BY channel",
      )
      .bind(workspaceId)
      .all<{ channel: string; total: number }>()
    const since = Date.now() - 6 * 24 * 60 * 60 * 1000
    const recent = await db
      .prepare(
        'SELECT direction, created_at FROM messages WHERE workspace_id = ? AND status <> ? AND created_at >= ?',
      )
      .bind(workspaceId, 'skipped', since)
      .all<{ direction: string; created_at: number }>()

    const days: Stats['daily'] = []
    const buckets = new Map<string, { inbound: number; replies: number }>()
    for (let index = 6; index >= 0; index -= 1) {
      const date = new Date(Date.now() - index * 24 * 60 * 60 * 1000)
        .toISOString()
        .slice(0, 10)
      buckets.set(date, { inbound: 0, replies: 0 })
      days.push({ date, inbound: 0, replies: 0 })
    }
    for (const row of recent.results) {
      const date = new Date(row.created_at).toISOString().slice(0, 10)
      const bucket = buckets.get(date)
      if (!bucket) continue
      if (row.direction === 'in') bucket.inbound += 1
      else bucket.replies += 1
    }
    const daily = days.map((day) => ({ ...day, ...(buckets.get(day.date) ?? {}) }))
    const channelTotals = { comment: 0, dm: 0, story: 0 }
    for (const row of perChannel.results) {
      if (row.channel === 'comment' || row.channel === 'dm' || row.channel === 'story')
        channelTotals[row.channel] = row.total
    }

    return c.json({
      stats: {
        inbound: counts?.inbound ?? 0,
        replies: counts?.replies ?? 0,
        drafts: counts?.drafts ?? 0,
        failed: counts?.failed ?? 0,
        conversations: counts?.conversations ?? 0,
        channels: channelTotals,
        daily,
      } satisfies Stats,
    })
  })

  app.post('/api/simulate', async (c) => {
    const body = object(await c.req.json().catch(() => null))
    const message = text(body?.text, 2000)
    if (!message) return c.json({ error: 'متن پیام تست را وارد کنید.' }, 400)
    const channel =
      body?.channel === 'dm' || body?.channel === 'story'
        ? body.channel
        : 'comment'
    const username = text(body?.username, 60) || 'کاربر تست'
    const id = `demo-${crypto.randomUUID()}`
    const incoming: Incoming =
      channel === 'comment'
        ? {
            kind: 'comment',
            externalId: id,
            text: message,
            fromId: `demo-${username}`,
            username,
          }
        : {
            kind: 'message',
            externalId: id,
            text: message,
            fromId: `demo-${username}`,
            username,
            story: channel === 'story',
          }
    const result = await handleIncoming(c.env, c.get('workspace'), incoming)
    return c.json({ result })
  })

  // ---- Admin accounts ----

  app.get('/api/admins', async (c) => {
    const rows = await c
      .get('db')
      .prepare('SELECT * FROM admins ORDER BY created_at ASC LIMIT 20')
      .all<AdminRow>()
    return c.json({ admins: rows.results.map(adminView), maxAdmins: MAX_ADMINS })
  })

  app.post('/api/admins', async (c) => {
    const actor = c.get('admin')
    if (actor.role !== 'owner')
      return c.json({ error: 'فقط مالک پنل می‌تواند مدیر جدید بسازد.' }, 403)
    const db = c.get('db')
    const body = object(await c.req.json().catch(() => null))
    const input = readNewAdmin(body, 'admin')
    if (typeof input === 'string') return c.json({ error: input }, 400)
    if ((await countAdmins(db)) >= MAX_ADMINS)
      return c.json({ error: `حداکثر ${MAX_ADMINS} حساب مدیر مجاز است.` }, 409)
    const duplicate = await db
      .prepare('SELECT id FROM admins WHERE username = ?')
      .bind(input.username)
      .first()
    if (duplicate)
      return c.json({ error: 'این نام کاربری قبلاً انتخاب شده است.' }, 409)
    const id = crypto.randomUUID()
    await db
      .prepare(INSERT_ADMIN)
      .bind(
        id,
        input.username,
        input.displayName,
        input.role,
        await hashPassword(input.password),
        Date.now(),
      )
      .run()
    return c.json(
      {
        admin: {
          id,
          username: input.username,
          displayName: input.displayName,
          role: input.role,
          lastLoginAt: null,
        },
      },
      201,
    )
  })

  app.post('/api/admins/:id/password', async (c) => {
    const actor = c.get('admin')
    const db = c.get('db')
    const targetId = c.req.param('id')
    const isSelf = targetId === actor.id
    if (!isSelf && actor.role !== 'owner')
      return c.json(
        { error: 'فقط مالک پنل می‌تواند رمز دیگران را تغییر دهد.' },
        403,
      )
    const body = object(await c.req.json().catch(() => null))
    const password = typeof body?.password === 'string' ? body.password : ''
    const passIssue = passwordProblem(password)
    if (passIssue) return c.json({ error: passIssue }, 400)
    const row = await db
      .prepare('SELECT * FROM admins WHERE id = ?')
      .bind(targetId)
      .first<AdminRow>()
    if (!row) return c.json({ error: 'این حساب پیدا نشد.' }, 404)
    if (isSelf) {
      const current =
        typeof body?.currentPassword === 'string' ? body.currentPassword : ''
      if (!(await verifyPassword(current, row.password_hash)))
        return c.json({ error: 'رمز عبور فعلی نادرست است.' }, 403)
    }
    await db
      .prepare('UPDATE admins SET password_hash = ? WHERE id = ?')
      .bind(await hashPassword(password), targetId)
      .run()
    // Every old session of that account is revoked after a password change.
    await clearAdminSessions(db, targetId)
    if (isSelf) {
      const token = await createSession(db, targetId)
      setCookie(c, SESSION_COOKIE, token, {
        ...cookieOptions(c.req.raw, c.env),
        maxAge: SESSION_TTL_MS / 1000,
      })
    }
    return c.json({ ok: true })
  })

  app.delete('/api/admins/:id', async (c) => {
    const actor = c.get('admin')
    if (actor.role !== 'owner')
      return c.json({ error: 'فقط مالک پنل می‌تواند حساب حذف کند.' }, 403)
    const db = c.get('db')
    const targetId = c.req.param('id')
    if (targetId === actor.id)
      return c.json({ error: 'حساب خودتان را نمی‌توانید حذف کنید.' }, 400)
    const row = await db
      .prepare('SELECT * FROM admins WHERE id = ?')
      .bind(targetId)
      .first<AdminRow>()
    if (!row) return c.json({ error: 'این حساب پیدا نشد.' }, 404)
    if (row.role === 'owner') {
      const owners = await db
        .prepare("SELECT COUNT(*) AS total FROM admins WHERE role = 'owner'")
        .first<{ total: number }>()
      if ((owners?.total ?? 0) <= 1)
        return c.json({ error: 'حداقل یک مالک باید باقی بماند.' }, 400)
    }
    await db.batch([
      db.prepare('DELETE FROM admin_sessions WHERE admin_id = ?').bind(targetId),
      db.prepare('DELETE FROM admins WHERE id = ?').bind(targetId),
    ])
    return c.json({ ok: true })
  })

  // ---- Meta webhooks (unauthenticated, verified by signature) ----

  app.get('/webhook/instagram', async (c) => {
    const mode = c.req.query('hub.mode')
    const token = c.req.query('hub.verify_token')
    const challenge = c.req.query('hub.challenge')
    if (mode !== 'subscribe' || !token || !challenge)
      return c.text('Bad request', 400)
    if (!c.env.DB) return c.text('Not ready', 503)
    await ensureSchema(c.env.DB)
    const row = await c.env.DB
      .prepare('SELECT id FROM workspaces WHERE verify_token = ?')
      .bind(token)
      .first()
    return row
      ? c.text(challenge, 200)
      : c.text('Verification failed', 403)
  })

  app.post('/webhook/instagram', async (c) => {
    const raw = await c.req.text()
    const db = c.env.DB
    if (!db) return c.json({ error: 'Not ready.' }, 503)
    await ensureSchema(db)

    let payload: MetaPayload | null = null
    try {
      payload = JSON.parse(raw) as MetaPayload
    } catch {
      return c.json({ error: 'Invalid payload.' }, 400)
    }

    const entries = Array.isArray(payload.entry) ? payload.entry : []
    const firstId = entries[0]?.id
    const workspace = firstId
      ? await db
          .prepare('SELECT * FROM workspaces WHERE ig_user_id = ?')
          .bind(String(firstId))
          .first<WorkspaceRow>()
      : null
    const target =
      workspace ??
      (await db
        .prepare('SELECT * FROM workspaces ORDER BY created_at ASC LIMIT 1')
        .first<WorkspaceRow>())

    if (!target?.app_secret)
      return c.json(
        { error: 'روی این پنل App Secret ثبت نشده است.' },
        403,
      )
    if (
      !(await verifySignature(
        target.app_secret,
        raw,
        c.req.header('x-hub-signature-256') ?? null,
      ))
    )
      return c.json({ error: 'Invalid signature.' }, 403)

    // Meta wants an answer in seconds and re-sends a delivery it thinks was
    // slow. Parse the events now, then answer at once and do the slow part
    // (AI + Graph API) after the response.
    const running = processIncoming(
      c.env,
      target,
      collectIncoming(target, payload),
    )
    try {
      c.executionCtx.waitUntil(running)
    } catch {
      // No Worker ExecutionContext (tests, scripts): finish inside the request.
      await running
    }
    return c.json({ received: true })
  })

  app.notFound((c) =>
    c.req.path === '/api' || c.req.path.startsWith('/api/')
      ? c.json({ error: 'Endpoint not found.' }, 404)
      : c.env.ASSETS.fetch(c.req.raw),
  )
  app.onError((_error, c) =>
    c.json({ error: 'خطایی رخ داد. لطفاً دوباره تلاش کنید.' }, 500),
  )
  return app
}

/** One provider check for every workspace. The hourly trigger calls it. */
export async function runAiChecks(env: Env): Promise<void> {
  const db = env.DB
  const ai = aiConfig(env)
  if (!db || !ai) return
  await ensureSchema(db)
  const workspaces = await db
    .prepare('SELECT id FROM workspaces')
    .all<{ id: string }>()
  for (const workspace of workspaces.results) {
    const model = modelFor(await loadSettings(db, workspace.id), ai)
    const check = await checkProvider(ai, model)
    await saveAiStatus(db, workspace.id, {
      ok: check.ok,
      status: check.status,
      message: check.ok ? '' : check.message,
      model,
    })
    if (check.quota) await saveAiQuota(db, workspace.id, check.quota)
  }
}

type MetaPayload = {
  object?: string
  entry?: {
    id?: string
    time?: number
    messaging?: {
      sender?: { id?: string }
      recipient?: { id?: string }
      timestamp?: number
      message?: {
        mid?: string
        text?: string
        is_echo?: boolean
        reply_to?: { story?: { id?: string; url?: string } }
      }
    }[]
    changes?: {
      field?: string
      value?: {
        id?: string
        text?: string
        from?: { id?: string; username?: string }
        media?: { id?: string; media_product_type?: string }
      }
    }[]
  }[]
}

/** Turns a verified webhook body into the events the pipeline understands. */
function collectIncoming(
  workspace: WorkspaceRow,
  payload: MetaPayload,
): Incoming[] {
  const incoming: Incoming[] = []
  for (const entry of payload.entry ?? []) {
    for (const event of entry.messaging ?? []) {
      const message = event.message
      const senderId = event.sender?.id
      if (!message?.text || !senderId) continue
      if (message.is_echo) continue
      if (workspace.ig_user_id && senderId === workspace.ig_user_id) continue
      incoming.push({
        kind: 'message',
        externalId: message.mid ?? `dm-${senderId}-${event.timestamp ?? Date.now()}`,
        text: message.text,
        fromId: senderId,
        username: null,
        story: Boolean(message.reply_to?.story),
      })
    }
    for (const change of entry.changes ?? []) {
      if (change.field !== 'comments' && change.field !== 'live_comments') continue
      const value = change.value
      const authorId = value?.from?.id
      if (!value?.id || !value.text || !authorId) continue
      if (workspace.ig_user_id && authorId === workspace.ig_user_id) continue
      incoming.push({
        kind: 'comment',
        externalId: value.id,
        text: value.text,
        fromId: authorId,
        username: value.from?.username ?? null,
      })
    }
  }
  return incoming
}

/** Answers every event in turn; one failure never stops the rest. */
async function processIncoming(
  env: Env,
  workspace: WorkspaceRow,
  incoming: Incoming[],
): Promise<void> {
  for (const event of incoming) {
    try {
      await handleIncoming(env, workspace, event)
    } catch (error) {
      if (env.DB)
        await logActivity(env.DB, {
          workspaceId: workspace.id,
          externalId: event.externalId,
          channel: event.kind === 'comment' ? 'comment' : 'dm',
          status: 'error',
          detail: error instanceof Error ? error.message : 'unknown error',
        }).catch(() => undefined)
    }
  }
}

import { afterAll, beforeAll, expect, test } from 'bun:test'
import { createHmac } from 'node:crypto'
import { Miniflare } from 'miniflare'
import { createApp } from '../src/worker/app'
import type { Env } from '../src/worker/auth'
import type {
  AdminAccount,
  AiQuota,
  Conversation,
  Message,
  PipelineResult,
  Session,
  Stats,
  WorkspaceState,
} from '../src/shared/types'

const ORIGIN = 'https://app.example.test'

const runtime = new Miniflare({
  workers: [
    {
      config: {
        name: 'test-db',
        compatibilityDate: '2026-11-11',
        manifest: {
          mainModule: 'index.js',
          modules: {
            'index.js': {
              type: 'esm',
              contents:
                'export default { fetch() { return new Response("test") } }',
            },
          },
        },
        env: { DB: { type: 'd1', name: 'assistant-test' } },
      },
    },
  ],
  port: 0,
})
let env: Env
beforeAll(async () => {
  const db = await runtime.getD1Database('DB')
  env = {
    DB: db as unknown as D1Database,
    APP_ORIGIN: ORIGIN,
    SETUP_CODE: 'test-setup-code',
    ASSETS: {
      fetch: async () => new Response('public page'),
    } as unknown as Fetcher,
  }
}, 20_000)
afterAll(() => runtime.dispose())

const app = createApp()

let cookie = ''

const call = (
  path: string,
  method = 'GET',
  body?: unknown,
  origin = ORIGIN,
) =>
  app.request(
    `${ORIGIN}${path}`,
    {
      method,
      headers: {
        ...(cookie ? { Cookie: cookie } : {}),
        Origin: origin,
        'Content-Type': 'application/json',
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    },
    env,
  )

const json = async <T,>(response: Response): Promise<T> =>
  (await response.json()) as T

const settingsPatch = (patch: Record<string, unknown>) =>
  call('/api/settings', 'PUT', patch)

const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  app.request(
    `${ORIGIN}${path}`,
    {
      method: 'POST',
      headers: { Origin: ORIGIN, 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
    },
    env,
  )

const cookieOf = (response: Response): string =>
  response.headers.get('set-cookie')?.split(';')[0] ?? ''

test('unauthenticated API routes refuse access and public assets stay public', async () => {
  for (const [path, method] of [
    ['/api/workspace', 'GET'],
    ['/api/settings', 'PUT'],
    ['/api/conversations', 'GET'],
    ['/api/simulate', 'POST'],
    ['/api/admins', 'GET'],
  ] as const) {
    const response = await call(path, method)
    expect(response.status).toBe(401)
    expect(response.headers.get('Cache-Control')).toBe('private, no-store')
  }
  expect(await (await call('/')).text()).toBe('public page')
  expect((await call('/api/health')).status).toBe(200)
})

test('first owner needs the bootstrap code and becomes the panel owner', async () => {
  const withoutCode = await post('/api/auth/setup', {
    username: 'owner',
    password: 'owner-password-123',
  })
  expect(withoutCode.status).toBe(403)

  const wrongCode = await post('/api/auth/setup', {
    code: 'nope',
    username: 'owner',
    password: 'owner-password-123',
  })
  expect(wrongCode.status).toBe(403)

  const weak = await post('/api/auth/setup', {
    code: 'test-setup-code',
    username: 'owner',
    password: 'short',
  })
  expect(weak.status).toBe(400)

  const created = await post('/api/auth/setup', {
    code: 'test-setup-code',
    username: 'Owner',
    password: 'owner-password-123',
    displayName: 'مالک پنل',
  })
  expect(created.status).toBe(201)
  const payload = await json<{ admin: AdminAccount }>(created)
  expect(payload.admin).toMatchObject({ username: 'owner', role: 'owner' })

  const setCookie = created.headers.get('set-cookie') ?? ''
  expect(setCookie).toContain('ia_admin=')
  expect(setCookie).toContain('HttpOnly')
  expect(setCookie).toContain('SameSite=Lax')
  cookie = cookieOf(created)
  expect(cookie).toContain('ia_admin=')

  // The panel is not claimable twice.
  const again = await post('/api/auth/setup', {
    code: 'test-setup-code',
    username: 'second',
    password: 'second-password-123',
  })
  expect(again.status).toBe(409)

  const session = await json<Session>(await call('/api/session'))
  expect(session.admin?.username).toBe('owner')
  expect(session.setupRequired).toBe(false)
  expect(session.database).toBe(true)
})

test('the workspace starts unconnected with usable defaults', async () => {
  const response = await call('/api/workspace')
  expect(response.status).toBe(200)
  const state = await json<WorkspaceState>(response)
  expect(state.connection.connected).toBe(false)
  expect(state.settings.enabled).toBe(true)
  expect(state.settings.replyMode).toBe('auto')
  expect(state.ai.configured).toBe(false)
  expect(state.webhook.path).toBe('/webhook/instagram')
})

test('settings round-trip, validate clocks and reject foreign origins', async () => {
  const saved = await settingsPatch({
    replyMode: 'draft',
    language: 'fa',
    fallbackReply: 'متن جایگزین تست',
    blacklist: ['اسپم', 'اسپم', '  '],
    businessHoursEnabled: true,
    businessHoursStart: '25:00',
    businessHoursEnd: '18:30',
    timezoneOffset: 210,
  })
  expect(saved.status).toBe(200)
  const { settings } = await json<{ settings: WorkspaceState['settings'] }>(saved)
  expect(settings.replyMode).toBe('draft')
  expect(settings.language).toBe('fa')
  expect(settings.blacklist).toEqual(['اسپم'])
  expect(settings.businessHoursStart).toBe('09:00')
  expect(settings.businessHoursEnd).toBe('18:30')

  const reread = await json<WorkspaceState>(await call('/api/workspace'))
  expect(reread.settings.fallbackReply).toBe('متن جایگزین تست')

  expect(
    (await call('/api/settings', 'PUT', { enabled: false }, 'https://evil.test'))
      .status,
  ).toBe(403)
  expect(
    (
      await app.request(
        `${ORIGIN}/api/settings`,
        {
          method: 'PUT',
          headers: { Cookie: cookie, 'Content-Type': 'application/json' },
          body: '{}',
        },
        env,
      )
    ).status,
  ).toBe(403)
})

test('knowledge base entries can be created, edited and removed', async () => {
  const created = await call('/api/knowledge', 'POST', {
    title: 'هزینه ارسال',
    content: 'تهران ۵۰ هزار تومان',
  })
  expect(created.status).toBe(201)
  const { entry } = await json<{
    entry: { id: string; title: string; content: string }
  }>(created)

  const list = await json<{ entries: unknown[] }>(await call('/api/knowledge'))
  expect(list.entries).toHaveLength(1)

  const edited = await call(`/api/knowledge/${entry.id}`, 'PATCH', {
    title: 'هزینه ارسال',
    content: 'تهران ۶۰ هزار تومان',
  })
  expect(edited.status).toBe(200)
  expect(
    (await json<{ entry: { content: string } }>(edited)).entry.content,
  ).toBe('تهران ۶۰ هزار تومان')

  expect(
    (await call('/api/knowledge', 'POST', { title: '', content: '' })).status,
  ).toBe(400)
  expect((await call(`/api/knowledge/${entry.id}`, 'DELETE')).status).toBe(200)
})

test('a keyword rule answers an incoming comment and a private reply in demo mode', async () => {
  await settingsPatch({
    replyMode: 'auto',
    language: 'auto',
    enabled: true,
    businessHoursEnabled: false,
  })
  const rule = await call('/api/rules', 'POST', {
    kind: 'reply',
    keyword: 'قیمت',
    answer: 'قیمت از ۵۰۰ هزار تومان شروع می‌شود.',
  })
  expect(rule.status).toBe(201)

  const simulated = await call('/api/simulate', 'POST', {
    channel: 'comment',
    text: 'سلام قیمت این محصول چنده؟',
    username: 'sara',
  })
  expect(simulated.status).toBe(200)
  const { result } = await json<{ result: PipelineResult }>(simulated)
  expect(result.status).toBe('replied')
  expect(result.replies).toHaveLength(2)
  expect(result.replies[0]).toMatchObject({
    action: 'comment_reply',
    status: 'demo',
    text: 'قیمت از ۵۰۰ هزار تومان شروع می‌شود.',
  })
  expect(result.replies[1]).toMatchObject({
    action: 'private_reply',
    status: 'demo',
  })

  const conversations = await json<{ conversations: Conversation[] }>(
    await call('/api/conversations'),
  )
  expect(conversations.conversations).toHaveLength(1)
  expect(conversations.conversations[0]).toMatchObject({
    channel: 'comment',
    participantName: 'sara',
    unread: 1,
  })

  const thread = await json<{ messages: Message[] }>(
    await call(`/api/conversations/${conversations.conversations[0]!.id}`),
  )
  expect(thread.messages.map((message) => message.direction)).toEqual([
    'in',
    'out',
    'out',
  ])
})

test('draft mode stores a pending reply that can be approved or deleted', async () => {
  await settingsPatch({ replyMode: 'draft' })
  const simulated = await call('/api/simulate', 'POST', {
    channel: 'dm',
    text: 'برای تخته پیکسل موجوده؟',
    username: 'ali',
  })
  const { result } = await json<{ result: PipelineResult }>(simulated)
  expect(result.status).toBe('drafted')
  expect(result.replies[0]?.status).toBe('draft')

  const conversations = await json<{ conversations: Conversation[] }>(
    await call('/api/conversations'),
  )
  const thread = await json<{ conversation: Conversation; messages: Message[] }>(
    await call(`/api/conversations/${conversations.conversations[0]!.id}`),
  )
  const draft = thread.messages.find((message) => message.status === 'draft')
  expect(draft).toBeTruthy()

  const approved = await call(
    `/api/messages/${draft!.id}/approve`,
    'POST',
    { text: 'پاسخ ویرایش‌شده' },
  )
  expect(approved.status).toBe(200)
  const { message } = await json<{ message: Message }>(approved)
  expect(message).toMatchObject({
    status: 'demo',
    text: 'پاسخ ویرایش‌شده',
    direction: 'out',
  })

  const discarded = await json<{ conversations: Conversation[] }>(
    await call('/api/conversations'),
  )
  expect(discarded.conversations[0]?.lastDirection).toBe('out')
})

test('blacklist, disabled channels and blocked rules skip without answering', async () => {
  await settingsPatch({
    replyMode: 'auto',
    blacklist: ['تبلیغ'],
    autoStories: false,
    autoDms: true,
  })

  const blacklisted = await json<{ result: PipelineResult }>(
    await call('/api/simulate', 'POST', {
      channel: 'dm',
      text: 'تبلیغ رایگان در پیج شما',
      username: 'spammer',
    }),
  )
  expect(blacklisted.result.status).toBe('skipped')
  expect(blacklisted.result.reason).toBeTruthy()

  const story = await json<{ result: PipelineResult }>(
    await call('/api/simulate', 'POST', {
      channel: 'story',
      text: 'چه خبر؟',
      username: 'nima',
    }),
  )
  expect(story.result.status).toBe('skipped')

  await call('/api/rules', 'POST', { kind: 'block', keyword: 'لینک' })
  const blocked = await json<{ result: PipelineResult }>(
    await call('/api/simulate', 'POST', {
      channel: 'dm',
      text: 'این لینک را باز کن',
      username: 'reza',
    }),
  )
  expect(blocked.result.status).toBe('skipped')
})

test('stats aggregate inbound, replies, drafts and channels', async () => {
  const stats = await json<{ stats: Stats }>(await call('/api/stats'))
  expect(stats.stats.inbound).toBeGreaterThanOrEqual(3)
  expect(stats.stats.replies).toBeGreaterThanOrEqual(3)
  expect(stats.stats.drafts).toBe(0)
  expect(stats.stats.channels.comment).toBe(1)
  expect(stats.stats.daily).toHaveLength(7)
})

test('webhook verification requires the stored verify token', async () => {
  const saved = await call('/api/connection', 'PUT', {
    loginType: 'instagram',
    igUserId: '17841400000000000',
    igUsername: 'brand',
    verifyToken: 'verify-me',
    appSecret: 'test-secret',
  })
  expect(saved.status).toBe(200)
  const state = await json<WorkspaceState>(saved)
  expect(state.connection.hasVerifyToken).toBe(true)
  expect(state.connection.hasAppSecret).toBe(true)
  expect(state.connection.connected).toBe(false)

  const ok = await app.request(
    `${ORIGIN}/webhook/instagram?hub.mode=subscribe&hub.verify_token=verify-me&hub.challenge=12345`,
    {},
    env,
  )
  expect(ok.status).toBe(200)
  expect(await ok.text()).toBe('12345')

  const denied = await app.request(
    `${ORIGIN}/webhook/instagram?hub.mode=subscribe&hub.verify_token=nope&hub.challenge=12345`,
    {},
    env,
  )
  expect(denied.status).toBe(403)
})

test('webhook events require a valid Meta signature and are deduplicated', async () => {
  const payload = JSON.stringify({
    object: 'instagram',
    entry: [
      {
        id: '17841400000000000',
        time: 1_760_000_000,
        changes: [
          {
            field: 'comments',
            value: {
              id: 'comment-1',
              text: 'سلام قیمت چنده؟',
              from: { id: 'igsid-1', username: 'customer' },
            },
          },
        ],
      },
    ],
  })

  const unsigned = await app.request(
    `${ORIGIN}/webhook/instagram`,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: payload },
    env,
  )
  expect(unsigned.status).toBe(403)

  const signature = createHmac('sha256', 'test-secret')
    .update(payload)
    .digest('hex')
  const pending: Promise<unknown>[] = []
  const executionCtx = {
    waitUntil: (promise: Promise<unknown>) => pending.push(promise),
    passThroughOnException: () => undefined,
  } as unknown as ExecutionContext
  const signed = async (body: string) => {
    const response = await app.request(
      `${ORIGIN}/webhook/instagram`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-hub-signature-256': `sha256=${signature}`,
        },
        body,
      },
      env,
      executionCtx,
    )
    // The route answers first; the reply work runs after it.
    await Promise.all(pending)
    return response
  }
  expect((await signed(payload)).status).toBe(200)
  // The work went to the runtime instead of blocking the answer.
  expect(pending).toHaveLength(1)

  const before = await json<{ stats: Stats }>(await call('/api/stats'))
  expect((await signed(payload)).status).toBe(200)
  const after = await json<{ stats: Stats }>(await call('/api/stats'))
  expect(after.stats.inbound).toBe(before.stats.inbound)
})

test('two identical deliveries that arrive together answer only once', async () => {
  await settingsPatch({
    enabled: true,
    replyMode: 'auto',
    autoComments: true,
    autoPrivateReplies: true,
    businessHoursEnabled: false,
  })
  const payload = JSON.stringify({
    object: 'instagram',
    entry: [
      {
        id: '17841400000000000',
        time: 1_760_000_100,
        changes: [
          {
            field: 'comments',
            value: {
              id: 'comment-race',
              text: 'سلام موجوده؟',
              from: { id: 'igsid-race', username: 'racer' },
            },
          },
        ],
      },
    ],
  })
  const signature = createHmac('sha256', 'test-secret')
    .update(payload)
    .digest('hex')
  const pending: Promise<unknown>[] = []
  const executionCtx = {
    waitUntil: (promise: Promise<unknown>) => pending.push(promise),
    passThroughOnException: () => undefined,
  } as unknown as ExecutionContext
  const deliver = () =>
    app.request(
      `${ORIGIN}/webhook/instagram`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-hub-signature-256': `sha256=${signature}`,
        },
        body: payload,
      },
      env,
      executionCtx,
    )

  // Meta sends the same event again when its first call looks slow.
  const answered = await Promise.all([deliver(), deliver()])
  expect(answered.map((response) => response.status)).toEqual([200, 200])
  expect(pending).toHaveLength(2)
  await Promise.all(pending)

  const conversations = await json<{ conversations: Conversation[] }>(
    await call('/api/conversations'),
  )
  const mine = conversations.conversations.filter(
    (conversation) => conversation.participantName === 'racer',
  )
  expect(mine).toHaveLength(1)

  const thread = await json<{ messages: Message[] }>(
    await call(`/api/conversations/${mine[0]!.id}`),
  )
  expect(
    thread.messages.filter((message) => message.direction === 'in'),
  ).toHaveLength(1)
  expect(
    thread.messages.filter((message) => message.direction === 'out'),
  ).toHaveLength(2)
})

test('the owner can add a second admin who signs in and manages the assistant', async () => {
  const created = await call('/api/admins', 'POST', {
    username: 'manager',
    displayName: 'مدیر دوم',
    password: 'manager-password-1',
    role: 'admin',
  })
  expect(created.status).toBe(201)
  const manager = (await json<{ admin: AdminAccount }>(created)).admin
  expect(manager.role).toBe('admin')

  const login = await post('/api/auth/login', {
    username: 'manager',
    password: 'manager-password-1',
  })
  expect(login.status).toBe(200)
  const managerCookie = cookieOf(login)
  expect(managerCookie).toContain('ia_admin=')

  const workspace = await app.request(
    `${ORIGIN}/api/workspace`,
    { headers: { Cookie: managerCookie, Origin: ORIGIN } },
    env,
  )
  expect(workspace.status).toBe(200)

  // A plain admin cannot create or delete accounts.
  const denied = await app.request(
    `${ORIGIN}/api/admins`,
    {
      method: 'POST',
      headers: {
        Cookie: managerCookie,
        Origin: ORIGIN,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        username: 'third',
        password: 'third-password-123',
      }),
    },
    env,
  )
  expect(denied.status).toBe(403)

  // Signing out revokes that session only.
  const logout = await app.request(
    `${ORIGIN}/api/auth/logout`,
    { method: 'POST', headers: { Cookie: managerCookie, Origin: ORIGIN } },
    env,
  )
  expect(logout.status).toBe(200)
  const afterLogout = await app.request(
    `${ORIGIN}/api/workspace`,
    { headers: { Cookie: managerCookie, Origin: ORIGIN } },
    env,
  )
  expect(afterLogout.status).toBe(401)
  expect((await call('/api/workspace')).status).toBe(200)
})

test('wrong passwords fail and an owner can reset another admin', async () => {
  const bad = await post('/api/auth/login', {
    username: 'manager',
    password: 'definitely-wrong',
  })
  expect(bad.status).toBe(401)

  const list = await json<{ admins: AdminAccount[] }>(await call('/api/admins'))
  const manager = list.admins.find((item) => item.username === 'manager')!
  const reset = await call(`/api/admins/${manager.id}/password`, 'POST', {
    password: 'manager-password-2',
  })
  expect(reset.status).toBe(200)

  expect(
    (
      await post('/api/auth/login', {
        username: 'manager',
        password: 'manager-password-1',
      })
    ).status,
  ).toBe(401)
  expect(
    (
      await post('/api/auth/login', {
        username: 'manager',
        password: 'manager-password-2',
      })
    ).status,
  ).toBe(200)
})

test('the provider check keeps the remaining allowance from the answer headers', async () => {
  const server = Bun.serve({
    port: 0,
    fetch: () =>
      Response.json(
        { choices: [{ message: { content: 'OK' } }] },
        {
          headers: {
            'x-ratelimit-limit-requests': '1000',
            'x-ratelimit-remaining-requests': '997',
            'x-ratelimit-limit-tokens': '20000',
            'x-ratelimit-remaining-tokens': '19750',
            'x-ratelimit-reset-requests': '2m59.56s',
          },
        },
      ),
  })
  const keyed: Env = {
    ...env,
    OPENAI_API_KEY: 'test-key',
    OPENAI_BASE_URL: `http://127.0.0.1:${server.port}/v1`,
    OPENAI_MODEL: 'test-model',
  }
  try {
    const response = await app.request(
      `${ORIGIN}/api/diag-ai`,
      { headers: { Cookie: cookie, Origin: ORIGIN } },
      keyed,
    )
    expect(response.status).toBe(200)
    const check = await json<{
      ok: boolean
      status: number | null
      model: string
      quota: AiQuota | null
    }>(response)
    expect(check).toMatchObject({ ok: true, status: 200, model: 'test-model' })
    expect(check.quota).toMatchObject({
      requestsLimit: 1000,
      requestsRemaining: 997,
      tokensRemaining: 19750,
      resetRequests: '2m59.56s',
    })

    const state = await json<WorkspaceState>(
      await app.request(
        `${ORIGIN}/api/workspace`,
        { headers: { Cookie: cookie, Origin: ORIGIN } },
        keyed,
      ),
    )
    expect(state.ai.lastCheck?.ok).toBe(true)
    expect(state.ai.quota?.requestsRemaining).toBe(997)
  } finally {
    server.stop(true)
  }
})

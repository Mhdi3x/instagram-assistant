import { afterAll, beforeAll, expect, test } from 'bun:test'
import { Miniflare } from 'miniflare'
import { PASSWORD_ITERATIONS } from '../src/worker/admin'
import { createApp } from '../src/worker/app'
import type { Env } from '../src/worker/auth'
import type { AdminAccount } from '../src/shared/types'

test('the password hash stays under the production PBKDF2 cap', () => {
  // Cloudflare Workers refuses above 100,000 rounds; local workerd does not.
  expect(PASSWORD_ITERATIONS).toBeLessThanOrEqual(100_000)
})

const ORIGIN = 'https://panel.example.test'

const runtime = new Miniflare({
  workers: [
    {
      config: {
        name: 'test-auth',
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
        env: { DB: { type: 'd1', name: 'assistant-auth' } },
      },
    },
  ],
  port: 0,
})

let base: Env
beforeAll(async () => {
  const db = await runtime.getD1Database('DB')
  base = {
    DB: db as unknown as D1Database,
    APP_ORIGIN: ORIGIN,
    ASSETS: {
      fetch: async () => new Response('public page'),
    } as unknown as Fetcher,
  }
}, 20_000)
afterAll(() => runtime.dispose())

const app = createApp()

const post = (path: string, body: unknown, env: Env, cookie?: string) =>
  app.request(
    `${ORIGIN}${path}`,
    {
      method: 'POST',
      headers: {
        Origin: ORIGIN,
        'Content-Type': 'application/json',
        ...(cookie ? { Cookie: cookie } : {}),
      },
      body: JSON.stringify(body),
    },
    env,
  )

const get = (path: string, env: Env, cookie?: string) =>
  app.request(
    `${ORIGIN}${path}`,
    { headers: { Origin: ORIGIN, ...(cookie ? { Cookie: cookie } : {}) } },
    env,
  )

const cookieOf = (response: Response): string =>
  response.headers.get('set-cookie')?.split(';')[0] ?? ''

const login = (env: Env, username: string, password: string) =>
  post('/api/auth/login', { username, password }, env)

test('a hosted panel cannot be bootstrapped until SETUP_CODE exists', async () => {
  const response = await post(
    '/api/auth/setup',
    { code: 'anything', username: 'owner', password: 'owner-password-123' },
    base,
  )
  expect(response.status).toBe(503)

  const withCode: Env = { ...base, SETUP_CODE: 'bootstrap-code' }
  expect(
    (
      await post(
        '/api/auth/setup',
        { code: 'wrong', username: 'owner', password: 'owner-password-123' },
        withCode,
      )
    ).status,
  ).toBe(403)

  // Persian digits, extra spaces and letter case do not break the code.
  const tolerantCode = await post(
    '/api/auth/setup',
    {
      code: '  BOOTSTRAP-۴۲ ',
      username: 'owner',
      password: 'owner-password-123',
      secondAdmin: { username: 'ab', password: 'second-password-1' },
    },
    { ...base, SETUP_CODE: 'Bootstrap-42' },
  )
  expect(tolerantCode.status).toBe(400)
  expect(((await tolerantCode.json()) as { error: string }).error).toContain(
    'نام کاربری',
  )

  // A second admin whose username collides is rejected before anything is created.
  expect(
    (
      await post(
        '/api/auth/setup',
        {
          code: 'bootstrap-code',
          username: 'owner',
          password: 'owner-password-123',
          secondAdmin: { username: 'owner', password: 'second-password-1' },
        },
        withCode,
      )
    ).status,
  ).toBe(400)

  const created = await post(
    '/api/auth/setup',
    {
      code: 'bootstrap-code',
      username: 'owner',
      password: 'owner-password-123',
      displayName: 'مالک',
      secondAdmin: {
        username: 'coowner',
        displayName: 'مالک دوم',
        password: 'coowner-password-1',
        role: 'owner',
      },
    },
    withCode,
  )
  expect(created.status).toBe(201)
  const payload = (await created.json()) as {
    admin: AdminAccount
    secondAdmin: AdminAccount | null
  }
  expect(payload.admin).toMatchObject({ username: 'owner', role: 'owner' })
  expect(payload.secondAdmin).toMatchObject({
    username: 'coowner',
    role: 'owner',
  })

  // Both accounts can sign in right away.
  expect((await login({ ...base, SETUP_CODE: 'bootstrap-code' }, 'coowner', 'coowner-password-1')).status).toBe(200)

  // Only a hash is stored, never the password itself.
  const row = await base.DB!.prepare(
    'SELECT password_hash FROM admins WHERE username = ?',
  )
    .bind('owner')
    .first<{ password_hash: string }>()
  expect(row?.password_hash.startsWith('pbkdf2$')).toBe(true)
  expect(row?.password_hash.includes('owner-password-123')).toBe(false)
})

test('repeated wrong passwords are rate limited', async () => {
  for (let attempt = 1; attempt <= 8; attempt += 1) {
    expect((await login(base, 'ghost', 'wrong-password-1')).status).toBe(401)
  }
  expect((await login(base, 'ghost', 'wrong-password-1')).status).toBe(429)
})

test('changing your own password needs the current one and revokes old sessions', async () => {
  const signedIn = await login(base, 'owner', 'owner-password-123')
  expect(signedIn.status).toBe(200)
  const session = cookieOf(signedIn)
  const { admin } = (await (await get('/api/session', base, session)).json()) as {
    admin: AdminAccount
  }

  const missingCurrent = await post(
    `/api/admins/${admin.id}/password`,
    { password: 'owner-password-456' },
    base,
    session,
  )
  expect(missingCurrent.status).toBe(403)

  const changed = await post(
    `/api/admins/${admin.id}/password`,
    { currentPassword: 'owner-password-123', password: 'owner-password-456' },
    base,
    session,
  )
  expect(changed.status).toBe(200)

  expect((await get('/api/workspace', base, session)).status).toBe(401)
  expect((await login(base, 'owner', 'owner-password-456')).status).toBe(200)
})

test('the last owner cannot be deleted and limits hold', async () => {
  const signedIn = await login(base, 'owner', 'owner-password-456')
  const session = cookieOf(signedIn)
  const { admins } = (await (
    await get('/api/admins', base, session)
  ).json()) as { admins: AdminAccount[] }
  const owner = admins.find((item) => item.username === 'owner')!

  const selfDelete = await app.request(
    `${ORIGIN}/api/admins/${owner.id}`,
    {
      method: 'DELETE',
      headers: { Cookie: session, Origin: ORIGIN },
    },
    base,
  )
  expect(selfDelete.status).toBe(400)

  // owner + coowner are already two of the five allowed accounts.
  for (let index = 3; index <= 5; index += 1) {
    expect(
      (
        await post(
          '/api/admins',
          {
            username: `manager${index}`,
            password: `manager-password-${index}`,
            role: 'admin',
          },
          base,
          session,
        )
      ).status,
    ).toBe(201)
  }
  expect(
    (
      await post(
        '/api/admins',
        { username: 'manager6', password: 'manager-password-6' },
        base,
        session,
      )
    ).status,
  ).toBe(409)
})

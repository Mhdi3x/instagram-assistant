import type { AdminAccount } from '../shared/types'

export const SESSION_COOKIE = 'ia_admin'
export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000
export const MAX_ADMINS = 5

/**
 * Cloudflare Workers rejects PBKDF2 above 100,000 rounds in production. Local
 * workerd and the tests remove that cap, so a higher value only fails on the
 * live site (the hash throws before anything is stored). Do not raise it.
 */
export const PASSWORD_ITERATIONS = 100_000
const THROTTLE_WINDOW_MS = 15 * 60 * 1000
const MAX_FAILURES = 8

export type AdminRow = {
  id: string
  username: string
  display_name: string
  role: string
  password_hash: string
  created_at: number
  last_login_at: number | null
}

const encoder = new TextEncoder()

export const adminView = (row: AdminRow): AdminAccount => ({
  id: row.id,
  username: row.username,
  displayName: row.display_name,
  role: row.role === 'owner' ? 'owner' : 'admin',
  lastLoginAt: row.last_login_at,
})

function toBase64(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

function fromBase64(value: string): Uint8Array | null {
  try {
    const binary = atob(value)
    const bytes = new Uint8Array(binary.length)
    for (let index = 0; index < binary.length; index += 1)
      bytes[index] = binary.charCodeAt(index)
    return bytes
  } catch {
    return null
  }
}

function sameBytes(left: Uint8Array, right: Uint8Array): boolean {
  if (left.length !== right.length) return false
  let diff = 0
  for (let index = 0; index < left.length; index += 1)
    diff |= (left[index] ?? 0) ^ (right[index] ?? 0)
  return diff === 0
}

/** Length-aware string comparison for the one-time setup code. */
export function safeEqual(left: string, right: string): boolean {
  return sameBytes(encoder.encode(left), encoder.encode(right))
}

const PERSIAN_ZERO = 0x06f0
const ARABIC_ZERO = 0x0660

/**
 * A code typed on a Persian keyboard turns its digits into ۰-۹, and a copy
 * often carries spaces, so both sides are normalized before comparing.
 */
export function normalizeSetupCode(value: string): string {
  return [...value]
    .map((char) => {
      const point = char.codePointAt(0) ?? 0
      if (point >= PERSIAN_ZERO && point <= PERSIAN_ZERO + 9)
        return String(point - PERSIAN_ZERO)
      if (point >= ARABIC_ZERO && point <= ARABIC_ZERO + 9)
        return String(point - ARABIC_ZERO)
      return char
    })
    .join('')
    .replace(/\s+/g, '')
    .toLowerCase()
}

async function derive(
  password: string,
  salt: Uint8Array,
  iterations: number,
): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(password),
    'PBKDF2',
    false,
    ['deriveBits'],
  )
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
    key,
    256,
  )
  return new Uint8Array(bits)
}

/** `pbkdf2$<iterations>$<saltB64>$<hashB64>`; the salt is unique per password. */
export async function hashPassword(password: string): Promise<string> {
  const salt = new Uint8Array(16)
  crypto.getRandomValues(salt)
  const hash = await derive(password, salt, PASSWORD_ITERATIONS)
  return `pbkdf2$${PASSWORD_ITERATIONS}$${toBase64(salt)}$${toBase64(hash)}`
}

export async function verifyPassword(
  password: string,
  stored: string,
): Promise<boolean> {
  const [scheme, iterationsRaw, saltRaw, hashRaw] = stored.split('$')
  if (scheme !== 'pbkdf2' || !saltRaw || !hashRaw) return false
  const iterations = Number(iterationsRaw)
  if (!Number.isInteger(iterations) || iterations < 10_000 || iterations > 1_000_000)
    return false
  const salt = fromBase64(saltRaw)
  const expected = fromBase64(hashRaw)
  if (!salt?.length || !expected) return false
  try {
    return sameBytes(await derive(password, salt, iterations), expected)
  } catch {
    // A stored count the runtime refuses should reject the login, not crash it.
    return false
  }
}

export function normalizeUsername(raw: string): string {
  return raw.trim().toLowerCase()
}

export function usernameProblem(username: string): string | null {
  return /^[a-z0-9._-]{3,32}$/.test(username)
    ? null
    : 'نام کاربری باید ۳ تا ۳۲ نویسهٔ لاتین، رقم یا . _ - باشد.'
}

export function passwordProblem(password: string): string | null {
  if (password.length < 10) return 'رمز عبور باید حداقل ۱۰ نویسه باشد.'
  if (password.length > 200) return 'رمز عبور بیش از حد طولانی است.'
  return null
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(value))
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('')
}

/** Only a hash of the session token is stored, so a database leak cannot log in. */
export async function createSession(
  db: D1Database,
  adminId: string,
): Promise<string> {
  const token = toBase64(crypto.getRandomValues(new Uint8Array(32)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')
  const now = Date.now()
  await db
    .prepare('DELETE FROM admin_sessions WHERE expires_at <= ?')
    .bind(now)
    .run()
  await db
    .prepare(
      'INSERT INTO admin_sessions (token_hash, admin_id, created_at, expires_at) VALUES (?, ?, ?, ?)',
    )
    .bind(await sha256Hex(token), adminId, now, now + SESSION_TTL_MS)
    .run()
  return token
}

export async function sessionAdmin(
  db: D1Database,
  token: string | null,
): Promise<AdminAccount | null> {
  if (!token) return null
  const row = await db
    .prepare(
      `SELECT a.* FROM admin_sessions s
       JOIN admins a ON a.id = s.admin_id
       WHERE s.token_hash = ? AND s.expires_at > ?`,
    )
    .bind(await sha256Hex(token), Date.now())
    .first<AdminRow>()
  return row ? adminView(row) : null
}

export async function endSession(
  db: D1Database,
  token: string | null,
): Promise<void> {
  if (!token) return
  await db
    .prepare('DELETE FROM admin_sessions WHERE token_hash = ?')
    .bind(await sha256Hex(token))
    .run()
}

export async function clearAdminSessions(
  db: D1Database,
  adminId: string,
): Promise<void> {
  await db
    .prepare('DELETE FROM admin_sessions WHERE admin_id = ?')
    .bind(adminId)
    .run()
}

/** True while this username+IP pair is locked out after repeated failures. */
export async function loginBlocked(
  db: D1Database,
  username: string,
  ip: string,
): Promise<boolean> {
  const row = await db
    .prepare(
      'SELECT failures, window_start FROM login_throttle WHERE username = ? AND ip = ?',
    )
    .bind(username, ip)
    .first<{ failures: number; window_start: number }>()
  return Boolean(
    row &&
      Date.now() - row.window_start < THROTTLE_WINDOW_MS &&
      row.failures >= MAX_FAILURES,
  )
}

/** One row per username+IP; the window restarts after a long pause. */
export async function recordFailure(
  db: D1Database,
  username: string,
  ip: string,
): Promise<void> {
  const now = Date.now()
  await db
    .prepare(
      `INSERT INTO login_throttle (username, ip, failures, window_start) VALUES (?, ?, 1, ?)
       ON CONFLICT(username, ip) DO UPDATE SET
         failures = CASE WHEN ? - window_start >= ? THEN 1 ELSE failures + 1 END,
         window_start = CASE WHEN ? - window_start >= ? THEN ? ELSE window_start END`,
    )
    .bind(
      username,
      ip,
      now,
      now,
      THROTTLE_WINDOW_MS,
      now,
      THROTTLE_WINDOW_MS,
      now,
    )
    .run()
}

export async function clearFailures(
  db: D1Database,
  username: string,
  ip: string,
): Promise<void> {
  await db
    .prepare('DELETE FROM login_throttle WHERE username = ? AND ip = ?')
    .bind(username, ip)
    .run()
}

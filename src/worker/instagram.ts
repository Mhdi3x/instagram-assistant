export type MetaConfig = {
  loginType: 'instagram' | 'facebook'
  igUserId: string
  pageId: string
  accessToken: string
}

export type MetaResult = { ok: boolean; error?: string }

/** Graph API version used for every call. */
const VERSION = 'v23.0'

const host = (loginType: MetaConfig['loginType']) =>
  loginType === 'facebook'
    ? 'https://graph.facebook.com'
    : 'https://graph.instagram.com'

/** Instagram Login talks as the IG account, Facebook Login as the linked Page. */
const senderId = (config: MetaConfig) =>
  config.loginType === 'facebook'
    ? config.pageId || config.igUserId
    : config.igUserId

async function readError(response: Response): Promise<string> {
  const body = await response.text().catch(() => '')
  try {
    const parsed = JSON.parse(body) as {
      error?: { message?: string; code?: number; error_subcode?: number }
    }
    if (parsed.error?.message)
      return parsed.error.code
        ? `${parsed.error.message} (${parsed.error.code})`
        : parsed.error.message
  } catch {
    // Non-JSON errors (gateway pages) fall through to the raw snippet.
  }
  return body.slice(0, 200) || `Meta API error ${response.status}`
}

async function post(
  url: string,
  token: string,
  body: Record<string, unknown>,
): Promise<MetaResult> {
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(body),
    })
    if (response.ok) return { ok: true }
    return { ok: false, error: await readError(response) }
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : 'Network error',
    }
  }
}

export function replyToComment(
  config: MetaConfig,
  commentId: string,
  message: string,
): Promise<MetaResult> {
  return post(
    `${host(config.loginType)}/${VERSION}/${encodeURIComponent(commentId)}/replies`,
    config.accessToken,
    { message },
  )
}

export function sendPrivateReply(
  config: MetaConfig,
  commentId: string,
  text: string,
): Promise<MetaResult> {
  return post(
    `${host(config.loginType)}/${VERSION}/${encodeURIComponent(senderId(config))}/messages`,
    config.accessToken,
    { recipient: { comment_id: commentId }, message: { text } },
  )
}

export function sendDirectMessage(
  config: MetaConfig,
  igsid: string,
  text: string,
): Promise<MetaResult> {
  return post(
    `${host(config.loginType)}/${VERSION}/${encodeURIComponent(senderId(config))}/messages`,
    config.accessToken,
    { recipient: { id: igsid }, message: { text } },
  )
}

const toHex = (buffer: ArrayBuffer) =>
  [...new Uint8Array(buffer)]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('')

/** Verify Meta's X-Hub-Signature-256 header against the raw request body. */
export async function verifySignature(
  secret: string,
  rawBody: string,
  header: string | null,
): Promise<boolean> {
  if (!header?.startsWith('sha256=')) return false
  const provided = header.slice('sha256='.length).toLowerCase()
  if (!/^[0-9a-f]{64}$/.test(provided)) return false
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const digest = toHex(
    await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(rawBody)),
  )
  if (digest.length !== provided.length) return false
  let mismatch = 0
  for (let index = 0; index < digest.length; index += 1)
    mismatch |= digest.charCodeAt(index) ^ provided.charCodeAt(index)
  return mismatch === 0
}

import type { AiQuota, Settings } from '../shared/types'

export type AiConfig = { apiKey: string; baseUrl: string; model: string }

type AiEnv = {
  OPENAI_API_KEY?: string
  OPENAI_BASE_URL?: string
  OPENAI_MODEL?: string
}

/**
 * The owner's own OpenAI-compatible key. It lives in the environment
 * (`.env` locally, Sites secrets when deployed) and never reaches the browser.
 */
export function aiConfig(env: AiEnv): AiConfig | null {
  const apiKey = env.OPENAI_API_KEY?.trim()
  if (!apiKey) return null
  return {
    apiKey,
    baseUrl: (env.OPENAI_BASE_URL?.trim() || 'https://freebuff.com/api/v1/paid')
      .replace(/\/+$/, ''),
    model: env.OPENAI_MODEL?.trim() || 'gpt-4o-mini',
  }
}

/** A model saved in the panel wins over the server default. */
export function modelFor(
  settings: Pick<Settings, 'aiModel'>,
  config: AiConfig,
): string {
  return settings.aiModel.trim() || config.model
}

/** The real answer of the provider, kept so the owner can see what went wrong. */
export type AiCheck = {
  ok: boolean
  status: number | null
  model: string
  baseUrl: string
  message: string
  ms: number
  /** What the provider says about the remaining allowance, if it says it. */
  quota: AiQuota | null
}

export type ReplyPurpose = 'comment' | 'private_reply' | 'dm'

type GenerateInput = {
  config: AiConfig
  settings: Settings
  knowledge: { title: string; content: string }[]
  history: { direction: 'in' | 'out'; text: string }[]
  inbound: string
  purpose: ReplyPurpose
}

const SYSTEM = `You are the Instagram assistant of a business, answering on its professional account.
Rules:
- Reply in the same language as the customer's message (Persian or English).
- Keep it short: one or two natural sentences, no hashtags, no markdown, no bullet points.
- Follow the business persona below for tone.
- Only state facts that appear in the business knowledge base. If something is missing, ask one short clarifying question.
- Never say you are an AI, never promise prices, discounts, refunds or delivery times that the knowledge base does not confirm.
- No links inside public comment replies.`

const TASK: Record<ReplyPurpose, string> = {
  comment:
    'Task: write a public reply to this Instagram comment. Friendly, one or two short sentences, invite them to send a DM for details.',
  private_reply:
    'Task: write a short first direct message to this person who just commented. Warm, one or two sentences, mention their comment and invite them to continue here in DM.',
  dm: 'Task: write the next direct message reply in this conversation.',
}

type ChatMessage = { role: 'system' | 'user'; content: string }

type ChatCall = {
  ok: boolean
  status: number | null
  body: string
  ms: number
  error: string
  quota: AiQuota | null
}

/** Reads the remaining allowance from the provider rate-limit headers. */
function readQuota(headers: Headers): AiQuota | null {
  const size = (name: string): number | null => {
    const raw = headers.get(name)
    if (!raw) return null
    const value = Number(raw)
    return Number.isFinite(value) ? Math.trunc(value) : null
  }
  const quota: AiQuota = {
    requestsLimit: size('x-ratelimit-limit-requests'),
    requestsRemaining: size('x-ratelimit-remaining-requests'),
    tokensLimit: size('x-ratelimit-limit-tokens'),
    tokensRemaining: size('x-ratelimit-remaining-tokens'),
    resetRequests: (headers.get('x-ratelimit-reset-requests') ?? '').slice(0, 40),
    resetTokens: (headers.get('x-ratelimit-reset-tokens') ?? '').slice(0, 40),
    at: Date.now(),
  }
  const known =
    quota.requestsRemaining !== null ||
    quota.requestsLimit !== null ||
    quota.tokensRemaining !== null
  return known ? quota : null
}

/** One OpenAI-compatible chat call. It never throws. */
async function postChat(
  config: AiConfig,
  model: string,
  messages: ChatMessage[],
  maxTokens: number,
  timeoutMs: number,
): Promise<ChatCall> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  const started = Date.now()
  try {
    const response = await fetch(`${config.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify({ model, temperature: 0.7, max_tokens: maxTokens, messages }),
      signal: controller.signal,
    })
    const body = await response.text()
    return {
      ok: response.ok,
      status: response.status,
      body,
      ms: Date.now() - started,
      error: response.ok ? '' : providerMessage(body, response.status),
      quota: readQuota(response.headers),
    }
  } catch (error) {
    return {
      ok: false,
      status: null,
      body: '',
      ms: Date.now() - started,
      error:
        error instanceof Error
          ? error.message.slice(0, 300)
          : 'ارتباط با ارائه‌دهنده برقرار نشد.',
      quota: null,
    }
  } finally {
    clearTimeout(timer)
  }
}

/** The provider error text, or a plain sentence when it sends none. */
function providerMessage(body: string, status: number): string {
  try {
    const parsed = JSON.parse(body) as { error?: { message?: unknown } }
    const message = parsed.error?.message
    if (typeof message === 'string' && message.trim())
      return message.trim().slice(0, 300)
  } catch {
    // Not JSON: fall through to the plain text of the answer.
  }
  const plain = body.replace(/\s+/g, ' ').trim()
  return plain ? plain.slice(0, 300) : `ارائه‌دهنده کد ${status} برگرداند.`
}

/** One short call to the provider, shared by the panel button and the pipeline. */
export function checkProvider(
  config: AiConfig,
  model: string,
  timeoutMs = 15_000,
): Promise<AiCheck> {
  return postChat(
    config,
    model,
    [{ role: 'user', content: 'Say OK.' }],
    20,
    timeoutMs,
  ).then((call) => ({
    ok: call.ok,
    status: call.status,
    model,
    baseUrl: config.baseUrl,
    message: call.error,
    ms: call.ms,
    quota: call.quota,
  }))
}

/** True when the provider says the model name itself is wrong. */
export function modelRejected(check: AiCheck): boolean {
  if (check.ok || (check.status !== 400 && check.status !== 404)) return false
  return (
    /model/i.test(check.message) &&
    /not found|not_found|does not exist|invalid|unknown|unsupported|decommission/i.test(
      check.message,
    )
  )
}

function buildUserPrompt(input: GenerateInput): string {
  const language =
    input.settings.language === 'fa'
      ? 'Always reply in Persian.'
      : input.settings.language === 'en'
        ? 'Always reply in English.'
        : "Match the language of the customer's latest message."

  const parts = [
    `Business persona:\n${input.settings.persona || 'Warm, professional, concise.'}`,
    language,
  ]
  if (input.knowledge.length)
    parts.push(
      `Business knowledge base:\n${input.knowledge
        .map((entry) => `- ${entry.title}: ${entry.content}`)
        .join('\n')}`,
    )
  if (input.history.length)
    parts.push(
      `Conversation so far:\n${input.history
        .map(
          (message) =>
            `${message.direction === 'in' ? 'Customer' : 'Business'}: ${message.text}`,
        )
        .join('\n')}`,
    )
  parts.push(`Customer's latest message:\n${input.inbound}`)
  parts.push(TASK[input.purpose])
  return parts.join('\n\n')
}

function clean(text: string): string {
  const trimmed = text
    .replace(/^[\"'«“](.*)[\"'»”]$/s, '$1')
    .replace(/\s+/g, ' ')
    .trim()
  return trimmed.slice(0, 900)
}

export type GenerateResult = {
  text: string | null
  failure: AiCheck | null
  quota: AiQuota | null
}

/**
 * Returns the reply text, or the failure the provider gave.
 * A failed call never throws, so the caller decides what to show instead.
 */
export async function generateReply(input: GenerateInput): Promise<GenerateResult> {
  const model = modelFor(input.settings, input.config)
  // A webhook answer runs in the background, and the runtime keeps that work
  // alive for about 30 seconds. A comment needs two replies, so each call gets
  // a short budget until the fallback text takes over.
  const call = await postChat(
    input.config,
    model,
    [
      { role: 'system', content: SYSTEM },
      { role: 'user', content: buildUserPrompt(input) },
    ],
    // Some providers use part of this budget for internal reasoning, so the
    // cap stays above the length the answer needs.
    700,
    12_000,
  )
  const failure: AiCheck = {
    ok: call.ok,
    status: call.status,
    model,
    baseUrl: input.config.baseUrl,
    message: call.error,
    ms: call.ms,
    quota: call.quota,
  }
  if (!call.ok) return { text: null, failure, quota: call.quota }

  try {
    const payload = JSON.parse(call.body) as {
      choices?: { message?: { content?: string } }[]
    }
    const content = payload.choices?.[0]?.message?.content
    // An empty answer is a failure too: silence here would hide it from the panel.
    if (typeof content !== 'string' || !content.trim())
      return {
        text: null,
        failure: {
          ...failure,
          ok: false,
          message: 'ارائه‌دهنده متن پاسخ را برنگرداند. سقف توکن یا تنظیمات مدل را بررسی کنید.',
        },
        quota: call.quota,
      }
    return { text: clean(content) || null, failure: null, quota: call.quota }
  } catch {
    return {
      text: null,
      failure: {
        ...failure,
        ok: false,
        message: 'پاسخ ارائه‌دهنده قابل خواندن نبود.',
      },
      quota: call.quota,
    }
  }
}

import type { Settings } from '../shared/types'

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
    .replace(/^["'«“](.*)["'»”]$/s, '$1')
    .replace(/\s+/g, ' ')
    .trim()
  return trimmed.slice(0, 900)
}

/** Returns null when AI is not configured or the provider call fails. */
export async function generateReply(
  input: GenerateInput,
): Promise<string | null> {
  const controller = new AbortController()
  // A webhook answer runs in the background, and the runtime keeps that work
  // alive for about 30 seconds. A comment needs two replies, so each call gets
  // a short budget until the fallback text takes over.
  const timer = setTimeout(() => controller.abort(), 12_000)
  try {
    const response = await fetch(`${input.config.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${input.config.apiKey}`,
      },
      body: JSON.stringify({
        model: input.settings.aiModel || input.config.model,
        temperature: 0.7,
        max_tokens: 320,
        messages: [
          { role: 'system', content: SYSTEM },
          {
            role: 'user',
            content: buildUserPrompt(input),
          },
        ],
      }),
      signal: controller.signal,
    })
    if (!response.ok) return null
    const payload = (await response.json()) as {
      choices?: { message?: { content?: string } }[]
    }
    const content = payload.choices?.[0]?.message?.content
    if (typeof content !== 'string') return null
    const reply = clean(content)
    return reply || null
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

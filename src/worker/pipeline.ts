import type {
  Channel,
  MessageAction,
  MessageStatus,
  PipelineResult,
  Settings,
} from '../shared/types'
import type { Env } from './auth'
import { aiConfig, generateReply, modelRejected, type AiCheck, type ReplyPurpose } from './ai'
import {
  insertMessage,
  loadSettings,
  logActivity,
  saveAiQuota,
  saveAiStatus,
  type WorkspaceRow,
} from './db'
import {
  replyToComment,
  sendDirectMessage,
  sendPrivateReply,
  type MetaConfig,
} from './instagram'

export type Incoming =
  | {
      kind: 'comment'
      externalId: string
      text: string
      fromId: string
      username: string | null
    }
  | {
      kind: 'message'
      externalId: string
      text: string
      fromId: string
      username: string | null
      story: boolean
    }

const channelOf = (incoming: Incoming): Channel =>
  incoming.kind === 'comment' ? 'comment' : incoming.story ? 'story' : 'dm'

function minutesOfDay(timezoneOffset: number, now = new Date()): number {
  const utc = now.getUTCHours() * 60 + now.getUTCMinutes()
  return ((utc + timezoneOffset) % 1440 + 1440) % 1440
}

function parseClock(value: string): number | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value)
  return match ? Number(match[1]) * 60 + Number(match[2]) : null
}

/** True when the assistant should answer right now. */
export function isOpenNow(settings: Settings, now = new Date()): boolean {
  if (!settings.businessHoursEnabled) return true
  const start = parseClock(settings.businessHoursStart)
  const end = parseClock(settings.businessHoursEnd)
  if (start === null || end === null || start === end) return true
  const current = minutesOfDay(settings.timezoneOffset, now)
  return start < end
    ? current >= start && current < end
    : current >= start || current < end
}

function metaConfig(workspace: WorkspaceRow): MetaConfig | null {
  if (!workspace.access_token || !workspace.ig_user_id) return null
  return {
    loginType: workspace.login_type === 'facebook' ? 'facebook' : 'instagram',
    igUserId: workspace.ig_user_id,
    pageId: workspace.page_id ?? '',
    accessToken: workspace.access_token,
  }
}

/** Sends through Meta, or records a simulated delivery when nothing is connected. */
export async function deliver(
  workspace: WorkspaceRow,
  action: MessageAction,
  targetId: string,
  text: string,
): Promise<{ status: MessageStatus; error: string | null }> {
  const config = metaConfig(workspace)
  if (!config) return { status: 'demo', error: null }
  const result =
    action === 'comment_reply'
      ? await replyToComment(config, targetId, text)
      : action === 'private_reply'
        ? await sendPrivateReply(config, targetId, text)
        : await sendDirectMessage(config, targetId, text)
  return result.ok
    ? { status: 'sent', error: null }
    : { status: 'failed', error: result.error ?? 'ارسال به اینستاگرام ناموفق بود.' }
}

async function upsertConversation(
  db: D1Database,
  workspaceId: string,
  channel: Channel,
  participantId: string,
  participantName: string | null,
): Promise<string> {
  const now = Date.now()
  const existing = await db
    .prepare(
      'SELECT id FROM conversations WHERE workspace_id = ? AND channel = ? AND participant_id = ?',
    )
    .bind(workspaceId, channel, participantId)
    .first<{ id: string }>()
  if (existing) {
    await db
      .prepare(
        `UPDATE conversations
         SET last_message_at = ?, unread = unread + 1,
             participant_name = CASE WHEN ? <> '' THEN ? ELSE participant_name END
         WHERE id = ?`,
      )
      .bind(now, participantName ?? '', participantName ?? '', existing.id)
      .run()
    return existing.id
  }
  const id = crypto.randomUUID()
  await db
    .prepare(
      `INSERT INTO conversations (id, workspace_id, channel, participant_id, participant_name, last_message_at, unread, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 1, ?)`,
    )
    .bind(id, workspaceId, channel, participantId, participantName ?? '', now, now)
    .run()
  return id
}

function matchedRule(
  rules: { kind: string; keyword: string; answer: string }[],
  kind: 'reply' | 'block',
  text: string,
) {
  const haystack = text.toLowerCase()
  return rules.find(
    (rule) =>
      rule.kind === kind &&
      rule.keyword.length > 0 &&
      haystack.includes(rule.keyword.toLowerCase()),
  )
}

/** Both unique indexes (conversation and message) report a duplicate this way. */
const isUniqueViolation = (error: unknown): boolean =>
  error instanceof Error && /unique constraint/i.test(error.message)

/** The single entry point for every inbound comment, story reply or DM. */
export async function handleIncoming(
  env: Env,
  workspace: WorkspaceRow,
  incoming: Incoming,
): Promise<PipelineResult> {
  const db = env.DB
  const empty: PipelineResult = {
    status: 'ignored',
    reason: null,
    conversationId: null,
    replies: [],
  }
  const text = incoming.text.replace(/\s+/g, ' ').trim().slice(0, 2000)
  if (!db) return { ...empty, reason: 'دیتابیس در دسترس نیست.' }
  if (!text) return { ...empty, reason: 'پیام ورودی متنی نداشت.' }

  const channel = channelOf(incoming)
  const duplicate = await db
    .prepare('SELECT id FROM messages WHERE workspace_id = ? AND external_id = ?')
    .bind(workspace.id, incoming.externalId)
    .first<{ id: string }>()
  if (duplicate) return { ...empty, status: 'duplicate' }

  let conversationId: string
  try {
    conversationId = await upsertConversation(
      db,
      workspace.id,
      channel,
      incoming.fromId,
      incoming.username,
    )
    await insertMessage(db, {
      workspaceId: workspace.id,
      conversationId,
      direction: 'in',
      channel,
      text,
      status: 'received',
      targetId:
        incoming.kind === 'comment' ? incoming.externalId : incoming.fromId,
      externalId: incoming.externalId,
    })
  } catch (error) {
    // Two deliveries of the same event can arrive at the same time. The unique
    // indexes let only one of them store the message; the other stops here.
    if (isUniqueViolation(error)) return { ...empty, status: 'duplicate' }
    throw error
  }

  const settings = await loadSettings(db, workspace.id)
  const skip = async (reason: string): Promise<PipelineResult> => {
    await logActivity(db, {
      workspaceId: workspace.id,
      externalId: incoming.externalId,
      channel,
      status: 'skipped',
      detail: reason,
    })
    return { status: 'skipped', reason, conversationId, replies: [] }
  }

  if (!settings.enabled) return skip('دستیار از پنل خاموش شده است.')
  const channelEnabled =
    channel === 'comment'
      ? settings.autoComments || settings.autoPrivateReplies
      : channel === 'story'
        ? settings.autoStories
        : settings.autoDms
  if (!channelEnabled) return skip('این کانال در پنل غیرفعال است.')
  if (
    settings.blacklist.some(
      (word) => word.trim() && text.toLowerCase().includes(word.toLowerCase()),
    )
  )
    return skip('پیام شامل کلمه‌های لیست سیاه بود.')

  const rules = await db
    .prepare('SELECT kind, keyword, answer FROM rules WHERE workspace_id = ?')
    .bind(workspace.id)
    .all<{ kind: string; keyword: string; answer: string }>()
  if (matchedRule(rules.results, 'block', text))
    return skip('با یک قاعده مسدودکننده مطابقت داشت.')
  const canned = matchedRule(rules.results, 'reply', text)

  const open = isOpenNow(settings)
  const offline = open ? '' : settings.offlineReply.trim()
  if (!open && !offline)
    return skip('خارج از ساعت پاسخ‌دهی است و پیام آفلاین تنظیم نشده.')

  const knowledge = await db
    .prepare(
      'SELECT title, content FROM knowledge WHERE workspace_id = ? ORDER BY created_at ASC LIMIT 50',
    )
    .bind(workspace.id)
    .all<{ title: string; content: string }>()
  const history =
    channel === 'comment'
      ? []
      : (
          await db
            .prepare(
              `SELECT direction, text FROM messages
               WHERE conversation_id = ? AND status <> 'skipped'
               ORDER BY created_at DESC LIMIT 8`,
            )
            .bind(conversationId)
            .all<{ direction: string; text: string }>()
        ).results
          .reverse()
          .map((row) => ({
            direction: (row.direction === 'out' ? 'out' : 'in') as 'in' | 'out',
            text: row.text,
          }))

  const targets: {
    action: MessageAction
    purpose: ReplyPurpose
    targetId: string
  }[] = []
  if (channel === 'comment') {
    if (settings.autoComments)
      targets.push({
        action: 'comment_reply',
        purpose: 'comment',
        targetId: incoming.externalId,
      })
    if (settings.autoPrivateReplies)
      targets.push({
        action: 'private_reply',
        purpose: 'private_reply',
        targetId: incoming.externalId,
      })
  } else {
    targets.push({
      action: 'message',
      purpose: 'dm',
      targetId: incoming.fromId,
    })
  }

  const config = aiConfig(env)
  const replies: PipelineResult['replies'] = []

  for (const target of targets) {
    let body = offline || canned?.answer.trim() || ''
    let failure: AiCheck | null = null
    if (!body && config) {
      const generated = await generateReply({
        config,
        settings,
        knowledge: knowledge.results,
        history,
        inbound: text,
        purpose: target.purpose,
      })
      body = generated.text ?? ''
      failure = generated.failure
      if (generated.quota) await saveAiQuota(db, workspace.id, generated.quota)
    }
    if (failure) {
      await saveAiStatus(db, workspace.id, {
        ok: failure.ok,
        status: failure.status,
        message: failure.message,
        model: failure.model,
      })
    }
    // A wrong model name is not a temporary problem. Stop here and show it in
    // the panel, instead of sending the fallback text as if all was fine.
    if (!body && failure && modelRejected(failure)) {
      replies.push({
        action: target.action,
        status: 'skipped',
        text: '',
        error: settings.aiModel.trim()
          ? `مدل «${failure.model}» که در تنظیمات ذخیره شده برای این ارائه‌دهنده معتبر نیست. فیلد مدل را خالی کنید یا نام درست را بگذارید.`
          : `مدل پیش‌فرض سرور «${failure.model}» برای این ارائه‌دهنده معتبر نیست. مدل سرویس در Sites → Secrets باید عوض شود.`,
      })
      continue
    }
    if (!body) body = settings.fallbackReply.trim()
    if (!body) {
      replies.push({
        action: target.action,
        status: 'skipped',
        text: '',
        error: 'پاسخی برای ارسال ساخته نشد.',
      })
      continue
    }

    if (settings.replyMode === 'draft') {
      await insertMessage(db, {
        workspaceId: workspace.id,
        conversationId,
        direction: 'out',
        channel,
        text: body,
        status: 'draft',
        action: target.action,
        targetId: target.targetId,
      })
      replies.push({ action: target.action, status: 'draft', text: body })
      continue
    }

    const delivered = await deliver(workspace, target.action, target.targetId, body)
    await insertMessage(db, {
      workspaceId: workspace.id,
      conversationId,
      direction: 'out',
      channel,
      text: body,
      status: delivered.status,
      action: target.action,
      targetId: target.targetId,
      error: delivered.error,
    })
    replies.push({
      action: target.action,
      status: delivered.status,
      text: body,
      ...(delivered.error ? { error: delivered.error } : {}),
    })
  }

  const answered = replies.some((reply) => reply.status !== 'skipped')
  const status = answered
    ? settings.replyMode === 'draft'
      ? 'drafted'
      : 'replied'
    : 'skipped'
  if (!answered)
    await logActivity(db, {
      workspaceId: workspace.id,
      externalId: incoming.externalId,
      channel,
      status: 'skipped',
      detail: 'هیچ پاسخی ساخته نشد.',
    })
  return { status, reason: null, conversationId, replies }
}

/** The newest inbound target of a conversation (a comment id or an IGSID). */
export async function replyTargetFor(
  db: D1Database,
  workspaceId: string,
  conversationId: string,
  participantId: string,
  channel: Channel,
): Promise<{ action: MessageAction; targetId: string } | null> {
  if (channel !== 'comment')
    return { action: 'message', targetId: participantId }
  const row = await db
    .prepare(
      `SELECT external_id FROM messages
       WHERE workspace_id = ? AND conversation_id = ? AND direction = 'in' AND external_id IS NOT NULL
       ORDER BY created_at DESC LIMIT 1`,
    )
    .bind(workspaceId, conversationId)
    .first<{ external_id: string }>()
  return row
    ? { action: 'comment_reply', targetId: row.external_id }
    : null
}

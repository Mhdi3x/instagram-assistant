import type { Channel, MessageStatus } from '../shared/types'

export async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, init)
  const body = (await response.json().catch(() => {
    throw new Error('ارتباط با سرور برقرار نشد. دوباره تلاش کنید.')
  })) as T & { error?: string }
  if (!response.ok)
    throw new Error(body.error || 'درخواست انجام نشد. دوباره تلاش کنید.')
  return body
}

export const send = (method: string, body?: unknown): RequestInit => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
})

export const CHANNEL_LABELS: Record<Channel, string> = {
  comment: 'کامنت',
  dm: 'دایرکت',
  story: 'استوری',
}

export const STATUS_LABELS: Record<MessageStatus, string> = {
  received: 'دریافت شد',
  sent: 'ارسال شد',
  demo: 'دمو (بدون اتصال)',
  draft: 'پیش‌نویس',
  failed: 'ناموفق',
  skipped: 'رد شد',
}

export function formatTime(value: number): string {
  return new Date(value).toLocaleString('fa-IR', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

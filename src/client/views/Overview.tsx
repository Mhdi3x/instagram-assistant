import { useEffect, useState } from 'react'
import type { PipelineResult, Settings, Stats, WorkspaceState } from '../../shared/types'
import { CHANNEL_LABELS, formatTime, request, send } from '../api'
import { Badge, Button, Card, Notice, Toggle } from '../ui'

const EMPTY_STATS: Stats = {
  inbound: 0,
  replies: 0,
  drafts: 0,
  failed: 0,
  conversations: 0,
  channels: { comment: 0, dm: 0, story: 0 },
  daily: [],
}

const CHANNEL_TOGGLES: { key: keyof Settings; label: string; hint: string }[] = [
  {
    key: 'autoComments',
    label: CHANNEL_LABELS.comment,
    hint: 'پاسخ عمومی زیر پست و ریلز',
  },
  {
    key: 'autoPrivateReplies',
    label: 'پاسخ خصوصی کامنت',
    hint: 'ارسال دایرکت به کامنت‌کننده',
  },
  { key: 'autoDms', label: CHANNEL_LABELS.dm, hint: 'گفتگو در دایرکت' },
  {
    key: 'autoStories',
    label: CHANNEL_LABELS.story,
    hint: 'پاسخ به ریپلای استوری',
  },
]

export function Overview({
  workspace,
  onSave,
  onRefresh,
}: {
  workspace: WorkspaceState
  onSave: (settings: Settings) => Promise<void>
  onRefresh: () => Promise<void>
}) {
  const [stats, setStats] = useState<Stats>(EMPTY_STATS)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [testChannel, setTestChannel] = useState<'comment' | 'dm' | 'story'>('comment')
  const [testText, setTestText] = useState('سلام، قیمت این محصول چنده؟')
  const [testResult, setTestResult] = useState<PipelineResult | null>(null)
  const [version, setVersion] = useState(0)

  useEffect(() => {
    let live = true
    void request<{ stats: Stats }>('/api/stats')
      .then((result) => {
        if (live) setStats(result.stats)
      })
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [version])

  const settings = workspace.settings
  const lastCheck = workspace.ai.lastCheck
  const quota = workspace.ai.quota
  const quotaEmpty = quota?.requestsRemaining === 0

  async function toggle(key: keyof Settings, value: boolean) {
    setBusy(true)
    setError('')
    try {
      await onSave({ ...settings, [key]: value })
    } catch (e) {
      setError(e instanceof Error ? e.message : 'ذخیره نشد.')
    } finally {
      setBusy(false)
    }
  }

  async function runTest() {
    setBusy(true)
    setError('')
    setTestResult(null)
    try {
      const result = await request<{ result: PipelineResult }>(
        '/api/simulate',
        send('POST', {
          channel: testChannel,
          text: testText,
          username: 'مشتری تست',
        }),
      )
      setTestResult(result.result)
      await onRefresh()
      setVersion((value) => value + 1)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'اجرای تست ناموفق بود.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="stack">
      {error && <Notice tone="danger">{error}</Notice>}

      {lastCheck && !lastCheck.ok && (
        <Notice tone="danger">
          هوش مصنوعی خطا می‌دهد: کد <b dir="ltr">{lastCheck.status ?? 'بی‌پاسخ'}</b>
          {' — '}
          {lastCheck.message || 'بدون توضیح'} (آخرین بررسی: {formatTime(lastCheck.at)}).
          پاسخ‌ها فعلاً از «متن جایگزین» ساخته می‌شوند.{' '}
        </Notice>
      )}
      {quotaEmpty && (
        <Notice tone="danger">
          سهمیهٔ درخواست ارائه‌دهنده تمام شد. تا بازنشانی، پاسخ‌ها از «متن جایگزین» ساخته
          می‌شوند.
        </Notice>
      )}
      {!workspace.ai.configured && (
        <Notice tone="info">
          کلید هوش مصنوعی تنظیم نشده است. پاسخ‌ها از قواعد کلیدواژه یا «متن جایگزین» ساخته
          می‌شوند.
        </Notice>
      )}

      <div className="stat-grid">
        <div className="stat">
          <span>پیام‌های دریافتی</span>
          <strong>{stats.inbound.toLocaleString('fa-IR')}</strong>
        </div>
        <div className="stat">
          <span>پاسخ‌های ارسال‌شده</span>
          <strong>{stats.replies.toLocaleString('fa-IR')}</strong>
        </div>
        <div className="stat">
          <span>پیش‌نویس‌های منتظر</span>
          <strong>{stats.drafts.toLocaleString('fa-IR')}</strong>
        </div>
        <div className="stat">
          <span>مکالمات</span>
          <strong>{stats.conversations.toLocaleString('fa-IR')}</strong>
        </div>
      </div>

      <div className="grid-2">
        <Card
          title="وضعیت دستیار"
          subtitle="کلید اصلی و کانال‌هایی که دستیار در آن‌ها جواب می‌دهد"
          action={
            <Badge tone={settings.enabled ? 'ok' : 'danger'}>
              {settings.enabled ? 'روشن' : 'خاموش'}
            </Badge>
          }
        >
          <div className="toggles">
            <Toggle
              checked={settings.enabled}
              disabled={busy}
              onChange={(value) => void toggle('enabled', value)}
              title="دستیار فعال باشد"
              description="با خاموش کردن این کلید هیچ پاسخی ارسال نمی‌شود"
            />
            {CHANNEL_TOGGLES.map((item) => (
              <Toggle
                key={item.key}
                checked={Boolean(settings[item.key])}
                disabled={busy || !settings.enabled}
                onChange={(value) => void toggle(item.key, value)}
                title={item.label}
                description={item.hint}
              />
            ))}
          </div>
          <div className="meta-row">
            <Badge tone={workspace.connection.connected ? 'ok' : 'warn'}>
              {workspace.connection.connected
                ? `متصل: @${workspace.connection.igUsername || workspace.connection.igUserId}`
                : 'اینستاگرام متصل نیست'}
            </Badge>
            <Badge
              tone={
                !workspace.ai.configured
                  ? 'warn'
                  : lastCheck && !lastCheck.ok
                    ? 'danger'
                    : 'ok'
              }
            >
              {workspace.ai.configured
                ? lastCheck && !lastCheck.ok
                  ? `هوش مصنوعی: خطا (کد ${lastCheck.status ?? 'بی‌پاسخ'})`
                  : `هوش مصنوعی آماده (${workspace.ai.model})`
                : 'کلید هوش مصنوعی تنظیم نشده'}
            </Badge>
            <Badge tone={settings.replyMode === 'auto' ? 'accent' : 'muted'}>
              {settings.replyMode === 'auto' ? 'ارسال خودکار' : 'پیش‌نویس + تأیید'}
            </Badge>
          </div>
        </Card>

        <Card
          title="تست دستیار"
          subtitle="یک پیام شبیه‌سازی‌شده بفرستید و ببینید چه تصمیمی گرفته می‌شود"
        >
          <div className="test-row">
            <select
              value={testChannel}
              onChange={(event) =>
                setTestChannel(event.target.value as 'comment' | 'dm' | 'story')
              }
            >
              <option value="comment">کامنت</option>
              <option value="dm">دایرکت</option>
              <option value="story">ریپلای استوری</option>
            </select>
            <input
              value={testText}
              onChange={(event) => setTestText(event.target.value)}
              placeholder="متن پیام مشتری"
            />
            <Button disabled={busy || !testText.trim()} onClick={() => void runTest()}>
              اجرای تست
            </Button>
          </div>
          {testResult && (
            <div className="test-result">
              {testResult.replies.length ? (
                testResult.replies.map((reply, index) => (
                  <div key={index} className="test-reply">
                    <Badge tone={reply.status === 'failed' ? 'danger' : 'ok'}>
                      {reply.action === 'comment_reply'
                        ? 'پاسخ کامنت'
                        : reply.action === 'private_reply'
                          ? 'دایرکت خصوصی'
                          : 'دایرکت'}
                    </Badge>
                    <p>{reply.text || '—'}</p>
                    {reply.error && <small>{reply.error}</small>}
                  </div>
                ))
              ) : (
                <Notice tone="info">
                  تصمیم: {testResult.status}
                  {testResult.reason ? ` — ${testResult.reason}` : ''}
                </Notice>
              )}
            </div>
          )}
          {!workspace.ai.configured && (
            <p className="hint-line">
              بدون کلید هوش مصنوعی، پاسخ‌ها از قواعد کلیدواژه یا «متن جایگزین» ساخته می‌شوند.
            </p>
          )}
        </Card>
      </div>

      <div className="grid-2">
        <Card title="ترافیک کانال‌ها" subtitle="پیام‌های دریافتی به تفکیک کانال">
          <ul className="bars">
            {(Object.keys(stats.channels) as (keyof Stats['channels'])[]).map(
              (key) => {
                const max = Math.max(1, ...Object.values(stats.channels))
                return (
                  <li key={key}>
                    <span>{CHANNEL_LABELS[key]}</span>
                    <div className="bar">
                      <div
                        style={{
                          width: `${Math.round((stats.channels[key] / max) * 100)}%`,
                        }}
                      />
                    </div>
                    <strong>{stats.channels[key].toLocaleString('fa-IR')}</strong>
                  </li>
                )
              },
            )}
          </ul>
        </Card>

        <Card title="۷ روز گذشته" subtitle="پیام دریافتی در برابر پاسخ ارسالی">
          <div className="sparkline">
            {stats.daily.map((day) => {
              const max = Math.max(
                1,
                ...stats.daily.map((item) => Math.max(item.inbound, item.replies)),
              )
              return (
                <div key={day.date} className="spark-col">
                  <div className="spark-bars">
                    <div
                      className="spark-in"
                      style={{ height: `${(day.inbound / max) * 100}%` }}
                      title={`دریافتی: ${day.inbound}`}
                    />
                    <div
                      className="spark-out"
                      style={{ height: `${(day.replies / max) * 100}%` }}
                      title={`پاسخ: ${day.replies}`}
                    />
                  </div>
                  <small>
                    {new Date(day.date).toLocaleDateString('fa-IR', {
                      month: 'short',
                      day: 'numeric',
                    })}
                  </small>
                </div>
              )
            })}
          </div>
          <div className="legend">
            <span><i className="dot dot-in" /> دریافتی</span>
            <span><i className="dot dot-out" /> پاسخ</span>
          </div>
        </Card>
      </div>

      <Card title="قدم بعدی" subtitle="برای اینکه دستیار روی اکانت واقعی جواب بدهد">
        <ol className="steps">
          <li>
            در بخش «اتصال اینستاگرام» شناسه اکانت، توکن دسترسی، توکن وبهوک و App Secret را
            ثبت کنید.
          </li>
          <li>
            آدرس وبهوک را در اپ متا ثبت و فیلدهای <code>comments</code>، <code>live_comments</code> و{' '}
            <code>messages</code> را فعال کنید.
          </li>
          <li>
            کلید <code>OPENAI_API_KEY</code> را تنظیم کنید تا پاسخ‌ها با هوش مصنوعی ساخته شوند.
          </li>
        </ol>
      </Card>
    </div>
  )
}

import { useEffect, useState } from 'react'
import type { Rule, Settings, WorkspaceState } from '../../shared/types'
import { request, send } from '../api'
import { Badge, Button, Card, Empty, Field, Notice, Toggle } from '../ui'

const TIMEZONES: { value: number; label: string }[] = [
  { value: 210, label: 'تهران (+۰۳:۳۰)' },
  { value: 240, label: 'دبی (+۰۴:۰۰)' },
  { value: 180, label: 'استانبول (+۰۳:۰۰)' },
  { value: 0, label: 'UTC / لندن' },
  { value: -300, label: 'نیویورک (−۰۵:۰۰)' },
  { value: -480, label: 'لس‌آنجلس (−۰۸:۰۰)' },
  { value: 330, label: 'دهلی (+۰۵:۳۰)' },
]

export function Automation({
  workspace,
  onSave,
}: {
  workspace: WorkspaceState
  onSave: (settings: Settings) => Promise<void>
}) {
  const [settings, setSettings] = useState<Settings>(workspace.settings)
  const [blacklistText, setBlacklistText] = useState(workspace.settings.blacklist.join('\n'))
  const [rules, setRules] = useState<Rule[]>([])
  const [ruleKind, setRuleKind] = useState<'reply' | 'block'>('reply')
  const [keyword, setKeyword] = useState('')
  const [answer, setAnswer] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)

  useEffect(() => {
    setSettings(workspace.settings)
    setBlacklistText(workspace.settings.blacklist.join('\n'))
  }, [workspace.settings])

  useEffect(() => {
    void request<{ rules: Rule[] }>('/api/rules')
      .then((result) => setRules(result.rules))
      .catch(() => undefined)
  }, [])

  function update<K extends keyof Settings>(key: K, value: Settings[K]) {
    setSettings((previous) => ({ ...previous, [key]: value }))
    setSaved(false)
  }

  async function save() {
    setBusy(true)
    setError('')
    try {
      await onSave({
        ...settings,
        blacklist: blacklistText
          .split('\n')
          .map((word) => word.trim())
          .filter(Boolean),
      })
      setSaved(true)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'ذخیره تنظیمات ناموفق بود.')
    } finally {
      setBusy(false)
    }
  }

  async function addRule() {
    setBusy(true)
    setError('')
    try {
      const result = await request<{ rule: Rule }>(
        '/api/rules',
        send('POST', { kind: ruleKind, keyword, answer }),
      )
      setRules((previous) => [result.rule, ...previous])
      setKeyword('')
      setAnswer('')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'افزودن قاعده ناموفق بود.')
    } finally {
      setBusy(false)
    }
  }

  async function removeRule(id: string) {
    setBusy(true)
    try {
      await request(`/api/rules/${id}`, send('DELETE'))
      setRules((previous) => previous.filter((rule) => rule.id !== id))
    } catch (e) {
      setError(e instanceof Error ? e.message : 'حذف قاعده ناموفق بود.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="stack">
      {error && <Notice tone="danger">{error}</Notice>}
      {saved && <Notice tone="ok">تنظیمات ذخیره شد.</Notice>}

      <div className="grid-2">
        <Card title="کانال‌ها" subtitle="دستیار روی کدام کانال‌ها پاسخ بدهد">
          <div className="toggles">
            <Toggle
              checked={settings.enabled}
              onChange={(value) => update('enabled', value)}
              title="دستیار روشن باشد"
              description="کلید اصلی؛ خاموش یعنی هیچ پاسخی ارسال نمی‌شود"
            />
            <Toggle
              checked={settings.autoComments}
              onChange={(value) => update('autoComments', value)}
              title="پاسخ کامنت‌ها"
            />
            <Toggle
              checked={settings.autoPrivateReplies}
              onChange={(value) => update('autoPrivateReplies', value)}
              title="پاسخ خصوصی کامنت"
              description="یک دایرکت برای کامنت‌کننده بفرستد"
            />
            <Toggle
              checked={settings.autoDms}
              onChange={(value) => update('autoDms', value)}
              title="پاسخ دایرکت"
            />
            <Toggle
              checked={settings.autoStories}
              onChange={(value) => update('autoStories', value)}
              title="پاسخ ریپلای استوری"
            />
          </div>
        </Card>

        <Card title="حالت ارسال" subtitle="خودکار یا با تأیید شما">
          <div className="radio-group">
            <label className={settings.replyMode === 'auto' ? 'is-selected' : ''}>
              <input
                type="radio"
                name="replyMode"
                checked={settings.replyMode === 'auto'}
                onChange={() => update('replyMode', 'auto')}
              />
              <span>
                <strong>ارسال خودکار</strong>
                <small>دستیار بلافاصله جواب می‌دهد.</small>
              </span>
            </label>
            <label className={settings.replyMode === 'draft' ? 'is-selected' : ''}>
              <input
                type="radio"
                name="replyMode"
                checked={settings.replyMode === 'draft'}
                onChange={() => update('replyMode', 'draft')}
              />
              <span>
                <strong>پیش‌نویس + تأیید</strong>
                <small>همه پاسخ‌ها در صندوق ورودی منتظر تأیید می‌مانند.</small>
              </span>
            </label>
          </div>
          <Field
            label="متن جایگزین (وقتی پاسخ دیگری ساخته نشد)"
            hint="اگر کلید هوش مصنوعی تنظیم نشده باشد، همین متن ارسال می‌شود."
          >
            <textarea
              rows={3}
              value={settings.fallbackReply}
              onChange={(event) => update('fallbackReply', event.target.value)}
            />
          </Field>
        </Card>
      </div>

      <Card
        title="ساعات پاسخ‌دهی"
        subtitle="بیرون از این بازه، پیام آفلاین ارسال می‌شود"
        action={
          <Badge tone={settings.businessHoursEnabled ? 'accent' : 'muted'}>
            {settings.businessHoursEnabled
              ? `${settings.businessHoursStart}–${settings.businessHoursEnd}`
              : 'همیشه فعال'}
          </Badge>
        }
      >
        <Toggle
          checked={settings.businessHoursEnabled}
          onChange={(value) => update('businessHoursEnabled', value)}
          title="فقط در ساعات کاری پاسخ بده"
        />
        <div className="form-row">
          <Field label="شروع">
            <input
              type="time"
              value={settings.businessHoursStart}
              onChange={(event) => update('businessHoursStart', event.target.value)}
            />
          </Field>
          <Field label="پایان">
            <input
              type="time"
              value={settings.businessHoursEnd}
              onChange={(event) => update('businessHoursEnd', event.target.value)}
            />
          </Field>
          <Field label="منطقه زمانی">
            <select
              value={settings.timezoneOffset}
              onChange={(event) => update('timezoneOffset', Number(event.target.value))}
            >
              {TIMEZONES.map((zone) => (
                <option key={zone.value} value={zone.value}>
                  {zone.label}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <Field
          label="پیام خارج از ساعت کاری"
          hint="خالی بگذارید تا بیرون از ساعت کاری پاسخی ارسال نشود."
        >
          <input
            value={settings.offlineReply}
            onChange={(event) => update('offlineReply', event.target.value)}
            placeholder="الان خارج از ساعت کاری هستیم؛ صبح اولین فرصت جواب می‌دهیم."
          />
        </Field>
      </Card>

      <Card title="لیست سیاه" subtitle="هر خط یک کلمه یا عبارت؛ پیام‌های حاوی آن‌ها بی‌پاسخ می‌مانند">
        <textarea
          rows={4}
          value={blacklistText}
          onChange={(event) => {
            setBlacklistText(event.target.value)
            setSaved(false)
          }}
          placeholder={'تبلیغ\nکلاهبرداری\nلینک بده'}
        />
      </Card>

      <Card title="قواعد کلیدواژه" subtitle="پاسخ ثابت برای سؤالات تکراری یا مسدود کردن پیام">
        {rules.length ? (
          <ul className="rule-list">
            {rules.map((rule) => (
              <li key={rule.id}>
                <div>
                  <Badge tone={rule.kind === 'block' ? 'danger' : 'accent'}>
                    {rule.kind === 'block' ? 'مسدود' : 'پاسخ ثابت'}
                  </Badge>
                  <strong>{rule.keyword}</strong>
                  {rule.answer && <p>{rule.answer}</p>}
                </div>
                <Button variant="ghost" disabled={busy} onClick={() => void removeRule(rule.id)}>
                  حذف
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <Empty title="قاعده‌ای ثبت نشده" text="مثلاً کلیدواژه «قیمت» با پاسخ ثابت." />
        )}
        <div className="rule-form">
          <select
            value={ruleKind}
            onChange={(event) => setRuleKind(event.target.value as 'reply' | 'block')}
          >
            <option value="reply">پاسخ ثابت</option>
            <option value="block">مسدود کردن</option>
          </select>
          <input
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
            placeholder="کلیدواژه"
          />
          {ruleKind === 'reply' && (
            <input
              value={answer}
              onChange={(event) => setAnswer(event.target.value)}
              placeholder="پاسخ ثابت"
            />
          )}
          <Button
            disabled={busy || !keyword.trim() || (ruleKind === 'reply' && !answer.trim())}
            onClick={() => void addRule()}
          >
            افزودن
          </Button>
        </div>
      </Card>

      <div className="sticky-save">
        <Button disabled={busy} onClick={() => void save()}>
          {busy ? 'در حال ذخیره…' : 'ذخیره تنظیمات'}
        </Button>
      </div>
    </div>
  )
}

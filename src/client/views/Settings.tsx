import { useEffect, useState } from 'react'
import type { Settings as SettingsType, WorkspaceState } from '../../shared/types'
import { Badge, Button, Card, Field, Notice } from '../ui'

export function Settings({
  workspace,
  onSave,
}: {
  workspace: WorkspaceState
  onSave: (settings: SettingsType) => Promise<void>
}) {
  const [form, setForm] = useState<SettingsType>(workspace.settings)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)

  useEffect(() => {
    setForm(workspace.settings)
  }, [workspace.settings])

  async function save() {
    setBusy(true)
    setError('')
    setSaved(false)
    try {
      await onSave(form)
      setSaved(true)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'ذخیره ناموفق بود.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="stack">
      {error && <Notice tone="danger">{error}</Notice>}
      {saved && <Notice tone="ok">تنظیمات ذخیره شد.</Notice>}

      <Card title="شخصیت دستیار" subtitle="لحن و قواعد حرف زدن با مشتری">
        <Field
          label="پرسونا"
          hint="هرچه دقیق‌تر، پاسخ‌ها به برند شما نزدیک‌تر می‌شود."
        >
          <textarea
            rows={5}
            value={form.persona}
            onChange={(event) => setForm({ ...form, persona: event.target.value })}
            placeholder="صمیمی و محترم، بدون اصرار به فروش، همیشه دعوت به دایرکت برای جزئیات."
          />
        </Field>
        <div className="form-row">
          <Field label="زبان پاسخ">
            <select
              value={form.language}
              onChange={(event) =>
                setForm({ ...form, language: event.target.value as SettingsType['language'] })
              }
            >
              <option value="auto">خودکار (همان زبان مشتری)</option>
              <option value="fa">همیشه فارسی</option>
              <option value="en">همیشه انگلیسی</option>
            </select>
          </Field>
          <Field label="مدل هوش مصنوعی" hint="خالی یعنی مدل پیش‌فرض؛ مثلاً gpt-4o-mini">
            <input
              value={form.aiModel}
              onChange={(event) => setForm({ ...form, aiModel: event.target.value })}
              placeholder="gpt-4o-mini"
              dir="ltr"
            />
          </Field>
        </div>
        <div className="form-actions">
          <Button disabled={busy} onClick={() => void save()}>
            {busy ? 'در حال ذخیره…' : 'ذخیره'}
          </Button>
        </div>
      </Card>

      <Card
        title="هوش مصنوعی"
        subtitle="کلید شما فقط در سرور نگهداری می‌شود و هرگز به مرورگر نمی‌رسد"
        action={
          <Badge tone={workspace.ai.configured ? 'ok' : 'warn'}>
            {workspace.ai.configured ? 'آماده' : 'تنظیم نشده'}
          </Badge>
        }
      >
        {workspace.ai.configured ? (
          <ul className="kv">
            <li>
              <span>مدل</span>
              <code dir="ltr">{workspace.ai.model}</code>
            </li>
            <li>
              <span>سرویس</span>
              <code dir="ltr">{workspace.ai.baseUrl}</code>
            </li>
          </ul>
        ) : (
          <Notice tone="info">
            برای پاسخ‌های هوشمند، کلید <code>OPENAI_API_KEY</code> را در فایل{' '}
            <code>.env</code> (اجرای محلی) یا در Sites → Secrets (نسخه آنلاین) قرار
            دهید. تا آن زمان پاسخ‌ها از قواعد و متن جایگزین ساخته می‌شوند.
          </Notice>
        )}
      </Card>

      <Card title="حریم خصوصی داده‌ها" subtitle="چه چیزی ذخیره می‌شود">
        <ul className="plain-list">
          <li>متن کامنت‌ها، ریپلای استوری‌ها و دایرکت‌ها در دیتابیس همین پنل ذخیره می‌شود.</li>
          <li>برای ساخت پاسخ، همان متن به سرویس هوش مصنوعی خودتان فرستاده می‌شود.</li>
          <li>توکن‌ها فقط برای صدا زدن Graph API استفاده می‌شوند و به مرورگر برنمی‌گردند.</li>
        </ul>
      </Card>
    </div>
  )
}

import { useEffect, useState } from 'react'
import type { Settings as SettingsType, WorkspaceState } from '../../shared/types'
import { formatTime, request } from '../api'
import { Badge, Button, Card, Field, Notice } from '../ui'

type DiagResult = {
  configured: boolean
  ok: boolean
  status: number | null
  baseUrl: string
  model: string
  savedModel: string
  message: string
  modelRejected: boolean
  rejectedSource: 'saved' | 'server' | null
  ms?: number
}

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
  const [checking, setChecking] = useState(false)
  const [checkResult, setCheckResult] = useState<DiagResult | null>(null)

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

  async function checkProvider() {
    setChecking(true)
    setError('')
    try {
      setCheckResult(await request<DiagResult>('/api/diag-ai'))
    } catch (e) {
      setError(e instanceof Error ? e.message : 'بررسی ارائه‌دهنده ناموفق بود.')
    } finally {
      setChecking(false)
    }
  }

  const lastCheck = workspace.ai.lastCheck
  const quota = workspace.ai.quota
  const quotaEmpty = quota?.requestsRemaining === 0
  const num = (value: number | null): string =>
    value === null ? 'نامعلوم' : value.toLocaleString('fa-IR')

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
          <Field
            label="مدل هوش مصنوعی"
            hint="خالی یعنی مدل پیش‌فرض سرور. نام مدل باید برای همان سرویس معتبر باشد."
          >
            <input
              value={form.aiModel}
              onChange={(event) => setForm({ ...form, aiModel: event.target.value })}
              placeholder="خالی = مدل پیش‌فرض"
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
          <Badge
            tone={
              checkResult
                ? checkResult.ok
                  ? 'ok'
                  : 'danger'
                : workspace.ai.configured
                  ? 'ok'
                  : 'warn'
            }
          >
            {checkResult
              ? checkResult.ok
                ? 'پاسخ گرفت'
                : 'خطا'
              : workspace.ai.configured
                ? 'آماده'
                : 'تنظیم نشده'}
          </Badge>
        }
      >
        {workspace.ai.configured ? (
          <>
            <ul className="kv">
              <li>
                <span>مدل</span>
                <code dir="ltr">{workspace.ai.model}</code>
              </li>
              <li>
                <span>سرویس</span>
                <code dir="ltr">{workspace.ai.baseUrl}</code>
              </li>
              {workspace.ai.savedModel && (
                <li>
                  <span>مدل ذخیره‌شده</span>
                  <code dir="ltr">{workspace.ai.savedModel}</code>
                </li>
              )}
            </ul>
            <div className="form-actions">
              <Button
                variant="soft"
                disabled={checking}
                onClick={() => void checkProvider()}
              >
                {checking ? 'در حال بررسی…' : 'بررسی ارائه‌دهنده'}
              </Button>
            </div>
            {checkResult ? (
              <Notice tone={checkResult.ok ? 'ok' : 'danger'}>
                کد وضعیت: <b dir="ltr">{checkResult.status ?? 'بی‌پاسخ'}</b>
                {' — '}
                {checkResult.ok
                  ? `مدل ${checkResult.model} پاسخ داد.`
                  : checkResult.message || 'ارائه‌دهنده پاسخ نداد.'}
                {checkResult.modelRejected
                  ? checkResult.rejectedSource === 'saved'
                    ? ' نام مدل ذخیره‌شده برای این سرویس معتبر نیست. فیلد «مدل هوش مصنوعی» را خالی کنید و ذخیره کنید.'
                    : ' مدل پیش‌فرض سرور برای این سرویس معتبر نیست. مدل سرویس باید عوض شود.'
                  : ''}
              </Notice>
            ) : lastCheck && !lastCheck.ok ? (
              <Notice tone="danger">
                آخرین پاسخ ناموفق ({formatTime(lastCheck.at)}): کد{' '}
                <b dir="ltr">{lastCheck.status ?? 'بی‌پاسخ'}</b>
                {' — '}
                {lastCheck.message || 'بدون توضیح'}
              </Notice>
            ) : (
              <Notice tone="info">
                با دکمهٔ بالا یک درخواست کوچک به سرویس می‌رود. اگر کد ۲۰۰ بیاید،
                پاسخ‌ها از هوش مصنوعی ساخته می‌شوند.
              </Notice>
            )}
          </>
        ) : (
          <Notice tone="info">
            برای پاسخ‌های هوشمند، کلید <code>OPENAI_API_KEY</code> را در فایل{' '}
            <code>.env</code> (اجرای محلی) یا در Sites → Secrets (نسخه آنلاین) قرار
            دهید. تا آن زمان پاسخ‌ها از قواعد و متن جایگزین ساخته می‌شوند.
          </Notice>
        )}
      </Card>

      <Card
        title="سهمیه هوش مصنوعی"
        subtitle="عددی که ارائه‌دهنده در پاسخ خودش اعلام می‌کند"
        action={
          quota ? (
            <Badge tone={quotaEmpty ? 'danger' : 'ok'}>
              {quotaEmpty ? 'تمام شد' : 'باقی‌مانده'}
            </Badge>
          ) : undefined
        }
      >
        {quota ? (
          <>
            <ul className="kv">
              <li>
                <span>درخواست باقی‌مانده</span>
                <code dir="ltr">
                  {num(quota.requestsRemaining)} / {num(quota.requestsLimit)}
                </code>
              </li>
              <li>
                <span>توکن باقی‌مانده</span>
                <code dir="ltr">
                  {num(quota.tokensRemaining)} / {num(quota.tokensLimit)}
                </code>
              </li>
              {(quota.resetRequests || quota.resetTokens) && (
                <li>
                  <span>بازنشانی</span>
                  <code dir="ltr">{quota.resetRequests || quota.resetTokens}</code>
                </li>
              )}
              <li>
                <span>آخرین به‌روزرسانی</span>
                <span>{formatTime(quota.at)}</span>
              </li>
            </ul>
            {quotaEmpty && (
              <Notice tone="danger">
                درخواست باقی‌مانده صفر است. پاسخ‌های تازه تا بازنشانی سهمیه با «متن جایگزین»
                ساخته می‌شوند.
              </Notice>
            )}
          </>
        ) : (
          <Notice tone="info">
            هنوز عددی از ارائه‌دهنده نرسیده است. با اولین پاسخ یا با دکمهٔ «بررسی
            ارائه‌دهنده» پر می‌شود.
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

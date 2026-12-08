import { useEffect, useState } from 'react'
import type { WorkspaceState } from '../../shared/types'
import { request, send } from '../api'
import { Badge, Button, Card, Field, Notice } from '../ui'

export function Connect({
  workspace,
  onWorkspace,
}: {
  workspace: WorkspaceState
  onWorkspace: (next: WorkspaceState) => void
}) {
  const connection = workspace.connection
  const [form, setForm] = useState({
    loginType: connection.loginType,
    igUserId: connection.igUserId,
    igUsername: connection.igUsername,
    pageId: connection.pageId,
    accessToken: '',
    verifyToken: '',
    appSecret: '',
  })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    setForm((previous) => ({
      ...previous,
      loginType: connection.loginType,
      igUserId: connection.igUserId,
      igUsername: connection.igUsername,
      pageId: connection.pageId,
    }))
  }, [connection])

  const webhookUrl = `${window.location.origin}${workspace.webhook.path}`

  async function save() {
    setBusy(true)
    setError('')
    setSaved(false)
    try {
      const next = await request<WorkspaceState>(
        '/api/connection',
        send('PUT', form),
      )
      onWorkspace(next)
      setForm((previous) => ({
        ...previous,
        accessToken: '',
        verifyToken: '',
        appSecret: '',
      }))
      setSaved(true)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'ذخیره اتصال ناموفق بود.')
    } finally {
      setBusy(false)
    }
  }

  async function disconnect() {
    setBusy(true)
    setError('')
    try {
      const next = await request<WorkspaceState>('/api/connection', send('DELETE'))
      onWorkspace(next)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'قطع اتصال ناموفق بود.')
    } finally {
      setBusy(false)
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(webhookUrl)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      setCopied(false)
    }
  }

  return (
    <div className="stack">
      {error && <Notice tone="danger">{error}</Notice>}
      {saved && <Notice tone="ok">اطلاعات اتصال ذخیره شد.</Notice>}

      <Card
        title="وضعیت اتصال"
        subtitle="هر سه مورد برای فعال شدن وبهوک لازم است"
        action={
          <Badge tone={connection.connected ? 'ok' : 'warn'}>
            {connection.connected ? 'متصل' : 'تکمیل نشده'}
          </Badge>
        }
      >
        <div className="meta-row">
          <Badge tone={connection.hasAccessToken ? 'ok' : 'warn'}>توکن دسترسی</Badge>
          <Badge tone={connection.hasVerifyToken ? 'ok' : 'warn'}>توکن وبهوک</Badge>
          <Badge tone={connection.hasAppSecret ? 'ok' : 'warn'}>App Secret</Badge>
        </div>
      </Card>

      <Card title="اطلاعات اپ متا" subtitle="از داشبورد Meta for Developers بردارید">
        <div className="form-row">
          <Field label="نوع ورود">
            <select
              value={form.loginType}
              onChange={(event) =>
                setForm({
                  ...form,
                  loginType: event.target.value as 'instagram' | 'facebook',
                })
              }
            >
              <option value="instagram">Instagram Login</option>
              <option value="facebook">Facebook Login (با پیج)</option>
            </select>
          </Field>
          <Field label="شناسه اکانت اینستاگرام" hint="Instagram Business Account ID">
            <input
              value={form.igUserId}
              onChange={(event) => setForm({ ...form, igUserId: event.target.value })}
              placeholder="178414..."
            />
          </Field>
          <Field label="نام کاربری" hint="فقط برای نمایش در پنل">
            <input
              value={form.igUsername}
              onChange={(event) => setForm({ ...form, igUsername: event.target.value })}
              placeholder="your.brand"
            />
          </Field>
        </div>

        {form.loginType === 'facebook' && (
          <Field label="شناسه پیج فیسبوک" hint="Page ID متصل به اکانت اینستاگرام">
            <input
              value={form.pageId}
              onChange={(event) => setForm({ ...form, pageId: event.target.value })}
            />
          </Field>
        )}

        <Field
          label="توکن دسترسی"
          hint={
            connection.hasAccessToken
              ? 'توکن ذخیره شده است؛ برای تغییر مقدار جدید را وارد کنید.'
              : 'Page access token یا Instagram user access token'
          }
        >
          <input
            type="password"
            value={form.accessToken}
            onChange={(event) => setForm({ ...form, accessToken: event.target.value })}
            placeholder={connection.hasAccessToken ? '••••••••' : 'EAAG...'}
            autoComplete="off"
          />
        </Field>
        <div className="form-row">
          <Field label="توکن وبهوک" hint="همین مقدار را در تنظیمات وبهوک متا وارد کنید">
            <input
              value={form.verifyToken}
              onChange={(event) => setForm({ ...form, verifyToken: event.target.value })}
              placeholder={connection.hasVerifyToken ? '••••••••' : 'my-verify-token'}
              autoComplete="off"
            />
          </Field>
          <Field label="App Secret" hint="برای امضای وبهوک و جلوگیری از درخواست جعلی">
            <input
              type="password"
              value={form.appSecret}
              onChange={(event) => setForm({ ...form, appSecret: event.target.value })}
              placeholder={connection.hasAppSecret ? '••••••••' : 'App Secret'}
              autoComplete="off"
            />
          </Field>
        </div>

        <div className="form-actions">
          <Button
            variant="ghost"
            disabled={busy || !connection.igUserId}
            onClick={() => void disconnect()}
          >
            قطع اتصال
          </Button>
          <Button disabled={busy || !form.igUserId.trim()} onClick={() => void save()}>
            {busy ? 'در حال ذخیره…' : 'ذخیره اتصال'}
          </Button>
        </div>
      </Card>

      <Card title="آدرس وبهوک" subtitle="این آدرس را در بخش Webhooks اپ متا ثبت کنید">
        <div className="copy-row">
          <code dir="ltr">{webhookUrl}</code>
          <Button variant="soft" onClick={() => void copy()}>
            {copied ? 'کپی شد ✓' : 'کپی'}
          </Button>
        </div>
        <p className="hint-line">
          فیلدهای لازم برای اشتراک:{' '}
          <code>comments</code>، <code>live_comments</code>، <code>messages</code>
        </p>
      </Card>

      <Card title="چک‌لیست راه‌اندازی" subtitle="روی اپ متا انجام دهید">
        <ol className="steps">
          <li>اکانت اینستاگرام باید Business یا Creator باشد و به یک Page فیسبوک وصل باشد.</li>
          <li>
            در Meta for Developers یک اپ بسازید و محصول <code>Instagram</code> را اضافه کنید.
          </li>
          <li>
            دسترسی‌ها: <code>instagram_basic</code>، <code>instagram_manage_messages</code>،{' '}
            <code>instagram_manage_comments</code>، <code>pages_manage_metadata</code>،{' '}
            <code>pages_messaging</code>
          </li>
          <li>Webhook را با آدرس بالا و توکن وبهوک همین صفحه ثبت و فیلدها را Subscribe کنید.</li>
          <li>
            اپ را Publish کنید؛ برای دریافت رویداد کاربران دیگر، App Review لازم است.
          </li>
        </ol>
        <Notice tone="info">
          تا وقتی App Secret ثبت نشده باشد، رویدادهای وبهوک پذیرفته نمی‌شوند تا کسی نتواند
          با درخواست جعلی برای شما پیام بسازد.
        </Notice>
      </Card>
    </div>
  )
}

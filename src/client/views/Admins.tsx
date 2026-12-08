import { useCallback, useEffect, useState } from 'react'
import type { AdminAccount } from '../../shared/types'
import { formatTime, request, send } from '../api'
import { Badge, Button, Card, Field, Notice } from '../ui'

const roleLabel = (role: AdminAccount['role']) =>
  role === 'owner' ? 'مالک' : 'مدیر'

export function Admins({ admin }: { admin: AdminAccount }) {
  const [admins, setAdmins] = useState<AdminAccount[]>([])
  const [maxAdmins, setMaxAdmins] = useState(5)
  const [form, setForm] = useState({
    username: '',
    displayName: '',
    password: '',
    role: 'admin' as AdminAccount['role'],
  })
  const [edit, setEdit] = useState<{
    id: string
    password: string
    currentPassword: string
  } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const load = useCallback(async () => {
    const data = await request<{ admins: AdminAccount[]; maxAdmins: number }>(
      '/api/admins',
    )
    setAdmins(data.admins)
    setMaxAdmins(data.maxAdmins)
  }, [])

  useEffect(() => {
    void load().catch((e) =>
      setError(e instanceof Error ? e.message : 'بارگذاری حساب‌ها ناموفق بود.'),
    )
  }, [load])

  async function run(action: () => Promise<void>, message: string) {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await action()
      await load()
      setNotice(message)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'درخواست انجام نشد.')
    } finally {
      setBusy(false)
    }
  }

  async function create() {
    await run(async () => {
      await request<{ admin: AdminAccount }>('/api/admins', send('POST', form))
      setForm({ username: '', displayName: '', password: '', role: 'admin' })
    }, 'حساب مدیر جدید ساخته شد.')
  }

  async function changePassword() {
    if (!edit) return
    const target = admins.find((item) => item.id === edit.id)
    await run(async () => {
      await request<{ ok: boolean }>(
        `/api/admins/${edit.id}/password`,
        send('POST', {
          password: edit.password,
          ...(edit.id === admin.id
            ? { currentPassword: edit.currentPassword }
            : {}),
        }),
      )
      setEdit(null)
    }, `رمز ${target?.username ?? 'حساب'} تغییر کرد.`)
  }

  async function remove(item: AdminAccount) {
    if (!window.confirm(`حساب «${item.username}» حذف شود؟`)) return
    await run(
      async () => {
        await request<{ ok: boolean }>(
          `/api/admins/${item.id}`,
          send('DELETE'),
        )
      },
      'حساب حذف شد.',
    )
  }

  return (
    <div className="stack">
      {error && <Notice tone="danger">{error}</Notice>}
      {notice && <Notice tone="ok">{notice}</Notice>}

      <Card
        title="افزودن مدیر"
        subtitle={`هر حساب با یوزرنیم و رمز خودش وارد می‌شود و به همین پنل دسترسی دارد — حداکثر ${maxAdmins} حساب`}
      >
        <div className="form-row">
          <Field label="نام کاربری" hint="لاتین، ۳ تا ۳۲ نویسه">
            <input
              value={form.username}
              onChange={(event) =>
                setForm({ ...form, username: event.target.value })
              }
              placeholder="manager"
              dir="ltr"
            />
          </Field>
          <Field label="نام نمایشی" hint="اختیاری">
            <input
              value={form.displayName}
              onChange={(event) =>
                setForm({ ...form, displayName: event.target.value })
              }
              placeholder="مدیر فروش"
            />
          </Field>
        </div>
        <div className="form-row">
          <Field label="رمز عبور" hint="حداقل ۱۰ نویسه">
            <input
              type="password"
              value={form.password}
              onChange={(event) =>
                setForm({ ...form, password: event.target.value })
              }
              autoComplete="new-password"
            />
          </Field>
          <Field label="نقش" hint="فقط مالک می‌تواند حساب‌ها را مدیریت کند">
            <select
              value={form.role}
              onChange={(event) =>
                setForm({
                  ...form,
                  role: event.target.value === 'owner' ? 'owner' : 'admin',
                })
              }
            >
              <option value="admin">مدیر</option>
              <option value="owner">مالک</option>
            </select>
          </Field>
        </div>
        <div className="form-actions">
          <Button
            disabled={busy || !form.username.trim() || form.password.length < 10}
            onClick={() => void create()}
          >
            {busy ? 'در حال ذخیره…' : 'ساخت حساب'}
          </Button>
        </div>
      </Card>

      <Card title="حساب‌های مدیر" subtitle="هر ردیف یک ورود جدا به پنل است">
        <ul className="plain-list">
          {admins.map((item) => (
            <li key={item.id}>
              <div className="meta-row">
                <strong dir="ltr">@{item.username}</strong>
                <Badge tone={item.role === 'owner' ? 'accent' : 'muted'}>
                  {roleLabel(item.role)}
                </Badge>
                {item.id === admin.id && <Badge tone="ok">شما</Badge>}
                <small>
                  {item.lastLoginAt
                    ? `آخرین ورود: ${formatTime(item.lastLoginAt)}`
                    : 'هنوز وارد نشده'}
                </small>
              </div>
              {edit?.id === item.id ? (
                <div className="form-row">
                  {item.id === admin.id && (
                    <Field label="رمز فعلی">
                      <input
                        type="password"
                        value={edit.currentPassword}
                        onChange={(event) =>
                          setEdit({ ...edit, currentPassword: event.target.value })
                        }
                        autoComplete="current-password"
                      />
                    </Field>
                  )}
                  <Field label="رمز جدید" hint="حداقل ۱۰ نویسه">
                    <input
                      type="password"
                      value={edit.password}
                      onChange={(event) =>
                        setEdit({ ...edit, password: event.target.value })
                      }
                      autoComplete="new-password"
                    />
                  </Field>
                  <div className="form-actions">
                    <Button
                      variant="ghost"
                      disabled={busy}
                      onClick={() => setEdit(null)}
                    >
                      انصراف
                    </Button>
                    <Button
                      disabled={busy || edit.password.length < 10}
                      onClick={() => void changePassword()}
                    >
                      ذخیرهٔ رمز
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="form-actions">
                  <Button
                    variant="ghost"
                    disabled={busy}
                    onClick={() =>
                      setEdit({
                        id: item.id,
                        password: '',
                        currentPassword: '',
                      })
                    }
                  >
                    تغییر رمز
                  </Button>
                  {item.id !== admin.id && (
                    <Button
                      variant="danger"
                      disabled={busy}
                      onClick={() => void remove(item)}
                    >
                      حذف حساب
                    </Button>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
        <Notice tone="info">
          رمزها فقط به شکل هش PBKDF2 در دیتابیس ذخیره می‌شوند. با تغییر رمز، همهٔ
          نشست‌های قبلی آن حساب بسته می‌شوند.
        </Notice>
      </Card>
    </div>
  )
}

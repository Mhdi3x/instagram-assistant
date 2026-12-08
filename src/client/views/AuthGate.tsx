import { useState, type FormEvent } from 'react'
import type { AdminAccount } from '../../shared/types'
import { request, send } from '../api'
import { Button, Field, Notice } from '../ui'

export function AuthGate({
  setupRequired,
  onDone,
}: {
  setupRequired: boolean
  onDone: () => void
}) {
  const setup = setupRequired
  const [username, setUsername] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [code, setCode] = useState('')
  const [second, setSecond] = useState({
    username: '',
    displayName: '',
    password: '',
    role: 'owner' as AdminAccount['role'],
  })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function submit(event: FormEvent) {
    event.preventDefault()
    setError('')
    if (setup && password !== confirm) {
      setError('رمز عبور و تکرار آن یکسان نیستند.')
      return
    }
    if (setup && second.username.trim() && second.password.length < 10) {
      setError('رمز عبور مدیر دوم باید حداقل ۱۰ نویسه باشد.')
      return
    }
    setBusy(true)
    try {
      if (setup)
        await request<{ admin: AdminAccount }>(
          '/api/auth/setup',
          send('POST', {
            code,
            username,
            password,
            displayName,
            ...(second.username.trim() ? { secondAdmin: second } : {}),
          }),
        )
      else
        await request<{ admin: AdminAccount }>(
          '/api/auth/login',
          send('POST', { username, password }),
        )
      onDone()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'ورود ناموفق بود.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="splash gate">
      <form className="gate-card" onSubmit={submit}>
        <span className="brand-mark">◎</span>
        <h1>{setup ? 'راه‌اندازی پنل' : 'ورود مدیر'}</h1>
        <p>
          {setup
            ? 'حساب مالک پنل را بسازید؛ بعد از آن می‌توانید مدیرهای دیگر را اضافه کنید.'
            : 'با نام کاربری و رمز عبور مدیر وارد شوید.'}
        </p>

        {error && <Notice tone="danger">{error}</Notice>}

        {setup && (
          <Field
            label="کد راه‌اندازی"
            hint="همان SETUP_CODE؛ بهتر است پیست کنید. رقم‌های فارسی خودکار به لاتین تبدیل می‌شوند."
          >
            <input
              value={code}
              onChange={(event) => setCode(event.target.value)}
              placeholder="setup-code"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              dir="ltr"
            />
          </Field>
        )}

        <Field label="نام کاربری">
          <input
            value={username}
            onChange={(event) => setUsername(event.target.value)}
            placeholder="owner"
            autoComplete="username"
            dir="ltr"
            required
          />
        </Field>

        {setup && (
          <Field label="نام نمایشی" hint="اختیاری؛ در نوار کنار پنل دیده می‌شود">
            <input
              value={displayName}
              onChange={(event) => setDisplayName(event.target.value)}
              placeholder="مدیر اصلی"
            />
          </Field>
        )}

        <Field
          label="رمز عبور"
          hint={setup ? 'حداقل ۱۰ نویسه' : undefined}
        >
          <input
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            autoComplete={setup ? 'new-password' : 'current-password'}
            required
          />
        </Field>

        {setup && (
          <Field label="تکرار رمز عبور">
            <input
              type="password"
              value={confirm}
              onChange={(event) => setConfirm(event.target.value)}
              autoComplete="new-password"
              required
            />
          </Field>
        )}

        {setup && (
          <div className="setup-second">
            <h2>حساب مدیر دوم (اختیاری)</h2>
            <p>
              با پر کردن این بخش، از همان اول دو حساب مدیر برای پنل ساخته می‌شود؛
              وگرنه بعداً از بخش «مدیران» اضافه کنید.
            </p>
            <div className="form-row">
              <Field label="نام کاربری مدیر دوم" hint="لاتین، ۳ تا ۳۲ نویسه">
                <input
                  value={second.username}
                  onChange={(event) =>
                    setSecond({ ...second, username: event.target.value })
                  }
                  placeholder="manager"
                  autoComplete="off"
                  dir="ltr"
                />
              </Field>
              <Field label="نام نمایشی" hint="اختیاری">
                <input
                  value={second.displayName}
                  onChange={(event) =>
                    setSecond({ ...second, displayName: event.target.value })
                  }
                  placeholder="مدیر دوم"
                />
              </Field>
            </div>
            <div className="form-row">
              <Field label="رمز عبور مدیر دوم" hint="حداقل ۱۰ نویسه">
                <input
                  type="password"
                  value={second.password}
                  onChange={(event) =>
                    setSecond({ ...second, password: event.target.value })
                  }
                  autoComplete="new-password"
                />
              </Field>
              <Field label="نقش" hint="مالک می‌تواند حساب بسازد و حذف کند">
                <select
                  value={second.role}
                  onChange={(event) =>
                    setSecond({
                      ...second,
                      role: event.target.value === 'admin' ? 'admin' : 'owner',
                    })
                  }
                >
                  <option value="owner">مالک</option>
                  <option value="admin">مدیر</option>
                </select>
              </Field>
            </div>
          </div>
        )}

        <Button type="submit" disabled={busy}>
          {busy ? 'در حال انجام…' : setup ? 'ساخت حساب مالک' : 'ورود'}
        </Button>
      </form>
    </div>
  )
}

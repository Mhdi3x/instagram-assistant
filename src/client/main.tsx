import { useCallback, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { Session, Settings, WorkspaceState } from '../shared/types'
import { request, send } from './api'
import { Badge, Button, Notice } from './ui'
import { Admins } from './views/Admins'
import { AuthGate } from './views/AuthGate'
import { Automation } from './views/Automation'
import { Connect } from './views/Connect'
import { Inbox } from './views/Inbox'
import { Knowledge } from './views/Knowledge'
import { Overview } from './views/Overview'
import { Settings as SettingsView } from './views/Settings'
import './style.css'

type ViewKey =
  | 'overview'
  | 'inbox'
  | 'automation'
  | 'knowledge'
  | 'connect'
  | 'admins'
  | 'settings'

const NAV: {
  key: ViewKey
  label: string
  icon: string
  title: string
  subtitle: string
}[] = [
  {
    key: 'overview',
    label: 'داشبورد',
    icon: '◧',
    title: 'داشبورد',
    subtitle: 'نمای کلی دستیار و عملکرد امروز',
  },
  {
    key: 'inbox',
    label: 'صندوق ورودی',
    icon: '✉',
    title: 'صندوق ورودی',
    subtitle: 'کامنت‌ها، ریپلای استوری‌ها و دایرکت‌ها در یک جا',
  },
  {
    key: 'automation',
    label: 'اتوماسیون',
    icon: '⚙',
    title: 'اتوماسیون',
    subtitle: 'کانال‌ها، حالت ارسال، ساعات کاری و قواعد',
  },
  {
    key: 'knowledge',
    label: 'دانشنامه',
    icon: '▤',
    title: 'دانشنامه کسب‌وکار',
    subtitle: 'اطلاعاتی که دستیار بر اساس آن پاسخ می‌دهد',
  },
  {
    key: 'connect',
    label: 'اتصال اینستاگرام',
    icon: '◎',
    title: 'اتصال اینستاگرام',
    subtitle: 'اطلاعات اپ متا، توکن‌ها و وبهوک',
  },
  {
    key: 'admins',
    label: 'مدیران',
    icon: '⚿',
    title: 'مدیران پنل',
    subtitle: 'حساب‌هایی که به پنل دسترسی دارند',
  },
  {
    key: 'settings',
    label: 'تنظیمات',
    icon: '✷',
    title: 'تنظیمات',
    subtitle: 'شخصیت، زبان و مدل هوش مصنوعی',
  },
]

function App() {
  const [session, setSession] = useState<Session | null>(null)
  const [workspace, setWorkspace] = useState<WorkspaceState | null>(null)
  const [view, setView] = useState<ViewKey>('overview')
  const [loaded, setLoaded] = useState(false)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    const current = await request<Session>('/api/session')
    setSession(current)
    setWorkspace(
      current.admin ? await request<WorkspaceState>('/api/workspace') : null,
    )
    return current
  }, [])

  useEffect(() => {
    let live = true
    void (async () => {
      try {
        const current = await request<Session>('/api/session')
        if (!live) return
        setSession(current)
        if (current.admin) {
          const state = await request<WorkspaceState>('/api/workspace')
          if (live) setWorkspace(state)
        }
      } catch (e) {
        if (live)
          setError(e instanceof Error ? e.message : 'بارگذاری پنل ناموفق بود.')
      } finally {
        if (live) setLoaded(true)
      }
    })()
    return () => {
      live = false
    }
  }, [])

  // The AI provider is checked once an hour, and at once when the panel opens
  // and the newest check is older than an hour. The Worker trigger does the
  // same while nobody has the panel open.
  useEffect(() => {
    if (!workspace?.ai.configured) return
    const runCheck = async () => {
      try {
        await request<unknown>('/api/diag-ai')
        await load()
      } catch {
        // The AI card shows the failure; this background check stays quiet.
      }
    }
    if (Date.now() - (workspace.ai.lastCheck?.at ?? 0) > 60 * 60 * 1000)
      void runCheck()
    const timer = setInterval(() => void runCheck(), 60 * 60 * 1000)
    return () => clearInterval(timer)
  }, [workspace?.ai.configured, workspace?.ai.lastCheck?.at, load])

  const afterAuth = useCallback(async () => {
    setError('')
    try {
      await load()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'بارگذاری پنل ناموفق بود.')
    }
  }, [load])

  const saveSettings = useCallback(
    async (next: Settings) => {
      const result = await request<{ settings: Settings }>(
        '/api/settings',
        send('PUT', next),
      )
      setWorkspace((previous) =>
        previous ? { ...previous, settings: result.settings } : previous,
      )
    },
    [],
  )

  async function logout() {
    try {
      await fetch('/api/auth/logout', { method: 'POST' })
    } catch {
      // The cookie is cleared on the response; a network error is harmless here.
    }
    setWorkspace(null)
    setView('overview')
    await afterAuth()
  }

  const active = NAV.find((item) => item.key === view) ?? NAV[0]!

  if (!loaded)
    return (
      <div className="splash">
        <span className="brand-mark">◎</span>
        <p>در حال بارگذاری پنل…</p>
      </div>
    )

  if (!session?.admin)
    return <AuthGate setupRequired={Boolean(session?.setupRequired)} onDone={() => void afterAuth()} />

  if (!session.database || !workspace)
    return (
      <div className="splash gate">
        <div className="gate-card">
          <span className="brand-mark">◎</span>
          <h1>در حال آماده‌سازی</h1>
          <Notice tone="info">
            دیتابیس پنل هنوز آماده نیست. اگر نسخه آنلاین است، از بخش Sites دیتابیس را
            فعال کنید.
          </Notice>
        </div>
      </div>
    )

  const nav = NAV.filter(
    (item) => item.key !== 'admins' || session.admin?.role === 'owner',
  )

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-mark">◎</span>
          <div>
            <strong>دستیار اینستاگرام</strong>
            <small>پنل مدیریت</small>
          </div>
        </div>
        <nav className="nav">
          {nav.map((item) => (
            <button
              key={item.key}
              className={`nav-item${item.key === view ? ' is-active' : ''}`}
              onClick={() => setView(item.key)}
            >
              <span aria-hidden="true">{item.icon}</span>
              {item.label}
            </button>
          ))}
        </nav>
        <div className="sidebar-foot">
          <div className="account">
            <span className="avatar">
              {(session.admin.displayName || session.admin.username)
                .slice(0, 1)
                .toUpperCase()}
            </span>
            <div>
              <strong>{session.admin.displayName || session.admin.username}</strong>
              <small dir="ltr">@{session.admin.username}</small>
            </div>
          </div>
          <div className="meta-row">
            <Badge tone={session.admin.role === 'owner' ? 'accent' : 'muted'}>
              {session.admin.role === 'owner' ? 'مالک پنل' : 'مدیر'}
            </Badge>
          </div>
          <Button variant="ghost" onClick={() => void logout()}>
            خروج
          </Button>
        </div>
      </aside>

      <main className="content">
        <header className="page-head">
          <div>
            <h1>{active.title}</h1>
            <p>{active.subtitle}</p>
          </div>
          <div className="head-badges">
            <Badge tone={workspace.settings.enabled ? 'ok' : 'danger'}>
              {workspace.settings.enabled ? 'دستیار روشن' : 'دستیار خاموش'}
            </Badge>
            <Badge tone={workspace.connection.connected ? 'accent' : 'muted'}>
              {workspace.connection.connected ? 'اینستاگرام متصل' : 'اینستاگرام متصل نیست'}
            </Badge>
          </div>
        </header>

        {error && <Notice tone="danger">{error}</Notice>}

        {view === 'overview' && (
          <Overview
            workspace={workspace}
            onSave={saveSettings}
            onRefresh={async () => {
              await load()
            }}
          />
        )}
        {view === 'inbox' && <Inbox />}
        {view === 'automation' && (
          <Automation workspace={workspace} onSave={saveSettings} />
        )}
        {view === 'knowledge' && <Knowledge />}
        {view === 'connect' && (
          <Connect workspace={workspace} onWorkspace={setWorkspace} />
        )}
        {view === 'admins' && <Admins admin={session.admin} />}
        {view === 'settings' && (
          <SettingsView workspace={workspace} onSave={saveSettings} />
        )}
      </main>
    </div>
  )
}

createRoot(document.getElementById('root')!).render(<App />)

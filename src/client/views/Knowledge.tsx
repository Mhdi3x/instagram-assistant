import { useEffect, useState } from 'react'
import type { KnowledgeEntry } from '../../shared/types'
import { formatTime, request, send } from '../api'
import { Button, Card, Empty, Field, Notice } from '../ui'

const BLANK = { title: '', content: '' }

export function Knowledge() {
  const [entries, setEntries] = useState<KnowledgeEntry[]>([])
  const [form, setForm] = useState(BLANK)
  const [editing, setEditing] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    void request<{ entries: KnowledgeEntry[] }>('/api/knowledge')
      .then((result) => setEntries(result.entries))
      .catch((e) => setError(e instanceof Error ? e.message : 'بارگذاری ناموفق بود.'))
  }, [])

  async function save() {
    setBusy(true)
    setError('')
    try {
      if (editing) {
        const result = await request<{ entry: KnowledgeEntry }>(
          `/api/knowledge/${editing}`,
          send('PATCH', form),
        )
        setEntries((previous) =>
          previous.map((entry) => (entry.id === editing ? result.entry : entry)),
        )
      } else {
        const result = await request<{ entry: KnowledgeEntry }>(
          '/api/knowledge',
          send('POST', form),
        )
        setEntries((previous) => [result.entry, ...previous])
      }
      setForm(BLANK)
      setEditing(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'ذخیره ناموفق بود.')
    } finally {
      setBusy(false)
    }
  }

  async function remove(id: string) {
    setBusy(true)
    try {
      await request(`/api/knowledge/${id}`, send('DELETE'))
      setEntries((previous) => previous.filter((entry) => entry.id !== id))
      if (editing === id) {
        setEditing(null)
        setForm(BLANK)
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'حذف ناموفق بود.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="stack">
      {error && <Notice tone="danger">{error}</Notice>}
      <Notice tone="info">
        هر چیزی که دستیار باید بداند اینجا بنویسید: محصولات، قیمت‌ها، ساعات کاری، شرایط
        ارسال و پاسخ سؤالات پرتکرار. پاسخ‌های هوش مصنوعی فقط بر پایه همین اطلاعات ساخته
        می‌شوند.
      </Notice>

      <div className="grid-2">
        <Card
          title={editing ? 'ویرایش مورد' : 'افزودن مورد جدید'}
          subtitle="هر مورد یک موضوع کوچک و روشن باشد"
        >
          <Field label="عنوان">
            <input
              value={form.title}
              onChange={(event) => setForm({ ...form, title: event.target.value })}
              placeholder="مثلاً: هزینه ارسال"
            />
          </Field>
          <Field label="محتوا" hint="لحن ساده و دقیق؛ از عدد و قیمت مطمئن شوید.">
            <textarea
              rows={6}
              value={form.content}
              onChange={(event) => setForm({ ...form, content: event.target.value })}
              placeholder="ارسال تهران ۵۰ هزار تومان و سایر شهرها ۸۰ هزار تومان است."
            />
          </Field>
          <div className="form-actions">
            {editing && (
              <Button
                variant="ghost"
                disabled={busy}
                onClick={() => {
                  setEditing(null)
                  setForm(BLANK)
                }}
              >
                انصراف
              </Button>
            )}
            <Button
              disabled={busy || !form.title.trim() || !form.content.trim()}
              onClick={() => void save()}
            >
              {editing ? 'ذخیره تغییرات' : 'افزودن'}
            </Button>
          </div>
        </Card>

        <Card title="دانشنامه" subtitle={`${entries.length.toLocaleString('fa-IR')} مورد`}>
          {!entries.length ? (
            <Empty
              title="هنوز چیزی ثبت نشده"
              text="با یک مورد شروع کنید؛ مثلاً معرفی کوتاه کسب‌وکار."
            />
          ) : (
            <ul className="knowledge-list">
              {entries.map((entry) => (
                <li key={entry.id}>
                  <div>
                    <strong>{entry.title}</strong>
                    <p>{entry.content}</p>
                    <small>{formatTime(entry.updatedAt)}</small>
                  </div>
                  <div className="row-actions">
                    <Button
                      variant="ghost"
                      disabled={busy}
                      onClick={() => {
                        setEditing(entry.id)
                        setForm({ title: entry.title, content: entry.content })
                      }}
                    >
                      ویرایش
                    </Button>
                    <Button variant="ghost" disabled={busy} onClick={() => void remove(entry.id)}>
                      حذف
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  )
}

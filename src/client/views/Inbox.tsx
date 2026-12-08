import { useCallback, useEffect, useState } from 'react'
import type { Conversation, Message } from '../../shared/types'
import { CHANNEL_LABELS, STATUS_LABELS, formatTime, request, send } from '../api'
import { Badge, Button, Card, Empty, Notice } from '../ui'

export function Inbox() {
  const [conversations, setConversations] = useState<Conversation[]>([])
  const [selected, setSelected] = useState<string | null>(null)
  const [thread, setThread] = useState<{ conversation: Conversation; messages: Message[] } | null>(
    null,
  )
  const [draftText, setDraftText] = useState<Record<string, string>>({})
  const [reply, setReply] = useState('')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const loadList = useCallback(async () => {
    const result = await request<{ conversations: Conversation[] }>('/api/conversations')
    setConversations(result.conversations)
    return result.conversations
  }, [])

  const openConversation = useCallback(async (id: string) => {
    setSelected(id)
    const result = await request<{ conversation: Conversation; messages: Message[] }>(
      `/api/conversations/${id}`,
    )
    setThread(result)
    await request(`/api/conversations/${id}/read`, send('POST')).catch(() => undefined)
    setConversations((previous) =>
      previous.map((item) => (item.id === id ? { ...item, unread: 0 } : item)),
    )
  }, [])

  const refresh = useCallback(async () => {
    const list = await loadList()
    if (selected && list.some((item) => item.id === selected))
      await openConversation(selected)
    else if (list.length) await openConversation(list[0]!.id)
    else {
      setSelected(null)
      setThread(null)
    }
  }, [loadList, openConversation, selected])

  useEffect(() => {
    let live = true
    void (async () => {
      try {
        const list = await loadList()
        if (!live) return
        if (list.length) await openConversation(list[0]!.id)
      } catch (e) {
        if (live) setError(e instanceof Error ? e.message : 'بارگذاری مکالمات ناموفق بود.')
      } finally {
        if (live) setLoading(false)
      }
    })()
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function act(action: () => Promise<unknown>) {
    setBusy(true)
    setError('')
    try {
      await action()
      await refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'عملیات انجام نشد.')
    } finally {
      setBusy(false)
    }
  }

  const drafts = thread?.messages.filter((message) => message.status === 'draft') ?? []

  return (
    <div className="stack">
      {error && <Notice tone="danger">{error}</Notice>}
      <div className="inbox">
        <Card className="conv-card">
          <div className="card-head">
            <div>
              <h2>مکالمات</h2>
              <p>{conversations.length.toLocaleString('fa-IR')} مکالمه</p>
            </div>
            <Button variant="ghost" onClick={() => void act(loadList)} disabled={busy}>
              ↻
            </Button>
          </div>
          {loading ? (
            <p className="hint-line">در حال بارگذاری…</p>
          ) : !conversations.length ? (
            <Empty
              title="هنوز مکالمه‌ای نداریم"
              text="از داشبورد یک پیام تست بفرستید یا منتظر اولین کامنت باشید."
            />
          ) : (
            <ul className="conv-list">
              {conversations.map((conversation) => (
                <li key={conversation.id}>
                  <button
                    className={`conv${conversation.id === selected ? ' is-active' : ''}`}
                    onClick={() => void act(() => openConversation(conversation.id))}
                  >
                    <span className="conv-top">
                      <strong>
                        {conversation.participantName || conversation.participantId}
                      </strong>
                      <Badge tone="muted">{CHANNEL_LABELS[conversation.channel]}</Badge>
                    </span>
                    <span className="conv-bottom">
                      <span className="conv-text">
                        {conversation.lastDirection === 'out' ? '↩ ' : ''}
                        {conversation.lastText || '—'}
                      </span>
                      {conversation.unread > 0 && (
                        <span className="unread">{conversation.unread.toLocaleString('fa-IR')}</span>
                      )}
                    </span>
                    <small>{formatTime(conversation.lastMessageAt)}</small>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card className="thread-card">
          {!thread ? (
            <Empty title="یک مکالمه را انتخاب کنید" />
          ) : (
            <>
              <div className="card-head">
                <div>
                  <h2>{thread.conversation.participantName || thread.conversation.participantId}</h2>
                  <p>
                    {CHANNEL_LABELS[thread.conversation.channel]} · شناسه{' '}
                    {thread.conversation.participantId}
                  </p>
                </div>
                <Button variant="ghost" disabled={busy} onClick={() => void act(refresh)}>
                  ↻
                </Button>
              </div>

              <div className="thread">
                {thread.messages.map((message) => (
                  <div
                    key={message.id}
                    className={`row-msg ${message.direction === 'out' ? 'is-out' : 'is-in'}`}
                  >
                    {message.status === 'draft' ? (
                      <div className="draft">
                        <div className="draft-head">
                          <Badge tone="warn">پیش‌نویس</Badge>
                          <small>{formatTime(message.createdAt)}</small>
                        </div>
                        <textarea
                          value={draftText[message.id] ?? message.text}
                          onChange={(event) =>
                            setDraftText((previous) => ({
                              ...previous,
                              [message.id]: event.target.value,
                            }))
                          }
                          rows={3}
                        />
                        <div className="draft-actions">
                          <Button
                            disabled={busy}
                            onClick={() =>
                              void act(() =>
                                request(
                                  `/api/messages/${message.id}/approve`,
                                  send('POST', {
                                    text: draftText[message.id] ?? message.text,
                                  }),
                                ),
                              )
                            }
                          >
                            ارسال
                          </Button>
                          <Button
                            variant="ghost"
                            disabled={busy}
                            onClick={() =>
                              void act(() =>
                                request(`/api/messages/${message.id}`, send('DELETE')),
                              )
                            }
                          >
                            حذف
                          </Button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <div className="bubble">{message.text}</div>
                        <small className="msg-meta">
                          {formatTime(message.createdAt)}
                          {message.direction === 'out' && ` · ${STATUS_LABELS[message.status]}`}
                          {message.error && ` · ${message.error}`}
                        </small>
                      </>
                    )}
                  </div>
                ))}
                {!thread.messages.length && <Empty title="پیامی ثبت نشده" />}
              </div>

              {drafts.length > 0 && (
                <p className="hint-line">
                  {drafts.length.toLocaleString('fa-IR')} پیش‌نویس منتظر تأیید شماست.
                </p>
              )}

              <div className="composer">
                <textarea
                  rows={2}
                  value={reply}
                  placeholder="پاسخ دستی خود را بنویسید…"
                  onChange={(event) => setReply(event.target.value)}
                />
                <Button
                  disabled={busy || !reply.trim()}
                  onClick={() =>
                    void act(async () => {
                      await request(
                        `/api/conversations/${thread.conversation.id}/messages`,
                        send('POST', { text: reply }),
                      )
                      setReply('')
                    })
                  }
                >
                  ارسال
                </Button>
              </div>
            </>
          )}
        </Card>
      </div>
    </div>
  )
}

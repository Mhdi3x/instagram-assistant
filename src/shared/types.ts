export type AdminRole = 'owner' | 'admin'

export type AdminAccount = {
  id: string
  username: string
  displayName: string
  role: AdminRole
  lastLoginAt: number | null
}

export type Session = {
  admin: AdminAccount | null
  setupRequired: boolean
  database: boolean
}

export type Channel = 'comment' | 'dm' | 'story'
export type ReplyMode = 'auto' | 'draft'
export type Language = 'auto' | 'fa' | 'en'
export type LoginType = 'instagram' | 'facebook'

export type Settings = {
  enabled: boolean
  autoComments: boolean
  autoPrivateReplies: boolean
  autoDms: boolean
  autoStories: boolean
  replyMode: ReplyMode
  persona: string
  language: Language
  fallbackReply: string
  blacklist: string[]
  businessHoursEnabled: boolean
  businessHoursStart: string
  businessHoursEnd: string
  /** Minutes east of UTC, e.g. 210 for Tehran (+03:30). */
  timezoneOffset: number
  offlineReply: string
  aiModel: string
}

export type Connection = {
  connected: boolean
  igUserId: string
  igUsername: string
  loginType: LoginType
  pageId: string
  hasAccessToken: boolean
  hasVerifyToken: boolean
  hasAppSecret: boolean
}

export type WorkspaceState = {
  settings: Settings
  connection: Connection
  ai: { configured: boolean; model: string; baseUrl: string }
  webhook: { path: string; verifyToken: boolean; appSecret: boolean }
}

export type KnowledgeEntry = {
  id: string
  title: string
  content: string
  createdAt: number
  updatedAt: number
}

export type RuleKind = 'reply' | 'block'
export type Rule = {
  id: string
  kind: RuleKind
  keyword: string
  answer: string
  createdAt: number
}

export type MessageDirection = 'in' | 'out'
export type MessageStatus = 'received' | 'sent' | 'demo' | 'draft' | 'failed' | 'skipped'
export type MessageAction = 'comment_reply' | 'private_reply' | 'message'

export type Message = {
  id: string
  conversationId: string
  direction: MessageDirection
  channel: Channel
  text: string
  status: MessageStatus
  action: MessageAction | null
  error: string | null
  createdAt: number
}

export type Conversation = {
  id: string
  channel: Channel
  participantId: string
  participantName: string
  lastMessageAt: number
  unread: number
  lastText: string
  lastDirection: MessageDirection | null
}

export type Stats = {
  inbound: number
  replies: number
  drafts: number
  failed: number
  conversations: number
  channels: { comment: number; dm: number; story: number }
  daily: { date: string; inbound: number; replies: number }[]
}

export type PipelineResult = {
  status: 'replied' | 'drafted' | 'skipped' | 'duplicate' | 'ignored'
  reason: string | null
  conversationId: string | null
  replies: { action: MessageAction; status: MessageStatus; text: string; error?: string }[]
}

import type { PushSubscription } from 'web-push'
import { isPushEndpoint } from './push/RoomPush.js'
import { parseStudyAction, type StudyAction, type StudyPhase, type StudyState } from './room/Study.js'

// ============================================================
// Shared types
// ============================================================

export interface UserInfo {
  userId: string
  username: string
  meta: Record<string, unknown>
}

export type TypingUser = Pick<UserInfo, 'userId' | 'username'>

export interface HistoryEntry {
  id: string
  userId: string
  authorId?: string
  username: string
  timestamp: string
  payload: unknown
  receipt?: ReceiptStage
  replyTo?: string
  reactions?: MessageReaction[]
  attachment?: MessageAttachment
  attachments?: MessageAttachment[]
}

export interface MessageAttachment {
  id: string
  mediaType: string
  bytes: number
}

export function getMessageAttachments(entry: HistoryEntry): MessageAttachment[] {
  return entry.attachments ?? (entry.attachment ? [entry.attachment] : [])
}

export interface MessageReaction {
  authorId: string
  emoji: string
}

export type ReceiptStage = 'delivered' | 'read'

export interface MessageReceipt {
  id: string
  stage: ReceiptStage
}

export interface RoomInfo {
  name: string
  memberCount: number
  hasPassword: boolean
  createdAt: string
  members: UserInfo[]
}

// ============================================================
// Client → Server messages
// ============================================================

export interface JoinMessage {
  type: 'join'
  room: string
  password?: string
  browserToken?: string
  meta?: Record<string, unknown>
}

export interface SayMessage {
  type: 'say'
  payload: unknown
  replyTo?: string
}

export interface SetMetaMessage {
  type: 'set-meta'
  meta: Record<string, unknown>
}

export type ClientMessage = JoinMessage | SayMessage | SetMetaMessage
  | { type: 'clear-history' }
  | { type: 'typing'; active: boolean }
  | { type: 'study'; action: StudyAction }
  | { type: 'study-dnd'; active: boolean }
  | { type: 'ack-messages'; stage: ReceiptStage; ids: string[] }
  | { type: 'react-to-message'; id: string; emoji: string }
  | { type: 'delete-message'; id: string }
  | { type: 'set-notifications'; subscription: PushSubscription | null }

// ============================================================
// Server → Client messages
// ============================================================

export interface JoinedMessage {
  type: 'joined'
  userId: string
  room: string
  authorId?: string
  legacyAuthorId?: string
  members: UserInfo[]
  history: HistoryEntry[]
  typing: TypingUser[]
  study: StudyState
  serverTime: number
  notifications?: { enabled: boolean; publicKey: string }
}

export interface UserJoinedMessage {
  type: 'user-joined'
  userId: string
  username: string
  meta: Record<string, unknown>
  timestamp: string
}

export interface UserLeftMessage {
  type: 'user-left'
  userId: string
  username: string
  timestamp: string
}

export interface SayBroadcast extends HistoryEntry {
  type: 'say'
}

export interface MetaUpdatedMessage {
  type: 'meta-updated'
  userId: string
  username: string
  meta: Record<string, unknown>
  timestamp: string
}

export type ErrorCode =
  | 'INVALID_ROOM_NAME'
  | 'WRONG_PASSWORD'
  | 'NOT_IN_ROOM'
  | 'ALREADY_JOINED'
  | 'INVALID_MESSAGE'
  | 'STORAGE_ERROR'
  | 'STUDY_ACTION_REJECTED'
  | 'MESSAGE_ACTION_REJECTED'

export interface ErrorMessage {
  type: 'error'
  code: ErrorCode
  message: string
}

export type ServerMessage =
  | JoinedMessage
  | UserJoinedMessage
  | UserLeftMessage
  | SayBroadcast
  | MetaUpdatedMessage
  | ErrorMessage
  | { type: 'history-cleared' }
  | { type: 'history-expired'; before: number }
  | ({ type: 'typing'; active: boolean } & TypingUser)
  | { type: 'message-receipts'; receipts: MessageReceipt[] }
  | { type: 'message-reactions'; id: string; reactions: MessageReaction[] }
  | { type: 'message-deleted'; id: string }
  | { type: 'study-updated'; study: StudyState; serverTime: number }
  | { type: 'study-timer-finished'; phase: StudyPhase }
  | { type: 'notifications-updated'; enabled: boolean }

// ============================================================
// Type guards
// ============================================================

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

const reactionEmojis = new Set(['👍', '❤️', '😂', '😮', '😢', '🙌', '🔥', '🎉'])

function isMessageId(id: unknown): id is string {
  return typeof id === 'string' && /^[a-f0-9-]{36}$/.test(id)
}

export function parseClientMessage(raw: string): ClientMessage | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }
  if (!isObject(parsed)) return null

  const { type } = parsed
  if (type === 'join') {
    if (typeof parsed.room !== 'string') return null
    return {
      type: 'join',
      room: parsed.room,
      password: typeof parsed.password === 'string' ? parsed.password : undefined,
      browserToken: typeof parsed.browserToken === 'string' && /^[a-f0-9]{64}$/.test(parsed.browserToken)
        ? parsed.browserToken : undefined,
      meta: isObject(parsed.meta) ? parsed.meta : undefined,
    }
  }

  if (type === 'say') {
    const { replyTo } = parsed
    if (!('payload' in parsed) || (replyTo !== undefined && !isMessageId(replyTo))) return null
    return { type: 'say', payload: parsed.payload, replyTo }
  }

  if (type === 'set-meta') {
    if (!isObject(parsed.meta)) return null
    return { type: 'set-meta', meta: parsed.meta }
  }

  if (type === 'clear-history') return { type }
  if (type === 'typing' && typeof parsed.active === 'boolean') return { type, active: parsed.active }
  if (type === 'study') {
    const action = parseStudyAction(parsed.action)
    return action ? { type, action } : null
  }
  if (type === 'study-dnd' && typeof parsed.active === 'boolean') return { type, active: parsed.active }
  if (type === 'delete-message' && isMessageId(parsed.id)) return { type, id: parsed.id }
  if (type === 'react-to-message' && isMessageId(parsed.id) && typeof parsed.emoji === 'string' && reactionEmojis.has(parsed.emoji)) {
    return { type, id: parsed.id, emoji: parsed.emoji }
  }

  if (type === 'ack-messages') {
    const { stage, ids } = parsed
    if ((stage !== 'delivered' && stage !== 'read') || !Array.isArray(ids) || !ids.length || ids.length > 200 ||
        !ids.every(isMessageId)) return null
    return { type, stage, ids }
  }

  if (type === 'set-notifications') {
    const { subscription } = parsed
    if (subscription === null) return { type, subscription }
    if (!isObject(subscription) || typeof subscription.endpoint !== 'string' ||
        !isPushEndpoint(subscription.endpoint) || !isObject(subscription.keys)) return null
    const { p256dh, auth } = subscription.keys
    if (typeof p256dh !== 'string' || !/^[\w-]{87}$/.test(p256dh) ||
        typeof auth !== 'string' || !/^[\w-]{22}$/.test(auth)) return null
    return { type, subscription: { endpoint: subscription.endpoint, keys: { p256dh, auth } } }
  }

  return null
}

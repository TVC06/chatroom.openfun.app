import { createHash, randomUUID } from 'node:crypto'
import { RoomManager } from '../room/RoomManager.js'
import type { ErrorCode, ErrorMessage, JoinedMessage, MetaUpdatedMessage, SayBroadcast, UserJoinedMessage, UserLeftMessage } from '../types.js'
import { parseClientMessage } from '../types.js'
import { User } from '../user/User.js'
import type WebSocket from 'ws'
import type { RoomPush } from '../push/RoomPush.js'
import type { Account } from '../auth/AuthStore.js'

export class WsHandler {
  private readonly user: User
  private readonly roomManager: RoomManager
  private authorId?: string
  private browserAuthorId?: string

  constructor(ws: WebSocket, private readonly push: RoomPush, private readonly account: Account) {
    this.user = new User(ws)
    this.roomManager = RoomManager.getInstance()

    ws.on('message', (data) => this.onMessage(data.toString()))
    ws.on('close', () => this.onClose())
  }

  private onMessage(raw: string): void {
    const msg = parseClientMessage(raw)
    if (msg === null) {
      this.sendError('INVALID_MESSAGE', 'Could not parse message. Ensure it is valid JSON with a known type.')
      return
    }

    try {
      switch (msg.type) {
        case 'join':
          this.handleJoin(msg.room, msg.password, msg.meta, msg.browserToken)
          break
        case 'say':
          this.handleSay(msg.payload, msg.replyTo)
          break
        case 'react-to-message':
        case 'delete-message': {
          const room = this.user.roomName && this.roomManager.get(this.user.roomName)
          if (!room || !this.authorId) {
            this.sendError('NOT_IN_ROOM', 'Join a room before changing a message.')
            break
          }
          const changed = msg.type === 'react-to-message'
            ? room.reactToMessage(msg.id, this.authorId, msg.emoji)
            : room.deleteMessage(msg.id, this.user.userId, this.authorIds())
          if (!changed) this.sendError('MESSAGE_ACTION_REJECTED', 'This message is unavailable or you cannot change it.')
          break
        }
        case 'typing': {
          const room = this.user.roomName && this.roomManager.get(this.user.roomName)
          if (room) room.setTyping(this.user.userId, msg.active)
          break
        }
        case 'study': {
          const room = this.user.roomName && this.roomManager.get(this.user.roomName)
          if (!room) this.sendError('NOT_IN_ROOM', 'Join a room before changing study settings.')
          else {
            const error = room.applyStudy(msg.action)
            if (error) this.sendError('STUDY_ACTION_REJECTED', error)
          }
          break
        }
        case 'study-dnd': {
          const room = this.user.roomName && this.roomManager.get(this.user.roomName)
          if (room) this.user.studyDnd = msg.active && room.study.enabled && room.study.timerEnabled
          break
        }
        case 'set-meta':
          this.handleSetMeta(msg.meta)
          break
        case 'clear-history': {
          const room = this.user.roomName && this.roomManager.get(this.user.roomName)
          if (room) room.clearHistory()
          else this.sendError('NOT_IN_ROOM', 'Must join a room before clearing messages.')
          break
        }
        case 'ack-messages': {
          const room = this.user.roomName && this.roomManager.get(this.user.roomName)
          if (!room || !this.authorId) {
            this.sendError('NOT_IN_ROOM', 'Join a room before acknowledging messages.')
            break
          }
          room.acknowledge(msg.ids, msg.stage, this.user.userId, this.authorIds())
          break
        }
        case 'set-notifications':
          if (this.user.roomName && this.browserAuthorId) {
            this.push.set(this.user.roomName, this.browserAuthorId, msg.subscription)
            this.user.send({ type: 'notifications-updated', enabled: msg.subscription !== null })
          } else {
            this.sendError('NOT_IN_ROOM', 'Join a room from this browser before changing notifications.')
          }
          break
      }
    } catch (error) {
      console.error('Could not update room state', error)
      this.sendError('STORAGE_ERROR', 'Could not save room data. Please try again.')
    }
  }

  private onClose(): void {
    if (!this.user.roomName) return
    const roomName = this.user.roomName
    const room = this.roomManager.get(roomName)
    if (!room) return

    room.removeMember(this.user.userId)

    const leftMsg: UserLeftMessage = {
      type: 'user-left',
      userId: this.user.userId,
      username: this.user.username,
      timestamp: new Date().toISOString(),
    }
    room.broadcastAll(leftMsg)
  }

  private handleJoin(
    roomName: string,
    password: string | undefined,
    initialMeta: Record<string, unknown> | undefined,
    browserToken: string | undefined,
  ): void {
    if (this.user.roomName !== null) {
      this.sendError('ALREADY_JOINED', 'Already joined a room. Open a new connection to join a different room.')
      return
    }

    const result = this.roomManager.getOrCreate(roomName, password)
    if (!result.ok) {
      this.sendError(result.code, result.message)
      return
    }

    const room = result.room
    this.authorId = createHash('sha256').update(`${room.name}:account:${this.account.id}`).digest('hex')
    this.browserAuthorId = browserToken
      ? createHash('sha256').update(`${room.name}:${browserToken}`).digest('hex')
      : undefined
    this.user.username = this.account.username
    this.user.browserAuthorId = this.browserAuthorId
    this.user.meta = initialMeta ?? {}
    room.addMember(this.user)

    // Send joined to this user
    const joinedMsg: JoinedMessage = {
      type: 'joined',
      userId: this.user.userId,
      room: room.name,
      authorId: this.authorId,
      legacyAuthorId: this.browserAuthorId,
      members: room.getMemberList(),
      history: room.getHistory(),
      typing: room.getTypingMembers(),
      study: room.study,
      serverTime: Date.now(),
      notifications: this.browserAuthorId ? {
        enabled: this.push.isEnabled(room.name, this.browserAuthorId),
        publicKey: this.push.publicKey,
      } : undefined,
    }
    this.user.send(joinedMsg)

    // Broadcast user-joined to all other members
    const userJoinedMsg: UserJoinedMessage = {
      type: 'user-joined',
      userId: this.user.userId,
      username: this.user.username,
      meta: { ...this.user.meta },
      timestamp: new Date().toISOString(),
    }
    room.broadcast(userJoinedMsg, this.user.userId)
  }

  private authorIds(): Set<string> {
    return new Set([this.authorId, this.browserAuthorId].filter((id): id is string => Boolean(id)))
  }

  private handleSay(payload: unknown, replyTo?: string): void {
    if (!this.user.roomName) {
      this.sendError('NOT_IN_ROOM', 'Must join a room before sending messages.')
      return
    }

    const room = this.roomManager.get(this.user.roomName)
    if (!room) return
    if (replyTo && !room.hasMessage(replyTo)) {
      this.sendError('MESSAGE_ACTION_REJECTED', 'The message you are replying to is unavailable.')
      return
    }

    const sayMsg: SayBroadcast = {
      type: 'say',
      id: randomUUID(),
      userId: this.user.userId,
      authorId: this.authorId,
      username: this.user.username,
      timestamp: new Date().toISOString(),
      payload,
      replyTo,
    }
    const { type, ...entry } = sayMsg
    room.pushHistory(entry)
    room.setTyping(this.user.userId, false)
    room.broadcastAll(sayMsg)
    if (typeof payload === 'string' || (payload && typeof payload === 'object' &&
        'type' in payload && payload.type === 'chat' && 'text' in payload && typeof payload.text === 'string')) {
      this.push.notify(room.name, sayMsg, this.browserAuthorId, room.studyBrowsers(true))
    }
  }

  private handleSetMeta(meta: Record<string, unknown>): void {
    if (!this.user.roomName) {
      this.sendError('NOT_IN_ROOM', 'Must join a room before updating meta.')
      return
    }

    const room = this.roomManager.get(this.user.roomName)
    if (!room) return

    // Partial merge
    this.user.meta = { ...this.user.meta, ...meta }

    const metaUpdatedMsg: MetaUpdatedMessage = {
      type: 'meta-updated',
      userId: this.user.userId,
      username: this.user.username,
      meta: { ...this.user.meta },
      timestamp: new Date().toISOString(),
    }
    room.broadcastAll(metaUpdatedMsg)
  }

  private sendError(code: ErrorCode, message: string): void {
    const errorMsg: ErrorMessage = { type: 'error', code, message }
    this.user.send(errorMsg)
  }
}

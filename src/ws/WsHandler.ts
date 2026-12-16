import { createHash } from 'node:crypto'
import { RoomManager } from '../room/RoomManager.js'
import type { ErrorCode, ErrorMessage, JoinedMessage, MetaUpdatedMessage, SayBroadcast, UserJoinedMessage, UserLeftMessage } from '../types.js'
import { parseClientMessage } from '../types.js'
import { User } from '../user/User.js'
import type WebSocket from 'ws'
import type { RoomPush } from '../push/RoomPush.js'

export class WsHandler {
  private readonly user: User
  private readonly roomManager: RoomManager
  private authorId?: string

  constructor(ws: WebSocket, private readonly push: RoomPush) {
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
          this.handleJoin(msg.room, msg.username, msg.password, msg.meta, msg.browserToken)
          break
        case 'say':
          this.handleSay(msg.payload)
          break
        case 'set-meta':
          this.handleSetMeta(msg.meta)
          break
        case 'clear-history': {
          const room = this.user.roomName && this.roomManager.get(this.user.roomName)
          if (room) room.clearHistory()
          else this.sendError('NOT_IN_ROOM', 'Must join a room before clearing messages.')
          break
        }
        case 'set-notifications':
          if (this.user.roomName && this.authorId) {
            this.push.set(this.user.roomName, this.authorId, msg.subscription)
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
    username: string,
    password: string | undefined,
    initialMeta: Record<string, unknown> | undefined,
    browserToken: string | undefined,
  ): void {
    if (this.user.roomName !== null) {
      this.sendError('ALREADY_JOINED', 'Already joined a room. Open a new connection to join a different room.')
      return
    }

    if (!username || username.trim() === '') {
      this.sendError('USERNAME_REQUIRED', 'username is required and must be a non-empty string.')
      return
    }

    const result = this.roomManager.getOrCreate(roomName, password)
    if (!result.ok) {
      this.sendError(result.code, result.message)
      return
    }

    const room = result.room
    this.authorId = browserToken
      ? createHash('sha256').update(`${room.name}:${browserToken}`).digest('hex')
      : undefined
    this.user.username = username.trim()
    this.user.meta = initialMeta ?? {}
    room.addMember(this.user)

    // Send joined to this user
    const joinedMsg: JoinedMessage = {
      type: 'joined',
      userId: this.user.userId,
      room: room.name,
      authorId: this.authorId,
      members: room.getMemberList(),
      history: room.getHistory(),
      notifications: this.authorId ? {
        enabled: this.push.isEnabled(room.name, this.authorId),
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

  private handleSay(payload: unknown): void {
    if (!this.user.roomName) {
      this.sendError('NOT_IN_ROOM', 'Must join a room before sending messages.')
      return
    }

    const room = this.roomManager.get(this.user.roomName)
    if (!room) return

    const sayMsg: SayBroadcast = {
      type: 'say',
      userId: this.user.userId,
      authorId: this.authorId,
      username: this.user.username,
      timestamp: new Date().toISOString(),
      payload,
    }
    const { type, ...entry } = sayMsg
    room.pushHistory(entry)
    room.broadcastAll(sayMsg)
    if (typeof payload === 'string' || (payload && typeof payload === 'object' &&
        'type' in payload && payload.type === 'chat' && 'text' in payload && typeof payload.text === 'string')) {
      this.push.notify(room.name, this.authorId)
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

    // If name is updated via meta, sync username
    if (typeof meta.name === 'string' && meta.name.trim()) {
      this.user.username = meta.name.trim()
    }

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

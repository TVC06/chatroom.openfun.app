import bcrypt from 'bcryptjs'
import { randomUUID } from 'node:crypto'
import { config } from '../config.js'
import type { HistoryEntry, MessageAttachment, MessageReceipt, ReceiptStage, RoomInfo, SayBroadcast, ServerMessage, TypingUser, UserInfo } from '../types.js'
import { getMessageAttachments } from '../types.js'
import { User } from '../user/User.js'
import type { RoomSnapshot, RoomStore } from './RoomStore.js'
import { defaultStudy, updateStudy, type StudyAction, type StudyPhase, type StudyState } from './Study.js'
import { removeMedia } from '../media/files.js'

export class Room {
  private readonly members: Map<string, User> = new Map()
  private readonly typing = new Map<string, ReturnType<typeof setTimeout>>()

  constructor(private snapshot: RoomSnapshot, private readonly store: RoomStore,
    private readonly onStudyComplete: (room: string, phase: StudyPhase, recipients: Set<string>) => void) {}

  get name(): string {
    return this.snapshot.name
  }

  checkPassword(password?: string): boolean {
    if (this.snapshot.passwordHash === null) return true
    if (!password) return false
    return bcrypt.compareSync(password, this.snapshot.passwordHash)
  }

  get hasPassword(): boolean {
    return this.snapshot.passwordHash !== null
  }

  addMember(user: User): void {
    this.members.set(user.userId, user)
    user.roomName = this.name
  }

  removeMember(userId: string): void {
    const user = this.members.get(userId)
    if (user) {
      this.setTyping(userId, false)
      user.roomName = null
      this.members.delete(userId)
    }
  }

  getMember(userId: string): User | undefined {
    return this.members.get(userId)
  }

  hasAccount(accountId: string): boolean {
    return [...this.members.values()].some((user) => user.accountId === accountId && user.ws.readyState === user.ws.OPEN)
  }

  updateAvatar(accountId: string, url?: string): void {
    for (const user of this.members.values()) {
      if (user.accountId !== accountId) continue
      user.profileAvatar = url
      this.broadcastAll({ type: 'meta-updated', ...user.toInfo(), timestamp: new Date().toISOString() })
    }
  }

  getMemberList(): UserInfo[] {
    return Array.from(this.members.values()).map((u) => u.toInfo())
  }

  getTypingMembers(): TypingUser[] {
    return [...this.members.values()]
      .filter((user) => this.typing.has(user.userId))
      .map(({ userId, username }) => ({ userId, username }))
  }

  setTyping(userId: string, active: boolean): void {
    const user = this.members.get(userId)
    if (!user) return
    const previous = this.typing.get(userId)
    if (previous) clearTimeout(previous)

    if (active) {
      this.typing.set(userId, setTimeout(() => this.setTyping(userId, false), 6000).unref())
    } else {
      this.typing.delete(userId)
    }
    if (active !== Boolean(previous)) {
      this.broadcast({ type: 'typing', userId, username: user.username, active }, userId)
    }
  }

  broadcast(msg: ServerMessage, excludeUserId?: string): void {
    for (const user of this.members.values()) {
      if (user.userId !== excludeUserId) {
        user.send(msg)
      }
    }
  }

  broadcastAll(msg: ServerMessage): void {
    for (const user of this.members.values()) {
      user.send(msg)
    }
  }

  postMessage(user: User, payload: unknown, replyTo?: string, attachments?: MessageAttachment[]): SayBroadcast | undefined {
    if (this.getMember(user.userId) !== user || (replyTo && !this.hasMessage(replyTo))) return
    const entry: HistoryEntry = {
      id: attachments?.[0]?.id ?? randomUUID(), userId: user.userId, authorId: user.authorId,
      username: user.username, timestamp: new Date().toISOString(), payload, replyTo,
      attachment: attachments?.[0], attachments,
    }
    this.saveHistory([...this.snapshot.history, entry])
    const message = { type: 'say' as const, ...entry }
    this.setTyping(user.userId, false)
    this.broadcastAll(message)
    return message
  }

  getAttachment(id: string): MessageAttachment | undefined {
    for (const entry of this.snapshot.history) {
      const attachment = getMessageAttachments(entry).find((file) => file.id === id)
      if (attachment) return attachment
    }
  }

  get study(): StudyState {
    return this.snapshot.study ?? defaultStudy
  }

  studyBrowsers(mutedOnly = false): Set<string> {
    const browsers = new Set<string>()
    for (const user of this.members.values()) {
      if (user.browserAuthorId && (!mutedOnly || (this.study.enabled && this.study.timerEnabled && user.studyDnd))) {
        browsers.add(user.browserAuthorId)
      }
    }
    return browsers
  }

  completeStudyTimer(now: number): void {
    const before = this.study
    const timer = before.timer
    if (!before.enabled || !before.timerEnabled || !timer?.endsAt || timer.endsAt > now) return
    const study = { ...before, timer: { ...timer, remainingMs: 0, endsAt: null } }
    this.save({ ...this.snapshot, study })
    this.broadcastAll({ type: 'study-updated', study, serverTime: now })
    this.broadcastAll({ type: 'study-timer-finished', phase: timer.phase })
    if (now - timer.endsAt < 120_000) this.onStudyComplete(this.name, timer.phase, this.studyBrowsers())
  }

  applyStudy(action: StudyAction): string | undefined {
    const now = Date.now()
    this.completeStudyTimer(now)
    const study = updateStudy(this.study, action, now)
    if (typeof study === 'string') return study
    if (study !== this.study) this.save({ ...this.snapshot, study })
    this.broadcastAll({ type: 'study-updated', study, serverTime: now })
  }

  getHistory(): HistoryEntry[] {
    const before = Date.now() - config.HISTORY_RETENTION_MS
    return this.snapshot.history.filter((entry) => Date.parse(entry.timestamp) > before)
  }

  hasMessage(id: string): boolean {
    return this.snapshot.history.some((entry) => entry.id === id)
  }

  reactToMessage(id: string, authorId: string, emoji: string): boolean {
    const history = this.snapshot.history
    const message = history.find((entry) => entry.id === id)
    if (!message) return false
    const previous = message.reactions ?? []
    const reactions = previous.filter((reaction) => reaction.authorId !== authorId)
    if (!previous.some((reaction) => reaction.authorId === authorId && reaction.emoji === emoji)) {
      reactions.push({ authorId, emoji })
    }
    this.saveHistory(history.map((entry) => entry === message ? { ...entry, reactions } : entry))
    this.broadcastAll({ type: 'message-reactions', id, reactions })
    return true
  }

  deleteMessage(id: string, userId: string, authorIds: Set<string>): boolean {
    const message = this.snapshot.history.find((entry) => entry.id === id)
    if (!message || (message.userId !== userId && (!message.authorId || !authorIds.has(message.authorId)))) return false
    this.saveHistory(this.snapshot.history.filter((entry) => entry !== message))
    for (const file of getMessageAttachments(message)) removeMedia(file.id)
    this.broadcastAll({ type: 'message-deleted', id })
    return true
  }

  clearHistory(): void {
    const previous = this.snapshot.history
    this.saveHistory([])
    for (const entry of previous) for (const file of getMessageAttachments(entry)) removeMedia(file.id)
    this.broadcastAll({ type: 'history-cleared' })
  }

  acknowledge(ids: string[], stage: ReceiptStage, readerId: string, authorIds: Set<string>): void {
    const requested = new Set(ids)
    const receipts: MessageReceipt[] = []
    const history = this.snapshot.history.map((entry) => {
      if (!requested.has(entry.id) || entry.userId === readerId || (entry.authorId && authorIds.has(entry.authorId)) ||
          entry.receipt === stage || entry.receipt === 'read') return entry
      receipts.push({ id: entry.id, stage })
      return { ...entry, receipt: stage }
    })
    if (!receipts.length) return
    this.saveHistory(history)
    this.broadcastAll({ type: 'message-receipts', receipts })
  }

  expireHistory(before: number): void {
    const previous = this.snapshot.history
    const history = this.snapshot.history.filter((entry) => Date.parse(entry.timestamp) > before)
    if (history.length === this.snapshot.history.length) return
    this.saveHistory(history)
    for (const entry of previous) {
      if (Date.parse(entry.timestamp) <= before) for (const file of getMessageAttachments(entry)) removeMedia(file.id)
    }
    this.broadcastAll({ type: 'history-expired', before })
  }

  private saveHistory(history: HistoryEntry[]): void {
    this.save({ ...this.snapshot, history })
  }

  private save(snapshot: RoomSnapshot): void {
    this.store.save(snapshot)
    this.snapshot = snapshot
  }

  toInfo(): RoomInfo {
    return {
      name: this.name,
      memberCount: this.members.size,
      hasPassword: this.hasPassword,
      createdAt: this.snapshot.createdAt,
      members: this.getMemberList(),
    }
  }
}

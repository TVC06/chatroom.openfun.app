import bcrypt from 'bcryptjs'
import { config } from '../config.js'
import type { ErrorCode, RoomInfo } from '../types.js'
import { getMessageAttachments } from '../types.js'
import { Room } from './Room.js'
import { RoomStore, type RoomSnapshot } from './RoomStore.js'
import type { StudyPhase } from './Study.js'
import { sweepMedia } from '../media/files.js'

export type GetOrCreateResult =
  | { ok: true; room: Room }
  | { ok: false; code: ErrorCode; message: string }

export class RoomManager {
  private static instance: RoomManager
  private readonly rooms: Map<string, Room> = new Map()
  private readonly store = new RoomStore(config.DATA_DIR)
  private onStudyComplete?: (room: string, phase: StudyPhase, recipients: Set<string>) => void

  private constructor() {
    for (const snapshot of this.store.load()) {
      this.add(snapshot)
    }
    this.expireHistory()
    const usedMedia = new Set<string>()
    for (const room of this.rooms.values()) {
      for (const entry of room.getHistory()) for (const file of getMessageAttachments(entry)) usedMedia.add(file.id)
    }
    sweepMedia(usedMedia)
    setInterval(() => this.expireHistory(), 60_000).unref()
  }

  static getInstance(): RoomManager {
    if (!RoomManager.instance) {
      RoomManager.instance = new RoomManager()
    }
    return RoomManager.instance
  }

  getOrCreate(name: string, password?: string): GetOrCreateResult {
    const normalized = name.toLowerCase()

    if (
      !config.ROOM_NAME_PATTERN.test(normalized) ||
      normalized.length > config.ROOM_NAME_MAX_LENGTH
    ) {
      return {
        ok: false,
        code: 'INVALID_ROOM_NAME',
        message: `Room name must match [a-z0-9-]+ and be at most ${config.ROOM_NAME_MAX_LENGTH} characters.`,
      }
    }

    const existing = this.rooms.get(normalized)
    if (existing) {
      if (!existing.checkPassword(password)) {
        // Use same error whether room exists or not — prevents enumeration
        return { ok: false, code: 'WRONG_PASSWORD', message: 'Incorrect password.' }
      }
      return { ok: true, room: existing }
    }

    const snapshot = {
      name: normalized,
      passwordHash: password ? bcrypt.hashSync(password, 1) : null,
      createdAt: new Date().toISOString(),
      history: [],
    }
    this.store.save(snapshot)
    const room = this.add(snapshot)
    return { ok: true, room }
  }

  startStudyTimers(callback: NonNullable<RoomManager['onStudyComplete']>): NodeJS.Timeout {
    this.onStudyComplete = callback
    return setInterval(() => {
      const now = Date.now()
      for (const room of this.rooms.values()) {
        try { room.completeStudyTimer(now) }
        catch (error) { console.error(`Could not complete the study timer for ${room.name}`, error) }
      }
    }, 500).unref()
  }

  private add(snapshot: RoomSnapshot): Room {
    const room = new Room(snapshot, this.store, (name, phase, recipients) => this.onStudyComplete?.(name, phase, recipients))
    this.rooms.set(snapshot.name, room)
    return room
  }

  get(name: string): Room | undefined {
    return this.rooms.get(name.toLowerCase())
  }

  updateAvatar(accountId: string, url?: string): void {
    for (const room of this.rooms.values()) room.updateAvatar(accountId, url)
  }

  private expireHistory(): void {
    const before = Date.now() - config.HISTORY_RETENTION_MS
    for (const room of this.rooms.values()) {
      try {
        room.expireHistory(before)
      } catch (error) {
        console.error(`Could not expire history for ${room.name}`, error)
      }
    }
  }

  listRooms(): RoomInfo[] {
    return Array.from(this.rooms.values()).map((r) => r.toInfo())
  }
}

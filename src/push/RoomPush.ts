import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import webPush, { type PushSubscription, type VapidKeys } from 'web-push'
import { config } from '../config.js'

interface RoomSubscription {
  room: string
  authorId: string
  subscription: PushSubscription
}

export function isPushEndpoint(endpoint: string): boolean {
  if (endpoint.length > 4096) return false
  try {
    const url = new URL(endpoint)
    const host = url.hostname
    return url.protocol === 'https:' && !url.port && !url.username && !url.password && !url.hash && (
      host === 'fcm.googleapis.com' ||
      host.endsWith('.push.services.mozilla.com') ||
      host === 'web.push.apple.com' ||
      host.endsWith('.notify.windows.com')
    )
  } catch {
    return false
  }
}

export class RoomPush {
  private readonly file = path.join(config.DATA_DIR, '.push-subscriptions.json')
  private readonly keys: VapidKeys
  private subscriptions: RoomSubscription[]

  constructor() {
    const keyFile = path.join(config.DATA_DIR, '.push-keys.json')
    if (existsSync(keyFile)) {
      this.keys = JSON.parse(readFileSync(keyFile, 'utf8'))
    } else {
      this.keys = webPush.generateVAPIDKeys()
      this.save(keyFile, this.keys)
    }
    this.subscriptions = existsSync(this.file) ? JSON.parse(readFileSync(this.file, 'utf8')) : []
  }

  get publicKey(): string {
    return this.keys.publicKey
  }

  isEnabled(room: string, authorId: string): boolean {
    return this.subscriptions.some((entry) => entry.room === room && entry.authorId === authorId)
  }

  set(room: string, authorId: string, subscription: PushSubscription | null): void {
    const entries = this.subscriptions.filter((entry) => entry.room !== room || entry.authorId !== authorId)
    if (subscription) entries.push({ room, authorId, subscription })
    this.save(this.file, entries)
    this.subscriptions = entries
  }

  notify(room: string, senderId?: string): void {
    const options = { TTL: 3600, timeout: 5000, vapidDetails: { subject: config.PUSH_SUBJECT, ...this.keys } }
    const payload = JSON.stringify({ room })
    for (const entry of this.subscriptions) {
      if (entry.room !== room || entry.authorId === senderId || !isPushEndpoint(entry.subscription.endpoint)) continue
      void webPush.sendNotification(entry.subscription, payload, options).catch((error: unknown) => {
        const status = (error as { statusCode?: number }).statusCode
        if ((status === 404 || status === 410) && this.subscriptions.includes(entry)) {
          try { this.set(entry.room, entry.authorId, null) }
          catch { console.warn('Could not remove an expired push subscription') }
        } else if (status !== 404 && status !== 410) {
          console.warn('Web Push delivery failed', status ?? '')
        }
      })
    }
  }

  private save(file: string, value: VapidKeys | RoomSubscription[]): void {
    writeFileSync(`${file}.tmp`, JSON.stringify(value), { mode: 0o600 })
    renameSync(`${file}.tmp`, file)
  }
}

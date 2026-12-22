import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'
import { config } from '../config.js'
import { removeMedia, sweepMedia } from '../media/files.js'

const derive = promisify(scrypt) as (password: string, salt: string, size: number,
  options: { N: number; r: number; p: number; maxmem: number }) => Promise<Buffer>
const hashOptions = { N: 2 ** 15, r: 8, p: 3, maxmem: 40 * 1024 * 1024 }
export const sessionAge = 30 * 24 * 60 * 60 * 1000
export const sessionCookie = 'chatroom_session'

export interface Account {
  id: string
  username: string
  avatar?: Avatar
}

export interface Avatar { id: string; mediaType: string }

export function avatarUrl(avatar?: Avatar): string | undefined {
  return avatar ? `/api/auth/avatar/${avatar.id}` : undefined
}

interface StoredAccount extends Account {
  salt: string
  passwordHash: string
}

interface Session {
  key: string
  accountId: string
  expiresAt: number
}

interface State {
  accounts: StoredAccount[]
  sessions: Session[]
}

export function isSameOrigin(origin: string | undefined, host: string | undefined): boolean {
  if (!origin) return true
  try {
    const url = new URL(origin)
    return url.host === host && (url.protocol === 'https:' || url.protocol === 'http:')
  } catch { return false }
}

function publicAccount({ id, username, avatar }: Account): Account {
  return { id, username, avatar }
}

export class AuthStore extends EventEmitter {
  private readonly file = path.join(config.DATA_DIR, '.accounts.json')
  private state: State

  constructor() {
    super()
    mkdirSync(config.DATA_DIR, { recursive: true })
    this.state = existsSync(this.file) ? JSON.parse(readFileSync(this.file, 'utf8')) : { accounts: [], sessions: [] }
    sweepMedia(new Set(this.state.accounts.flatMap((entry) => entry.avatar ? [entry.avatar.id] : [])), '.avatars')
  }

  cookieKey(header: string | undefined): string | undefined {
    const token = header?.split(';').map((part) => part.trim())
      .find((part) => part.startsWith(`${sessionCookie}=`))?.slice(sessionCookie.length + 1)
    if (token && /^[a-f0-9]{64}$/.test(token)) return createHash('sha256').update(token).digest('hex')
  }

  accountFor(key: string | undefined): Account | undefined {
    if (!key) return
    const session = this.state.sessions.find((entry) => entry.key === key && entry.expiresAt > Date.now())
    const account = session && this.state.accounts.find((entry) => entry.id === session.accountId)
    if (account) return publicAccount(account)
  }

  getAvatar(id: string): Avatar | undefined {
    return this.state.accounts.find((entry) => entry.avatar?.id === id)?.avatar
  }

  setAvatar(accountId: string, avatar?: Avatar): Account | undefined {
    const existing = this.state.accounts.find((entry) => entry.id === accountId)
    if (!existing) return
    const next = { ...existing, avatar }
    this.save({ ...this.state, accounts: this.state.accounts.map((entry) => entry === existing ? next : entry) })
    if (existing.avatar) removeMedia(existing.avatar.id, '.avatars')
    return publicAccount(next)
  }

  async register(username: string, password: string) {
    if (this.findAccount(username)) return
    const salt = randomBytes(16).toString('hex')
    const passwordHash = (await derive(password, salt, 32, hashOptions)).toString('hex')
    if (this.findAccount(username)) return
    const account = { id: randomUUID(), username, salt, passwordHash }
    return this.loginAccount(account, [...this.state.accounts, account])
  }

  async login(username: string, password: string) {
    const account = this.findAccount(username)
    const actual = await derive(password, account?.salt ?? 'unused-login-salt', 32, hashOptions)
    if (!account || !timingSafeEqual(actual, Buffer.from(account.passwordHash, 'hex'))) return
    return this.loginAccount(account, this.state.accounts)
  }

  logout(key: string | undefined): void {
    if (!key || !this.state.sessions.some((entry) => entry.key === key)) return
    this.save({ ...this.state, sessions: this.state.sessions.filter((entry) => entry.key !== key) })
    this.emit('logout', key)
  }

  private findAccount(username: string): StoredAccount | undefined {
    return this.state.accounts.find((entry) => entry.username.toLowerCase() === username.toLowerCase())
  }

  private loginAccount(account: Account, accounts: StoredAccount[]) {
    const token = randomBytes(32).toString('hex')
    const key = createHash('sha256').update(token).digest('hex')
    const now = Date.now()
    const sessions = this.state.sessions.filter((entry) => entry.expiresAt > now)
    this.save({ accounts, sessions: [...sessions, { key, accountId: account.id, expiresAt: now + sessionAge }] })
    return { token, account: publicAccount(account) }
  }

  private save(state: State): void {
    writeFileSync(`${this.file}.tmp`, JSON.stringify(state), { mode: 0o600 })
    renameSync(`${this.file}.tmp`, this.file)
    this.state = state
  }
}

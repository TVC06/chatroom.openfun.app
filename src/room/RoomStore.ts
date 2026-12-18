import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { HistoryEntry } from '../types.js'
import type { StudyState } from './Study.js'

export interface RoomSnapshot {
  name: string
  passwordHash: string | null
  createdAt: string
  history: HistoryEntry[]
  study?: StudyState
}

export class RoomStore {
  constructor(private readonly directory: string) {
    mkdirSync(directory, { recursive: true })
  }

  load(): RoomSnapshot[] {
    return readdirSync(this.directory)
      .filter((name) => /^[a-z0-9-]+\.json$/.test(name))
      .map((name) => {
        const snapshot: RoomSnapshot = JSON.parse(readFileSync(path.join(this.directory, name), 'utf8'))
        if (`${snapshot.name}.json` !== name) throw new Error(`Room name does not match ${name}`)
        if (snapshot.history.some((entry) => !entry.id)) {
          snapshot.history = snapshot.history.map((entry) => entry.id ? entry : { ...entry, id: randomUUID() })
          this.save(snapshot)
        }
        return snapshot
      })
  }

  save(snapshot: RoomSnapshot): void {
    const file = path.join(this.directory, `${snapshot.name}.json`)
    writeFileSync(`${file}.tmp`, JSON.stringify(snapshot), { mode: 0o600 })
    renameSync(`${file}.tmp`, file)
  }
}

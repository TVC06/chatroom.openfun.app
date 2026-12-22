import { mkdirSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { config } from '../config.js'

export const maxUploadBytes = 40 * 1024 * 1024
const directory = path.resolve(config.DATA_DIR, '.media')

export function detectMedia(data: Buffer): string | undefined {
  if (data.length < 12) return
  if (data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return 'image/jpeg'
  if (data.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return 'image/png'
  if (['GIF87a', 'GIF89a'].includes(data.toString('ascii', 0, 6))) return 'image/gif'
  if (data.toString('ascii', 0, 4) === 'RIFF' && data.toString('ascii', 8, 12) === 'WEBP') return 'image/webp'
  if (data.toString('ascii', 4, 8) === 'ftyp') {
    const header = data.toString('ascii', 8, Math.min(data.readUInt32BE(0), data.length, 64))
    if (/avi[fs]/.test(header)) return 'image/avif'
    if (header.startsWith('qt  ')) return 'video/quicktime'
    if (/isom|iso[2-9]|mp4[12]|avc1|M4V |MSNV/.test(header)) return 'video/mp4'
  }
  if (data.readUInt32BE(0) === 0x1a45dfa3 && data.subarray(0, 4096).includes(Buffer.from('webm'))) return 'video/webm'
}

export function mediaPath(id: string): string {
  return path.join(directory, id)
}

export function saveMedia(id: string, data: Buffer): void {
  mkdirSync(directory, { recursive: true })
  writeFileSync(mediaPath(id), data, { mode: 0o600, flag: 'wx' })
}

export function removeMedia(id: string): void {
  try { unlinkSync(mediaPath(id)) }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.error('Could not remove chat media', error)
  }
}

export function sweepMedia(usedIds: Set<string>): void {
  mkdirSync(directory, { recursive: true })
  for (const id of readdirSync(directory)) {
    if (/^[a-f0-9-]{36}$/.test(id) && !usedIds.has(id)) removeMedia(id)
  }
}

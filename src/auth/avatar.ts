import { randomUUID } from 'node:crypto'
import express, { type Request } from 'express'
import { detectMedia, mediaPath, removeMedia, saveMedia } from '../media/files.js'
import { RoomManager } from '../room/RoomManager.js'
import { AuthStore, avatarUrl } from './AuthStore.js'

export function createAvatarRouter(auth: AuthStore): express.Router {
  const router = express.Router()
  const rooms = RoomManager.getInstance()
  const raw = express.raw({ type: 'application/octet-stream', limit: 5 * 1024 * 1024, inflate: false })
  let pending = 0
  const accountFor = (req: Request) => auth.accountFor(auth.cookieKey(req.headers.cookie))

  router.get('/:id', (req, res) => {
    const photo = /^[a-f0-9-]{36}$/.test(req.params.id) && auth.getAvatar(req.params.id)
    if (!accountFor(req) || !photo) { res.sendStatus(404); return }
    res.set({ 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' })
    res.type(photo.mediaType).sendFile(mediaPath(photo.id, '.avatars'), { cacheControl: false })
  })

  router.post('/', (req, res, next) => {
    if (!accountFor(req)) { res.status(401).json({ error: 'Sign in to add a profile photo.' }); return }
    if (pending >= 4) { res.status(429).json({ error: 'Try uploading again shortly.' }); return }
    pending++
    raw(req, res, (error?: { status?: number }) => {
      pending--
      if (!error) next()
      else res.status(error.status === 413 ? 413 : 400).json({ error: error.status === 413 ? 'Choose a photo up to 5 MB.' : 'Invalid upload.' })
    })
  }, (req, res) => {
    const account = accountFor(req)
    if (!account) { res.status(401).json({ error: 'Sign in to add a profile photo.' }); return }
    const mediaType = Buffer.isBuffer(req.body) ? detectMedia(req.body) : undefined
    if (!mediaType?.startsWith('image/')) {
      res.status(415).json({ error: 'Use JPEG, PNG, GIF, WebP or AVIF.' })
      return
    }
    const avatar = { id: randomUUID(), mediaType }
    try {
      saveMedia(avatar.id, req.body, '.avatars')
      const updated = auth.setAvatar(account.id, avatar)
      if (!updated) throw new Error('Account no longer exists')
      rooms.updateAvatar(account.id, avatarUrl(avatar))
      res.json({ account: updated })
    } catch (error) {
      if (!auth.getAvatar(avatar.id)) removeMedia(avatar.id, '.avatars')
      console.error('Could not update profile photo', error)
      res.status(500).json({ error: 'Could not save your profile photo.' })
    }
  })

  router.delete('/', (req, res) => {
    const account = accountFor(req)
    if (!account) { res.status(401).json({ error: 'Sign in to remove your profile photo.' }); return }
    const updated = auth.setAvatar(account.id)
    rooms.updateAvatar(account.id)
    res.json({ account: updated })
  })
  return router
}

import { randomUUID } from 'node:crypto'
import express, { type Request } from 'express'
import { AuthStore, isSameOrigin } from '../auth/AuthStore.js'
import { RoomManager } from '../room/RoomManager.js'
import type { RoomPush } from '../push/RoomPush.js'
import { detectMedia, maxUploadBytes, mediaPath, removeMedia, saveMedia } from './files.js'

export function createMediaRouter(auth: AuthStore, push: RoomPush): express.Router {
  const router = express.Router()
  const rooms = RoomManager.getInstance()
  const uploading = new Set<string>()
  const readFile = express.raw({ type: 'application/octet-stream', limit: maxUploadBytes, inflate: false })

  function sender(req: Request) {
    const account = auth.accountFor(auth.cookieKey(req.headers.cookie))
    const room = rooms.get(req.params.room)
    const user = room?.getMember(req.params.userId)
    if (account && room && user?.accountId === account.id && user.ws.readyState === user.ws.OPEN) return { room, user }
  }

  router.use((_req, res, next) => {
    res.set({ 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' })
    next()
  })

  router.get('/:room/:id', (req, res) => {
    const account = auth.accountFor(auth.cookieKey(req.headers.cookie))
    const room = rooms.get(req.params.room)
    const id = req.params.id
    const file = /^[a-f0-9-]{36}$/.test(id) && room?.getAttachment(id)
    if (!account || !room?.hasAccount(account.id) || !file) {
      res.sendStatus(404)
      return
    }
    res.type(file.mediaType).sendFile(mediaPath(id), { cacheControl: false })
  })

  router.post('/:room/:userId', (req, res, next) => {
    const member = sender(req)
    if (!member || !isSameOrigin(req.get('Origin'), req.get('Host'))) {
      res.status(403).json({ error: 'Join this room before uploading.' })
      return
    }
    const account = member.user.accountId
    if (uploading.has(account) || uploading.size >= 2) {
      res.status(429).json({ error: 'Another upload is in progress. Try again shortly.' })
      return
    }
    uploading.add(account)
    let released = false
    const release = () => {
      if (released) return
      released = true
      uploading.delete(account)
    }
    res.once('finish', release)
    res.once('close', release)
    readFile(req, res, (error?: { status?: number }) => {
      if (!error) next()
      else res.status(error.status === 413 ? 413 : 400).json({ error: error.status === 413 ? 'Files can be at most 40 MB.' : 'Invalid upload.' })
    })
  }, (req, res) => {
    const member = sender(req)
    if (!member) { res.status(403).json({ error: 'Join this room before uploading.' }); return }
    const data = req.body
    const mediaType = Buffer.isBuffer(data) && detectMedia(data)
    if (!mediaType) { res.status(415).json({ error: 'Use JPEG, PNG, GIF, WebP, AVIF, MP4, WebM or MOV.' }); return }

    let caption = ''
    try { caption = decodeURIComponent(req.get('X-Chat-Caption') ?? '').trim() }
    catch { res.status(400).json({ error: 'Invalid caption.' }); return }
    if (caption.length > 500) { res.status(400).json({ error: 'Use a caption of up to 500 characters.' }); return }
    const replyTo = req.get('X-Chat-Reply-To')
    if (replyTo && !member.room.hasMessage(replyTo)) {
      res.status(409).json({ error: 'The original message is unavailable.' })
      return
    }

    const id = randomUUID()
    const attachment = { id, mediaType, bytes: data.length }
    try { saveMedia(id, data) }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') removeMedia(id)
      console.error('Could not write chat media', error)
      res.status(500).json({ error: 'Could not save this upload.' })
      return
    }
    const { room, user } = member
    let message
    try {
      message = room.postMessage(user, { type: 'chat', text: caption }, replyTo, attachment)
      if (!message) {
        removeMedia(id)
        res.status(409).json({ error: 'The room or the original message is unavailable.' })
        return
      }
    } catch (error) {
      if (!room.getAttachment(id)) removeMedia(id)
      console.error('Could not publish chat media', error)
      res.status(500).json({ error: 'Could not send this upload.' })
      return
    }
    try { push.notify(room.name, message, user.browserAuthorId, room.studyBrowsers(true)) }
    catch (error) { console.error('Could not send media notification', error) }
    res.status(201).json({ id })
  })

  return router
}

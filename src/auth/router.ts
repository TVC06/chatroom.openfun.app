import { Router, type Request, type Response } from 'express'
import { AuthStore, isSameOrigin, sessionAge, sessionCookie } from './AuthStore.js'
import { createAvatarRouter } from './avatar.js'

export function createAuthRouter(auth: AuthStore): Router {
  const router = Router()
  const cookie = { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax' as const, path: '/' }
  const attempts = new Map<string, { count: number; until: number }>()
  const windowMs = 15 * 60 * 1000
  let inProgress = 0

  setInterval(() => {
    for (const [ip, attempt] of attempts) if (attempt.until <= Date.now()) attempts.delete(ip)
  }, windowMs).unref()

  router.use((req, res, next) => {
    res.set('Cache-Control', 'no-store')
    if (!isSameOrigin(req.get('Origin'), req.get('Host'))) {
      res.status(403).json({ error: 'Request origin is not allowed.' })
      return
    }
    next()
  })

  router.get('/session', (req, res) => {
    res.json({ account: auth.accountFor(auth.cookieKey(req.headers.cookie)) ?? null })
  })
  router.use('/avatar', createAvatarRouter(auth))

  async function authenticate(req: Request, res: Response, register: boolean): Promise<void> {
    const username = typeof req.body?.username === 'string' ? req.body.username.trim().normalize('NFKC') : ''
    const password = req.body?.password
    if (!/^[\p{L}\p{M}\p{N} ._-]{2,32}$/u.test(username) || typeof password !== 'string' || password.length < 12 || password.length > 128) {
      res.status(400).json({ error: 'Use a name of 2–32 characters and a password of 12–128 characters.' })
      return
    }

    const ip = req.ip ?? 'unknown'
    const previous = attempts.get(ip)
    const now = Date.now()
    const attempt = previous && previous.until > now ? previous : { count: 0, until: now + windowMs }
    if (attempt.count >= 20 || inProgress >= 4) {
      res.status(429).json({ error: 'Too many attempts. Please try again later.' })
      return
    }
    attempt.count++
    attempts.set(ip, attempt)
    inProgress++
    try {
      const result = register ? await auth.register(username, password) : await auth.login(username, password)
      if (!result) {
        res.status(register ? 409 : 401).json({ error: register ? 'That account name is taken.' : 'Invalid name or password.' })
        return
      }
      auth.logout(auth.cookieKey(req.headers.cookie))
      res.cookie(sessionCookie, result.token, { ...cookie, maxAge: sessionAge })
      res.status(register ? 201 : 200).json({ account: result.account })
    } finally { inProgress-- }
  }

  router.post('/register', (req, res, next) => { void authenticate(req, res, true).catch(next) })
  router.post('/login', (req, res, next) => { void authenticate(req, res, false).catch(next) })
  router.post('/logout', (req, res) => {
    auth.logout(auth.cookieKey(req.headers.cookie))
    res.clearCookie(sessionCookie, cookie).sendStatus(204)
  })
  return router
}

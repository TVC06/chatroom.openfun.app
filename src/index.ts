import http from 'http'
import path from 'path'
import express from 'express'
import { config } from './config.js'
import router from './http/router.js'
import { createWsServer } from './ws/WsServer.js'
import { RoomManager } from './room/RoomManager.js'
import { AuthStore } from './auth/AuthStore.js'
import { createAuthRouter } from './auth/router.js'
import { createMediaRouter } from './media/router.js'
import { RoomPush } from './push/RoomPush.js'

const app = express()
const auth = new AuthStore()
const push = new RoomPush()
app.use(express.json())
const clientFiles = express.static(path.join(__dirname, '..', 'public'), {
  setHeaders(res, file) {
    if (/\.(?:html|js)$/.test(file)) res.setHeader('Cache-Control', 'no-store')
  },
})
app.use('/client-v2', clientFiles)
app.use('/client-v3', clientFiles)
app.use(clientFiles)
app.use('/api/auth', createAuthRouter(auth))
app.use('/api/media', createMediaRouter(auth, push))
app.use('/api/rooms', (req, res, next) => {
  res.set('Cache-Control', 'no-store')
  if (!auth.accountFor(auth.cookieKey(req.headers.cookie))) {
    res.status(401).json({ error: 'Sign in to view rooms.' })
    return
  }
  next()
})
app.use('/api', router)

const server = http.createServer(app)
RoomManager.getInstance()
createWsServer(server, auth, push)

server.listen(config.PORT, () => {
  console.log(`Chatroom server listening on port ${config.PORT}`)
  console.log(`WebSocket endpoint: ws://localhost:${config.PORT}${config.WS_PATH}`)
  console.log(`REST API: http://localhost:${config.PORT}/api`)
})

process.on('unhandledRejection', (reason) => {
  console.error('Unhandled rejection:', reason)
})

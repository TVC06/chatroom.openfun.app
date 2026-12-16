import http from 'http'
import path from 'path'
import express from 'express'
import { config } from './config.js'
import router from './http/router.js'
import { createWsServer } from './ws/WsServer.js'
import { RoomManager } from './room/RoomManager.js'
import { AuthStore } from './auth/AuthStore.js'
import { createAuthRouter } from './auth/router.js'

const app = express()
const auth = new AuthStore()
app.use(express.json())
app.use(express.static(path.join(__dirname, '..', 'public')))
app.use('/api/auth', createAuthRouter(auth))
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
createWsServer(server, auth)

server.listen(config.PORT, () => {
  console.log(`Chatroom server listening on port ${config.PORT}`)
  console.log(`WebSocket endpoint: ws://localhost:${config.PORT}${config.WS_PATH}`)
  console.log(`REST API: http://localhost:${config.PORT}/api`)
})

process.on('unhandledRejection', (reason) => {
  console.error('Unhandled rejection:', reason)
})

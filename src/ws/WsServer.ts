import http from 'http'
import { WebSocketServer, WebSocket } from 'ws'
import { config } from '../config.js'
import { WsHandler } from './WsHandler.js'
import { RoomPush } from '../push/RoomPush.js'
import { AuthStore, isSameOrigin } from '../auth/AuthStore.js'
import { RoomManager } from '../room/RoomManager.js'

export function createWsServer(server: http.Server, auth: AuthStore): WebSocketServer {
  const wss = new WebSocketServer({ noServer: true })
  const push = new RoomPush()
  const studyTimers = RoomManager.getInstance().startStudyTimers((room, phase, recipients) => push.notifyStudy(room, phase, recipients))
  const sessions = new Map<WebSocket, string>()
  const alive = new Set<WebSocket>()

  server.on('upgrade', (request, socket, head) => {
    if (request.url?.split('?')[0] !== config.WS_PATH) { socket.destroy(); return }
    if (!isSameOrigin(request.headers.origin, request.headers.host)) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n')
      return
    }
    const key = auth.cookieKey(request.headers.cookie)
    const account = auth.accountFor(key)
    if (!key || !account) {
      socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n')
      return
    }
    wss.handleUpgrade(request, socket, head, (ws) => {
      sessions.set(ws, key)
      alive.add(ws)
      ws.on('pong', () => alive.add(ws))
      ws.on('error', () => ws.terminate())
      ws.on('close', () => { alive.delete(ws); sessions.delete(ws) })
      new WsHandler(ws, push, account)
    })
  })

  const disconnectSession = (key: string) => {
    for (const [ws, session] of sessions) if (session === key) ws.close(4001, 'Sign in required')
  }
  auth.on('logout', disconnectSession)

  const heartbeat = setInterval(() => {
    for (const [ws, key] of sessions) {
      if (!auth.accountFor(key)) ws.close(4001, 'Sign in required')
      else if (!alive.delete(ws)) {
        ws.terminate()
      } else ws.ping()
    }
  }, 30_000)

  wss.on('close', () => {
    clearInterval(studyTimers)
    clearInterval(heartbeat)
    auth.off('logout', disconnectSession)
  })

  return wss
}

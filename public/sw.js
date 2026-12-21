const notificationSettingsCache = 'chatroom-notification-settings'
const notificationModeKey = '/notification-display-mode'

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting())
})

self.addEventListener('push', (event) => {
  const { room, kind, phase, id, authorId } = event.data?.json() || {}
  if (typeof room !== 'string' || !/^[a-z0-9-]{1,64}$/.test(room)) return
  event.waitUntil((async () => {
    if (kind === 'study-timer') {
      await self.registration.showNotification(`${phase === 'break' ? 'Break' : 'Focus'} timer finished`, {
        body: `#${room}`, silent: true, data: { room },
      })
      return
    }
    if (typeof id === 'string' && /^[a-f0-9-]{36}$/.test(id)) {
      const tabs = await self.clients.matchAll({ type: 'window', includeUncontrolled: true }).catch(() => [])
      for (const tab of tabs) {
        try { tab.postMessage({ type: 'chat-push', room, id, authorId }) }
        catch { /* The tab may have closed while the push was being delivered. */ }
      }
    }
    let mode
    try {
      const cache = await caches.open(notificationSettingsCache)
      mode = await (await cache.match(notificationModeKey))?.text()
    } catch { /* Use silent delivery if device preferences are unavailable. */ }
    await self.registration.showNotification(`New message in #${room}`, {
      body: 'Open the chat to read it.',
      ...(mode === 'device' ? {} : { silent: true }),
      data: { room },
    })
  })())
})

self.addEventListener('notificationclick', (event) => {
  const room = event.notification.data?.room
  event.notification.close()
  if (typeof room !== 'string' || !/^[a-z0-9-]{1,64}$/.test(room)) return
  const url = new URL('/', self.location.origin)
  url.searchParams.set('room', room)
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    const existing = windows.find((client) => client.url === url.href)
    if (existing) return existing.focus()
    return self.clients.openWindow(url.href)
  })())
})

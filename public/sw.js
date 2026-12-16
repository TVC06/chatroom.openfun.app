self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting())
})

self.addEventListener('push', (event) => {
  const { room } = event.data?.json() || {}
  if (typeof room !== 'string' || !/^[a-z0-9-]{1,64}$/.test(room)) return
  event.waitUntil(self.registration.showNotification(`New message in #${room}`, {
    body: 'Open the chat to read it.',
    tag: `chatroom-${room}`,
    silent: true,
    data: { room },
  }))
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

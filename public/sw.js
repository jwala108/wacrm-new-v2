// Shows a push while the CRM is closed. No caching, so nothing here can
// ever serve an old version of the app.
self.addEventListener('push', (event) => {
  let message = {}
  try {
    message = event.data.json()
  } catch {
    // An empty push still has to show something, or the browser objects.
  }
  event.waitUntil(
    self.registration.showNotification(message.title || 'CRM', {
      body: message.body || '',
      icon: message.icon || '/icons/icon-192.png',
      badge: '/icons/badge-96.png',
      tag: message.tag,
      renotify: Boolean(message.tag),
      data: { url: message.url || '/inbox' },
    }),
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const url = new URL(event.notification.data.url, self.location.origin).href
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (open) => {
      for (const client of open) {
        try {
          await client.focus()
          await client.navigate(url)
          return
        } catch {
          // A window we may not steer: try the next, else open one.
        }
      }
      await self.clients.openWindow(url)
    }),
  )
})

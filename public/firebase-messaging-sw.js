// Register the custom click listener BEFORE the Firebase SDK installs its own.
self.addEventListener('notificationclick', event => {
  event.notification.close()
  event.stopImmediatePropagation()
  event.waitUntil((async () => {
    const data = event.notification.data || {}
    const raw = data.link || data.FCM_MSG?.data?.link || '/'
    let target = new URL('/', self.location.origin)
    try {
      const candidate = new URL(raw, self.location.origin)
      if (candidate.origin === self.location.origin) target = candidate
    } catch { /* malformed links fall back to the app home */ }
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    const existing = windows.find(client => new URL(client.url).origin === self.location.origin)
    if (existing) {
      try {
        const navigated = await existing.navigate(target.href)
        if (navigated) return navigated.focus()
      } catch { /* fall back to opening a new window */ }
    }
    return self.clients.openWindow(target.href)
  })())
})
self.addEventListener('install', event => event.waitUntil(self.skipWaiting()))
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()))

importScripts('/firebase-messaging-config.js')
importScripts('https://www.gstatic.com/firebasejs/10.8.1/firebase-app-compat.js')
importScripts('https://www.gstatic.com/firebasejs/10.8.1/firebase-messaging-compat.js')

if (self.__FIREBASE_CONFIG__?.projectId) {
  firebase.initializeApp(self.__FIREBASE_CONFIG__)
  const messaging = firebase.messaging()
  // Return the showNotification promise so FCM keeps the worker alive until
  // the OS notification has actually been requested (including on iOS).
  messaging.onBackgroundMessage(payload => {
    // Notification payloads are shown automatically by FCM; do not duplicate.
    if (payload.notification) return Promise.resolve()
    const data = payload.data || {}
    return self.registration.showNotification(data.title || 'Band Manager', {
      body: data.body || 'New update',
      icon: '/icon-192.png',
      badge: '/icon-192.png',
      tag: data.tag || undefined,
      data: { link: data.link || '/', tab: data.tab || '' },
    })
  })
}

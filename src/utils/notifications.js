import { getMessagingInstance, db } from '../firebase'
import { deleteToken, getToken, onMessage } from 'firebase/messaging'
import { doc, serverTimestamp, setDoc } from 'firebase/firestore'
import { failure, registrationBlock, registerDevice } from './pushStatus'

const isStandalone = () => window.matchMedia?.('(display-mode: standalone)')?.matches || window.navigator.standalone === true
const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
const vapidKey = (import.meta.env.VITE_FIREBASE_VAPID_KEY || '').trim()
const pending = new Map()

export function notificationCapability() {
  const supported = typeof Notification !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window
  return {
    supported, secure: window.isSecureContext === true,
    configured: !!vapidKey,
    permission: supported ? Notification.permission : 'unsupported',
    needsHomeScreen: isIos() && !isStandalone(),
  }
}

function withTimeout(promise, milliseconds, message) {
  let timer
  return Promise.race([promise, new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), milliseconds)
  })]).finally(() => clearTimeout(timer))
}

async function registerMessagingWorker() {
  const reg = await navigator.serviceWorker.register('/firebase-messaging-sw.js', {
    scope: '/', updateViaCache: 'none',
  })
  const ready = await withTimeout(navigator.serviceWorker.ready, 15000, 'Push service worker did not activate. Reload and try again.')
  if (!ready.active || new URL(ready.active.scriptURL).pathname !== '/firebase-messaging-sw.js') {
    throw new Error('The push service worker is not active. Reload the app and retry.')
  }
  return reg.active ? reg : ready
}

async function tokenDocumentId(token) {
  const bytes = new TextEncoder().encode(token)
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest)).map(byte => byte.toString(16).padStart(2, '0')).join('').slice(0, 40)
}

async function saveDeviceToken(userId, token) {
  const tokenId = await tokenDocumentId(token)
  const platform = isIos() ? 'ios-pwa' : /android/i.test(navigator.userAgent) ? 'android-web' : 'web'
  await setDoc(doc(db, 'users', userId, 'pushTokens', tokenId), {
    token, platform, standalone: !!isStandalone(),
    userAgent: String(navigator.userAgent || '').slice(0, 400),
    updatedAt: serverTimestamp(),
  }, { merge: true })
  return tokenId
}

// A granted browser permission alone is NOT proof of registration. Only
// report success after FCM returns a token AND Firestore saves this device.
export function syncNotifRegistration(userId) {
  if (!userId) return Promise.resolve(failure('signed-out', 'Sign in first.'))
  if (pending.has(userId)) return pending.get(userId)
  const task = registerDevice(notificationCapability(), {
    getMessaging: getMessagingInstance,
    getWorker: registerMessagingWorker,
    getDeviceToken: (messaging, reg) => withTimeout(getToken(messaging, { vapidKey, serviceWorkerRegistration: reg }), 25000, 'Firebase registration timed out.'),
    saveToken: token => withTimeout(saveDeviceToken(userId, token), 20000, 'Could not save this device.'),
    log: error => console.warn('Push registration failed:', error?.code || error?.name || 'unknown'),
  }).finally(() => pending.delete(userId))
  pending.set(userId, task)
  return task
}

export async function requestNotifPermission(userId) {
  const capability = notificationCapability()
  const unavailable = registrationBlock(capability)
  if (unavailable) return unavailable
  try {
    // This call occurs synchronously from the bell button's user gesture.
    const permission = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission()
    if (permission !== 'granted') return failure(permission === 'denied' ? 'denied' : 'permission', 'Notification permission was not granted.')
    return syncNotifRegistration(userId)
  } catch {
    return failure('permission-error', 'Could not request notification permission. Check your device settings.')
  }
}

export async function disableNotifOnThisDevice() {
  const messaging = await getMessagingInstance()
  if (!messaging) return false
  try { return await deleteToken(messaging) } catch { return false }
}

// In the foreground FCM does not automatically show an OS notification.
export async function onForegroundMessage(callback) {
  const messaging = await getMessagingInstance()
  if (!messaging) return () => {}
  return onMessage(messaging, async payload => {
    const data = payload.data || {}
    const title = data.title || payload.notification?.title || 'Band Manager'
    const body = data.body || payload.notification?.body || data.text || 'New update'
    if (Notification.permission === 'granted' && 'serviceWorker' in navigator) {
      try {
        const reg = await registerMessagingWorker()
        await reg.showNotification(title, {
          body, icon: '/icon-192.png', badge: '/icon-192.png',
          tag: data.tag || undefined, data: { link: data.link || '/', tab: data.tab || '' },
        })
      } catch (error) { console.warn('Foreground notification could not be displayed:', error?.code || error?.name) }
    }
    callback?.(body)
  })
}

export const failure = (status, message) => ({ registered: false, status, message })

export function registrationBlock(capability) {
  if (capability.needsHomeScreen) return failure('home-screen', 'On iPhone or iPad, open Band Manager from the Home Screen.')
  if (!capability.secure) return failure('insecure', 'Open the deployed HTTPS app to receive notifications.')
  if (!capability.supported) return failure('unsupported', 'This browser does not support web push.')
  if (!capability.configured) return failure('missing-key', 'Push setup is incomplete: the Firebase Web Push key is missing from this app build.')
  if (capability.permission === 'denied') return failure('denied', 'Allow notifications in your device settings, then retry.')
  return null
}

export async function registerDevice(capability, { getMessaging, getWorker, getDeviceToken, saveToken, log = () => {} }) {
  const unavailable = registrationBlock(capability)
  if (unavailable) return unavailable
  if (capability.permission !== 'granted') return failure('permission', 'Allow notifications to register this device.')
  try {
    const messaging = await getMessaging()
    if (!messaging) return failure('unsupported', 'Firebase Messaging is unavailable on this device.')
    const worker = await getWorker()
    const token = await getDeviceToken(messaging, worker)
    if (!token) return failure('no-token', 'Firebase did not return a device token. Retry registration.')
    const tokenId = await saveToken(token)
    if (!tokenId) return failure('no-token-id', 'Could not save device registration. Retry.')
    return { registered: true, status: 'registered', tokenId }
  } catch (error) {
    log(error)
    const code = error?.code ? ` (${error.code})` : ''
    return failure('registration-failed', `Could not register this device${code}. Check Firebase setup and retry.`)
  }
}

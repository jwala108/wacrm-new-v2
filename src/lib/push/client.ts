export type PushSupport = 'ok' | 'needs_home_screen' | 'unsupported'

/** iPhones offer push only to a page that was added to the home screen. */
export function pushSupport(): PushSupport {
  if ('serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window) return 'ok'
  const iPhoneOrIPad =
    /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    // An iPad says it is a Mac, but a Mac has no touch screen.
    (navigator.userAgent.includes('Macintosh') && navigator.maxTouchPoints > 1)
  return iPhoneOrIPad ? 'needs_home_screen' : 'unsupported'
}

export async function currentPushSubscription(): Promise<PushSubscription | null> {
  if (pushSupport() !== 'ok' || Notification.permission !== 'granted') return null
  const registration = await navigator.serviceWorker.getRegistration('/')
  return (await registration?.pushManager.getSubscription()) ?? null
}

/** The push key arrives as text; the browser wants bytes. */
function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const text = atob(base64url.replace(/-/g, '+').replace(/_/g, '/'))
  return Uint8Array.from(text, (c) => c.charCodeAt(0))
}

export async function subscribeToPush(): Promise<'on' | 'denied'> {
  // First, straight from the tap: Safari shows no question otherwise.
  if ((await Notification.requestPermission()) !== 'granted') return 'denied'
  await navigator.serviceWorker.register('/sw.js', { scope: '/' })
  const registration = await navigator.serviceWorker.ready
  const keyResponse = await fetch('/api/push/subscribe')
  if (!keyResponse.ok) throw new Error(`push key: HTTP ${keyResponse.status}`)
  const { publicKey } = (await keyResponse.json()) as { publicKey: string }
  const subscription = await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: keyBytes(publicKey),
  })
  const saved = await fetch('/api/push/subscribe', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(subscription),
  })
  if (!saved.ok) {
    await subscription.unsubscribe()
    throw new Error(`push subscribe: HTTP ${saved.status}`)
  }
  return 'on'
}

export async function unsubscribeFromPush(): Promise<void> {
  const subscription = await currentPushSubscription()
  if (!subscription) return
  await fetch('/api/push/subscribe', {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ endpoint: subscription.endpoint }),
  })
  await subscription.unsubscribe()
}

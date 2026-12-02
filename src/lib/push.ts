import { getConnection } from './config';
import { currentUserId, sb } from './supabase';

const b64ToBytes = (b64: string) => {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
};

export function pushSupport(): { ok: boolean; reason?: string } {
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
    const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
    const standalone = (navigator as unknown as { standalone?: boolean }).standalone || matchMedia('(display-mode: standalone)').matches;
    if (ios && !standalone) return { ok: false, reason: 'On iPhone and iPad, add the app to your Home Screen first, then open it from there.' };
    return { ok: false, reason: 'This browser does not support notifications.' };
  }
  if (!getConnection().vapidPublicKey) return { ok: false, reason: 'Notifications need the cloud connection set up (see README, step 4).' };
  if (!sb()) return { ok: false, reason: 'Connect and sign in to the cloud first.' };
  return { ok: true };
}

/** Ask permission and register this device for the 10 pm and morning notifications. */
export async function enablePush(): Promise<string> {
  const support = pushSupport();
  if (!support.ok) throw new Error(support.reason);
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error('Notifications were not allowed. You can turn them on in Settings › Notifications.');
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: b64ToBytes(getConnection().vapidPublicKey),
    });
  }
  const json = sub.toJSON() as { endpoint: string; keys: { p256dh: string; auth: string } };
  const uid = await currentUserId();
  if (!uid) throw new Error('Sign in first.');
  const device = /iPhone/.test(navigator.userAgent) ? 'iPhone' : /iPad/.test(navigator.userAgent) ? 'iPad' : /Mac/.test(navigator.userAgent) ? 'Mac' : 'Browser';
  const { error } = await sb()!.from('push_subscriptions').upsert(
    { id: json.endpoint.slice(-64), user_id: uid, endpoint: json.endpoint, keys: json.keys, device },
    { onConflict: 'id' },
  );
  if (error) throw new Error(error.message);
  return device;
}

export async function pushEnabledHere(): Promise<boolean> {
  try {
    if (!('serviceWorker' in navigator)) return false;
    const reg = await navigator.serviceWorker.getRegistration();
    return !!(await reg?.pushManager.getSubscription());
  } catch {
    return false;
  }
}

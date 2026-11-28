import type { VaultState } from '../types.js';

export interface AuthedFetchLike {
  authedFetch(vault: VaultState, path: string, init?: RequestInit): Promise<Response>;
}

const VAPID_CACHE_KEY = 'pin_mls_vapid_pubkey_cache_v1';

let swRegPromise: Promise<ServiceWorkerRegistration | null> | null = null;
let swMessageBound = false;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const output = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; i++) {
    output[i] = rawData.charCodeAt(i);
  }
  return output;
}

function appServerKeysMatch(
  existingKey: ArrayBuffer | null | undefined,
  expectedKey: Uint8Array,
): boolean {
  if (!existingKey) return true;
  const current = new Uint8Array(existingKey);
  if (current.length !== expectedKey.length) return false;
  for (let i = 0; i < current.length; i++) {
    if (current[i] !== expectedKey[i]) return false;
  }
  return true;
}

async function waitForActiveSw(
  fallbackReg: ServiceWorkerRegistration,
  timeoutMs = 5000,
): Promise<ServiceWorkerRegistration> {
  if (!('serviceWorker' in navigator)) return fallbackReg;
  try {
    const ready = await Promise.race<ServiceWorkerRegistration | null>([
      navigator.serviceWorker.ready,
      sleep(timeoutMs).then(() => null),
    ]);
    return ready ?? fallbackReg;
  } catch {
    return fallbackReg;
  }
}

async function authedFetchWithRetry(
  api: AuthedFetchLike,
  vault: VaultState,
  path: string,
  init: RequestInit,
  attempts = 2,
): Promise<Response> {
  let lastErr: unknown = null;
  for (let i = 0; i < attempts; i++) {
    try {
      const res = await api.authedFetch(vault, path, init);
      if (res.status >= 502 && res.status <= 504 && i < attempts - 1) {
        await sleep(1200);
        continue;
      }
      return res;
    } catch (err) {
      lastErr = err;
      if (i < attempts - 1) {
        await sleep(1200);
      }
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('Failed to fetch');
}

async function subscribeWithRecovery(
  reg: ServiceWorkerRegistration,
  expectedKey: Uint8Array<ArrayBuffer>,
): Promise<PushSubscription> {
  try {
    return await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: expectedKey,
    });
  } catch (firstErr) {
    console.warn('[web-push] Primer intento de subscribe() falló, reintentando:', firstErr);
    await sleep(650);

    try {
      await reg.update();
    } catch {
      // Ignorado
    }

    const refreshedReg = await waitForActiveSw(reg, 3500);
    const existing = await refreshedReg.pushManager.getSubscription().catch(() => null);
    if (existing) {
      if (appServerKeysMatch(existing.options?.applicationServerKey, expectedKey)) {
        return existing;
      }
      await existing.unsubscribe().catch(() => undefined);
      await sleep(300);
    }

    return await refreshedReg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: expectedKey,
    });
  }
}

function formatPushErrorReason(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  const isBrave = Boolean((navigator as Navigator & { brave?: unknown }).brave);

  if (/push service error|registration failed/i.test(msg)) {
    if (isBrave) {
      const ua = navigator.userAgent || '';
      if (/Android/i.test(ua)) {
        return 'Brave en Android bloquea las notificaciones Push con app cerrada. Abre e instala PIN-MLS desde Google Chrome para activarlas.';
      }
      if (/iPad|iPhone|iPod/i.test(ua)) {
        return 'Brave en iOS bloquea las notificaciones Push. Abre PIN-MLS en Safari y agrégala a la pantalla de inicio.';
      }
      return 'Push bloqueado por Brave: activa «Usar servicios de Google para mensajería push» en brave://settings/privacy y reinicia.';
    }
    return 'El servicio Push del navegador rechazó el registro temporalmente. Recarga la app e intenta activar de nuevo.';
  }
  if (/failed to fetch|networkerror|load failed/i.test(msg)) {
    return 'No se pudo contactar al servidor para activar Push (red inestable o servidor despertando). Intenta de nuevo en unos segundos.';
  }
  if (/no active service worker|invalidstate/i.test(msg)) {
    return 'El Service Worker se está actualizando. Recarga la app una vez y vuelve a tocar la campana.';
  }
  return `Error activando Push: ${msg || 'fallo desconocido'}`;
}

export function registerAppServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
    return Promise.resolve(null);
  }

  if (!swMessageBound) {
    swMessageBound = true;
    navigator.serviceWorker.addEventListener('message', (ev: MessageEvent) => {
      const data = ev.data as { type?: string; groupIdB64?: string } | null;
      if (!data) return;

      if (data.type === 'PIN_PUSH_WAKE') {
        window.dispatchEvent(new CustomEvent('pin:sw-wake-sync'));
      } else if (data.type === 'PIN_OPEN_GROUP') {
        window.dispatchEvent(
          new CustomEvent('pin:sw-open-group', {
            detail: { groupIdB64: data.groupIdB64 ?? '' },
          }),
        );
      }
    });
  }

  if (!swRegPromise) {
    swRegPromise = navigator.serviceWorker
      .register('/sw.js', { scope: '/' })
      .then((reg) => reg)
      .catch(() => null);
  }
  return swRegPromise;
}

export async function ensureWebPushSubscribed(
  api: AuthedFetchLike,
  vault: VaultState,
  requestPermissionIfDefault: boolean,
): Promise<{ subscribed: boolean; reason?: string }> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return { subscribed: false, reason: 'Este navegador no soporta notificaciones.' };
  }

  let permission: NotificationPermission = Notification.permission;
  if (permission === 'default' && requestPermissionIfDefault) {
    try {
      permission = await Notification.requestPermission();
    } catch {
      permission = 'denied';
    }
  }

  if (permission !== 'granted') {
    return {
      subscribed: false,
      reason:
        permission === 'denied'
          ? 'Permiso de notificaciones bloqueado en el navegador.'
          : 'Pulsa la campana (🔔) para permitir notificaciones.',
    };
  }

  const reg = await registerAppServiceWorker();
  if (!reg) {
    return {
      subscribed: false,
      reason: 'No se pudo activar el Service Worker de notificaciones.',
    };
  }

  const activeReg = await waitForActiveSw(reg, 5000);
  if (!('pushManager' in activeReg)) {
    return {
      subscribed: false,
      reason: 'Notificaciones locales activas (en iPhone instala la app en pantalla de inicio para Push).',
    };
  }

  try {
    let vapidPublicKey: string | null = null;
    try {
      const keyRes = await authedFetchWithRetry(api, vault, '/v1/push/vapid-public-key', {
        method: 'GET',
      });
      if (!keyRes.ok) {
        return { subscribed: false, reason: 'No se pudo consultar la clave VAPID del servidor.' };
      }
      const keyData = (await keyRes.json()) as { enabled?: boolean; publicKey?: string | null };
      if (!keyData.enabled || !keyData.publicKey) {
        return {
          subscribed: false,
          reason: 'Falta configurar VAPID_PUBLIC_KEY y VAPID_PRIVATE_KEY en Render (pin-mls-api).',
        };
      }
      vapidPublicKey = keyData.publicKey;
      try {
        window.localStorage.setItem(VAPID_CACHE_KEY, vapidPublicKey);
      } catch {
        // Ignorado
      }
    } catch (keyErr) {
      try {
        vapidPublicKey = window.localStorage.getItem(VAPID_CACHE_KEY);
      } catch {
        vapidPublicKey = null;
      }
      if (!vapidPublicKey) {
        throw keyErr;
      }
    }

    const expectedKey = urlBase64ToUint8Array(vapidPublicKey);
    let sub = await activeReg.pushManager.getSubscription();

    // Solo revocar en el navegador si cambió la clave VAPID
    if (sub && !appServerKeysMatch(sub.options?.applicationServerKey, expectedKey)) {
      await sub.unsubscribe().catch(() => undefined);
      sub = null;
    }

    if (!sub) {
      sub = await subscribeWithRecovery(activeReg, expectedKey);
    }

    let subJson = sub.toJSON();
    if (!subJson.keys?.p256dh || !subJson.keys?.auth) {
      await sub.unsubscribe().catch(() => undefined);
      await sleep(300);
      sub = await subscribeWithRecovery(activeReg, expectedKey);
      subJson = sub.toJSON();
    }

    const saveRes = await authedFetchWithRetry(api, vault, '/v1/push/subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        endpoint: sub.endpoint,
        keys: {
          p256dh: subJson.keys?.p256dh ?? '',
          auth: subJson.keys?.auth ?? '',
        },
      }),
    });

    if (!saveRes.ok) {
      return { subscribed: false, reason: `Error guardando la suscripción Push (HTTP ${saveRes.status}).` };
    }
    return { subscribed: true };
  } catch (err) {
    console.warn('[web-push] Error activando suscripción Push:', err);
    return {
      subscribed: false,
      reason: formatPushErrorReason(err),
    };
  }
}

export async function unsubscribeWebPush(
  api: AuthedFetchLike,
  vault: VaultState,
  revokeBrowserSubscription = false,
): Promise<void> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
  try {
    const reg =
      (await navigator.serviceWorker.getRegistration('/')) ||
      (await navigator.serviceWorker.ready.catch(() => undefined));
    const sub = await reg?.pushManager?.getSubscription();
    const endpoint = sub?.endpoint;

    await authedFetchWithRetry(
      api,
      vault,
      '/v1/push/subscribe',
      {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(endpoint ? { endpoint } : {}),
      },
      2,
    ).catch(() => undefined);

    if (revokeBrowserSubscription && sub) {
      await sub.unsubscribe().catch(() => undefined);
    }
  } catch {
    // Ignorado
  }
}

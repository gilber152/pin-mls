self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', (event) => {
  let data = { kind: 'message', groupIdB64: '' };
  if (event.data) {
    try {
      const parsed = event.data.json();
      if (parsed && typeof parsed === 'object') {
        data = { ...data, ...parsed };
      }
    } catch {
      // Fallback por defecto
    }
  }

  event.waitUntil(
    (async () => {
      const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });

      // Notificar a las pestañas vivas para sincronizar sin bloquear la notificación del SO
      for (const client of clients) {
        try {
          client.postMessage({
            type: 'PIN_PUSH_WAKE',
            kind: data.kind,
            groupIdB64: data.groupIdB64 || '',
          });
        } catch {
          // Ignorado
        }
      }

      // Solo omitir la notificación del SO si el usuario está mirando activamente la app
      if (clients.some((c) => c.visibilityState === 'visible' && c.focused)) {
        return;
      }

      const isInvite = data.kind === 'invite';
      const title = 'PIN-MLS';
      const body = isInvite
        ? 'Tienes una nueva solicitud de contacto.'
        : 'Tienes un nuevo mensaje cifrado.';
      const tag = isInvite
        ? 'pin-mls-invite'
        : data.groupIdB64
          ? `pin-mls-msg-${data.groupIdB64}`
          : 'pin-mls-msg';
      const targetUrl =
        !isInvite && data.groupIdB64
          ? `/?openGroup=${encodeURIComponent(data.groupIdB64)}`
          : '/';

      await self.registration.showNotification(title, {
        body,
        icon: '/icon-192.png',
        badge: '/badge-72.png',
        tag,
        renotify: true,
        vibrate: [200, 100, 200],
        data: {
          url: targetUrl,
          groupIdB64: data.groupIdB64 || '',
          kind: data.kind,
        },
      });
    })(),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const notifData = event.notification.data || {};
  const targetUrl = notifData.url || '/';
  const groupIdB64 = notifData.groupIdB64 || '';

  event.waitUntil(
    (async () => {
      const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const client of clients) {
        if ('focus' in client) {
          await client.focus();
          if (groupIdB64) {
            client.postMessage({ type: 'PIN_OPEN_GROUP', groupIdB64 });
          }
          return;
        }
      }
      if (self.clients.openWindow) {
        await self.clients.openWindow(targetUrl);
      }
    })(),
  );
});

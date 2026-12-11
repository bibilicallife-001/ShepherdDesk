/* eslint-disable no-restricted-globals */
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('push', (event) => {
  let payload = {
    title: 'ShepherdDesk Notification',
    body: 'New leadership or operational update in your workspace.',
    route: 'notifications',
    recordId: undefined,
    tag: 'shepherddesk-alert',
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      const nestedData = parsed && typeof parsed.data === 'object' ? parsed.data : {};
      const notif = parsed && typeof parsed.notification === 'object' ? parsed.notification : {};
      payload = {
        title: parsed.title || notif.title || payload.title,
        body: parsed.body || notif.body || payload.body,
        route: parsed.route || nestedData.route || payload.route,
        recordId: parsed.recordId || nestedData.recordId || undefined,
        tag: parsed.tag || payload.tag,
      };
    } catch {
      try {
        const text = event.data.text();
        if (text) {
          payload.body = text;
        }
      } catch {
        // Ignore unreadable payload
      }
    }
  }

  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: '/pwa-192x192.png',
      badge: '/pwa-192x192.png',
      tag: payload.tag,
      data: {
        route: payload.route,
        recordId: payload.recordId,
      },
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = (event.notification && event.notification.data) || {};
  const route = typeof data.route === 'string' && data.route ? data.route : 'notifications';
  const recordId = typeof data.recordId === 'string' && data.recordId ? data.recordId : '';
  const params = new URLSearchParams({ route });
  if (recordId) {
    params.set('recordId', recordId);
  }
  const targetUrl = `/?${params.toString()}`;

  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then((clientList) => {
        for (const client of clientList) {
          if (client.url && client.url.startsWith(self.location.origin) && 'focus' in client) {
            client.postMessage({
              type: 'SHEPHERDDESK_NAVIGATE',
              route,
              recordId: recordId || undefined,
            });
            return client.focus();
          }
        }
        if (self.clients.openWindow) {
          return self.clients.openWindow(targetUrl);
        }
        return undefined;
      })
  );
});

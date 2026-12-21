/* Loaded into the generated service worker (workbox importScripts). Shows update reminders sent by the GitHub job. */
self.addEventListener('push', (event) => {
  let d = {};
  try { d = event.data ? event.data.json() : {}; } catch (e) { d = { body: event.data && event.data.text() }; }
  const scope = self.registration.scope;
  event.waitUntil(self.registration.showNotification(d.title || 'Net Worth', {
    body: d.body || 'Time to update your balances and holdings.',
    icon: scope + 'icon-192.png',
    badge: scope + 'icon-192.png',
    tag: d.tag || 'networth-reminder',
    data: { url: d.url || scope },
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || self.registration.scope;
  event.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of all) {
      if (!c.url.startsWith(self.registration.scope) || !('focus' in c)) continue;
      if (c.url !== url && 'navigate' in c) { try { const n = await c.navigate(url); if (n) return n.focus(); } catch (e) { /* fall through */ } }
      return c.focus();
    }
    return self.clients.openWindow(url);
  })());
});

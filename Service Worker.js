// Minimal service worker: lets the page show notifications on phones too
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(clients.claim()));
self.addEventListener('notificationclick', (e) => {
    e.notification.close();
    e.waitUntil(clients.matchAll({ type: 'window' }).then((list) =>
        list.length ? list[0].focus() : clients.openWindow('/')));
});
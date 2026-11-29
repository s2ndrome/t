/* sw.js — 답장 알림만 담당 (오프라인 캐시는 안 함: 사이트를 고치면 바로 반영되게) */
self.addEventListener('install', function () { self.skipWaiting(); });
self.addEventListener('activate', function (e) { e.waitUntil(self.clients.claim()); });

self.addEventListener('push', function (e) {
    var d = {};
    try { d = e.data ? e.data.json() : {}; } catch (err) { d = { body: e.data ? e.data.text() : '' }; }
    var jobs = [self.registration.showNotification(d.title || '톡', {
        body: d.body || '새 메시지가 왔어요',
        icon: 'theme/icon-192.png',
        badge: 'theme/icon-192.png',
        tag: d.tag || 'chat',
        renotify: true,
        data: { url: d.url || './' }
    })];
    if (self.navigator && self.navigator.setAppBadge) jobs.push(self.navigator.setAppBadge(d.badge || 1).catch(function () {}));
    e.waitUntil(Promise.all(jobs));
});

self.addEventListener('notificationclick', function (e) {
    e.notification.close();
    var url = new URL((e.notification.data && e.notification.data.url) || './', self.registration.scope).href;
    e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
        for (var i = 0; i < list.length; i++) { if ('focus' in list[i]) return list[i].focus(); }
        return self.clients.openWindow ? self.clients.openWindow(url) : null;
    }));
});

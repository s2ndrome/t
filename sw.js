/* sw.js — 답장 알림만 담당 (오프라인 캐시는 안 함: 사이트를 고치면 바로 반영되게) */
self.addEventListener('install', function () { self.skipWaiting(); });
self.addEventListener('activate', function (e) { e.waitUntil(self.clients.claim()); });

// 앱이 IndexedDB 에 넣어 둔 캐릭터 프사(작은 그림)를 꺼냄. 저장소 이름별 DB: auth-<저장소>
function notiIcon() {
    return new Promise(function (res) {
        try {
            var repo = new URL(self.registration.scope).pathname.split('/').filter(Boolean)[0] || location.hostname;
            var r = indexedDB.open('auth-' + repo, 1);
            r.onupgradeneeded = function () { r.result.createObjectStore('kv'); };
            r.onsuccess = function () {
                try {
                    var q = r.result.transaction('kv', 'readonly').objectStore('kv').get('noti_icon');
                    q.onsuccess = function () { res(q.result || ''); r.result.close(); };
                    q.onerror = function () { res(''); };
                } catch (e) { res(''); }
            };
            r.onerror = function () { res(''); };
        } catch (e) { res(''); }
    });
}

self.addEventListener('push', function (e) {
    var d = {};
    try { d = e.data ? e.data.json() : {}; } catch (err) { d = { body: e.data ? e.data.text() : '' }; }
    e.waitUntil(notiIcon().then(function (icon) { return show(d, icon); }));
});
function show(d, icon) {
    var jobs = [self.registration.showNotification(d.title || '톡', {
        body: d.body || '새 메시지가 왔어요',
        icon: icon || 'theme/icon-192.png',
        badge: 'theme/icon-192.png',
        tag: d.tag || 'chat',
        renotify: true,
        data: { url: d.url || './' }
    })];
    if (self.navigator && self.navigator.setAppBadge) jobs.push(self.navigator.setAppBadge(d.badge || 1).catch(function () {}));
    return Promise.all(jobs);
}

self.addEventListener('notificationclick', function (e) {
    e.notification.close();
    var url = new URL((e.notification.data && e.notification.data.url) || './', self.registration.scope).href;
    e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
        for (var i = 0; i < list.length; i++) { if ('focus' in list[i]) return list[i].focus(); }
        return self.clients.openWindow ? self.clients.openWindow(url) : null;
    }));
});

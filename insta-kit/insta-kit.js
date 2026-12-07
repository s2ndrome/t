/*!
 * insta-kit — 인스타그램 같은 피드를 아무 웹사이트에 붙이는 독립 모듈
 * 홈(스토리 · 게시물) · 게시물 화면 · 프로필(격자) · 댓글/답글 · 좋아요(두 번 탭) · 저장 · 새 게시물 · 프로필 편집 · 알림
 * 외부 라이브러리 · 서버 · 토큰 없음. 저장 방법과 AI(캐릭터) 반응은 옵션으로 직접 연결.
 * 친구 코드(다른 사이트와 서로 팔로우)는 insta-friends.js 를 plugins 에 넣으면 켜져요.
 *
 *   const feed = InstaKit.mount(document.getElementById('feed'), { accounts: {...}, me: 'me' });
 *
 * 자세한 건 README.md
 */
(function (global) {
    'use strict';

    // ------------------------------------------------------------ 아이콘 (선 그림)
    var FI = {
        heart: '<path d="M12 20.3S3.6 15.4 3.6 9.3A4.6 4.6 0 0 1 12 6.8a4.6 4.6 0 0 1 8.4 2.5c0 6.1-8.4 11-8.4 11z"/>',
        comment: '<path d="M20.6 12a8.6 8.6 0 0 1-12.4 7.7L3.5 21l1.3-4.6A8.6 8.6 0 1 1 20.6 12z"/>',
        send: '<path d="M21.2 3.2 10.4 13.9M21.2 3.2l-6.9 18-3.9-7.3-7.3-3.9z"/>',
        save: '<path d="M18.5 20.8 12 15.2l-6.5 5.6V4.6a1.4 1.4 0 0 1 1.4-1.4h10.2a1.4 1.4 0 0 1 1.4 1.4z"/>',
        more: '<circle cx="5.5" cy="12" r="1.3" fill="currentColor"/><circle cx="12" cy="12" r="1.3" fill="currentColor"/><circle cx="18.5" cy="12" r="1.3" fill="currentColor"/>',
        plus: '<rect x="3.2" y="3.2" width="17.6" height="17.6" rx="5"/><path d="M12 7.8v8.4M7.8 12h8.4"/>',
        back: '<path d="m15 4.5-7.5 7.5 7.5 7.5"/>',
        grid: '<rect x="3.5" y="3.5" width="17" height="17" rx="1.5"/><path d="M9.2 3.5v17M14.8 3.5v17M3.5 9.2h17M3.5 14.8h17"/>',
        spark: '<path d="M12 3.2l1.9 5 5.1.4-3.9 3.3 1.2 5L12 14.2l-4.3 2.7 1.2-5L5 8.6l5.1-.4z"/>',
        cam: '<path d="M4 8.5A2.5 2.5 0 0 1 6.5 6h1.6l1.4-2h5l1.4 2h1.6A2.5 2.5 0 0 1 20 8.5v8a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 16.5z"/><circle cx="12" cy="12.5" r="3.6"/>',
        link: '<path d="M10 14a4.2 4.2 0 0 0 6 0l3-3a4.2 4.2 0 0 0-6-6l-1 1"/><path d="M14 10a4.2 4.2 0 0 0-6 0l-3 3a4.2 4.2 0 0 0 6 6l1-1"/>',
        tag: '<rect x="3.5" y="3.5" width="17" height="17" rx="3"/><circle cx="12" cy="10" r="3"/><path d="M6.8 20.4a5.6 5.6 0 0 1 10.4 0"/>',
        close: '<path d="M6 6l12 12M18 6 6 18"/>',
        addp: '<circle cx="10" cy="8.2" r="3.6"/><path d="M3.8 19.5a6.3 6.3 0 0 1 12.4 0M18.5 7.5v6M15.5 10.5h6"/>',
        down: '<path d="m6.5 9.5 5.5 5.5 5.5-5.5"/>',
        refresh: '<path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3"/><path d="M19.8 4.6v4.2h-4.2"/>'
    };
    function fi(n) { return '<svg viewBox="0 0 24 24" class="ik-i" aria-hidden="true">' + (FI[n] || '') + '</svg>'; }
    function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
    function linkify(s) { return esc(s).replace(/https?:\/\/[^\s<]+[^\s<.,!?)\]'"]/g, function (u) { return '<a href="' + u + '" target="_blank" rel="noopener">' + u + '</a>'; }); }
    function clip(s, n) { s = String(s || ''); return s.length > n ? s.slice(0, n) + '…' : s; }
    function uid(p) { return (p || 'x') + Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
    function stamp() { return new Date().toISOString(); }
    function clone(o) { return JSON.parse(JSON.stringify(o)); }
    function when(at) {
        var s = (Date.now() - new Date(at)) / 1000;
        if (s < 60) return '방금 전'; if (s < 3600) return Math.floor(s / 60) + '분 전'; if (s < 86400) return Math.floor(s / 3600) + '시간 전';
        if (s < 7 * 86400) return Math.floor(s / 86400) + '일 전';
        var d = new Date(at), y = d.getFullYear() !== new Date().getFullYear();
        return (y ? d.getFullYear() + '년 ' : '') + (d.getMonth() + 1) + '월 ' + d.getDate() + '일';
    }
    function short(at) {
        var s = Math.max(0, (Date.now() - new Date(at)) / 1000);
        return s < 60 ? '방금' : s < 3600 ? Math.floor(s / 60) + '분' : s < 86400 ? Math.floor(s / 3600) + '시간' : s < 7 * 86400 ? Math.floor(s / 86400) + '일' : Math.floor(s / 604800) + '주';
    }
    function josa(w, a, b) {      // 받침 따라 조사: josa('민지', '이', '가')
        var c = String(w).charCodeAt(String(w).length - 1);
        return w + (c >= 0xac00 && c <= 0xd7a3 && (c - 0xac00) % 28 ? a : b);
    }

    // ------------------------------------------------------------ 저장 방법
    // 기본: 이 브라우저의 localStorage (사진까지 넣으면 5MB 안팎에서 꽉 참 → 실제 서비스는 서버 저장소로 바꾸기)
    function localStore(key) {
        key = key || 'insta-kit';
        return {
            load: function () { try { return Promise.resolve(JSON.parse(localStorage.getItem(key) || 'null')); } catch (e) { return Promise.resolve(null); } },
            save: function (d) { try { localStorage.setItem(key, JSON.stringify(d)); return Promise.resolve(); } catch (e) { return Promise.reject(e); } }
        };
    }
    function memoryStore(init) {
        var d = init ? clone(init) : null;
        return { load: function () { return Promise.resolve(d && clone(d)); }, save: function (x) { d = clone(x); return Promise.resolve(); } };
    }
    // 기본 사진 올리기: 긴 변 1080px JPEG 로 줄여서 data URL (서버가 있으면 uploadImage 옵션으로 바꾸기)
    function fileToDataURL(file, max) {
        max = max || 1080;
        return new Promise(function (ok, no) {
            var img = new Image(), url = URL.createObjectURL(file);
            img.onload = function () {
                var r = Math.min(1, max / Math.max(img.width, img.height)), c = document.createElement('canvas');
                c.width = Math.round(img.width * r); c.height = Math.round(img.height * r);
                c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
                URL.revokeObjectURL(url); ok(c.toDataURL('image/jpeg', 0.85));
            };
            img.onerror = function () { URL.revokeObjectURL(url); no(new Error('사진을 못 읽었어요')); };
            img.src = url;
        });
    }

    // ------------------------------------------------------------ 붙이기
    function mount(root, opt) {
        opt = Object.assign({
            me: 'me',                      // 지금 쓰는 사람의 계정 키 (영문 · 숫자 · _ - 만)
            accounts: {},                  // { 키: { name, handle, photo, bio, category, links, followers, following } }
            storage: localStore('insta-kit'),
            uploadImage: function (f) { return fileToDataURL(f); },   // (file) => Promise<이미지 주소>
            title: '피드',
            ai: {},                        // { onPost(post, kit), onComment(post, comment, kit), onAskPost(kit), askLabel, onFriendComment(post, comment, kit) }
            onMessage: null,               // (계정 키) => {}  있으면 남의 프로필에 '메시지' 버튼
            onChange: null,                // (data) => {}  저장할 때마다
            plugins: []                    // 예: [InstaFriends({ repo: '아이디/저장소' })]
        }, opt || {});
        var ME = opt.me, data = { posts: [], accounts: {}, actSeen: '' }, page = null, stack = [], more = {}, tap = 0,
            busy = 0, busyText = '', cmPid = null, reply = null, draft = '', PL = [];

        root.classList.add('ik');
        root.innerHTML = '<div class="ik-top"></div><div class="ik-list"></div><div class="ik-layer"></div>';
        var top = root.querySelector('.ik-top'), list = root.querySelector('.ik-list'), layer = root.querySelector('.ik-layer');

        // 플러그인에 물어보기: 처음으로 값을 돌려준 것
        function pl(name) {
            var a = Array.prototype.slice.call(arguments, 1);
            for (var i = 0; i < PL.length; i++) if (typeof PL[i][name] === 'function') { var v = PL[i][name].apply(null, a); if (v != null && v !== false) return v; }
            return null;
        }
        function plAll(name) {
            var a = Array.prototype.slice.call(arguments, 1), out = [];
            PL.forEach(function (p) { if (typeof p[name] === 'function') { var v = p[name].apply(null, a); if (Array.isArray(v)) out = out.concat(v); } });
            return out;
        }

        // ---------- 데이터
        function own(k) { return !/^f\./.test(k || ''); }
        function A(k) { return own(k) ? Object.assign({}, opt.accounts[k] || {}, data.accounts[k] || {}) : (pl('account', k) || {}); }
        function keys() { var o = {}; Object.keys(opt.accounts).concat(Object.keys(data.accounts)).forEach(function (k) { if (own(k)) o[k] = 1; }); o[ME] = 1; return Object.keys(o); }
        function name(k) { return A(k).name || A(k).handle || (own(k) ? k : '친구'); }
        function handle(k) { return A(k).handle || String(A(k).name || (own(k) ? k : 'friend')).replace(/\s+/g, '').toLowerCase(); }
        function initial(k) { var n = String(name(k)).trim() || '?'; return n.length >= 3 && /^[가-힣]+$/.test(n) ? n[1] : n[0]; }
        function av(k, cls) {
            var x = pl('avatar', k, cls); if (x) return x;
            var p = own(k) && A(k).photo;
            return p ? '<img class="ik-av ' + (cls || '') + '" src="' + esc(p) + '" alt="">' : '<span class="ik-av ik-av-l ' + (cls || '') + '">' + esc(initial(k)) + '</span>';
        }
        function ring(k, cls, seen) { return '<span class="ik-ring ' + (cls || '') + (seen ? ' seen' : '') + '" data-prof="' + esc(k) + '">' + av(k) + '</span>'; }
        // 화면에 보이는 게시물: 내 것(친구 반응 합침) + 친구 것 (플러그인)
        function all(every) {
            var out = data.posts.map(function (p) { var v = clone(p); PL.forEach(function (x) { if (x.mergeOwn) x.mergeOwn(v); }); return v; }).concat(plAll('posts', every));
            return out.sort(function (a, b) { return a.at < b.at ? -1 : a.at > b.at ? 1 : 0; });
        }
        function post(id) { return all(true).filter(function (p) { return p.id === id; })[0]; }
        function recent(k) { return all(true).some(function (p) { return p.by === k && Date.now() - new Date(p.at) < 864e5; }); }
        function links(k) {
            return String(A(k).links || '').split('\n').map(function (l) {
                l = l.trim(); var m = /(\S+\.[a-z]{2,}\S*)\s*$/i.exec(l); if (!m) return null;
                var u = m[1]; return { title: l.slice(0, m.index).trim(), url: /^https?:\/\//i.test(u) ? u : 'https://' + u, short: u.replace(/^https?:\/\//i, '').replace(/\/$/, '') };
            }).filter(Boolean).slice(0, 5);
        }
        function likes(p) { return (p.likes || []); }
        async function save(fn) {
            fn(data); render();
            try { await opt.storage.save(data); } catch (e) { toast('저장하지 못했어요' + (e && e.name === 'QuotaExceededError' ? ' (저장 공간이 꽉 찼어요)' : '')); }
            if (opt.onChange) try { opt.onChange(clone(data)); } catch (e) {}
            PL.forEach(function (x) { if (x.onSave) try { x.onSave(); } catch (e) {} });
        }
        // 게시물 하나 고치기: 내 게시물은 바로, 친구 게시물은 플러그인이 (내 반응 목록에)
        function edit(pid, fnOwn, fnAct) {
            var p = post(pid); if (!p) return Promise.resolve();
            if (p.fr) return pl('edit', p, fnAct) || Promise.resolve();
            return save(function (d) { d.posts.forEach(function (q) { if (q.id === pid) fnOwn(q); }); });
        }

        // ---------- 겉 (창 · 메뉴 · 알림)
        function toast(t, ms) {
            var el = document.createElement('div'); el.className = 'ik-toast'; el.textContent = t; layer.appendChild(el);
            setTimeout(function () { el.classList.add('out'); setTimeout(function () { el.remove(); }, 300); }, ms || 1800);
        }
        function sheet(title, html, cls) {
            closeSheet();
            var el = document.createElement('div'); el.className = 'ik-sheet ' + (cls || '');
            el.innerHTML = '<div class="ik-sheet-bg"></div><div class="ik-sheet-card"><header>' + esc(title) + '<button type="button" class="ik-x" aria-label="닫기">' + fi('close') + '</button></header><div class="ik-sheet-body">' + html + '</div></div>';
            layer.appendChild(el);
            el.querySelector('.ik-sheet-bg').onclick = el.querySelector('.ik-x').onclick = closeSheet;
            requestAnimationFrame(function () { el.classList.add('on'); });
            return el.querySelector('.ik-sheet-body');
        }
        function closeSheet() { var s = layer.querySelector('.ik-sheet'); if (s) s.remove(); cmPid = null; }
        function menu(anchor, items) {
            var old = layer.querySelector('.ik-menu'); if (old) old.remove();
            var r = anchor.getBoundingClientRect(), rr = root.getBoundingClientRect();
            var m = document.createElement('div'); m.className = 'ik-menu';
            m.innerHTML = items.map(function (it, i) { return '<button type="button" data-i="' + i + '"' + (it[2] ? ' class="bad"' : '') + '>' + esc(it[0]) + '</button>'; }).join('');
            layer.appendChild(m);
            var x = Math.min(Math.max(8, r.right - rr.left - m.offsetWidth), rr.width - m.offsetWidth - 8), y = r.bottom - rr.top + 4;
            if (y + m.offsetHeight > rr.height - 8) y = Math.max(8, r.top - rr.top - m.offsetHeight - 4);
            m.style.left = x + 'px'; m.style.top = y + 'px';
            var off = function (e) { if (!m.contains(e.target)) { m.remove(); document.removeEventListener('pointerdown', off, true); } };
            setTimeout(function () { document.addEventListener('pointerdown', off, true); });
            m.onclick = function (e) { var b = e.target.closest('[data-i]'); if (!b) return; m.remove(); document.removeEventListener('pointerdown', off, true); items[+b.dataset.i][1](); };
        }
        function ask(text, okLabel, bad, input) {          // 확인 · 글 고치기 창
            return new Promise(function (done) {
                var el = document.createElement('div'); el.className = 'ik-dlg';
                el.innerHTML = '<div class="ik-dlg-card"><p>' + esc(text) + '</p>' + (input != null ? '<textarea rows="4">' + esc(input) + '</textarea>' : '') +
                    '<div><button type="button" data-v="0">취소</button><button type="button" data-v="1" class="' + (bad ? 'bad' : 'pri') + '">' + esc(okLabel) + '</button></div></div>';
                layer.appendChild(el);
                el.onclick = function (e) {
                    var b = e.target.closest('[data-v]'); if (!b && e.target !== el) return;
                    var ta = el.querySelector('textarea'), v = b && b.dataset.v === '1';
                    el.remove(); done(input != null ? (v ? ta.value : null) : v);
                };
            });
        }
        function copy(t) { (navigator.clipboard ? navigator.clipboard.writeText(t) : Promise.reject()).then(function () { toast('복사했어요'); }, function () { toast('복사하지 못했어요'); }); }
        function grow(ta) { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, 110) + 'px'; }

        // ---------- AI · 바깥 연결
        async function hook(fn, label, args) {
            if (typeof fn !== 'function') return;
            busy++; busyText = label || ''; render(); refreshComments();
            try { await fn.apply(null, args.concat([api])); } catch (e) { toast('반응을 못 받았어요'); }
            busy = Math.max(0, busy - 1); render(); refreshComments();
        }

        // ---------- 화면
        function go(p) { stack.push(page); page = p; render(); list.scrollTop = 0; }
        function back() { page = stack.length ? stack.pop() : null; render(); }
        function busyLine() { return busy ? '<div class="ik-busy"><span class="ik-dots"><i></i><i></i><i></i></span>' + esc(busyText || '보는 중…') + '</div>' : ''; }
        function hb(id, ic, lb, dot) { return '<button type="button" class="ik-hb" data-top="' + id + '" aria-label="' + esc(lb) + '">' + fi(ic) + (dot ? '<i class="ik-dot"></i>' : '') + '</button>'; }
        function render() {
            if (page && page.p === 'post' && !post(page.id)) { page = null; stack = []; }
            var bk = '<button type="button" class="ik-hb" data-top="back" aria-label="뒤로">' + fi('back') + '</button>';
            if (!page) {
                top.innerHTML = '<b class="ik-logo">' + esc(opt.title) + '</b>' + hb('act', 'heart', '알림', actNew()) +
                    plAll('topButtons').map(function (b) { return hb('pl:' + b.id, b.icon, b.label, b.dot); }).join('') +
                    (opt.ai.onAskPost ? hb('ask', 'spark', opt.ai.askLabel || '게시물 올려 달라고 하기') : '') + hb('new', 'plus', '새 게시물');
                var ps = all().reverse();
                list.innerHTML = '<div class="ik-stories">' + [ME].concat(keys().filter(function (k) { return k !== ME; })).concat(plAll('storyKeys')).map(function (k) {
                    return '<button type="button" class="ik-story" data-prof="' + esc(k) + '">' + ring(k, 'big', !recent(k)) + (k === ME ? '<i class="ik-add" data-new="1">+</i><span>내 프로필</span>' : '<span>' + esc(handle(k)) + '</span>') + '</button>';
                }).join('') + '</div>' + busyLine() +
                    (ps.length ? ps.map(postHTML).join('') : empty('cam', '아직 게시물이 없어요', '오른쪽 위 ＋로 첫 게시물을 올려 보세요.'));
            } else if (page.p === 'prof') {
                var k = page.who, a = A(k), every = all(true), mine = every.filter(function (p) { return p.by === k; }).reverse(), ls = links(k);
                var tagged = every.filter(function (p) { return p.by !== k && (p.comments || []).some(function (c) { return c.by === k; }); }).reverse();
                var tab = page.tab || 'grid', show = tab === 'tag' ? tagged : mine, x = pl('profile', k) || {};
                var st = x.stats || (a.followers != null || a.following != null ? [a.followers, a.following] : null);
                top.innerHTML = bk + '<b class="ik-title">' + esc(handle(k)) + '</b>' + (own(k) ? hb('pmenu', 'more', '더 보기') : '<span class="ik-hb"></span>');
                list.innerHTML = '<div class="ik-prof"><div class="ik-prof-head">' + ring(k, 'huge', false) +
                    '<div class="ik-stats"><span><b>' + mine.length + '</b>게시물</span>' +
                    (st ? '<span><b>' + esc(st[0] == null ? 0 : st[0]) + '</b>팔로워</span><span><b>' + esc(st[1] == null ? 0 : st[1]) + '</b>팔로잉</span>' : '') + '</div></div>' +
                    '<b class="ik-name">' + esc(name(k)) + '</b>' + (a.category ? '<p class="ik-cat">' + esc(a.category) + '</p>' : '') + (a.bio ? '<p class="ik-bio">' + esc(a.bio) + '</p>' : '') +
                    (x.by || '') +
                    (ls.length ? '<button type="button" class="ik-link" data-links="' + esc(k) + '">' + fi('link') + '<span><b>' + esc(ls[0].short) + '</b>' + (ls.length > 1 ? ' 외 링크 ' + (ls.length - 1) + '개' : '') + '</span></button>' : '') +
                    '<div class="ik-btns">' + (x.buttons || (k === ME ? '<button type="button" data-edit="' + esc(k) + '">프로필 편집</button><button type="button" data-share="' + esc(k) + '">프로필 공유</button>'
                        : '<button type="button" data-edit="' + esc(k) + '">프로필 편집</button>' + (opt.onMessage ? '<button type="button" data-dm="' + esc(k) + '">메시지</button>' : '<button type="button" data-share="' + esc(k) + '">프로필 공유</button>'))) + '</div></div>' +
                    (x.extra || '') +
                    '<div class="ik-tabs"><button type="button" data-ptab="grid" class="' + (tab === 'grid' ? 'on' : '') + '" aria-label="게시물">' + fi('grid') + '</button><button type="button" data-ptab="tag" class="' + (tab === 'tag' ? 'on' : '') + '" aria-label="댓글 단 게시물">' + fi('tag') + '</button></div>' +
                    (show.length ? '<div class="ik-grid">' + show.map(tile).join('') + '</div>' : empty(tab === 'tag' ? 'tag' : 'cam', tab === 'tag' ? '댓글 단 게시물 없음' : '게시물 없음', ''));
            } else if (page.p === 'act') {
                top.innerHTML = bk + '<b class="ik-title">알림</b><span class="ik-hb"></span>';
                list.innerHTML = actHTML();
                var e0 = events()[0]; if (e0 && e0.at > (data.actSeen || '')) { data.actSeen = e0.at; opt.storage.save(data).catch(function () {}); }
            } else {
                top.innerHTML = bk + '<b class="ik-title">게시물</b><span class="ik-hb"></span>';
                list.innerHTML = postHTML(post(page.id));
            }
            PL.forEach(function (x) { if (x.afterRender) try { x.afterRender(root); } catch (e) {} });
        }
        function empty(ic, b, s) { return '<div class="ik-empty"><span class="ik-empty-ic">' + fi(ic) + '</span><b>' + esc(b) + '</b>' + (s ? '<small>' + esc(s) + '</small>' : '') + '</div>'; }
        function imgHTML(p) { return p.fr ? (pl('img', p) || '') : '<img src="' + esc(p.img) + '" alt="">'; }
        function hasImg(p) { return !!(p.img || p.fimg); }
        function tile(p) {
            var inner = hasImg(p) ? imgHTML(p) : '<span class="ik-tile-tx">' + esc(clip(p.text || p.photo, 80)) + '</span>';
            return '<button type="button" class="ik-tile" data-post="' + esc(p.id) + '">' + inner + ((p.comments || []).length ? '<i>' + fi('comment') + p.comments.length + '</i>' : '') + '</button>';
        }
        function postHTML(p) {
            var lk = likes(p), on = lk.indexOf(ME) >= 0, cm = p.comments || [];
            var media = hasImg(p) ? '<div class="ik-pic" data-like="' + esc(p.id) + '">' + imgHTML(p) + '</div>' : '<div class="ik-txt" data-like="' + esc(p.id) + '"><p>' + esc(p.text || p.photo) + '</p></div>';
            var who = '';
            if (lk.length) {
                var first = on && lk.length > 1 ? lk.filter(function (x) { return x !== ME; })[0] : lk[0];
                who = '<p class="ik-likes"><span class="ik-lkav">' + lk.slice(0, 3).map(function (k) { return av(k, 'xs'); }).join('') + '</span><span><b data-prof="' + esc(first) + '">' + esc(handle(first)) + '</b>님' + (lk.length > 1 ? ' 외 <b>' + (lk.length - 1) + '명</b>이' : '이') + ' 좋아합니다</span></p>';
            }
            var cap = '';
            if (p.text && hasImg(p)) {
                var long = p.text.length > 90 || (p.text.match(/\n/g) || []).length > 1, open = more[p.id];
                cap = '<p class="ik-cap' + (long && !open ? ' cut' : '') + '"><b data-prof="' + esc(p.by) + '">' + esc(handle(p.by)) + '</b> ' + linkify(p.text) + '</p>' + (long && !open ? '<button type="button" class="ik-moretx" data-moretx="' + esc(p.id) + '">더 보기</button>' : '');
            }
            return '<article class="ik-post">' +
                '<header>' + ring(p.by, 'sm', true) + '<b data-prof="' + esc(p.by) + '">' + esc(handle(p.by)) + '</b><button type="button" class="ik-more" data-more="' + esc(p.id) + '" aria-label="더 보기">' + fi('more') + '</button></header>' + media +
                '<div class="ik-act"><button type="button" class="ik-heart' + (on ? ' on' : '') + '" data-heart="' + esc(p.id) + '" aria-label="좋아요">' + fi('heart') + (lk.length ? '<span>' + lk.length + '</span>' : '') + '</button>' +
                '<button type="button" data-cm="' + esc(p.id) + '" aria-label="댓글">' + fi('comment') + (cm.length ? '<span>' + cm.length + '</span>' : '') + '</button>' +
                '<button type="button" data-sendp="' + esc(p.id) + '" aria-label="공유">' + fi('send') + '</button>' +
                '<button type="button" class="ik-save' + ((p.saved || []).indexOf(ME) >= 0 ? ' on' : '') + '" data-save="' + esc(p.id) + '" aria-label="저장">' + fi('save') + '</button></div>' +
                who + cap + (cm.length > 2 ? '<button type="button" class="ik-allc" data-cm="' + esc(p.id) + '">댓글 ' + cm.length + '개 모두 보기</button>' : '') +
                cm.slice(-2).map(function (c) { return '<p class="ik-cprev"><b data-prof="' + esc(c.by) + '">' + esc(handle(c.by)) + '</b> ' + esc(c.text) + '</p>'; }).join('') +
                '<button type="button" class="ik-addc" data-cm="' + esc(p.id) + '">' + av(ME, 'xs') + '<span>댓글 달기…</span></button><p class="ik-time">' + when(p.at) + '</p></article>';
        }

        // ---------- 댓글 창
        function refreshComments() { if (cmPid && layer.querySelector('.ik-sheet')) comments(cmPid, true); }
        function comments(pid, keep) {
            var p = post(pid); if (!p) return;
            var ta0 = layer.querySelector('#ikCmIn'); if (keep && ta0) draft = ta0.value;
            var cm = p.comments || [], byId = {};
            cm.forEach(function (c) { byId[c.id] = c; });
            var rootOf = function (c) { var n = 0; while (c.to && byId[c.to] && n++ < 50) c = byId[c.to]; return c; };     // 답글의 답글도 맨 위 댓글 밑에
            var canDel = function (c) { return own(c.by) && (c.by === ME || p.by === ME || !p.fr); };
            var one = function (c, sub) {
                return '<div class="ik-c' + (sub ? ' sub' : '') + '" data-cid="' + esc(c.id) + '">' + av(c.by, 'sm') + '<div class="ik-c-b"><p class="ik-c-h"><b data-prof="' + esc(c.by) + '">' + esc(handle(c.by)) + '</b><span>' + when(c.at) + '</span></p>' +
                    '<p class="ik-c-t">' + (sub && c.to && byId[c.to] && byId[c.to].by !== c.by ? '<em>@' + esc(handle(byId[c.to].by)) + '</em> ' : '') + esc(c.text) + '</p>' +
                    '<button type="button" data-rep="' + esc(c.id) + '">답글 달기</button>' + (canDel(c) ? '<button type="button" data-cdel="' + esc(c.id) + '">삭제</button>' : '') + '</div></div>';
            };
            var rows = [];
            if (p.text && hasImg(p)) rows.push('<div class="ik-c cap">' + av(p.by, 'sm') + '<div class="ik-c-b"><p class="ik-c-h"><b>' + esc(handle(p.by)) + '</b><span>' + when(p.at) + '</span></p><p class="ik-c-t">' + linkify(p.text) + '</p></div></div>');
            cm.filter(function (c) { return rootOf(c) === c; }).forEach(function (c) {
                rows.push(one(c)); cm.forEach(function (k) { if (k !== c && rootOf(k) === c) rows.push(one(k, true)); });
            });
            var rep = reply && byId[reply];
            var html = '<div class="ik-cl">' + (rows.length ? rows.join('') : '<p class="ik-none"><b>아직 댓글이 없습니다</b>대화를 시작하세요.</p>') +
                (busy ? '<div class="ik-c typing"><span class="ik-dots"><i></i><i></i><i></i></span></div>' : '') + '</div>' +
                (rep ? '<div class="ik-to">' + esc(handle(rep.by)) + '님에게 남기는 답글<button type="button" data-unrep="1" aria-label="취소">✕</button></div>' : '') +
                '<div class="ik-cin">' + av(ME, 'sm') + '<textarea id="ikCmIn" rows="1" placeholder="' + esc(rep ? handle(rep.by) + '님에게 답글 남기기…' : handle(p.by) + '님에게 댓글 추가…') + '">' + esc(draft) + '</textarea><button type="button" data-cgo="1">게시</button></div>';
            var body = keep && layer.querySelector('.ik-sheet .ik-sheet-body');
            if (body) body.innerHTML = html; else body = sheet('댓글', html, 'tall');
            cmPid = pid;
            PL.forEach(function (x) { if (x.afterRender) try { x.afterRender(body); } catch (e) {} });
            var l = body.querySelector('.ik-cl'); l.scrollTop = l.scrollHeight;
            var ta = body.querySelector('#ikCmIn');
            ta.oninput = function () { grow(ta); draft = ta.value; };
            ta.onkeydown = function (e) { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); addMyComment(pid, ta.value); } };
            body.onclick = function (e) {
                var b;
                if (e.target.closest('[data-cgo]')) return addMyComment(pid, ta.value);
                if (e.target.closest('[data-unrep]')) { reply = null; return comments(pid, true); }
                if ((b = e.target.closest('[data-rep]'))) { reply = b.dataset.rep; comments(pid, true); return body.querySelector('#ikCmIn').focus(); }
                if ((b = e.target.closest('[data-cdel]'))) {
                    var id = b.dataset.cdel, drop = function (l) { return (l || []).filter(function (z) { return z.id !== id && z.to !== id; }); };
                    return edit(pid, function (q) { q.comments = drop(q.comments); }, function (a) { a.comments = drop(a.comments); }).then(refreshComments);
                }
                if ((b = e.target.closest('[data-prof]'))) { closeSheet(); go({ p: 'prof', who: b.dataset.prof }); }
            };
            if (!keep) setTimeout(function () { ta.focus(); }, 250);
        }
        function addMyComment(pid, v) {
            v = String(v || '').trim(); if (!v) return;
            var c = { id: uid('c'), by: ME, text: v.slice(0, 500), at: stamp() };
            if (reply) c.to = reply;
            reply = null; draft = '';
            var ta = layer.querySelector('#ikCmIn'); if (ta) { ta.value = ''; ta.style.height = ''; }
            api.addComment(pid, c).then(function () { hook(opt.ai.onComment, '보는 중…', [clone(post(pid)), clone(c)]); });
        }

        // ---------- 새 게시물 · 프로필 편집
        function newPost() {
            var file = null, body = sheet('새 게시물', '<div class="ik-new"><div class="ik-newcap">' + av(ME, 'sm') + '<textarea rows="3" maxlength="2200" placeholder="문구를 작성하세요…"></textarea></div>' +
                '<button type="button" class="ik-pick">' + fi('cam') + '<span>사진 고르기 (없어도 돼요)</span></button><input type="file" accept="image/*" hidden><button type="button" class="ik-pri">공유</button></div>', 'tall');
            var pick = body.querySelector('.ik-pick'), inp = body.querySelector('input'), go1 = body.querySelector('.ik-pri');
            pick.onclick = function () { inp.click(); };
            inp.onchange = function () { file = inp.files[0] || null; if (file) { pick.innerHTML = '<img src="' + URL.createObjectURL(file) + '" alt="">'; pick.classList.add('has'); } };
            go1.onclick = async function () {
                var cap = body.querySelector('textarea').value.trim(); if (!cap && !file) return toast('사진이나 글을 넣어 주세요');
                go1.disabled = true; go1.textContent = file ? '사진 올리는 중…' : '올리는 중…';
                var p = { id: uid('p'), by: ME, at: stamp(), text: cap.slice(0, 2200), likes: [], comments: [] };
                if (file) { try { p.img = await opt.uploadImage(file); } catch (e) { go1.disabled = false; go1.textContent = '공유'; return toast('사진을 올리지 못했어요'); } }
                closeSheet(); page = null; stack = [];
                await save(function (d) { d.posts.push(p); });
                list.scrollTop = 0;
                hook(opt.ai.onPost, '보는 중…', [clone(p)]);
            };
        }
        function editProfile(k) {
            if (!own(k)) return;
            var a = A(k), photo = a.photo || '', file = null;
            var f = function (id, label, v, ph, area) {
                return '<label class="ik-row"><span>' + label + '</span>' + (area ? '<textarea data-f="' + id + '" rows="3" maxlength="' + (id === 'links' ? 400 : 150) + '" placeholder="' + esc(ph) + '">' + esc(v || '') + '</textarea>'
                    : '<input data-f="' + id + '" value="' + esc(v || '') + '" placeholder="' + esc(ph) + '" maxlength="40">') + '</label>';
            };
            var body = sheet('프로필 편집', '<div class="ik-edit"><div class="ik-edit-av"><span class="ik-avbox">' + av(k, 'huge') + '</span><button type="button" data-av="1">사진 수정</button>' +
                '<button type="button" data-avclr="1" class="sub">기본 사진으로</button><input type="file" accept="image/*" hidden></div>' +
                f('name', '이름', a.name, name(k)) + f('handle', '사용자 이름', a.handle, handle(k)) + f('bio', '소개', a.bio, '소개를 써 보세요', true) +
                f('category', '카테고리', a.category, '예: 사진가 · 대학생') + f('links', '링크 (한 줄에 하나: 이름 주소)', a.links, '블로그 blog.example.com', true) +
                '<button type="button" class="ik-pri" data-done="1">완료</button></div>', 'tall');
            var inp = body.querySelector('input[type=file]');
            body.onclick = async function (e) {
                if (e.target.closest('[data-av]')) return inp.click();
                if (e.target.closest('[data-avclr]')) { photo = ''; file = null; body.querySelector('.ik-avbox').innerHTML = '<span class="ik-av ik-av-l huge">' + esc(initial(k)) + '</span>'; return; }
                var b = e.target.closest('[data-done]'); if (!b) return;
                b.disabled = true;
                if (file) { try { photo = await opt.uploadImage(file); } catch (x) { b.disabled = false; return toast('사진을 올리지 못했어요'); } }
                var v = { photo: photo };
                body.querySelectorAll('[data-f]').forEach(function (x) { v[x.dataset.f] = x.value.trim(); });
                v.handle = v.handle.replace(/\s+/g, '');
                closeSheet();
                save(function (d) { d.accounts[k] = Object.assign({}, d.accounts[k] || {}, v); });
                toast('프로필을 바꿨어요');
            };
            inp.onchange = function () { file = inp.files[0] || null; if (file) body.querySelector('.ik-avbox').innerHTML = '<img class="ik-av huge" src="' + URL.createObjectURL(file) + '" alt="">'; };
        }

        // ---------- 알림 (남이 내 게시물에 좋아요 · 댓글, 내 댓글에 답글, + 플러그인: 팔로우 · 요청)
        function events() {
            var out = [];
            all(true).forEach(function (p) {
                var mine = p.by === ME, myC = {};
                (p.comments || []).forEach(function (c) { if (c.by === ME) myC[c.id] = 1; });
                if (mine) Object.keys(p.likeAt || {}).forEach(function (k) { if (k !== ME) out.push({ t: 'like', p: p, who: k, at: p.likeAt[k] }); });
                (p.comments || []).forEach(function (c) {
                    if (c.by === ME) return;
                    if (c.to && myC[c.to]) out.push({ t: 'reply', p: p, who: c.by, at: c.at, text: c.text });
                    else if (mine) out.push({ t: 'cm', p: p, who: c.by, at: c.at, text: c.text });
                });
            });
            return out.concat(plAll('events')).filter(function (e) { return e.at; }).sort(function (a, b) { return a.at < b.at ? 1 : -1; });
        }
        function actNew() { var e = events()[0]; return !!(e && e.at > (data.actSeen || '')); }
        function actHTML() {
            var ev = events(), seen = data.actSeen || '', now = Date.now();
            if (!ev.length) return empty('heart', '아직 알림이 없어요', '누가 내 게시물에 좋아요나 댓글을 남기면 여기 보여요.');
            var groups = [['오늘', []], ['이번 주', []], ['이전 활동', []]];
            ev.slice(0, 80).forEach(function (e) { var d = (now - new Date(e.at)) / 864e5; groups[d < 1 ? 0 : d < 7 ? 1 : 2][1].push(e); });
            return '<div class="ik-act-l">' + groups.filter(function (g) { return g[1].length; }).map(function (g) {
                return '<h3>' + g[0] + '</h3>' + g[1].map(function (e) {
                    var th = e.p ? '<span class="ik-ath">' + (hasImg(e.p) ? imgHTML(e.p) : '<span>' + esc(clip(e.p.text || e.p.photo, 24)) + '</span>') + '</span>' : (e.right || '');
                    var txt = e.msg || (e.t === 'like' ? '님이 회원님의 게시물을 좋아합니다.' : e.t === 'reply' ? '님이 회원님의 댓글에 답글을 남겼어요: ' + clip(e.text, 60) : '님이 댓글을 남겼어요: ' + clip(e.text, 60));
                    var face = e.who ? '<span class="ik-aav" data-prof="' + esc(e.who) + '">' + av(e.who) + '</span>' : '<span class="ik-aav"><span class="ik-av ik-av-l">' + esc(String(e.whoName || '?').slice(0, 1).toUpperCase()) + '</span></span>';
                    return '<div class="ik-arow' + (e.at > seen ? ' new' : '') + '"' + (e.p ? ' data-post="' + esc(e.p.id) + '"' : e.who ? ' data-prof="' + esc(e.who) + '"' : '') + '>' + face +
                        '<p><b>' + esc(e.who ? handle(e.who) : e.whoName || '') + '</b>' + esc(txt) + ' <span>' + short(e.at) + '</span></p>' + th + '</div>';
                }).join('');
            }).join('') + '</div>';
        }

        // ---------- 누르기
        top.addEventListener('click', function (e) {
            var b = e.target.closest('[data-top]'); if (!b) return;
            var t = b.dataset.top;
            if (t.indexOf('pl:') === 0) return pl('onTop', t.slice(3), b);
            if (t === 'back') return back();
            if (t === 'act') return go({ p: 'act' });
            if (t === 'new') return newPost();
            if (t === 'ask') return hook(opt.ai.onAskPost, '게시물 올리는 중…', []);
            if (t === 'pmenu') {
                var k = page.who;
                menu(b, [['프로필 편집', function () { editProfile(k); }], ['프로필 정보 복사', function () { copy(name(k) + ' (@' + handle(k) + ')' + (A(k).bio ? '\n' + A(k).bio : '')); }]]);
            }
        });
        list.addEventListener('click', function (e) {
            var t = e.target, x;
            if (pl('onClick', t, e)) return;
            if ((x = t.closest('[data-new]'))) { e.stopPropagation(); return newPost(); }
            if ((x = t.closest('[data-heart]'))) { var p = post(x.dataset.heart); if (p) api.like(p.id, ME, likes(p).indexOf(ME) < 0); return; }
            if ((x = t.closest('[data-like]'))) {               // 사진 두 번 누르면 좋아요
                if (Date.now() - tap < 350) {
                    tap = 0; var q = post(x.dataset.like); if (q && likes(q).indexOf(ME) < 0) api.like(q.id, ME, true);
                    var pic = list.querySelector('[data-like="' + x.dataset.like + '"]'); if (pic) pic.insertAdjacentHTML('beforeend', '<i class="ik-pop">' + fi('heart') + '</i>');
                    return;
                }
                tap = Date.now(); return;
            }
            if ((x = t.closest('[data-cm]'))) { reply = null; return comments(x.dataset.cm); }
            if ((x = t.closest('[data-save]'))) {
                return edit(x.dataset.save, function (y) { var s = (y.saved || []).filter(function (k) { return k !== ME; }); if (s.length === (y.saved || []).length) s.push(ME); y.saved = s; },
                    function (a) { a.saved = !a.saved; });
            }
            if ((x = t.closest('[data-sendp]'))) { var pp = post(x.dataset.sendp); if (pp) { if (navigator.share) navigator.share({ text: pp.text || '' }).catch(function () {}); else copy(pp.text || ''); } return; }
            if ((x = t.closest('[data-moretx]'))) { more[x.dataset.moretx] = 1; return render(); }
            if ((x = t.closest('[data-prof]'))) { var k = x.dataset.prof; if (!page || page.p !== 'prof' || page.who !== k) go({ p: 'prof', who: k }); return; }
            if ((x = t.closest('[data-post]'))) return go({ p: 'post', id: x.dataset.post });
            if ((x = t.closest('[data-edit]'))) return editProfile(x.dataset.edit);
            if ((x = t.closest('[data-ptab]'))) { page.tab = x.dataset.ptab; return render(); }
            if ((x = t.closest('[data-dm]'))) return opt.onMessage && opt.onMessage(x.dataset.dm);
            if ((x = t.closest('[data-share]'))) { var k2 = x.dataset.share, tx = name(k2) + ' (@' + handle(k2) + ')' + (A(k2).bio ? '\n' + A(k2).bio : ''); if (navigator.share) navigator.share({ text: tx }).catch(function () {}); else copy(tx); return; }
            if ((x = t.closest('[data-links]'))) {
                sheet('링크', '<div class="ik-ll">' + links(x.dataset.links).map(function (l) {
                    return '<a href="' + esc(l.url) + '" target="_blank" rel="noopener"><span class="ik-lic">' + fi('link') + '</span><span><b>' + esc(l.title || l.short) + '</b>' + (l.title ? '<small>' + esc(l.short) + '</small>' : '') + '</span></a>';
                }).join('') + '</div>');
                return;
            }
            if ((x = t.closest('[data-more]'))) {
                var pid = x.dataset.more, po = post(pid); if (!po) return;
                var it = [];
                if (po.text) it.push(['글 복사', function () { copy(po.text); }]);
                if (!po.fr && own(po.by)) {
                    if (po.by === ME) it.push(['수정', function () { ask('글 수정', '완료', false, po.text || '').then(function (v) { if (v != null) save(function (d) { d.posts.forEach(function (y) { if (y.id === pid) y.text = v.trim().slice(0, 2200); }); }); }); }]);
                    it.push(['삭제', function () {
                        ask('게시물을 삭제할까요? 댓글도 같이 지워져요.', '삭제', true).then(function (ok) {
                            if (!ok) return; if (page && page.p === 'post' && page.id === pid) back();
                            save(function (d) { d.posts = d.posts.filter(function (y) { return y.id !== pid; }); });
                        });
                    }, true]);
                }
                if (it.length) menu(x, it);
            }
        });

        // ---------- 바깥에서 쓰는 함수 (AI 반응 · 다른 기능과 연결)
        var api = {
            data: function () { return clone(data); },
            posts: function () { return clone(all(true)); },       // 친구 게시물까지
            post: function (id) { var p = post(id); return p && clone(p); },
            account: function (k) { return A(k); },
            me: function () { return ME; },
            render: render,
            toast: toast,
            setAccount: function (k, v) { return save(function (d) { d.accounts[k] = Object.assign({}, d.accounts[k] || {}, v); }); },
            addPost: function (p) {          // { by, text, img }  → 만든 게시물
                var n = { id: p.id || uid('p'), by: p.by, at: p.at || stamp(), text: String(p.text || '').slice(0, 2200), likes: [], comments: [] };
                if (p.img) n.img = p.img;
                return save(function (d) { d.posts.push(n); }).then(function () { return n; });
            },
            addComment: function (pid, c) {  // { by, text, to? }  to = 답글 달 댓글 id. 친구 게시물이면 내 반응 목록으로
                var n = { id: c.id || uid('c'), by: c.by, text: String(c.text || '').slice(0, 500), at: c.at || stamp() };
                if (c.to) n.to = c.to;
                var push = function (l) { l = l || []; if (!l.some(function (x) { return x.id === n.id; })) l.push(n); return l; };
                return edit(pid, function (q) { q.comments = push(q.comments); }, function (a) { a.comments = push(a.comments); }).then(function () { refreshComments(); return n; });
            },
            like: function (pid, by, on) {
                on = on !== false;
                return edit(pid, function (p) {
                    p.likes = (p.likes || []).filter(function (k) { return k !== by; }); p.likeAt = p.likeAt || {};
                    if (on) { p.likes.push(by); p.likeAt[by] = stamp(); } else delete p.likeAt[by];
                }, function (a) { a.likes = (a.likes || []).filter(function (k) { return k !== by; }); if (on) a.likes.push(by); });
            },
            removePost: function (pid) { return save(function (d) { d.posts = d.posts.filter(function (y) { return y.id !== pid; }); }); },
            setBusy: function (on, text) { busy = on ? 1 : 0; busyText = text || ''; render(); refreshComments(); },
            open: function (p) { page = null; stack = []; if (p) go(p); else render(); },   // open({p:'prof', who:'me'}) · open({p:'post', id}) · open({p:'act'})
            reload: function () { return opt.storage.load().then(function (d) { setData(d); render(); }); }
        };
        function setData(d) {
            data = d && typeof d === 'object' ? d : {};
            data.posts = Array.isArray(data.posts) ? data.posts : [];
            data.accounts = data.accounts && typeof data.accounts === 'object' ? data.accounts : {};
        }
        // 플러그인이 쓰는 안쪽 함수들
        var host = {
            api: api, opt: opt, me: ME, data: function () { return data; }, save: save, render: render, go: go, back: back,
            sheet: sheet, closeSheet: closeSheet, toast: toast, menu: menu, ask: ask, copy: copy, hook: hook, refreshComments: refreshComments,
            esc: esc, fi: fi, av: av, name: name, handle: handle, ownKeys: keys, own: own, posts: function () { return data.posts; },
            stamp: stamp, uid: uid, clone: clone, josa: josa, root: root, page: function () { return page; }
        };
        setData(null);
        PL = (opt.plugins || []).map(function (f) { return typeof f === 'function' ? f(host) || {} : f || {}; });
        render();
        api.ready = opt.storage.load().then(function (d) {
            setData(d); render();
            PL.forEach(function (x) { if (x.onReady) try { x.onReady(); } catch (e) {} });
            return api;
        }).catch(function () { render(); return api; });
        return api;
    }

    global.InstaKit = { mount: mount, localStore: localStore, memoryStore: memoryStore, fileToDataURL: fileToDataURL, josa: josa };
})(typeof window !== 'undefined' ? window : this);

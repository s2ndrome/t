/*!
 * insta-friends — insta-kit 에 끼우는 "친구 코드" 기능 (이 파일 하나)
 * 코드를 주고받은 사람끼리 서로의 피드를 보고, 좋아요 · 댓글을 주고받아요. t · cotalk 과 같은 형식이라 서로 친구가 돼요.
 *
 *   <script src="insta-kit.js"></script>
 *   <script src="insta-friends.js"></script>
 *   InstaKit.mount(el, { ..., plugins: [InstaFriends({ repo: '아이디/저장소' })] });
 *
 * 필요한 것: 공개(public) GitHub 저장소 하나 + 그 저장소에 쓸 수 있는 내 GitHub 토큰.
 *   토큰은 코드에 넣지 않아요. 피드 → 친구 버튼 → 'GitHub 연결'에 넣으면 이 기기(localStorage)에만 저장돼요.
 *   내 공유 파일(data/share/feed.enc)은 '공유 열쇠'로 잠겨서, 내 친구 코드를 받은 사람만 열 수 있어요.
 */
(function (global) {
    'use strict';
    var SHARE = 'data/share/feed.enc', IMGDIR = 'data/share/img', ENC = 'ENC1.', API = 'https://api.github.com/repos/';
    var te = new TextEncoder(), td = new TextDecoder();

    // ------------------------------------------------------------ base64 · 잠그기 (AES-256-GCM, 'ENC1.' + base64(iv 12 + 암호문))
    function b64(u8) { var s = ''; for (var i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); }
    function unb64(s) {
        s = String(s).replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/'); s += '='.repeat((4 - s.length % 4) % 4);
        var bin = atob(s), u = new Uint8Array(bin.length); for (var i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u;
    }
    function newKey() { return b64(crypto.getRandomValues(new Uint8Array(32))); }
    function newId() { return Array.from(crypto.getRandomValues(new Uint8Array(6)), function (b) { return b.toString(16).padStart(2, '0'); }).join(''); }
    var keys = {};
    function aes(k) {
        if (keys[k]) return keys[k];
        var raw = unb64(k); if (raw.length !== 32) return Promise.reject(new Error('친구 코드가 이상해요'));
        return (keys[k] = crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']));
    }
    async function seal(k, bytes) {
        var iv = crypto.getRandomValues(new Uint8Array(12)), ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv }, await aes(k), bytes));
        var out = new Uint8Array(12 + ct.length); out.set(iv, 0); out.set(ct, 12); return ENC + b64(out);
    }
    async function unseal(k, text) {
        var raw = unb64(String(text).trim().slice(ENC.length));
        return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: raw.subarray(0, 12) }, await aes(k), raw.subarray(12)));
    }
    function hash(s) { var h = 2166136261; for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); }

    // ------------------------------------------------------------ 친구 코드: 'FEED1.' + base64url({ r: 저장소, b: 브랜치, k: 공유 열쇠 })
    function codeOf(r, b, k) { return 'FEED1.' + btoa(JSON.stringify({ r: r, b: b, k: k })).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
    function codeRead(t) {
        var m = /FEED1\.([A-Za-z0-9_-]+)/.exec(String(t || '')); if (!m) return null;
        try { var j = JSON.parse(td.decode(unb64(m[1]))); if (j && /^[\w.-]+\/[\w.-]+$/.test(j.r) && unb64(j.k).length === 32) return { r: j.r, b: String(j.b || 'main'), k: j.k }; } catch (e) {}
        return null;
    }
    function siteOf(r) { var p = String(r).split('/'), o = p[0].toLowerCase(); return 'https://' + o + '.github.io/' + (p[1].toLowerCase() === o + '.github.io' ? '' : p[1] + '/'); }
    function fParse(k) { var m = /^f\.([a-z0-9]+)\.([a-z0-9_-]+)$/i.exec(k || ''); return m ? { id: m[1], a: m[2] } : null; }

    function InstaFriends(o) {
        o = Object.assign({ repo: '', branch: 'main', site: '', poll: 60000 }, o || {});
        return function (H) {
            var REPO = o.repo, BR = o.branch, ME = H.me, esc = H.esc;
            var TK = 'insta-friends:token:' + REPO, SITE = o.site || (location.origin + location.pathname);
            var friendData = {}, fidRepo = {}, loading = false, loadedAt = 0, imgs = {}, shareT = null, shareLast = '', shareBusy = false, shareAgain = false, have = null;
            injectCSS();

            // ---------- 저장 (insta-kit 데이터 안 ff 에)
            function F() { var d = H.data(); d.ff = d.ff || {}; var f = d.ff; f.share = f.share || {}; f.list = f.list || []; f.reqs = f.reqs || []; f.acts = f.acts || []; f.seen = f.seen || {}; return f; }
            function setF(fn) { return H.save(function (d) { d.ff = d.ff || {}; fn(F()); }); }
            function token() { try { return localStorage.getItem(TK) || ''; } catch (e) { return ''; } }
            function setToken(v) { try { if (v) localStorage.setItem(TK, v); else localStorage.removeItem(TK); } catch (e) {} }

            // ---------- GitHub
            async function gh(path, init) {
                init = init || {};
                var r = await fetch(API + REPO + path, Object.assign({}, init, { cache: 'no-store', headers: Object.assign({ Authorization: 'Bearer ' + token(), Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' }, init.headers || {}) }));
                if (!r.ok && !init.raw) { var e = new Error('GitHub ' + r.status); e.status = r.status; throw e; }
                return init.raw ? r : r.status === 204 ? null : r.json();
            }
            function enc(p) { return p.split('/').map(encodeURIComponent).join('/'); }
            async function shaOf(p) { var r = await gh('/contents/' + enc(p) + '?ref=' + BR + '&t=' + Date.now(), { raw: true }); if (!r.ok) return null; var j = await r.json(); return j && j.sha; }
            async function putFile(p, text) {
                for (var i = 0; i < 3; i++) {
                    var sha = null; try { sha = await shaOf(p); } catch (e) {}
                    try { return await gh('/contents/' + enc(p), { method: 'PUT', body: JSON.stringify(Object.assign({ message: 'update', content: btoa(text), branch: BR }, sha ? { sha: sha } : {})) }); }
                    catch (e) { if (e.status !== 409 && e.status !== 422) throw e; }
                }
            }
            async function listDir(p) { var r = await gh('/contents/' + enc(p) + '?ref=' + BR + '&t=' + Date.now(), { raw: true }); if (!r.ok) return []; var j = await r.json(); return Array.isArray(j) ? j.map(function (x) { return x.name; }) : []; }
            async function readOther(repo, branch, p) {       // 친구 저장소(공개)의 파일: 내 토큰으로 → 안 되면 raw 주소
                try {
                    if (token()) {
                        var r = await fetch(API + repo + '/contents/' + enc(p) + '?ref=' + encodeURIComponent(branch) + '&t=' + Date.now(), { cache: 'no-store', headers: { Authorization: 'Bearer ' + token(), Accept: 'application/vnd.github.raw' } });
                        if (r.ok) return await r.text(); if (r.status === 404) return null;
                    }
                } catch (e) {}
                try { var r2 = await fetch('https://raw.githubusercontent.com/' + repo + '/' + branch + '/' + enc(p) + '?t=' + Date.now(), { cache: 'no-store' }); if (r2.ok) return await r2.text(); } catch (e) {}
                return null;
            }

            // ---------- 친구 · 팔로우
            function myId() { return F().share.id || ''; }
            function friendOf(fid) { return F().list.filter(function (f) { return f.id === fid || (fidRepo[fid] && f.r === fidRepo[fid]); })[0]; }
            function fOn(fid, a) {       // 친구 본인은 추가하면 팔로우, 친구의 다른 계정(캐릭터)은 따로 눌러야
                var fr = friendOf(fid); if (!fr) return false;
                return a === 'me' ? (fr.off || []).indexOf('me') < 0 : (fr.on || []).indexOf(a) >= 0;
            }
            function fIn(fid, myK) { var d = friendData[fid], x = myId() && d && (d.following || []).filter(function (y) { return y.id === myId(); })[0]; return !!(x && (x.off || []).indexOf(myK) < 0); }
            function followsMe(fid) { var d = friendData[fid]; return !!(myId() && d && (d.following || []).some(function (x) { return x.id === myId(); })); }
            function mainAcc(fid) { var a = (friendData[fid] || {}).accounts || {}; return a.me ? 'me' : Object.keys(a)[0]; }
            function myKeys() { return H.ownKeys().filter(function (k) { return /^[a-z0-9_-]+$/i.test(k); }); }
            async function load(force) {
                var list = F().list;
                if (!list.length) { if (Object.keys(friendData).length) { friendData = {}; H.render(); } return; }
                if (loading || (!force && Date.now() - loadedAt < 30000)) return;
                loading = true; loadedAt = Date.now();
                var nd = {};
                await Promise.all(list.map(async function (fr) {
                    try {
                        var t = await readOther(fr.r, fr.b, SHARE); if (!t) { fr.err = 'none'; return; }
                        var d = JSON.parse(td.decode(await unseal(fr.k, t)));
                        if (!d || !/^[a-z0-9]+$/i.test(d.id || '') || d.id === myId()) { fr.err = 'none'; return; }
                        fr.id = d.id; fr.err = d.off ? 'off' : ''; fidRepo[d.id] = fr.r;
                        if (!d.off) nd[d.id] = { accounts: d.accounts || {}, posts: (d.posts || []).slice(-60), acts: (d.acts || []).slice(-400), at: d.at || '', site: /^https:\/\//.test(d.site || '') ? d.site : '',
                            following: Array.isArray(d.following) ? d.following.filter(function (x) { return x && x.id; }) : [], stat: d.stat && typeof d.stat === 'object' ? d.stat : {} };
                    } catch (e) { fr.err = 'key'; }
                }));
                friendData = nd; loading = false;
                notice(); shareArm(); H.render();
                var s = document.querySelector('.ikf'); if (s) sheetFriends(true);
            }
            // 친구가 내 게시물 · 내 댓글에 새로 단 댓글 → ai.onFriendComment (캐릭터가 답하게)
            function notice() {
                var f = F(), cb = H.opt.ai && H.opt.ai.onFriendComment, now = H.stamp();
                if (!f.seen.cm) { f.seen.cm = now; return; }
                var since = f.seen.cm, got = [];
                H.api.posts().forEach(function (p) {
                    var mine = H.own(p.by) && !p.fr, myC = {};
                    (p.comments || []).forEach(function (c) { if (H.own(c.by)) myC[c.id] = 1; });
                    (p.comments || []).forEach(function (c) { if (!H.own(c.by) && c.at > since && (mine || (c.to && myC[c.to]))) got.push([p, c]); });
                });
                if (!got.length) return;
                f.seen.cm = got.reduce(function (m, x) { return x[1].at > m ? x[1].at : m; }, since);
                H.save(function () {});
                if (typeof cb === 'function') got.slice(-3).forEach(function (x) { H.hook(cb, '보는 중…', [x[0], x[1]]); });
            }
            function view(p, fid) {          // 친구 게시물 → 화면용 (계정 키는 'f.친구id.계정')
                var mk = function (by) { return /^f\./.test(by) ? by : 'f.' + fid + '.' + by; };
                var v = Object.assign({}, p, { id: 'f.' + fid + '.' + p.id, oid: p.id, fr: fid, by: mk(p.by), img: '', fimg: p.img ? fid + '|' + p.img : '', saved: [],
                    likes: (p.likes || []).map(mk), comments: (p.comments || []).map(function (c) { return Object.assign({}, c, { by: mk(c.by) }); }) });
                F().acts.forEach(function (a) { if (a.f === fid && a.pid === p.id) { add(v, a, ''); if (a.saved) v.saved = [ME]; } });
                others(v, fid, p.id);
                v.comments.sort(function (a, b) { return a.at < b.at ? -1 : 1; });
                return v;
            }
            function add(v, a, pre) {
                (a.likes || []).forEach(function (x) { x = pre + x; if (v.likes.indexOf(x) < 0) v.likes.push(x); });
                (a.comments || []).forEach(function (c) { if (!v.comments.some(function (y) { return y.id === c.id; })) v.comments.push(Object.assign({}, c, { by: pre + c.by })); });
            }
            function others(v, owner, pid) { Object.keys(friendData).forEach(function (g) { if (g !== owner) (friendData[g].acts || []).forEach(function (a) { if (a.f === owner && a.pid === pid) add(v, a, 'f.' + g + '.'); }); }); }

            // ---------- 내 공유 파일 쓰기
            function shareArm(now) { var s = F().share; if (!s.on || !s.key || !token()) return; clearTimeout(shareT); shareT = setTimeout(sync, now ? 50 : 3000); }
            async function bytesOf(src) {
                if (/^data:/.test(src)) return unb64(src.slice(src.indexOf(',') + 1));
                var r = await fetch(src); if (!r.ok) throw new Error('img'); return new Uint8Array(await r.arrayBuffer());
            }
            async function sync() {
                var s = F().share; if (!s.on || !s.key || !token()) return;
                if (shareBusy) { shareAgain = true; return; }
                shareBusy = true;
                try {
                    var ks = myKeys(), has = function (k) { return ks.indexOf(k) >= 0; };
                    var img = async function (src) {
                        if (!src) return '';
                        var name = (s.n || 0) + '-' + hash(src) + '.enc', p = IMGDIR + '/' + name;
                        if (!have) have = new Set(await listDir(IMGDIR));
                        if (!have.has(name)) { try { await putFile(p, await seal(s.key, await bytesOf(src))); have.add(name); } catch (e) { return ''; } }
                        return p;
                    };
                    var accounts = {};
                    for (var i = 0; i < ks.length; i++) {
                        var k = ks[i], a = H.api.account(k);
                        accounts[k] = { name: H.name(k), handle: H.handle(k), bio: a.bio || '', category: a.category || '', links: a.links || '', photo: await img(a.photo || '') };
                    }
                    var cm = function (c) { return { id: c.id, by: c.by, text: c.text, at: c.at, to: c.to || '' }; };
                    var mine = H.posts().filter(function (p) { return has(p.by); }).slice(-40), posts = [];
                    for (var j = 0; j < mine.length; j++) {
                        var p = mine[j];
                        posts.push({ id: p.id, by: p.by, at: p.at, text: p.text || '', img: await img(p.img), likes: (p.likes || []).filter(has), comments: (p.comments || []).filter(function (c) { return has(c.by); }).map(cm) });
                    }
                    var acts = F().acts.slice(-300).map(function (a) { return { f: a.f, pid: a.pid, likes: (a.likes || []).filter(has), comments: (a.comments || []).filter(function (c) { return has(c.by); }).map(cm) }; })
                        .filter(function (a) { return a.likes.length || a.comments.length; });
                    if (F().list.length && !loadedAt) await load(true);
                    var following = F().list.filter(function (f) { return f.id; }).map(function (f) {
                        return { id: f.id, at: f.at || '', off: Object.keys((friendData[f.id] || {}).accounts || { me: 1 }).filter(function (a) { return !fOn(f.id, a); }) };
                    });
                    var stat = {}; ks.forEach(function (k) { stat[k] = counts(k); });
                    var body = JSON.stringify({ v: 1, id: s.id, app: 'insta-kit', site: SITE, accounts: accounts, posts: posts, acts: acts, following: following, stat: stat });
                    if (body !== shareLast) {
                        var out = JSON.parse(body); out.at = H.stamp();
                        await putFile(SHARE, await seal(s.key, te.encode(JSON.stringify(out))));
                        shareLast = body;
                    }
                } catch (e) { if (e && (e.status === 401 || e.status === 403 || e.status === 404)) H.toast('공유 파일을 못 올렸어요 (GitHub 토큰 · 저장소 확인)', 2600); }
                shareBusy = false;
                if (shareAgain) { shareAgain = false; shareArm(); }
            }
            function counts(k) {         // [팔로워, 팔로잉]
                var fids = Object.keys(friendData), base = myKeys().length - 1;
                if (k !== ME) { var n = base + fids.filter(function (g) { return fIn(g, k); }).length; return [n, n]; }
                var ing = 0, chr = 0;
                fids.forEach(function (g) { Object.keys(friendData[g].accounts || {}).forEach(function (a) { if (fOn(g, a)) { ing++; if (a !== 'me') chr++; } }); });
                return [base + fids.filter(function (g) { return fIn(g, 'me'); }).length + chr + F().reqs.length, base + ing];
            }

            // ---------- 친구 추가 · 요청 · 수락
            function myCode() { var s = F().share; return s.key ? codeOf(REPO, BR, s.key) : ''; }
            async function shareOn() { if (F().share.on && F().share.key && F().share.id) return; await setF(function (f) { if (!f.share.id) f.share.id = newId(); if (!f.share.key) f.share.key = newKey(); f.share.on = true; }); shareLast = ''; shareArm(true); }
            async function peek(c) {
                try {
                    var t = await readOther(c.r, c.b, SHARE); if (!t) return {};
                    var d = JSON.parse(td.decode(await unseal(c.k, t))), a = d.accounts || {}, acc = a.me || a[Object.keys(a)[0]] || {};
                    return { handle: acc.handle || '', name: acc.name || '', site: /^https:\/\//.test(d.site || '') ? d.site : '', fol: !!(myId() && (d.following || []).some(function (x) { return x && x.id === myId(); })) };
                } catch (e) { return {}; }
            }
            async function follow(c) {
                await setF(function (f) {
                    var old = f.list.filter(function (x) { return x.r.toLowerCase() === c.r.toLowerCase(); })[0];
                    f.list = f.list.filter(function (x) { return x !== old; }); f.list.push({ r: c.r, b: c.b, k: c.k, at: (old && old.at) || H.stamp(), on: (old && old.on) || [], off: (old && old.off) || [] });
                    f.reqs = f.reqs.filter(function (x) { return x.r.toLowerCase() !== c.r.toLowerCase(); });
                });
            }
            function offer(c, why) {         // 친구에게 요청 링크 보내기
                var nm = c.handle ? '@' + c.handle : c.r;
                var b = H.sheet('팔로우 요청', '<div class="ikf"><div class="ikf-hero"><span class="ikf-hic">' + H.fi('addp') + '</span><b>' + esc(why || '팔로우했어요') + '</b><p>' + esc(nm) + '님에게 요청 링크를 보내 주세요. 링크를 열기 전엔 그쪽은 내가 팔로우한 걸 몰라요.</p></div>' +
                    '<div class="ikf-two"><button type="button" class="pri" data-x="send">팔로우 요청 보내기</button><button type="button" data-x="copy">링크 복사</button></div></div>');
                var link = async function () { await shareOn(); return (c.site || siteOf(c.r)) + '#ffreq=' + myCode(); };
                b.onclick = async function (e) {
                    var x = e.target.closest('[data-x]'); if (!x) return;
                    var u = await link();
                    if (x.dataset.x === 'copy') return H.copy(u);
                    var t = '나랑 피드 맞팔하자! 링크 열면 팔로우 요청이 보여 🙂\n' + u;
                    if (navigator.share) navigator.share({ text: t }).catch(function () {}); else H.copy(t);
                };
            }
            async function hashReq() {       // #ffreq=코드 로 들어옴 → 알림에 팔로우 요청
                var m = /#ffreq=([^&]+)/.exec(location.hash || ''); if (!m) return;
                try { history.replaceState(null, '', location.pathname + location.search); } catch (e) {}
                var c = codeRead(decodeURIComponent(m[1])); H.api.open({ p: 'act' });
                if (!c) return H.toast('요청 링크가 이상해요');
                if (c.r.toLowerCase() === REPO.toLowerCase()) return H.toast('내가 보낸 요청 링크예요 🙂 친구에게 보내 주세요');
                if (F().list.some(function (x) { return x.r.toLowerCase() === c.r.toLowerCase(); })) return H.toast('이미 팔로우하고 있어요');
                var p = await peek(c);
                await setF(function (f) { f.reqs = f.reqs.filter(function (x) { return x.r.toLowerCase() !== c.r.toLowerCase(); }); f.reqs.push({ r: c.r, b: c.b, k: c.k, at: H.stamp(), handle: p.handle || '', name: p.name || '', site: p.site || '' }); f.reqs = f.reqs.slice(-30); });
                H.toast('팔로우 요청이 왔어요');
            }
            async function accept(r) {
                var q = F().reqs.filter(function (x) { return x.r === r; })[0]; if (!q) return;
                if (!token()) { H.toast('먼저 친구 화면에서 GitHub를 연결해 주세요', 2400); return sheetFriends(); }
                await shareOn(); await follow(q); H.toast('수락했어요. 이제 서로 팔로우해요');
                await load(true);
                var fr = F().list.filter(function (x) { return x.r === r; })[0];
                if (fr && fr.id && !followsMe(fr.id)) offer(q, '맞팔로우했어요');
            }
            function unfollow(r) {
                H.ask('팔로우를 취소할까요? 이 친구 게시물이 피드에서 사라져요.', '팔로우 취소', true).then(function (ok) {
                    if (!ok) return; H.api.open();
                    setF(function (f) { f.list = f.list.filter(function (x) { return x.r !== r; }); }).then(function () { load(true); if (document.querySelector('.ikf')) sheetFriends(true); });
                });
            }
            function accFollow(k, on) {
                var p = fParse(k), fr = p && friendOf(p.id); if (!fr) return;
                setF(function (f) {
                    f.list.forEach(function (x) {
                        if (x.r !== fr.r) return;
                        x.off = (x.off || []).filter(function (a) { return a !== p.a; }); x.on = (x.on || []).filter(function (a) { return a !== p.a; });
                        if (p.a === 'me') { if (!on) x.off.push('me'); } else if (on) x.on.push(p.a);
                    });
                });
                H.toast(on ? '팔로우했어요' : '팔로우를 취소했어요'); shareArm(true);
            }

            // ---------- 친구 화면
            function sheetFriends(keep) {
                var f = F(), s = f.share, tk = token();
                var rows = f.list.map(function (fr, i) {
                    var d = fr.id && friendData[fr.id], a = d && d.accounts[mainAcc(fr.id)];
                    var st = d ? '게시물 ' + (d.posts || []).length + '개 · ' + (followsMe(fr.id) ? '맞팔로우' : '아직 나를 팔로우 안 함') : fr.err === 'key' ? '코드가 바뀌었거나 틀려요' : fr.err === 'off' ? '친구가 공유를 꺼 뒀어요' : fr.err === 'none' ? '아직 공유를 안 켰어요' : '불러오는 중…';
                    return '<div class="ikf-row">' + (d ? H.av('f.' + fr.id + '.' + mainAcc(fr.id), 'sm') : '<span class="ik-av ik-av-l sm">?</span>') + '<span class="ikf-t"><b>' + esc(a ? a.handle : fr.r) + '</b><small>' + esc(st) + '</small></span>' +
                        (d && !followsMe(fr.id) ? '<button type="button" data-rq="' + i + '">요청</button>' : '') + '<button type="button" data-del="' + i + '">삭제</button></div>';
                }).join('');
                var html = '<div class="ikf"><div class="ikf-hero"><span class="ikf-hic">' + H.fi('addp') + '</span><b>친구와 피드 주고받기</b><p>코드를 주고받은 사람끼리만 서로의 게시물을 봐요</p></div>' +
                    '<p class="ikf-h">GitHub 연결</p><div class="ikf-grp"><div class="ikf-li"><span><b>' + esc(REPO || '저장소가 설정 안 됨') + '</b><small>' + (tk ? '토큰 연결됨 (이 기기에만 저장)' : '공유 파일을 올리려면 이 저장소에 쓸 수 있는 토큰이 필요해요') + '</small></span>' +
                    '<button type="button" class="ikf-sm" data-x="token">' + (tk ? '바꾸기' : '연결') + '</button></div></div>' +
                    '<p class="ikf-h">내 피드 공유</p><div class="ikf-grp"><label class="ikf-li"><span><b>친구에게 보여 주기</b><small>내 코드를 받은 사람만 볼 수 있어요</small></span><input type="checkbox" class="ikf-tg" data-x="on"' + (s.on ? ' checked' : '') + '></label></div>' +
                    (s.on && s.key ? '<div class="ikf-code"><small>내 친구 코드</small><code>' + esc(myCode().slice(0, 40)) + '…</code><div class="ikf-two"><button type="button" class="pri" data-x="copy">코드 복사</button><button type="button" data-x="send">보내기</button></div><button type="button" class="ikf-link" data-x="new">코드 바꾸기</button></div>' : '') +
                    '<p class="ikf-h">친구 추가</p><div class="ikf-add"><input autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="받은 코드 (FEED1.…)"><button type="button" data-x="paste">붙여넣기</button></div>' +
                    '<button type="button" class="ikf-go" data-x="add">팔로우</button>' +
                    '<p class="ikf-h">팔로잉 <em>' + f.list.length + '</em></p><div class="ikf-grp">' + (rows || '<p class="ikf-none">아직 팔로우한 친구가 없어요</p>') + '</div>' +
                    '<p class="ikf-note">친구 게시물은 피드를 열 때, 열어 두면 1분마다 새로 받아요. t · cotalk · insta-kit 사이트끼리 서로 친구가 돼요.</p></div>';
                var body = keep && document.querySelector('.ik-sheet .ikf') ? document.querySelector('.ik-sheet .ik-sheet-body') : null;
                if (body) body.innerHTML = html; else body = H.sheet('피드 친구', html, 'tall');
                H.root.querySelectorAll('.ikf img[data-fimg]').length && loadImgs(body);
                body.onchange = async function (e) {
                    if (!e.target.matches('[data-x=on]')) return;
                    var on = e.target.checked;
                    if (on && !token()) { e.target.checked = false; H.toast('먼저 GitHub를 연결해 주세요'); return; }
                    await setF(function (f2) { if (!f2.share.id) f2.share.id = newId(); if (!f2.share.key) f2.share.key = newKey(); f2.share.on = on; });
                    if (on) { shareLast = ''; shareArm(true); H.toast('켰어요. 코드를 친구에게 보내 주세요'); }
                    else { try { await putFile(SHARE, await seal(F().share.key, te.encode(JSON.stringify({ v: 1, id: F().share.id, off: true })))); } catch (x) {} shareLast = ''; H.toast('껐어요'); }
                    sheetFriends(true);
                };
                body.onclick = async function (e) {
                    var x = e.target.closest('[data-x],[data-rq],[data-del]'); if (!x) return;
                    if (x.dataset.rq) { var fr = F().list[+x.dataset.rq], d = fr && friendData[fr.id], a = d && d.accounts[mainAcc(fr.id)]; return offer({ r: fr.r, handle: a && a.handle, site: d && d.site }, '맞팔 요청'); }
                    if (x.dataset.del) return unfollow(F().list[+x.dataset.del].r);
                    var w = x.dataset.x;
                    if (w === 'token') {
                        var v = await H.ask('GitHub 토큰을 넣어 주세요. ' + REPO + ' 저장소의 Contents 읽기·쓰기 권한만 있으면 돼요. 이 기기에만 저장돼요. (비우면 연결 끊기)', '저장', false, '');
                        if (v == null) return sheetFriends(true);
                        v = v.trim(); setToken(v);
                        if (v) { try { await gh(''); H.toast('연결했어요'); shareLast = ''; shareArm(true); } catch (er) { H.toast(er.status === 401 ? '토큰이 틀려요' : er.status === 404 ? '저장소를 못 찾았어요 (이름 · 권한 확인)' : '연결하지 못했어요', 2400); } }
                        return sheetFriends(true);
                    }
                    if (w === 'copy') return H.copy(myCode());
                    if (w === 'send') { var t = '내 피드 친구 코드야. 피드 → 친구 → 친구 추가에 붙여 넣어 줘\n' + myCode(); if (navigator.share) navigator.share({ text: t }).catch(function () {}); else H.copy(t); return; }
                    if (w === 'new') {
                        if (!(await H.ask('코드를 바꿀까요? 지금 친구들은 새 코드를 다시 받아야 내 게시물을 볼 수 있어요.', '바꾸기', true))) return;
                        await setF(function (f2) { f2.share.key = newKey(); f2.share.n = (f2.share.n || 0) + 1; }); have = null; shareLast = ''; shareArm(true); H.toast('바꿨어요. 새 코드를 보내 주세요'); return sheetFriends(true);
                    }
                    var inp = body.querySelector('.ikf-add input');
                    if (w === 'paste') { if (navigator.clipboard && navigator.clipboard.readText) navigator.clipboard.readText().then(function (v) { inp.value = (v || '').trim(); }).catch(function () { H.toast('칸을 길게 눌러 붙여 넣어 주세요'); }); return; }
                    if (w === 'add') {
                        var c = codeRead(inp.value);
                        if (!c) return H.toast('코드가 이상해요. FEED1. 로 시작하는 걸 통째로 붙여 넣어 주세요', 2500);
                        if (c.r.toLowerCase() === REPO.toLowerCase()) return H.toast('내 코드예요 🙂');
                        if (!token()) return H.toast('먼저 GitHub를 연결해 주세요');
                        x.disabled = true;
                        var p = await peek(c); c.handle = p.handle; c.site = p.site;
                        await shareOn(); await follow(c); load(true);
                        if (p.fol) { H.toast('맞팔로우했어요'); sheetFriends(true); } else offer(c);
                    }
                };
            }

            // ---------- 사진 (친구 것은 잠겨 있어서 받아서 풀기)
            function imgTag(v, cls) { return '<img class="' + (cls || '') + '" data-fimg="' + esc(v) + '"' + (imgs[v] ? ' src="' + esc(imgs[v]) + '"' : '') + ' alt="">'; }
            function loadImgs(root) {
                (root || H.root).querySelectorAll('img[data-fimg]').forEach(function (el) {
                    var v = el.dataset.fimg; if (el.getAttribute('src')) return;
                    if (imgs[v]) { el.src = imgs[v]; return; }
                    var i = v.indexOf('|'), fr = friendOf(v.slice(0, i)); if (!fr) return;
                    imgs[v] = '';
                    readOther(fr.r, fr.b, v.slice(i + 1)).then(function (t) { return t && unseal(fr.k, t); }).then(function (b) {
                        if (!b) return; imgs[v] = URL.createObjectURL(new Blob([b], { type: 'image/jpeg' }));
                        H.root.querySelectorAll('img[data-fimg]').forEach(function (x) { if (x.dataset.fimg === v) x.src = imgs[v]; });
                    }).catch(function () {});
                });
            }

            // ---------- insta-kit 에 끼우는 부분
            setInterval(function () { if (!document.hidden) load(); }, o.poll);
            document.addEventListener('visibilitychange', function () { if (!document.hidden) load(); });
            window.addEventListener('hashchange', hashReq);
            return {
                onReady: function () { load(true); hashReq(); shareArm(); },
                onSave: function () { shareArm(); },
                afterRender: function (root) { loadImgs(root); },
                topButtons: function () { return [{ id: 'friends', icon: 'addp', label: '피드 친구' }]; },
                onTop: function (id) { if (id === 'friends') { sheetFriends(); load(true); } return true; },
                account: function (k) { var p = fParse(k), d = p && friendData[p.id]; return d ? (d.accounts || {})[p.a] || {} : null; },
                avatar: function (k, cls) {
                    var p = fParse(k), d = p && friendData[p.id], a = d && (d.accounts || {})[p.a];
                    return a && a.photo ? imgTag(p.id + '|' + a.photo, 'ik-av ' + (cls || '')) : null;
                },
                img: function (p) { return p.fimg ? imgTag(p.fimg) : ''; },
                posts: function (every) {
                    var out = [];
                    Object.keys(friendData).forEach(function (fid) { (friendData[fid].posts || []).forEach(function (q) { if (every || fOn(fid, q.by)) out.push(view(q, fid)); }); });
                    return out;
                },
                mergeOwn: function (v) { if (myId()) others(v, myId(), v.id); },
                edit: function (p, fn) {         // 친구 게시물에 단 내 반응 → 내 공유 파일의 acts
                    return setF(function (f) {
                        var a = f.acts.filter(function (x) { return x.f === p.fr && x.pid === p.oid; })[0];
                        if (!a) { a = { f: p.fr, pid: p.oid, likes: [], comments: [] }; f.acts.push(a); }
                        fn(a); if (f.acts.length > 500) f.acts = f.acts.slice(-500);
                    });
                },
                storyKeys: function () { var ks = []; Object.keys(friendData).forEach(function (fid) { Object.keys(friendData[fid].accounts || {}).forEach(function (a) { if (fOn(fid, a)) ks.push('f.' + fid + '.' + a); }); }); return ks; },
                profile: function (k) {
                    var p = fParse(k);
                    if (!p) { var acc = H.api.account(k); return Object.keys(friendData).length || F().reqs.length ? { stats: acc.followers != null ? null : counts(k) } : null; }
                    var d = friendData[p.id] || {}, st = d.stat && d.stat[p.a], on = fOn(p.id, p.a);
                    var allK = Object.keys(d.accounts || {}).map(function (a) { return 'f.' + p.id + '.' + a; });
                    return {
                        stats: Array.isArray(st) ? st : null,
                        by: on ? '<p class="ikf-fby">' + H.av(ME, 'xs') + '<span><b>' + esc(H.handle(ME)) + '</b>님이 팔로우합니다</span></p>' : '',
                        buttons: (on ? '<button type="button" data-unf="' + esc(k) + '">팔로잉 ▾</button>' : '<button type="button" class="ikf-pri" data-fon="' + esc(k) + '">' + (p.a === 'me' && fIn(p.id, ME) ? '맞팔로우 하기' : '팔로우') + '</button>') + '<button type="button" data-ffopen="1">친구</button>',
                        extra: allK.length > 1 ? '<div class="ikf-accs"><p><b>이 친구의 다른 계정</b><small>계정마다 따로 팔로우해요</small></p><div class="ikf-accrow">' + allK.filter(function (x) { return x !== k; }).map(function (x) {
                            var q = fParse(x), xo = fOn(q.id, q.a);
                            return '<div class="ikf-acc"><span data-prof="' + esc(x) + '">' + H.av(x, 'acc') + '</span><b data-prof="' + esc(x) + '">' + esc(H.handle(x)) + '</b><small>' + esc(H.name(x)) + '</small>' +
                                (xo ? '<button type="button" data-unf="' + esc(x) + '">팔로잉</button>' : '<button type="button" class="ikf-pri" data-fon="' + esc(x) + '">팔로우</button>') + '</div>';
                        }).join('') + '</div></div>' : ''
                    };
                },
                events: function () {
                    var ev = [], f = F();
                    Object.keys(friendData).forEach(function (g) {
                        var x = myId() && (friendData[g].following || []).filter(function (y) { return y.id === myId(); })[0], a = mainAcc(g);
                        if (x && a) { var k = 'fol:' + g; if (!x.at && !f.seen[k]) f.seen[k] = H.stamp(); ev.push({ who: 'f.' + g + '.' + a, at: x.at || f.seen[k], msg: '님이 회원님을 팔로우하기 시작했어요.' }); }
                    });
                    H.posts().forEach(function (p) {      // 친구가 내 게시물에 단 좋아요 (처음 본 때)
                        var v = { likes: [], comments: [] }; if (myId()) others(v, myId(), p.id);
                        v.likes.forEach(function (lk) { var k = 'lk:' + p.id + ':' + lk; if (!f.seen[k]) f.seen[k] = H.stamp(); ev.push({ t: 'like', who: lk, at: f.seen[k], p: H.api.post(p.id) }); });
                    });
                    f.reqs.forEach(function (q) {
                        ev.push({ whoName: q.handle || q.name || q.r, at: q.at, msg: '님이 회원님을 팔로우하고 맞팔을 요청했어요.',
                            right: '<span class="ikf-rq"><button type="button" class="ikf-pri" data-ffok="' + esc(q.r) + '">수락</button><button type="button" data-ffno="' + esc(q.r) + '">삭제</button></span>' });
                    });
                    return ev;
                },
                onClick: function (t) {
                    var x;
                    if ((x = t.closest('[data-ffok]'))) { x.disabled = true; accept(x.dataset.ffok); return true; }
                    if ((x = t.closest('[data-ffno]'))) { var r = x.dataset.ffno; setF(function (f) { f.reqs = f.reqs.filter(function (q) { return q.r !== r; }); }); return true; }
                    if ((x = t.closest('[data-fon]'))) { accFollow(x.dataset.fon, true); return true; }
                    if ((x = t.closest('[data-unf]'))) {
                        var k = x.dataset.unf, fr = friendOf((fParse(k) || {}).id); if (!fr) return true;
                        H.menu(x, [['이 계정 팔로우 취소', function () { accFollow(k, false); }], ['친구 끊기 (모든 계정)', function () { unfollow(fr.r); }, true]]);
                        return true;
                    }
                    if (t.closest('[data-ffopen]')) { sheetFriends(); load(true); return true; }
                    return false;
                }
            };
        };
    }

    function injectCSS() {
        if (document.getElementById('ikf-css')) return;
        var st = document.createElement('style'); st.id = 'ikf-css';
        st.textContent = [
            '.ikf{padding:6px 16px 28px;background:#f2f2f7;min-height:100%;color:#0c1014}',
            '.ikf-hero{text-align:center;padding:14px 8px 6px}.ikf-hic{width:60px;height:60px;border-radius:50%;margin:0 auto 10px;display:grid;place-items:center;color:#fff;background:linear-gradient(135deg,#ffb13b,#ff3f6c 55%,#a64bf4)}',
            '.ikf-hic .ik-i{width:30px;height:30px}.ikf-hero b{display:block;font-size:17px;font-weight:700}.ikf-hero p{margin:4px 0 0!important;font-size:13px;color:#737373;line-height:1.45}',
            '.ikf-h{margin:22px 4px 7px!important;font-size:13px;font-weight:600;color:#6d6d72}.ikf-h em{font-style:normal;color:#a0a0a5}',
            '.ikf-grp{background:#fff;border-radius:14px;overflow:hidden}.ikf-li{display:flex;align-items:center;gap:12px;padding:12px 14px;min-height:52px}',
            '.ikf-li>span,.ikf-t{flex:1;min-width:0}.ikf-li b,.ikf-t b{display:block;font-size:15px;font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.ikf-li small,.ikf-t small{display:block;color:#8e8e93;font-size:12px;margin-top:2px;line-height:1.35}',
            '.ikf-sm{flex:none;border:0;border-radius:8px;background:#efefef;font-size:13px;font-weight:600;padding:7px 12px}',
            '.ikf-tg{-webkit-appearance:none;appearance:none;flex:none;width:51px;height:31px;border-radius:16px;background:#e9e9ea;position:relative;margin:0;cursor:pointer;transition:background .2s}',
            '.ikf-tg::after{content:"";position:absolute;top:2px;left:2px;width:27px;height:27px;border-radius:50%;background:#fff;box-shadow:0 2px 5px rgba(0,0,0,.18);transition:transform .2s}.ikf-tg:checked{background:#34c759}.ikf-tg:checked::after{transform:translateX(20px)}',
            '.ikf-code{margin-top:10px;background:#fff;border-radius:14px;padding:14px}.ikf-code small{display:block;font-size:12px;color:#8e8e93}',
            '.ikf-code code{display:block;margin:6px 0 12px;padding:10px 12px;background:#f2f2f7;border-radius:10px;font:12.5px ui-monospace,Menlo,monospace;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
            '.ikf-two{display:flex;gap:8px}.ikf-two button{flex:1;height:38px;border:0;border-radius:10px;background:#efefef;font-size:14px;font-weight:600}.ikf-two button.pri{background:#0095f6;color:#fff!important}',
            '.ikf-link{display:block;margin:10px auto 0;border:0;background:none;color:#8e8e93!important;font-size:12.5px}',
            '.ikf-add{display:flex;align-items:center;background:#fff;border-radius:14px;padding:4px 4px 4px 14px}.ikf-add input{flex:1;min-width:0;border:0;outline:0;background:none;font-size:16px;height:40px}',
            '.ikf-add button{flex:none;border:0;border-radius:10px;background:#f2f2f7;color:#0095f6!important;font-size:13px;font-weight:600;padding:9px 12px}',
            '.ikf-go{display:block;width:100%;height:44px;margin-top:8px;border:0;border-radius:12px;background:#0095f6;color:#fff!important;font-size:15px;font-weight:600}.ikf-go:disabled{opacity:.5}',
            '.ikf-row{display:flex;align-items:center;gap:12px;padding:10px 14px}.ikf-row+.ikf-row{border-top:.5px solid #e3e3e8}.ikf-row .ik-av{width:44px;height:44px;font-size:17px}',
            '.ikf-row button{flex:none;border:0;border-radius:8px;background:#efefef;font-size:13px;font-weight:600;padding:7px 12px}',
            '.ikf-none{padding:16px;text-align:center;color:#8e8e93;font-size:13px}.ikf-note{margin:14px 4px 0!important;font-size:12px;color:#8e8e93;line-height:1.5}',
            '.ik .ikf-pri{background:#0095f6!important;color:#fff!important}',
            '.ikf-fby{margin-top:4px!important;font-size:12px;display:flex;align-items:center;gap:6px}.ikf-fby b{font-weight:600}',
            '.ikf-accs{padding:2px 0 16px}.ikf-accs>p{display:flex;align-items:baseline;justify-content:space-between;gap:8px;padding:0 16px 10px}.ikf-accs>p b{font-size:14px;font-weight:600}.ikf-accs>p small{font-size:12px;color:#737373}',
            '.ikf-accrow{display:flex;gap:8px;overflow-x:auto;padding:0 16px;scroll-snap-type:x mandatory;scrollbar-width:none}.ikf-accrow::-webkit-scrollbar{display:none}',
            '.ikf-acc{flex:none;width:140px;scroll-snap-align:start;display:flex;flex-direction:column;align-items:center;text-align:center;padding:16px 10px 12px;border:.5px solid #dbdbdb;border-radius:14px}',
            '.ikf-acc>span{cursor:pointer;margin-bottom:8px}.ik .ik-av.acc{width:64px;height:64px;font-size:24px}',
            '.ikf-acc b,.ikf-acc small{display:block;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.ikf-acc b{font-size:13px;font-weight:600;cursor:pointer}.ikf-acc small{font-size:12px;color:#737373;min-height:15px}',
            '.ikf-acc button{width:100%;margin-top:10px;border:0;border-radius:8px;height:30px;font-size:13px;font-weight:600;background:#efefef}',
            '.ikf-rq{flex:none;display:flex;gap:6px}.ikf-rq button{border:0;border-radius:8px;background:#efefef;font-size:13px;font-weight:600;padding:7px 12px}'
        ].join('\n');
        document.head.appendChild(st);
    }

    global.InstaFriends = InstaFriends;
})(typeof window !== 'undefined' ? window : this);

/* ==========================================================================
   core.js — GitHub 저장소를 저장소(DB)처럼 쓰기 + 암호화 + AI(GitHub Actions) 실행
   - 데이터: data/config.json (설정), data/chat.json (대화·편지·기억), data/images/*.enc (사진)
   - 모든 data/ 파일은 "ENC1." + base64(iv 12바이트 + AES-256-GCM 암호문) 한 줄 글자
     (.github/scripts/ai.py 와 같은 방식 — 둘 중 하나만 바꾸면 안 됨)
   - 이 기기에 저장: GitHub 토큰(localStorage 'gh_token'), 열쇠(localStorage 'vault_key')
   ========================================================================== */
(function (g) {
    'use strict';

    (function () {           // 기기 저장 공간이 꽉 차면: 다시 받을 수 있는 캐시부터 지우고 한 번 더
        try {
            var S = window.Storage && Storage.prototype, set0 = S && S.setItem;
            if (!set0 || set0.__g) return;
            var keep = /sess|login|token|tok|vault|key|auth|seen|cur$|theme/i;
            var free = function (st, need) {
                var l = [];
                for (var i = 0; i < st.length; i++) { var k = st.key(i), v = st.getItem(k) || ''; l.push([k, v.length, /^sb_ph:|^fd_fb:|cache|img|ph:/i.test(k) ? 0 : 1]); }
                l.sort(function (a, b) { return a[2] - b[2] || b[1] - a[1]; });
                var got = 0;
                l.forEach(function (x) { if (got > need + 50000 || (x[2] && keep.test(x[0])) || x[1] < 2000) return; st.removeItem(x[0]); got += x[1]; });
                return got;
            };
            var g = function (k, v) {
                try { return set0.call(this, k, v); }
                catch (e) { if (!/quota/i.test(String(e && (e.name || e.message)))) throw e; if (free(this, String(v).length)) return set0.call(this, k, v); throw e; }
            };
            g.__g = 1; S.setItem = g;
        } catch (e) {}
    })();
    // ---------------------------------------------------------------- 저장소 위치
    //   <계정>.github.io/<저장소>/ 로 열면 알아서 찾음. 아니면 아래 기본값
    var OWNER = 'YOUR_GITHUB_ID', REPO = 'YOUR_REPO', BRANCH = 'main', WORKFLOW = 'ai.yml';
    if (g.location) {
        var m = /^([a-z0-9-]+)\.github\.io$/i.exec(g.location.hostname);
        if (m) {
            OWNER = m[1];
            var first = g.location.pathname.split('/').filter(Boolean)[0];
            REPO = first && !/\.html?$/i.test(first) ? first : m[1] + '.github.io';
        }
    }
    var API = 'https://api.github.com/repos/';
    var TXT = 'ENC1.';
    var te = new TextEncoder(), td = new TextDecoder();

    // ---------------------------------------------------------------- 기기에 저장하는 값
    // 같은 <계정>.github.io 주소의 다른 앱(다른 저장소)과 기기 저장 공간을 같이 써서, 이름 앞에 저장소 이름을 붙임
    function ls(k, v) {
        k = REPO + ':' + k;
        try {
            if (v === undefined) return localStorage.getItem(k) || '';
            if (v) localStorage.setItem(k, v); else localStorage.removeItem(k);
        } catch (e) { return ''; }
    }
    // 로그인 정보는 같은 주소의 다른 앱이 localStorage 를 통째로 지워도 안 풀리게
    //   ① 메모리 ② localStorage ③ IndexedDB(저장소 이름별 DB) 세 군데에 두고, 하나라도 남아 있으면 되살림
    var mem = {}, IDB = 'auth-' + REPO;
    function idb(mode, fn) {
        return new Promise(function (res) {
            try {
                var r = g.indexedDB.open(IDB, 1);
                r.onupgradeneeded = function () { r.result.createObjectStore('kv'); };
                r.onsuccess = function () {
                    try { var tx = r.result.transaction('kv', mode), st = tx.objectStore('kv'), q = fn(st);
                        tx.oncomplete = function () { res(q && q.result); r.result.close(); }; tx.onerror = function () { res(null); }; }
                    catch (e) { res(null); }
                };
                r.onerror = function () { res(null); };
            } catch (e) { res(null); }
        });
    }
    function authVal(k, v) {
        if (v === undefined) {
            var x = ls(k);
            if (!x && mem[k]) { x = mem[k]; ls(k, x); }          // 누가 지웠으면 다시 써 둠
            return x || '';
        }
        mem[k] = v || ''; ls(k, v);
        idb('readwrite', function (st) { return v ? st.put(v, k) : st.delete(k); });
    }
    async function restoreAuth() {                         // 시작할 때: localStorage 가 비었으면 IndexedDB 에서
        for (let k of ['gh_token', 'vault_key']) {
            let x = ls(k);
            if (x) { mem[k] = x; idb('readwrite', function (st) { return st.put(x, k); }); continue; }
            var y = await idb('readonly', function (st) { return st.get(k); });
            if (y) { mem[k] = y; ls(k, y); }
        }
    }
    var token = function (v) { return authVal('gh_token', v); };
    var keyText = function (v) { return authVal('vault_key', v); };

    // ---------------------------------------------------------------- base64
    function b64(u8) {
        var s = '';
        for (var i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
        return btoa(s);
    }
    function unb64(s) {
        s = String(s).replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
        s += '='.repeat((4 - s.length % 4) % 4);
        var bin = atob(s), u8 = new Uint8Array(bin.length);
        for (var i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
        return u8;
    }

    // ---------------------------------------------------------------- 암호화
    var aesKey = null, aesFor = '';
    function newKey() { return b64(g.crypto.getRandomValues(new Uint8Array(32))); }   // 처음 한 번: 열쇠 만들기
    async function key() {
        var k = keyText().replace(/\s+/g, '');
        if (!k) throw Object.assign(new Error('이 기기에 열쇠가 없어요. 설정에서 열쇠를 넣어 주세요.'), { code: 'nokey' });
        if (aesKey && aesFor === k) return aesKey;
        var raw = unb64(k);
        if (raw.length !== 32) throw Object.assign(new Error('열쇠 모양이 틀려요.'), { code: 'badkey' });
        aesKey = await g.crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
        aesFor = k;
        return aesKey;
    }
    async function seal(bytes) {
        var iv = g.crypto.getRandomValues(new Uint8Array(12));
        var ct = new Uint8Array(await g.crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv }, await key(), bytes));
        var out = new Uint8Array(12 + ct.length); out.set(iv, 0); out.set(ct, 12);
        return TXT + b64(out);
    }
    async function unseal(text) {
        text = String(text).trim();
        if (text.indexOf(TXT) !== 0) return te.encode(text);           // 아직 안 잠긴 파일
        var raw = unb64(text.slice(TXT.length));
        try {
            return new Uint8Array(await g.crypto.subtle.decrypt({ name: 'AES-GCM', iv: raw.subarray(0, 12) }, await key(), raw.subarray(12)));
        } catch (e) {
            if (e.code) throw e;
            throw Object.assign(new Error('열쇠가 맞지 않아요.'), { code: 'badkey' });
        }
    }

    // ---------------------------------------------------------------- 비밀번호 로그인
    //   login.json = { v, salt, iter, iv, ct }  ct = AES-GCM( PBKDF2-SHA256(비밀번호), {t: 토큰, k: 열쇠} )
    //   토큰 없이 읽어야 하므로 사이트 주소(./login.json)나 raw 로 받음. 비밀번호는 어디에도 저장 안 함
    var LOGIN = 'login.json', ITER = 600000;
    async function pwKey(pw, salt, iter) {
        var base = await g.crypto.subtle.importKey('raw', te.encode(pw), 'PBKDF2', false, ['deriveKey']);
        return g.crypto.subtle.deriveKey({ name: 'PBKDF2', salt: salt, iterations: iter, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    }
    async function loginInfo() {
        var urls = [LOGIN + '?t=' + Date.now(), 'https://raw.githubusercontent.com/' + OWNER + '/' + REPO + '/' + BRANCH + '/' + LOGIN + '?t=' + Date.now()];
        for (var i = 0; i < urls.length; i++) {
            try { var r = await fetch(urls[i], { cache: 'no-store' }); if (r.ok) { var j = await r.json(); if (j && j.ct) return j; } } catch (e) {}
        }
        return null;
    }
    async function login(pw) {
        var j = await loginInfo();
        if (!j) throw Object.assign(new Error('비밀번호 로그인이 아직 없어요. 처음 한 번은 토큰으로 들어가서 설정에서 만들어 주세요.'), { code: 'nologin' });
        var out;
        try { out = JSON.parse(td.decode(await g.crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(j.iv) }, await pwKey(pw, unb64(j.salt), j.iter), unb64(j.ct)))); }
        catch (e) { throw Object.assign(new Error('비밀번호가 틀려요.'), { code: 'badpw' }); }
        token(out.t); keyText(out.k);
        return true;
    }
    async function setLogin(pw) {   // 지금 기기의 토큰+열쇠를 비밀번호로 잠가서 저장소에 올림 (pw 없으면 지우기)
        var cur = await api('/contents/' + LOGIN + '?ref=' + BRANCH + '&t=' + Date.now(), { raw: true });
        var sha = cur.ok ? (await cur.json()).sha : null;
        if (!pw) { if (sha) await api('/contents/' + LOGIN, { method: 'DELETE', body: { message: 'update', sha: sha, branch: BRANCH } }); return; }
        if (!token() || !keyText()) throw new Error('토큰과 열쇠가 먼저 있어야 해요.');
        var salt = g.crypto.getRandomValues(new Uint8Array(16)), iv = g.crypto.getRandomValues(new Uint8Array(12));
        var ct = new Uint8Array(await g.crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv }, await pwKey(pw, salt, ITER), te.encode(JSON.stringify({ t: token(), k: keyText() }))));
        var body = JSON.stringify({ v: 1, salt: b64(salt), iter: ITER, iv: b64(iv), ct: b64(ct) });
        await api('/contents/' + LOGIN, { method: 'PUT', body: Object.assign({ message: 'update', content: btoa(body), branch: BRANCH }, sha ? { sha: sha } : {}) });
    }

    // ---------------------------------------------------------------- GitHub API
    // GitHub 사용량 기록 (이 기기 · t 와 cotalk 같이): 5분 칸마다 종류별 횟수 + 마지막 남은 횟수 · 풀리는 시각. 숫자만 저장
    var USE_K = 'gh_use_v1';
    function useKind(p, m) {
        if (/\/dispatches$/.test(p)) return 'AI 실행';
        if (/\/actions\/runs/.test(p) || /\/runs\?/.test(p)) return 'AI 끝났는지 확인';
        if (/^\/contents\//.test(p)) {
            var f = p.replace(/^\/contents\//, '').split('?')[0].split('/'), nm = f[0] === 'data' ? f.slice(1, 3).join('/') : f[0];
            nm = nm.replace(/\.(json|enc|txt)$/, '').replace(/[0-9a-f]{8,}/g, '…');
            return (m && m !== 'GET' ? '저장 ' : '읽기 ') + nm;
        }
        if (/^@other/.test(p)) return '친구 파일 (API)';
        return '기타 ' + p.split('?')[0].split('/').slice(0, 3).join('/');
    }
    function useLog(p, m, res, free) {
        try {
            var d = JSON.parse(localStorage.getItem(USE_K) || '{}'), slot = Math.floor(Date.now() / 300000), k = REPO + ' · ' + useKind(p, m);
            d.s = d.s || {}; if (!free) { d.s[slot] = d.s[slot] || {}; d.s[slot][k] = (d.s[slot][k] || 0) + 1; }
            Object.keys(d.s).forEach(function (x) { if (+x < slot - 12) delete d.s[x]; });
            if (res && res.headers) {
                var rem = res.headers.get('x-ratelimit-remaining'), rs = res.headers.get('x-ratelimit-reset');
                if (rem !== null) { d.rem = +rem; d.lim = +(res.headers.get('x-ratelimit-limit') || 0); d.at = Date.now(); }
                if (rs) d.reset = +rs * 1000;
            }
            localStorage.setItem(USE_K, JSON.stringify(d));
        } catch (e) {}
    }
    function ghUse() {      // { rem, lim, reset(ms), top: [[종류, 횟수]…] (최근 1시간 · 이 기기) }
        var d = {}; try { d = JSON.parse(localStorage.getItem(USE_K) || '{}'); } catch (e) {}
        var sum = {}, slot = Math.floor(Date.now() / 300000);
        Object.keys(d.s || {}).forEach(function (x) { if (+x >= slot - 12) Object.keys(d.s[x]).forEach(function (k) { sum[k] = (sum[k] || 0) + d.s[x][k]; }); });
        var top = Object.keys(sum).map(function (k) { return [k, sum[k]]; }).sort(function (a, b) { return b[1] - a[1]; });
        return { rem: d.rem, lim: d.lim, at: d.at, reset: d.reset, total: top.reduce(function (a, x) { return a + x[1]; }, 0), top: top };
    }
    function rateMsg() {    // 한도에 걸렸을 때: 언제 풀리는지 + 이 기기에서 많이 쓴 것
        var u = ghUse(), when = '';
        if (u.reset && u.reset > Date.now()) { var d = new Date(u.reset), h = d.getHours(); when = ' ' + (h < 12 ? '오전 ' : '오후 ') + ((h % 12) || 12) + ':' + String(d.getMinutes()).padStart(2, '0') + '에 풀려요.'; }
        var top = u.top.slice(0, 3).map(function (x) { return x[0] + ' ' + x[1] + '번'; }).join(', ');
        return 'GitHub 사용 한도(1시간 ' + (u.lim || 5000) + '번)를 다 썼어요.' + (when || ' 잠시 뒤 다시 해 주세요.') + (top ? '\n최근 1시간 이 앱(이 기기)에서 ' + u.total + '번: ' + top : '')
            + (u.total < (u.lim || 5000) / 5 ? '\n대부분은 여기 말고 다른 곳(다른 기기 · 다른 브라우저 탭 · 홈 화면의 다른 앱)에서 쓴 거예요.' : '');
    }
    async function ghRate() {   // 지금 남은 횟수 (이 확인은 한도에 안 셈)
        var res = await fetch('https://api.github.com/rate_limit', { cache: 'no-store', headers: { Authorization: 'Bearer ' + token(), Accept: 'application/vnd.github+json' } });
        var j = await res.json(), c = (j.resources || {}).core || j.rate || {};
        return { limit: c.limit, used: c.used, remaining: c.remaining, reset: (c.reset || 0) * 1000 };
    }
    function ghLow() {      // 남은 횟수가 적으면 뒤에서 도는 확인을 줄임
        var u = ghUse(); return u.rem !== undefined && u.rem < 300 && Date.now() - (u.at || 0) < 3600000 && (!u.reset || u.reset > Date.now());
    }
    async function api(p, opts) {
        opts = opts || {};
        if (!token()) throw Object.assign(new Error('GitHub 토큰을 먼저 넣어 주세요.'), { code: 'notoken' });
        var hu = ghUse(); if (hu.rem === 0 && hu.reset && hu.reset > Date.now() && Date.now() - (hu.at || 0) < 3700000)
            throw Object.assign(new Error('GitHub 403 rate limit (기다리는 중)'), { status: 403 });
        var res = await fetch(API + OWNER + '/' + REPO + p, {
            method: opts.method || 'GET', cache: 'no-store',
            headers: Object.assign({ Authorization: 'Bearer ' + token(), Accept: 'application/vnd.github+json',
                'X-GitHub-Api-Version': '2022-11-28' }, opts.body ? { 'Content-Type': 'application/json' } : {}, opts.headers || {}),
            body: opts.body ? JSON.stringify(opts.body) : undefined
        });
        useLog(p, opts.method || 'GET', res, res.status === 304);     // 304(안 바뀜)는 한도에 안 세서 횟수엔 안 넣음
        if (opts.raw) return res;
        if (!res.ok) {
            var msg = ''; try { msg = (await res.json()).message || ''; } catch (e) {}
            throw Object.assign(new Error('GitHub ' + res.status + ' ' + msg), { status: res.status });
        }
        return res.status === 204 ? null : res.json();
    }
    var enc = function (p) { return p.split('/').map(encodeURIComponent).join('/'); };

    // 파일 읽기 → { text, sha } (없으면 null)
    var etags = {};                                      // 파일마다 마지막 ETag · 내용: 안 바뀌었으면 GitHub 가 304 → 한도에 안 셈
    async function readText(p) {
        var et = etags[p];
        var res = await api('/contents/' + enc(p) + '?ref=' + BRANCH, { raw: true, headers: et ? { 'If-None-Match': et.tag } : {} });
        if (res.status === 304 && et) return { text: et.val.text, sha: et.val.sha };
        var out = await readText2(p, res);
        var tag = res.headers.get('etag');
        if (out && tag) etags[p] = { tag: tag, val: out }; else delete etags[p];
        return out;
    }
    async function readText2(p, res) {
        if (res.status === 404) return null;
        if (!res.ok) {                                   // 403 이 권한 문제인지 사용 한도인지 알 수 있게 문구 · 남은 횟수도 붙임
            var em = ''; try { em = (await res.json()).message || ''; } catch (e) {}
            if (res.headers.get('x-ratelimit-remaining') === '0' || res.headers.get('retry-after')) em = 'rate limit ' + em;
            throw Object.assign(new Error('GitHub ' + res.status + ' ' + em), { status: res.status });
        }
        var j = await res.json();
        if (j.encoding === 'base64' && j.content) return { text: td.decode(unb64(j.content)), sha: j.sha };
        // 1MB 넘는 파일은 내용이 안 옴 → raw 로 다시
        var r2 = await api('/contents/' + enc(p) + '?ref=' + BRANCH + '&t=' + Date.now(), { raw: true, headers: { Accept: 'application/vnd.github.raw' } });
        return { text: await r2.text(), sha: j.sha };
    }
    async function readJSON(p, fallback) {
        var f = await readText(p);
        if (!f) return { data: fallback, sha: null };
        return { data: JSON.parse(td.decode(await unseal(f.text))), sha: f.sha };
    }
    // 커밋 메시지는 언제나 'update' (공개 기록에 무슨 일을 했는지 안 남게)
    async function putText(p, text, sha) {
        return api('/contents/' + enc(p), { method: 'PUT', body: Object.assign({ message: 'update', content: btoa(text), branch: BRANCH }, sha ? { sha: sha } : {}) });
    }

    // 고치기: 최신본을 받아서 mutate(data) 로 바꾸고 저장. 그 사이 AI가 먼저 저장했으면(409) 다시 받아서 한 번 더
    var queue = Promise.resolve();
    function modifyJSON(p, fallback, mutate, message) {
        var job = queue.then(async function () {
            for (var i = 0; i < 5; i++) {
                var cur = await readJSON(p, JSON.parse(JSON.stringify(fallback)));
                var next = mutate(cur.data) || cur.data;
                try {
                    await putText(p, await seal(te.encode(JSON.stringify(next, null, 1))), cur.sha);
                    return next;
                } catch (e) {
                    if (e.status !== 409 && e.status !== 422) throw e;
                    await new Promise(function (r) { setTimeout(r, 800 * (i + 1)); });
                }
            }
            throw new Error('저장이 계속 겹쳐요. 잠시 뒤 다시 해 주세요.');
        });
        queue = job.catch(function () {});
        return job;
    }

    // ---------------------------------------------------------------- 사진
    // 줄여서(긴 변 1280) JPEG → 암호화 → data/images/<이름>.enc
    async function uploadImage(file, folder) {
        var bmp = await createImageBitmap(file);
        var s = Math.min(1, 1280 / Math.max(bmp.width, bmp.height));
        var c = document.createElement('canvas');
        c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
        c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
        var blob = await new Promise(function (r) { c.toBlob(r, 'image/jpeg', 0.85); });
        var bytes = new Uint8Array(await blob.arrayBuffer());
        // 파일 이름에 시각을 남기지 않음 (무작위 이름)
        var p = 'data/images/' + (folder || 'chat') + '/' + Array.from(g.crypto.getRandomValues(new Uint8Array(10)), function (b) { return b.toString(16).padStart(2, '0'); }).join('') + '.enc';
        await putText(p, await seal(bytes), null);
        imgCache[p] = URL.createObjectURL(blob);
        return { path: p, land: c.width > c.height, url: imgCache[p] };
    }
    var imgCache = {};
    // 아무 파일(음성 등) → 암호화해서 data/<folder>/<무작위>.enc 로
    async function uploadBytes(bytes, folder, type) {
        var p = 'data/' + folder + '/' + Array.from(g.crypto.getRandomValues(new Uint8Array(10)), function (b) { return b.toString(16).padStart(2, '0'); }).join('') + '.enc';
        await putText(p, await seal(bytes), null);
        imgCache[p] = URL.createObjectURL(new Blob([bytes], { type: type || 'application/octet-stream' }));
        return { path: p, url: imgCache[p] };
    }
    var imgMiss = {}, imgWait = {};      // 없는 · 못 읽은 사진은 10분 동안 다시 안 물어봄, 같은 사진을 동시에 두 번 안 읽음 (GitHub 한도 아끼기)
    function mediaGet(p, type) {
        if (imgCache[p]) return Promise.resolve(imgCache[p]);
        if (imgMiss[p] && Date.now() - imgMiss[p] < 600000) return Promise.resolve('');
        if (imgWait[p]) return imgWait[p];
        imgWait[p] = (async function () {
            try {
                var f = await readText(p);
                if (!f) { imgMiss[p] = Date.now(); return ''; }
                imgCache[p] = URL.createObjectURL(new Blob([await unseal(f.text)], { type: type }));
                return imgCache[p];
            } catch (e) { imgMiss[p] = Date.now(); throw e; }
            finally { delete imgWait[p]; }
        })();
        return imgWait[p];
    }
    async function mediaURL(p, type) { return mediaGet(p, type || 'application/octet-stream'); }   // 암호화된 파일 → 재생/표시용 주소
    async function imageURL(p) { return mediaGet(p, 'image/jpeg'); }                               // 암호화된 사진 → 화면에 띄울 주소

    // ---------------------------------------------------------------- AI 실행 (GitHub Actions)
    // mode: chat | letter | reply | memory. 끝날 때까지 기다림 → 'success' | 'failure' | 'timeout'
    // 요청 내용(mode·date·force)은 암호화해서 보냄 → 공개 실행 기록엔 무슨 요청인지 안 보임
    async function runAI(mode, inputs) {
        var q = await seal(te.encode(JSON.stringify(Object.assign({ mode: mode }, inputs || {}))));
        var wf = '/actions/workflows/' + WORKFLOW;
        // 같은 줄(concurrency)에 기다리는 실행은 하나만 남음 → 그 사이 다른 요청(디엠 · 피드 등)이 오면 내 요청이 '취소됨'
        //   그래서 취소되면 다시 보냄 (아직 안 돌았던 거라 두 번 하지 않음). 내 실행은 번호로 정확히 따라감
        for (var tries = 0; tries < 4; tries++) {
            var before = {}, id = null, d = null;
            try { ((await api(wf + '/runs?per_page=10')).workflow_runs || []).forEach(function (r) { before[r.id] = 1; }); } catch (e) {}
            d = await api(wf + '/dispatches', { method: 'POST', body: { ref: BRANCH, inputs: { q: q }, return_run_details: true } });
            id = d && d.workflow_run_id;
            var run = null, again = false;
            for (var i = 0; i < 70; i++) {                     // 최대 약 10분 (앞에 다른 실행이 밀려 있어도)
                await new Promise(function (r) { setTimeout(r, i < 3 ? 5000 : ghLow() ? 20000 : 10000); });
                run = null;
                try {
                    run = id ? await api('/actions/runs/' + id)
                        : ((await api(wf + '/runs?event=workflow_dispatch&per_page=10')).workflow_runs || []).filter(function (r) { return !before[r.id]; }).pop();
                } catch (e) {}
                if (!run || run.status !== 'completed') continue;
                if (run.conclusion === 'cancelled' && id) { again = true; break; }
                return run.conclusion === 'success' ? 'success' : 'failure';
            }
            if (!again) return 'timeout';
        }
        return 'failure';
    }

    // AI가 저장한 뒤 바로 읽으면 옛 파일이 올 때가 있음 → updated_at 이 바뀔 때까지 몇 번 더
    async function reloadUntilChanged(p, fallback, oldStamp, tries) {
        var cur;
        for (var i = 0; i < (tries || 6); i++) {
            cur = await readJSON(p, fallback);
            if ((cur.data && cur.data.updated_at) !== oldStamp) return cur.data;
            await new Promise(function (r) { setTimeout(r, 2500); });
        }
        return cur.data;
    }

    // ---------------------------------------------------------------- 피드 친구 (다른 사람 사이트와 게시물 주고받기)
    //   공유 파일은 열쇠(vault)와 다른 "공유 열쇠"로 잠금 → 친구 코드를 받은 사람만 열 수 있음
    var shareKeys = {};
    async function aesOf(k) {
        if (shareKeys[k]) return shareKeys[k];
        var raw = unb64(k);
        if (raw.length !== 32) throw Object.assign(new Error('친구 코드가 이상해요.'), { code: 'badshare' });
        return (shareKeys[k] = await g.crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']));
    }
    async function sealWith(k, bytes) {
        var iv = g.crypto.getRandomValues(new Uint8Array(12));
        var ct = new Uint8Array(await g.crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv }, await aesOf(k), bytes));
        var out = new Uint8Array(12 + ct.length); out.set(iv, 0); out.set(ct, 12);
        return TXT + b64(out);
    }
    async function unsealWith(k, text) {
        var raw = unb64(String(text).trim().slice(TXT.length));
        return new Uint8Array(await g.crypto.subtle.decrypt({ name: 'AES-GCM', iv: raw.subarray(0, 12) }, await aesOf(k), raw.subarray(12)));
    }
    async function putFile(p, text) {          // 있으면 덮어쓰기 (겹치면 한 번 더)
        for (var i = 0; i < 3; i++) {
            var cur = null; try { cur = await readText(p); } catch (e) {}
            try { return await putText(p, text, cur && cur.sha); }
            catch (e) { if (e.status !== 409 && e.status !== 422) throw e; }
        }
    }
    async function listDir(p) {
        var res = await api('/contents/' + enc(p) + '?ref=' + BRANCH + '&t=' + Date.now(), { raw: true });
        if (!res.ok) return [];
        var j = await res.json(); return Array.isArray(j) ? j.map(function (x) { return x.name; }) : [];
    }
    // 다른 저장소(공개)의 파일 글자: 내 토큰으로 API → 안 되면 raw 주소
    async function readOther(repo, branch, p, fresh) {      // 남의(공개) 저장소 파일: GitHub 한도를 안 쓰는 raw 주소 먼저 (fresh = 내 파일 바로 비교할 때만 API)
        branch = branch || 'main';
        if (!fresh) {
            try {
                var r2 = await fetch('https://raw.githubusercontent.com/' + repo + '/' + branch + '/' + enc(p) + '?t=' + Math.floor(Date.now() / 60000), { cache: 'no-store' });
                if (r2.ok) return await r2.text();
                if (r2.status === 404) return null;            // 없는 파일 (대부분 이 경우) → API 안 부름
            } catch (e) {}
        }
        try {
            if (token()) {
                var r = await fetch(API + repo + '/contents/' + enc(p) + '?ref=' + encodeURIComponent(branch) + '&t=' + Date.now(), {
                    cache: 'no-store', headers: { Authorization: 'Bearer ' + token(), Accept: 'application/vnd.github.raw', 'X-GitHub-Api-Version': '2022-11-28' } });
                useLog('@other', 'GET', r);
                if (r.ok) return await r.text();
                if (r.status === 404) return null;
            }
        } catch (e) {}
        return null;
    }

    g.Core = {
        ghUse: ghUse, ghLow: ghLow, rateMsg: rateMsg, ghRate: ghRate,
        sealWith: sealWith, unsealWith: unsealWith, putFile: putFile, listDir: listDir, readOther: readOther, readText: readText, branch: function () { return BRANCH; },
        repo: function () { return OWNER + '/' + REPO; },
        ls: ls, restoreAuth: restoreAuth, idbPut: function (k, v) { return idb('readwrite', function (st) { return v ? st.put(v, k) : st.delete(k); }); },
        idbGet: function (k) { return idb('readonly', function (st) { return st.get(k); }); }, token: token, keyText: keyText, newKey: newKey, login: login, loginInfo: loginInfo, setLogin: setLogin,
        seal: seal, unseal: unseal, b64: b64, unb64: unb64,
        api: api, readJSON: readJSON, modifyJSON: modifyJSON,
        uploadImage: uploadImage, imageURL: imageURL, uploadBytes: uploadBytes, mediaURL: mediaURL,
        runAI: runAI, reloadUntilChanged: reloadUntilChanged
    };
})(typeof window !== 'undefined' ? window : globalThis);

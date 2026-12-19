/* 이모티콘: 내가 올린 PNG + 이름(기쁨 · 분노 …). 모든 캐릭터 공통 → data/stickers.json (암호화)
   메시지 글자는 [이모티콘: 이름] — 캐릭터도 이름을 보고 상황에 맞춰 씀 */
(function (g) {
    'use strict';
    var RE = /^\[\s*이모티콘\s*[:：]\s*([^\]]+?)\s*\]$/;
    var MAX = 320;
    var P = function () { return (opt.path && opt.path()) || 'data/stickers.json'; };   // cotalk: 캐릭터마다 따로
    var list = [], opt = {}, ready = null, freq = 1;
    var $ = function (s, r) { return (r || document).querySelector(s); };
    var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
    var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
    var norm = function (s) { return String(s || '').replace(/\s+/g, '').toLowerCase(); };
    var clean = function (s) { return String(s || '').replace(/[\[\]\n\r]/g, '').trim().slice(0, 20); };
    var say = function (t) { (opt.toast || function (x) { alert(x); })(t); };
    var SMILE = '<svg viewBox="0 0 24 24" class="pg" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M8.5 14.5a4.5 4.5 0 0 0 7 0"/><path d="M9 9.5h.01M15 9.5h.01" stroke-width="2.6"/></svg>';
    var TRASH = '<svg viewBox="0 0 24 24" class="pg" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>';

    function find(name) { var n = norm(name); return list.filter(function (x) { return norm(x.name) === n; })[0] || null; }
    function load() {
        list = []; renderGrid(); renderList();
        ready = Core.readJSON(P(), { list: [] }).then(function (r) {
            list = ((r.data || {}).list || []).filter(function (x) { return x && x.path; });
            var f = parseInt((r.data || {}).freq, 10); freq = isNaN(f) ? 1 : f; var fs = $('#stkFreq'); if (fs) fs.value = String(freq);
            renderGrid(); renderList();
            return list;
        }).catch(function () { return list; });
        return ready;
    }
    function persist() {
        var snap = list.map(function (x) { return { id: x.id, name: x.name, path: x.path }; });
        return Core.modifyJSON(P(), { list: [] }, function (d) { d.list = snap; d.freq = freq; return d; }, '이모티콘');
    }
    function url(s) { return Core.mediaURL(s.path, 'image/png'); }

    // ---------------------------------------------------------------- 채팅에 보이기
    function is(text) { return RE.test(String(text || '').trim()); }
    function nameOf(text) { var m = RE.exec(String(text || '').trim()); return m ? m[1] : ''; }
    function html(text) {
        var n = nameOf(text);
        return '<div class="pic stk" data-stk="' + esc(n) + '"><img alt="' + esc(n) + '"></div>';
    }
    function hydrate(root) {
        $$('.stk[data-stk]', root).forEach(function (el) {
            var img = $('img', el); if (img.getAttribute('src')) return;
            var go = function () {
                var s = find(el.dataset.stk);
                if (!s) { el.classList.add('gone'); el.setAttribute('data-name', el.dataset.stk); return; }
                url(s).then(function (u) { if (u) img.src = u; }).catch(function () {});
            };
            if (ready) ready.then(go); else go();
        });
    }

    // ---------------------------------------------------------------- 설정 카드
    function card() {
        return '<details class="card" id="stkCard"><summary>이모티콘<span class="sum-sub">내가 올린 이모티콘 · 이름</span></summary>' +
            '<p class="desc">투명 배경 PNG를 올리고 <b>기쁨 · 분노 · 졸림</b>처럼 상황이나 기분으로 이름을 붙여요. 채팅창 😊 버튼으로 보낼 수 있고, 캐릭터도 이름을 보고 상황에 맞춰 가끔 보내요. ' + (opt.scope || '') + '바로 저장돼요.</p>' +
            '<label class="stk-freq">캐릭터가 이모티콘 쓰는 빈도 <select id="stkFreq">' +
            [['0', '안 씀 (보내 달라고 할 때만)'], ['1', '가끔'], ['2', '자주'], ['3', '아주 자주']].map(function (o) { return '<option value="' + o[0] + '"' + (String(freq) === o[0] ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') +
            '</select></label>' +
            '<div class="stk-list" id="stkList"></div>' +
            '<button type="button" class="btn small" id="stkAdd">+ 이모티콘 올리기</button>' +
            '<input type="file" id="stkIn" accept="image/png,image/webp,image/gif,image/*" multiple hidden></details>';
    }
    function renderList() {
        var box = $('#stkList'); if (!box) return;
        box.innerHTML = list.length ? list.map(function (s, i) {
            return '<div class="stk-item" data-i="' + i + '"><span class="stk-th"><img alt=""></span>' +
                '<input type="text" class="stk-name" value="' + esc(s.name) + '" placeholder="이름 (예: 기쁨)" maxlength="20">' +
                '<button type="button" class="ic stk-del" title="삭제">' + TRASH + '</button></div>';
        }).join('') : '<p class="muted">아직 없어요.</p>';
        $$('.stk-item', box).forEach(function (row) {
            var s = list[+row.dataset.i];
            url(s).then(function (u) { if (u) $('img', row).src = u; }).catch(function () {});
        });
    }
    var saveT = null;
    function bind() {
        var box = $('#stkCard'); if (!box || box.dataset.bound) return;
        box.dataset.bound = '1';
        renderList();
        $('#stkAdd').onclick = function () { $('#stkIn').click(); };
        var fsel = $('#stkFreq'); if (fsel) { fsel.value = String(freq); fsel.onchange = function () { freq = +this.value; Promise.resolve(ready).then(persist).then(function () { say('저장했어요'); }).catch(fail); }; }
        $('#stkIn').onchange = function () { var fs = Array.prototype.slice.call(this.files); this.value = ''; if (fs.length) add(fs); };
        box.addEventListener('input', function (e) {
            if (!e.target.classList.contains('stk-name')) return;
            var s = list[+e.target.closest('.stk-item').dataset.i]; if (!s) return;
            s.name = clean(e.target.value);
            clearTimeout(saveT);
            saveT = setTimeout(function () { saveNames(); }, 900);
        });
        box.addEventListener('change', function (e) { if (e.target.classList.contains('stk-name')) { clearTimeout(saveT); saveNames(); } });
        box.addEventListener('click', function (e) {
            var del = e.target.closest('.stk-del'); if (!del) return;
            e.preventDefault();
            var i = +del.closest('.stk-item').dataset.i, s = list[i]; if (!s) return;
            var go = function () { list.splice(i, 1); renderList(); renderGrid(); persist().then(function () { say('지웠어요'); }).catch(fail); };
            if (opt.confirm) opt.confirm('‘' + (s.name || '이모티콘') + '’ 이모티콘을 지울까요?', go); else if (confirm('지울까요?')) go();
        });
    }
    function fail(e) { (opt.fail || function (x) { say(String(x && x.message || x)); })(e); }
    function saveNames() {
        var seen = {}, dup = '', empty = false;
        list.forEach(function (s) { if (!s.name) empty = true; var n = norm(s.name); if (n && seen[n]) dup = s.name; seen[n] = 1; });
        if (empty) return say('이름이 빈 이모티콘이 있어요');
        if (dup) return say('‘' + dup + '’ 이름이 겹쳐요. 다르게 지어 주세요');
        persist().then(function () { renderGrid(); }).catch(fail);
    }
    async function toPNG(file) {
        var bmp = await createImageBitmap(file);
        var s = Math.min(1, MAX / Math.max(bmp.width, bmp.height));
        var c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(bmp.width * s)); c.height = Math.max(1, Math.round(bmp.height * s));
        c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);      // 투명 배경 그대로
        var blob = await new Promise(function (r) { c.toBlob(r, 'image/png'); });
        return new Uint8Array(await blob.arrayBuffer());
    }
    async function add(files) {
        var btn = $('#stkAdd'); if (btn) { btn.disabled = true; btn.textContent = '올리는 중…'; }
        try {
            for (var i = 0; i < files.length; i++) {
                var base = clean(files[i].name.replace(/\.[a-z0-9]+$/i, ''));
                var name = base && !/^(img|image|스크린샷|screenshot)?[_\- ]?\d*$/i.test(base) && !find(base) ? base : '';
                if (!name) { var k = list.length + 1; while (find('이모티콘' + k)) k++; name = '이모티콘' + k; }
                var up = await Core.uploadBytes(await toPNG(files[i]), 'stickers', 'image/png');
                list.push({ id: 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), name: name, path: up.path });
            }
            await persist();
            renderList(); renderGrid();
            say('올렸어요. 이름을 상황 · 기분으로 바꿔 주세요');
            var last = $$('#stkList .stk-name').pop(); if (last) { last.focus(); last.select(); }
        } catch (e) { fail(e); }
        if (btn) { btn.disabled = false; btn.textContent = '+ 이모티콘 올리기'; }
    }

    // ---------------------------------------------------------------- 채팅창: 😊 → 고르기 → 한 번 더 눌러 보내기
    var pick = null;
    function renderGrid() {
        var grid = $('#stkGrid'); if (!grid) return;
        grid.innerHTML = list.length ? list.map(function (s, i) {
            return '<button type="button" class="stk-cell" data-i="' + i + '" title="' + esc(s.name) + '"><img alt=""><span>' + esc(s.name) + '</span></button>';
        }).join('') : '<p class="stk-empty">아직 이모티콘이 없어요.<br><button type="button" class="btn small" id="stkGoSet">설정에서 올리기</button></p>';
        $$('.stk-cell', grid).forEach(function (b) {
            url(list[+b.dataset.i]).then(function (u) { if (u) $('img', b).src = u; }).catch(function () {});
        });
        var go = $('#stkGoSet'); if (go) go.onclick = function () { close(); if (opt.openSettings) opt.openSettings(); };
        hidePrev();
    }
    function hidePrev() { pick = null; var p = $('#stkPrev'); if (p) p.hidden = true; $$('#stkGrid .stk-cell.on').forEach(function (b) { b.classList.remove('on'); }); }
    function open() { var p = $('#stkPanel'); if (!p) return; p.hidden = false; $('#btnStk').classList.add('on'); hidePrev(); if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); if (opt.onToggle) opt.onToggle(true); }
    function close() { var p = $('#stkPanel'); if (!p || p.hidden) return; p.hidden = true; $('#btnStk').classList.remove('on'); hidePrev(); if (opt.onToggle) opt.onToggle(false); }
    function sendPick() { if (!pick) return; var n = pick.name; hidePrev(); close(); if (opt.send) opt.send('[이모티콘: ' + n + ']'); }
    function composer() {
        var btn = $('#btnStk'), grid = $('#stkGrid'); if (!btn || !grid) return;
        btn.addEventListener('mousedown', function (e) { e.preventDefault(); });
        btn.onclick = function () { $('#stkPanel').hidden ? open() : close(); };
        grid.addEventListener('click', function (e) {
            var b = e.target.closest('.stk-cell'); if (!b) return;
            var s = list[+b.dataset.i]; if (!s) return;
            if (pick === s) return sendPick();              // 같은 걸 한 번 더 누르면 보내기
            hidePrev(); pick = s; b.classList.add('on');
            var p = $('#stkPrev'); p.hidden = false;
            $('img', p).src = $('img', b).src || '';
            $('.stk-pn', p).textContent = s.name;
        });
        $('#stkPrev').addEventListener('click', function (e) { if (e.target.closest('.stk-x')) return hidePrev(); sendPick(); });
        var input = $('#input'); if (input) input.addEventListener('focus', close);
        renderGrid();
    }

    g.Stk = { list: function () { return list.slice(); }, url: url, ready: function () { return Promise.resolve(ready); }, RE: RE, is: is, name: nameOf, html: html, hydrate: hydrate, load: load, card: card, bind: bind, composer: composer, close: close,
        init: function (o) { opt = o || {}; composer(); } };
})(window);

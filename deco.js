/* ==========================================================================
   deco.js — 채팅방 꾸미기 (이 기기에만 저장, 어떤 테마 위에도 덮어씀)
     배경: 사진 · 색 · 어둡게
     말풍선: 내 것 / 상대 것 배경색 · 글자색
   사진은 IndexedDB, 나머지는 localStorage('deco')
   ========================================================================== */
(function (g) {
    'use strict';
    // 앱마다 다른 테마 이름: plain = 그림 없이 CSS 로 그린 말풍선, imsg = 꼬리를 ::before 배경으로 그림, ktail = 꼬리를 테두리 삼각형으로 그림
    var OPT = g.DECO_OPT || { plain: [], imsg: [], ktail: [] };
    var DEF = { css: '', bgOn: false, bg: '#dfe9f1', img: false, dim: 0, me: { on: false, bg: '#ffe873', fg: '#191919' }, ai: { on: false, bg: '#ffffff', fg: '#191919' } };
    var st = load(), imgURL = '';

    function load() {
        var d = JSON.parse(JSON.stringify(DEF));
        try { var s = JSON.parse(localStorage.getItem('deco') || 'null'); if (s) { Object.assign(d, s); d.me = Object.assign({}, DEF.me, s.me); d.ai = Object.assign({}, DEF.ai, s.ai); } } catch (e) {}
        return d;
    }
    function save() { try { localStorage.setItem('deco', JSON.stringify(st)); } catch (e) {} }

    // ---------------------------------------------------------------- 사진 보관 (IndexedDB)
    function db() {
        return new Promise(function (res, rej) {
            var r = indexedDB.open('deco', 1);
            r.onupgradeneeded = function () { r.result.createObjectStore('kv'); };
            r.onsuccess = function () { res(r.result); }; r.onerror = function () { rej(r.error); };
        });
    }
    async function idb(k, v) {
        var d = await db();
        return new Promise(function (res, rej) {
            var tx = d.transaction('kv', v === undefined ? 'readonly' : 'readwrite'), os = tx.objectStore('kv');
            var rq = v === undefined ? os.get(k) : v === null ? os.delete(k) : os.put(v, k);
            rq.onsuccess = function () { res(rq.result); }; rq.onerror = function () { rej(rq.error); };
        });
    }
    function shrink(file) {      // 긴 쪽 1600px JPEG 로
        return new Promise(function (res, rej) {
            var u = URL.createObjectURL(file), im = new Image();
            im.onload = function () {
                var k = Math.min(1, 1600 / Math.max(im.naturalWidth, im.naturalHeight)), c = document.createElement('canvas');
                c.width = Math.round(im.naturalWidth * k); c.height = Math.round(im.naturalHeight * k);
                c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); URL.revokeObjectURL(u);
                c.toBlob(function (b) { b ? res(b) : rej(new Error('그림 변환 실패')); }, 'image/jpeg', 0.86);
            };
            im.onerror = function () { URL.revokeObjectURL(u); rej(new Error('사진을 못 읽었어요')); };
            im.src = u;
        });
    }

    // ---------------------------------------------------------------- CSS
    function rgb(c) { var n = parseInt(String(c).slice(1), 16) || 0; return [n >> 16 & 255, n >> 8 & 255, n & 255]; }
    function luma(c) { var r = rgb(c); return (0.299 * r[0] + 0.587 * r[1] + 0.114 * r[2]) / 255; }
    function isTheme(list) { return list.map(function (t) { return '[data-theme="' + t + '"]'; }).join(', '); }
    function not(list) { return list.map(function (t) { return ':not([data-theme="' + t + '"])'; }).join(''); }
    function css() {
        var H = 'html', out = [], hasImg = st.img && imgURL, dim = Math.max(0, Math.min(.7, +st.dim || 0));
        if (st.bgOn || hasImg) {
            var layers = [];
            if (hasImg && dim) layers.push('linear-gradient(rgba(0,0,0,' + dim + '), rgba(0,0,0,' + dim + '))');
            if (hasImg) layers.push('url("' + imgURL + '") center / cover no-repeat');
            out.push(H + ' #chat { background: ' + (layers.length ? layers.join(', ') + ', ' : '') + (st.bgOn ? st.bg : '#000') + ' !important; }');
            out.push(H + ' #chat .top.room { background: transparent !important; }');
            if (st.bgOn && !hasImg) out.push(H + ' { --bg: ' + st.bg + '; }');
            var dark = hasImg ? dim >= .3 : luma(st.bg) < .45;
            if (dark) out.push(H + ' #chat .name, ' + H + ' #chat .meta, ' + H + ' #chat .top.room .title, ' + H + ' #chat .top.room .sub { color: rgba(255,255,255,.92) !important; text-shadow: 0 1px 2px rgba(0,0,0,.35); }');
            // 아이메시지 꼬리는 바탕색으로 오려 내는 방식이라 사진 위에선 꼬리를 숨김
            if (hasImg && OPT.imsg.length) out.push(OPT.imsg.map(function (t) { return 'html[data-theme="' + t + '"] #chat .bub::before, html[data-theme="' + t + '"] #chat .bub::after'; }).join(', ') + ' { content: none !important; }');
            else if (OPT.imsg.length) out.push(OPT.imsg.map(function (t) { return 'html[data-theme="' + t + '"] #chat .bub::after'; }).join(', ') + ' { background-color: ' + st.bg + ' !important; }');
        }
        ['me', 'ai'].forEach(function (who) {
            var c = st[who]; if (!c.on) return;
            var B = H + ' #chat .row.' + who + ' .bub:not(.paycard)';
            out.push(B + ' { background-color: ' + c.bg + ' !important; color: ' + c.fg + ' !important; border-image: none !important; }');
            out.push(B + ' a, ' + B + ' small { color: inherit !important; }');
            var img = 'html' + not(OPT.plain) + ' #chat .row.' + who + ' .bub:not(.paycard)';   // 그림 말풍선 테마 → 둥근 말풍선으로
            out.push(img + ' { border-radius: 16px; border-color: transparent !important; }');
            out.push(img + '.txt::before { content: none !important; }');
            OPT.imsg.forEach(function (t) { out.push('html[data-theme="' + t + '"] #chat .row.' + who + ' .bub::before { background-color: ' + c.bg + ' !important; }'); });
            OPT.ktail.forEach(function (t) { out.push('html[data-theme="' + t + '"] #chat .row.' + who + ' .bub::before { border-' + (who === 'me' ? 'left' : 'right') + '-color: ' + c.bg + ' !important; }'); });
        });
        if (st.css) out.push('/* 내 CSS */\n' + st.css);
        return out.join('\n');
    }
    function styleEl() {
        var s = document.getElementById('decoStyle');
        if (!s) { s = document.createElement('style'); s.id = 'decoStyle'; }
        document.head.appendChild(s);     // 늘 맨 뒤 (테마 스타일보다 나중)
        return s;
    }
    async function apply() {
        if (st.img && !imgURL) {
            try { var b = await idb('img'); if (b) imgURL = URL.createObjectURL(b); else st.img = false; } catch (e) { st.img = false; }
        }
        styleEl().textContent = css();
        document.documentElement.toggleAttribute('data-deco', !!(st.bgOn || st.img || st.me.on || st.ai.on || st.css));
    }

    // ---------------------------------------------------------------- 설정 화면
    function card() {
        var col = function (id, v) { return '<input type="color" class="dc-in" id="' + id + '" value="' + v + '">'; };
        return '<details class="card" id="decoCard"><summary>채팅방 꾸미기<span class="sum-sub">배경 · 말풍선 색</span></summary>' +
            '<p class="desc">어떤 테마를 쓰든 그 위에 덮어써요. 이 기기에만 저장되고, 바꾸면 바로 적용돼요.</p>' +
            '<div class="dc-prev" id="dcPrev"><div class="dc-b ai">안녕! 오늘 뭐 해?</div><div class="dc-b me">너 생각 ㅎㅎ</div></div>' +
            '<div class="fld"><div class="lbl">배경 사진</div><div class="btns"><button type="button" class="btn small primary" id="dcImgPick">사진 고르기</button>' +
            '<button type="button" class="btn small danger" id="dcImgDel"' + (st.img ? '' : ' hidden') + '>사진 지우기</button></div>' +
            '<input type="file" id="dcImgIn" accept="image/*" hidden>' +
            '<label class="dc-range" id="dcDimF"' + (st.img ? '' : ' hidden') + '>어둡게 <input type="range" id="dcDim" min="0" max="60" step="5" value="' + Math.round((st.dim || 0) * 100) + '"><span id="dcDimV">' + Math.round((st.dim || 0) * 100) + '%</span></label></div>' +
            '<div class="fld"><label class="chk"><input type="checkbox" id="dcBgOn"' + (st.bgOn ? ' checked' : '') + '> 배경색 바꾸기</label>' +
            '<div class="dc-row">' + col('dcBg', st.bg) + '<span>배경색 (사진이 있으면 사진 뒤 · 빈 곳)</span></div></div>' +
            '<div class="fld"><label class="chk"><input type="checkbox" id="dcMeOn"' + (st.me.on ? ' checked' : '') + '> 내 말풍선 색 바꾸기</label>' +
            '<div class="dc-row">' + col('dcMeBg', st.me.bg) + '<span>말풍선</span>' + col('dcMeFg', st.me.fg) + '<span>글자</span></div></div>' +
            '<div class="fld"><label class="chk"><input type="checkbox" id="dcAiOn"' + (st.ai.on ? ' checked' : '') + '> 상대 말풍선 색 바꾸기</label>' +
            '<div class="dc-row">' + col('dcAiBg', st.ai.bg) + '<span>말풍선</span>' + col('dcAiFg', st.ai.fg) + '<span>글자</span></div></div>' +
            '<div class="fld"><div class="lbl">내 CSS</div><p class="desc">직접 쓴 CSS 를 맨 마지막에 덮어써요. 쓰는 대로 바로 적용돼요. 안 먹으면 끝에 <code>!important</code> 를 붙여 보세요.</p>' +
            '<textarea id="dcCss" class="dc-css" spellcheck="false" autocapitalize="off" autocomplete="off" placeholder="/* 예시 */\n.row.me .bub.txt { background: #ffd6e7; color: #5a2340; border-radius: 18px; }\n.row.ai .bub.txt { background: #fff; box-shadow: 0 1px 3px rgba(0,0,0,.12); }\n.name { font-weight: 700; }\n.msgs { font-family: serif; }">' + esc(st.css || '') + '</textarea>' +
            '<details class="dc-help"><summary>클래스 이름 보기</summary><table><tr><td><code>#chat</code></td><td>채팅방 화면 전체 (배경)</td></tr><tr><td><code>#chat .top.room</code></td><td>채팅방 위쪽 막대</td></tr><tr><td><code>.msgs</code></td><td>메시지 목록 (스크롤 되는 곳)</td></tr><tr><td><code>.row.me / .row.ai</code></td><td>내 메시지 줄 / 상대 메시지 줄</td></tr><tr><td><code>.row.first</code></td><td>연달아 보낸 묶음의 첫 줄</td></tr><tr><td><code>.bub</code></td><td>말풍선 전부</td></tr><tr><td><code>.bub.txt</code></td><td>글 말풍선</td></tr><tr><td><code>.pic</code></td><td>사진</td></tr><tr><td><code>.bub.voice</code></td><td>음성 메시지</td></tr><tr><td><code>.bub.callcard</code></td><td>통화 카드</td></tr><tr><td><code>.bub.paycard</code></td><td>송금 카드</td></tr><tr><td><code>.av</code></td><td>프로필 사진</td></tr><tr><td><code>.name</code></td><td>상대 이름</td></tr><tr><td><code>.meta</code></td><td>시간 · 안 읽음 숫자</td></tr><tr><td><code>.day span</code></td><td>날짜 구분 줄</td></tr><tr><td><code>.composer</code></td><td>아래 입력창 전체</td></tr><tr><td><code>.composer .field</code></td><td>글 쓰는 칸</td></tr><tr><td><code>#input</code></td><td>입력 글자</td></tr><tr><td><code>.send</code></td><td>보내기 버튼</td></tr><tr><td><code>.plus</code></td><td>+ 버튼</td></tr><tr><td><code>.tabs</code></td><td>맨 아래 탭 막대</td></tr><tr><td><code>.rx-k / .rx-i</code></td><td>말풍선 반응 (카톡 / 아이메시지)</td></tr><tr><td><code>html[data-theme=&quot;kakao&quot;] …</code></td><td>특정 테마에서만 (테마 이름: zin (부르부르) · kakao · imsg · custom)</td></tr></table>' +
            '<p class="desc">예: <code>.row.me .bub.txt { background: #ffd6e7; }</code> → 내 글 말풍선만 분홍색.<br>사파리에서 길게 눌러 <b>요소 검사</b>를 쓰면 다른 클래스도 볼 수 있어요.</p></details></div>' +
            '<div class="btns"><button type="button" class="btn small" id="dcReset">모두 처음대로</button></div>' +
            '</details>';
    }
    function prev() {
        var p = document.getElementById('dcPrev'); if (!p) return;
        var dim = st.img && imgURL ? Math.max(0, +st.dim || 0) : 0;
        p.style.background = (st.img && imgURL ? (dim ? 'linear-gradient(rgba(0,0,0,' + dim + '),rgba(0,0,0,' + dim + ')), ' : '') + 'url("' + imgURL + '") center / cover, ' : '') + (st.bgOn ? st.bg : '#e9eef3');
        var me = p.querySelector('.me'), ai = p.querySelector('.ai');
        me.style.background = st.me.on ? st.me.bg : '#ffe873'; me.style.color = st.me.on ? st.me.fg : '#191919';
        ai.style.background = st.ai.on ? st.ai.bg : '#fff'; ai.style.color = st.ai.on ? st.ai.fg : '#191919';
        document.getElementById('dcImgDel').hidden = !st.img; document.getElementById('dcDimF').hidden = !st.img;
    }
    function bind(toast) {
        var c = document.getElementById('decoCard'); if (!c) return;
        var $ = function (id) { return document.getElementById(id); };
        var upd = function () { save(); apply(); prev(); };
        prev();
        c.addEventListener('input', function (e) {
            var t = e.target, id = t.id; if (!/^dc/.test(id)) return;
            e.stopPropagation();
            if (id === 'dcBg') { st.bg = t.value; st.bgOn = true; $('dcBgOn').checked = true; }
            else if (id === 'dcMeBg' || id === 'dcMeFg') { st.me[id === 'dcMeBg' ? 'bg' : 'fg'] = t.value; st.me.on = true; $('dcMeOn').checked = true; }
            else if (id === 'dcAiBg' || id === 'dcAiFg') { st.ai[id === 'dcAiBg' ? 'bg' : 'fg'] = t.value; st.ai.on = true; $('dcAiOn').checked = true; }
            else if (id === 'dcCss') { st.css = t.value; }
            else if (id === 'dcDim') { st.dim = +t.value / 100; $('dcDimV').textContent = t.value + '%'; }
            else return;
            upd();
        });
        c.addEventListener('change', function (e) {
            var id = e.target.id; if (!/^dc/.test(id)) return;
            e.stopPropagation();
            if (id === 'dcBgOn') st.bgOn = e.target.checked;
            else if (id === 'dcMeOn') st.me.on = e.target.checked;
            else if (id === 'dcAiOn') st.ai.on = e.target.checked;
            else return;
            upd();
        });
        $('dcImgPick').onclick = function () { $('dcImgIn').click(); };
        $('dcImgIn').onchange = async function (e) {
            e.stopPropagation();
            var f = this.files[0]; this.value = ''; if (!f) return;
            try {
                var b = await shrink(f); await idb('img', b);
                if (imgURL) URL.revokeObjectURL(imgURL);
                imgURL = URL.createObjectURL(b); st.img = true; upd();
                if (toast) toast('배경 사진을 바꿨어요');
            } catch (err) { if (toast) toast('사진을 못 넣었어요: ' + (err && err.message || err), 3000); }
        };
        $('dcImgDel').onclick = async function () {
            try { await idb('img', null); } catch (e) {}
            if (imgURL) URL.revokeObjectURL(imgURL); imgURL = ''; st.img = false; upd();
        };
        $('dcReset').onclick = async function () {
            try { await idb('img', null); } catch (e) {}
            if (imgURL) URL.revokeObjectURL(imgURL); imgURL = '';
            st = JSON.parse(JSON.stringify(DEF)); upd();
            ['dcBgOn', 'dcMeOn', 'dcAiOn'].forEach(function (id) { $(id).checked = false; });
            $('dcCss').value = '';
            $('dcBg').value = st.bg; $('dcMeBg').value = st.me.bg; $('dcMeFg').value = st.me.fg; $('dcAiBg').value = st.ai.bg; $('dcAiFg').value = st.ai.fg;
            if (toast) toast('처음대로 돌렸어요');
        };
    }

    function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }

    g.Deco = { apply: apply, card: card, bind: bind };
    apply();
})(window);

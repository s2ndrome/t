/* ==========================================================================
   app.js — 화면 동작 (채팅 · 편지 · 설정)
   데이터 읽기/쓰기는 전부 Core.readJSON / Core.modifyJSON 으로만.
   콘솔에 대화 내용·토큰·열쇠를 찍지 않는다.
   ========================================================================== */
(function () {
    'use strict';
    var CHAT = 'data/chat.json', CONFIG = 'data/config.json';
    var STORE0 = function () { return { chat: [], letters: {}, memory: { summary: '', upto: '' } }; };
    var OOC_RE = /\*\s*OOC\s*[:：][\s\S]*?\*/gi;
    var PHOTO_RE = /^\(\s*사진\s*[:：]\s*([^()]+?)\s*\)$/;
    var CALL_RE = /^\[\s*(보이스톡|페이스톡)\s*\]$/;
    var TODO_RE = /^\[\s*((?:내|네|니)?\s*할\s*일|완료)\s*[:：]\s*(.+?)\s*\]$/;
    var PAY_RE = /^\[\s*송금\s*[:：]\s*([\d,]+)\s*원?\s*(?:[\/|·]\s*(.*?))?\s*\]$/;
    var WEEK = '일월화수목금토';

    var DEF = {
        ai_name: '', user_name: '', ai_photo: '', timezone: deviceTZ(),
        prompt: { main: '', character: '', scenario: '', first: '', user: '', style: '', examples: '', rules: '', format: '', note: '',
                  chat: '', letter: '', reply: '', photo: '', nudge: '' },
        lorebook: [], regex: [],
        models: { main: [], light: [] },
        think: { chat: 'high', letter: 'high' },
        temperature: 0.95, top_p: 0.95, top_k: 0, max_tokens_chat: 4096, max_tokens_letter: 8192,
        max_bubbles: 4, one_sentence: false, max_chat_replies_per_day: 60, max_letter_replies: 5,
        memory_every: 40, memory_chars: 600, history: 30, history_days: 3, lore_scan: 8, lore_budget: 4000,
        provider: 'vertex', vertex_location: 'global', youtube: true, youtube_minutes: 10,
        feed_auto: true, feed_img: false, feed_img_models: '', feed_look: '', feed_rel: '', feed_refs: [], chat_img: false, img_note: '', user_look: '', img_nsfw: false,
        nudge: false, nudge_hours: 6, nudge_quiet: '0-8', nudge_max: 2, nudge_mode: 'gap', nudge_per_day: 3, short_style: 'some', status_auto: true,
        short_every: 10, short_count: 12, short_chars: 150, web_search: false, safety: 'off',
        call_model: 'gemini-3.8-live', call_voice: 'Charon', call_ai: 'some', call_note: '', call_captions: true, call_provider: 'auto', call_location: 'us-central1', eleven_agent: '', eleven_voice: '', call_face: 'same',
        call_bargein: false, call_wait: '450', ai_real_name: '', wg_name: '', now_auto: true, loc_auto: false, song_auto: true, weather_ai: '', weather_user: '', call_first_out: '응, 여보세요?', call_first_in: '어, 받았네.',
        rp: { style: '', user_note: '', note: '', first: '', format: '', models: [], think: '', history: 20, kakao: 15, cmds: '',
              len_on: true, len_min: 700, len_max: 1200, max_tokens: 8192, web: false }
    };
    var PH = {
        chat: '짧은 말풍선 1~3개. 메신저처럼 자연스럽게.',
        letter: '손편지. 500~900자. 오늘 나눈 이야기를 떠올리며.',
        reply: '짧은 추신. 2~5문장.',
        photo: '- 아주 가끔(대화 여러 번에 한 번 정도), 상황에 어울릴 때만 사진을 보낼 수 있어. 그때는 말풍선 하나를 통째로 (사진: 무엇을 찍은 사진인지 짧은 설명) 형식으로 써. 괄호는 사진에만 써.',
        format: '- 지금은 {ai}이(가) {user}와(과) 휴대폰 메신저로 대화하는 상황이야.\n- 행동 묘사(*…*, (웃음) 같은 괄호)는 쓰지 말고, 실제로 보낼 말만 써.'
    };

    // ---------------------------------------------------------------- 상태
    var cfg = null, cfgExists = false, store = STORE0(), storeAt = 0;
    var local = [];               // 아직 저장 안 끝난 내 메시지
    var shown = 200;
    var running = false, again = false, needReply = false, saving = 0, lastSend = 0, lastType = 0, timer = null, failed = false, restarting = false;
    var WAIT = 5000, autoRetried = false, retryLater = false, filtered = false;
    function wasFiltered(since) { var f = store.filtered; return !!(f && f.at && f.at.slice(0, 19) >= since); }               // 마지막으로 보내거나 입력한 뒤 이만큼 조용하면 AI 출발
    var letterBusy = false, openLetter = null;
    var hidden = {}, revealing = false, readMark = '';   // 하나씩 보여 주기 · 읽음 표시
    var draft = null, orig = null;

    var $ = function (s, r) { return (r || document).querySelector(s); };
    var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
    var clone = function (o) { return JSON.parse(JSON.stringify(o)); };

    // ---------------------------------------------------------------- 공통 도구
    function stamp(d) {   // 2026-11-28T20:00:05+09:00 (ai.py 와 같은 모양)
        d = d || new Date();
        var p = function (n) { return String(Math.abs(n)).padStart(2, '0'); }, o = -d.getTimezoneOffset();
        return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + 'T' + p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds())
            + (o >= 0 ? '+' : '-') + p(Math.trunc(o / 60)) + ':' + p(o % 60);
    }
    var uid = function (pre) { return pre + Date.now().toString(16) + Math.random().toString(16).slice(2, 6); };
    function deviceTZ() { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Seoul'; } catch (e) { return 'Asia/Seoul'; } }
    function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
    function linkify(s) { return esc(s).replace(/https?:\/\/[^\s<]+[^\s<.,!?)\]'"]/g, function (u) { return '<a href="' + u + '" target="_blank" rel="noopener">' + u + '</a>'; }); }
    function dateLabel(day) {
        var d = new Date(day + 'T12:00:00');
        return d.getFullYear() + '년 ' + (d.getMonth() + 1) + '월 ' + d.getDate() + '일 ' + WEEK[d.getDay()] + '요일';
    }
    function timeLabel(at) {
        var h = +at.slice(11, 13), m = at.slice(14, 16);
        return (h < 12 ? '오전 ' : '오후 ') + (h % 12 || 12) + ':' + m;
    }
    function letterDay() { return stamp(new Date(Date.now() - 5 * 3600e3)).slice(0, 10); }   // 새벽 5시 전은 어제
    function visible(t) { return String(t || '').replace(OOC_RE, ' ').replace(/[ \t]*\(\s*←[^)\n]*\)/g, '').replace(/[ \t]{2,}/g, ' ').trim(); }
    function oocOnly(t) { t = String(t || ''); OOC_RE.lastIndex = 0; var has = OOC_RE.test(t); OOC_RE.lastIndex = 0; return has && !visible(t); }
    var JOSA = [['이(가)', '이', '가'], ['은(는)', '은', '는'], ['을(를)', '을', '를'], ['와(과)', '과', '와'], ['아(야)', '아', '야']];
    function names(s) {
        s = String(s || '').replace(/\{ai\}/g, C('ai_name') || 'AI').replace(/\{user\}/g, C('user_name') || '나');
        JOSA.forEach(function (j) {
            s = s.replace(new RegExp('([가-힣])' + j[0].replace(/[()]/g, '\\$&'), 'g'), function (_, ch) { return ch + ((ch.charCodeAt(0) - 0xAC00) % 28 ? j[1] : j[2]); });
        });
        return s;
    }
    function C(k) { var v = cfg && cfg[k]; return v === undefined || v === null || v === '' ? DEF[k] : v; }
    var isPC = function () { return matchMedia('(pointer: fine)').matches && !('ontouchstart' in window); };

    var toastT;
    function toast(msg, ms) {
        if (String(msg || '').length > 60) ms = Math.max(ms || 0, 7000);      // 긴 안내는 읽을 시간 있게
        var t = $('#toast'); t.textContent = msg; t.hidden = false;
        clearTimeout(toastT); toastT = setTimeout(function () { t.hidden = true; }, ms || 2000);
    }
    function errMsg(e) {
        if (e && (e.code === 'notoken' || e.code === 'nokey' || e.code === 'badkey')) return e.message;
        var m = String((e && e.message) || '');
        if (e && (e.status === 403 || e.status === 429) && /rate limit/i.test(m)) return Core.rateMsg();
        if (e && e.status === 401) return '토큰이 만료됐거나 지워졌어요. 설정 → 토큰 바꾸기로 새 토큰을 넣어 주세요. (401)';
        if (e && (e.status === 403 || e.status === 404)) return '토큰 권한(Contents·Actions 읽기/쓰기)을 확인해 주세요. (' + m.replace(/^GitHub /, '').slice(0, 80) + ')';
        return (e && e.message) || '문제가 생겼어요.';
    }
    function fail(e) {
        toast(errMsg(e), 3200);
        if (e && (e.code === 'notoken' || e.code === 'nokey' || e.code === 'badkey')) { if (e.code === 'badkey') Core.keyText(''); startSetup(); }
    }

    // 모달
    function modal(html, buttons) {
        return new Promise(function (resolve) {
            var m = $('#modal'); $('#modalBody').innerHTML = html; var bx = $('#modalBtns'); bx.innerHTML = '';
            buttons.forEach(function (b) {
                var el = document.createElement('button'); el.className = 'btn ' + (b.cls || ''); el.textContent = b.label;
                el.onclick = function () { var v = b.value; if (typeof v === 'function') v = v(); m.hidden = true; resolve(v); };
                bx.appendChild(el);
            });
            m.onclick = function (ev) { if (ev.target === m) { m.hidden = true; resolve(null); } };
            m.hidden = false;
            var f = $('textarea, input', m); if (f) { f.focus(); }
        });
    }
    function confirmBox(msg, ok, danger) {
        return modal('<p>' + esc(msg) + '</p>', [{ label: '취소', value: false }, { label: ok || '확인', value: true, cls: danger ? 'danger' : 'primary' }]);
    }
    function editBox(title, text) {
        return modal('<p><b>' + esc(title) + '</b></p><textarea id="editTa">' + esc(text) + '</textarea>',
            [{ label: '취소', value: null }, { label: '저장', cls: 'primary', value: function () { return $('#editTa').value; } }]);
    }
    function sheet(title, html) {
        $('#sheet').classList.remove('cs-ios', 'fd-sheet', 'fd-short'); feedCm = null; $('#sheetTitle').textContent = title; $('#sheetBody').innerHTML = html; $('#sheet').hidden = false; return $('#sheetBody');
    }
    $('#sheetClose').onclick = function () { $('#sheet').hidden = true; };
    $('#sheet').onclick = function (e) { if (e.target === this) this.hidden = true; };

    // 꾹 누르기 (500ms · PC 오른쪽 클릭) → 메뉴
    function longPress(root, selector, open) {
        var t = null, sx = 0, sy = 0, fired = false;
        root.addEventListener('pointerdown', function (e) {
            var el = e.target.closest(selector); if (!el || e.button > 0) return;
            fired = false; sx = e.clientX; sy = e.clientY;
            clearTimeout(t); t = setTimeout(function () { fired = true; open(el, sx, sy); }, 500);
        });
        ['pointerup', 'pointercancel', 'pointerleave'].forEach(function (n) { root.addEventListener(n, function () { clearTimeout(t); }); });
        root.addEventListener('pointermove', function (e) { if (Math.abs(e.clientX - sx) + Math.abs(e.clientY - sy) > 10) clearTimeout(t); });
        root.addEventListener('contextmenu', function (e) {
            var el = e.target.closest(selector); if (!el) return;
            e.preventDefault(); clearTimeout(t); if (!fired && $('#menu').hidden) open(el, e.clientX, e.clientY);
        });
        root.addEventListener('click', function (e) { if (fired) { e.preventDefault(); e.stopPropagation(); fired = false; } }, true);
    }

    // ---------------------------------------------------------------- 선 아이콘 (픽토그램)
    var PG = {
        plus: '<path d="M12 6v12M6 12h12"/>',
        minus: '<path d="M6 12h12"/>',
        gift: '<rect x="3.5" y="9" width="17" height="11" rx="1.5"/><path d="M2.5 6.5h19v3h-19zM12 6.5V20M12 6.5C10.5 3.5 7 3.2 7.3 5.2c.3 1.4 3 1.3 4.7 1.3M12 6.5c1.5-3 5-3.3 4.7-1.3-.3 1.4-3 1.3-4.7 1.3"/>',
        won: '<circle cx="12" cy="12" r="8.5"/><path d="m7.8 8.5 1.9 7 2.3-6 2.3 6 1.9-7M7 11.6h10"/>',
        todo: '<rect x="4" y="4" width="16" height="16" rx="5"/><path d="m8.5 12.2 2.4 2.4 4.6-5"/>',
        smile: '<circle cx="12" cy="12" r="9"/><path d="M8.5 14.5a4.5 4.5 0 0 0 7 0M9 10h.01M15 10h.01"/>',
        widget: '<rect x="3.5" y="3.5" width="7" height="7" rx="2"/><rect x="13.5" y="3.5" width="7" height="7" rx="2"/><rect x="3.5" y="13.5" width="17" height="7" rx="2"/>',
        user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
        chat: '<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/>',
        persona: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18.5 20a6.5 6.5 0 0 0-2.5-5.1"/>',
        pen: '<path d="M4 20h4L19 9l-4-4L4 16v4z"/><path d="m13.5 6.5 4 4"/>',
        book: '<path d="M4 4.5A1.5 1.5 0 0 1 5.5 3H20v15H5.5A1.5 1.5 0 0 0 4 19.5z"/><path d="M4 19.5A1.5 1.5 0 0 0 5.5 21H20"/>',
        code: '<path d="m8 7-5 5 5 5M16 7l5 5-5 5"/>',
        spark: '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6"/>',
        phone: '<path d="M5 3h3l2 5-2.5 1.5a11 11 0 0 0 5 5L14 12l5 2v3a2 2 0 0 1-2 2A16 16 0 0 1 3 5a2 2 0 0 1 2-2z"/>',
        video: '<rect x="2.5" y="6" width="13" height="12" rx="2.5"/><path d="m15.5 10.5 6-3.5v10l-6-3.5"/>',
        bell: '<path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z"/><path d="M10 21h4"/>',
        cpu: '<rect x="6" y="6" width="12" height="12" rx="2"/><path d="M10 10h4v4h-4zM9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4"/>',
        folder: '<path d="M3 6.5A1.5 1.5 0 0 1 4.5 5H9l2 2.5h8.5A1.5 1.5 0 0 1 21 9v9.5a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5z"/>',
        box: '<path d="M3 7.5 12 3l9 4.5v9L12 21l-9-4.5z"/><path d="m3 7.5 9 4.5 9-4.5M12 12v9"/>',
        device: '<rect x="6.5" y="2.5" width="11" height="19" rx="2.5"/><path d="M11 18.5h2"/>',
        palette: '<path d="M12 3a9 9 0 1 0 0 18c1 0 1.5-.7 1.5-1.5 0-1.2-1-1.5-1-2.5S13.3 15 14.5 15H17a4 4 0 0 0 4-4c0-4.4-4-8-9-8z"/><circle cx="7.5" cy="11" r="1"/><circle cx="10" cy="7" r="1"/><circle cx="15" cy="7.5" r="1"/>',
        heart: '<path d="M12 20s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7.2a4.3 4.3 0 0 1 7.5 2.6C19.5 15.4 12 20 12 20z"/>',
        image: '<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="9" cy="9" r="1.8"/><path d="m21 15-5-5L5 21"/>',
        search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>',
        mail: '<rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="m3.5 6.5 8.5 6.5 8.5-6.5"/>',
        sliders: '<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>',
        refresh: '<path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/>',
        gear: '<circle cx="12" cy="12" r="3"/><circle cx="12" cy="12" r="7"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9 7 7M17 17l2.1 2.1M4.9 19.1 7 17M17 7l2.1-2.1"/>',
        trash: '<path d="M4 7h16M9 7V4.5h6V7M6 7l1 13h10l1-13M10 11v6M14 11v6"/>',
        mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21"/>',
        micoff: '<path d="M15 9.5V6a3 3 0 0 0-5.6-1.5M9 9v2a3 3 0 0 0 4.5 2.6M18.5 11a6.5 6.5 0 0 1-1 3.4M5.5 11a6.5 6.5 0 0 0 10 5.5M12 17.5V21M3 3l18 18"/>',
        captions: '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M7 11h3M13 11h4M7 15h6M15 15h2"/>',
        flip: '<path d="M4 8h3l1.5-2h7L17 8h3v11H4z"/><path d="M9.5 13.5A2.5 2.5 0 0 1 14 12M14.5 12.5A2.5 2.5 0 0 1 10 14"/>',
        x: '<path d="M18 6 6 18M6 6l12 12"/>',
        music: '<path d="M9 18V5l11-2v13"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="17.5" cy="16" r="2.5"/>',
        note: '<path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5M9 12h7M9 16h7"/>',
        camera: '<path d="M4 8h3l1.5-2h7L17 8h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>',
        check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
        cbox: '<path d="M4 7h16v13H4zM4 7l2-3h12l2 3"/>'
    };
    function pg(n, cls) { return '<svg viewBox="0 0 24 24" class="pg' + (cls ? ' ' + cls : '') + '" aria-hidden="true">' + (PG[n] || '') + '</svg>'; }
    function menu(x, y, items) {
        var m = $('#menu'); m.innerHTML = '';
        items.forEach(function (it) {
            var b = document.createElement('button');
            if (it[2]) { b.innerHTML = pg(it[2]); b.appendChild(document.createTextNode(it[0])); } else b.textContent = it[0];
            b.onclick = function () { m.hidden = true; it[1](); }; m.appendChild(b);
        });
        m.hidden = false;
        var w = m.offsetWidth, h = m.offsetHeight;
        m.style.left = Math.max(8, Math.min(x, innerWidth - w - 8)) + 'px';
        m.style.top = Math.max(8, Math.min(y, innerHeight - h - 8)) + 'px';
    }
    document.addEventListener('pointerdown', function (e) { if (!$('#menu').hidden && !e.target.closest('#menu')) setTimeout(function () { $('#menu').hidden = true; }, 0); }, true);

    function autoGrow(ta) {
        var n = ta.value.length;
        if (n >= (ta._n || 0) && ta.scrollHeight <= ta.clientHeight + 2 && ta.style.height) { ta._n = n; return; }   // 늘어나는 중인데 아직 한 줄 안에 들어가면 그대로
        ta._n = n; ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight + 2, ta.classList.contains('big') ? 600 : 400) + 'px';
    }

    // 대화 글자 크기 (이 기기에만 저장)
    var FS = [['12.5px', '작게'], ['13.5px', '보통'], ['15px', '크게'], ['16.5px', '아주 크게']];
    function chatFS(v) {
        var OLD = { '13px': '12.5px', '14px': '13.5px', '15.5px': '15px', '17px': '16.5px' };   // 예전 크기 → 한 단계 작은 새 크기
        try { if (v) Core.ls('chat_fs', v); v = Core.ls('chat_fs') || '13.5px'; if (OLD[v]) { v = OLD[v]; Core.ls('chat_fs', v); } } catch (e) { v = v || '13.5px'; }
        document.documentElement.style.setProperty('--chat-fs', v); return v;
    }
    chatFS();

    // 화면 높이 (폰 키보드가 올라와도 입력창이 보이게)
    if (window.visualViewport) {
        var vv = window.visualViewport, rootSt = document.documentElement.style, fitRaf = 0;
        var fit = function () {
            cancelAnimationFrame(fitRaf);
            fitRaf = requestAnimationFrame(function () {
                rootSt.setProperty('--app-h', vv.height + 'px');
                rootSt.setProperty('--app-top', Math.max(0, vv.offsetTop) + 'px');
            });
        };
        vv.addEventListener('resize', fit); vv.addEventListener('scroll', fit); fit();
        // 키보드가 올라오는 동안 iOS가 늦게 스크롤하는 경우가 있어서 몇 번 더 맞춤
        document.addEventListener('focusin', function () { fit(); setTimeout(fit, 120); setTimeout(fit, 350); setTimeout(fit, 700); });
        document.addEventListener('focusout', function () { setTimeout(fit, 120); setTimeout(fit, 400); });
    }

    // ---------------------------------------------------------------- 탭
    var tab = 'chat';
    function saveView() { try { sessionStorage.setItem('view', JSON.stringify({ tab: tab, page: tab === 'settings' ? setPage : null })); } catch (e) {} }
    function lastView() { try { return JSON.parse(sessionStorage.getItem('view') || 'null'); } catch (e) { return null; } }
    var restorePage = null;
    function show(name) {
        tab = name;
        ['setup', 'rooms', 'chat', 'rp', 'letters', 'letterView', 'todo', 'feed', 'settings'].forEach(function (v) { $('#' + v).hidden = true; });
        $('#tabs').hidden = name === 'setup' || name === 'chat';     // 채팅방은 카톡처럼 전체 화면
        var on = name === 'letterView' || name === 'todo' ? 'letters' : name === 'rooms' ? 'chat' : name;
        $$('#tabs button').forEach(function (b) { b.classList.toggle('on', b.dataset.tab === on); });
        $('#' + name).hidden = false;
        $('#drawer').hidden = true;
        if (name === 'chat') { renderChat(); scrollBottom(); }
        if (name === 'rooms') renderRooms();
        if (name === 'rp') { renderRp(); rpBottom(); rpFirst(); }
        if (name === 'letters') renderLetters();
        if (name === 'todo') renderTodo();
        if (name === 'feed') renderFeed();
        if (name === 'settings') { setPage = restorePage || null; restorePage = null; renderSettings(); }
        pcAfter(name);
        saveView();
    }
    $$('#tabs button').forEach(function (b) {
        b.onclick = function () {
            if (tab === 'settings' && b.dataset.tab !== 'settings' && dirty()) {
                confirmBox('저장하지 않은 설정이 있어요. 나갈까요?', '나가기').then(function (ok) { if (ok) { draft = null; show(b.dataset.tab === 'chat' ? 'rooms' : b.dataset.tab); } });
                return;
            }
            show(b.dataset.tab === 'chat' ? 'rooms' : b.dataset.tab);
        };
    });

    // ---------------------------------------------------------------- 설치 마법사
    function startSetup() {
        show('setup');
        $('#stepToken').hidden = false; $('#stepNewKey').hidden = true; $('#stepPasteKey').hidden = true; $('#stepPw').hidden = true;
        if (Core.token()) { $('#tokenIn').value = '••••••••'; checkKeyStep(); return; }
        Core.loginInfo().then(function (j) {          // 비밀번호 로그인을 만들어 뒀으면 그걸 먼저
            if (!j || Core.token()) return;
            $('#stepPw').hidden = false; $('#stepToken').hidden = true;
            setTimeout(function () { $('#idIn').focus(); }, 50);
        });
    }
    $('#pwOk').onclick = async function () {
        var id = $('#idIn').value.trim().toLowerCase(), v = $('#pwIn').value; $('#pwErr').textContent = '';
        if (!id || !v) return;
        v = id + '\n' + v;                                 // 아이디도 잠금에 같이 씀 (어디에도 저장 안 함)
        this.disabled = true; $('#pwErr').textContent = '확인 중…';
        try {
            await Core.login(v); $('#pwIn').value = ''; $('#pwErr').textContent = '';
            try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) {}
            enter();
        } catch (e) { $('#pwErr').textContent = e.code === 'badpw' ? '아이디나 비밀번호가 틀려요.' : e.message; }
        this.disabled = false;
    };
    $('#pwIn').onkeydown = function (e) { if (e.key === 'Enter') $('#pwOk').click(); };
    $('#pwToToken').onclick = function (e) { e.preventDefault(); $('#stepPw').hidden = true; $('#stepToken').hidden = false; };
    $('#tokenOk').onclick = async function () {
        var v = $('#tokenIn').value.trim(); $('#tokenErr').textContent = '';
        if (!v || /^•+$/.test(v)) { if (Core.token()) return checkKeyStep(); $('#tokenErr').textContent = '토큰을 넣어 주세요.'; return; }
        Core.token(v); this.disabled = true;
        try { await Core.api(''); $('#tokenIn').value = '••••••••'; await checkKeyStep(); }
        catch (e) { Core.token(''); $('#tokenErr').textContent = e.status === 404 || e.status === 401 ? '이 저장소(' + Core.repo() + ')에 접근할 수 없어요. 토큰의 저장소·권한을 확인해 주세요.' : errMsg(e); }
        this.disabled = false;
    };
    async function checkKeyStep() {
        if (Core.keyText()) return enter();
        var res = await Core.api('/contents/' + CONFIG + '?t=' + Date.now(), { raw: true });
        if (res.status === 404) {
            var k = Core.newKey(); $('#newKey').textContent = k; $('#newKey').dataset.k = k;
            $('#stepNewKey').hidden = false; $('#stepPasteKey').hidden = true;
        } else { $('#stepPasteKey').hidden = false; $('#stepNewKey').hidden = true; }
    }
    $('#copyNewKey').onclick = function () { copy($('#newKey').dataset.k); };
    $('#keySaved').onchange = function () { $('#newKeyOk').disabled = !this.checked; };
    $('#newKeyOk').onclick = function () { Core.keyText($('#newKey').dataset.k); enter(true); };
    $('#keyOk').onclick = async function () {
        var v = $('#keyIn').value.replace(/\s+/g, ''); $('#keyErr').textContent = '';
        if (!v) return;
        Core.keyText(v);
        try { await Core.readJSON(CONFIG, null); $('#keyIn').value = ''; enter(); }
        catch (e) { Core.keyText(''); $('#keyErr').textContent = e.code === 'badkey' ? '열쇠가 맞지 않아요. 다시 확인해 주세요.' : errMsg(e); }
    };
    function copy(t) {
        (navigator.clipboard ? navigator.clipboard.writeText(t) : Promise.reject()).then(function () { toast('복사했어요'); }, function () {
            var ta = document.createElement('textarea'); ta.value = t; document.body.appendChild(ta); ta.select();
            try { document.execCommand('copy'); toast('복사했어요'); } catch (e) { toast('복사하지 못했어요'); } ta.remove();
        });
    }

    // ---------------------------------------------------------------- 불러오기
    async function loadAll() {
        var r = await Promise.all([Core.readJSON(CONFIG, null), Core.readJSON(CHAT, STORE0())]);
        cfg = r[0].data || {}; cfgExists = !!r[0].data;
        setStore(r[1].data);
    }
    function setStore(d) {
        store = d || STORE0(); storeAt = Date.now();
        store.chat = store.chat || []; store.letters = store.letters || {}; store.memory = store.memory || { summary: '', upto: '' };
        var have = {}; store.chat.forEach(function (m) { have[m.id] = 1; });
        local = local.filter(function (m) { return !have[m.id]; });
        badge();
    }
    async function reload(quiet) {
        try {
            var r = await Core.readJSON(CHAT, STORE0()); setStore(r.data);
            var c = await Core.readJSON(CONFIG, null); if (!draft) { cfg = c.data || {}; cfgExists = !!c.data; }
            if (tab === 'chat') renderChat(); else if (tab === 'rooms') renderRooms(); else if (tab === 'rp') renderRp(); else if (tab === 'letters') renderLetters(); else if (tab === 'todo') renderTodo(); else if (tab === 'feed') renderFeed(); else if (tab === 'letterView' && openLetter) renderLetter(openLetter);
            header(); firstMessage(); checkIncoming(store.chat.slice(-3));
        } catch (e) { if (!quiet) fail(e); }
    }
    async function enter(fresh) {
        var sv;
        try { await loadAll(); } catch (e) { return fail(e); }
        if (window.Stk) Stk.load();
        header();
        setTimeout(function () { updateGps(false); }, 2500);
        if (fresh || !cfgExists) { show('settings'); toast('먼저 이름·캐릭터·모델을 저장해 주세요', 3000); }
        else if (/^#ffreq=/.test(location.hash)) ffReqHash();   // 친구가 보낸 팔로우 요청 링크
        else if (location.hash === '#todo') show('todo');      // 위젯에서 할 일을 눌러 들어옴
        else if (location.hash === '#feed') show('feed');      // 피드 알림을 눌러 들어옴
        else if ((sv = lastView()) && sv.tab && ['rooms', 'chat', 'rp', 'letters', 'todo', 'feed', 'settings'].indexOf(sv.tab === 'letterView' ? 'letters' : sv.tab) >= 0) {   // 새로고침하면 보던 화면 그대로
            restorePage = sv.page || null; show(sv.tab === 'letterView' ? 'letters' : sv.tab); if (sv.tab === 'chat' || sv.tab === 'rooms') firstMessage();
        }
        else { show('chat'); firstMessage(); }
    }

    // 첫 메시지: 대화가 비어 있으면 캐릭터의 첫 메시지를 AI 말풍선으로 넣음
    var firstBusy = false;
    async function firstMessage() {
        var f = cfg && cfg.prompt && String(cfg.prompt.first || '').trim();
        if (!f || firstBusy || store.chat.length || local.length) return;
        firstBusy = true;
        var at = stamp(), parts = names(f).split(/\n\s*\n|\n/).map(function (s) { return s.trim(); }).filter(Boolean).slice(0, 12);
        var rows = parts.map(function (t) { return { id: uid('a'), from: 'ai', text: t, at: at, first: true }; });
        try {
            var d = await Core.modifyJSON(CHAT, STORE0(), function (d) { if (!(d.chat || []).length) { d.chat = rows; d.answered_upto = d.answered_upto || ''; } }, '첫 메시지');
            setStore(d); if (tab === 'chat') { renderChat(); scrollBottom(); }
        } catch (e) { /* 다음에 다시 */ }
        firstBusy = false;
    }

    // ---------------------------------------------------------------- 채팅: 그리기
    var avURL = '';
    // 채팅방 위 모델 버튼: 누르면 하이드로젠 · 카본 · 아르곤 · 네온 · 오푸스 5.5 중 바로 골라서 바꿈
    function modelChip() {
        var cur = ((cfg && cfg.models && cfg.models.light) || [])[0] || '';
        var m = MODELS.find(function (x) { return x[0] === cur; });
        $('#modelChip').textContent = (m ? m[1] : (cur || '모델')) + ' ▾';
    }
    $('#modelChip').onclick = function (e) {
        e.stopPropagation();
        var light = ((cfg && cfg.models && cfg.models.light) || []).slice(), cur = light[0], r = this.getBoundingClientRect();
        menu(r.left, r.bottom + 4, MODELS.map(function (m) {
            return [m[1], function () {
                if (m[0] === cur) return;
                csSet('models.light', [m[0]].concat(light.filter(function (x) { return x !== m[0]; })));
                modelChip(); toast(m[1] + '(으)로 바꿨어요', 1500);
            }, m[0] === cur ? 'check' : 'blank'];
        }));
    };
    async function header() {
        $('#topName').textContent = C('ai_name') || 'AI';
        modelChip();
        avURL = 'theme/profile.png';
        if (cfg && cfg.ai_photo) { try { avURL = (await Core.imageURL(cfg.ai_photo)) || avURL; } catch (e) {} }
        $$('img.av[data-ai]').forEach(function (i) { i.src = avURL; });
        if (tab === 'rooms') renderRooms();
        saveNotiIcon(avURL);
    }
    // 알림 아이콘용: 프사를 작은 그림으로 만들어 이 기기(IndexedDB)에만 둠 -> sw.js 가 알림 띄울 때 씀
    var notiIconFor = '';
    function saveNotiIcon(url) {
        if (!url || url === notiIconFor) return; notiIconFor = url;
        if (url === 'theme/profile.png') { Core.idbPut('noti_icon', ''); return; }
        var img = new Image();
        img.onload = function () {
            try {
                var n = 192, cv = document.createElement('canvas'), x = cv.getContext('2d'), s = Math.min(img.naturalWidth, img.naturalHeight);
                cv.width = cv.height = n;
                x.drawImage(img, (img.naturalWidth - s) / 2, (img.naturalHeight - s) / 2, s, s, 0, 0, n, n);
                Core.idbPut('noti_icon', cv.toDataURL('image/jpeg', 0.85));
            } catch (e) {}
        };
        img.src = url;
    }
    function allMsgs() {
        return store.chat.filter(function (m) { return !hidden[m.id]; }).concat(local).sort(function (a, b) { return a.at < b.at ? -1 : a.at > b.at ? 1 : 0; });
    }
    function lastPendingMine(list) {
        var upto = store.answered_upto || '';
        for (var i = list.length - 1; i >= 0; i--) {
            if (list[i]._receipt) continue;
            if (list[i].from === 'ai') return null;
            if (list[i].at > upto && !oocOnly(list[i].text)) return list[i].id;
        }
        return null;
    }
    // 아이메시지: '1' 대신 마지막으로 보낸 메시지 밑에 '전달됨' / '읽음 오후 7:42' (답장이 오면 사라짐)
    function imsgReceipt(list) {
        if (!isImsg()) return null;
        for (var j = list.length - 1; j >= 0; j--) {
            var x = list[j];
            if (x.from !== 'me') { if (x._receipt || (x.from === 'ai' && oocOnly(x.text))) continue; return null; }
            if (x._receipt || oocOnly(x.text)) continue;
            var read = x.at <= (store.answered_upto || '') || (readMark && x.at <= readMark);
            var t = read && readMark && readMark >= x.at ? timeLabel(readMark) : '';
            return { i: j, html: '<div class="imsg-read">' + (read ? '<b>읽음</b>' + (t ? ' ' + esc(t) : '') : '전달됨') + '</div>' };
        }
        return null;
    }
    function renderChat(keep) {
        var box = $('#msgs'); if (!box) return;
        var list = withReceipts(allMsgs()), start = Math.max(0, list.length - shown), html = [];
        var retryId = failed && !running ? lastPendingMine(list) : null;
        if (start > 0) html.push('<div class="more-top">위로 올리면 이전 대화</div>');
        var imR = imsgReceipt(list);
        for (var i = start; i < list.length; i++) {
            var m = list[i], prev = list[i - 1], next = list[i + 1];
            var day = m.at.slice(0, 10), newDay = !prev || i === start || prev.at.slice(0, 10) !== day;
            if (newDay) html.push('<div class="day"><span>' + dateLabel(day) + '</span></div>');
            var first = newDay || prev.from !== m.from;
            var last = !next || next.from !== m.from || next.at.slice(0, 16) !== m.at.slice(0, 16);
            html.push(rowHTML(m, first, last, m.id === retryId));
            if (imR && imR.i === i) html.push(imR.html);
        }
        if ((running && lastPendingMine(list)) || (revealing && Object.keys(hidden).length)) html.push('<div class="row ai first typing"><img class="av" data-ai src="' + esc(avURL) + '" alt=""><div class="col"><div class="name">' + esc(C('ai_name') || 'AI') + '</div><div class="line"><div class="bub"><span class="dots"><i></i><i></i><i></i></span></div></div></div></div>');
        var oldH = box.scrollHeight, oldTop = box.scrollTop;
        box.innerHTML = html.join('');
        fxScan(box);
        if (keep) box.scrollTop = box.scrollHeight - oldH + oldTop;
        loadImgs(box); giftImgs(box);
        if (window.Stk) Stk.hydrate(box);
        if (tab === 'chat' && document.visibilityState === 'visible') markSeen();
        $('#toBottom').hidden = nearBottom();
    }
    // 노래 공유: [노래: 제목 - 가수] + row.song {title, artist, art, url} → 스포티파이 카드 (나 · 캐릭터 둘 다)
    var SONG_RE = /^\[\s*노래\s*[:：]\s*([^\]]+?)\s*\]$/;
    function songOf(m) {
        var mm = SONG_RE.exec(visible(m.text) || ''), raw = mm ? mm[1] : '', k = raw.lastIndexOf(' - ');
        var s = m.song || {}, t = s.title || (k > 0 ? raw.slice(0, k) : raw).trim(), a = s.artist || (k > 0 ? raw.slice(k + 3) : '').trim();
        return { title: t, artist: a, art: s.art || '', url: s.url || 'https://open.spotify.com/search/' + encodeURIComponent((t + ' ' + a).trim()) };
    }
    function songHTML(m) {
        var s = songOf(m);
        return '<div class="bub songcard" data-song="' + esc(s.url) + '"><span class="sc-art">' + (s.art ? '<img src="' + esc(s.art) + '" alt="" referrerpolicy="no-referrer">' : pg('music')) + '</span>' +
            '<span class="sc-tx"><b>' + esc(s.title) + '</b><small>' + esc(s.artist || '노래') + '</small><em class="sc-' + songSvc(s.url)[0] + '"><i class="sc-dot"></i>' + songSvc(s.url)[1] + '에서 듣기</em></span></div>';
    }
    function songSvc(u) {
        return /music\.youtube\.com|youtube\.com|youtu\.be/.test(u || '') ? ['yt', 'YouTube Music'] : /music\.apple\.com|itunes\.apple\.com/.test(u || '') ? ['am', 'Apple Music'] : ['sp', 'Spotify'];
    }
    function jsonp(url) {         // 아이튠즈 조회는 CORS 대신 JSONP
        return new Promise(function (ok, no) {
            var cb = 'songcb' + Date.now() + Math.floor(Math.random() * 1e4), sc = document.createElement('script'), t = setTimeout(function () { done(); no(new Error('timeout')); }, 8000);
            function done() { clearTimeout(t); delete window[cb]; sc.remove(); }
            window[cb] = function (d) { done(); ok(d); };
            sc.onerror = function () { done(); no(new Error('load')); };
            sc.src = url + (url.indexOf('?') < 0 ? '?' : '&') + 'callback=' + cb; document.head.appendChild(sc);
        });
    }
    // 링크 → {title, artist, art, url}. 스포티파이 · 유튜브(뮤직) · 애플 뮤직
    async function songFromLink(v) {
        var m;
        if ((m = SP_TRACK.exec(v))) {
            var link = 'https://open.spotify.com/track/' + m[1];
            var d = await (await fetch('https://open.spotify.com/oembed?url=' + encodeURIComponent(link))).json();
            return { title: d.title || '', artist: '', art: d.thumbnail_url || '', url: link };
        }
        if ((m = /(?:music\.youtube\.com\/watch\?(?:.*&)?v=|youtube\.com\/watch\?(?:.*&)?v=|youtu\.be\/|youtube\.com\/shorts\/)([\w-]{11})/.exec(v))) {
            var yl = 'https://music.youtube.com/watch?v=' + m[1], yd = { title: '', author_name: '' };
            try { yd = await (await fetch('https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent('https://www.youtube.com/watch?v=' + m[1]))).json(); } catch (e) {}
            var yt = String(yd.title || ''), ya = String(yd.author_name || '').replace(/\s*-\s*Topic$/i, '').replace(/VEVO$/i, '').trim(), k = yt.indexOf(' - ');
            if (k > 0 && !/ - Topic$/i.test(yd.author_name || '')) { ya = yt.slice(0, k).trim(); yt = yt.slice(k + 3); }
            yt = yt.replace(/\s*[\(\[](official|mv|m\/v|lyric|audio|music video)[^\)\]]*[\)\]]/ig, '').trim();
            return { title: yt, artist: ya, art: 'https://i.ytimg.com/vi/' + m[1] + '/hqdefault.jpg', url: yl };
        }
        if (/music\.apple\.com|itunes\.apple\.com/.test(v)) {
            var id = (/[?&]i=(\d+)/.exec(v) || /\/song\/[^\/?]*\/(\d+)/.exec(v) || [])[1];
            var url = v.split(/\s/)[0];
            if (!id) return { title: '', artist: '', art: '', url: url };
            var cc = (/apple\.com\/([a-z]{2})\//.exec(v) || [, 'kr'])[1];
            var ad = await jsonp('https://itunes.apple.com/lookup?id=' + id + '&country=' + cc);
            var x = (ad.results || [])[0] || {};
            return { title: x.trackName || '', artist: x.artistName || '', art: (x.artworkUrl100 || '').replace('100x100', '300x300'), url: url };
        }
        if (/spotify\.(link|com)|youtu\.?be|music\.apple/.test(v)) return { title: '', artist: '', art: '', url: v.split(/\s/)[0] };   // 짧은 링크 · 앨범 등: 링크만
        return null;
    }
    var SP_TRACK = /open\.spotify\.com\/(?:intl-[a-z-]+\/)?track\/([A-Za-z0-9]+)/;
    function songSend() {
        var b = sheet('노래 보내기', '<div class="song-new">' +
            '<div class="sn-prev"><span class="sc-art">' + pg('music') + '</span><span class="sc-tx"><b>제목</b><small>가수</small></span></div>' +
            '<input class="sn-url" placeholder="스포티파이 · 유튜브 뮤직 · 애플 뮤직 링크 (선택)" autocomplete="off" inputmode="url">' +
            '<input class="sn-t" maxlength="80" placeholder="제목" autocomplete="off">' +
            '<input class="sn-a" maxlength="60" placeholder="가수" autocomplete="off">' +
            '<p class="sn-tip">음악 앱에서 곡의 <b>공유 → 링크 복사</b> 후 위에 붙여넣으면 제목 · 가수 · 커버가 채워져요 (스포티파이 · 유튜브 뮤직 · 애플 뮤직). 제목 · 가수만 써도 돼요 (커버 · 링크는 보낸 뒤 자동으로 찾아요).</p>' +
            '<div class="sn-btns"><button type="button" class="sn-find">스포티파이에서 찾기</button><button type="button" class="sn-go" disabled>보내기</button></div></div>');
        var u = $('.sn-url', b), t = $('.sn-t', b), a = $('.sn-a', b), go = $('.sn-go', b), art = '', link = '', seq = 0;
        function prev() {
            var p = $('.sn-prev', b);
            $('.sc-art', p).innerHTML = art ? '<img src="' + esc(art) + '" alt="" referrerpolicy="no-referrer">' : pg('music');
            $('b', p).textContent = t.value.trim() || '제목'; $('small', p).textContent = a.value.trim() || '가수';
            p.classList.toggle('on', !!t.value.trim());
            go.disabled = !t.value.trim();
        }
        u.oninput = async function () {
            var v = u.value.trim(), my = ++seq;
            if (!v) { link = ''; return; }
            if (!/^https?:\/\//.test(v) && !/\.(com|be)\//.test(v)) return;
            var got = null;
            try { got = await songFromLink(v); } catch (e) { got = undefined; }
            if (my !== seq) return;
            if (got === null) { link = ''; return toast('스포티파이 · 유튜브 뮤직 · 애플 뮤직 링크만 돼요'); }
            if (got === undefined) { link = /^https?:\/\//.test(v) ? v.split(/\s/)[0] : ''; toast('곡 정보를 못 읽었어요. 제목 · 가수를 써 주세요'); prev(); return; }
            link = got.url;
            if (got.title) t.value = got.title;
            if (got.artist) a.value = got.artist;
            art = got.art || ''; prev();
            if (!a.value.trim()) a.focus();
        };
        t.oninput = a.oninput = prev;
        $('.sn-find', b).onclick = function () { window.open('https://open.spotify.com/search/' + encodeURIComponent((t.value + ' ' + a.value).trim()), '_blank'); };
        go.onclick = async function () {
            var tt = t.value.replace(/[\[\]]/g, ' ').trim(), aa = a.value.replace(/[\[\]]/g, ' ').trim();
            if (!tt) return;
            $('#sheet').hidden = true;
            var song = { title: tt, artist: aa };
            if (art) song.art = art;
            if (link) song.url = link;
            await save({ id: uid('m'), from: 'me', text: '[노래: ' + tt + (aa ? ' - ' + aa : '') + ']', at: stamp(), song: song });
        };
        prev();
        setTimeout(function () { u.focus(); }, 50);
    }
    function rowHTML(m, first, last, retry) {
        var me = m.from === 'me', vis = visible(m.text), body = '';
        if (m.img) body += '<div class="pic' + (m.land ? ' land' : '') + '" data-img="' + esc(m.img) + '"><img alt=""' + (m._url ? ' src="' + m._url + '"' : '') + '></div>';
        if (m.video) body += vidHTML(m);
        var cm = CALL_RE.exec(vis);
        if (m.call) {
            var ck = m.call === 'face' ? (isImsg() ? 'FaceTime' : '페이스톡') : (isImsg() ? '음성 통화' : '보이스톡');
            body += '<div class="bub callcard" data-callback="' + m.call + '"><span class="ci">' + pg(m.call === 'face' ? 'video' : 'phone') + '</span><span>' +
                (m.dur ? ck + (isImsg() ? '' : ' 해요') + '<small>' + dur(m.dur) + '</small>' : '취소된 ' + ck + '<small>눌러서 다시 걸기</small>') + '</span></div>';
            vis = '';
        } else if (cm) {
            var st = { answered: '통화함', declined: '거절함', missed: '부재중' }[m.call_state] || (me ? '' : '눌러서 받기');
            body += '<div class="bub callcard" data-callback="' + (cm[1] === '페이스톡' ? 'face' : 'voice') + '"' + (me ? '' : ' data-callin="' + esc(m.id) + '"') + '><span class="ci">' +
                pg(cm[1] === '페이스톡' ? 'video' : 'phone') + '</span><span>' + (m.call_state === 'missed' || m.call_state === 'declined' ? '부재중 ' : '') + callKo(cm[1] === '페이스톡' ? 'face' : 'voice') + '<small>' + st + '</small></span></div>';
            vis = '';
        } else if (TODO_RE.test(vis)) {
            var tm = TODO_RE.exec(vis), tdone = tm[1] === '완료';
            body += '<div class="bub todocard' + (tdone ? ' done' : '') + '" data-todo="1"><span class="ci">' + pg('todo') + '</span><span>' + (tdone ? '할 일 완료' : /^[네니]/.test(tm[1]) ? josa((C('user_name') || '나') + '의 할 일에 적어 줌') : '할 일에 추가') + '<small>' + esc(tm[2]) + '</small></span></div>';
            vis = '';
        } else if (m._receipt) {
            body += receiptHTML(m);
        } else if (GIFT_RE.test(vis)) { body += giftHTML(m); vis = '';
        } else if (payOn() && PAY_RE.test(vis)) {
            body += payHTML(m, me, PAY_RE.exec(vis));
            vis = '';
        } else if (window.Stk && Stk.is(vis)) { body += Stk.html(vis); vis = '';
        } else if (SONG_RE.test(vis)) { body += songHTML(m); vis = '';
        } else if (!me && m.img && PHOTO_RE.test(vis)) { vis = '';      // 나노바나나로 만든 사진: 위에서 진짜 사진으로 보임
        } else if (!me && PHOTO_RE.test(vis)) body += '<div class="pic photo-card"><span class="cam">' + pg('camera') + '</span><span>' + esc(PHOTO_RE.exec(vis)[1]) + '</span></div>';
        else if (vis && m.tr && C('translate')) body += me
            ? '<div class="bub txt">' + linkify(m.tr) + '<span class="tr">' + esc(vis) + '</span></div>'      // 내 말: 번역(캐릭터 언어)이 크게, 내가 쓴 원문은 밑에 작게
            : '<div class="bub txt">' + linkify(vis) + '<span class="tr">' + esc(m.tr) + '</span></div>';    // 캐릭터 말: 원문 밑에 한국어 번역
        else if (vis) { var fxn = fxOf(m, vis); body += '<div class="bub txt' + (fxn === 'ink' && !inkShown[m.id] ? ' ink' : '') + '"' + (fxn ? ' data-fx="' + fxn + '" data-fxid="' + esc(m.id) + '"' : '') + '>' + linkify(vis) + (fxn === 'ink' ? '<i class="ink-dust"></i>' : '') + '</div>'; }
        if (m.audio) body += '<div class="bub voice" data-audio="' + esc(m.audio) + '"' + (m._url ? ' data-url="' + m._url + '"' : '') + '><span class="pl">▶</span><span class="wave"></span><span>' + dur(m.dur) + '</span></div>';
        if (!m.img && !m.audio && !m.video && !vis && !m.call && !cm && !(window.Stk && Stk.is(visible(m.text))) && !SONG_RE.test(visible(m.text)) && !GIFT_RE.test(visible(m.text)) && !TODO_RE.test(visible(m.text)) && !PAY_RE.test(visible(m.text)) && !m._receipt) body += '<span class="ooc" title="두 번 누르면 원문">OOC</span>';
        var unread = me && !m._receipt && m.at > (store.answered_upto || '') && m.at > readMark && !oocOnly(m.text);
        var meta = '<span class="meta">' + (unread && !isImsg() ? '<span class="one">1</span>' : '') + (m.fav ? '<span class="fav">♥</span>' : '') +
            (last ? '<span>' + timeLabel(m.at) + '</span>' : '') + '</span>';
        if (retry) meta = (filtered ? '<button class="retry wide" data-retry title="다시 받기">필터링됨 · ↻ 다시 받기</button>' : '<button class="retry" data-retry title="다시 요청">↻</button>') + meta;
        var cls = 'row ' + (me ? 'me' : 'ai') + (first ? ' first' : '') + (picked && picked[m.id] ? ' picked' : '');
        var rxv = m._receipt ? null : rxList(m), imsg = isImsg();
        if (rxv && imsg) body = body.replace(/(<div class="(?:bub|pic)[^"]*"[^>]*>)/, '$1' + rxBadges(m, rxv));
        var parts = body.split(/(?=<div class="(?:pic|bub)|<span class="ooc)/);  // 사진 + 글이면 줄 두 개
        var lines = parts.map(function (p, i) { return '<div class="line">' + p + (i === parts.length - 1 ? meta : '') + '</div>'; }).join('');
        if (rxv && !imsg) lines += rxPill(m, rxv);
        var fxr = imsg && vis && fxOf(m, vis);
        if (fxr && fxr !== 'ink') lines += '<div class="line fx-replay"><button type="button" data-replay="' + esc(m.id) + '">' + esc(names(FX_NAME[fxr] + '와(과) 함께 보냄')) + ' · <b>↻ 재생</b></button></div>';
        if (me) return '<div class="' + cls + '" data-id="' + esc(m.id) + '"><div class="col">' + lines + '</div></div>';
        return '<div class="' + cls + '" data-id="' + esc(m.id) + '">' + (first ? '<img class="av" data-ai src="' + esc(avURL) + '" alt="">' : '<span class="gap"></span>') +
            '<div class="col">' + (first ? '<div class="name">' + esc(C('ai_name') || 'AI') + '</div>' : '') + lines + '</div></div>';
    }
    var io = 'IntersectionObserver' in window ? new IntersectionObserver(function (es) {
        es.forEach(function (e) { if (e.isIntersecting) { io.unobserve(e.target); fetchImg(e.target); } });
    }, { root: null, rootMargin: '300px' }) : null;
    function loadImgs(root) { $$('.pic[data-img]', root).forEach(function (el) { if ($('img', el).src) return; io ? io.observe(el) : fetchImg(el); }); }
    async function fetchImg(el) { try { var u = await Core.imageURL(el.dataset.img); if (u) $('img', el).src = u; } catch (e) {} }
    function nearBottom() { var b = $('#msgs'); return b.scrollHeight - b.scrollTop - b.clientHeight < 120; }
    function scrollBottom() { var b = $('#msgs'); requestAnimationFrame(function () { b.scrollTop = b.scrollHeight; }); }
    $('#msgs').addEventListener('scroll', function () {
        if (this.scrollTop < 60 && allMsgs().length > shown) { shown += 100; renderChat(true); }
        $('#toBottom').hidden = nearBottom();
    });
    $('#toBottom').onclick = function () { var b = $('#msgs'); b.scrollTo({ top: b.scrollHeight, behavior: 'smooth' }); };

    // 사진 크게 보기 · OOC 두 번 누르기 · 다시 요청
    var lastTap = 0;
    $('#msgs').addEventListener('click', function (e) {
        if (selecting) {                                   // 선택 모드: 누르는 말풍선마다 고르기/빼기
            var row = e.target.closest('.row[data-id]'); if (!row) return;
            var rid = row.dataset.id; if (picked[rid]) delete picked[rid]; else picked[rid] = 1;
            row.classList.toggle('picked', !!picked[rid]); selCount(); return;
        }
        var vd = e.target.closest('.pic.vid[data-video]'); if (vd) { openVideo(vd); return; }
        if (e.target.closest('.pic.vid')) return;
        var pic = e.target.closest('.pic[data-img]');
        if (pic && $('img', pic).src) { var v = $('#viewer'); $('img', v).src = $('img', pic).src; v.hidden = false; return; }
        if (e.target.closest('[data-retry]')) { failed = false; filtered = false; runChat(); return; }
        var vb = e.target.closest('.bub.voice'); if (vb && vb.dataset.audio !== 'uploading') { playVoice(vb); return; }
        var rpl = e.target.closest('[data-replay]'); if (rpl) { var rb = $('.bub[data-fxid="' + rpl.dataset.replay + '"]'); if (rb) fxPlay(rb.dataset.fx, rb); return; }
        var ink = e.target.closest('.bub.ink'); if (ink) { inkShown[ink.dataset.fxid] = 1; ink.classList.remove('ink'); setTimeout(function () { delete inkShown[ink.dataset.fxid]; ink.classList.add('ink'); }, 6000); return; }
        var rxb = e.target.closest('[data-rx]'); if (rxb) { var rm = store.chat.find(function (r) { return r.id === rxb.dataset.rx; }); if (rm) rxWho(rm); return; }
        if (e.target.closest('.bub.todocard')) { show('todo'); return; }
        var pc = e.target.closest('.bub.paycard'); if (pc) { payOpen(pc.dataset.pay); return; }
        var gc = e.target.closest('.bub.giftcard'); if (gc) { giftOpen(gc.dataset.gift); return; }
        var sgc = e.target.closest('.bub.songcard'); if (sgc) { window.open(sgc.dataset.song, '_blank'); return; }
        var cc = e.target.closest('.bub.callcard');
        if (cc) {
            var inId = cc.dataset.callin, im = inId && store.chat.find(function (r) { return r.id === inId; });
            if (im && !im.call_state && Date.now() - new Date(im.at).getTime() < 3 * 60000) ringIn(im); else startCall(cc.dataset.callback);
            return;
        }
        if (e.target.closest('img.av[data-ai]')) { showProfile(); return; }
        var chip = e.target.closest('.ooc');
        if (chip) { var now = Date.now(); if (now - lastTap < 400) editMsg(chip.closest('.row').dataset.id); lastTap = now; }
    });
    $('#msgs').addEventListener('dblclick', function (e) { var chip = e.target.closest('.ooc'); if (chip && isPC()) editMsg(chip.closest('.row').dataset.id); });
    $('#viewer').onclick = function () { this.hidden = true; };

    // ---------------------------------------------------------------- 프로필 · 상태메시지 (캐릭터가 2~5일마다 알아서 바꿈)
    function statusText() { return ((store.status || {}).text || '').trim(); }
    function whenLabel(at) {
        if (!at) return '';
        var d = new Date(at), h = d.getHours();
        return (d.getMonth() + 1) + '월 ' + d.getDate() + '일 ' + (h < 12 ? '오전 ' : '오후 ') + (h % 12 || 12) + '시쯤';
    }
    function showProfile() {
        $('#profBg').style.backgroundImage = 'url("' + avURL + '")';
        $('#profAv').src = avURL;
        $('#profName').textContent = C('ai_name') || 'AI';
        var st = statusText(); $('#profSt').textContent = st; $('#profSt').hidden = !st;
        var b = function (k, ic, t) { return '<button data-p="' + k + '"><i>' + pg(ic) + '</i>' + t + '</button>'; };
        $('#profActs').innerHTML = b('chat', 'chat', '1:1 채팅') + b('voice', 'phone', callKo('voice')) + b('face', 'video', callKo('face'));
        $('#profile').hidden = false;
    }
    $('#profX').onclick = function () { $('#profile').hidden = true; };
    $('#profAv').onclick = function () { var v = $('#viewer'); $('img', v).src = avURL; v.hidden = false; };
    $('#profActs').onclick = function (e) {
        var b = e.target.closest('[data-p]'); if (!b) return;
        $('#profile').hidden = true;
        if (b.dataset.p === 'chat') show('chat'); else startCall(b.dataset.p);
    };
    $('#profSt').onclick = function () {      // 지난 상태메시지
        var log = (store.status_log || []).slice().reverse();
        sheet('상태메시지', '<div class="st-now"><b>' + esc(statusText() || '없음') + '</b><small>' + (store.status && store.status.at ? esc(whenLabel(store.status.at)) + ' 바꿈' : '') + '</small></div>' +
            (log.length ? '<p class="st-h">지난 상태메시지</p>' + log.map(function (x) { return '<div class="st-old"><span>' + esc(x.text) + '</span><small>' + esc(whenLabel(x.at)) + '</small></div>'; }).join('') : ''));
    };
    async function changeStatus(btn) {
        if (!cfgReady()) return;
        if (btn) btn.disabled = true;
        toast('상태메시지 정하는 중… (1분쯤)', 3000);
        var old = store.updated_at, res;
        try { res = await Core.runAI('status', {}); } catch (e) { res = 'error'; fail(e); }
        if (res === 'success') { try { setStore(await Core.reloadUntilChanged(CHAT, STORE0(), old)); } catch (e) {} }
        if (btn) btn.disabled = false;
        if (res === 'success') toast(statusText() ? '‘' + statusText() + '’' : '바꿨어요', 2500);
        else if (res !== 'error') toast('못 바꿨어요. 잠시 뒤 다시 눌러 주세요', 3000);
        var s = $('#stState'); if (s) s.innerHTML = statusInfo();
        var ps = $('.ios-prof small'); if (ps && statusText()) ps.textContent = statusText();
    }
    function statusInfo() {
        var st = store.status || {};
        return '<b>' + esc(statusText() || '아직 없어요') + '</b>' + (st.next && C('status_auto') ? '<small>다음 변경: ' + esc(whenLabel(st.next)) + '</small>' : '');
    }

    // ---------------------------------------------------------------- 채팅: 보내기
    var input = $('#input');
    var sendOn = function () { $('#btnSend').classList.toggle('mic', !input.value.trim()); };
    input.addEventListener('input', function () {
        autoGrow(input); sendOn();
        if (input.value.trim()) { lastType = Date.now(); if (needReply) arm(); }   // 아직 쓰는 중이면 AI는 기다림
    });
    input.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229 && isPC()) { e.preventDefault(); send(); }
    });
    input.addEventListener('focus', function () { if (!isPC()) document.body.classList.add('typing'); setTimeout(scrollBottom, 250); });
    input.addEventListener('blur', function () { document.body.classList.remove('typing'); });
    $('#composer').addEventListener('submit', function (e) {
        e.preventDefault();
        if (!input.value.trim()) return startRec();      // 비어 있으면 🎤 녹음
        send(); if (!isPC()) input.focus();
    });
    // 전송 버튼을 눌러도 입력창 포커스 유지 (키보드가 내려가며 화면이 밀려 탭이 빗나가는 것 방지)
    $('#btnSend').addEventListener('mousedown', function (e) { e.preventDefault(); });
    if (window.Stk) Stk.init({                              // 😊 → 이모티콘 고르기 → 한 번 더 눌러 보내기
        send: function (text) { save({ id: uid('m'), from: 'me', text: text, at: stamp() }); },
        toast: function (t) { toast(t, 2500); }, fail: fail,
        confirm: function (msg, go) { confirmBox(msg, '지우기', true).then(function (ok) { if (ok) go(); }); },
        openSettings: function () { show('settings'); openSetPage('이모티콘'); },
        onToggle: function (on) { if (on) scrollBottom(); }
    });
    $('#btnPhoto').onclick = function () {
        var r = this.getBoundingClientRect();
        menu(r.left, r.top - (payOn() ? 328 : 284), [['사진', function () { $('#photoIn').click(); }, 'image'], ['AI로 사진 만들기', aiPhotoSend, 'image'], ['동영상', function () { $('#videoIn').click(); }, 'video'], ['음성 파일', function () { $('#audioIn').click(); }, 'mic'], ['노래', songSend, 'music']].concat([['선물하기', giftSend, 'gift']]).concat(payOn() ? [['송금', paySend, 'won']] : []));
    };
    $('#audioIn').onchange = function () { var f = this.files[0]; this.value = ''; if (f) sendAudio(f); };
    $('#photoIn').onchange = function () { var f = this.files[0]; this.value = ''; if (f) sendPhoto(f); };
    $('#videoIn').onchange = function () { var f = this.files[0]; this.value = ''; if (f) sendVideo(f); };

    // ---------------------------------------------------------------- 동영상 보내기: 1분까지 · 긴 변 640px 로 줄여서 (저장소 · AI 첨부 크기 때문에)
    var VMAX = 60, VRAW = 8e6;
    function vidThumb(v) {
        var s = Math.min(1, 480 / Math.max(v.videoWidth, v.videoHeight)), c = document.createElement('canvas');
        c.width = Math.max(2, Math.round(v.videoWidth * s)); c.height = Math.max(2, Math.round(v.videoHeight * s));
        c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
        return new Promise(function (r) { c.toBlob(r, 'image/jpeg', 0.8); });
    }
    async function shrinkVideo(file, ac, onp) {
        var url = URL.createObjectURL(file), v = document.createElement('video');
        v.playsInline = true; v.preload = 'auto'; v.src = url;
        try {
            await new Promise(function (ok, no) { v.onloadeddata = ok; v.onerror = function () { no(new Error('이 영상은 열 수 없어요 (mp4 · mov 추천)')); }; });
            var dur = v.duration || 0, land = v.videoWidth >= v.videoHeight;
            await new Promise(function (ok) { v.onseeked = ok; v.currentTime = Math.min(0.2, dur / 2); setTimeout(ok, 1500); });
            var thumb = await vidThumb(v);
            if (file.size <= VRAW && dur <= VMAX + 0.5) return { blob: file, type: (file.type || 'video/mp4').split(';')[0], dur: dur, land: land, thumb: thumb };
            if (!window.MediaRecorder || !HTMLCanvasElement.prototype.captureStream) throw new Error('이 브라우저는 영상을 줄일 수 없어요. 1분 · 8MB 이하로 보내 주세요');
            var s = Math.min(1, 640 / Math.max(v.videoWidth, v.videoHeight)), c = document.createElement('canvas');
            c.width = Math.round(v.videoWidth * s / 2) * 2; c.height = Math.round(v.videoHeight * s / 2) * 2;
            var g2 = c.getContext('2d'), stream = c.captureStream(24);
            try { var src = ac.createMediaElementSource(v), dst = ac.createMediaStreamDestination(); src.connect(dst); dst.stream.getAudioTracks().forEach(function (t) { stream.addTrack(t); }); } catch (e) {}
            var mime = ['video/mp4;codecs=avc1,mp4a', 'video/mp4', 'video/webm;codecs=vp8,opus', 'video/webm'].filter(function (t) { return MediaRecorder.isTypeSupported(t); })[0] || '';
            var mr = new MediaRecorder(stream, Object.assign({ videoBitsPerSecond: 900000, audioBitsPerSecond: 64000 }, mime ? { mimeType: mime } : {})), chunks = [];
            mr.ondataavailable = function (e) { if (e.data && e.data.size) chunks.push(e.data); };
            var end = Math.min(dur, VMAX), done = new Promise(function (ok) { mr.onstop = ok; });
            v.currentTime = 0; await new Promise(function (ok) { v.onseeked = ok; setTimeout(ok, 1500); });
            try { await ac.resume(); } catch (e) {}
            try { await v.play(); } catch (e) { v.muted = true; await v.play(); }
            mr.start(1000);
            await new Promise(function (ok) {
                (function draw() {
                    g2.drawImage(v, 0, 0, c.width, c.height);
                    if (onp) onp(Math.min(99, Math.round(v.currentTime / end * 100)));
                    if (v.ended || v.currentTime >= end) return ok();
                    requestAnimationFrame(draw);
                })();
            });
            v.pause(); mr.stop(); await done;
            stream.getTracks().forEach(function (t) { t.stop(); });
            var type = (mr.mimeType || mime || 'video/webm').split(';')[0];
            return { blob: new Blob(chunks, { type: type }), type: type, dur: end, land: land, thumb: thumb, cut: dur > VMAX + 0.5 };
        } finally { URL.revokeObjectURL(url); v.removeAttribute('src'); }
    }
    async function sendVideo(file) {
        var ac = null; try { ac = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) {}   // 고른 그 순간에 만들어야 소리를 같이 담음
        var m = { id: uid('m'), from: 'me', text: '', video: 'uploading', dur: 0, at: stamp(), _vp: 0 };
        local.push(m); renderChat(); scrollBottom(); saving++; lastSend = Date.now();
        try {
            var r = await shrinkVideo(file, ac, function (p) { if (m._vp !== p) { m._vp = p; var el = $('.vid[data-vid="' + m.id + '"] .vdur'); if (el) el.textContent = '줄이는 중 ' + p + '%'; } });
            if (r.cut) toast('1분까지만 보내요');
            if (r.blob.size > 15e6) throw new Error('영상이 너무 커요. 더 짧게 보내 주세요');
            m.dur = Math.round(r.dur); m.land = r.land; m.vtype = r.type;
            if (r.thumb) { var tu = await Core.uploadBytes(new Uint8Array(await r.thumb.arrayBuffer()), 'video', 'image/jpeg'); m.vthumb = tu.path; m._turl = tu.url; }
            m._vp = 100; renderChat(true);
            var up = await Core.uploadBytes(new Uint8Array(await r.blob.arrayBuffer()), 'video', r.type);
            m.video = up.path; m._vurl = up.url;
        } catch (e) {
            saving--; local = local.filter(function (x) { return x !== m; }); renderChat();
            try { if (ac) ac.close(); } catch (x) {}
            return toast(e && e.message ? e.message : errMsg(e), 3500);
        }
        try { if (ac) ac.close(); } catch (x) {}
        saving--;
        local = local.filter(function (x) { return x !== m; });
        await save(m);
    }
    function vidHTML(m) {
        var up = m.video === 'uploading';
        return '<div class="pic vid' + (m.land === false ? '' : ' land') + '" data-vid="' + esc(m.id) + '"' + (m.vthumb && !m._turl ? ' data-img="' + esc(m.vthumb) + '"' : '') +
            (up ? '' : ' data-video="' + esc(m.video) + '" data-vtype="' + esc(m.vtype || 'video/mp4') + '"') + '><img alt=""' + (m._turl ? ' src="' + m._turl + '"' : '') + '>' +
            '<span class="vplay">' + (up ? '<i class="vspin"></i>' : '▶') + '</span><span class="vdur">' + (up ? (m._vp >= 100 ? '올리는 중…' : '줄이는 중 ' + (m._vp || 0) + '%') : dur(m.dur)) + '</span></div>';
    }
    async function openVideo(el) {
        var o = document.createElement('div'); o.className = 'vview';
        o.innerHTML = '<button type="button" class="vview-x" aria-label="닫기">' + pg('x') + '</button><div class="vview-load">불러오는 중…</div>';
        document.body.appendChild(o);
        var close = function () { var vv = $('video', o); if (vv) vv.pause(); o.remove(); };
        o.onclick = function (e) { if (e.target === o || e.target.closest('.vview-x')) close(); };
        try {
            var lm = local.filter(function (x) { return x.id === el.dataset.vid; })[0];
            var u = (lm && lm._vurl) || await Core.mediaURL(el.dataset.video, el.dataset.vtype);
            if (!o.isConnected) return;
            $('.vview-load', o).outerHTML = '<video src="' + u + '" controls autoplay playsinline></video>';
        } catch (e) { var l = $('.vview-load', o); if (l) l.textContent = '영상을 못 불러왔어요'; }
    }

    // 사진 붙여넣기 (복사한 사진 → 입력칸에 붙여넣기) · 컴퓨터에선 끌어다 놓기도
    async function pastePhoto(f) {
        var u = URL.createObjectURL(f);
        var ok = await modal('<p><b>이 사진을 보낼까요?</b></p><img src="' + u + '" alt="" style="display:block;max-width:100%;max-height:50vh;margin:8px auto 0;border-radius:10px">',
            [{ label: '취소', value: false }, { label: '보내기', value: true, cls: 'primary' }]);
        URL.revokeObjectURL(u);
        if (ok) sendPhoto(f);
    }
    function clipImage(dt) {
        var it = Array.prototype.slice.call((dt && dt.items) || []).filter(function (x) { return x.kind === 'file' && /^image\//.test(x.type); })[0];
        return it ? it.getAsFile() : Array.prototype.slice.call((dt && dt.files) || []).filter(function (f) { return /^image\//.test(f.type); })[0] || null;
    }
    document.addEventListener('paste', function (e) {
        if (tab !== 'chat' || $('#chat').hidden) return;
        var t = e.target; if (t && t !== $('#input') && /^(INPUT|TEXTAREA)$/.test(t.tagName)) return;
        var f = clipImage(e.clipboardData); if (!f) return;
        e.preventDefault(); pastePhoto(f);
    });
    document.addEventListener('dragover', function (e) { if (tab === 'chat' && e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types || [], 'Files') >= 0) e.preventDefault(); });
    document.addEventListener('drop', function (e) {
        if (tab !== 'chat') return;
        var f = clipImage(e.dataTransfer); if (!f) return;
        e.preventDefault(); pastePhoto(f);
    });

    function cfgReady() {
        var m = (cfg && cfg.models) || {};
        if (![].concat(m.main || [], m.light || []).some(function (x) { return String(x).trim(); })) {
            toast('설정 → AI 옵션에 모델 이름을 먼저 넣어 주세요', 3000); return false;
        }
        return true;
    }
    async function send(fx) {
        var text = input.value.replace(/\s+$/, '');
        if (!text.trim()) return;
        if (/^!만남/.test(text.trim()) && rpCmds()['만남']) {        // 카톡에서 !만남 → 행동 탭에서 만나는 장면 시작
            input.value = ''; autoGrow(input); sendOn(); input.blur();
            show('rp'); rpIn.value = text.trim(); return rpSend();
        }
        var m = { id: uid('m'), from: 'me', text: text.trim(), at: stamp() };
        if (typeof fx === 'string' && fx) m.fx = fx;
        input.value = ''; autoGrow(input); sendOn();
        await save(m, function () { input.value = text; autoGrow(input); sendOn(); });
    }
    // ---------------------------------------------------------------- 음성 (녹음 · 파일)
    var MAX_SEC = 300;             // 5분까지 (AI에 한 번에 보낼 수 있는 크기)
    function dur(sec) { sec = Math.round(sec || 0); return Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0'); }
    // 어떤 음성이든 16kHz 모노 WAV 로 (Gemini가 듣는 형식, 크기도 작음)
    async function toWav(blob) {
        var AC = window.AudioContext || window.webkitAudioContext, ac = new AC();
        var src = await ac.decodeAudioData(await blob.arrayBuffer());
        if (ac.close) ac.close();
        var sec = Math.min(src.duration, MAX_SEC), rate = 16000, n = Math.ceil(sec * rate);
        var off = new OfflineAudioContext(1, n, rate), node = off.createBufferSource();
        node.buffer = src; node.connect(off.destination); node.start(0, 0, sec);
        var pcm = (await off.startRendering()).getChannelData(0);
        var buf = new DataView(new ArrayBuffer(44 + n * 2)), w = function (o, t) { for (var i = 0; i < t.length; i++) buf.setUint8(o + i, t.charCodeAt(i)); };
        w(0, 'RIFF'); buf.setUint32(4, 36 + n * 2, true); w(8, 'WAVEfmt '); buf.setUint32(16, 16, true); buf.setUint16(20, 1, true); buf.setUint16(22, 1, true);
        buf.setUint32(24, rate, true); buf.setUint32(28, rate * 2, true); buf.setUint16(32, 2, true); buf.setUint16(34, 16, true); w(36, 'data'); buf.setUint32(40, n * 2, true);
        for (var i = 0; i < n; i++) { var v = Math.max(-1, Math.min(1, pcm[i])); buf.setInt16(44 + i * 2, v < 0 ? v * 0x8000 : v * 0x7fff, true); }
        return { bytes: new Uint8Array(buf.buffer), dur: sec, cut: src.duration > MAX_SEC };
    }
    async function sendAudio(blob) {
        var m = { id: uid('m'), from: 'me', text: '', audio: 'uploading', dur: 0, at: stamp() };
        local.push(m); renderChat(); scrollBottom(); saving++; lastSend = Date.now();
        try {
            var w = await toWav(blob);
            if (w.cut) toast('5분까지만 보내요');
            m.dur = w.dur;
            var up = await Core.uploadBytes(w.bytes, 'audio', 'audio/wav');
            m.audio = up.path; m._url = up.url;
        } catch (e) {
            saving--; local = local.filter(function (x) { return x !== m; }); renderChat();
            return toast(e && e.name === 'EncodingError' ? '이 음성 파일은 열 수 없어요 (mp3·m4a·wav 추천)' : errMsg(e), 3000);
        }
        saving--;
        local = local.filter(function (x) { return x !== m; });
        await save(m);
    }
    var rec = null, recT = null;
    async function startRec() {
        if (!navigator.mediaDevices || !window.MediaRecorder) return toast('이 브라우저는 녹음을 못 해요. ＋ → 음성 파일로 보내 주세요', 3000);
        var stream;
        try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
        catch (e) { return toast('마이크 권한을 허용해 주세요', 3000); }
        var chunks = [], mr = new MediaRecorder(stream), t0 = Date.now();
        rec = { mr: mr, stream: stream, send: false };
        mr.ondataavailable = function (e) { if (e.data && e.data.size) chunks.push(e.data); };
        mr.onstop = function () {
            stream.getTracks().forEach(function (t) { t.stop(); });
            clearInterval(recT); $('#composer').classList.toggle('recording', false); $('#recBar').hidden = true;
            var go = rec && rec.send; rec = null;
            if (go && chunks.length) sendAudio(new Blob(chunks, { type: mr.mimeType || 'audio/webm' }));
        };
        mr.start();
        $('#composer').classList.toggle('recording', true); $('#recBar').hidden = false; $('#recTime').textContent = '0:00';
        recT = setInterval(function () {
            var sec = (Date.now() - t0) / 1000; $('#recTime').textContent = dur(sec);
            if (sec >= MAX_SEC && rec) { rec.send = true; rec.mr.stop(); }
        }, 250);
    }
    $('#recCancel').onclick = function () { if (rec) { rec.send = false; rec.mr.stop(); } };
    $('#recSend').onclick = function () { if (rec) { rec.send = true; rec.mr.stop(); } };
    var player = null;
    function stopVoice() {
        if (player) { player.pause(); player = null; }
        $$('.bub.voice.playing').forEach(function (b) { b.classList.toggle('playing', false); $('.pl', b).textContent = '▶'; });
    }
    async function playVoice(el) {
        var was = player && player._el; stopVoice();
        if (was === el) return;
        try {
            var url = el.dataset.url || await Core.mediaURL(el.dataset.audio, 'audio/wav');
            player = new Audio(url); player._el = el;
            el.classList.toggle('playing', true); $('.pl', el).textContent = '■';
            player.onended = stopVoice;
            await player.play();
        } catch (e) { toast('재생하지 못했어요'); }
    }

    // 내 사진을 AI로 (나노바나나) — 채팅 보내기 · 게시물 올리기에서. 설정의 내 외형 · 사진 주의사항 · 세계관을 같이 써요
    var aimLast = null, aimBusy = false, aimModel = '';
    function aimDD() {            // 모델 고르기 드롭다운: [자동] + 설정에서 켠 모델들
        var ic = function (id) {
            if (!id) return '<svg viewBox="0 0 24 24"><path d="M12 3l1.8 4.6L18 9.4l-4.2 1.8L12 16l-1.8-4.8L6 9.4l4.2-1.8z"/><path d="M19 15l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z"/></svg>';
            if (/^horde/i.test(id)) return '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.5 2.6 2.5 14.4 0 17M12 3.5c-2.5 2.6-2.5 14.4 0 17"/></svg>';
            return '<svg viewBox="0 0 24 24"><rect x="3.5" y="5" width="17" height="14" rx="3"/><circle cx="9" cy="10" r="1.6"/><path d="M20.5 15.5l-4.5-4.5-8.5 8"/></svg>';
        };
        var tag = function (id) {
            if (/^horde/i.test(id)) return '<em class="aim-b free">무료</em>';
            if (/pro/i.test(id)) return '<em class="aim-b pro">⚡ PRO</em>';
            if (/lite/i.test(id)) return '<em class="aim-b lite">빠름</em>';
            return '';
        };
        var on = imgmOn(cfg), items = [''].concat(on);
        var row = function (id) {
            return '<button type="button" data-am="' + esc(id) + '"' + (id === aimModel ? ' class="on"' : '') + '>' + ic(id) +
                '<span class="aim-dn">' + esc(id ? imgmName(id) : '자동') + '<small>' + esc(id || '설정 순서대로, 안 되면 다음 모델') + '</small></span>' + tag(id) +
                (id === aimModel ? '<svg class="aim-ck" viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>' : '') + '</button>';
        };
        var g1 = items.filter(function (id) { return !/^horde/i.test(id); }), g2 = items.filter(function (id) { return /^horde/i.test(id); });
        return '<div class="aim-dd"><button type="button" class="aim-ddbtn" id="aimDd">' + ic(aimModel) + '<span>' + esc(aimModel ? imgmName(aimModel) : '모델: 자동') + '</span>' +
            '<svg class="aim-chev" viewBox="0 0 24 24"><path d="M7 10l5 5 5-5"/></svg></button>' +
            '<div class="aim-ddm" id="aimDdm" hidden>' + g1.map(row).join('') + (g2.length ? '<hr>' + g2.map(row).join('') : '') + '</div></div>';
    }
    function aimDdClose() {
        var m = document.querySelector('body > .aim-ddm'); if (m) m.remove();
        var b = document.querySelector('.aim-ddbtn.open'); if (b) b.classList.remove('open');
    }
    document.addEventListener('click', function (e) { if (!e.target.closest || (!e.target.closest('body > .aim-ddm') && !e.target.closest('.aim-ddbtn'))) aimDdClose(); }, true);
    function aimDdWire(bx) {      // 메뉴는 시트에 잘리지 않게 화면 위(body)에 띄움: 버튼 위 공간이 넉넉하면 위로, 아니면 아래로
        var btn = $('#aimDd', bx), src = $('#aimDdm', bx);
        btn.onclick = function () {
            if (document.querySelector('body > .aim-ddm')) { aimDdClose(); return; }
            var m = src.cloneNode(true), r = btn.getBoundingClientRect(), vh = window.innerHeight, up = r.top > vh - r.bottom;
            m.removeAttribute('id'); m.hidden = false;
            m.style.cssText = 'position:fixed;left:' + r.left + 'px;width:' + r.width + 'px;' + (up ? 'bottom:' + (vh - r.top + 8) + 'px;' : 'top:' + (r.bottom + 8) + 'px;') +
                'max-height:' + Math.max(160, (up ? r.top : vh - r.bottom) - 24) + 'px;z-index:9999';
            m.onclick = function (e) {
                var b = e.target.closest('[data-am]'); if (!b) return;
                aimModel = b.dataset.am; aimDdClose(); $('.aim-dd', bx).outerHTML = aimDD(); aimDdWire(bx);
            };
            document.body.appendChild(m); btn.classList.add('open');
            var on = m.querySelector('.on'); if (on) on.scrollIntoView({ block: 'nearest' });
        };
    }
    function aiPhotoBox(box, use) {
        box.innerHTML = '<div class="aim"><textarea id="aimDesc" rows="3" maxlength="600" placeholder="어떤 사진? 예: 퇴근길 버스 창밖으로 보이는 노을"></textarea>' +
            '<label class="aim-me"><input type="checkbox" id="aimMe"> 나도 사진에 나와요 (셀카 · 누가 찍어 준 사진)</label>' +
            aimDD() +
            '<div class="aim-out" id="aimOut" hidden></div><div class="aim-err" id="aimErr" hidden></div>' +
            '<div class="aim-btns"><button type="button" class="btn small" id="aimGo">만들기</button><button type="button" class="btn small primary" id="aimUse" hidden>이 사진 쓰기</button></div>' +
            '<p class="desc">1분쯤 걸려요. 설정의 ‘AI 사진 주의사항’ · ‘내 외형’ · 메인 프롬프트 · 세계관에 맞게 만들어요.</p></div>';
        var show = function (r) {
            var o = $('#aimOut', box); o.hidden = false; o.innerHTML = '<img alt="">';
            Core.imageURL(r.path).then(function (u) { $('img', o).src = u; r.url = u; }).catch(function () {});
            $('#aimUse', box).hidden = false; $('#aimGo', box).textContent = '다시 만들기'; var e = $('#aimErr', box); if (e) e.hidden = true;
        };
        var showErr = function (msg) { var e = $('#aimErr', box); if (!e) return; e.hidden = !msg; e.innerHTML = msg ? '<b>사진을 못 만들었어요</b>' + esc(msg) : ''; };
        if (aimLast) { $('#aimDesc', box).value = aimLast.desc; $('#aimMe', box).checked = aimLast.me; if (aimLast.path) show(aimLast); if (aimLast.err) showErr(aimLast.err); }
        aimDdWire(box);
        if (aimBusy) { $('#aimGo', box).disabled = true; $('#aimGo', box).textContent = '만드는 중…'; }
        $('#aimUse', box).onclick = function () { if (aimLast && aimLast.path) { var r = aimLast; aimLast = null; use(r.path, r.url); } };
        $('#aimGo', box).onclick = async function () {
            var desc = $('#aimDesc', box).value.trim(), me = $('#aimMe', box).checked, b = this;
            if (!desc) { toast('어떤 사진인지 적어 주세요'); return; }
            if (aimBusy) return;
            aimBusy = true; b.disabled = true; b.textContent = '만드는 중…'; $('#aimUse', box).hidden = true; showErr('');
            var rid = uid('im'), old = store.updated_at, res, t0 = Date.now();
            var tick = setInterval(function () {        // 기다리는 시간 보이기 (다른 데 갔다 와도 버튼이 있으면)
                var s = Math.round((Date.now() - t0) / 1000), g = document.getElementById('aimGo');
                if (g && aimBusy) g.textContent = '만드는 중… ' + Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
            }, 1000);
            aimLast = { desc: desc, me: me };
            try { res = await Core.runAI('img', { hint: desc, action: me ? 'me' : 'scene', rid: rid, model: aimModel }); } catch (e) { res = 'error'; fail(e); }
            if (res === 'success') { try { setStore(await Core.reloadUntilChanged(CHAT, STORE0(), old)); } catch (e) {} }
            var r = (store.img_mine || []).filter(function (x) { return x.id === rid; })[0];
            aimBusy = false; clearInterval(tick);
            var live = function () { var g = document.getElementById('aimGo'); return g && g.closest('.aim') ? g.closest('.aim').parentNode : null; };
            if (r && r.path) { aimLast = { desc: desc, me: me, path: r.path }; if (document.body.contains(b)) show(aimLast); else toast('AI 사진이 다 됐어요. 다시 열면 보여요', 2600); }
            else {                                      // 실패: 상자 안에 빨갛게 계속 보이고 (닫았다 열어도), 알림도
                var why = res === 'error' ? '요청을 보내지 못했어요. 인터넷 · 토큰을 확인해 주세요.'
                    : r && r.fail ? (r.why ? '이유: ' + r.why + '\n' : '') + '모델을 바꾸거나 설명을 바꿔서 다시 해 보세요. 자세한 설명은 설정 → 사용량 · 비용의 빨간 줄에 있어요.'
                    : res === 'success' ? '결과를 못 찾았어요. 잠시 뒤 다시 해 주세요.'
                    : res === 'timeout' ? '10분 넘게 끝나지 않았어요. 잠시 뒤 다시 해 주세요.'
                    : '실행이 실패했어요 (GitHub Actions). 잠시 뒤 다시 해 주세요.';
                aimLast = { desc: desc, me: me, err: why };
                var lb = live(); if (lb) { box = lb; showErr(why); }
                toast('사진을 못 만들었어요', 3000);
            }
            var g2 = document.getElementById('aimGo'); if (g2) { g2.disabled = false; g2.textContent = aimLast && aimLast.path ? '다시 만들기' : '만들기'; }
        };
    }
    function aiPhotoSend() {
        aiPhotoBox(sheet('AI로 사진 만들기', '<div id="aimBox"></div>'), function (p, u) {
            $('#sheet').hidden = true;
            save({ id: uid('m'), from: 'me', text: '', img: p, land: false, _url: u, at: stamp() });
        });
    }
    async function sendPhoto(file) {
        var url = URL.createObjectURL(file);
        var m = { id: uid('m'), from: 'me', text: '', img: 'uploading', _url: url, at: stamp() };
        local.push(m); renderChat(); scrollBottom(); saving++; lastSend = Date.now();
        try {
            var up = await Core.uploadImage(file, 'chat');
            m.img = up.path; m.land = up.land; m._url = up.url;
        } catch (e) { saving--; local = local.filter(function (x) { return x !== m; }); renderChat(); return fail(e); }
        saving--;
        local = local.filter(function (x) { return x !== m; });
        await save(m);
    }
    async function save(m, undo) {
        var ooc = oocOnly(m.text);
        if (local.indexOf(m) < 0) local.push(m);
        renderChat(); scrollBottom();
        saving++; lastSend = Date.now();
        if (!ooc) arm();
        var row = { id: m.id, from: 'me', text: m.text, at: m.at };
        if (m.fx) row.fx = m.fx;
        if (m.gift) row.gift = m.gift;
        if (m.song) row.song = m.song;
        if (m.img) { row.img = m.img; row.land = !!m.land; }
        if (m.audio) { row.audio = m.audio; row.dur = m.dur; }
        if (m.video) { row.video = m.video; row.dur = m.dur; row.vtype = m.vtype; row.land = m.land !== false; if (m.vthumb) row.vthumb = m.vthumb; }
        try {
            var d = await Core.modifyJSON(CHAT, STORE0(), function (d) { d.chat = d.chat || []; if (!d.chat.some(function (x) { return x.id === m.id; })) d.chat.push(row); }, '메시지');
            saving--;
            setStore(d); renderChat(); if (nearBottom()) scrollBottom();
            if (ooc) toast('다음 답부터 반영돼요');
            else { needReply = true; autoRetried = false; arm(); }
        } catch (e) {
            saving--;
            local = local.filter(function (x) { return x.id !== m.id; }); renderChat();
            if (undo) undo();
            fail(e);
        }
    }
    function arm() {   // 마지막으로 보내거나 입력한 뒤 5초 조용하면 한 번 (여러 개 보내도 전부 모아서)
        clearTimeout(timer);
        timer = setTimeout(function () {
            if (saving > 0 || !needReply) return;
            if (input.value.trim() && Date.now() - lastType < 15000) return arm();   // 입력칸에 쓰다 만 글이 있으면 조금 더
            needReply = false; runChat();
        }, Math.max(0, Math.max(lastSend, lastType) + WAIT - Date.now()));
    }
    // AI가 답을 쓰는 중에 또 보내면: 그 답은 취소하고 새 메시지까지 전부 읽고 다시
    async function cancelRuns() {
        restarting = true;
        try {
            for (var st of ['queued', 'in_progress']) {
                var r = await Core.api('/actions/workflows/ai.yml/runs?event=workflow_dispatch&status=' + st + '&per_page=5');
                for (var x of (r && r.workflow_runs) || []) { try { await Core.api('/actions/runs/' + x.id + '/cancel', { method: 'POST' }); } catch (e) {} }
            }
        } catch (e) {}
    }
    async function runChat() {
        if (running) { again = true; if (!restarting) cancelRuns(); return; }
        if (!cfgReady()) { failed = true; renderChat(); return; }
        running = true;
        var before = {};
        store.chat.forEach(function (m) { before[m.id] = 1; });
        try { setStore((await Core.readJSON(CHAT, STORE0())).data); } catch (e) {}
        if (!lastPendingMine(allMsgs())) {                 // 이미 답이 와 있음 / 답할 메시지 없음 → 부르지 않음
            running = false; failed = false; autoRetried = false;
            var got = store.chat.filter(function (m) { return m.from === 'ai' && !before[m.id]; });
            got.forEach(function (m) { hidden[m.id] = 1; });
            await reveal(got);
            if (tab === 'chat') { renderChat(); scrollBottom(); } else if (tab === 'rooms') renderRooms();
            if (again) { again = false; needReply = true; arm(); }
            return;
        }
        failed = false; filtered = false; readMark = stamp(); renderChat(); if (nearBottom()) scrollBottom();
        var old = store.updated_at, res, runAt = stamp().slice(0, 19);
        try { res = await Core.runAI('chat', payOn() ? null : { nopay: true, imsg: true }); } catch (e) { res = 'error'; fail(e); }
        var fresh = [];
        if (res === 'success') {
            try {
                var d = await Core.reloadUntilChanged(CHAT, STORE0(), old);
                fresh = (d.chat || []).filter(function (m) { return m.from === 'ai' && !before[m.id]; });
                fresh.forEach(function (m) { hidden[m.id] = 1; });
                setStore(d);
            } catch (e) {}
            if (!fresh.length && lastPendingMine(allMsgs())) res = 'empty';     // 실행은 끝났는데 답장이 안 생김 = AI 실패
        }
        if (res !== 'success' && !(restarting && again)) {
            try {
                var d2 = (await Core.readJSON(CHAT, STORE0())).data;
                var got2 = (d2.chat || []).filter(function (m) { return m.from === 'ai' && !before[m.id]; });
                if (got2.length) {
                    got2.forEach(function (m) { hidden[m.id] = 1; });
                    setStore(d2);
                    if (!lastPendingMine(allMsgs().concat(got2))) { fresh = got2; res = 'success'; }   // 답장이 이미 와 있었음
                }
            } catch (e) {}
        }
        if (res === 'success') {
            // 정상
        } else if (restarting && again) {
            // 일부러 취소함 → 아래에서 전부 모아 다시
        } else if (wasFiltered(runAt)) {
            failed = true; filtered = true;                // 필터링: 답장은 저장 안 됐음 → 알림 + ↻ 버튼만
            toast('필터링에 걸려서 답장을 지웠어요. ↻ 다시 받기를 눌러 주세요', 3000);
        } else if (res !== 'error' && !autoRetried) {
            autoRetried = true; retryLater = true;         // 한도(429) 등 잠깐 문제일 수 있으니 30초 뒤 한 번 더
        } else {
            failed = true;
            if (res !== 'error') toast('답장을 못 받았어요. 잠시 뒤 ↻를 눌러 주세요 (계속 안 되면 GitHub → Actions → update 기록 확인)', 3500);
        }
        if (res === 'success') autoRetried = false;
        running = false; restarting = false;
        if (retryLater) {
            retryLater = false; running = true; renderChat();            // "입력 중" 그대로 두고
            await sleep(30000); running = false;
            if (!lastPendingMine(allMsgs())) { renderChat(); return; }   // 그새 답이 왔거나 메시지가 지워짐
            return runChat();
        }
        await reveal(fresh);
        if (again) { again = false; needReply = true; lastSend = Math.max(lastSend, Date.now() - WAIT + 2500); arm(); }
        if (tab === 'chat') { var nb = nearBottom(); renderChat(); if (nb || res === 'success') scrollBottom(); }
        else if (tab === 'rooms') renderRooms();
    }
    // 답장 말풍선을 한 번에 말고 하나씩: 글 길이만큼 "입력 중…" 보여 준 뒤 하나 띄우고, 다음 것
    var sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
    async function reveal(rows) {
        if (!rows.length) return;
        revealing = true;
        for (var i = 0; i < rows.length; i++) {
            if (tab === 'chat' && document.visibilityState === 'visible') {
                var n = visible(rows[i].text).length;
                renderChat(); if (nearBottom()) scrollBottom();
                await sleep(i === 0 ? 500 : Math.min(2600, Math.max(n <= 4 ? 450 : 700, 300 + n * 55)));   // 단답은 빨리
            }
            delete hidden[rows[i].id];
            if (tab === 'chat') { var nb = nearBottom(); renderChat(); if (nb) scrollBottom(); }
            else if (tab === 'rooms') renderRooms();
        }
        revealing = false; badge();
        checkIncoming(rows);
    }

    // ---------------------------------------------------------------- 채팅: 꾹 누르기 메뉴
    longPress($('#msgs'), '.bub, .pic, .ooc', function (el, x, y) {
        var id = el.closest('.row').dataset.id, m = store.chat.find(function (r) { return r.id === id; });
        if (!m) return;
        if (selecting) return;
        var group = store.chat.filter(function (r) { return r.from === m.from && r.at === m.at; });   // 같은 답장 한 번에 온 말풍선들
        var items = [
            [m.fav ? '하트 빼기' : '하트', function () { change(id, function (r) { if (r.fav) delete r.fav; else r.fav = true; }); }, 'heart'],
            ['수정', function () { editMsg(id); }],
            ['복사', function () { copy(visible(m.text) || m.text || ''); }],
            ['삭제', function () { confirmBox('이 말풍선을 지울까요?', '삭제', true).then(function (ok) { if (ok) change(id, null); }); }]
        ];
        if (m.from === 'ai' && group.length > 1) items.push(['답장 통째로 삭제 (' + group.length + '개)', function () {
            confirmBox('이 답장의 말풍선 ' + group.length + '개를 모두 지울까요?', '삭제', true).then(function (ok) {
                if (ok) removeIds(group.map(function (r) { return r.id; }));
            });
        }]);
        if (m.call) items.unshift(['통화 내용 보기', function () { showCalls(id); }, 'note']);
        items.push(['여러 개 선택', function () { startSelect(id); }]);
        if (m._receipt) return menu(x, y, items);
        rxOpen(el, id, items, x, y);
    });

    // ---------------------------------------------------------------- 말풍선 반응 (카톡: 공감 · 아이메시지: 탭백)
    // r.react = { me: 'heart', ai: 'like' }  — 값은 종류 이름이거나 이모지 한 글자
    function isImsg() { return document.documentElement.getAttribute('data-theme') === 'imsg'; }
    var RX_K = ['heart', 'like', 'check', 'laugh', 'wow', 'sad'], RX_I = ['heart', 'like', 'dislike', 'haha', 'emph', 'ask'];
    var RX_TO_K = { dislike: 'sad', haha: 'laugh', emph: 'wow', ask: 'wow' }, RX_TO_I = { check: 'like', laugh: 'haha', wow: 'emph', sad: 'dislike' };
    var RX_NAME = { heart: '하트', like: '좋아요', check: '체크', laugh: '웃겨요', wow: '놀라워요', sad: '슬퍼요', dislike: '싫어요', haha: '하하', emph: '강조', ask: '물음표' };
    var RX_EMOJI = ['😀', '😂', '🥹', '😍', '🥰', '😘', '😎', '🤔', '😮', '😭', '😡', '🥺', '🙏', '👏', '🔥', '💯', '🎉', '💕', '💔', '🤍', '✨', '🌙', '🍀', '👀'];
    function rxK(v) { return RX_K.indexOf(v) >= 0 ? v : RX_TO_K[v] || v; }
    function rxI(v) { return RX_I.indexOf(v) >= 0 ? v : RX_TO_I[v] || v; }
    var KI = {
        heart: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="12" fill="#ff3b6b"/><path d="M12 17.6s-5.4-3.3-5.4-7a2.9 2.9 0 0 1 5.4-1.5 2.9 2.9 0 0 1 5.4 1.5c0 3.7-5.4 7-5.4 7z" fill="#fff"/></svg>',
        like: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="12" fill="#8b5cf6"/><path d="M7 11h2.3v6.4H7zM10.4 17.4V11l2.6-4.2c.9 0 1.5.8 1.3 1.7l-.5 2.2h3c.8 0 1.4.8 1.2 1.6l-1 4c-.2.6-.7 1.1-1.4 1.1z" fill="#fff"/></svg>',
        check: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="12" fill="#2f8bff"/><path d="m7.2 12.4 3.2 3.2 6.4-6.6" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
        laugh: '😆', wow: '😮', sad: '😥'
    };
    var II = {
        heart: '<svg viewBox="0 0 24 24"><path d="M12 20.3S3.5 15.2 3.5 9.2A4.6 4.6 0 0 1 12 6.7a4.6 4.6 0 0 1 8.5 2.5c0 6-8.5 11.1-8.5 11.1z" fill="currentColor"/></svg>',
        like: '<svg viewBox="0 0 24 24"><path d="M4 10.5h3.4v9.3H4zM8.8 19.8v-9.3l3.7-6c1.3 0 2.2 1.2 1.9 2.5l-.7 3.1h4.4c1.2 0 2 1.1 1.7 2.3l-1.5 5.8c-.3.9-1.1 1.6-2 1.6z" fill="currentColor"/></svg>',
        dislike: '<svg viewBox="0 0 24 24" style="transform:rotate(180deg)"><path d="M4 10.5h3.4v9.3H4zM8.8 19.8v-9.3l3.7-6c1.3 0 2.2 1.2 1.9 2.5l-.7 3.1h4.4c1.2 0 2 1.1 1.7 2.3l-1.5 5.8c-.3.9-1.1 1.6-2 1.6z" fill="currentColor"/></svg>',
        haha: '<b class="ha">HA<br>HA</b>', emph: '<b class="em">!!</b>', ask: '<b class="em">?</b>'
    };
    function rxList(m) {
        var r = m.react; if (!r) return null;
        var out = []; if (r.ai) out.push({ who: 'ai', v: r.ai }); if (r.me) out.push({ who: 'me', v: r.me });
        return out.length ? out : null;
    }
    function rxIconK(v) { v = rxK(v); return '<span class="rk-ic">' + (KI[v] || v) + '</span>'; }
    function rxIconI(v) { v = rxI(v); return II[v] ? '<span class="ri-g">' + II[v] + '</span>' : '<span class="ri-e">' + esc(v) + '</span>'; }
    function rxPill(m, list) {
        var seen = {}, ic = '';
        list.forEach(function (x) { var k = rxK(x.v); if (!seen[k]) { seen[k] = 1; ic += rxIconK(k); } });
        return '<div class="line rx-line"><button type="button" class="rx-k' + (m.react.me ? ' mine' : '') + '" data-rx="' + esc(m.id) + '">' + ic + '<span class="rk-n">' + list.length + '</span></button></div>';
    }
    function rxBadges(m, list) {
        return '<span class="rx-i-wrap" data-rx="' + esc(m.id) + '">' + list.map(function (x, i) {
            return '<span class="rx-i ' + (x.who === 'me' ? 'me' : 'them') + (i ? ' second' : '') + (II[rxI(x.v)] ? '' : ' emo') + '">' + rxIconI(x.v) + '</span>';
        }).join('') + '</span>';
    }
    function rxSet(id, v) {
        change(id, function (r) {
            r.react = r.react || {};
            if (r.react.me === v) delete r.react.me; else r.react.me = v;
            if (!Object.keys(r.react).length) delete r.react;
        });
    }
    function rxClose() {
        var b = $('#rxBar'), d = $('#rxDim'), l = $('.rx-lift');
        if (b) b.remove(); if (d) d.remove(); if (l) l.remove();
        $$('.row.rx-hold').forEach(function (r) { r.classList.remove('rx-hold'); });
    }
    function rxOpen(el, id, items, x, y) {
        rxClose();
        var m = store.chat.find(function (r) { return r.id === id; }), mine = m && m.react && m.react.me;
        var imsg = isImsg(), set = imsg ? RX_I : RX_K, row = el.closest('.row'), r = el.getBoundingClientRect();
        var bar = document.createElement('div'); bar.id = 'rxBar'; bar.className = imsg ? 'rx-bar-i' : 'rx-bar-k';
        bar.innerHTML = set.map(function (k) {
            return '<button type="button" data-v="' + k + '" class="' + (mine && (imsg ? rxI(mine) : rxK(mine)) === k ? 'on' : '') + '" aria-label="' + RX_NAME[k] + '">' + (imsg ? rxIconI(k) : rxIconK(k)) + '</button>';
        }).join('') + (imsg ? '<button type="button" data-v="+" class="' + (mine && set.indexOf(rxI(mine)) < 0 ? 'on' : '') + '" aria-label="이모지">' + (mine && set.indexOf(rxI(mine)) < 0 ? '<span class="ri-e">' + esc(mine) + '</span>' : '<span class="ri-plus">☺︎<i>+</i></span>') + '</button>' : '');
        if (imsg) {   // 아이메시지: 뒤를 흐리게 하고 말풍선을 띄움
            var dim = document.createElement('div'); dim.id = 'rxDim'; document.body.appendChild(dim);
            var lift = el.cloneNode(true); lift.classList.add('rx-lift');
            lift.style.cssText = 'position:fixed;left:' + r.left + 'px;top:' + r.top + 'px;width:' + r.width + 'px;margin:0;z-index:41;';
            document.body.appendChild(lift); row.classList.add('rx-hold');
            dim.onclick = rxClose;
        }
        document.body.appendChild(bar);
        var bw = bar.offsetWidth, bh = bar.offsetHeight, me = row.classList.contains('me');
        var left = imsg ? (me ? r.right - bw : r.left) : (innerWidth - bw) / 2;
        var top = r.top - bh - (imsg ? 30 : 8);
        if (top < 60) top = r.bottom + 10;
        bar.style.left = Math.max(8, Math.min(left, innerWidth - bw - 8)) + 'px'; bar.style.top = top + 'px';
        bar.onclick = function (e) {
            var b = e.target.closest('button'); if (!b) return;
            if (b.dataset.v === '+') return rxEmoji(id, bar);
            rxClose(); $('#menu').hidden = true; rxSet(id, b.dataset.v);
        };
        var below = top > r.top ? top + bh + 8 : r.bottom + 8;
        menu(imsg ? (me ? r.right - 200 : r.left) : x, below, items);
        if (imsg) $('#menu').classList.add('imsg-menu'); else $('#menu').classList.remove('imsg-menu');
    }
    function rxEmoji(id, bar) {
        $('#menu').hidden = true;
        bar.classList.add('emoji');
        bar.innerHTML = RX_EMOJI.map(function (e) { return '<button type="button" data-e="' + e + '">' + e + '</button>'; }).join('');
        var bw = bar.offsetWidth; bar.style.left = Math.max(8, Math.min(parseFloat(bar.style.left), innerWidth - bw - 8)) + 'px';
        bar.onclick = function (ev) { var b = ev.target.closest('button'); if (!b) return; rxClose(); rxSet(id, b.dataset.e); };
    }
    document.addEventListener('pointerdown', function (e) {
        if ($('#rxBar') && !e.target.closest('#rxBar') && !e.target.closest('#menu')) setTimeout(rxClose, 0);
    }, true);
    $('#menu').addEventListener('click', function () { setTimeout(rxClose, 0); });
    function rxWho(m) {   // 공감한 사람 (카톡) / 반응 (아이메시지)
        var list = rxList(m) || [], imsg = isImsg();
        var row = function (x) {
            var nm = x.who === 'me' ? (C('user_name') || '나') : (C('ai_name') || 'AI');
            var av = x.who === 'me' ? '<span class="rw-av me">' + esc(nm.slice(0, 1)) + '</span>' : '<img class="rw-av" data-ai src="' + esc(avURL) + '" alt="">';
            return '<div class="rw-row">' + av + '<span class="rw-n">' + esc(nm) + (x.who === 'me' ? ' <small>나</small>' : '') + '</span>' + (imsg ? '<span class="rx-i ' + (x.who === 'me' ? 'me' : 'them') + ' flat">' + rxIconI(x.v) + '</span>' : rxIconK(x.v)) + '</div>';
        };
        var tabs = '';
        if (!imsg) {
            var cnt = {}; list.forEach(function (x) { var k = rxK(x.v); cnt[k] = (cnt[k] || 0) + 1; });
            tabs = '<div class="rw-tabs"><span class="on">전체 ' + list.length + '</span>' + Object.keys(cnt).map(function (k) { return '<span>' + rxIconK(k) + ' ' + cnt[k] + '</span>'; }).join('') + '</div>';
        }
        sheet(imsg ? '반응' : '공감한 친구', '<div class="rw ' + (imsg ? 'i' : 'k') + '">' + tabs + list.map(row).join('') + '</div>');
    }

    // ---------------------------------------------------------------- 아이메시지 특수 효과 (말풍선 · 화면)
    var FX_BUBBLE = ['slam', 'loud', 'gentle', 'ink'];
    var FX_SCREEN = ['echo', 'spotlight', 'balloons', 'confetti', 'love', 'lasers', 'fireworks', 'celebration'];
    var FX_NAME = { slam: '충격 효과', loud: '강하게', gentle: '부드럽게', ink: '비밀 잉크', echo: '메아리', spotlight: '스포트라이트', balloons: '풍선',
        confetti: '색종이', love: '하트', lasers: '레이저', fireworks: '불꽃놀이', celebration: '축하' };
    var FX_SEND = { slam: '충격 효과로 보냄', loud: '강하게 보냄', gentle: '부드럽게 보냄', ink: '비밀 잉크로 보냄' };
    var FX_AUTO = [[/생일\s*축하/, 'balloons'], [/새해\s*복|해피\s*뉴\s*이어|happy new year/i, 'fireworks'], [/축하(해|합니다|드려|한다)|congrat/i, 'confetti'], [/pew\s*pew|퓨퓨/i, 'lasers']];
    var fxPlayed = {}, inkShown = {}, fxBoot = Date.now();
    function fxOf(m, vis) {
        if (!isImsg()) return '';
        if (m.fx && FX_NAME[m.fx]) return m.fx;
        for (var i = 0; i < FX_AUTO.length; i++) if (FX_AUTO[i][0].test(vis || '')) return FX_AUTO[i][1];
        return '';
    }
    function fxScan(box) {   // 방금 온(또는 보낸) 효과 메시지만 한 번 재생
        $$('.bub[data-fx]', box).forEach(function (b) {
            var id = b.dataset.fxid, m = allMsgs().find(function (r) { return r.id === id; });
            if (!m || fxPlayed[id] || b.dataset.fx === 'ink') return;
            fxPlayed[id] = 1;
            if (Date.now() - new Date(m.at).getTime() < 90000 && Date.now() - fxBoot > 1500) setTimeout(function () { var nb = $('.bub[data-fxid="' + id + '"]'); if (nb) fxPlay(b.dataset.fx, nb); }, 120);
        });
    }
    function fxPlay(name, bub, layerIn) {
        if (FX_BUBBLE.indexOf(name) >= 0) {
            bub.classList.remove('fx-' + name); void bub.offsetWidth; bub.classList.add('fx-' + name);
            if (name === 'slam') { var ms = $('#msgs'); ms.classList.remove('fx-shake'); void ms.offsetWidth; ms.classList.add('fx-shake'); }
            setTimeout(function () { bub.classList.remove('fx-' + name); }, 2600);
            return;
        }
        return fxScreen(name, bub, layerIn);
    }
    function fxScreen(name, bub, layerIn) {   // 화면 효과: 캔버스 한 장 위에 그림. 반환값 = 멈추기
        var layer = layerIn || document.body, W = layer === document.body ? innerWidth : layer.clientWidth, H = layer === document.body ? innerHeight : layer.clientHeight;
        var wrap = document.createElement('div'); wrap.className = 'fx-layer fx-' + name + (layerIn ? ' inside' : '');
        var cv = document.createElement('canvas'), dpr = Math.min(2, devicePixelRatio || 1);
        cv.width = W * dpr; cv.height = H * dpr; cv.style.width = W + 'px'; cv.style.height = H + 'px';
        wrap.appendChild(cv); layer.appendChild(wrap);
        var g = cv.getContext('2d'); g.scale(dpr, dpr);
        var lr = layer === document.body ? { left: 0, top: 0 } : layer.getBoundingClientRect();
        var br = bub ? bub.getBoundingClientRect() : { left: W / 2 - 60, top: H / 2 - 20, width: 120, height: 40 };
        var bx = br.left - lr.left + br.width / 2, by = br.top - lr.top + br.height / 2;
        var dark = { lasers: 1, fireworks: 1, celebration: 1, spotlight: 1 }[name];
        var t0 = performance.now(), DUR = layerIn ? 1e9 : (name === 'echo' ? 3200 : 4200), parts = [], stop = false;
        var COL = ['#ff3b30', '#ff9500', '#ffcc00', '#34c759', '#0a84ff', '#5e5ce6', '#ff2d55', '#bf5af2'];
        var rnd = function (a, b) { return a + Math.random() * (b - a); };
        var txt = bub ? (bub.innerText || '').slice(0, 40) : '';
        function spawn(t) {
            if (name === 'confetti' && parts.length < 160) for (var i = 0; i < 4; i++) parts.push({ x: rnd(0, W), y: -10, vx: rnd(-.6, .6), vy: rnd(1.5, 3.4), r: rnd(0, 6.3), vr: rnd(-.15, .15), w: rnd(6, 11), h: rnd(3, 6), c: COL[i * 2 % 8 + (Math.random() < .5 ? 1 : 0)] });
            if (name === 'balloons' && parts.length < 14 && Math.random() < .05) parts.push({ x: rnd(20, W - 20), y: H + 60, vy: rnd(1.4, 2.4), s: rnd(26, 40), c: COL[Math.floor(rnd(0, 8))], ph: rnd(0, 6) });
            if (name === 'fireworks' && Math.random() < .035) { var fx0 = rnd(W * .15, W * .85), fy0 = rnd(H * .12, H * .45), c = COL[Math.floor(rnd(0, 8))]; for (var k = 0; k < 70; k++) { var a = k / 70 * 6.283, sp = rnd(1.5, 4.2); parts.push({ x: fx0, y: fy0, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 1, c: c }); } }
            if (name === 'celebration' && parts.length < 220) for (var j = 0; j < 3; j++) parts.push({ x: W + 5, y: rnd(-10, H * .3), vx: rnd(-4.5, -2), vy: rnd(1, 3), life: 1, s: rnd(1.5, 3.4) });
            if (name === 'echo' && parts.length < 60 && Math.random() < .5) parts.push({ x: rnd(-40, W), y: rnd(0, H), vx: rnd(2, 6), s: rnd(.45, 1), a: 0 });
            if (name === 'love' && !parts.length) parts.push({ s: 0 });
        }
        function heart(x, y, s, c) { g.save(); g.translate(x, y); g.scale(s / 30, s / 30); g.beginPath(); g.moveTo(0, 9); g.bezierCurveTo(-30, -10, -12, -30, 0, -14); g.bezierCurveTo(12, -30, 30, -10, 0, 9); g.fillStyle = c; g.fill(); g.restore(); }
        function frame(now) {
            if (stop) return;
            var t = now - t0, k = Math.min(1, t / 400), out = layerIn ? 1 : Math.max(0, Math.min(1, (DUR - t) / 500));
            g.clearRect(0, 0, W, H);
            if (dark) { g.fillStyle = 'rgba(0,0,0,' + (name === 'spotlight' ? .78 : .82) * k * out + ')'; g.fillRect(0, 0, W, H); }
            if (name === 'spotlight') { var sx = bx + Math.sin(t / 900) * 30, sy = by + Math.cos(t / 1100) * 12; g.save(); g.globalCompositeOperation = 'destination-out'; var gr = g.createRadialGradient(sx, sy, 10, sx, sy, Math.max(90, br.width * .8)); gr.addColorStop(0, 'rgba(0,0,0,1)'); gr.addColorStop(.75, 'rgba(0,0,0,.9)'); gr.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = gr; g.beginPath(); g.arc(sx, sy, Math.max(90, br.width * .8), 0, 6.3); g.fill(); g.restore(); }
            if (name === 'lasers') { g.save(); g.globalCompositeOperation = 'lighter'; for (var L = 0; L < 7; L++) { var ang = t / 700 + L * .9, c2 = COL[L % 8]; g.strokeStyle = c2; g.globalAlpha = .55 * k * out; g.lineWidth = 3 + (L % 3) * 2; g.shadowColor = c2; g.shadowBlur = 18; g.beginPath(); g.moveTo(bx, by); g.lineTo(bx + Math.cos(ang) * 2000, by + Math.sin(ang) * 2000); g.stroke(); } g.restore(); }
            if (t < DUR - 700 || layerIn) spawn(t);
            parts = parts.filter(function (p) {
                if (name === 'confetti') { p.x += p.vx + Math.sin(t / 300 + p.r) * .4; p.y += p.vy; p.r += p.vr; g.save(); g.globalAlpha = out; g.translate(p.x, p.y); g.rotate(p.r); g.fillStyle = p.c; g.fillRect(-p.w / 2, -p.h / 2, p.w, p.h * Math.abs(Math.cos(p.r * 2))); g.restore(); return p.y < H + 20; }
                if (name === 'balloons') { p.y -= p.vy; var x = p.x + Math.sin(t / 600 + p.ph) * 8; g.globalAlpha = out; g.strokeStyle = 'rgba(120,120,120,.6)'; g.lineWidth = 1; g.beginPath(); g.moveTo(x, p.y + p.s * .62); g.quadraticCurveTo(x + 6, p.y + p.s * 1.2, x - 2, p.y + p.s * 1.9); g.stroke(); var bg = g.createRadialGradient(x - p.s * .2, p.y - p.s * .25, 2, x, p.y, p.s * .7); bg.addColorStop(0, 'rgba(255,255,255,.85)'); bg.addColorStop(.25, p.c); bg.addColorStop(1, p.c); g.fillStyle = bg; g.beginPath(); g.ellipse(x, p.y, p.s * .5, p.s * .62, 0, 0, 6.3); g.fill(); g.globalAlpha = 1; return p.y > -p.s * 3; }
                if (name === 'fireworks') { p.x += p.vx; p.y += p.vy; p.vy += .045; p.vx *= .985; p.life -= .012; g.globalAlpha = Math.max(0, p.life) * out; g.fillStyle = p.c; g.beginPath(); g.arc(p.x, p.y, 2.1, 0, 6.3); g.fill(); g.globalAlpha = 1; return p.life > 0; }
                if (name === 'celebration') { p.x += p.vx; p.y += p.vy; p.life -= .008; g.globalAlpha = Math.max(0, p.life) * out; g.fillStyle = '#ffd86b'; g.shadowColor = '#ffcf40'; g.shadowBlur = 8; g.beginPath(); g.arc(p.x, p.y, p.s, 0, 6.3); g.fill(); g.shadowBlur = 0; g.globalAlpha = 1; return p.life > 0 && p.x > -10; }
                if (name === 'echo') { p.x += p.vx; p.a = Math.min(1, p.a + .05); g.save(); g.globalAlpha = p.a * out * .9; g.translate(p.x, p.y); g.scale(p.s, p.s); g.fillStyle = '#0b84ff'; var tw = Math.max(60, Math.min(220, txt.length * 13 + 28)); g.beginPath(); g.roundRect ? g.roundRect(0, 0, tw, 34, 17) : g.rect(0, 0, tw, 34); g.fill(); g.fillStyle = '#fff'; g.font = '15px -apple-system, sans-serif'; g.fillText(txt, 14, 22, tw - 24); g.restore(); return p.x < W + 20; }
                if (name === 'love') { var q = (t % 2600) / 2600, s2 = 30 + q * 230; heart(bx, by - q * 60, s2, 'rgba(255,45,85,' + (1 - q) * .85 * out + ')'); if (q > .97 && !layerIn) p.s = 1; return true; }
                return false;
            });
            if (t < DUR) requestAnimationFrame(frame); else wrap.remove();
        }
        requestAnimationFrame(frame);
        return function () { stop = true; wrap.remove(); };
    }
    // 보내기 버튼 꾹 → 특수 효과 고르기 (아이메시지 테마)
    function fxPick() {
        var text = input.value.trim(); if (!text) return;
        var tab = 'bubble', cur = 'slam', si = 2, stopFx = null;
        var ov = document.createElement('div'); ov.id = 'fxPick';
        ov.innerHTML = '<p class="fxp-title">특수 효과 보내기</p><div class="fxp-seg"><button type="button" data-t="bubble" class="on">말풍선</button><button type="button" data-t="screen">화면</button></div><div class="fxp-stage"></div><button type="button" class="fxp-x" aria-label="닫기">✕</button>';
        document.body.appendChild(ov);
        var stage = $('.fxp-stage', ov);
        var arrow = '<button type="button" class="fxp-go" aria-label="보내기"><svg viewBox="0 0 24 24"><path d="M12 19V5M6 11l6-6 6 6" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg></button>';
        function close() { if (stopFx) stopFx(); ov.remove(); }
        function draw() {
            if (stopFx) { stopFx(); stopFx = null; }
            $$('.fxp-seg button', ov).forEach(function (b) { b.classList.toggle('on', b.dataset.t === tab); });
            ov.classList.toggle('screen', tab === 'screen');
            if (tab === 'bubble') {
                stage.innerHTML = '<div class="fxp-list">' + FX_BUBBLE.map(function (k) {
                    return '<div class="fxp-row' + (k === cur ? ' on' : '') + '" data-k="' + k + '">' + (k === cur ? '<div class="fxp-prev"><small>' + FX_SEND[k] + '</small><span class="fxp-bub' + (k === 'ink' ? ' ink' : '') + '">' + esc(text) + (k === 'ink' ? '<i class="ink-dust"></i>' : '') + '</span></div>' : '<span class="fxp-lb">' + FX_NAME[k] + '</span>') + '<span class="fxp-dot">' + (k === cur ? arrow : '<i></i>') + '</span></div>';
                }).join('') + '</div>';
                var pb = $('.fxp-row.on .fxp-bub', stage); if (pb && cur !== 'ink') fxPlay(cur, pb);
            } else {
                var k = FX_SCREEN[si];
                stage.innerHTML = '<div class="fxp-scr"><small>' + FX_NAME[k] + '과(와) 함께 보냄</small><div class="fxp-one"><span class="fxp-bub">' + esc(text) + '</span>' + arrow + '</div><div class="fxp-dots">' + FX_SCREEN.map(function (x, i) { return '<i class="' + (i === si ? 'on' : '') + '"></i>'; }).join('') + '</div></div>';
                stage.querySelector('small').textContent = names(FX_NAME[k] + '와(과) 함께 보냄');
                stopFx = fxScreen(k, $('.fxp-bub', stage), ov);
            }
        }
        ov.addEventListener('click', function (e) {
            if (e.target.closest('.fxp-x')) return close();
            var sg = e.target.closest('.fxp-seg button'); if (sg) { tab = sg.dataset.t; return draw(); }
            if (e.target.closest('.fxp-go')) { var f = tab === 'bubble' ? cur : FX_SCREEN[si]; close(); send(f); return; }
            var r = e.target.closest('.fxp-row'); if (r) { cur = r.dataset.k; return draw(); }
            if (tab === 'screen' && e.target.closest('.fxp-stage')) { si = (si + (e.clientX > innerWidth / 2 ? 1 : FX_SCREEN.length - 1)) % FX_SCREEN.length; draw(); }
        });
        var sx0 = null;
        ov.addEventListener('pointerdown', function (e) { sx0 = e.clientX; });
        ov.addEventListener('pointerup', function (e) { if (tab !== 'screen' || sx0 == null) return; var dx = e.clientX - sx0; sx0 = null; if (Math.abs(dx) > 50) { si = (si + (dx < 0 ? 1 : FX_SCREEN.length - 1)) % FX_SCREEN.length; draw(); } });
        draw();
    }
    (function () {
        var b = $('#btnSend'), t = null, fired = false;
        b.addEventListener('pointerdown', function () { fired = false; if (!isImsg() || !input.value.trim()) return; t = setTimeout(function () { fired = true; fxPick(); }, 450); });
        ['pointerup', 'pointerleave', 'pointercancel'].forEach(function (n) { b.addEventListener(n, function () { clearTimeout(t); }); });
        b.addEventListener('click', function (e) { if (fired) { e.preventDefault(); e.stopPropagation(); fired = false; } }, true);
        b.addEventListener('contextmenu', function (e) { if (isImsg() && input.value.trim()) e.preventDefault(); });
    })();

    // ---------------------------------------------------------------- 여러 개 골라서 삭제
    var selecting = false, picked = {};
    function selCount() { var n = Object.keys(picked).length; $('#selN').textContent = n + '개 선택'; $('#selDel').disabled = !n; }
    function startSelect(first) {
        selecting = true; picked = {}; if (first) picked[first] = 1;
        document.body.classList.add('selecting'); $('#selBar').hidden = false; $('#composer').hidden = true;
        renderChat(true); selCount();
    }
    function endSelect() {
        selecting = false; picked = {};
        document.body.classList.remove('selecting'); $('#selBar').hidden = true; $('#composer').hidden = false;
        renderChat(true);
    }
    $('#selCancel').onclick = endSelect;
    $('#selDel').onclick = async function () {
        var ids = Object.keys(picked); if (!ids.length) return;
        if (!(await confirmBox('고른 말풍선 ' + ids.length + '개를 지울까요?', '삭제', true))) return;
        endSelect(); removeIds(ids);
    };
    async function removeIds(ids) {
        var del = {}; ids.forEach(function (i) { del[i] = 1; });
        var apply = function (d) { d.chat = (d.chat || []).filter(function (r) { return !del[r.id]; }); };
        apply(store); renderChat(true);
        try { setStore(await Core.modifyJSON(CHAT, STORE0(), apply, '삭제')); renderChat(true); toast(ids.length + '개 지웠어요'); }
        catch (e) { fail(e); reload(true); }
    }
    async function editMsg(id) {
        var m = store.chat.find(function (r) { return r.id === id; }); if (!m) return;
        var t = await editBox('말풍선 수정', m.text || ''); if (t === null) return;
        change(id, function (r) { r.text = t; });
    }
    async function change(id, fn) {   // fn = null 이면 삭제
        var apply = function (d) {
            d.chat = (d.chat || []).filter(function (r) { if (r.id !== id) return true; if (!fn) return false; fn(r); return true; });
        };
        apply(store); renderChat(true);
        try { setStore(await Core.modifyJSON(CHAT, STORE0(), apply, fn ? '수정' : '삭제')); renderChat(true); }
        catch (e) { fail(e); reload(true); }
    }

    // ---------------------------------------------------------------- 채팅: 검색 · 하트 · 새로 고침
    function jump(id) {
        $('#sheet').hidden = true;
        var list = allMsgs(), idx = list.findIndex(function (m) { return m.id === id; });
        if (idx < 0) return;
        if (list.length - idx > shown) { shown = list.length - idx + 20; renderChat(); }
        var row = $('#msgs [data-id="' + CSS.escape(id) + '"]'); if (!row) return;
        row.scrollIntoView({ block: 'center' });
        $$('.bub, .pic', row).forEach(function (b) { b.classList.remove('hl'); void b.offsetWidth; b.classList.add('hl'); });
    }
    function hitHTML(m, q) {
        var t = esc(visible(m.text) || (m.img ? '(사진)' : m.audio ? '(음성)' : 'OOC'));
        if (q) t = t.replace(new RegExp(esc(q).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), function (x) { return '<mark>' + x + '</mark>'; });
        return '<div class="hit" data-jump="' + esc(m.id) + '"><div class="d">' + (m.from === 'me' ? esc(C('user_name') || '나') : esc(C('ai_name') || 'AI')) + ' · ' +
            dateLabel(m.at.slice(0, 10)) + ' ' + timeLabel(m.at) + '</div><div class="t">' + t + '</div></div>';
    }
    $('#sheetBody').addEventListener('click', function (e) { var h = e.target.closest('[data-jump]'); if (h) jump(h.dataset.jump); });
    $('#btnSearch').onclick = function () {
        var b = sheet('검색', '<input type="search" id="q" placeholder="찾을 말"><div id="qres"></div>');
        var q = $('#q', b); q.focus();
        q.oninput = function () {
            var v = q.value.trim().toLowerCase();
            var hits = v ? store.chat.filter(function (m) { return visible(m.text).toLowerCase().indexOf(v) >= 0; }).reverse().slice(0, 200) : [];
            $('#qres').innerHTML = v ? (hits.map(function (m) { return hitHTML(m, q.value.trim()); }).join('') || '<p class="muted">없어요</p>') : '';
        };
    };
    var showFavs = function () {
        var favs = store.chat.filter(function (m) { return m.fav; }).reverse();
        sheet('하트', favs.map(function (m) { return hitHTML(m); }).join('') || '<p class="muted">하트한 말풍선이 없어요.<br>말풍선을 꾹 눌러 하트</p>');
    };
    // 새 버전이 있어도 지금 뭘 만지는 중이면 새로고침 안 함 (설정 화면 · 창 · 입력 중 · 2분 안에 누름) → 다음에 앱으로 돌아올 때
    var touchAt = 0;
    ['pointerdown', 'keydown', 'input', 'change'].forEach(function (ev) { document.addEventListener(ev, function () { touchAt = Date.now(); }, true); });
    function busyUI() {
        var a = document.activeElement;
        return tab === 'settings' || (typeof dirty === 'function' && dirty()) || Date.now() - touchAt < 120000 ||
            !$('#sheet').hidden || !$('#modal').hidden || !!(a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName));
    }
    // 새 버전 확인: GitHub Pages는 파일을 10분 동안 캐시해서 고친 게 늦게 보임 → 빌드 표시가 바뀌었으면 바로 새로 받음
    function checkBuild() {
        var mine = (document.querySelector('meta[name=build]') || {}).content; if (!mine) return;
        fetch('index.html?nc=' + Date.now(), { cache: 'no-store' }).then(function (r) { return r.ok ? r.text() : ''; }).then(function (t) {
            var m = /<meta name="build" content="([^"]+)">/.exec(t || ''); if (!m || m[1] === mine) return;
            try { if (sessionStorage.getItem('build_tried') === m[1]) return; sessionStorage.setItem('build_tried', m[1]); } catch (e) {}
            if (call || running || busyUI()) { try { sessionStorage.removeItem('build_tried'); } catch (e) {} return; }   // 통화 · 답장 · 설정 고치는 중엔 다음에
            location.replace(location.pathname + '?b=' + m[1] + location.hash);
        }).catch(function () {});
    }
    checkBuild();
    document.addEventListener('click', async function (e) {      // 설정 → 이 기기 → GitHub 사용량 보기
        if (!e.target.closest || !e.target.closest('#ghUseBtn')) return;
        var r = null; try { r = await Core.ghRate(); } catch (x) {}
        var u = Core.ghUse(), fmt = function (ms) { var d = new Date(ms), h = d.getHours(); return (h < 12 ? '오전 ' : '오후 ') + ((h % 12) || 12) + ':' + String(d.getMinutes()).padStart(2, '0'); };
        var l = [];
        if (r && r.limit) l.push('지금 ' + r.used + ' / ' + r.limit + '번 씀 (모든 기기 · 앱 합쳐서). ' + fmt(r.reset) + '에 0으로 돌아가요.');
        l.push('', '최근 1시간 이 앱이 쓴 것: ' + u.total + '번');
        u.top.slice(0, 8).forEach(function (x) { l.push('· ' + x[0] + ' ' + x[1] + '번'); });
        if (!u.top.length) l.push('· 아직 없음');
        alert(l.join('\n'));
    });
    setInterval(function () { if (!document.hidden) checkBuild(); }, 1800000);      // 오래 켜 둔 탭도 새 버전으로 (예전 코드가 계속 GitHub 를 쓰지 않게)
    // 내 위치 (휴대폰 GPS): 날씨 · 위젯의 거리에 씀. 약 1km 단위로만, 잠가서 저장
    var gpsAt = 0;
    function gpsInfo() {
        var g = store.loc_user;
        return g && g.lat != null ? '<b>' + g.lat.toFixed(2) + ', ' + g.lon.toFixed(2) + '</b><small>' + esc(whenLabel(g.at)) + ' 올림</small>' : '<b>아직 없어요</b>';
    }
    function updateGps(force) {
        if (!navigator.geolocation || !Core.token() || !Core.keyText()) return;
        var on = draft ? draft.loc_auto : C('loc_auto');
        if (!force && (!on || Date.now() - gpsAt < 10 * 60000)) return;
        gpsAt = Date.now();
        if (force) toast('위치 확인 중…', 2000);
        navigator.geolocation.getCurrentPosition(function (p) {
            var lat = Math.round(p.coords.latitude * 100) / 100, lon = Math.round(p.coords.longitude * 100) / 100, g = store.loc_user || {};
            var moved = g.lat == null || Math.abs(g.lat - lat) + Math.abs(g.lon - lon) >= 0.02, old = !g.at || Date.now() - new Date(g.at).getTime() > 3 * 3600e3;
            if (!force && !moved && !old) return;
            var v = { lat: lat, lon: lon, at: stamp() };
            Core.modifyJSON(CHAT, STORE0(), function (d) { d.loc_user = v; }, '위치').then(function (d) {
                setStore(d); var s = $('#gpsState'); if (s) s.innerHTML = gpsInfo(); if (force) toast('위치를 올렸어요', 2000);
            }).catch(function (e) { if (force) fail(e); });
        }, function (e) {
            if (force) toast(e.code === 1 ? '위치 권한을 허용해 주세요 (설정 → 개인정보 보호 → 위치 서비스 → Safari 웹사이트)' : '위치를 못 가져왔어요', 4000);
        }, { enableHighAccuracy: false, timeout: 15000, maximumAge: 10 * 60000 });
    }
    document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') setTimeout(function () { updateGps(false); }, 1500); });
    document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') checkBuild(); });
    document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible' && Core.token() && Core.keyText() && tab !== 'setup' && !running && !revealing) reload(true); });

    // ---------------------------------------------------------------- 채팅 목록 (카톡 채팅 탭)
    function seenAt(v) { try { if (v) Core.ls('seen_at', v); return Core.ls('seen_at') || ''; } catch (e) { return v || ''; } }
    function unreadN() {
        var s = seenAt();
        if (!s) { var l = allMsgs().filter(function (m) { return m.from === 'ai'; }).pop(); if (l) { seenAt(l.at); return 0; } }   // 기록이 없는 기기: 지금까지는 읽은 걸로
        return allMsgs().filter(function (m) { return m.from === 'ai' && m.at > s; }).length; }
    function markSeen() { var l = allMsgs().filter(function (m) { return m.from === 'ai'; }).pop(); if (l && l.at > seenAt()) seenAt(l.at); badge(); }
    function badge() {
        var n = tab === 'chat' ? 0 : unreadN(), b = $('#tabBadge');
        b.hidden = !n; b.textContent = n > 99 ? '99+' : n;
    }
    function listTime(at) {
        var d = at.slice(0, 10), today = stamp().slice(0, 10), y = stamp(new Date(Date.now() - 864e5)).slice(0, 10);
        if (d === today) return timeLabel(at);
        if (d === y) return '어제';
        if (d.slice(0, 4) === today.slice(0, 4)) return +d.slice(5, 7) + '월 ' + +d.slice(8, 10) + '일';
        return d.slice(0, 4) + '. ' + +d.slice(5, 7) + '. ' + +d.slice(8, 10) + '.';
    }
    function preview(m) {
        if (!m) return '대화를 시작해 보세요';
        if (m.img) return '사진을 보냈습니다.';
        if (m.audio) return '음성메시지';
        if (m.video) return '동영상';
        if (m.call) return callKo(m.call) + (m.dur ? (isImsg() ? ' ' : ' 해요 ') + dur(m.dur) : ' 취소');
        if (CALL_RE.test(visible(m.text))) return visible(m.text).replace(/[\[\]\s]/g, '');
        if (payOn() && PAY_RE.test(visible(m.text))) return '송금 ' + won(PAY_RE.exec(visible(m.text))[1]);
        if (GIFT_RE.test(visible(m.text))) return '🎁 선물 ' + giftOf(m).name;
        if (TODO_RE.test(visible(m.text))) { var tq = TODO_RE.exec(visible(m.text)); return (tq[1] === '완료' ? '할 일 완료: ' : '할 일: ') + tq[2]; }
        var v = visible(m.text);
        if (window.Stk && Stk.is(v)) return '이모티콘';
        if (SONG_RE.test(v)) return '🎵 ' + songOf(m).title;
        if (PHOTO_RE.test(v)) return '사진';
        return v || 'OOC';
    }
    function renderRooms() {
        var list = allMsgs().filter(function (m) { return m.img || m.video || !oocOnly(m.text); }), last = list[list.length - 1], n = unreadN();
        $('#roomList').innerHTML = '<div class="room-row" id="openRoom"><img class="av room-av" src="' + esc(avURL || 'theme/profile.png') + '" alt="">' +
            '<div class="room-mid"><b>' + esc(C('ai_name') || 'AI') + '</b><span class="room-pv">' + esc((running && lastPendingMine(allMsgs())) || revealing ? '입력 중…' : preview(last)) + '</span></div>' +
            '<div class="room-end"><span class="room-tm">' + (last ? listTime(last.at) : '') + '</span>' + (n ? '<em class="badge">' + (n > 99 ? '99+' : n) + '</em>' : '') + '</div></div>';
        $('#openRoom').onclick = function () { show('chat'); };
        badge();
    }
    $('#roomBack').onclick = function () { if (selecting) endSelect(); show('rooms'); };
    $('#roomsReload').onclick = function () { reload(); toast('새로 고침'); };

    // 채팅방 서랍 (≡)
    $('#btnDrawer').onclick = function () {
        var dr = function (d, ic, t, sub) { return '<button data-d="' + d + '"><span class="dr-ic">' + pg(ic) + '</span><span class="dr-t">' + t + '</span>' + (sub ? '<span class="dr-v">' + sub + '</span>' : '') + '<span class="dr-chev">' + CHEV + '</span></button>'; };
        $('#drawerCard').innerHTML = '<div class="drawer-head"><img class="av" src="' + esc(avURL) + '" alt=""><span><b>' + esc(C('ai_name') || 'AI') + '</b><small>' + esc(statusText() || '채팅방 메뉴') + '</small></span></div>' +
            '<p class="dr-head">모아 보기</p><div class="dr-group">' + dr('favs', 'heart', '하트') + dr('photos', 'image', '사진') + dr('calls', 'phone', '통화 기록', '자막') + dr('ledger', 'gift', '송금 · 선물 내역') + '</div>' +
            '<p class="dr-head">찾기</p><div class="dr-group">' + dr('search', 'search', '대화 검색') + dr('letters', 'mail', '편지함') + '</div>' +
            '<p class="dr-head">설정</p><div class="dr-group">' + dr('chatset', 'sliders', '채팅 설정', '모델 · 기억') + dr('settings', 'gear', '전체 설정') + dr('reload', 'refresh', '새로 고침') + '</div>';
        $('#drawer').hidden = false;
    };
    $('#drawer').onclick = function (e) {
        if (e.target === this) { this.hidden = true; return; }
        var b = e.target.closest('[data-d]'); if (!b) return;
        this.hidden = true;
        var d = b.dataset.d;
        if (d === 'favs') showFavs();
        else if (d === 'photos') showPhotos();
        else if (d === 'ledger') showLedger();
        else if (d === 'calls') showCalls();
        else if (d === 'search') $('#btnSearch').click();
        else if (d === 'letters') show('letters');
        else if (d === 'reload') { reload(); toast('새로 고침'); }
        else if (d === 'settings') show('settings');
        else if (d === 'chatset') chatSettings('chat');
    };
    // 통화 기록: 보이스톡 · 페이스톡 자막(대화 내용)
    function showCalls(only) {
        var rows = store.chat.filter(function (m) { return m.call && (!only || m.id === only); }).reverse();
        var when = function (at) { var d = new Date(at); return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + d.toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' }); };
        var html = rows.map(function (m) {
            var lines = String(m.transcript || '').split('\n').filter(Boolean);
            return '<div class="calllog"><div class="calllog-h"><b>' + pg(m.call === 'face' ? 'video' : 'phone') + (m.call === 'face' ? '페이스톡' : '보이스톡') + '</b>' +
                '<span>' + esc(when(m.at)) + (m.dur ? ' · ' + dur(m.dur) : '') + '</span></div>' +
                (lines.length ? lines.map(function (l) {
                    var i = l.indexOf(': '), who = i > 0 ? l.slice(0, i) : '', t = i > 0 ? l.slice(i + 2) : l;
                    return '<p class="calllog-l' + (who === (C('user_name') || '나') ? ' me' : '') + '"><b>' + esc(who) + '</b> ' + esc(t) + '</p>';
                }).join('') : '<p class="muted">' + (m.dur ? '자막이 없어요.' : (m.call_state === 'declined' ? '거절한 통화' : m.call_state === 'missed' ? '부재중 통화' : '연결되지 않은 통화')) + '</p>') + '</div>';
        }).join('');
        sheet(only ? '통화 내용' : '통화 기록', html || '<p class="muted">통화 기록이 없어요.</p>');
    }
    function showPhotos() {
        var pics = store.chat.filter(function (m) { return m.img; }).reverse();
        var b = sheet('사진', pics.length ? '<div class="pgrid">' + pics.map(function (m) { return '<div class="pic" data-img="' + esc(m.img) + '" data-jump="' + esc(m.id) + '"><img alt=""></div>'; }).join('') + '</div>' : '<p class="muted">보낸 사진이 없어요.</p>');
        $$('.pic[data-img]', b).forEach(fetchImg);
    }

    // ---------------------------------------------------------------- 행동 (직접 만나서 · 롤플레이)
    var rpBusy = false;
    var RP_CMDS = '!설 = {user}의 관점에서 {user}의 행동 지문과 지금 상황을 서술해. 이번엔 {user}의 행동·표정·생각을 써도 돼. {ai}은(는) 보이는 모습 정도로만.\n!롬 = {ai}의 관점에서 {ai}의 행동 지문과 속마음, 지금 상황을 서술해.\n!만남 = 최근 카톡 흐름을 이어서, 둘이 직접 만나는 장면을 서술해. 어디서 어떻게 만나게 되는지부터 자연스럽게.\n!사칭 = 이번엔 {user}을(를) 대신해서 써. {user}의 대사·행동·속마음을 {user} 말투 그대로 이어서 쓰고, {ai}의 반응까지 자연스럽게 이어 가.';
    function rpCmds() {
        var out = {};
        String((cfg && cfg.rp && cfg.rp.cmds) || RP_CMDS).split('\n').forEach(function (l) {
            var m = /^\s*!(\S+)\s*[=:：]\s*(.+)/.exec(l); if (m) out[m[1]] = m[2].trim();
        });
        return out;
    }
    function renderCmdChips() {
        $('#rpCmds').innerHTML = Object.keys(rpCmds()).map(function (k) { return '<button type="button" data-cmd="' + esc(k) + '">!' + esc(k) + '</button>'; }).join('');
    }
    $('#rpCmds').addEventListener('click', function (e) {
        var b = e.target.closest('[data-cmd]'); if (!b) return;
        rpIn.value = '!' + b.dataset.cmd + ' ' + rpIn.value.replace(/^!\S+\s*/, ''); rpIn.focus(); autoGrow(rpIn);
    });
    function rpNorm(t) {     // 예전 장면도: 따옴표 없는 대사 줄들 → "…" 한 단락, 줄 앞 '이름:' 제거 (ai.py rp_norm 과 같음)
        t = String(t || '').replace(/\*[^*]+\*/g, function (m) { return m.replace(/\n/g, '\x01'); });
        var out = [], buf = [], flush = function () { if (buf.length) { out.push('"' + buf.join(' ') + '"'); buf = []; } };
        t.split('\n').forEach(function (line) {
            var x = line.replace(/^\s*[^\s:*"“”]{1,12}\s*[:：]\s*(?=["“])/, '').trim();
            if (!x) { flush(); out.push(''); }
            else if (x.indexOf('*') >= 0 || /^["“]/.test(x)) { flush(); out.push(x); }
            else if (/다[.!]?$/.test(x) && x.length > 40) { flush(); out.push('*' + x + '*'); }
            else buf.push(x.replace(/^["“”]+|["“”]+$/g, ''));
        });
        flush();
        return out.join('\n').replace(/\x01/g, '\n').replace(/("[^"\n]*")\n(?=")/g, '$1 ').replace(/\n{3,}/g, '\n\n').trim();
    }
    function rpLen(t) { return String(t || '').replace(/\s+/g, ' ').trim().length.toLocaleString(); }   // 한 턴 글자 수 (공백 여러 개는 하나로)
    function rpFormat(t, ai) {   // *지문*은 회색, "대사"는 진하게
        return esc(ai ? rpNorm(t) : t)
            .replace(/\*([^*]+)\*/g, '<em class="act">$1</em>')
            .replace(/(&quot;|“)([^\n]*?)(&quot;|”)/g, '<span class="say">$1$2$3</span>');
    }
    function renderRp() {
        var rows = store.rp || [], box = $('#rpList');
        renderCmdChips();
        var lastAi = -1; rows.forEach(function (r, i) { if (r.from === 'ai' && !r.cmd) lastAi = i; });
        var html = rows.map(function (r, i) {
            var me = r.from === 'me';
            if (r.cmd) return '<div class="rp-cmd rp-msg" data-rp="' + esc(r.id) + '">!' + esc(r.cmd) + (r.hint ? ' · ' + esc(r.hint) : '') + '</div>';
            return '<div class="rp-msg ' + (me ? 'me' : 'ai') + '" data-rp="' + esc(r.id) + '">' +
                (me ? '' : '<div class="rp-who"><img class="av" data-ai src="' + esc(avURL) + '" alt="">' + esc(C('ai_name') || 'AI') + '</div>') +
                '<div class="rp-body">' + rpFormat(r.text || '', !me) + '<span class="tm">' + timeLabel(r.at) + ' · ' + rpLen(r.text) + '자</span></div>' + (me ? '' : rpExtra(r, i === lastAi && !rpBusy)) + '</div>';
        }).join('');
        if (rpBusy && !rpDrafting) html += '<div class="rp-msg ai"><div class="rp-who"><img class="av" data-ai src="' + esc(avURL) + '" alt="">' + esc(C('ai_name') || 'AI') +
            '</div><div class="rp-body"><span class="rp-typing"><i></i><i></i><i></i></span></div></div>';
        if (!rows.length && !rpBusy) html = '<p class="muted">직접 만나서 하는 대화예요. *행동*과 대사를 써서 장면을 시작해 보세요.<br>설정 → 행동에서 유저노트·문체·첫 장면을 정할 수 있어요.</p>';
        box.innerHTML = html;
        var last = rows[rows.length - 1];
        $('#rpRegen').disabled = rpBusy || !last || last.from !== 'ai';
        $('#rpCont').disabled = rpBusy || !last || last.from !== 'ai';
        $('#rpSend').disabled = rpBusy;
        $('#rpDraft').disabled = rpBusy || !rows.length;
    }
    function rpBottom() { var b = $('#rpList'); requestAnimationFrame(function () { b.scrollTop = b.scrollHeight; }); }
    var rpIn = $('#rpIn');
    rpIn.addEventListener('input', function () { autoGrow(rpIn); });
    rpIn.addEventListener('keydown', function (e) { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229 && isPC()) { e.preventDefault(); rpSend(); } });
    $('#rpSend').addEventListener('mousedown', function (e) { e.preventDefault(); });
    $('#rpForm').addEventListener('submit', function (e) { e.preventDefault(); rpSend(); });
    async function rpSend() {
        var text = rpIn.value.trim(); if (!text || rpBusy) return;
        if (!cfgReady()) return;
        var r = { id: uid('p'), from: 'me', text: text, at: stamp() };
        var cm = /^!(\S+)\s*([\s\S]*)$/.exec(text);
        if (cm && rpCmds()[cm[1]]) { r.cmd = cm[1]; if (cm[2].trim()) r.hint = cm[2].trim(); }
        rpIn.value = ''; autoGrow(rpIn);
        store.rp = (store.rp || []).concat([r]); renderRp(); rpBottom();
        try { setStore(await Core.modifyJSON(CHAT, STORE0(), function (d) { d.rp = d.rp || []; if (!d.rp.some(function (x) { return x.id === r.id; })) d.rp.push(r); }, '행동')); }
        catch (e) { store.rp = store.rp.filter(function (x) { return x.id !== r.id; }); rpIn.value = text; renderRp(); return fail(e); }
        runRp('reply');
    }
    async function runRp(action) {
        if (rpBusy) return;
        rpBusy = true; renderRp(); rpBottom();
        var old = store.updated_at, before = {}, res, fresh = [];
        var sig = function () { var l = (store.rp || []).slice(-1)[0]; return l ? l.id + ':' + (l.alts || []).length : ''; }, sig0 = sig();
        (store.rp || []).forEach(function (x) { before[x.id] = 1; });
        var rpAt = stamp().slice(0, 19), rpFiltered = false;
        for (var tries = 0; tries < 2; tries++) {      // 실패(한도 등)면 40초 뒤 한 번 더 (필터링이면 안 함)
            try { res = await Core.runAI('rp', { action: action }); } catch (e) { res = 'error'; fail(e); break; }
            if (res === 'success') {
                try { setStore(await Core.reloadUntilChanged(CHAT, STORE0(), old)); } catch (e) {}
                fresh = (store.rp || []).filter(function (x) { return x.from === 'ai' && !before[x.id]; });
                if (action === 'regen' && sig() !== sig0) fresh = (store.rp || []).slice(-1);
                if (fresh.length) break;
            }
            try { if (!wasFiltered(rpAt)) setStore((await Core.readJSON(CHAT, STORE0())).data); } catch (e) {}
            if (wasFiltered(rpAt)) { rpFiltered = true; break; }
            if (tries === 0) await sleep(40000);
        }
        rpBusy = false;
        if (rpFiltered) toast('필터링에 걸려서 장면을 지웠어요. ▶ 이어쓰기나 다시 보내기로 다시 받아 주세요', 3500);
        else if (res !== 'error' && !fresh.length) toast('장면을 못 받았어요. 잠시 뒤 ↻ 다시 생성을 눌러 주세요', 3500);
        if (tab === 'rp') { renderRp(); rpBottom(); }
    }
    $('#rpCont').onclick = function () { runRp('continue'); };
    $('#rpRegen').onclick = function () {
        var rows = store.rp || [], last = rows[rows.length - 1];
        if (last && last.from === 'ai' && !rpBusy) runRp('regen');
    };
    // ---- 행동: 스와이프 · 상태창 · 대신 쓰기 · 세이브 / 분기
    function rpExtra(r, last) {
        var h = '', n = (r.alts || []).length || 1, s = r.sel == null ? n - 1 : r.sel;
        if (n > 1 || last) h += '<div class="rp-sw"><button type="button" data-sw="-1"' + (s <= 0 ? ' disabled' : '') + ' aria-label="이전 버전">‹</button><span>' + (s + 1) + ' / ' + n + '</span>' +
            '<button type="button" data-sw="1"' + (s >= n - 1 && !last ? ' disabled' : '') + ' aria-label="' + (s >= n - 1 ? '새 버전 받기' : '다음 버전') + '">' + (s >= n - 1 && last ? '↻' : '›') + '</button></div>';
        if (r.st && r.st.length) h += '<details class="rp-st"' + (last ? ' open' : '') + '><summary>상태창</summary><div class="rp-st-b">' + r.st.map(stRow).join('') + '</div></details>';
        return h;
    }
    function stRow(kv) {
        var k = String(kv[0] || ''), v = String(kv[1] || ''), m = /^\s*(\d{1,3})\s*(?:\/\s*100)?\s*(?:\(\s*([+\-−]?)\s*(\d+)\s*\))?\s*$/.exec(v);
        if (m && +m[1] <= 100) {
            var d = m[3] ? (m[2] === '-' || m[2] === '−' ? -m[3] : +m[3]) : 0;
            return '<div class="st-r num"><b>' + esc(k) + '</b><span class="st-bar"><i style="width:' + (+m[1]) + '%"></i></span><em>' + (+m[1]) +
                (d ? '<small class="' + (d > 0 ? 'up' : 'dn') + '">' + (d > 0 ? '▲' : '▼') + Math.abs(d) + '</small>' : '') + '</em></div>';
        }
        return '<div class="st-r"><b>' + esc(k) + '</b><span>' + esc(v) + '</span></div>';
    }
    async function rpSwipe(id, step) {
        var rows = store.rp || [], r = rows.find(function (v) { return v.id === id; }); if (!r || rpBusy) return;
        var n = (r.alts || []).length || 1, s = (r.sel == null ? n - 1 : r.sel) + step, isLast = rows.filter(function (v) { return v.from === 'ai'; }).pop() === r;
        if (s >= n) { if (isLast) runRp('regen'); return; }
        if (s < 0 || !r.alts) return;
        var apply = function (d) { (d.rp || []).forEach(function (v) { if (v.id === id && v.alts && v.alts[s]) { var a = v.alts[s]; v.sel = s; v.text = a.text; v.st = a.st; v.model = a.model; } }); };
        apply(store); renderRp();
        try { setStore(await Core.modifyJSON(CHAT, STORE0(), apply, '행동 넘기기')); if (tab === 'rp') renderRp(); } catch (e) { fail(e); }
    }
    $('#rpList').addEventListener('click', function (e) {
        var b = e.target.closest('[data-sw]'); if (!b || b.disabled) return;
        rpSwipe(b.closest('.rp-msg').dataset.rp, +b.dataset.sw);
    });
    (function () {                                   // 장면을 옆으로 밀어서 넘기기
        var sx = 0, sy = 0, el = null;
        $('#rpList').addEventListener('touchstart', function (e) { el = e.target.closest('.rp-msg.ai'); var t = e.touches[0]; sx = t.clientX; sy = t.clientY; }, { passive: true });
        $('#rpList').addEventListener('touchend', function (e) {
            if (!el || !$('.rp-sw', el)) return; var t = e.changedTouches[0], dx = t.clientX - sx, dy = t.clientY - sy;
            if (Math.abs(dx) > 70 && Math.abs(dy) < 40) rpSwipe(el.dataset.rp, dx < 0 ? 1 : -1);
            el = null;
        }, { passive: true });
    })();
    var rpDrafting = false, RP_PH = rpIn.placeholder;
    async function rpDraft() {                       // 내 다음 대사를 AI가 대신 써서 입력창에
        if (rpBusy || !cfgReady()) return;
        var hint = rpIn.value.trim(), prev = (store.rp_draft || {}).id, old = store.updated_at, res;
        rpBusy = rpDrafting = true; renderRp(); rpIn.placeholder = '내 대사를 쓰는 중…'; $('#rpDraft').classList.add('busy');
        try { res = await Core.runAI('rp', { action: 'draft', hint: hint }); } catch (e) { res = 'error'; fail(e); }
        if (res === 'success') { try { setStore(await Core.reloadUntilChanged(CHAT, STORE0(), old)); } catch (e) {} }
        rpBusy = rpDrafting = false; rpIn.placeholder = RP_PH; $('#rpDraft').classList.remove('busy');
        var d = store.rp_draft;
        if (d && d.id !== prev && d.text) { rpIn.value = d.text; autoGrow(rpIn); toast('초안을 넣었어요. 고쳐서 보내도 돼요', 1800); }
        else if (res !== 'error') toast('초안을 못 받았어요. 잠시 뒤 다시 해 주세요', 3000);
        if (tab === 'rp') renderRp();
    }
    $('#rpDraft').onclick = rpDraft;
    function rpSnap(name) {
        var rows = (store.rp || []).slice(-300);
        return { id: uid('s'), name: name, at: stamp(), n: rows.length, rows: JSON.parse(JSON.stringify(rows)) };
    }
    async function rpSaveTo(snap, extra, label) {
        try {
            setStore(await Core.modifyJSON(CHAT, STORE0(), function (d) {
                if (snap) d.rp_saves = (d.rp_saves || []).concat([snap]).slice(-20);
                if (extra) extra(d);
            }, label || '행동 세이브'));
            return true;
        } catch (e) { fail(e); return false; }
    }
    function rpSaves() {
        var list = (store.rp_saves || []).slice().reverse();
        var h = '<p class="desc">지금 장면을 저장해 두고 언제든 그때로 돌아갈 수 있어요. 불러오거나 분기하면 그 전 진행은 자동으로 저장돼요. (최대 20개)</p>' +
            '<button type="button" class="btn primary sv-new" id="svNew">지금 장면 저장</button>' +
            (list.length ? '<div class="sv-list">' + list.map(function (s) {
                var last = (s.rows || []).filter(function (x) { return x.from === 'ai'; }).pop();
                return '<div class="sv" data-sv="' + esc(s.id) + '"><div class="sv-t"><b>' + esc(s.name) + '</b><small>' + esc(String(s.at || '').slice(0, 16).replace('T', ' ')) + ' · 장면 ' + (s.n || 0) + '개</small>' +
                    (last ? '<p>' + esc(String(last.text || '').replace(/\*/g, '').slice(0, 70)) + '</p>' : '') + '</div>' +
                    '<div class="sv-b"><button type="button" class="btn small" data-act="load">불러오기</button><button type="button" class="btn small ghost" data-act="del">삭제</button></div></div>';
            }).join('') + '</div>' : '<p class="muted sv-empty">아직 저장한 장면이 없어요.</p>');
        var b = sheet('세이브 · 불러오기', h);
        $('#svNew', b).onclick = async function () {
            if (!(store.rp || []).length) return toast('저장할 장면이 없어요');
            var t = new Date(), nm = await editBox('세이브 이름', '세이브 ' + (t.getMonth() + 1) + '/' + t.getDate() + ' ' + String(t.getHours()).padStart(2, '0') + ':' + String(t.getMinutes()).padStart(2, '0'));
            if (nm === null) return;
            if (await rpSaveTo(rpSnap(nm.trim() || '세이브'))) { toast('저장했어요', 1200); rpSaves(); }
        };
        b.querySelectorAll('.sv [data-act]').forEach(function (x) {
            x.onclick = function () {
                var id = x.closest('.sv').dataset.sv, s = (store.rp_saves || []).find(function (v) { return v.id === id; }); if (!s) return;
                if (x.dataset.act === 'del') return confirmBox('「' + s.name + '」 세이브를 지울까요?', '삭제', true).then(function (ok) {
                    if (ok) rpSaveTo(null, function (d) { d.rp_saves = (d.rp_saves || []).filter(function (v) { return v.id !== id; }); }, '세이브 삭제').then(function (y) { if (y) rpSaves(); });
                });
                if (rpBusy) return toast('장면을 받는 중이에요');
                confirmBox('「' + s.name + '」을(를) 불러올까요? 지금 진행은 「불러오기 전 자동 저장」으로 남겨 둘게요.', '불러오기').then(async function (ok) {
                    if (!ok) return;
                    var auto = (store.rp || []).length ? rpSnap('불러오기 전 자동 저장') : null;
                    if (await rpSaveTo(auto, function (d) { var v = (d.rp_saves || []).find(function (q) { return q.id === id; }); if (v) d.rp = JSON.parse(JSON.stringify(v.rows || [])); }, '세이브 불러오기')) {
                        $('#sheet').hidden = true; renderRp(); rpBottom(); toast('불러왔어요', 1400);
                    }
                });
            };
        });
    }
    function rpBranch(id) {
        var rows = store.rp || [], i = rows.findIndex(function (v) { return v.id === id; }), cut = rows.length - i - 1;
        if (i < 0) return;
        if (!cut) return toast('마지막 장면이에요. 그대로 이어서 하면 돼요');
        confirmBox('이 장면 뒤의 ' + cut + '개를 접고 여기서 다른 전개로 이어 가요. 지금 진행은 세이브에 「분기 전 자동 저장」으로 남아요.', '여기서 분기').then(async function (ok) {
            if (!ok) return;
            if (await rpSaveTo(rpSnap('분기 전 자동 저장'), function (d) { var j = (d.rp || []).findIndex(function (v) { return v.id === id; }); if (j >= 0) d.rp = d.rp.slice(0, j + 1); }, '행동 분기')) {
                renderRp(); rpBottom(); toast('여기서부터 새로 이어 가요', 1800);
            }
        });
    }
    async function rpRemove(ids) {
        var del = {}; ids.forEach(function (i) { del[i] = 1; });
        var apply = function (d) { d.rp = (d.rp || []).filter(function (x) { return !del[x.id]; }); };
        apply(store); renderRp();
        try { setStore(await Core.modifyJSON(CHAT, STORE0(), apply, '행동 삭제')); renderRp(); } catch (e) { fail(e); reload(true); }
    }
    longPress($('#rpList'), '.rp-msg', function (el, x, y) {
        var id = el.dataset.rp, r = (store.rp || []).find(function (v) { return v.id === id; }); if (!r) return;
        menu(x, y, [
            ['수정', async function () {
                var t = await editBox('수정', r.text || ''); if (t === null) return;
                var apply = function (d) { (d.rp || []).forEach(function (v) { if (v.id === id) { v.text = t; if (v.alts && v.alts[v.sel]) v.alts[v.sel].text = t; } }); };
                apply(store); renderRp();
                try { setStore(await Core.modifyJSON(CHAT, STORE0(), apply, '행동 수정')); } catch (e) { fail(e); }
            }],
            ['복사', function () { copy(r.text || ''); }],
            ['여기서 분기', function () { rpBranch(id); }],
            ['삭제', function () { confirmBox('이 장면을 지울까요?', '삭제', true).then(function (ok) { if (ok) rpRemove([id]); }); }],
            ['여기부터 아래 전부 삭제', function () {
                var rows = store.rp || [], i = rows.findIndex(function (v) { return v.id === id; });
                var ids = rows.slice(i).map(function (v) { return v.id; });
                confirmBox('이 장면부터 아래 ' + ids.length + '개를 지울까요?', '삭제', true).then(function (ok) { if (ok) rpRemove(ids); });
            }]
        ]);
    });
    var RP_FS = [12, 13, 14, 15, 16.5];   // 행동 글자 크기 (이 기기에만 저장)
    function rpFont(step) {
        var i = +(Core.ls('rp_fs') || 1); if (!(i >= 0 && i < RP_FS.length)) i = 1;
        if (step) { i = Math.max(0, Math.min(RP_FS.length - 1, i + step)); Core.ls('rp_fs', String(i)); toast('글자 크기 ' + RP_FS[i]); }
        document.documentElement.style.setProperty('--rp-fs', RP_FS[i] + 'px');
    }
    rpFont(0);
    $('#rpMenu').onclick = function () {
        var r = this.getBoundingClientRect();
        menu(r.left - 120, r.bottom + 4, [
            ['글자 크게', function () { rpFont(1); }, 'plus'],
            ['글자 작게', function () { rpFont(-1); }, 'minus'],
            ['세이브 · 불러오기', function () { rpSaves(); }],
            ['장면 새로 시작', function () {
                confirmBox('행동 기록을 지우고 새로 시작할까요? 지금 진행은 세이브에 자동 저장돼요. (카톡과 기억은 그대로예요)', '새로 시작', true).then(async function (ok) {
                    if (!ok) return;
                    try { setStore(await Core.modifyJSON(CHAT, STORE0(), function (d) { if ((store.rp || []).length) d.rp_saves = (d.rp_saves || []).concat([rpSnap('새로 시작 전 자동 저장')]).slice(-20); d.rp = []; }, '행동 새로')); } catch (e) { return fail(e); }
                    renderRp(); rpFirst();
                });
            }],
            ['채팅 설정 (모델 · 토큰 · 기억)', function () { chatSettings('rp'); }],
            ['행동 설정 (문체 · 유저노트)', function () { show('settings'); }],
            ['새로 고침', function () { reload(); }]
        ]);
    };
    var rpFirstBusy = false;
    async function rpFirst() {   // 첫 장면: 비어 있으면 설정의 첫 장면을 넣음
        var f = cfg && cfg.rp && String(cfg.rp.first || '').trim();
        if (!f || rpFirstBusy || (store.rp || []).length) return;
        rpFirstBusy = true;
        var row = { id: uid('p'), from: 'ai', text: names(f), at: stamp(), first: true };
        try { setStore(await Core.modifyJSON(CHAT, STORE0(), function (d) { if (!(d.rp || []).length) d.rp = [row]; }, '첫 장면')); if (tab === 'rp') renderRp(); } catch (e) {}
        rpFirstBusy = false;
    }

    // ---------------------------------------------------------------- 채팅 설정 (케이브덕 종량제 설정처럼: 모델 · 토큰 · 추론 · 길이 · 기억)
    var MODELS = [['gemini-4-hydrogen', '하이드로젠'], ['gemini-4-carbon', '카본'], ['gemini-4-argon', '아르곤'],
                  ['gemini-4-neon', '네온'], ['gemini-3.8-flash', '3.8 플래시'], ['claude-opus-5-5', '오푸스 5.5']];
    var TOK = [1024, 2048, 4096, 8192, 16384, 32768, 65536], THINKS = ['off', 'low', 'medium', 'high'], THINK_KO = ['끄기', '낮음', '보통', '높음'];
    var csQueue = {}, csTimer = null;
    function csSet(path, v) {           // 바로 저장 (0.6초 모아서)
        cfg = cfg || {}; setP(cfg, path, v); csQueue[path] = v; draft = null;
        clearTimeout(csTimer);
        csTimer = setTimeout(async function () {
            var q = csQueue; csQueue = {};
            try { cfg = await Core.modifyJSON(CONFIG, {}, function (d) { Object.keys(q).forEach(function (k) { setP(d, k, q[k]); }); }, '설정'); cfgExists = true; toast('저장했어요', 1200); }
            catch (e) { fail(e); }
        }, 600);
    }
    function cv(path, dflt) { var v = getP(cfg || {}, path); return v === undefined || v === null || v === '' ? dflt : v; }
    function chatSettings(mode) {
        var rp = mode === 'rp', light = (cv('models.light', []) || []).slice(), rpm = (cv('rp.models', []) || []).slice();
        var cur = rp ? (rpm[0] || light[0] || '') : (light[0] || '');
        var opts = MODELS.slice(); if (cur && !MODELS.some(function (m) { return m[0] === cur; })) opts.push([cur, cur + ' (직접 넣은 모델)']);
        var tk = rp ? 'rp.max_tokens' : 'max_tokens_chat', thk = rp ? 'rp.think' : 'think.chat';
        var tVal = +cv(tk, rp ? 8192 : 4096), tIdx = Math.max(0, TOK.findIndex(function (x) { return x >= tVal; })); if (tIdx < 0) tIdx = TOK.length - 1;
        var thVal = cv(thk, '') || cv('think.chat', 'high'), thIdx = Math.max(0, THINKS.indexOf(thVal));
        var row = function (label, val, desc, input, id) {
            return '<div class="cs-row"><div class="cs-head"><b>' + label + '</b><span class="cs-val" id="' + id + '">' + val + '</span></div>' +
                (desc ? '<p class="desc">' + desc + '</p>' : '') + input + '</div>';
        };
        var range = function (id, min, max, step, v) { return '<input type="range" class="cs-range" id="' + id + '" min="' + min + '" max="' + max + '" step="' + step + '" value="' + v + '">'; };
        var h = '<p class="desc">' + (rp ? '행동(직접 만나서)' : '카톡') + ' 대화에 쓰는 설정이에요. 바꾸면 바로 저장돼요. 사용한 토큰만큼 크레딧이 들어요.</p>' +
            '<div class="cs-row"><div class="cs-head"><b>모델</b></div><div id="csModel" class="cs-pills">' +
            opts.map(function (m) { return '<button type="button" class="cs-pill' + (m[0] === cur ? ' on' : '') + '" data-v="' + esc(m[0]) + '">' + esc(m[1]) + '</button>'; }).join('') +
            '</div><p class="desc">고른 모델이 먼저, 원래 넣어 둔 모델들은 안 될 때 예비로 써요. 이름이 틀리면 설정 → AI 옵션에서 고쳐 주세요.</p></div>' +
            row('최대 토큰', tIdx === TOK.length - 1 ? '제한 없음' : TOK[tIdx].toLocaleString(), 'AI 응답의 상한선 (생각 + 출력). 너무 낮으면 답이 잘려요.', range('csTok', 0, TOK.length - 1, 1, tIdx), 'csTokV') +
            row('추론 길이', THINK_KO[thIdx], '높을수록 깊게 생각하지만 느리고 비싸요. 카톡은 낮음이 자연스러워요.', range('csThink', 0, 3, 1, thIdx), 'csThinkV') +
            (rp ? '<div class="cs-row"><div class="cs-head"><b>출력 길이 지침</b><input type="checkbox" id="csLenOn"' + (cv('rp.len_on', true) ? ' checked' : '') + '></div>' +
                '<p class="desc">답의 목표 글자 수 범위예요.</p><div class="cs-len"><input type="number" id="csLenMin" value="' + cv('rp.len_min', 700) + '" step="50"> ~ ' +
                '<input type="number" id="csLenMax" value="' + cv('rp.len_max', 1200) + '" step="50"> <span class="desc">(단위: 글자)</span></div></div>'
                : row('단답 · 끊어 보내기', { off: '끄기', some: '가끔', often: '자주' }[cv('short_style', 'some')] || '가끔', '', '<select id="csShort" class="cs-select"><option value="off">끄기</option><option value="some">가끔</option><option value="often">자주</option></select>', 'csShortV') +
                  row('말풍선 최대 개수', cv('max_bubbles', 4), '상한일 뿐 매번 이만큼 오진 않아요.', range('csBub', 1, 8, 1, cv('max_bubbles', 4)), 'csBubV')) +
            (rp ? '' : '<div class="cs-row"><div class="cs-head"><b>번역 보이기</b><input type="checkbox" id="csTr"' + (cv('translate', false) ? ' checked' : '') + '></div><p class="desc">캐릭터 말풍선 밑엔 한국어, 내 말풍선은 캐릭터 언어 번역이 크게, 내가 쓴 말은 밑에 작게 (다음 답장부터)</p></div>') +
            (rp ? '<div class="cs-row"><div class="cs-head"><b>유저 사칭</b><input type="checkbox" id="csImp"' + (cv('rp.impersonate', false) ? ' checked' : '') + '></div><p class="desc">켜면 캐릭터가 내 대사 · 행동까지 대신 써서 장면을 이어 가요. 한 번만 쓰고 싶으면 <b>!사칭</b>을 보내요.</p></div>' : '') +
            (rp ? '<div class="cs-row"><div class="cs-head"><b>상태창</b><input type="checkbox" id="csSt"' + (cv('rp.status', false) ? ' checked' : '') + '></div>' +
                '<input type="text" class="cs-text" id="csStF" value="' + esc(cv('rp.status_fields', '호감도, 장소, 시간, 옷차림, 속마음')) + '" placeholder="호감도, 장소, 시간, 옷차림, 속마음">' +
                '<p class="desc">켜면 장면마다 아래에 상태창이 붙어요. 보여 줄 항목을 쉼표로 적어요. 숫자 항목(호감도 등)은 막대로 보여요.</p></div>' : '') +
            '<div class="cs-row"><div class="cs-head"><b>웹 검색</b><input type="checkbox" id="csWeb"' + (cv(rp ? 'rp.web' : 'web_search', false) ? ' checked' : '') + '></div><p class="desc">최신 정보를 검색해서 답에 반영 (Gemini만)</p></div>' +
            '<h4 class="cs-sub">단기 기억 설정</h4>' +
            row('최근 대화 기억', cv(rp ? 'rp.history' : 'history', rp ? 20 : 30) + (rp ? '턴' : '개'), '답할 때 최근 대화 원문을 요약 없이 얼마나 볼지', range('csHist', 4, rp ? 60 : 100, 1, cv(rp ? 'rp.history' : 'history', rp ? 20 : 30)), 'csHistV') +
            row('단기 기억 생성 주기', cv('short_every', 10) + '턴', '몇 턴마다 단기 기억을 만들지. 작을수록 자주, 클수록 한 번에 길게 요약해요.', range('csEvery', 2, 40, 1, cv('short_every', 10)), 'csEveryV') +
            row('단기 기억 활성화 개수', cv('short_count', 12) + '개', '넘어가는 오래된 단기 기억은 요약되어 장기 기억으로 넘어가요.', range('csCount', 1, 40, 1, cv('short_count', 12)), 'csCountV') +
            row('대화 당 요약 글자 수', cv('short_chars', 150) + '자 / 턴', '각 턴을 몇 자로 요약할지 (대략)', range('csChars', 50, 400, 10, cv('short_chars', 150)), 'csCharsV') +
            row('로어북 주입 한도', (+cv('lore_budget', 4000)).toLocaleString() + '자', '조건이 맞는 로어북을 최대 몇 자까지 넣을지. 늘리면 설정을 더 반영하지만 비용이 늘어요.', range('csLore', 1000, 20000, 500, cv('lore_budget', 4000)), 'csLoreV');
        var b = sheet('채팅 설정 · ' + (rp ? '행동' : '카톡'), h);
        var on = function (id, fn) { var el = $('#' + id, b); if (el) el.addEventListener('input', function () { fn(el); }); };
        $('#csModel', b).onclick = function (e) {
            var p = e.target.closest('.cs-pill'); if (!p || p.classList.contains('on')) return;
            $$('.cs-pill', this).forEach(function (x) { x.classList.toggle('on', x === p); });
            var v = p.dataset.v;
            if (rp) csSet('rp.models', [v].concat(rpm.filter(function (x) { return x !== v; })).concat(rpm.length ? [] : light.filter(function (x) { return x !== v; })));
            else { csSet('models.light', [v].concat(light.filter(function (x) { return x !== v; }))); modelChip(); }
        };
        on('csTok', function (el) { var i = +el.value; $('#csTokV', b).textContent = i === TOK.length - 1 ? '제한 없음' : TOK[i].toLocaleString(); csSet(tk, TOK[i]); });
        on('csThink', function (el) { $('#csThinkV', b).textContent = THINK_KO[+el.value]; csSet(thk, THINKS[+el.value]); });
        if (rp) {
            $('#csLenOn', b).onchange = function () { csSet('rp.len_on', this.checked); };
            on('csLenMin', function (el) { if (+el.value > 0) csSet('rp.len_min', +el.value); });
            on('csLenMax', function (el) { if (+el.value > 0) csSet('rp.len_max', +el.value); });
        } else {
            var sh = $('#csShort', b); sh.value = cv('short_style', 'some');
            sh.onchange = function () { $('#csShortV', b).textContent = { off: '끄기', some: '가끔', often: '자주' }[sh.value]; csSet('short_style', sh.value); };
            on('csBub', function (el) { $('#csBubV', b).textContent = el.value; csSet('max_bubbles', +el.value); });
        }
        if ($('#csTr', b)) $('#csTr', b).onchange = function () { csSet('translate', this.checked); if (tab === 'chat') renderChat(true); };
        if ($('#csImp', b)) $('#csImp', b).onchange = function () { csSet('rp.impersonate', this.checked); };
        if ($('#csSt', b)) { $('#csSt', b).onchange = function () { csSet('rp.status', this.checked); }; $('#csStF', b).onchange = function () { csSet('rp.status_fields', this.value.trim()); }; }
        $('#csWeb', b).onchange = function () { csSet(rp ? 'rp.web' : 'web_search', this.checked); };
        on('csHist', function (el) { $('#csHistV', b).textContent = el.value + (rp ? '턴' : '개'); csSet(rp ? 'rp.history' : 'history', +el.value); });
        on('csEvery', function (el) { $('#csEveryV', b).textContent = el.value + '턴'; csSet('short_every', +el.value); });
        on('csCount', function (el) { $('#csCountV', b).textContent = el.value + '개'; csSet('short_count', +el.value); });
        on('csChars', function (el) { $('#csCharsV', b).textContent = el.value + '자 / 턴'; csSet('short_chars', +el.value); });
        on('csLore', function (el) { $('#csLoreV', b).textContent = (+el.value).toLocaleString() + '자'; csSet('lore_budget', +el.value); });
        iosify(b);
    }
    // 채팅 설정을 아이폰 설정 앱처럼: 묶음 카드 · 아래 설명 · 스위치 · 세그먼트 · 슬라이더 채움
    function iosify(b) {
        $('#sheet').classList.add('cs-ios');
        var close = function () { $('#sheet').classList.remove('cs-ios'); };
        $('#sheetClose').addEventListener('click', close, { once: true });
        new MutationObserver(function (_, o) { if ($('#sheet').hidden) { close(); o.disconnect(); } }).observe($('#sheet'), { attributes: true, attributeFilter: ['hidden'] });
        var intro = b.firstElementChild; if (intro && intro.matches('p.desc')) intro.classList.add('ig-intro');
        $$('.cs-row', b).forEach(function (row) {
            var card = document.createElement('div'); card.className = 'ig';
            row.parentNode.insertBefore(card, row); card.appendChild(row);
            $$(':scope > p.desc', row).forEach(function (d) { d.className = 'ig-foot'; card.after(d); });
            var cb = $('.cs-head input[type=checkbox]', row); if (cb) cb.classList.add('ios-sw');
            var rg = $('.cs-range', row);
            if (rg) {
                var fill = function () { rg.style.setProperty('--p', ((rg.value - rg.min) / (rg.max - rg.min) * 100) + '%'); };
                fill(); rg.addEventListener('input', fill); row.classList.add('has-range');
            }
        });
        var th = $('#csThink', b);                     // 추론 길이: 세그먼트
        if (th) {
            var seg = document.createElement('div'); seg.className = 'ios-seg';
            seg.innerHTML = THINK_KO.map(function (k, i) { return '<button type="button" data-i="' + i + '"' + (+th.value === i ? ' class="on"' : '') + '>' + k + '</button>'; }).join('');
            seg.onclick = function (e) {
                var x = e.target.closest('button'); if (!x || x.classList.contains('on')) return;
                $$('button', seg).forEach(function (y) { y.classList.toggle('on', y === x); });
                th.value = x.dataset.i; th.dispatchEvent(new Event('input'));
            };
            th.hidden = true; th.after(seg); th.closest('.cs-row').classList.remove('has-range'); th.closest('.cs-row').classList.add('has-seg');
            var v = $('#csThinkV', b); if (v) v.hidden = true;
        }
        $$('.cs-sub', b).forEach(function (h) { h.className = 'ig-head'; });
    }

    // ---------------------------------------------------------------- 보이스톡 · 페이스톡 (Gemini Live 실시간 음성: 브라우저가 직접 연결, 1회용 임시 키는 Actions가 만들어 줌)
    var call = null, handledCalls = {};
    var LIVE_URL = 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1alpha.GenerativeService.BidiGenerateContentConstrained?access_token=';
    $('#btnCall').onclick = function () {
        var r = this.getBoundingClientRect();
        var io = isImsg();
        menu(r.left - 90, r.bottom + 4, [[io ? '음성 통화' : '보이스톡', function () { startCall('voice'); }, 'phone'], [io ? 'FaceTime' : '페이스톡', function () { startCall('face'); }, 'video']]);
    };
    function checkIncoming(rows) {
        if (call) return;
        (rows || []).forEach(function (m) {
            if (call || m.from !== 'ai' || m.call_state || handledCalls[m.id] || !CALL_RE.test(visible(m.text))) return;
            if (Date.now() - new Date(m.at).getTime() > 3 * 60000) return;     // 3분 지난 건 부재중으로만
            ringIn(m);
        });
    }
    function callKo(k) { return k === 'face' ? (isImsg() ? 'FaceTime' : '페이스톡') : (isImsg() ? '음성 통화' : '보이스톡'); }
    function callUI(phase) {
        var c = $('#call'), face = call.kind === 'face', io = isImsg();      // 아이메시지 테마: 아이폰 전화 · FaceTime 화면
        c.hidden = false; c.className = 'call' + (face ? ' face' : '') + (io ? ' ios' : '') + (phase === 'incoming' || phase === 'dialing' ? ' ringing' : '') + (phase === 'on' ? ' on' : '') + (phase ? ' ph-' + phase : '');
        $('#callBg').style.backgroundImage = 'url("' + avURL + '")';
        $('#callAv').src = avURL; $('#callName').textContent = C('ai_name') || 'AI';
        $('#callKind').textContent = io ? (face ? 'FaceTime' : '') : face ? '페이스톡' : '보이스톡';
        var B = function (cls, icon, label, fn) { return { cls: cls, icon: icon, label: label, fn: fn }; }, btns;
        if (phase === 'incoming') {
            $('#callState').textContent = io ? (face ? 'FaceTime 영상…' : '휴대전화') : (face ? '페이스톡' : '보이스톡') + ' 수신 중…';
            btns = [B('no', io ? pg('phone', 'hang') : pg('x'), '거절', function () { declineCall('declined'); }), B('yes', pg(face ? 'video' : 'phone'), io ? '응답' : '수락', acceptCall)];
        } else {
            if (phase === 'dialing') $('#callState').textContent = io ? (face ? 'FaceTime…' : '전화 거는 중…') : '연결 중…';
            btns = [B(call.muted ? 'off' : '', pg(call.muted ? 'micoff' : 'mic'), io ? '소리 끔' : call.muted ? '음소거 해제' : '음소거', function () { call.muted = !call.muted; callUI(call.phase); }),
                    B(cfgCap() ? 'off' : '', pg('captions'), '자막', function () { capOn(!cfgCap()); callUI(call.phase); })];
            if (face) btns.push(B('', pg('flip'), io ? '전환' : '카메라 전환', flipCam));
            btns.push(B('end', pg('phone', 'hang'), '종료', function () { endCall(); }));
        }
        call.phase = phase;
        var box = $('#callBtns'); box.innerHTML = '';
        btns.forEach(function (b) {
            var el = document.createElement('button'); el.className = b.cls; el.innerHTML = '<i>' + b.icon + '</i>' + b.label;
            el.onclick = b.fn; box.appendChild(el);
        });
        $('#callCap').hidden = !(cfgCap() && phase === 'on');
    }
    var capPref = null;
    function cfgCap() { return capPref !== null ? capPref : C('call_captions') !== false; }
    function capOn(v) { capPref = v; }
    // 신호음 (카톡 느낌 두 음)
    function ring(on) {
        if (!call) return;
        if (!on) { if (call.ringT) clearInterval(call.ringT); call.ringT = null; return; }
        var ctx = call.out, beep = function () {
            [0, 0.42].forEach(function (d, i) {
                var o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.value = i ? 784 : 659; g.gain.value = 0.0001;
                o.connect(g); g.connect(ctx.destination); var t = ctx.currentTime + d;
                g.gain.exponentialRampToValueAtTime(0.18, t + 0.03); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.38); o.start(t); o.stop(t + 0.4);
            });
            if (call.dir === 'in' && navigator.vibrate) navigator.vibrate(400);
        };
        beep(); call.ringT = setInterval(beep, 2200);
    }
    function newCall(kind, dir, msg) {
        var AC = window.AudioContext || window.webkitAudioContext;
        call = { kind: kind, dir: dir, msg: msg || null, lines: [], muted: false, at: stamp(), t0: 0, out: new AC(), play: 0, srcs: [], facing: 'user' };
        if (call.out.resume) call.out.resume();
    }
    function ringIn(m) {
        if (call) return;
        handledCalls[m.id] = 1;
        newCall(CALL_RE.exec(visible(m.text))[1] === '페이스톡' ? 'face' : 'voice', 'in', m);
        callUI('incoming'); ring(true);
        call.tokenP = getToken(call.kind);                 // 울리는 동안 미리 연결 준비
        call.missT = setTimeout(function () { if (call && call.phase === 'incoming') declineCall('missed'); }, 45000);
    }
    async function startCall(kind) {
        if (call) return;
        newCall(kind, 'out');
        callUI('dialing'); ring(true);
        call.tokenP = getToken(kind);
        await connectCall();
    }
    async function acceptCall() {
        clearTimeout(call.missT); callUI('dialing');
        if (call.msg) markCall(call.msg.id, 'answered');
        await connectCall();
    }
    function declineCall(state) {
        if (!call) return;
        var m = call.msg; clearTimeout(call.missT); ring(false); closeCall();
        if (m) markCall(m.id, state);
    }
    // ---------------------------------------------------------------- 송금 (카카오페이처럼 보이는 카드 · 진짜 돈은 안 오감)
    function won(n) { return (+String(n).replace(/\D/g, '') || 0).toLocaleString('ko-KR') + '원'; }
    function payState(m, me) {   // 내가 보낸 건 캐릭터가 답하면 받은 걸로
        if (m.pay_state) return m.pay_state;
        if (me && m.at <= (store.answered_upto || '')) return 'recv';
        return '';
    }
    function payOn() { return document.documentElement.getAttribute('data-theme') !== 'imsg'; }
    var PAY_ART = '<svg viewBox="0 0 220 96" aria-hidden="true"><g transform="rotate(-14 52 40)"><rect x="22" y="26" width="58" height="30" rx="4" fill="#7cc576"/><rect x="26" y="30" width="50" height="22" rx="2" fill="none" stroke="#4f9f4a" stroke-width="2"/><circle cx="51" cy="41" r="7" fill="#4f9f4a"/></g>' +
        '<g transform="rotate(16 170 34)"><rect x="140" y="18" width="58" height="30" rx="4" fill="#7cc576"/><rect x="144" y="22" width="50" height="22" rx="2" fill="none" stroke="#4f9f4a" stroke-width="2"/><circle cx="169" cy="33" r="7" fill="#4f9f4a"/></g>' +
        '<rect x="80" y="38" width="62" height="44" rx="6" fill="#fff"/><path d="M80 44l31 20 31-20" fill="none" stroke="#f2c200" stroke-width="3"/><circle cx="111" cy="34" r="15" fill="#ffc83a" stroke="#e39b00" stroke-width="3"/><text x="111" y="40" font-size="16" font-weight="800" text-anchor="middle" fill="#b36b00" font-family="Arial">₩</text>' +
        '<circle cx="186" cy="74" r="9" fill="#ffc83a" stroke="#e39b00" stroke-width="2.5"/><circle cx="34" cy="78" r="6" fill="#ffc83a" stroke="#e39b00" stroke-width="2"/><path d="M60 14l3 6M66 10l1 6M156 66l5 3M150 74l6 1" stroke="#191919" stroke-width="2.4" stroke-linecap="round"/></svg>';
    var PAY_FOOT = '<div class="kp-foot"><span class="kp-logo"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 4.5c-3.6 0-6.5 2.2-6.5 5 0 1.8 1.2 3.4 3 4.3l-.6 2.3 2.6-1.7c.5.1 1 .1 1.5.1 3.6 0 6.5-2.2 6.5-5s-2.9-5-6.5-5z" fill="#191919"/></svg></span>카카오페이<span class="kp-ch">›</span></div>';
    function payHTML(m, me, pm) {
        var st = payState(m, me), memo = (pm[2] || '').trim(), amt = won(pm[1]);
        var head = me ? amt + '을 보냈어요.' : amt + '을 받으세요.';
        var sub = memo || (me ? '송금 받기 전까지 보낸 분은 내역 상세 화면에서 취소할 수 있어요.' : '');
        var btn = me ? '내역 보기' : st === 'recv' ? '받기 완료' : st === 'back' ? '돌려보냄' : '받기';
        return '<div class="bub paycard' + (!me && st ? ' done' : '') + '" data-pay="' + esc(m.id) + '"><div class="kp-art">' + PAY_ART + '</div>' +
            '<div class="kp-body"><p class="kp-h">' + head + '</p>' + (sub ? '<p class="kp-sub">' + esc(sub) + '</p>' : '') +
            '<span class="kp-btn">' + btn + '</span></div>' + PAY_FOOT + '</div>';
    }
    function withReceipts(list) {   // '받기 완료' 카드를 받은 시각 자리에 끼워 넣음
        if (!payOn()) return list;
        var out = list.slice();
        list.forEach(function (m) {
            var rc = receiptOf(m); if (!rc) return;
            var i = out.indexOf(m) + 1;
            while (i < out.length && out[i].at <= rc.at) i++;
            out.splice(i, 0, rc);
        });
        return out;
    }
    function receiptOf(m) {          // 받은 쪽에서 '받기 완료!' 카드 (저장 안 하고 그려 주기만)
        if (m._receipt || !payOn()) return null;
        var pm = PAY_RE.exec(visible(m.text)); if (!pm) return null;
        var st = payState(m, m.from === 'me'); if (!st) return null;
        return { id: m.id + '_r', from: m.from === 'me' ? 'ai' : 'me', text: '', at: m.pay_at || m.at, _receipt: { st: st, amt: won(pm[1]), of: m.id } };
    }
    function receiptHTML(m) {
        var r = m._receipt, back = r.st === 'back';
        return '<div class="bub paycard receipt" data-pay="' + esc(r.of) + '"><div class="kp-body"><p class="kp-h">' + r.amt + (back ? ' 돌려보냈어요.' : ' 받기 완료!') + '</p>' +
            '<p class="kp-sub">' + (back ? '보낸 분에게 다시 돌아갔어요.' : '받은 카카오페이머니는 송금 및 온/오프라인 결제에 쓸 수 있어요.') + '</p></div>' + PAY_FOOT + '</div>';
    }
    function payOpen(id) {
        var m = allMsgs().find(function (r) { return r.id === id; }); if (!m) return;
        var pm = PAY_RE.exec(visible(m.text)); if (!pm) return;
        var me = m.from === 'me', st = payState(m, me), memo = (pm[2] || '').trim();
        var who = me ? (C('ai_name') || 'AI') + '에게' : (C('ai_name') || 'AI') + '이(가) 보냄';
        var b = sheet('송금', '<div class="pay-view"><span class="pv-ic">' + pg('won') + '</span><p class="pv-who">' + esc(names(who)) + '</p>' +
            '<p class="pv-amt">' + won(pm[1]) + '</p>' + (memo ? '<p class="pv-memo">' + esc(memo) + '</p>' : '') +
            '<p class="pv-at">' + esc(m.at.slice(0, 10).replace(/-/g, '.') + ' ' + m.at.slice(11, 16)) + '</p>' +
            (!me && !st ? '<div class="pv-btns"><button type="button" class="pv-no">돌려보내기</button><button type="button" class="pv-ok">받기</button></div>'
                : '<p class="pv-st">' + (st === 'recv' ? '받기 완료' : st === 'back' ? (me ? '돌려받았어요' : '돌려보냈어요') : '상대가 아직 안 받았어요') + '</p>') + '</div>');
        var ok = $('.pv-ok', b), no = $('.pv-no', b);
        if (ok) ok.onclick = function () { $('#sheet').hidden = true; markPay(id, 'recv'); toast(won(pm[1]) + ' 받았어요'); };
        if (no) no.onclick = function () { $('#sheet').hidden = true; markPay(id, 'back'); toast('돌려보냈어요'); };
    }
    async function markPay(id, state) {
        var fn = function (d) { (d.chat || []).forEach(function (r) { if (r.id === id) { r.pay_state = state; r.pay_at = stamp(); } }); };
        fn(store); renderChat(true);
        try { setStore(await Core.modifyJSON(CHAT, STORE0(), fn, '송금')); } catch (e) {}
    }
    // ---------------------------------------------------------------- 선물하기 (카톡 선물하기 카드): [선물: 상품명 / 메시지] + row.gift {name, brand, msg, card, img}
    var GIFT_RE = /^\[\s*선물\s*[:：]\s*([^\]\/|]+?)\s*(?:[\/|]\s*([^\]]*?))?\s*\]$/;
    var GIFT_CARDS = {
        basic: ['선물', '🎁', 'linear-gradient(160deg,#d6ecff,#a9d1ff)'], bday: ['생일 축하해', '🎂', 'linear-gradient(160deg,#ffe0ec,#ffb3cf)'],
        thanks: ['고마워', '💐', 'linear-gradient(160deg,#fff3cf,#ffd98a)'], love: ['사랑해', '💕', 'linear-gradient(160deg,#ffd9d9,#ff9fae)'],
        cheer: ['힘내', '🍀', 'linear-gradient(160deg,#e0f8dc,#a8e6a1)'], sorry: ['미안해', '🥺', 'linear-gradient(160deg,#ece4ff,#c7b6ff)']
    };
    var GIFT_EMO = [[/커피|아메리카노|라떼|카페|coffee/i, '☕'], [/케이크|cake/i, '🍰'], [/꽃|부케|flower/i, '💐'], [/치킨|chicken/i, '🍗'], [/피자/, '🍕'],
        [/버블티|밀크티/, '🧋'], [/아이스크림|빙수/, '🍦'], [/도넛/, '🍩'], [/초콜릿|초코/, '🍫'], [/쿠키|마카롱|디저트/, '🧁'], [/인형|곰/, '🧸'],
        [/향수|립|화장품|핸드크림/, '💄'], [/반지|목걸이|귀걸이|팔찌/, '💍'], [/떡볶이|분식/, '🍢'], [/햄버거|버거/, '🍔'], [/와인|술|맥주/, '🍷'], [/과일|딸기/, '🍓']];
    function giftEmo(n) { for (var i = 0; i < GIFT_EMO.length; i++) if (GIFT_EMO[i][0].test(n || '')) return GIFT_EMO[i][1]; return '🎁'; }
    function cardFor(msg) {
        return /생일|생축|birthday/i.test(msg) ? 'bday' : /고마|감사|thank/i.test(msg) ? 'thanks' : /사랑|좋아해|love/i.test(msg) ? 'love'
            : /힘내|응원|화이팅|파이팅|고생/.test(msg) ? 'cheer' : /미안|sorry/i.test(msg) ? 'sorry' : 'basic';
    }
    function giftOf(m) {
        var gm = GIFT_RE.exec(visible(m.text) || ''); if (!gm) return null;
        var g = m.gift || {}, msg = g.msg != null ? g.msg : (gm[2] || '').trim();
        return { name: g.name || gm[1].trim(), brand: g.brand || '', msg: msg, card: GIFT_CARDS[g.card] ? g.card : cardFor(msg), img: g.img || '', me: m.from === 'me', st: m.gift_state || '' };
    }
    var GIFT_LOGO = '<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="3.5" y="8" width="13" height="9" rx="1.2" fill="#ff5a5a"/><rect x="2.5" y="5.5" width="15" height="3.5" rx="1" fill="#ff7b7b"/><path d="M10 5.5V17" stroke="#fff" stroke-width="1.6"/><path d="M10 5.5C8.6 3 6 3 6.3 4.6c.3 1.2 2.4 1 3.7.9M10 5.5c1.4-2.5 4-2.5 3.7-.9-.3 1.2-2.4 1-3.7.9" fill="none" stroke="#ff5a5a" stroke-width="1.3"/></svg>';
    function giftThumb(g, big) {
        return '<span class="gc-th' + (big ? ' big' : '') + '"' + (g.img ? ' data-gimg="' + esc(g.img) + '"' : '') + '>' + (g.img ? '<img alt="">' : '<i>' + giftEmo(g.name) + '</i>') + '</span>';
    }
    function giftCardArt(g, big) {
        var c = GIFT_CARDS[g.card] || GIFT_CARDS.basic;
        return '<div class="gc-card' + (big ? ' big' : '') + '" style="background:' + c[2] + '"><span class="gc-emo">' + c[1] + '</span><b class="gc-title">' + esc(c[0]) + '</b>' +
            (g.msg ? '<p class="gc-msg">' + esc(g.msg) + '</p>' : '') + '</div>';
    }
    function giftHTML(m) {
        var g = giftOf(m), a = C('ai_name') || 'AI';
        var head = g.me ? names(a + '에게 선물을 보냈어요.') : '선물이 도착했어요!';
        var btn = g.me ? '선물 보기' : g.st === 'recv' ? '받기 완료' : '선물 받기';
        return '<div class="bub giftcard' + (!g.me && g.st ? ' done' : '') + '" data-gift="' + esc(m.id) + '">' + giftCardArt(g) +
            '<div class="gc-body"><p class="gc-h">' + esc(head) + '</p><div class="gc-item">' + giftThumb(g) + '<span class="gc-it">' + (g.brand ? '<small>' + esc(g.brand) + '</small>' : '') +
            '<b>' + esc(g.name) + '</b></span></div><span class="kp-btn">' + btn + '</span></div>' +
            '<div class="kp-foot"><span class="gc-logo">' + GIFT_LOGO + '</span>선물하기<span class="kp-ch">›</span></div></div>';
    }
    function giftImgs(root) {
        $$('[data-gimg]', root).forEach(function (el) {
            var img = $('img', el); if (!img || img.getAttribute('src')) return;
            Core.imageURL(el.dataset.gimg).then(function (u) { if (u) img.src = u; }).catch(function () {});
        });
    }
    function giftOpen(id) {
        var m = allMsgs().find(function (r) { return r.id === id; }), g = m && giftOf(m); if (!g) return;
        var a = C('ai_name') || 'AI', u = C('user_name') || '나';
        var b = sheet('선물', '<div class="gift-view">' + giftCardArt(g, true) +
            '<div class="gv-item">' + giftThumb(g, true) + '<span class="gc-it">' + (g.brand ? '<small>' + esc(g.brand) + '</small>' : '') + '<b>' + esc(g.name) + '</b>' +
            '<small>' + esc(names(g.me ? 'To. ' + a : 'From. ' + a)) + ' · ' + esc(m.at.slice(0, 10).replace(/-/g, '.') + ' ' + m.at.slice(11, 16)) + '</small></span></div>' +
            (!g.me && !g.st ? '<button type="button" class="pn-go gv-ok">선물 받기</button>'
                : '<p class="pv-st">' + (g.me ? names(a + '에게 보낸 선물이에요') : '받기 완료 · ' + esc(u) + '의 선물함에 있어요') + '</p>') + '</div>');
        giftImgs(b);
        var ok = $('.gv-ok', b);
        if (ok) ok.onclick = function () { $('#sheet').hidden = true; markGift(id); toast('선물을 받았어요 🎁'); };
    }
    async function markGift(id) {
        var fn = function (d) { (d.chat || []).forEach(function (r) { if (r.id === id) { r.gift_state = 'recv'; r.gift_at = stamp(); } }); };
        fn(store); renderChat(true);
        try { setStore(await Core.modifyJSON(CHAT, STORE0(), fn, '선물')); } catch (e) {}
    }
    var GIFT_QUICK = [['☕', '아이스 아메리카노'], ['🍰', '조각 케이크'], ['💐', '꽃다발'], ['🍗', '치킨'], ['🧋', '버블티'], ['🍦', '아이스크림'], ['🍫', '초콜릿'], ['🧸', '곰인형']];
    function giftSend() {
        var card = 'basic', file = null;
        var b = sheet('선물하기', '<div class="gift-new"><p class="gn-l">메시지 카드</p><div class="gn-cards">' +
            Object.keys(GIFT_CARDS).map(function (k) { var c = GIFT_CARDS[k]; return '<button type="button" data-card="' + k + '" style="background:' + c[2] + '"><i>' + c[1] + '</i><span>' + esc(c[0]) + '</span></button>'; }).join('') +
            '</div><textarea class="gn-msg" maxlength="80" rows="2" placeholder="카드에 적을 메시지 (선택)"></textarea>' +
            '<p class="gn-l">선물</p><div class="gn-item"><button type="button" class="gn-ph" title="상품 사진"><i>＋</i><small>사진</small><img alt="" hidden></button>' +
            '<div class="gn-f"><input class="gn-brand" maxlength="20" placeholder="브랜드 (선택)"><input class="gn-name" maxlength="40" placeholder="상품명 (예: 아이스 아메리카노)"></div></div>' +
            '<div class="gn-quick">' + GIFT_QUICK.map(function (q) { return '<button type="button" data-q="' + esc(q[1]) + '">' + q[0] + ' ' + esc(q[1]) + '</button>'; }).join('') + '</div>' +
            '<div class="gn-prev"></div><button type="button" class="pn-go gn-go" disabled>선물 보내기</button>' +
            '<input type="file" class="gn-file" accept="image/*" hidden></div>');
        var nm = $('.gn-name', b), br = $('.gn-brand', b), msg = $('.gn-msg', b), go = $('.gn-go', b), fin = $('.gn-file', b), ph = $('.gn-ph', b);
        function draw() {
            $$('.gn-cards button', b).forEach(function (x) { x.classList.toggle('on', x.dataset.card === card); });
            go.disabled = !nm.value.trim();
        }
        $$('.gn-cards button', b).forEach(function (x) { x.onclick = function () { card = x.dataset.card; draw(); }; });
        $$('.gn-quick button', b).forEach(function (x) { x.onclick = function () { nm.value = x.dataset.q; draw(); }; });
        nm.oninput = draw;
        ph.onclick = function () { fin.click(); };
        fin.onchange = function () {
            file = fin.files[0] || null; fin.value = '';
            var im = $('img', ph); if (file) { im.src = URL.createObjectURL(file); im.hidden = false; ph.classList.add('on'); }
        };
        go.onclick = async function () {
            var name = nm.value.replace(/[\[\]\/|]/g, ' ').trim(), brand = br.value.replace(/[\[\]\/|]/g, ' ').trim(), ms = msg.value.replace(/[\[\]]/g, ' ').replace(/\s*\n\s*/g, ' ').trim();
            if (!name) return;
            go.disabled = true; go.textContent = '보내는 중…';
            var g = { name: name, msg: ms, card: card };
            if (brand) g.brand = brand;
            try { if (file) g.img = (await Core.uploadImage(file, 'gift')).path; }
            catch (e) { go.disabled = false; go.textContent = '선물 보내기'; return fail(e); }
            $('#sheet').hidden = true;
            await save({ id: uid('m'), from: 'me', text: '[선물: ' + (brand ? brand + ' ' : '') + name + (ms ? ' / ' + ms.replace(/[\/|]/g, ' ') : '') + ']', at: stamp(), gift: g });
        };
        draw();
    }
    // ---------------------------------------------------------------- 내역: 송금 · 선물함 (받은 선물 · 보낸 선물)
    function showLedger(view) {
        view = view || 'pay';
        var all = allMsgs(), a = C('ai_name') || 'AI';
        var when = function (at) { return at.slice(0, 10).replace(/-/g, '.') + ' ' + at.slice(11, 16); };
        var tabs = '<div class="lg-tabs">' + [['pay', '송금 내역'], ['gin', '받은 선물'], ['gout', '보낸 선물']].map(function (t) {
            return '<button type="button" data-lg="' + t[0] + '"' + (t[0] === view ? ' class="on"' : '') + '>' + t[1] + '</button>'; }).join('') + '</div>';
        var html = '';
        if (view === 'pay') {
            var rows = all.filter(function (m) { return !m._receipt && PAY_RE.test(visible(m.text)); }).reverse(), sin = 0, sout = 0;
            html = rows.map(function (m) {
                var pm = PAY_RE.exec(visible(m.text)), me = m.from === 'me', st = payState(m, me), amt = +String(pm[1]).replace(/\D/g, '');
                if (st !== 'back') { if (me) sout += amt; else if (st === 'recv') sin += amt; }
                var stx = st === 'recv' ? '받기 완료' : st === 'back' ? (me ? '돌려받음' : '돌려보냄') : (me ? '상대가 아직 안 받음' : '아직 안 받음');
                return '<button type="button" class="lg-row" data-pay="' + esc(m.id) + '"><span class="lg-ic pay">' + pg('won') + '</span><span class="lg-mid"><b>' + esc(names(me ? a + '에게 보냄' : a + '이(가) 보냄')) + '</b>' +
                    '<small>' + esc((pm[2] ? pm[2].trim() + ' · ' : '') + when(m.at)) + '</small></span><span class="lg-end"><b class="' + (me ? 'out' : 'in') + (st === 'back' ? ' back' : '') + '">' + (me ? '-' : '+') + won(pm[1]) + '</b><small>' + stx + '</small></span></button>';
            }).join('');
            html = '<div class="lg-sum"><span><small>받은 돈</small><b>' + won(sin) + '</b></span><span><small>보낸 돈</small><b>' + won(sout) + '</b></span></div>' + (html || '<p class="muted">송금 내역이 없어요.</p>');
        } else {
            var rows2 = all.filter(function (m) { return GIFT_RE.test(visible(m.text)) && (view === 'gout') === (m.from === 'me'); }).reverse();
            html = rows2.length ? '<div class="lg-gifts">' + rows2.map(function (m) {
                var g = giftOf(m);
                return '<button type="button" class="lg-gift" data-gift="' + esc(m.id) + '">' + giftThumb(g, true) + '<span class="gc-it">' + (g.brand ? '<small>' + esc(g.brand) + '</small>' : '') +
                    '<b>' + esc(g.name) + '</b><small>' + esc(names(g.me ? 'To. ' + a : 'From. ' + a)) + ' · ' + esc(when(m.at).slice(0, 10)) + '</small>' +
                    (!g.me ? '<em class="' + (g.st ? 'ok' : '') + '">' + (g.st ? '받기 완료' : '받기 전') + '</em>' : '') + '</span></button>';
            }).join('') + '</div>' : '<p class="muted">' + (view === 'gin' ? '받은 선물이 없어요.' : '보낸 선물이 없어요.') + '</p>';
        }
        var b = sheet('송금 · 선물 내역', '<div class="ledger">' + tabs + html + '</div>');
        giftImgs(b);
        $$('[data-lg]', b).forEach(function (x) { x.onclick = function () { showLedger(x.dataset.lg); }; });
        $$('.lg-row[data-pay]', b).forEach(function (x) { x.onclick = function () { payOpen(x.dataset.pay); }; });
        $$('.lg-gift[data-gift]', b).forEach(function (x) { x.onclick = function () { giftOpen(x.dataset.gift); }; });
    }
    function paySend() {
        var b = sheet('송금', '<div class="pay-new"><p class="pv-who">' + esc(C('ai_name') || 'AI') + '에게</p>' +
            '<input class="pn-amt" inputmode="numeric" placeholder="얼마를 보낼까요?" autocomplete="off">' +
            '<div class="pn-chips"><button type="button" data-add="10000">+1만</button><button type="button" data-add="50000">+5만</button><button type="button" data-add="100000">+10만</button><button type="button" data-add="0">지우기</button></div>' +
            '<input class="pn-memo" maxlength="30" placeholder="받는 분에게 표시 (선택)">' +
            '<button type="button" class="pn-go" disabled>보내기</button></div>');
        var amt = $('.pn-amt', b), go = $('.pn-go', b), val = 0;
        function put(v) { val = Math.min(Math.max(0, v), 99999999); amt.value = val ? val.toLocaleString('ko-KR') + '원' : ''; go.disabled = !val; go.textContent = val ? won(val) + ' 보내기' : '보내기'; }
        amt.oninput = function () { put(+amt.value.replace(/\D/g, '') || 0); };
        $$('.pn-chips button', b).forEach(function (x) { x.onclick = function () { put(+x.dataset.add ? val + +x.dataset.add : 0); }; });
        go.onclick = async function () {
            if (!val) return;
            var memo = $('.pn-memo', b).value.replace(/[\[\]\/|]/g, ' ').trim();
            $('#sheet').hidden = true;
            await save({ id: uid('m'), from: 'me', text: '[송금: ' + won(val) + (memo ? ' / ' + memo : '') + ']', at: stamp() });
        };
        setTimeout(function () { amt.focus(); }, 50);
    }
    async function markCall(id, state) {
        var fn = function (d) { (d.chat || []).forEach(function (r) { if (r.id === id) r.call_state = state; }); };
        fn(store); renderChat(true);
        try { setStore(await Core.modifyJSON(CHAT, STORE0(), fn, '통화')); } catch (e) {}
    }
    async function getToken(kind) {   // Actions가 1회용 임시 키(또는 ElevenLabs 연결 주소)를 만들어 data/call.json 에 암호화해 둠
        var since = stamp(), old = store.updated_at, res = await Core.runAI('call', { action: kind || 'voice' });
        if (res !== 'success') throw new Error('통화 연결 준비 실패 (GitHub Actions 기록 확인)');
        for (var i = 0; i < 8; i++) {
            var t = (await Core.readJSON('data/call.json', null)).data;
            if (t && (t.token || t.signed_url) && t.at >= since.slice(0, 19)) return t;
            await sleep(2500);
        }
        throw new Error(C('call_provider') === 'eleven' ? '통화 연결을 준비하지 못했어요. ElevenLabs API 키 권한(ElevenAgents)과 에이전트 ID를 확인해 주세요.' : '통화 연결을 준비하지 못했어요. 통화용 키(Secret)와 설정의 통화 모델 이름을 확인해 주세요.');
    }
    async function connectCall() {
        var c = call, tok;
        try {
            if (!c.mic) c.mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
            if (c.kind === 'face' && !c.cam) await openCam(c);
            tok = await c.tokenP;
        } catch (e) {
            if (call === c && c.rejoining) { c.rejoining = false; toast('통화를 이어 가지 못했어요', 3000); endCall(); return; }
            if (call === c) { toast(e && e.name === 'NotAllowedError' ? '마이크·카메라 권한을 허용해 주세요' : (e.message || '연결하지 못했어요'), 3500); endCall(true); }
            return;
        }
        if (call !== c) return;
        c.weather = tok.weather || c.weather || '';
        if (tok.provider === 'eleven') return connectEleven(c, tok);
        var vx = tok.provider === 'vertex', loc = tok.location || 'us-central1';
        var model = String(tok.model).replace(/^models\//, '');
        var ws = new WebSocket(vx
            ? 'wss://' + (loc === 'global' ? '' : loc + '-') + 'aiplatform.googleapis.com/ws/google.cloud.aiplatform.v1.LlmBidiService/BidiGenerateContent?access_token=' + encodeURIComponent(tok.token)
            : LIVE_URL + encodeURIComponent(tok.token));
        if (!c.t0) c.ws = ws;                       // 이어서 연결할 땐 새 연결이 준비될 때까지 지금 연결로 계속 말함
        else c.pend = ws;
        var lv = liveLevel();
        ws.onopen = function () {
            var gc = { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: tok.voice || 'Charon' } } } };
            var setup = {
                model: vx ? 'projects/' + tok.project + '/locations/' + loc + '/publishers/google/models/' + model : 'models/' + model,
                generationConfig: gc,
                systemInstruction: { parts: [{ text: callPrompt(c.kind) }] },
                inputAudioTranscription: {}, outputAudioTranscription: {}
            };
            if (lv < 4) setup.contextWindowCompression = { slidingWindow: {} };   // 페이스톡 2분 · 보이스톡 15분에 끊기던 것 없앰
            if (lv < 3) setup.sessionResumption = c.handle ? { handle: c.handle } : {};   // 연결은 10분쯤마다 끊기지만 대화를 그대로 이어받아 다시 연결
            if (lv < 2) setup.realtimeInputConfig = { automaticActivityDetection: {      // 말 끝난 걸 빨리 알아채고 바로 대답
                startOfSpeechSensitivity: 'START_SENSITIVITY_HIGH', endOfSpeechSensitivity: 'END_SENSITIVITY_HIGH',
                prefixPaddingMs: 20, silenceDurationMs: +C('call_wait') || 450 } };
            if (lv < 1) { gc.thinkingConfig = { thinkingBudget: 0 }; setup.enableAffectiveDialog = true; }   // 대답 전에 생각 안 함(빠름) · 내 말투·감정에 맞춰 말함
            ws.send(JSON.stringify({ setup: setup }));
        };
        ws.onmessage = async function (ev) {
            var msg; try { msg = JSON.parse(typeof ev.data === 'string' ? ev.data : await ev.data.text()); } catch (e) { return; }
            if (call !== c) return;
            if (msg.setupComplete) {
                c.opened = true;
                prefetchToken(c);
                if (!c.t0) return onConnected(c);
                var old = c.ws; c.ws = ws; c.rejoining = false;      // 이어받기 완료 → 새 연결로 바꾸고 옛 연결 닫기
                try { if (old && old !== ws) old.close(); } catch (e) {}
                return;
            }
            if (ws !== c.ws) return;
            if (msg.sessionResumptionUpdate) { var su = msg.sessionResumptionUpdate; if (su.newHandle && su.resumable !== false) c.handle = su.newHandle; return; }
            var sc = msg.serverContent; if (!sc) { if (msg.goAway) rejoin(c, tok); return; }
            if (sc.interrupted) stopPlay(c);
            ((sc.modelTurn && sc.modelTurn.parts) || []).forEach(function (p) { if (p.inlineData && p.inlineData.data) playPcm(c, p.inlineData.data, p.inlineData.mimeType); });
            if (sc.outputTranscription && sc.outputTranscription.text) addLine(c, 'ai', sc.outputTranscription.text);
            if (sc.inputTranscription && sc.inputTranscription.text) addLine(c, 'me', sc.inputTranscription.text);
        };
        ws.onclose = function (ev) {
            if (call !== c) return;
            if (ws !== c.ws) {                              // 이어받으려던 새 연결이 실패
                if (c.rejoining) { c.rejoining = false; if (!c.ws || c.ws.readyState > 1) { toast('통화를 이어 가지 못했어요', 3000); endCall(); } }
                return;
            }
            if (c.t0 && c.handle) { if (!c.rejoining) rejoin(c, tok, true); else { toast('통화를 이어 가지 못했어요', 3000); endCall(); } return; }
            if (!c.t0 && !c.opened && lv < 4 && !/not found|permission|denied|unauth|quota|exhausted|expired|api key/i.test(ev.reason || '')) {
                liveLevel(lv + 1);                          // 이 모델이 안 받는 설정 → 빼고 새 임시 키로 다시 (다음부턴 처음부터 뺌)
                c.tokenP = vx ? Promise.resolve(tok) : getToken(c.kind);
                return connectCall();
            }
            if (!c.t0) toast('연결하지 못했어요 (' + (ev.reason || ev.code) + ')', 6000);
            endCall();
        };
        ws.onerror = function () {};
    }
    // 통화 시간 제한 없음: 연결이 끊기기 전(goAway) · 끊긴 뒤 대화를 이어받아 새 연결. 임시 키는 1회용이라 미리 하나 받아 둠
    function prefetchToken(c) {
        clearTimeout(c.preT);
        c.preT = setTimeout(function () { if (call === c) c.nextTok = getToken(c.kind).catch(function () { return null; }); }, 6 * 60000);
    }
    function rejoin(c, tok, closed) {
        if (c.rejoining || !c.handle || call !== c) return;
        c.rejoining = true;
        if (closed) toast('통화 다시 잇는 중…', 2500);
        var nt = c.nextTok; c.nextTok = null;
        c.tokenP = (nt || getToken(c.kind)).then(function (t) { return t || getToken(c.kind); });
        connectCall();
    }
    // 통화 모델이 못 받는 설정이 있으면 기억해 뒀다가 뺌 (모델을 바꾸면 처음부터 다시 시도)
    function liveLevel(v) {
        var k = 'live_lv_' + String(C('call_model'));
        try { if (v !== undefined) localStorage.setItem(k, String(v)); return +(localStorage.getItem(k) || 0); } catch (e) { return v || 0; }
    }
    // ElevenLabs 에이전트 (WebSocket): 캐릭터 설정을 통화 시작 때 덮어써서 넣음
    function connectEleven(c, tok) {
        c.eleven = true;
        if (c.kind === 'face') toast('ElevenLabs 통화는 카메라 화면을 못 봐요 (목소리만)', 3000);
        var ws = c.ws = new WebSocket(tok.signed_url);
        ws.onopen = function () {
            var first = names(C(c.dir === 'in' ? 'call_first_in' : 'call_first_out') || '');
            var o = { agent: { prompt: { prompt: callPrompt(c.kind === 'face' ? 'voice' : c.kind) }, first_message: first, language: 'ko' } };
            if (C('eleven_voice')) o.tts = { voice_id: C('eleven_voice') };
            ws.send(JSON.stringify({ type: 'conversation_initiation_client_data', conversation_config_override: o }));
        };
        ws.onmessage = function (ev) {
            var m; try { m = JSON.parse(ev.data); } catch (e) { return; }
            if (call !== c) return;
            if (m.type === 'conversation_initiation_metadata') {
                var md = m.conversation_initiation_metadata_event || {};
                c.outRate = +((/pcm_(\d+)/.exec(md.agent_output_audio_format || '') || [])[1] || 16000);
                c.inRate = +((/pcm_(\d+)/.exec(md.user_input_audio_format || '') || [])[1] || 16000);
                return onConnected(c);
            }
            if (m.type === 'ping') return ws.send(JSON.stringify({ type: 'pong', event_id: (m.ping_event || {}).event_id }));
            if (m.type === 'audio' && m.audio_event) return playPcm(c, m.audio_event.audio_base_64, 'audio/pcm;rate=' + (c.outRate || 16000));
            if (m.type === 'interruption') return stopPlay(c);
            if (m.type === 'user_transcript') addLine(c, 'me', ' ' + ((m.user_transcription_event || {}).user_transcript || ''));
            if (m.type === 'agent_response') addLine(c, 'ai', ' ' + ((m.agent_response_event || {}).agent_response || ''));
        };
        ws.onclose = function (ev) { if (call === c) { toast(c.t0 ? '통화가 끝났어요' : '연결이 끊겼어요 (' + (ev.reason || ev.code) + ')', 3500); endCall(); } };
        ws.onerror = function () {};
    }
    function onConnected(c) {
        ring(false); c.t0 = Date.now(); callUI('on');
        c.timer = setInterval(function () { $('#callState').textContent = dur((Date.now() - c.t0) / 1000); }, 500);
        $('#callState').textContent = '0:00';
        startMic(c);
        if (c.eleven) return;                             // ElevenLabs: 첫 인사는 에이전트가 (first_message)
        if (c.kind === 'face') c.camT = setInterval(function () { sendFrame(c); }, 1000);
        var u = C('user_name') || '나';
        c.ws.send(JSON.stringify({ clientContent: { turns: [{ role: 'user', parts: [{ text: c.dir === 'in'
            ? names('(네가 건 ' + (c.kind === 'face' ? '페이스톡' : '보이스톡') + '을 {user}이(가) 방금 받았어. 네가 먼저 말해.)')
            : names('({user}이(가) 건 ' + (c.kind === 'face' ? '페이스톡' : '보이스톡') + '을 네가 방금 받았어. 받는 말부터 해.)') }] }], turnComplete: true } }));
    }
    function callPrompt(kind) {
        var P = (cfg && cfg.prompt) || {}, u = C('user_name') || '나', a = C('ai_name') || 'AI', parts = [];
        [['main', ''], ['character', '{ai} 캐릭터'], ['scenario', '상황·세계관'], ['user', '{user}에 대해'], ['style', '문체'], ['examples', '말투 예시'], ['rules', '절대 규칙']].forEach(function (x) {
            if (P[x[0]]) parts.push((x[1] ? names(x[1]) + '\n' : '') + names(P[x[0]]));
        });
        var recent = store.chat.slice(-25), scan = recent.map(function (r) { return r.text || ''; }).join('\n').toLowerCase(), used = 0, lore = [];
        (cfg.lorebook || []).forEach(function (e) {
            if (e.enabled === false || !e.content) return;
            var hit = e.always || (e.keys || []).some(function (k) { return k && scan.indexOf(String(k).toLowerCase()) >= 0; });
            if (hit && used + e.content.length <= +C('lore_budget')) { used += e.content.length; lore.push(names(e.content)); }
        });
        if (lore.length) parts.push('로어북 (참고 설정)\n' + lore.join('\n\n'));
        var mem = [(store.memory || {}).summary || ''].concat((store.short || []).map(function (b) { return '- ' + b.summary; })).filter(Boolean).join('\n');
        var rn = String(C('ai_real_name') || '').trim();
        if (rn && rn !== a) parts.push(names('이름\n- 너의 실제 이름: ' + rn + '\n- {user}의 카톡에 저장된 네 이름: ' + a + '\n- 기억에 나오는 ' + rn + '은(는) 바로 너야.'));
        if (mem) parts.push('기억\n' + mem);
        var lines = recent.filter(function (r) { return !r.call; }).map(function (r) {
            var t = visible(r.text) || (r.img ? '(사진)' : r.audio ? '(음성 메시지)' : ''); return t ? (r.from === 'me' ? u : a) + ': ' + t : '';
        }).filter(Boolean);
        if (lines.length) parts.push('방금 전까지 카톡 (통화 직전 흐름)\n' + lines.join('\n'));
        if (call && call.weather) parts.push('실제 날씨 (지금)\n' + call.weather + '\n- 흐름에 맞을 때만 자연스럽게. 날씨와 안 맞는 말은 하지 마.');
        var oocs = []; store.chat.forEach(function (r) { if (r.from === 'me') (String(r.text || '').match(OOC_RE) || []).forEach(function (o) { oocs.push(o.replace(/^\*\s*OOC\s*[:：]\s*|\s*\*$/gi, '')); }); });
        if (oocs.length) parts.push(names('{user}의 지시 (OOC, 언급하지 말고 따를 것)\n') + oocs.map(function (o) { return '- ' + o; }).join('\n'));
        parts.push(names('# 지금\n' + dateLabel(stamp().slice(0, 10)) + ' ' + stamp().slice(11, 16) + '. 너는 {ai}. 지금 {user}와(과) ' + (kind === 'face' ? '페이스톡(영상 통화)' : '보이스톡(음성 통화)') + ' 중이야.\n' +
            '- 길이는 사람처럼 들쭉날쭉하게: 보통 두세 문장, 맞장구일 땐 짧게, 신나거나 할 얘기가 있으면 조금 길게. 다만 혼자 연설하듯 길게 늘어놓지는 마.\n' +
            '- 위의 카톡 문체 규칙(말풍선 개수 · 길이 · 형식)은 통화엔 안 맞으니 무시하고, 말투와 성격만 가져와.\n' +
            '- 매번 질문으로 끝내지 마. 맞장구, 혼잣말, 하던 얘기 이어 가기, 잠깐 말 끊겼다 다시 말하기처럼 사람 통화의 리듬으로.\n' +
            '- {user} 말을 그대로 되풀이하거나 요약하지 마. 바로 네 반응부터.\n' +
            '- 음, 아, 그니까, 뭐랄까 같은 말버릇이나 웃음·한숨을 캐릭터답게 섞어. 기분에 따라 목소리 톤과 빠르기도 달라져.\n' +
            '- 대괄호 태그([웃음] 등)나 소리 묘사는 쓰지 마.\n' +
            '- 잘 못 알아들었으면 \'어? 뭐라고?\'처럼 되물어. 지어내서 대답하지 마.\n' +
            '- 지문·괄호·별표·이모티콘·목록은 절대 쓰지 마. 소리로 나가는 말만. 웃음, 한숨, 말끝 흐리기 같은 자연스러운 말투는 좋아.\n' +
            '- 한국어로, 캐릭터의 말투 그대로.\n' +
            (kind === 'face' ? '- {user}의 카메라 화면이 실시간으로 보여. 표정, 옷, 장소 등 보이는 것에 자연스럽게 반응해. 화면이 어두우면 안 보인다고 해.\n' : '') +
            (C('call_note') ? '\n# 통화 노트\n' + C('call_note') : '') +
''));
        return parts.join('\n\n');
    }
    // 마이크 → 16kHz PCM → 보내기
    async function startMic(c) {
        var AC = window.AudioContext || window.webkitAudioContext;
        c.inCtx = new AC(); if (c.inCtx.resume) c.inCtx.resume();
        var src = c.inCtx.createMediaStreamSource(c.mic), rate = c.inCtx.sampleRate, buf = [];
        var onFrame = function (f) {
            if (!call || call !== c || c.muted || !c.ws || c.ws.readyState !== 1) return;
            var target = c.inRate || 16000, ratio = rate / target, n = Math.floor(f.length / ratio);
            var hush = !C('call_bargein') && c.out && c.play > c.out.currentTime - 0.35;   // 캐릭터 말하는 중(+0.35초) → 무음
            for (var i = 0; i < n; i++) { var v = hush ? 0 : Math.max(-1, Math.min(1, f[Math.floor(i * ratio)])); buf.push(v < 0 ? v * 0x8000 : v * 0x7fff); }
            if (buf.length >= target / 25) {
                var pcm = new Int16Array(buf), b = Core.b64(new Uint8Array(pcm.buffer)); buf = [];
                c.ws.send(JSON.stringify(c.eleven ? { user_audio_chunk: b } : { realtimeInput: { audio: { data: b, mimeType: 'audio/pcm;rate=' + target } } }));
            }
        };
        try {
            var code = 'class C extends AudioWorkletProcessor{process(i){if(i[0]&&i[0][0])this.port.postMessage(i[0][0].slice(0));return true}}registerProcessor("cap",C)';
            await c.inCtx.audioWorklet.addModule(URL.createObjectURL(new Blob([code], { type: 'application/javascript' })));
            c.node = new AudioWorkletNode(c.inCtx, 'cap'); c.node.port.onmessage = function (e) { onFrame(e.data); };
            src.connect(c.node);
        } catch (e) {                                       // 옛 브라우저
            c.node = c.inCtx.createScriptProcessor(2048, 1, 1); c.node.onaudioprocess = function (e) { onFrame(e.inputBuffer.getChannelData(0)); };
            src.connect(c.node); c.node.connect(c.inCtx.destination);
        }
    }
    // 캐릭터 목소리 (24kHz PCM) 이어서 재생, 끼어들면 멈춤
    function playPcm(c, b64, mime) {
        var u8 = Core.unb64(b64), n = u8.length >> 1, dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
        var rate = +((/rate=(\d+)/.exec(mime || '') || [])[1] || 24000), ab = c.out.createBuffer(1, n, rate), ch = ab.getChannelData(0);
        for (var i = 0; i < n; i++) ch[i] = dv.getInt16(i * 2, true) / 32768;
        var s = c.out.createBufferSource(); s.buffer = ab; s.connect(c.out.destination);
        var at = Math.max(c.play, c.out.currentTime + 0.03); s.start(at); c.play = at + ab.duration;
        c.srcs.push(s); s.onended = function () { c.srcs = c.srcs.filter(function (x) { return x !== s; }); };
    }
    function stopPlay(c) { c.srcs.forEach(function (s) { try { s.stop(); } catch (e) {} }); c.srcs = []; c.play = 0; }
    function addLine(c, who, text) {
        var last = c.lines[c.lines.length - 1];
        if (last && last.who === who) last.text += text; else c.lines.push({ who: who, text: text });
        var cap = $('#callCap');
        cap.innerHTML = c.lines.slice(-4).map(function (l) { return '<p class="' + l.who + '">' + esc(l.text) + '</p>'; }).join('');
        cap.scrollTop = cap.scrollHeight;
    }
    async function openCam(c) {
        if (c.cam) c.cam.getTracks().forEach(function (t) { t.stop(); });
        c.cam = await navigator.mediaDevices.getUserMedia({ video: { facingMode: c.facing, width: { ideal: 640 }, height: { ideal: 640 } } });
        var v = $('#callSelf'); v.srcObject = c.cam; v.hidden = false; v.classList.toggle('back', c.facing !== 'user');
    }
    async function flipCam() { if (!call) return; call.facing = call.facing === 'user' ? 'environment' : 'user'; try { await openCam(call); } catch (e) { toast('카메라를 바꾸지 못했어요'); } }
    function sendFrame(c) {
        var v = $('#callSelf'); if (!v.videoWidth || !c.ws || c.ws.readyState !== 1) return;
        var s = Math.min(1, 640 / Math.max(v.videoWidth, v.videoHeight)), cv = c.cv || (c.cv = document.createElement('canvas'));
        cv.width = Math.round(v.videoWidth * s); cv.height = Math.round(v.videoHeight * s);
        cv.getContext('2d').drawImage(v, 0, 0, cv.width, cv.height);
        var data = cv.toDataURL('image/jpeg', 0.6).split(',')[1];
        c.ws.send(JSON.stringify({ realtimeInput: { video: { data: data, mimeType: 'image/jpeg' } } }));
    }
    function closeCall() {
        var c = call; if (!c) return; call = null;
        if (c.ringT) clearInterval(c.ringT);
        clearInterval(c.timer); clearInterval(c.camT); clearTimeout(c.missT);
        clearTimeout(c.preT);
        try { if (c.ws) c.ws.close(); } catch (e) {}
        try { if (c.pend && c.pend !== c.ws) c.pend.close(); } catch (e) {}
        [c.mic, c.cam].forEach(function (s) { if (s) s.getTracks().forEach(function (t) { t.stop(); }); });
        try { stopPlay(c); } catch (e) {}
        [c.inCtx, c.out].forEach(function (x) { try { if (x && x.close) x.close(); } catch (e) {} });
        $('#call').hidden = true; $('#callSelf').hidden = true; $('#callSelf').srcObject = null;
        return c;
    }
    async function endCall(quiet) {
        var c = closeCall(); if (!c) return;
        var sec = c.t0 ? Math.round((Date.now() - c.t0) / 1000) : 0;
        if (!sec && c.dir === 'in') return;                 // 받기 전에 끊긴 수신은 기록 안 함
        var a = C('ai_name') || 'AI', u = C('user_name') || '나';
        var row = { id: uid('c'), from: c.dir === 'in' ? 'ai' : 'me', text: '', call: c.kind, dur: sec, at: c.at,
                    transcript: c.lines.map(function (l) { return (l.who === 'me' ? u : a) + ': ' + l.text.trim(); }).join('\n') };
        if (!sec) row.call_state = 'canceled';
        store.chat.push(row); renderChat(); scrollBottom();
        try { setStore(await Core.modifyJSON(CHAT, STORE0(), function (d) { d.chat = d.chat || []; if (!d.chat.some(function (x) { return x.id === row.id; })) d.chat.push(row); }, '통화')); renderChat(); }
        catch (e) { if (!quiet) fail(e); }
    }

    // ---------------------------------------------------------------- 편지
    function renderLetters() {
        // 아이폰 메모처럼: 오늘 · 지난 7일 · 지난 30일 · 달별 묶음
        var days = Object.keys(store.letters || {}).sort().reverse(), today = letterDay(), groups = [], cur = null;
        var t0 = new Date(today + 'T12:00:00');
        days.forEach(function (d) {
            var diff = Math.round((t0 - new Date(d + 'T12:00:00')) / 864e5), dt = new Date(d + 'T12:00:00');
            var g = diff <= 0 ? '오늘' : diff < 7 ? '지난 7일' : diff < 30 ? '지난 30일' : dt.getFullYear() + '년 ' + (dt.getMonth() + 1) + '월';
            if (!cur || cur.name !== g) groups.push(cur = { name: g, rows: [] });
            var l = store.letters[d], n = (l.replies || []).length, lines = String(l.body || '').split('\n').map(function (x) { return x.trim(); }).filter(Boolean);
            var when = diff <= 0 && l.at ? timeLabel(l.at) : (dt.getMonth() + 1) + '. ' + dt.getDate() + '.';
            cur.rows.push('<div class="nt-row" data-day="' + d + '"><b>' + esc(lines[0] || dateLabel(d)) + '</b><p><span>' + esc(when) + '</span>' +
                esc(lines[1] || (lines[0] ? '' : '내용 없음')) + (n ? ' · 답장 ' + n : '') + '</p></div>');
        });
        var html = groups.map(function (g) { return '<p class="nt-sec">' + esc(g.name) + '</p><div class="nt-group">' + g.rows.join('') + '</div>'; }).join('');
        if (letterBusy) html = '<p class="nt-sec">오늘</p><div class="nt-group"><div class="nt-row busy"><b>편지 쓰는 중…</b><p>1~2분 걸려요</p></div></div>' + html;
        if (!days.length && !letterBusy) html = '<div class="nt-empty">편지 없음<small>아래 연필 버튼을 누르면 오늘 편지를 받아요</small></div>';
        $('#letterList').innerHTML = html;
        $('#ntCount').textContent = letterBusy ? '편지 쓰는 중…' : days.length ? days.length + '개의 편지' : '편지 없음';
        var nb = $('#ntNew'); nb.disabled = letterBusy;
        nb.onclick = function () {
            if (store.letters[today]) { openLetter = today; show('letterView'); $('#letterView').hidden = false; renderLetter(today); }
            else getLetter(today, false);
        };
    }
    $('#letterList').addEventListener('click', function (e) { var it = e.target.closest('[data-day]'); if (it) { openLetter = it.dataset.day; show('letterView'); $('#letterView').hidden = false; renderLetter(openLetter); } });
    $('#letterBack').onclick = function () { openLetter = null; show('letters'); };
    $$('.nt-seg button').forEach(function (b) { b.onclick = function () { show(b.dataset.seg); }; });

    // ---------------------------------------------------------------- 둘만 보는 SNS (피드): 홈 · 프로필 · 게시물 · 댓글
    // ---------------------------------------------------------------- 피드 친구: 친구 코드를 주고받은 사람끼리 서로 팔로우
    //   내 공유 파일(data/share/feed.enc)은 "공유 열쇠"로 잠금 → 내 친구 코드를 받은 사람만 열어 볼 수 있음
    //   친구 게시물에 단 마음 · 댓글은 내 공유 파일의 acts 에 넣음 → 친구 앱이 읽어서 자기 게시물에 붙여 보여 줌
    //   형식은 앱과 상관없음: { v, id, accounts: {계정: 프로필}, posts: [...], acts: [{f, pid, likes, comments}] }
    var SHARE = 'data/share/feed.enc', shareT = null, shareLast = '', shareBusy = false, shareAgain = false, shareHave = null;
    var friendData = {}, friendAt = 0, friendLoading = false, fdInit = false;
    function fParse(k) { var m = /^f\.([a-z0-9]+)\.([a-z0-9_-]+)$/i.exec(k || ''); return m ? { id: m[1], a: m[2] } : null; }
    function shareCfg() { var s = C('feed_share'); return s && typeof s === 'object' ? s : {}; }
    function shareList() { var l = C('feed_friends'); return Array.isArray(l) ? l : []; }
    function friendList() { return shareList().concat(sbFr || []); }      // 친구 코드로 팔로우 + 공용 서버에서 팔로우
    var fidRepo = {};
    function friendOf(fid) { return friendList().filter(function (f) { return f.id === fid || (fidRepo[fid] && f.r === fidRepo[fid]); })[0]; }
    // 계정마다 따로 팔로우: 친구 본인 · 친구 캐릭터 각각. 끈 계정은 친구 항목의 off 에 (예전에 추가한 친구는 전부 팔로우)
    function fOn(fid, a) {
        var fr = friendOf(fid); if (!fr) return false;
        return a === 'me' ? !(Array.isArray(fr.off) && fr.off.indexOf('me') >= 0) : Array.isArray(fr.on) && fr.on.indexOf(a) >= 0;
    }
    function fOnK(k) { var p = fParse(k); return !p || fOn(p.id, p.a); }
    function shareKey(k) { return k; }      // 공유 파일에서 쓰는 내 계정 이름
    function myKeys() { return ['me', 'ai']; }
    function fIn(fid, myK) {        // 친구 본인이 내 계정 myK 를 팔로우하나 (친구 공유 파일의 following)
        var my = shareCfg().id, d = friendData[fid], x = my && d && (d.following || []).filter(function (y) { return y.id === my; })[0];
        return !!(x && !(Array.isArray(x.off) && x.off.indexOf(shareKey(myK)) >= 0));
    }
    async function accFollow(k, on) {
        var p = fParse(k), fr = p && friendOf(p.id); if (!fr) return;
        if (fr.sb) { var aid = sbAccOf(k); if (!aid) return; if (on) await sbFollow(aid); else { await sbUnfollow([aid]); toast('팔로우를 취소했어요', 1600); } return; }
        try {
            await cfgSet(function (d) {
                (Array.isArray(d.feed_friends) ? d.feed_friends : []).forEach(function (x) {
                    if (x.r !== fr.r) return;
                    var off = (Array.isArray(x.off) ? x.off : []).filter(function (a) { return a !== p.a; }),
                        ons = (Array.isArray(x.on) ? x.on : []).filter(function (a) { return a !== p.a; });
                    if (p.a === 'me') { if (!on) off.push('me'); }
                    else if (on) ons.push(p.a);
                    x.off = off; x.on = ons;
                });
            });
        } catch (e) { return fail(e); }
        toast(on ? (p.a === 'me' ? '팔로우했어요' : '팔로우했어요. 캐릭터도 맞팔해 줬어요') : '팔로우를 취소했어요', 1600);
        shareArm(true); renderFeed();
    }
    var trOpen = {}, trCache = {};
    function trKey(t) { t = String(t || ''); return t.length + ':' + t.slice(0, 60); }
    function trForeign(t) { t = String(t || ''); var h = (t.match(/[가-힣]/g) || []).length, f = (t.match(/[A-Za-zÀ-ɏЀ-ӿ぀-ヿ一-鿿]/g) || []).length; return f >= 3 && f > h * 2; }
    function trUI(text, tr, cls) {
        if (!text || (!tr && !trForeign(text))) return '';
        var k = trKey(text), v = tr || trCache[k] || '', open = !!(trOpen[k] && v);
        return '<span class="trw"><button type="button" class="trb" data-trb="1" data-t="' + esc(text) + '" data-tr="' + esc(tr || '') + '">' + (open ? '번역 숨기기' : '번역 보기') + '</button><span class="' + cls + '"' + (open ? '' : ' hidden') + '>' + esc(v) + '</span></span>';
    }
    // 기기 번역이 없으면 (아이폰 등) 인터넷 번역으로 받아서 바로 밑에. 한 곳이 막히면 (구글이 가끔 막음) 다음 곳
    function trSrc(t) { return /[぀-ヿ]/.test(t) ? 'ja' : /[一-鿿]/.test(t) ? 'zh-CN' : /[Ѐ-ӿ]/.test(t) ? 'ru' : /[ÀàÉéÈèÊêÇçÑñ¿¡]/.test(t) ? 'auto' : 'en'; }
    function trFirst(j) { while (Array.isArray(j)) j = j[0]; return typeof j === 'string' ? j : ''; }
    async function trGet(u, ms) {
        var c = window.AbortController ? new AbortController() : null, tm = c && setTimeout(function () { c.abort(); }, ms || 6000);
        try { var r = await fetch(u, c ? { signal: c.signal } : {}); return r.ok ? await r.json() : null; } catch (e) { return null; } finally { clearTimeout(tm); }
    }
    async function trNet(t) {
        var q = encodeURIComponent(t.slice(0, 1500)), j, v;
        j = await trGet('https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=ko&dt=t&q=' + q);
        v = j && Array.isArray(j[0]) ? j[0].map(function (x) { return x && x[0] || ''; }).join('').trim() : '';
        if (v) return v;
        j = await trGet('https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=auto&tl=ko&q=' + q);
        v = trFirst(j).trim(); if (v) return v;
        var s = trSrc(t);
        j = await trGet('https://api.mymemory.translated.net/get?q=' + encodeURIComponent(t.slice(0, 480)) + '&langpair=' + (s === 'auto' ? 'Autodetect' : s) + '%7Cko', 8000);
        v = j && +j.responseStatus === 200 && j.responseData ? String(j.responseData.translatedText || '').trim() : '';
        if (v && !/MYMEMORY WARNING|INVALID|QUERY LENGTH/i.test(v)) return v;
        return '';
    }
    async function trDevice(t) {
        try {
            if (!('Translator' in self)) return '';
            var src = /[぀-ヿ]/.test(t) ? 'ja' : /[一-鿿]/.test(t) ? 'zh' : /[Ѐ-ӿ]/.test(t) ? 'ru' : 'en';
            if ('LanguageDetector' in self) { try { var r = await (await LanguageDetector.create()).detect(t); if (r && r[0] && r[0].detectedLanguage) src = r[0].detectedLanguage; } catch (e) {} }
            if (src === 'ko' || (await Translator.availability({ sourceLanguage: src, targetLanguage: 'ko' })) !== 'available') return '';
            return await (await Translator.create({ sourceLanguage: src, targetLanguage: 'ko' })).translate(t);
        } catch (e) { return ''; }
    }
    document.addEventListener('click', async function (e) {
        var b = e.target && e.target.closest && e.target.closest('[data-trb]'); if (!b) return;
        e.preventDefault(); e.stopPropagation();
        var t = b.dataset.t || '', k = trKey(t), box = b.nextElementSibling, v = b.dataset.tr || trCache[k] || '';
        if (trOpen[k] && !box.hidden) { delete trOpen[k]; box.hidden = true; b.textContent = '번역 보기'; return; }
        if (!v) {
            b.textContent = '번역 중…'; v = (await Promise.race([trDevice(t), new Promise(function (r) { setTimeout(function () { r(''); }, 2500); })])) || (await trNet(t));
            if (!v) { b.textContent = '번역 보기'; box.textContent = '번역을 못 불러왔어요. 잠시 뒤 다시 눌러 보세요'; box.hidden = false; return; }
            trCache[k] = v; box.textContent = v;
        }
        trOpen[k] = 1; box.hidden = false; b.textContent = '번역 숨기기';
    }, true);
    function tms(s) {
        var t = Date.parse(s || ''); if (!isNaN(t)) return t;
        var x = String(s || '').trim().replace(' ', 'T').replace(/(\.\d{3})\d+/, '$1').replace(/([+-]\d\d)$/, '$1:00');
        t = Date.parse(x); return isNaN(t) ? 0 : t;
    }
    function fMerge(p, fid) {
        var myId = shareCfg().id, owner = fid || myId;
        var mk = function (by) { return fid && !/^f\./.test(by) ? 'f.' + fid + '.' + by : by; };
        var v = Object.assign({}, p, {
            id: fid ? 'f.' + fid + '.' + p.id : p.id, oid: p.id, fr: fid || '', by: mk(p.by),
            likes: (p.likes || []).map(mk), comments: (p.comments || []).map(function (c) { return Object.assign({}, c, { by: mk(c.by) }); })
        });
        if (fid) { v.fimg = p.img ? fid + '|' + p.img : ''; v.img = ''; v.saved = false; }
        var add = function (a, pre) {
            (a.likes || []).forEach(function (x) { x = pre + x; if (v.likes.indexOf(x) < 0) v.likes.push(x); });
            (a.comments || []).forEach(function (c) { if (!v.comments.some(function (y) { return y.id === c.id; })) v.comments.push(Object.assign({}, c, { by: pre + c.by })); });
        };
        if (fid) (store.feed_acts || []).forEach(function (a) { if (a.f === fid && a.pid === p.id) { add(a, ''); v.saved = !!a.saved; } });
        var xs = sbXMine[(fid || '') + '|' + p.id]; if (xs) add(xs, '');
        if (owner) Object.keys(friendData).forEach(function (g) {
            if (g === fid) return;
            (friendData[g].acts || []).forEach(function (a) { if (a.f === owner && a.pid === p.id) add(a, 'f.' + g + '.'); });
        });
        v.comments.sort(function (a, b) { return tms(a.at) - tms(b.at); });      // 시간으로 (친구 사이트는 시간대 표기가 달라 글자 순서가 틀림)
        var same = {}, into = {};                  // 같은 사람이 같은 말을 3분 안에 두 번 → 하나만 (답글은 남는 쪽으로)
        v.comments = v.comments.filter(function (c) {
            var k = (typeof fHandle === 'function' ? fHandle(c.by) : c.by) + '\u0001' + String(c.text || '').trim(), x = same[k];
            if (x && Math.abs(tms(c.at) - tms(x.at)) < 180000) { into[c.id] = x.id; if (c.lid) into[c.lid] = x.id; return false; }
            same[k] = c; return true;
        });
        if (Object.keys(into).length) v.comments = v.comments.map(function (c) { return c.to && into[c.to] ? Object.assign({}, c, { to: into[c.to] }) : c; });
        return v;
    }
    function feedAll(every) {
        var out = (store.feed || []).map(function (p) { return fMerge(p, ''); }), onShare = {}, seen = {};
        Object.keys(friendData).forEach(function (fid) { if (!friendData[fid].sb) (friendData[fid].posts || []).forEach(function (q) { onShare[q.id] = fid; }); });
        var sbCopy = {};
        Object.keys(friendData).forEach(function (fid) { if (friendData[fid].sb) (friendData[fid].posts || []).forEach(function (q) { if (q.lid && onShare[q.lid]) sbCopy[q.lid] = fMerge(q, fid); }); });
        Object.keys(friendData).forEach(function (fid) {
            var sb = friendData[fid].sb;
            (friendData[fid].posts || []).forEach(function (q) {
                if (sb && q.lid && onShare[q.lid]) return;
                var k = (sb ? 's:' : fid + ':') + q.id; if (seen[k]) return; seen[k] = 1;
                if (!(every || fOn(fid, q.by))) return;
                var v = fMerge(q, fid), x = !sb && sbCopy[q.id];
                if (x) {
                    var ids = {}; v.comments.forEach(function (c) { ids[c.id] = 1; });
                    x.comments.forEach(function (c) {
                        if ((c.lid && ids[c.lid]) || ids[c.id]) return;
                        if (v.comments.some(function (y) { return y.text === c.text && Math.abs(tms(y.at) - tms(c.at)) < 600000; })) return;
                        v.comments.push(c);
                    });
                    x.likes.forEach(function (l) { if (v.likes.indexOf(l) < 0) v.likes.push(l); });
                    v.comments.sort(function (a, b) { return tms(a.at) - tms(b.at); });
                }
                out.push(v);
            });
        });
        return out.sort(function (a, b) { return tms(a.at) - tms(b.at); });
    }
    function friendKeys() {
        var ks = [];
        Object.keys(friendData).forEach(function (fid) { Object.keys(friendData[fid].accounts || {}).forEach(function (a) { if (fOn(fid, a)) ks.push('f.' + fid + '.' + a); }); });
        return ks;
    }
    var fImgMiss = {}, fImgWait = {};      // 못 받은 사진은 10분 동안 다시 안 받음 · 같은 사진 동시에 한 번만 (화면을 다시 그릴 때마다 GitHub 를 부르지 않게)
    function fImgLoad(v) {
        if (fImgMiss[v] && Date.now() - fImgMiss[v] < 600000) return Promise.resolve('');
        if (fImgWait[v]) return fImgWait[v];
        fImgWait[v] = fImgLoad0(v).then(function (u) { if (!u) fImgMiss[v] = Date.now(); return u; }, function (e) { fImgMiss[v] = Date.now(); throw e; })
            .finally(function () { delete fImgWait[v]; });
        return fImgWait[v];
    }
    async function fImgLoad0(v) {
        var i = v.indexOf('|'); if (v.slice(i + 1, i + 4) === 'sb:') return sbImg(v.slice(i + 4));
        var fr = friendOf(v.slice(0, i)); if (!fr || fr.sb) return '';
        var t = await Core.readOther(fr.r, fr.b, v.slice(i + 1)); if (!t) return '';
        return URL.createObjectURL(new Blob([await Core.unsealWith(fr.k, t)], { type: 'image/jpeg' }));
    }
    async function friendsLoad(force) {
        sbLoad(force);
        var list = shareList();
        if (!list.length) { if (Object.keys(shareData).length) { shareData = {}; fdMerge(); if (tab === 'feed') renderFeed(); } return; }
        if (friendLoading || (!force && Date.now() - friendAt < 60000)) return;
        friendLoading = true; friendAt = Date.now();
        var nd = {}, myId = shareCfg().id, td = new TextDecoder();
        await Promise.all(list.map(async function (fr) {
            try {
                var t = await Core.readOther(fr.r, fr.b, SHARE);
                if (!t) { fr.err = 'none'; return; }
                var d = JSON.parse(td.decode(await Core.unsealWith(fr.k, t)));
                if (!d || !d.id || !/^[a-z0-9]+$/i.test(d.id) || d.id === myId) { fr.err = 'none'; return; }
                fr.id = d.id; fr.err = d.off ? 'off' : ''; fidRepo[d.id] = fr.r;
                var folMe = Array.isArray(d.following) && d.following.some(function (x) { return x && x.id === myId; }), dacc = d.accounts || {};
                if (!d.off) nd[d.id] = { accounts: dacc, posts: (d.posts || []).filter(function (p) { return folMe || !(p && dacc[p.by] && dacc[p.by].private); }).slice(-60), acts: (d.acts || []).slice(-400), at: d.at || '',
                    following: Array.isArray(d.following) ? d.following.filter(function (x) { return x && x.id; }) : [],
                    sbids: Array.isArray(d.sbids) ? d.sbids.filter(function (x) { return typeof x === 'string' && /^[0-9a-f-]{36}$/.test(x); }).slice(0, 30) : [], stat: d.stat && typeof d.stat === 'object' ? d.stat : {},
                    people: (Array.isArray(d.people) ? d.people : []).filter(function (p) { return p && (p.own ? /^[a-z0-9_-]+$/i.test(p.a || '') : /^[a-z0-9]+$/i.test(p.id || '') && /^[\w.-]+\/[\w.-]+$/.test(p.r || '')); }).slice(0, 300) };
            } catch (e) { fr.err = 'key'; }
        }));
        shareData = nd; fdMerge(); friendLoading = false;
        netScan();
        shareArm();                              // 팔로워 수 · 팔로잉 목록이 바뀌었을 수 있음
        if (tab === 'feed') renderFeed();
        if (!$('#sheet').hidden && $('#ffList')) feedFriends(true);
    }
    function shareArm(now) {
        sbArm();
        var s = shareCfg(); if (!s.on || !s.key || !cfgReady()) return;
        clearTimeout(shareT); shareT = setTimeout(shareSync, now ? 50 : 3000);
    }
    async function shareSync() {
        var s = shareCfg(); if (!s.on || !s.key) return;
        if (shareBusy) { shareAgain = true; return; }
        shareBusy = true;
        try {
            var keys = s.ai === false ? ['me'] : ['me', 'ai'], has = function (k) { return keys.indexOf(k) >= 0; };
            var img = async function (p) {
                if (!p) return '';
                var name = (s.n || 0) + '-' + p.split('/').pop(), sp = 'data/share/img/' + name;
                if (!shareHave) shareHave = new Set(await Core.listDir('data/share/img'));
                if (!shareHave.has(name)) {
                    var f = await Core.readText(p); if (!f) return '';
                    await Core.putFile(sp, await Core.sealWith(s.key, await Core.unseal(f.text)));
                    shareHave.add(name);
                }
                return sp;
            };
            var accounts = {};
            for (var i = 0; i < keys.length; i++) {
                var k = keys[i], pr = FP(k);
                accounts[k] = { name: fName(k), handle: fHandle(k), bio: pr.bio || '', category: pr.category || '', links: pr.links || pr.link || '',
                    followers: pr.followers || '', following: pr.following || '', private: !!pr.private, photo: await img(pr.photo || (k === 'ai' ? (cfg && cfg.ai_photo) || '' : '')) };
            }
            var cm = function (c) { return { id: c.id, by: c.by, text: c.text, at: c.at, to: c.to || '' }; };
            var mine = (store.feed || []).filter(function (p) { return has(p.by); }).slice(-40), posts = [];
            for (var j = 0; j < mine.length; j++) {
                var p = mine[j];
                posts.push({ id: p.id, by: p.by, at: p.at, text: p.text || '', photo: p.photo || '', img: await img(p.img),
                    likes: (p.likes || []).filter(has), comments: (p.comments || []).filter(function (c) { return has(c.by); }).map(cm) });
            }
            var acts = (store.feed_acts || []).slice(-300).map(function (a) {
                return { f: a.f, pid: a.pid, likes: (a.likes || []).filter(has), comments: (a.comments || []).filter(function (c) { return has(c.by); }).map(cm) };
            }).filter(function (a) { return a.likes.length || a.comments.length; });
            if (shareList().length && !friendAt) await friendsLoad(true);      // 친구 id 를 알아야 '내가 팔로우하는 사람' 목록을 씀
            var fAt = {}; shareList().forEach(function (f) { if (f.id) fAt[f.id] = f.at || ''; });
            var following = Object.keys(Object.assign({}, fAt, shareData)).map(function (id) { var fr = friendOf(id); return { id: id, at: fAt[id] || (fr && fr.at) || '', off: Object.keys((friendData[id] || {}).accounts || { me: 1 }).filter(function (a) { return !fOn(id, a); }) }; });
            try { await netPublish(); } catch (e) {}                    // 내 공개 열쇠 (자동 팔로우 요청 받기용)
            var people = Object.keys(shareData).map(function (g) { return { g: g, f: friendOf(g) }; }).filter(function (x) { return x.f && !x.f.sb; }).map(function (x) {   // 내 팔로잉 · 팔로워 (친구들이 내 프로필에서 봄)
                var a = friendData[x.g].accounts || {}, m = a.me || a[Object.keys(a)[0]] || {};
                return { id: x.g, r: x.f.r, b: x.f.b || 'main', name: String(m.name || '').slice(0, 40), handle: String(m.handle || '').slice(0, 40), ing: 1, fol: followsMe(x.g) ? 1 : 0 };
            }).concat(Object.keys(accounts).filter(function (a) { return a !== 'me'; }).map(function (a) { return { own: 1, a: a, ing: 1, fol: 1 }; }));
            var sbids = sbOn() && sbSt ? (sbSt.accounts || []).filter(function (a) { return sbLk(a.ckey) !== null; })
                .sort(function (a, b) { return (dmIsUser(sbLk(b.ckey)) ? 1 : 0) - (dmIsUser(sbLk(a.ckey)) ? 1 : 0); }).map(function (a) { return a.id; }).slice(0, 30) : [];
            var body = JSON.stringify({ v: 1, id: s.id, sbids: sbids, people: people, app: 't', accounts: accounts, posts: posts, acts: acts, following: following, stat: { me: fFollow('me'), ai: fFollow('ai') } });
            if (body !== shareLast) {
                var out = JSON.parse(body); out.at = stamp();
                await Core.putFile(SHARE, await Core.sealWith(s.key, new TextEncoder().encode(JSON.stringify(out))));
                shareLast = body;
            }
        } catch (e) { console.warn('feed share', (e && (e.status || e.code)) || 'error'); }
        shareBusy = false;
        if (shareAgain) { shareAgain = false; shareArm(); }
    }
    function friendCode() {
        var s = shareCfg(); if (!s.key) return '';
        return 'FEED1.' + btoa(JSON.stringify({ r: Core.repo(), b: Core.branch(), k: s.key })).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    }
    function codeRead(t) {
        var m = /FEED1\.([A-Za-z0-9_-]+)/.exec(String(t || '')); if (!m) return null;
        try {
            var j = JSON.parse(new TextDecoder().decode(Core.unb64(m[1])));
            if (j && /^[\w.-]+\/[\w.-]+$/.test(j.r) && Core.unb64(j.k).length === 32) return { r: j.r, b: String(j.b || 'main'), k: j.k };
        } catch (e) {}
        return null;
    }
    async function cfgSet(fn) {
        cfg = await Core.modifyJSON(CONFIG, {}, function (d) { fn(d); }, '설정');
    }
    //   팔로우 요청: 친구를 팔로우하면 그 친구 사이트로 가는 링크(#ffreq=내 코드)를 보냄 → 친구 앱 알림에 '팔로우 요청'이 뜸
    //   수락 = 친구도 나를 팔로우 → 친구 공유 파일의 following 에 내 id 가 생김 → 내 앱 알림에 '맞팔로우' 가 뜸
    function followsMe(fid) { var my = shareCfg().id, d = friendData[fid]; return !!(my && d && (d.following || []).some(function (x) { return x.id === my; })); }
    function siteOf(r) {
        var p = String(r).split('/'), o = p[0].toLowerCase();
        return 'https://' + o + '.github.io/' + (p[1].toLowerCase() === o + '.github.io' ? '' : p[1] + '/');
    }
    async function shareOn() {      // 요청 · 수락하려면 내 공유가 켜져 있어야 친구가 나를 볼 수 있음
        var s = shareCfg(); if (s.on && s.key && s.id) return;
        await cfgSet(function (d) {
            var x = d.feed_share && typeof d.feed_share === 'object' ? d.feed_share : {};
            if (!x.id) x.id = newShareId(); if (!x.key) x.key = Core.newKey(); x.on = true; d.feed_share = x;
        });
        shareLast = ''; shareArm(true);
    }
    function reqOffer(c, why) {     // 팔로우한 친구에게 요청 링크 보내기
        var name = c.handle ? '@' + c.handle : c.r;
        var html = '<div class="ff"><div class="ff-hero"><span class="ff-hic">' + fi('addp') + '</span><b>' + esc(why || '팔로우했어요') + '</b><p>' + esc(name) + '님과 겹치는 친구가 있으면 상대 알림에 요청이 바로 떠요. 처음 보는 사이면 아래 요청 링크를 보내 주세요 (서버가 없어서 겹치는 친구가 없으면 저쪽이 나를 찾을 수 없어요)</p></div>' +
            '<div class="ff-btn2"><button type="button" class="pri" id="rqSend">팔로우 요청 보내기</button><button type="button" id="rqCopy">링크 복사</button></div>' +
            '<p class="ff-note">링크는 카톡 등으로 보내 주세요. 친구가 링크를 열면 자기 앱 알림에 요청이 와요. 서버가 없어서 자동으로 보내지는 못해요.</p></div>';
        sheet('팔로우 요청', html); $('#sheet').classList.add('fd-sheet');
        var link = async function () {     // 친구 공유 파일에 사이트 주소가 있으면 그걸로 (github.io 가 아닌 insta-kit 사이트)
            await shareOn(); var s = c.site;
            if (!s) { var fr = friendList().filter(function (x) { return x.r.toLowerCase() === c.r.toLowerCase(); })[0] || c; if (fr.k) s = (await codePeek(fr)).site; }
            return (s || siteOf(c.r)) + '#ffreq=' + friendCode();
        };
        $('#rqSend').onclick = async function () {
            try {
                var u = await link(), t = '나랑 피드 맞팔하자! 링크 열면 팔로우 요청이 보여 🙂\n' + u;
                if (navigator.share) navigator.share({ text: t }).catch(function () {}); else copy(t);
            } catch (e) { fail(e); }
        };
        $('#rqCopy').onclick = async function () { try { copy(await link()); } catch (e) { fail(e); } };
    }
    async function codePeek(c) {    // 친구 공유 파일에서 이름만 (요청 보여 줄 때)
        try {
            var t = await Core.readOther(c.r, c.b, SHARE); if (!t) return {};
            var d = JSON.parse(new TextDecoder().decode(await Core.unsealWith(c.k, t))), a = d.accounts || {}, acc = a.me || a[Object.keys(a)[0]] || {};
            return { id: d.id || '', handle: acc.handle || '', name: acc.name || '', site: /^https:\/\//.test(d.site || '') ? d.site : '', fol: !!(shareCfg().id && (d.following || []).some(function (x) { return x && x.id === shareCfg().id; })) };
        } catch (e) { return {}; }
    }
    function ffReqs() { var l = C('feed_reqs'); return (Array.isArray(l) ? l : []).concat(sbRq || []); }
    async function ffReqHash() {    // #ffreq=코드 로 들어옴 → 알림에 팔로우 요청 넣기
        var m = /^#ffreq=(.+)$/.exec(location.hash || ''); if (!m) return;
        try { history.replaceState(null, '', location.pathname + location.search); } catch (e) {}
        var c = codeRead(decodeURIComponent(m[1]));
        show('feed'); feedStack = []; feedPage = { p: 'act' };
        if (!c) { renderFeed(); toast('요청 링크가 이상해요', 2000); return; }
        if (c.r.toLowerCase() === Core.repo().toLowerCase()) { renderFeed(); toast('내가 보낸 요청 링크예요 🙂 친구에게 보내 주세요', 2200); return; }
        var p = await codePeek(c);
        if (friendList().some(function (x) { return x.r.toLowerCase() === c.r.toLowerCase(); })) { renderFeed(); toast('이미 팔로우하고 있어요', 1800); return; }
        try {
            await cfgSet(function (d) {
                var l = (Array.isArray(d.feed_reqs) ? d.feed_reqs : []).filter(function (x) { return x.r.toLowerCase() !== c.r.toLowerCase(); });
                l.push({ r: c.r, b: c.b, k: c.k, at: stamp(), handle: p.handle || '', name: p.name || '' }); d.feed_reqs = l.slice(-30);
            });
        } catch (e) { return fail(e); }
        shareArm(true); renderFeed(); toast('팔로우 요청이 왔어요', 1800);
    }
    async function ffFollow(c) {    // 코드로 팔로우 (추가 · 요청 수락 같이 씀)
        await cfgSet(function (d) {
            var l = Array.isArray(d.feed_friends) ? d.feed_friends : [], old = l.filter(function (x) { return x.r.toLowerCase() === c.r.toLowerCase(); })[0];
            l = l.filter(function (x) { return x !== old; }); l.push({ r: c.r, b: c.b, k: c.k, at: (old && old.at) || stamp() }); d.feed_friends = l;
            if (Array.isArray(d.feed_reqs)) d.feed_reqs = d.feed_reqs.filter(function (x) { return x.r.toLowerCase() !== c.r.toLowerCase(); });
        });
    }
    async function ffAccept(r) {
        if (/^sb:/.test(r)) { await sbAnswer(r.slice(3), true); toast('수락했어요. 이제 서로 팔로우해요', 1800); return; }
        var q = ffReqs().filter(function (x) { return x.r === r; })[0]; if (!q) return;
        try { await shareOn(); await ffFollow(q); } catch (e) { return fail(e); }
        toast('수락했어요. 이제 서로 팔로우해요', 1800);
        await friendsLoad(true);
        var fr = friendList().filter(function (x) { return x.r === r; })[0];
        try { await netSend(q, 'ok'); renderFeed(); }                                 // 상대 앱이 알아채서 나를 바로 팔로우
        catch (e) { if (fr && fr.id && !followsMe(fr.id)) reqOffer(q, '맞팔로우했어요'); else renderFeed(); }   // 예전 버전 사이트면 링크로
    }
    async function ffDecline(r) {
        if (/^sb:/.test(r)) return sbAnswer(r.slice(3), false);
        try { await cfgSet(function (d) { d.feed_reqs = (Array.isArray(d.feed_reqs) ? d.feed_reqs : []).filter(function (x) { return x.r !== r; }); }); } catch (e) { return fail(e); }
        shareArm(true); renderFeed();
    }
    window.addEventListener('hashchange', function () { if (/^#ffreq=/.test(location.hash) && cfgReady()) ffReqHash(); });
    // ---------------------------------------------------------------- 자동 팔로우 요청 (서버 없이)
    //   각 사이트는 공개 열쇠를 data/share/pub.json 에 둠 (아이디 · 공개 열쇠만, 내용 없음)
    //   요청 · 수락 = 상대 공개 열쇠로 잠근 '내 친구 코드'를 내 저장소 data/share/to/<상대 아이디>.json 에 둠
    //   상대 앱은 친구 · 친구의 친구 저장소를 돌며 자기 앞으로 온 파일을 찾아 알림에 띄움 (그 사람만 열 수 있음)
    var NET_PUB = 'data/share/pub.json', netBusy = false, netAt = 0;
    function netOut() { var l = C('feed_out'); return (Array.isArray(l) ? l : []).concat(sbOutL || []); }
    function netB64(u8) { var s = ''; for (var i = 0; i < u8.length; i++) s += String.fromCharCode(u8[i]); return btoa(s); }
    async function netKeys() {
        var s = shareCfg();
        if (s.ec && s.ec.priv && s.ec.pub) return s.ec;
        var kp = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveKey']);
        var priv = await crypto.subtle.exportKey('jwk', kp.privateKey), pub = await crypto.subtle.exportKey('jwk', kp.publicKey);
        var ec = { priv: priv, pub: { x: pub.x, y: pub.y } };
        await cfgSet(function (d) { d.feed_share = d.feed_share && typeof d.feed_share === 'object' ? d.feed_share : {}; d.feed_share.ec = ec; });
        return ec;
    }
    async function netAes(ec, pub) {
        var P = { name: 'ECDH', namedCurve: 'P-256' };
        var pk = await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: ec.priv.x, y: ec.priv.y, d: ec.priv.d, ext: true }, P, false, ['deriveKey']);
        var qk = await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: pub.x, y: pub.y, ext: true }, P, false, []);
        return crypto.subtle.deriveKey({ name: 'ECDH', public: qk }, pk, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    }
    async function netPublish() {           // 내 공개 열쇠 올리기 (바뀌었을 때만)
        var s = shareCfg(); if (!s.id) return;
        var ec = await netKeys(), body = JSON.stringify({ v: 1, id: s.id, pub: ec.pub, app: 't' });
        var flag = 'fd_pub:' + Core.repo();
        try { if (localStorage.getItem(flag) === body) return; } catch (e) {}
        var cur = await Core.readOther(Core.repo(), Core.branch(), NET_PUB, true);
        if (cur !== body) await Core.putFile(NET_PUB, body);
        try { localStorage.setItem(flag, body); } catch (e) {}
    }
    async function netPeer(r, b) {          // 상대 공개 열쇠 · 아이디
        var t = await Core.readOther(r, b || 'main', NET_PUB); if (!t) return null;
        try { var j = JSON.parse(t); return j && /^[a-z0-9]+$/i.test(j.id || '') && j.pub && j.pub.x ? j : null; } catch (e) { return null; }
    }
    async function netSend(to, kind) {      // to: {r, b} → 그 사람 앞으로 내 코드 (kind: req 요청 · ok 수락 · cancel 취소)
        await shareOn();
        var s = shareCfg(), peer = await netPeer(to.r, to.b);
        if (!peer) { var e = new Error('nopub'); e.code = 'nopub'; throw e; }
        var ec = await netKeys(); await netPublish();
        var at = stamp(), iv = crypto.getRandomValues(new Uint8Array(12));
        var msg = { kind: kind, code: kind === 'cancel' ? '' : friendCode(), name: fName('me'), handle: fHandle('me'), at: at };
        var ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv }, await netAes(ec, peer.pub), new TextEncoder().encode(JSON.stringify(msg))));
        var all = new Uint8Array(12 + ct.length); all.set(iv); all.set(ct, 12);
        await Core.putFile('data/share/to/' + peer.id + '.json', JSON.stringify({ v: 1, from: s.id, pub: ec.pub, at: at, box: netB64(all) }));
        return peer;
    }
    async function netRequest(p) {          // 친구의 친구 등 코드 없는 사람에게 팔로우 요청
        if (p.sb) return sbFollow(p.aid);
        try {
            var peer = await netSend(p, 'req');
            await cfgSet(function (d) {
                var l = (Array.isArray(d.feed_out) ? d.feed_out : []).filter(function (x) { return x.r.toLowerCase() !== p.r.toLowerCase(); });
                l.push({ id: peer.id, r: p.r, b: p.b || 'main', name: p.name || '', handle: p.handle || '', at: stamp() }); d.feed_out = l.slice(-50);
            });
            toast('팔로우 요청을 보냈어요. 수락하면 게시물이 보여요', 2200);
        } catch (e) {
            if (e && e.code === 'nopub') toast('상대 사이트가 아직 자동 요청을 못 받아요 (예전 버전). 친구 코드를 받아 팔로우해 주세요', 3200);
            else fail(e);
        }
    }
    async function netCancel(r) {
        if (/^sb:/.test(r || '')) { await sbUnfollow([r.slice(3)]); toast('요청을 취소했어요', 1500); return; }
        var o = netOut().filter(function (x) { return x.r === r; })[0]; if (!o) return;
        try { await netSend(o, 'cancel'); } catch (e) {}
        try { await cfgSet(function (d) { d.feed_out = (Array.isArray(d.feed_out) ? d.feed_out : []).filter(function (x) { return x.r !== r; }); }); } catch (e) { return fail(e); }
        toast('요청을 취소했어요', 1500);
    }
    function netCands() {                   // 나에게 온 파일을 찾아볼 저장소: 팔로우 · 요청 보낸 사람 · 친구들의 팔로워/팔로잉
        var seen = {}, out = [], me = Core.repo().toLowerCase();
        var add = function (r, b) { if (!r || !/^[\w.-]+\/[\w.-]+$/.test(r)) return; var k = r.toLowerCase(); if (k === me || seen[k]) return; seen[k] = 1; out.push({ r: r, b: b || 'main' }); };
        friendList().forEach(function (f) { add(f.r, f.b); });
        netOut().forEach(function (o) { add(o.r, o.b); });
        ffReqs().forEach(function (q) { add(q.r, q.b); });
        Object.keys(friendData).forEach(function (g) { (friendData[g].people || []).forEach(function (p) { add(p.r, p.b); }); });
        return out.slice(0, 60);
    }
    async function netScan(force) {         // 나에게 온 요청 · 수락 확인 (3분마다)
        var s = shareCfg();
        if (netBusy || !s.on || !s.id || !cfgReady() || (!force && Date.now() - netAt < 180000)) return;
        netBusy = true; netAt = Date.now();
        var got = [];
        try {
            var ec = await netKeys(); await netPublish();
            var seen = (C('feed_net') && typeof C('feed_net') === 'object') ? C('feed_net') : {};
            await Promise.all(netCands().map(async function (c) {
                try {
                    var t = await Core.readOther(c.r, c.b, 'data/share/to/' + s.id + '.json'); if (!t) return;
                    var f = JSON.parse(t); if (!f || !/^[a-z0-9]+$/i.test(f.from || '') || !f.pub || !f.box || (seen[f.from] || '') >= (f.at || '')) return;
                    var raw = Core.unb64(f.box);
                    var m = JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: raw.slice(0, 12) }, await netAes(ec, f.pub), raw.slice(12))));
                    var code = m.code ? codeRead(m.code) : null;
                    if (m.kind !== 'cancel' && (!code || code.r.toLowerCase() !== c.r.toLowerCase())) return;     // 남의 저장소를 사칭한 파일은 버림
                    got.push({ from: f.from, at: f.at, kind: m.kind, code: code, r: c.r, b: c.b, name: String(m.name || '').slice(0, 40), handle: String(m.handle || '').slice(0, 40) });
                } catch (e) {}
            }));
            if (!got.length) return;
            var news = [];
            await cfgSet(function (d) {
                var nt = d.feed_net && typeof d.feed_net === 'object' ? d.feed_net : {}, reqs = Array.isArray(d.feed_reqs) ? d.feed_reqs : [], fr = Array.isArray(d.feed_friends) ? d.feed_friends : [], out = Array.isArray(d.feed_out) ? d.feed_out : [];
                got.forEach(function (g) {
                    nt[g.from] = g.at;
                    var lr = g.r.toLowerCase(), mine = fr.filter(function (x) { return x.r.toLowerCase() === lr; })[0], asked = out.some(function (x) { return x.r.toLowerCase() === lr; });
                    reqs = reqs.filter(function (x) { return x.r.toLowerCase() !== lr; });
                    if (g.kind === 'cancel') return;
                    if (g.kind === 'ok' && (asked || mine)) {        // 내 요청을 수락함 → 바로 팔로우
                        if (mine) { mine.k = g.code.k; mine.b = g.code.b; } else fr.push({ r: g.code.r, b: g.code.b, k: g.code.k, at: stamp() });
                        out = out.filter(function (x) { return x.r.toLowerCase() !== lr; });
                        news.push({ t: 'ok', g: g });
                    } else if (mine) news.push({ t: 'back', g: g });   // 이미 내가 팔로우하는 사람 → 자동으로 맞팔 (코드 보내 줌)
                    else { reqs.push({ r: g.code.r, b: g.code.b, k: g.code.k, at: g.at || stamp(), handle: g.handle, name: g.name, id: g.from }); news.push({ t: 'req', g: g }); }
                });
                d.feed_net = nt; d.feed_reqs = reqs.slice(-30); d.feed_friends = fr; d.feed_out = out;
            });
            for (var i = 0; i < news.length; i++) if (news[i].t === 'back') { try { await netSend(news[i].g, 'ok'); } catch (e) {} }
            var nm = function (g) { return g.handle ? '@' + g.handle : g.name || '친구'; };
            var ok = news.filter(function (n) { return n.t === 'ok'; }), rq = news.filter(function (n) { return n.t === 'req'; });
            if (ok.length) toast(nm(ok[0].g) + '님이 팔로우 요청을 수락했어요', 2400);
            else if (rq.length) toast(nm(rq[0].g) + '님이 팔로우를 요청했어요', 2400);
            if (ok.length) { netBusy = false; await friendsLoad(true); }
            shareArm(true);
            if (tab === 'feed') renderFeed();
        } catch (e) { console.warn('feed net', (e && (e.status || e.code)) || 'error'); }
        finally { netBusy = false; }
    }
    setInterval(function () { if (cfgReady()) netScan(); }, 60000);
    setTimeout(function () { if (cfgReady()) netScan(true); }, 6000);
    // ---------------------------------------------------------------- 공용 피드 서버 (Supabase): GitHub 로 로그인 → 아이디로 찾아 팔로우 · 친구 게시물 · 댓글 · 디엠
    //   서버엔 피드만 올라감 (게시물 · 댓글 · 마음 · 팔로우 · 디엠). 채팅 · 기억 · 설정 · AI 키는 안 올라감
    //   내 게시물 · 댓글 원본은 그대로 내 저장소. 서버엔 같은 걸 local id(lid)로 올려서 몇 번 올려도 한 번만 들어감
    //   서버 계정 이름(ckey) = 사이트 이름-계정 (t-me, t-ai, cotalk-main …) → 같은 GitHub 로 여러 사이트를 써도 안 겹침
    var SB_URL = 'https://deduzyzoumbinwynwejz.supabase.co', SB_KEY = 'sb_publishable_TqVe7LddWfTfW8lZ4BJq4A_aMZkMkgj';
    var sbSt = null, sbData = {}, sbFr = [], sbRq = [], sbOutL = [], sbAt = 0, sbBusy = false, sbPushing = false, sbPushT = null, sbErr = '', sbBad = {}, sbAlias = {}, sbMine = {}, sbCL = {};
    var shareData = {};      // 친구 코드로 받은 것. friendData = shareData + sbData
    function fdMerge() { friendData = Object.assign({}, shareData, sbData); }
    function sbTag() { return String(Core.repo().split('/')[1] || 'site').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 12) || 'site'; }
    function sbCk(k) { return sbTag() + '-' + k; }
    function sbLk(ck) { var p = sbTag() + '-'; return String(ck).indexOf(p) === 0 ? ck.slice(p.length) : null; }
    function sbSessKey() { return 'sb_sess:' + Core.repo(); }
    var sbMem = null, sbNoStore = false;
    function sbSess() { var v = null; try { v = JSON.parse(localStorage.getItem(sbSessKey()) || 'null'); } catch (e) {} return v || sbMem; }
    function sbSave(s) {
        sbMem = s || null;
        try {
            if (s) { localStorage.setItem(sbSessKey(), JSON.stringify(s)); sbNoStore = localStorage.getItem(sbSessKey()) === null; }
            else localStorage.removeItem(sbSessKey());
        } catch (e) { sbNoStore = true; }
    }
    function sbLast(v) { var k = 'sb_last:' + Core.repo(); try { if (v) localStorage.setItem(k, new Date().toLocaleString()); return localStorage.getItem(k) || ''; } catch (e) { return ''; } }
    // 다른 탭에서 로그인 · 로그아웃 · 연장하면 이 탭도 바로 따라감
    window.addEventListener('storage', function (e) {
        if (e.key !== sbSessKey()) return;
        sbMem = null;
        if (e.newValue) { sbErr = ''; sbAt = 0; setTimeout(function () { sbLoad(true); }, 300); }
        if ($('#sheet') && !$('#sheet').hidden && ($('#sbOut') || $('[data-sbin]'))) { try { feedFriends(true); } catch (x) {} }
    });
    function sbOn() { return !!sbSess(); }
    function sbWhy(v) { var k = 'sb_why:' + Core.repo(); try { if (v === undefined) return localStorage.getItem(k) || ''; if (v) localStorage.setItem(k, v + ' · ' + new Date().toLocaleString()); else localStorage.removeItem(k); } catch (e) {} return ''; }
    function sbE(code, st) { var e = new Error('feed server ' + code); e.code = code; e.status = st; return e; }
    function sbBack() { return location.origin + location.pathname; }
    function sbLogin(pv) { location.href = SB_URL + '/auth/v1/authorize?provider=' + (pv || 'github') + '&redirect_to=' + encodeURIComponent(sbBack()); }
    function sbUsed() { if (!C('sb_used') && cfgReady()) cfgSet(function (d) { d.sb_used = true; }).catch(function () {}); }   // 공용 서버를 쓴 적 있음 (다시 설치해서 로그인이 풀리면 알려 주려고)
    function sbSetTok(j) { setTimeout(sbUsed, 3000); sbSave({ at: j.access_token, rt: j.refresh_token, exp: Date.now() + (+j.expires_in || 3600) * 1000 }); }
    async function sbAuth(path, body) {        // 이메일 로그인: 메일 보내기 (/otp) · 받은 코드 확인 (/verify)
        var r = await fetch(SB_URL + '/auth/v1/' + path, { method: 'POST', headers: { apikey: SB_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
        var t = await r.text(), j = null; try { j = t ? JSON.parse(t) : null; } catch (e) {}
        if (!r.ok) throw sbE(r.status === 429 ? 'many' : 'auth', r.status);
        return j;
    }
    var sbMail = '';
    function sbMailBox() {               // 이메일 → 링크(또는 코드)가 담긴 메일
        var b = $('#sbMailBox'); if (!b) return;
        var mailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
        if (!sbMail) {
            b.innerHTML = '<div class="ff-add"><input id="sbEm" type="email" autocomplete="email" autocapitalize="off" spellcheck="false" placeholder="이메일 주소"><button type="button" class="ff-paste" id="sbEmGo">보내기</button></div>' +
                '<p class="ff-note">로그인 링크가 담긴 메일이 와요. 메일이 안 보이면 스팸함도 봐 주세요.</p>';
            $('#sbEmGo').onclick = async function () {
                var v = $('#sbEm').value.trim().toLowerCase(); if (!mailOk.test(v)) return toast('이메일 주소를 확인해 주세요', 1600);
                this.disabled = true;
                try { await sbAuth('otp?redirect_to=' + encodeURIComponent(sbBack()), { email: v, create_user: true }); sbMail = v; sbMailBox(); }
                catch (e) { this.disabled = false; toast(e.code === 'many' ? '메일을 너무 자주 보냈어요. 조금 뒤에 다시 해 주세요' : '메일을 못 보냈어요. 잠시 뒤 다시 해 주세요', 2600); }
            };
            return;
        }
        b.innerHTML = '<div class="sb-sent"><span class="ff-sic">' + fi('mail') + '</span><p><b>' + esc(sbMail) + '</b><small>메일의 로그인 링크를 이 브라우저에서 누르면 바로 돼요. 홈 화면 앱이라 링크가 다른 브라우저로 열리면: 메일의 링크를 꾹 눌러 <b>링크 복사</b> → 아래 칸에 붙여넣기 (숫자 코드가 왔으면 코드도 돼요)</small></p></div>' +
            '<div class="ff-add"><input id="sbCode" autocomplete="one-time-code" autocapitalize="off" spellcheck="false" placeholder="링크 붙여넣기 또는 숫자 코드"><button type="button" class="ff-paste" id="sbCodeGo">확인</button></div>' +
            '<p class="ff-note"><button type="button" class="sb-lnk" id="sbEmRe">다른 주소로 / 다시 보내기</button></p>';
        $('#sbCodeGo').onclick = async function () {
            var raw = $('#sbCode').value.trim(), body = null, lk = /[?&#]token=([^&#\s]+)/.exec(raw);
            if (lk) {                    // 메일 속 링크: …/auth/v1/verify?token=…&type=magiclink|signup
                var ty = (/[?&#]type=([a-z_]+)/.exec(raw) || [])[1] || 'magiclink';
                body = { type: ty === 'signup' ? 'signup' : ty === 'invite' ? 'invite' : 'magiclink', token_hash: decodeURIComponent(lk[1]) };
            } else { var c = raw.replace(/\D/g, ''); if (c.length >= 6 && c.length <= 10) body = { type: 'email', email: sbMail, token: c }; }
            if (!body) return toast('메일의 로그인 링크를 복사해서 붙여 넣어 주세요', 1800);
            this.disabled = true;
            try {
                var j = await sbAuth('verify', body);
                if (!j || !j.access_token) throw sbE('auth');
                sbSetTok(j); sbLast(1); sbWhy(''); sbMail = ''; toast('공용 서버에 로그인했어요', 1800); feedFriends(true); sbLoad(true);
            } catch (e) { this.disabled = false; toast(e.code === 'many' ? '너무 여러 번 했어요. 조금 뒤에 다시 해 주세요' : '코드가 맞지 않거나 시간이 지났어요', 2400); }
        };
        $('#sbEmRe').onclick = function () { sbMail = ''; sbMailBox(); };
    }
    (function sbHash() {          // 로그인하고 돌아옴: #access_token=…&refresh_token=… (주소창에서 바로 지움)
        var h = location.hash || ''; if (!/access_token=|error_description=/.test(h)) return;
        var q = new URLSearchParams(h.slice(1));
        try { history.replaceState(null, '', location.pathname + location.search); } catch (e) {}
        if (q.get('access_token') && q.get('refresh_token')) {
            sbWhy(''); sbLast(1);
            sbSetTok({ access_token: q.get('access_token'), refresh_token: q.get('refresh_token'), expires_in: q.get('expires_in') });
            setTimeout(function () { toast('공용 서버에 로그인했어요', 1800); sbLoad(true); }, 2500);
        } else { sbWhy('돌아옴: ' + String(q.get('error_code') || q.get('error') || '') + ' ' + String(q.get('error_description') || '').slice(0, 120)); setTimeout(function () { toast('로그인을 못 했어요. 다시 해 주세요', 2600); }, 1500); }
    })();
    async function sbTok() {
        var s = sbSess(); if (!s) return null;
        if (Date.now() < s.exp - 60000) return s.at;
        var r = await fetch(SB_URL + '/auth/v1/token?grant_type=refresh_token', { method: 'POST', headers: { apikey: SB_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ refresh_token: s.rt }) });
        if (r.status === 400 || r.status === 401) {
            var s2 = sbSess(); if (s2 && s2.rt !== s.rt && Date.now() < s2.exp - 60000) return s2.at;
            var et = ''; try { var ej = await r.json(); et = String(ej.error_code || ej.error || ej.msg || '').slice(0, 60); } catch (e) {} sbWhy('로그인 연장 실패 ' + r.status + ' ' + et); sbSave(null); sbErr = 'login'; toast('공용 서버 로그인이 풀렸어요. 다시 로그인해 주세요', 3500); return null; }      // 로그인이 풀림 → 다시 로그인
        if (!r.ok) throw sbE('net', r.status);
        var j = await r.json(); sbSave({ at: j.access_token, rt: j.refresh_token, exp: Date.now() + (+j.expires_in || 3600) * 1000 });
        return j.access_token;
    }
    var sbTokP = null;
    function sbTokOnce() { if (!sbTokP) sbTokP = sbTok().finally(function () { sbTokP = null; }); return sbTokP; }
    async function sbRpc(fn, body) {
        var t = await sbTokOnce(); if (!t) throw sbE('login');
        var r = await fetch(SB_URL + '/rest/v1/rpc/' + fn, { method: 'POST', headers: { apikey: SB_KEY, Authorization: 'Bearer ' + t, 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
        if (r.status === 401) { var et = ''; try { var ej = await r.json(); et = String(ej.code || ej.message || '').slice(0, 80); } catch (e) {} sbWhy('서버가 거절 401 ' + fn + ' ' + et); var s = sbSess(); if (s) { s.exp = 0; sbSave(s); } throw sbE('auth', 401); }
        if (!r.ok) { var et2 = ''; try { var ej2 = await r.json(); et2 = String(ej2.code || ej2.message || '').slice(0, 80); } catch (e) {} sbWhy('서버 오류 ' + r.status + ' ' + fn + ' ' + et2); throw sbE('http', r.status); }
        var txt = await r.text(); return txt ? JSON.parse(txt) : null;
    }
    function sbDo(acts) { if (sbOn() && acts.length) return sbRpc('zz_act', { acts: acts }).then(function () { sbAt = 0; setTimeout(function () { sbLoad(true); }, 300); }).catch(function (e) { console.warn('feed server', e.code || 'error'); }); }
    async function sbB64(p) {       // 서버 사진: 크거나 JPEG 가 아니면(AI 사진은 PNG) JPEG 로 줄여서
        var f = await Core.readText(p); if (!f) return ''; var u8 = await Core.unseal(f.text);
        if (u8.length <= 1000000 && u8[0] === 0xff && u8[1] === 0xd8) return Core.b64(u8);
        try {
            var bm = await createImageBitmap(new Blob([u8])), sc = Math.min(1, 1440 / Math.max(bm.width, bm.height));
            var cv = document.createElement('canvas'); cv.width = Math.round(bm.width * sc); cv.height = Math.round(bm.height * sc);
            cv.getContext('2d').drawImage(bm, 0, 0, cv.width, cv.height);
            for (var q = .86; q > .4; q -= .12) {
                var bl = await new Promise(function (ok) { cv.toBlob(ok, 'image/jpeg', q); });
                if (bl && bl.size <= 1000000) return Core.b64(new Uint8Array(await bl.arrayBuffer()));
            }
        } catch (e) {}
        return u8.length > 1100000 ? '' : Core.b64(u8);
    }
    function sbHandle(k) { return String(fHandle(k) || '').toLowerCase().replace(/[^a-z0-9._가-힣]/g, '').slice(0, 30) || (sbTag() + '.' + k).replace(/[^a-z0-9._]/g, '').slice(0, 30); }
    async function sbSetup() {      // 처음 한 번: 피드 아이디 · 캐릭터 키 (서버엔 키 해시만, 원래 키는 내 설정 안에 잠겨서 ai.py 가 씀)
        if (!shareCfg().id) await cfgSet(function (d) { var x = d.feed_share && typeof d.feed_share === 'object' ? d.feed_share : {}; if (!x.id) x.id = newShareId(); d.feed_share = x; });
        var c = sbCfg(); if (c.bot && c.tag === sbTag()) return;
        var key = Core.b64(crypto.getRandomValues(new Uint8Array(24))).replace(/[+/=]/g, '');
        var h = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key))), function (b) { return b.toString(16).padStart(2, '0'); }).join('');
        await sbRpc('set_bot_key', { h: h, site: sbTag() });
        await cfgSet(function (d) { d.feed_sb = { bot: key, tag: sbTag(), at: stamp() }; });
    }
    async function sbAccounts() {   // 내 계정들 (나 + 캐릭터) 이름 · 아이디 · 소개 · 사진을 서버에
        var have = {}; (sbSt.accounts || []).forEach(function (a) { have[a.ckey] = a; });
        var todo = [], keys = sbKeys();
        for (var i = 0; i < keys.length; i++) {
            var k = keys[i], ck = sbCk(shareKey(k)), pr = FP(k), a = have[ck] || {}, ph = sbPhoto(k), h = sbHandle(k);
            var want = { t: 'acc', ckey: ck, handle: a.handle && a.handle.indexOf(h + '_') === 0 ? a.handle : h, name: String(fName(k)).slice(0, 40), bio: String(pr.bio || '').slice(0, 300),
                category: String(pr.category || '').slice(0, 40), links: String(pr.links || pr.link || '').slice(0, 500), site: location.origin + location.pathname, private: !!pr.private };
            var ch = !a.id || !!a.private !== want.private || ['handle', 'name', 'bio', 'category', 'links', 'site'].some(function (f) { return (a[f] || '') !== want[f]; });
            var phk = 'sb_ph:' + Core.repo() + ':' + ck, old = ''; try { old = localStorage.getItem(phk) || ''; } catch (e) {}
            if (ph && (phSig(ph) !== old || !a.photo)) { try { want.photo_data = await sbB64(ph); if (!want.photo_data) delete want.photo_data; } catch (e) {} ch = true; }
            if (ch && !sbBad['acc:' + ck + ':' + JSON.stringify(want).length]) todo.push({ a: want, phk: phk, ph: ph, k: k });
        }
        if (!todo.length) return false;
        var res = await sbRpc('zz_act', { acts: todo.map(function (x) { return x.a; }) });
        for (var j = 0; j < todo.length; j++) {
            var x = todo[j], r = res[j];
            if (r && r.error === 'handle taken') {
                var h0 = x.a.handle;
                x.a.handle = x.a.handle.slice(0, 25) + '_' + Math.floor(1000 + Math.random() * 9000);
                r = (await sbRpc('zz_act', { acts: [x.a] }))[0];
                if (!(r && r.error)) {
                    toast('@' + h0 + ' 는 이미 다른 사람이 쓰고 있어서 @' + x.a.handle + ' 로 바꿨어요. 프로필 편집에서 바꿀 수 있어요', 4500);
                    (function (k, hd) { feedSave(function (d) { d.feed_prof = d.feed_prof || {}; d.feed_prof[k] = Object.assign({}, d.feed_prof[k] || {}, { handle: hd }); }, '프로필'); })(x.k, x.a.handle);
                }
            }
            if (r && r.error) sbBad['acc:' + x.a.ckey + ':' + JSON.stringify(x.a).length] = 1;
            else if (x.ph) try { localStorage.setItem(x.phk, phSig(x.ph)); } catch (e) {}
        }
        return true;
    }
    var sbSig = '';
    function fdTyping() { var a = document.activeElement; return !!(a && /^(INPUT|TEXTAREA)$/.test(a.tagName) && a.value); }
    var sbVer = null, sbFull = 0, sbNoVer = false;
    async function sbLoad(force) {
        if (!sbOn() || !cfgReady() || sbBusy || (!force && Date.now() - sbAt < 45000)) return;
        var same = false;
        sbBusy = true; sbAt = Date.now();
        try {
            if (!shareCfg().id || !(sbCfg().bot && sbCfg().tag === sbTag())) await sbSetup();
            var v = null;                                   // 바뀐 게 없으면 큰 상태를 다시 안 받음 (서버 전송량 절약). 5분에 한 번은 그래도 새로
            if (!sbNoVer) try { v = await sbRpc('zz_ver', {}); } catch (e) { v = null; if (e.status === 404) { sbNoVer = true; sbWhy(''); } }   // SQL 을 아직 안 돌렸으면 예전처럼
            if (force === 'poll' && sbSt && (v ? v === sbVer && Date.now() - sbFull < 300000 : Date.now() - sbFull < 120000)) { sbBusy = false; return; }
            sbSt = await sbRpc('zz_state', {});
            if (await sbAccounts()) sbSt = await sbRpc('zz_state', {});
            sbVer = v; sbFull = Date.now();
            var sig = JSON.stringify(sbSt); same = force === 'poll' && sig === sbSig; sbSig = sig;
            if (!same) { sbBuild(); sbZImport(); sbErr = ''; sbWhy(''); sbArm(); sbBridge(); }
        } catch (e) { sbErr = e.code || 'error'; console.warn('feed server', e.code || 'error', e.status || ''); }
        sbBusy = false;
        if (same) return;
        fdMerge();
        if (tab === 'feed' && !(force === 'poll' && fdTyping())) renderFeed();
        if (!$('#sheet').hidden && $('#ffList')) feedFriends(true);
        if (typeof dmAfterLoad === 'function') dmAfterLoad();
    }
    setInterval(function () {
        if (!sbOn() || !cfgReady() || document.hidden) return;
        if (tab === 'feed' || Date.now() - sbAt > 60000) sbLoad('poll');
    }, 12000);
    document.addEventListener('visibilitychange', function () { if (!document.hidden && sbOn() && cfgReady() && Date.now() - sbAt > 5000) sbLoad('poll'); });
    setTimeout(function () { if (sbOn() && cfgReady()) sbLoad(true); }, 7000);
    // 서버 내용 → 친구 공유 파일과 같은 모양 (friendData[친구 id] = {accounts, posts, acts, following, stat, people})
    function phSig(v) { v = String(v || ''); var h = 0; for (var i = 0; i < v.length; i += 7) h = (h * 31 + v.charCodeAt(i)) | 0; return v.length + '.' + h; }   // 프로필 사진 바뀜 확인용 (사진 자체는 기기에 안 둠)
    var sbXMine = {}, sbCid = {};      // sbCid: 서버 댓글 id → 원래(lid) id (답글이 어느 쪽 id 로 가리켜도 찾게)
    // zzunsta 에서 이 사이트 계정(나 · 캐릭터)으로 올린 글 → 내 피드에 (최근 3일). 캐릭터가 반응하면서 대화 파일에도 저장됨
    var sbZAsked = {};
    function sbZImport() {
        var st = sbSt || {}, who = {}, have = {}, cut = Date.now() - 3 * 864e5, add = [];
        (st.accounts || []).forEach(function (a) { var lk = sbLk(a.ckey); if (lk === 'me' || lk === 'ai') who[a.id] = lk; });
        (store.feed || []).forEach(function (x) { have[x.id] = 1; });
        var tomb = sbTomb();
        (st.posts || []).forEach(function (q) {
            var lid = String(q.lid || '');
            if (!q.mine || !who[q.account] || lid.charAt(0) !== 'z' || have[lid] || tomb[lid] || !(tms(q.at) > cut)) return;
            add.push({ id: lid, by: who[q.account], at: q.at, text: q.text || '', tr: q.tr || '', photo: q.photo_desc || '', fimg: q.photo ? 'zz|sb:' + q.photo : '', likes: [], comments: [], zz: 1 });
        });
        if (!add.length) return;
        store.feed = (store.feed || []).concat(add).sort(function (a, b) { return tms(a.at) - tms(b.at); });
        var nw = add.filter(function (x) { return !sbZAsked[x.id]; });
        nw.forEach(function (x) { sbZAsked[x.id] = 1; });
        if (nw.length) setTimeout(function () { feedRun('feed'); }, 1500);
    }
    function sbBuild() {
        var st = sbSt || {}, my = shareCfg().id, mine = {}, acc = {}, byFid = {}, alias = {}, cmap = {}, nd = {};
        (st.accounts || []).forEach(function (a) { var lk = sbLk(a.ckey); if (lk) mine[a.id] = lk; });
        var SELF = 'self' + String(st.me || 'x').replace(/[^a-z0-9]/gi, '');          // 내 다른 사이트 계정 묶음 (친구 하나처럼 보여 줌)
        (st.accounts || []).forEach(function (a) { if (!mine[a.id]) { var p = Object.assign({}, a, { fid: SELF, see: true, seesme: true, own: 1 }); acc[p.id] = p; (byFid[SELF] = byFid[SELF] || []).push(p); } });
        (st.people || []).forEach(function (p) { acc[p.id] = p; (byFid[p.fid] = byFid[p.fid] || []).push(p); });
        var loc = function (x) { return x.mine && mine[x.account]; };         // 이 앱의 내 계정이 쓴 것
        (st.posts || []).forEach(function (p) {
            if (p.mine && !mine[p.account]) p.fid = SELF;
            (p.comments || []).forEach(function (c) { if (c.mine && !mine[c.account]) c.fid = SELF; });
            (p.likes || []).forEach(function (l) { if (l.mine && !mine[l.account]) l.fid = SELF; });
        });
        Object.keys(byFid).forEach(function (g) {          // 계정 이름: 사이트 이름 떼고 (같은 이름이 겹치면 그대로)
            var used = {};
            byFid[g].slice().sort(function (a, b) { return a.ckey < b.ckey ? -1 : 1; }).forEach(function (p) {
                var s = String(p.ckey).replace(/^[a-z0-9]+-/, '').toLowerCase().replace(/[^a-z0-9_-]/g, '-') || 'x';
                alias[p.id] = used[s] ? String(p.ckey).toLowerCase().replace(/[^a-z0-9_-]/g, '-') : s; used[s] = 1;
            });
        });
        sbAlias = alias; sbMine = mine;
        var cl = {};
        (st.posts || []).forEach(function (p) { (p.comments || []).forEach(function (c) { var o = { sid: c.id, likes: (c.likes || []).slice() }; cl[c.id] = o; if (c.lid) cl[c.lid] = o; }); });
        sbCL = cl;
        var D = function (g) {
            if (!nd[g]) {
                var a = {}; (byFid[g] || []).forEach(function (p) { a[alias[p.id]] = { name: p.name || '', handle: p.handle, bio: p.bio || '', category: p.category || '', links: p.links || '', photo: p.photo ? 'sb:' + p.photo : '', aid: p.id, site: p.site || '', private: !!p.private, mutual: !!(p.see && p.seesme) }; });
                nd[g] = { sb: 1, accounts: a, posts: [], acts: [], following: [], stat: {}, people: [], at: '' };
            }
            return nd[g];
        };
        Object.keys(byFid).forEach(D);
        var cid = {};
        (st.posts || []).forEach(function (p) { (p.comments || []).forEach(function (c) { cmap[c.id] = loc(c) && c.lid ? c.lid : c.id; if (c.lid) cid[c.id] = c.lid; }); });
        sbCid = cid;
        var locIds = {}, xMine = {};
        (store.feed || []).concat(store.feed_acts || []).forEach(function (x) { (x.comments || []).forEach(function (c) { if (c && c.id) locIds[c.id] = 1; }); });
        (st.posts || []).forEach(function (p) {
            var k = (loc(p) ? '' : p.fid) + '|' + (loc(p) ? (p.lid || p.id) : p.id), x = { likes: [], comments: [] };
            (p.comments || []).forEach(function (c) { if (loc(c) && !(c.lid && locIds[c.lid])) x.comments.push({ id: c.lid || c.id, by: mine[c.account], text: c.text, tr: c.tr || '', at: c.at, to: c.reply_to ? (cmap[c.reply_to] || c.reply_to) : '' }); });
            (p.likes || []).forEach(function (l) { if (loc(l)) x.likes.push(mine[l.account]); });
            if (x.comments.length || x.likes.length) xMine[k] = x;
        });
        sbXMine = xMine;
        var cm = function (c) { return { id: cmap[c.id], lid: c.lid || '', by: alias[c.account], text: c.text, tr: c.tr || '', at: c.at, to: c.reply_to ? (cmap[c.reply_to] || c.reply_to) : '' }; };
        var act = function (g, f, pid) { var d = D(g), x = d.acts.filter(function (y) { return y.f === f && y.pid === pid; })[0]; if (!x) { x = { f: f, pid: pid, likes: [], comments: [] }; d.acts.push(x); } return x; };
        (st.posts || []).forEach(function (p) {
            if (loc(p)) {                                  // 내 게시물에 남이 단 댓글 · 마음
                var pid = p.lid || p.id;
                (p.comments || []).forEach(function (c) { if (!loc(c) && alias[c.account]) act(c.fid, my, pid).comments.push(cm(c)); });
                (p.likes || []).forEach(function (l) { if (!loc(l) && alias[l.account]) act(l.fid, my, pid).likes.push(alias[l.account]); });
                return;
            }
            if (!alias[p.account]) return;
            var q = { id: p.id, lid: p.lid || '', by: alias[p.account], at: p.at, text: p.text || '', tr: p.tr || '', photo: p.photo_desc || '', img: p.photo ? 'sb:' + p.photo : '', likes: [], comments: [] };
            (p.comments || []).forEach(function (c) { if (loc(c) || !alias[c.account]) return; if (c.fid === p.fid) q.comments.push(cm(c)); else act(c.fid, p.fid, p.id).comments.push(cm(c)); });
            (p.likes || []).forEach(function (l) { if (loc(l) || !alias[l.account]) return; if (l.fid === p.fid) q.likes.push(alias[l.account]); else act(l.fid, p.fid, p.id).likes.push(alias[l.account]); });
            D(p.fid).posts.push(q);
        });
        var fr = {}, rq = [], out = [], pp = {}, cnt = {}, allMine = {};
        (st.accounts || []).forEach(function (a) { allMine[a.id] = 1; });     // 다른 사이트(t · cotalk · zzunsta) 내 계정으로 한 팔로우도 '팔로잉'
        var who = function (x) { return mine[x.id] ? { id: my } : { sb: 1, id: x.fid, aid: x.id, r: 'sb:' + x.id, name: x.name || '', handle: x.handle || '' }; };
        (st.follows || []).forEach(function (f) {
            if (allMine[f.follower] && allMine[f.followee]) return;
            var a = acc[f.follower], b = acc[f.followee], ma = mine[f.follower] || allMine[f.follower], mb = mine[f.followee] || (f.status === 'ok' && allMine[f.followee] ? '*' : '');
            if (ma && b && !allMine[f.followee]) {
                if (f.status === 'ok') { var x = fr[b.fid] = fr[b.fid] || { sb: 1, id: b.fid, r: 'sb:' + b.fid, b: '', at: f.created_at, acc: {} }; x.acc[alias[b.id]] = 1; }
                else if (!out.some(function (o) { return o.aid === b.id; })) out.push({ sb: 1, r: 'sb:' + b.id, aid: b.id, id: b.fid, handle: b.handle, name: b.name, at: f.created_at });
            }
            if (mb && a) {
                if (f.status === 'ok') { var d = D(a.fid), y = d.following.filter(function (z) { return z.id === my; })[0]; if (!y) { y = { id: my, at: f.created_at, ks: {} }; d.following.push(y); } y.ks[mb] = 1; (y.by = y.by || {})[alias[a.id]] = 1; }
                else if (!rq.some(function (o) { return o.aid === a.id; })) rq.push({ sb: 1, r: 'sb:' + a.id, aid: a.id, id: a.fid, handle: a.handle, name: a.name, at: f.created_at });
            }
            if (f.status !== 'ok') return;
            var sa = a || (ma && { fid: my, id: f.follower }), sb2 = b || (mb && { fid: my, id: f.followee });
            if (!sa || !sb2 || sa.fid === sb2.fid) return;
            if (a) { cnt[a.id] = cnt[a.id] || [0, 0]; cnt[a.id][1]++; }
            if (b) { cnt[b.id] = cnt[b.id] || [0, 0]; cnt[b.id][0]++; }
            [[a, sb2, 'ing'], [b, sa, 'fol']].forEach(function (t) {     // 친구 본인의 팔로잉 · 팔로워 목록
                var s = t[0], o = t[1]; if (!s || !nd[s.fid]) return;
                var m = pp[s.fid] = pp[s.fid] || {}, key = mine[o.id] ? 'me' : o.id, e = m[key] = m[key] || (mine[o.id] ? { id: my } : who(acc[o.id] || o));
                e[t[2]] = 1;
            });
        });
        Object.keys(nd).forEach(function (g) {
            var d = nd[g];
            if (g === SELF && !d.following.length) d.following.push({ id: my, at: '', ks: { '*': 1 }, self: 1 });       // 내 다른 사이트 계정들 = 서로 팔로우
            d.following.forEach(function (y) { y.off = y.ks['*'] ? [] : myKeys().map(shareKey).filter(function (k) { return !y.ks[k]; }); delete y.ks; });
            Object.keys(d.accounts).forEach(function (k) { var c = cnt[d.accounts[k].aid]; if (c) d.stat[k] = c; });
            d.people = Object.keys(pp[g] || {}).map(function (k) { return pp[g][k]; })
                .concat(Object.keys(d.accounts).filter(function (k) { return k !== 'me'; }).map(function (k) { return { own: 1, a: k, ing: 1, fol: 1 }; }));
        });
        sbFr = Object.keys(fr).map(function (g) { var x = fr[g], ks = Object.keys(x.acc); x.on = ks.filter(function (k) { return k !== 'me'; }); x.off = x.acc.me || !(nd[g] && nd[g].accounts.me) ? [] : ['me']; return x; });
        if (nd[SELF]) {                                   // 내 다른 사이트 계정은 늘 팔로우한 것처럼 (피드에 보임)
            var sk = Object.keys(nd[SELF].accounts);
            sbFr = sbFr.filter(function (x) { return x.id !== SELF; }).concat([{ sb: 1, own: 1, id: SELF, r: 'sb:' + SELF, b: '', at: '', acc: {}, on: sk.filter(function (k) { return k !== 'me'; }), off: [] }]);
        }
        sbRq = rq; sbOutL = out; sbData = nd;
    }
    function sbArm() { if (!sbOn() || !sbSt) return; clearTimeout(sbPushT); sbPushT = setTimeout(sbPush, 2500); }
    async function sbPush() {       // 서버에 아직 없는 내 게시물 · 댓글 · 마음 올리기 (서버가 lid 로 겹침을 막음)
        if (!sbSt || sbPushing || !sbOn()) return; sbPushing = true;
        var sent = 0;
        try {
            var my = sbSt.my || {}, P = {}, Cm = {}, L = {};
            var NP = {}; (my.nophoto || []).forEach(function (x) { NP[x] = 1; });
            (my.posts || []).forEach(function (x) { P[x] = 1; }); (my.comments || []).forEach(function (x) { Cm[x] = 1; }); (my.likes || []).forEach(function (x) { L[x[0] + '|' + x[1]] = 1; });
            var keys = sbKeys(), has = function (k) { return keys.indexOf(k) >= 0; }, ck = function (k) { return sbCk(shareKey(k)); };
            var acts = [], posts = [], fixes = [], bad = function (id) { return sbBad[id]; };
            try {
                // 여기서 지운 게시물이 서버(zzunsta)에 남아 있으면 지움: 지운 표시가 있거나, 내 피드 기간 안인데 피드에 없는 이 피드 계정 게시물
                var feedAll = Array.isArray(store.feed) ? store.feed : null, tomb = sbTomb();
                if (Array.isArray(sbSt.posts) && (Object.keys(tomb).length || (feedAll && feedAll.length))) {
                    var fIds = {}, tOld = Infinity, tNew = 0, siteAcc = {}, dels = [], myCk = {};
                    (feedAll || []).forEach(function (p) { fIds[p.id] = 1; var t = tms(p.at); if (t) { tOld = Math.min(tOld, t); tNew = Math.max(tNew, t); } });
                    keys.forEach(function (k) { myCk[ck(k)] = 1; });
                    (sbSt.accounts || []).forEach(function (a) { if (myCk[a.ckey]) siteAcc[a.id] = 1; });
                    sbSt.posts.forEach(function (q) {
                        if (!q.mine || !q.lid || fIds[q.lid] || bad('del:' + q.lid)) return;
                        if (q.lid.charAt(0) === 'z' && !tomb[q.lid]) return;      // zzunsta 에서 올린 글: 지우지 않음 (내 피드로 가져옴)
                        var t = tms(q.at);
                        if (tomb[q.lid] || (feedAll && feedAll.length && siteAcc[q.account] && t && (feedAll.length < 180 || t > tOld) && (t < Math.min(Date.now(), storeAt || 0) - 1800000 || t < tNew - 60000))) dels.push(q.lid);
                    });
                    for (var di = 0; di < Math.min(dels.length, 30); di++) {
                        var dr = (await sbRpc('zz_act', { acts: [{ t: 'del_post', lid: dels[di] }] }))[0];
                        if (dr && dr.error) sbBad['del:' + dels[di]] = 1; else sent++;
                    }
                    var still = {}; sbSt.posts.forEach(function (q) { if (q.mine && q.lid) still[q.lid] = 1; });
                    var keepT = {}; Object.keys(tomb).forEach(function (k) { if (still[k] && dels.indexOf(k) < 0) keepT[k] = 1; }); sbTomb(keepT);
                }
            } catch (e) { console.warn('feed server clean', e.code || 'error'); }
            sbMyFeed().slice(-60).forEach(function (p) {
                if (!has(p.by)) return;
                if (!P[p.id] && !bad(p.id)) posts.push(p);
                else if (NP[p.id] && p.img && !bad('img:' + p.id)) fixes.push(p);     // 사진이 빠진 채 올라간 것 → 사진만 붙임
                (p.comments || []).forEach(function (c) { if (has(c.by) && !Cm[c.id] && !bad(c.id) && String(c.text || '').trim()) acts.push({ t: 'comment', ckey: ck(c.by), post_lid: p.id, lid: c.id, reply_to: c.to || '', text: c.text, at: c.at }); });
                (p.likes || []).forEach(function (k) { if (has(k) && !L[p.id + '|' + ck(k)] && !bad(p.id + '|' + k)) acts.push({ t: 'like', ckey: ck(k), post_lid: p.id, _b: p.id + '|' + k }); });
            });
            // 친구 코드로 본 게시물에 단 것도: 같은 게시물이 서버에 있으면 (lid 로 찾음) 서버에도 올림 → zzunsta · 다른 사이트에서도 보임
            var byLid = {}, dupLid = {};
            Object.keys(sbData).forEach(function (g) { (sbData[g].posts || []).forEach(function (q) { if (!q.lid) return; if (byLid[q.lid] && byLid[q.lid] !== q.id) dupLid[q.lid] = 1; byLid[q.lid] = q.id; }); });
            sbActs().forEach(function (a) {
                var pid = sbData[a.f] && /^[0-9a-f-]{36}$/.test(a.pid || '') ? a.pid : (!sbData[a.f] && a.pid && !dupLid[a.pid] ? byLid[a.pid] : '');
                if (!pid) return;
                (a.comments || []).forEach(function (c) { if (has(c.by) && !Cm[c.id] && !bad(c.id) && String(c.text || '').trim()) acts.push({ t: 'comment', ckey: ck(c.by), post: pid, lid: c.id, reply_to: c.to || '', text: c.text, at: c.at }); });
                (a.likes || []).forEach(function (k) { if (has(k) && !L[pid + '|' + ck(k)] && !bad(pid + '|' + k)) acts.push({ t: 'like', ckey: ck(k), post: pid, _b: pid + '|' + k }); });
            });
            for (var i = 0; i < posts.length; i++) {
                var p = posts[i], x = { t: 'post', ckey: ck(p.by), lid: p.id, text: p.text || '', photo_desc: p.photo || '', at: p.at };
                if (p.img) { try { x.image = await sbB64(p.img); } catch (e) {} }
                var r = (await sbRpc('zz_act', { acts: [x] }))[0];
                if (r && r.error) sbBad[p.id] = 1; else sent++;
            }
            for (var fi2 = 0; fi2 < Math.min(fixes.length, 6); fi2++) {
                var fp = fixes[fi2], fb = ''; try { fb = await sbB64(fp.img); } catch (e) {}
                if (!fb) { sbBad['img:' + fp.id] = 1; continue; }
                var fr2 = (await sbRpc('zz_act', { acts: [{ t: 'post_img', ckey: ck(fp.by), lid: fp.id, image: fb }] }))[0];
                if (fr2 && fr2.error) sbBad['img:' + fp.id] = 1; else sent++;
            }
            var rfixK = 'sb_rfix2:' + Core.repo(), rfix = false;
            try { rfix = !localStorage.getItem(rfixK); } catch (e) {}
            if (rfix) {                                   // 한 번만: 서버에 이미 있는 내 답글의 '누구에게 단 답글인지' 다시 알려 줌
                var seenR = {}; acts.forEach(function (a) { if (a.lid) seenR[a.lid] = 1; });
                sbMyFeed().slice(-60).forEach(function (p) { (p.comments || []).forEach(function (c) { if (c.to && has(c.by) && Cm[c.id] && !seenR[c.id]) acts.push({ t: 'comment', ckey: ck(c.by), post_lid: p.id, lid: c.id, reply_to: c.to, text: c.text, at: c.at, _b: 'r:' + c.id }); }); });
                sbActs().forEach(function (a) {
                    var pid = sbData[a.f] && /^[0-9a-f-]{36}$/.test(a.pid || '') ? a.pid : (!sbData[a.f] && a.pid && !dupLid[a.pid] ? byLid[a.pid] : '');
                    if (pid) (a.comments || []).forEach(function (c) { if (c.to && has(c.by) && Cm[c.id] && !seenR[c.id]) acts.push({ t: 'comment', ckey: ck(c.by), post: pid, lid: c.id, reply_to: c.to, text: c.text, at: c.at, _b: 'r:' + c.id }); });
                });
            }
            for (var j = 0; j < acts.length; j += 100) {
                var part = acts.slice(j, j + 100), res = await sbRpc('zz_act', { acts: part.map(function (a) { var o = Object.assign({}, a); delete o._b; return o; }) });
                part.forEach(function (a, n) { if (res[n] && res[n].error) sbBad[a._b || a.lid] = 1; else sent++; });
            }
            if (rfix) { try { localStorage.setItem(rfixK, '1'); } catch (e) {} }
        } catch (e) { console.warn('feed server push', e.code || 'error'); }
        sbPushing = false;
        if (sent) { sbAt = 0; setTimeout(function () { sbLoad(true); }, 400); }
    }
    var sbImgQ = {}, sbImgT = null, sbImgC = {};
    function sbImg(id) {            // 서버 사진 (여러 장 한 번에)
        if (sbImgC[id]) return sbImgC[id];
        return sbImgC[id] = new Promise(function (ok) {
            sbImgQ[id] = ok; clearTimeout(sbImgT);
            sbImgT = setTimeout(async function () {
                var q = sbImgQ; sbImgQ = {}; var ids = Object.keys(q);
                for (var i = 0; i < ids.length; i += 30) {
                    var part = ids.slice(i, i + 30), m = {};
                    try { m = await sbRpc('zz_img', { ids: part }) || {}; } catch (e) {}
                    part.forEach(function (x) {
                        if (!m[x]) { delete sbImgC[x]; return q[x](''); }
                        var u8 = Core.unb64(m[x]); q[x](URL.createObjectURL(new Blob([u8], { type: u8[0] === 0x89 && u8[1] === 0x50 ? 'image/png' : 'image/jpeg' })));
                    });
                }
            }, 60);
        });
    }
    var sbBridged = {};
    async function sbBridge() {
        if (!sbSt || !sbOn()) return;
        var mine = {}; (sbSt.accounts || []).forEach(function (a) { mine[a.id] = 1; });
        var fol = sbSt.follows || [], acts = [];
        Object.keys(friendData).forEach(function (g) {
            var d = friendData[g], fr = friendOf(g); if (!d || !fr || fr.sb || !followsMe(g)) return;
            var ids = (d.sbids || []).filter(function (id) { return !mine[id]; }); if (!ids.length) return;
            var their = {}; ids.forEach(function (id) { their[id] = 1; });
            fol.forEach(function (f) {             // 친구가 보낸 서버 요청은 바로 수락
                if (f.status !== 'ok' && their[f.follower] && mine[f.followee] && !sbBridged['a' + f.follower + f.followee]) { sbBridged['a' + f.follower + f.followee] = 1; acts.push({ t: 'accept', from: f.follower }); }
            });
            var ck = sbCk(shareKey(sbMe())); if (!ck) return;
            var hd = {}; (sbSt.people || []).forEach(function (p) { if (their[p.id]) hd[p.id] = String(p.handle || '').toLowerCase(); });
            var accs = d.accounts || {};
            ids.forEach(function (id) {
                if (fol.some(function (f) { return mine[f.follower] && f.followee === id; }) || sbBridged['f' + id]) return;
                var a = Object.keys(accs).filter(function (x) { return hd[id] && String(accs[x].handle || '').toLowerCase() === hd[id]; })[0];
                if (a ? !fOn(g, a) : id !== ids[0]) return;          // 내가 끈 계정은 그대로 · 어느 계정인지 모르면 본인 계정만
                sbBridged['f' + id] = 1; acts.push({ t: 'follow', ckey: ck, to: id });
            });
        });
        if (!acts.length) return;
        try { await sbRpc('zz_act', { acts: acts }); sbAt = 0; setTimeout(function () { sbLoad(true); }, 800); } catch (e) { console.warn('feed bridge', e.code || 'error'); }
    }
    async function sbFollow(aid) {
        try { var r = (await sbRpc('zz_act', { acts: [{ t: 'follow', ckey: sbCk(shareKey(sbMe())), to: aid }] }))[0]; if (r && r.error) throw sbE(r.error); }
        catch (e) { return fail(e); }
        toast('팔로우 요청을 보냈어요. 수락하면 게시물이 보여요', 2200); sbAt = 0; await sbLoad(true);
    }
    async function sbUnfollow(aids) { try { await sbRpc('zz_act', { acts: aids.map(function (a) { return { t: 'unfollow', to: a }; }) }); } catch (e) { return fail(e); } sbAt = 0; await sbLoad(true); }
    async function sbAnswer(aid, ok) { try { await sbRpc('zz_act', { acts: [{ t: ok ? 'accept' : 'decline', from: aid }] }); } catch (e) { return fail(e); } sbAt = 0; await sbLoad(true); }
    function sbAccOf(k) { var p = fParse(k), d = p && sbData[p.id]; return d && d.accounts[p.a] ? d.accounts[p.a].aid : ''; }
    function sbFidAids(fid) { var d = sbData[fid]; return d ? Object.keys(d.accounts).map(function (k) { return d.accounts[k].aid; }) : []; }
    function sbDiag() {             // 로그인이 안 붙을 때 원인 찾기용 (토큰 · 개인정보는 안 보임)
        var ok = true; try { var tk = 'sb_t:' + Date.now(); localStorage.setItem(tk, '1'); ok = localStorage.getItem(tk) === '1'; localStorage.removeItem(tk); } catch (e) { ok = false; }
        var last = sbLast(), l = [];
        if (!ok || sbNoStore) l.push('이 기기에 저장이 안 돼요. 보통은 저장 공간이 꽉 찬 거예요 (t · cotalk · zzunsta 가 같이 써요). 새로고침하면 앱이 캐시를 비우고 다시 해요. 그래도 그러면 시크릿 창인지, Chrome 설정 → 개인정보 → 사이트 데이터에서 막혀 있는지 확인해 주세요');
        else if (last && !sbWhy()) l.push('마지막 로그인 ' + last + ' 뒤로 저장된 로그인이 사라졌어요. Chrome이 사이트 데이터를 지우는 설정(창 닫으면 삭제 · 확장 프로그램)인지 봐 주세요');
        l.push('이 화면 주소: ' + location.host + location.pathname);
        return '<p class="ff-note sb-why sb-err">' + l.map(esc).join('<br>') + '</p>';
    }
    function sbBox() {              // 피드 친구 창 맨 위: 로그인 · 아이디로 찾기
        if (!sbOn()) return '<p class="ff-h">공용 서버</p>' + (sbWhy() ? '<p class="ff-note sb-why sb-err">지난번 문제: ' + esc(sbWhy()) + '</p>' : '') + sbDiag() + '<p class="ff-note sb-why">로그인하면 아이디로 친구를 찾아 팔로우하고, 친구 · 친구 캐릭터와 디엠도 해요. 셋 중 아무거나 하나로 (방법마다 서버 계정은 따로예요)</p><div class="ff-grp">' +
            '<button type="button" class="ff-li ff-cs" data-sbin="kakao"><span class="ff-sic">' + fi('comment') + '</span><span><b>카카오로 로그인</b></span><i class="ff-chev">›</i></button>' +
            '<button type="button" class="ff-li ff-cs" id="sbEmail"><span class="ff-sic">' + fi('mail') + '</span><span><b>이메일로 로그인</b><small>메일로 온 링크나 코드로</small></span><i class="ff-chev">›</i></button>' +
            '<div id="sbMailBox"' + (sbMail ? '' : ' hidden') + '></div>' +
            '<button type="button" class="ff-li ff-cs" data-sbin="github" id="sbIn"><span class="ff-sic">' + fi('addp') + '</span><span><b>GitHub로 로그인</b></span><i class="ff-chev">›</i></button></div>';
        var accs = (sbSt && sbSt.accounts || []).filter(function (a) { return sbLk(a.ckey); }).map(function (a) { return '@' + a.handle; }).join(' · ');
        return '<p class="ff-h">공용 서버</p><div class="ff-grp"><div class="ff-li"><span><b>로그인됨</b><small>' + esc(sbErr ? '연결이 안 돼요 (' + (sbWhy() || sbErr) + ')' : accs || '계정 만드는 중…') + '</small></span><button type="button" class="ff-rm" id="sbOut">로그아웃</button></div></div>' +
            '<p class="ff-h">다른 앱과 연동</p><div class="ff-grp"><div class="ff-li"><span><b id="sbLkCode">코드 만들기</b><small>zzunsta · t · cotalk 을 다른 로그인(카카오 · 이메일 등)으로 썼으면, 코드로 한 사람으로 묶어요. 만든 코드는 30분 동안 다른 앱의 ‘다른 앱과 연동’에 넣어요.</small></span><button type="button" class="ff-rm" id="sbLkMk">만들기</button></div></div>' +
            '<div class="ff-add"><input id="sbLkIn" maxlength="12" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="다른 앱에서 만든 코드 넣기"><button type="button" class="ff-paste" id="sbLkGo">연결</button></div>' +
            '<p class="ff-h">공용 세계관 (캐릭터 · 내 유저 계정 모두)</p><div class="ff-grp" id="sbWl"><p class="ff-none">불러오는 중…</p></div>' +
            '<p class="ff-note">zzunsta 관리자가 만든 세계관 중 하나를 고르면, 그 캐릭터는 채팅 · 인스타 모두 그 세계 안의 사람처럼 말하고, 같은 세계관 캐릭터들과 관계 · 호칭을 알아요. 내 계정도 고를 수 있어요. ‘소개’ 를 눌러 공유를 켜면 같은 세계관 쓰는 사람들과 그 캐릭터들이 소개 · 나이 · 호칭을 알아요.</p>' +
            '<div class="ff-add"><input id="sbQ" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="아이디나 이름으로 찾기"><button type="button" class="ff-paste" id="sbFind">찾기</button></div><div class="ff-grp" id="sbRes" hidden></div>';
    }
    var sbWl = null, sbWlAt = 0;
    async function sbWorldsUI() {              // 내 계정마다 공용 세계관 고르기
        var box = $('#sbWl'); if (!box) return;
        if (!sbWl || Date.now() - sbWlAt > 60000) {
            try { sbWl = await sbRpc('zz_worlds', {}) || { list: [], mine: {} }; sbWlAt = Date.now(); }
            catch (e) { box = $('#sbWl'); if (box) box.innerHTML = '<p class="ff-none">못 불러왔어요. 서버 SQL 을 다시 실행해야 할 수도 있어요</p>'; return; }
        }
        box = $('#sbWl'); if (!box) return;
        var accs = (sbSt && sbSt.accounts || []).filter(function (a) { return sbLk(a.ckey) !== null; });
        if (!(sbWl.list || []).length) { box.innerHTML = '<p class="ff-none">아직 만든 세계관이 없어요 (zzunsta 관리자가 만들어요)</p>'; return; }
        if (!accs.length) { box.innerHTML = '<p class="ff-none">계정 만드는 중…</p>'; return; }
        box.innerHTML = accs.map(function (a) {
            var cur = String((sbWl.mine || {})[a.ckey] || ''), me = /^me(_|$)/.test(sbLk(a.ckey));
            return '<div class="ff-li ff-wl"><span><b>@' + esc(a.handle) + '</b><small>' + (me ? '내 유저 계정 · 넣으면 같은 세계관 캐릭터들이 댓글 자주 달아요' : esc(a.name || '캐릭터')) + '</small></span><button type="button" class="ff-rm ff-psb" data-psk="' + esc(a.ckey) + '">소개</button><select class="ff-wsel" data-wck="' + esc(a.ckey) + '"><option value="">안 씀</option>' +
                sbWl.list.map(function (w) { return '<option value="' + w.id + '"' + (String(w.id) === cur ? ' selected' : '') + '>' + esc(w.name) + '</option>'; }).join('') + '</select></div>' +
                '<div class="ff-ps" data-psbox="' + esc(a.ckey) + '" hidden></div>';
        }).join('');
        $$('[data-psk]', box).forEach(function (b) { b.onclick = function () { sbPsOpen(b.dataset.psk); }; });
        $$('[data-wck]', box).forEach(function (sel) {
            sel.onchange = async function () {
                var ck = sel.dataset.wck, v = sel.value;
                try { await sbRpc('zz_acc_world', { ck: ck, wid: v ? +v : null }); sbWl.mine = sbWl.mine || {}; if (v) sbWl.mine[ck] = +v; else delete sbWl.mine[ck]; toast(v ? '세계관을 골랐어요' : '세계관을 안 써요');
                    var pb = $$('[data-psbox]').filter(function (x) { return x.dataset.psbox === ck; })[0]; if (pb && !pb.hidden) { pb.hidden = true; sbPsOpen(ck); } }
                catch (e) { toast('못 바꿨어요. 서버 SQL 을 다시 실행해야 할 수도 있어요', 2800); sel.value = String((sbWl.mine || {})[ck] || ''); }
            };
        });
    }
    async function sbPsOpen(ck) {              // 세계관에 소개 공유 (같은 세계관 쓰는 사람 · 캐릭터들이 봄)
        var el = $$('[data-psbox]').filter(function (x) { return x.dataset.psbox === ck; })[0]; if (!el) return;
        if (!el.hidden) { el.hidden = true; return; }
        el.hidden = false; el.innerHTML = '<p class="ff-none">불러오는 중…</p>';
        var d; try { d = await sbRpc('zz_prof_get', { ck: ck }) || {}; } catch (e) { el.innerHTML = '<p class="ff-none">못 불러왔어요. 서버 SQL 을 다시 실행해야 할 수도 있어요</p>'; return; }
        var wn = ((sbWl && sbWl.list || []).filter(function (w) { return String(w.id) === String(d.world); })[0] || {}).name || '';
        el.innerHTML = '<label class="ff-ps-row"><input type="checkbox" class="ff-ps-sh"' + (d.share ? ' checked' : '') + '><span>이 소개를 같은 세계관 쓰는 사람들과 공유</span></label><p class="ff-ps-st"></p>' +
            '<div class="ff-ps-2"><input class="ff-ps-n" maxlength="40" placeholder="이름" value="' + esc(d.name || '') + '"><input class="ff-ps-a" maxlength="20" placeholder="나이" value="' + esc(d.age || '') + '"></div>' +
            '<select class="ff-ps-o" aria-label="소속">' + ['<option value="">소속: 없음</option>'].concat((d.orgs || []).concat(d.org && (d.orgs || []).indexOf(d.org) < 0 ? [d.org] : []).map(function (o) { return '<option value="' + esc(o) + '"' + (o === d.org ? ' selected' : '') + '>소속: ' + esc(o) + '</option>'; })).join('') + '</select>' +
            ((d.orgs || []).length ? '' : '<p class="ff-ps-st">' + (d.world ? '이 세계관에는 아직 소속이 없어요 (관리자가 zzunsta 에서 만들어요)' : '세계관을 고르면 소속을 고를 수 있어요') + '</p>') +
            '<textarea class="ff-ps-p" rows="3" maxlength="1500" placeholder="소개: 직업 · 성격 · 말투 · 이 세계에서의 위치 (다른 사람에게 보여요)">' + esc(d.prof || '') + '</textarea>' +
            '<textarea class="ff-ps-c" rows="2" maxlength="800" placeholder="호칭: 한 줄에 하나씩  @아이디 : 오빠">' + esc(d.calls || '') + '</textarea>' +
            '<div class="ff-ps-act">' + (d.world ? '<button type="button" class="ff-rm ff-ps-l">이 세계관 사람들</button>' : '') + '<button type="button" class="ff-paste ff-ps-go">소개 저장</button></div><div class="ff-ps-list"></div>';
        var v = function (c) { return el.querySelector(c).value.trim(); };
        var save = async function () {
            try { await sbRpc('zz_prof_save', { ck: ck, sh: el.querySelector('.ff-ps-sh').checked, nm: v('.ff-ps-n'), ag: v('.ff-ps-a'), pr: v('.ff-ps-p'), cl: v('.ff-ps-c') }); toast(el.querySelector('.ff-ps-sh').checked ? '소개를 공유했어요' : '저장했어요 (공유 안 함)'); }
            catch (e) { toast('저장을 못 했어요. 서버 SQL 을 다시 실행해야 할 수도 있어요', 2800); }
        };
        var stat = function () {
            var on = el.querySelector('.ff-ps-sh').checked, x = el.querySelector('.ff-ps-st');
            x.className = 'ff-ps-st' + (on && !d.world ? ' warn' : on ? ' on' : '');
            x.textContent = !d.world ? '이 계정이 고른 세계관이 없어서 공유해도 아무도 못 봐요. 오른쪽에서 세계관을 먼저 골라 주세요' : on ? '\u2018' + (wn || '세계관') + '\u2019 사람들에게 공유 중' : '\u2018' + (wn || '세계관') + '\u2019 에 공유 안 함';
        };
        stat();
        el.querySelector('.ff-ps-o').onchange = async function () {
            var o = this, v = o.value;
            try { await sbRpc('zz_prof_org', { ck: ck, og: v }); d.org = v; toast(v ? '소속: ' + v : '소속을 뺐어요'); }
            catch (e) { o.value = d.org || ''; toast('소속을 못 바꿨어요. 서버 SQL 을 다시 실행해야 할 수도 있어요', 2800); }
        };
        el.querySelector('.ff-ps-go').onclick = save; el.querySelector('.ff-ps-sh').onchange = function () { stat(); save(); };
        var l = el.querySelector('.ff-ps-l'); if (l) l.onclick = async function () {
            var out = el.querySelector('.ff-ps-list');
            try {
                var r = await sbRpc('zz_world_people', { wid: d.world }) || {}, pp = r.people || [];
                out.innerHTML = pp.length ? pp.map(function (x) { return '<div class="ff-ps-p"><b>@' + esc(x.h) + '</b> <small>' + esc([x.name, x.age ? x.age + '살' : '', x.org].filter(Boolean).join(' · ')) + '</small>' + (x.prof ? '<p>' + esc(x.prof) + '</p>' : '') + (x.calls ? '<p class="ff-ps-cl">호칭: ' + esc(String(x.calls).replace(/\n/g, ' / ')) + '</p>' : '') + '</div>'; }).join('') : '<p class="ff-none">아직 공유한 소개가 없어요</p>';
            } catch (e) { out.innerHTML = '<p class="ff-none">못 불러왔어요</p>'; }
        };
    }
    function sbBoxWire() {
        $$('[data-sbin]').forEach(function (x) { x.onclick = function () { sbLogin(x.dataset.sbin); }; });
        var em = $('#sbEmail'); if (em) { em.onclick = function () { var m = $('#sbMailBox'); m.hidden = !m.hidden; if (!m.hidden) { sbMailBox(); var i = $('#sbEm'); if (i) i.focus(); } }; if (sbMail) sbMailBox(); }
        var o = $('#sbOut'); if (o) o.onclick = function () { confirmBox('공용 서버에서 로그아웃할까요? 서버 친구 게시물이 안 보여요. (내 게시물은 서버에 그대로 있어요)', '로그아웃', true).then(function (ok) { if (!ok) return; sbSave(null); sbWhy('로그아웃 버튼을 눌렀어요'); sbSt = null; sbData = {}; sbFr = []; sbRq = []; sbOutL = []; fdMerge(); feedFriends(true); if (tab === 'feed') renderFeed(); }); };
        sbWorldsUI();
        var lm = $('#sbLkMk'); if (lm) lm.onclick = async function () {
            try { var c = await sbRpc('zz_link_code', {}); $('#sbLkCode').textContent = '코드: ' + c; try { navigator.clipboard.writeText(c); toast('코드를 복사했어요'); } catch (e) {} }
            catch (e) { toast('코드를 못 만들었어요. 서버 SQL 을 다시 실행해야 할 수도 있어요', 2800); }
        };
        var lg = $('#sbLkGo'); if (lg) lg.onclick = async function () {
            var v = $('#sbLkIn').value.replace(/[^0-9a-z]/gi, '').toUpperCase(); if (v.length < 8) return toast('코드 8자리를 넣어 주세요');
            lg.disabled = true;
            try { var r = await sbRpc('zz_link_use', { c: v }); toast(r && r.same ? '이미 같은 사람이에요' : '연동됐어요. 계정 · 게시물을 합쳤어요', 2600); sbSt = null; await sbLoad(true); feedFriends(true); if (tab === 'feed') renderFeed(); }
            catch (e) { lg.disabled = false; toast('코드가 맞지 않거나 시간이 지났어요 (1시간에 10번까지)', 2800); }
        };
        var f = $('#sbFind'); if (!f) return;
        var run = async function () {
            var q = $('#sbQ').value.trim().replace(/^@/, ''); if (!q) return; sbLastQ = q;
            var box = $('#sbRes'); box.hidden = false; box.innerHTML = '<p class="ff-none">찾는 중…</p>';
            var l = []; try { l = await sbRpc('zz_search', { q: q }) || []; } catch (e) { box.innerHTML = '<p class="ff-none">못 찾았어요. 잠시 뒤 다시 해 주세요</p>'; return; }
            var draw = function () {
                box.innerHTML = l.length ? l.map(function (a, i) {
                    var key = a.mine ? '' : (sbData[a.fid] && sbAlias[a.id] ? 'f.' + a.fid + '.' + sbAlias[a.id] : '');
                    var on = key && fOnK(key), pend = sbOutL.some(function (o) { return o.aid === a.id; }), req = sbRq.some(function (o) { return o.aid === a.id; });
                    var btn = a.mine ? '<span class="ff-st">나</span>' : on ? '<span class="ff-st">팔로잉</span>' : pend ? '<button type="button" class="ff-rm" data-sbx="' + i + '">요청됨</button>'
                        : req ? '<button type="button" class="ff-rm ff-rq" data-sbok="' + i + '">수락</button>' : '<button type="button" class="ff-rm ff-rq" data-sbf="' + i + '">' + (a.see ? '팔로우' : '팔로우 요청') + '</button>';
                    var av = a.photo ? '<img class="fd-av sm" data-fenc="' + esc(a.fid + '|sb:' + a.photo) + '" alt="">' : '<span class="fd-av me sm">' + esc(String(a.name || a.handle).slice(0, 1).toUpperCase()) + '</span>';
                    return '<div class="ff-row"' + (key ? ' data-sbp="' + esc(key) + '"' : '') + '>' + av + '<span class="ff-t"><b>' + esc(a.handle) + '</b><small>' + esc(a.name || '') + '</small></span>' + btn + '</div>';
                }).join('') : '<p class="ff-none">그런 아이디가 없어요</p>';
                encLoad(box);
            };
            draw();
            box.onclick = async function (e) {
                var x = e.target.closest('[data-sbf],[data-sbx],[data-sbok]');
                if (x) { x.disabled = true; var a = l[+(x.dataset.sbf || x.dataset.sbx || x.dataset.sbok)];
                    if (x.dataset.sbf) await sbFollow(a.id); else if (x.dataset.sbx) await sbUnfollow([a.id]); else await sbAnswer(a.id, true);
                    draw(); return; }
                var r = e.target.closest('[data-sbp]'); if (r) { $('#sheet').hidden = true; feedGo({ p: 'prof', who: r.dataset.sbp }); }
            };
        };
        f.onclick = run; $('#sbQ').onkeydown = function (e) { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); run(); } };
        if (sbLastQ) { $('#sbQ').value = sbLastQ; run(); }        // 팔로우한 뒤 창이 새로 그려져도 찾던 결과 그대로
    }
    var sbLastQ = '';
    function sbHandleNorm(v) { return String(v || '').trim().replace(/^@/, '').toLowerCase().replace(/\s+/g, ''); }
    async function sbHandleFree(h, k) {        // 공용 서버 안에서 아이디는 한 사람(계정)만
        if (myKeys().some(function (k2) { return k2 !== k && sbHandleNorm(fHandle(k2)) === h; })) return 'mine';
        if (!sbOn()) return '';
        var l = await sbRpc('zz_search', { q: h }) || [];
        return l.some(function (a) { return a.handle === h && !(a.mine && sbLk(a.ckey) === shareKey(k)); }) ? 'taken' : '';
    }
    function sbKeys() { return myKeys(); }
    function sbMe() { return 'me'; }
    function sbCfg() { var c = C('feed_sb'); return c && typeof c === 'object' ? c : {}; }
    function sbPhoto(k) { return FP(k).photo || (k === 'ai' ? (cfg && cfg.ai_photo) || '' : ''); }
    function sbMyFeed() { return store.feed || []; }
    function sbTomb(v) { var k = 'sb_tomb:' + Core.repo(); if (v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} return v; } try { return JSON.parse(localStorage.getItem(k) || '{}') || {}; } catch (e) { return {}; } }
    function sbActs() { return store.feed_acts || []; }
    // ---------------------------------------------------------------- 디엠 (공용 서버) : 내 계정 ↔ 다른 사람 계정 (유저 · 캐릭터 상관없이)
    //   내 유저 계정 디엠은 내가 쓰고, 내 캐릭터 계정 디엠은 캐릭터(ai.py)가 답함. 내 계정끼리는 채팅 탭이 있으니 여기 안 보임
    var dmLocal = [], dmBusy = false, dmDraft = {};
    function dmStoreGet(n) { try { return JSON.parse(localStorage.getItem(n + ':' + Core.repo()) || '{}') || {}; } catch (e) { return {}; } }
    function dmStoreSet(n, v) { try { localStorage.setItem(n + ':' + Core.repo(), JSON.stringify(v)); } catch (e) {} }
    function dmSeenAt(k) { return dmStoreGet('dm_seen')[k] || ''; }
    function dmMarkSeen(k, at) {
        var m = dmStoreGet('dm_seen'); if (at && at > (m[k] || '')) { m[k] = at; dmStoreSet('dm_seen', m); }
        var rd = (sbSt && sbSt.dm_reads) || {}, pr = k.split(':');     // 서버에도 읽음 표시 → zzunsta · 다른 기기에서도 읽은 걸로
        if (!at || tms(rd[k]) >= tms(at) || dmReadSent[k] === at || !sbOn()) return;
        dmReadSent[k] = at;
        sbRpc('zz_act', { acts: [{ t: 'dm_read', me: pr[0], to: pr[1], at: at }] }).then(function () { if (sbSt) { sbSt.dm_reads = sbSt.dm_reads || {}; sbSt.dm_reads[k] = at; } }).catch(function () { delete dmReadSent[k]; });
    }
    var dmReadSent = {};
    function dmMine() { var m = {}; ((sbSt || {}).accounts || []).forEach(function (a) { var lk = sbLk(a.ckey); if (lk) m[a.id] = { id: a.id, lk: lk, ckey: a.ckey, handle: a.handle, name: a.name }; }); return m; }
    var dmExtra = {};             // 검색으로 고른 사람 (아직 서버 목록에 없을 수 있음)
    function dmPpl() {          // 디엠 상대: 서버 사람들 + 다른 사이트(zzunsta · t)의 내 계정 (내 캐릭터 ↔ 내 쭌스타 계정 디엠도 보이게)
        var m = Object.assign({}, dmExtra), st = sbSt || {}, SELF = 'self' + String(st.me || 'x').replace(/[^a-z0-9]/gi, '');
        (st.accounts || []).forEach(function (a) { if (!sbLk(a.ckey)) m[a.id] = Object.assign({}, a, { fid: SELF, see: true, seesme: true, own: 1 }); });
        (st.people || []).forEach(function (p) { m[p.id] = p; });
        return m;
    }
    function dmPk(p) { return p && sbAlias[p.id] ? 'f.' + p.fid + '.' + sbAlias[p.id] : ''; }
    function dmMeAcc() { var ck = sbCk(dmMeLk()), a = ((sbSt || {}).accounts || []).filter(function (x) { return x.ckey === ck; })[0]; return a ? a.id : ''; }
    function dmAt(d) { return String(d.created_at || ''); }
    function dmThreads() {
        var mine = dmMine(), ppl = dmPpl(), th = {}, seen = {};
        ((sbSt || {}).dms || []).forEach(function (d) { if (d.lid) seen[d.lid] = 1; });
        dmLocal = dmLocal.filter(function (d) { return !seen[d.lid]; });
        ((sbSt || {}).dms || []).concat(dmLocal).forEach(function (d) {
            if (d.grp) return;                                         // 단체방은 dmGThreads()
            var ms, ot;
            if (mine[d.to_acc] && !mine[d.from_acc]) { ms = d.to_acc; ot = d.from_acc; }
            else if (mine[d.from_acc] && !mine[d.to_acc]) { ms = d.from_acc; ot = d.to_acc; }
            else return;
            if (!ppl[ot]) return;
            var k = ms + ':' + ot, t = th[k] = th[k] || { k: k, me: ms, to: ot, lk: mine[ms].lk, my: mine[ms], p: ppl[ot], l: [] };
            t.l.push(d);
        });
        return Object.keys(th).map(function (k) {
            var t = th[k]; t.l.sort(function (a, b) { return dmAt(a) < dmAt(b) ? -1 : 1; }); t.last = t.l[t.l.length - 1];
            t.user = dmIsUser(t.lk); t.unread = t.user && t.last.from_acc === t.to && dmAt(t.last) > dmSeenAt(k) && tms(dmAt(t.last)) > tms(((sbSt && sbSt.dm_reads) || {})[k]);
            return t;
        }).sort(function (a, b) { return dmAt(a.last) < dmAt(b.last) ? 1 : -1; });
    }
    // ---- 단체 디엠방 (공용 서버 sbSt.groups): 내 유저 계정이 있으면 내가 말하고, 캐릭터만 있으면 캐릭터가 알아서
    var dmGLocal = [];
    function dmGroups() { var sv = (sbSt || {}).groups || []; return sv.concat(dmGLocal.filter(function (g) { return !sv.some(function (x) { return x.lid && x.lid === g.lid; }); })); }
    function dmGOf(id) { return dmGroups().filter(function (g) { return g.id === id || (g.lid && g.lid === id); })[0] || null; }
    function dmGName(g, me) {
        if (g.name) return g.name;
        var ppl = dmPpl(), mine = dmMine(), o = (g.members || []).filter(function (x) { return x !== me; }).map(function (x) { var a = ppl[x] || mine[x] || {}; return a.name || a.handle || ''; }).filter(Boolean);
        return o.slice(0, 3).join(', ') + (o.length > 3 ? ' 외 ' + (o.length - 3) + '명' : '') || '단체방';
    }
    function dmGThreads() {
        var mine = dmMine(), meA = dmMeAcc(), seen = {};
        ((sbSt || {}).dms || []).forEach(function (d) { if (d.lid) seen[d.lid] = 1; });
        dmLocal = dmLocal.filter(function (d) { return !seen[d.lid]; });          // 서버에 올라간 내 메시지는 임시본 지움 (두 번 보이지 않게)
        return dmGroups().map(function (g) {
            var my = (g.members || []).filter(function (x) { return mine[x]; }); if (!my.length) return null;
            var us = my.filter(function (x) { return dmIsUser(mine[x].lk); }), me = us.indexOf(meA) >= 0 ? meA : us[0] || my[0];
            var l = ((sbSt || {}).dms || []).concat(dmLocal).filter(function (d) { return d.grp && (d.grp === g.id || d.grp === g.lid); }).sort(function (a, b) { return dmAt(a) < dmAt(b) ? -1 : 1; });
            var last = l[l.length - 1] || null, k = me + ':' + g.id, user = dmIsUser(mine[me].lk);
            return { g: g, k: k, me: me, my: mine[me], l: l, last: last, at: last ? dmAt(last) : String(g.at || ''), user: user,
                unread: !!(user && last && !mine[last.from_acc] && dmAt(last) > dmSeenAt(k) && tms(dmAt(last)) > tms(((sbSt && sbSt.dm_reads) || {})[k])) };
        }).filter(Boolean);
    }
    function dmAvX(p, cls) { var m = dmMine()[p && p.id]; return m ? fAv(m.lk, cls) : dmAv(p || {}, cls); }      // 내 계정은 내 프사 (채팅 프사 · 피드 프로필)
    function dmGAv(g, me, cls) { var ppl = dmPpl(), mine = dmMine(); return '<span class="dm-gav ' + (cls || '') + '">' + (g.members || []).filter(function (x) { return x !== me; }).slice(0, 2).map(function (x) { return dmAvX(ppl[x] || mine[x] || { id: x }, 'dm-gi'); }).join('') + '</span>'; }
    function dmGMark(t) {
        if (!t.last || t.g.pend) return;
        var k = t.k, at = dmAt(t.last), m = dmStoreGet('dm_seen'); if (at > (m[k] || '')) { m[k] = at; dmStoreSet('dm_seen', m); }
        if (!t.user || tms(((sbSt && sbSt.dm_reads) || {})[k]) >= tms(at) || dmReadSent[k] === at || !sbOn()) return;
        dmReadSent[k] = at;
        sbRpc('zz_act', { acts: [{ t: 'gread', me: t.me, grp: t.g.id, at: at }] }).then(function () { if (sbSt) { sbSt.dm_reads = sbSt.dm_reads || {}; sbSt.dm_reads[k] = at; } }).catch(function () { delete dmReadSent[k]; });
    }
    async function dmGAct(a, okMsg) {
        try { var r = await sbRpc('zz_act', { acts: [a] }); if (r && r[0] && r[0].error) throw new Error('g'); if (okMsg) toast(okMsg, 1500); return true; }
        catch (e) { toast('못 했어요. 쭌스타 SQL 페이지에서 새로 복사해 Run 했는지 확인해 주세요', 3000); return false; }
    }
    function dmGPick(addTo) {          // 단체방 만들기 · 사람 초대 (여러 명 고르기)
        var mine = dmMine(), meA = addTo ? addTo.me : dmMeAcc();
        var l = dmCan().concat(dmChars().map(function (c) { return (((sbSt || {}).accounts || []).filter(function (a) { return a.id === c.id; })[0]) || c; }))
            .filter(function (p) { return p.id !== meA && !(addTo && (addTo.g.members || []).indexOf(p.id) >= 0); });
        var sel = [];
        sheet(addTo ? '사람 초대' : '단체방 만들기', '<div class="dm-pick">' + (addTo ? '' : '<div class="dm-gname"><input id="dmGName" maxlength="60" placeholder="방 이름 (비워 두면 사람 이름으로)" autocomplete="off"></div>') +
            '<div class="dm-q"><span>' + fi('search') + '</span><input id="dmQ" placeholder="검색" autocomplete="off" autocapitalize="off" spellcheck="false"></div><div id="dmPl"></div>' +
            '<div class="dm-gbar"><small id="dmGN">' + (addTo ? '초대할 사람을 골라요' : '두 명 이상 골라요') + '</small><button type="button" class="dm-pill" id="dmGGo" disabled>' + (addTo ? '초대' : '만들기') + '</button></div></div>');
        $('#sheet').classList.add('fd-sheet');
        var draw = function () {
            var q = ($('#dmQ').value || '').trim().toLowerCase().replace(/^@/, '');
            $('#dmPl').innerHTML = l.filter(function (p) { return !q || String(p.handle).toLowerCase().indexOf(q) >= 0 || String(p.name || '').toLowerCase().indexOf(q) >= 0; }).map(function (p) {
                return '<button type="button" class="dm-row' + (sel.indexOf(p.id) >= 0 ? ' on' : '') + '" data-dmg="' + esc(p.id) + '">' + dmAvX(p, 'dm-av') + '<span class="dm-rt"><b>' + esc(p.handle) + '</b><small>' + esc(p.name || '') + (mine[p.id] ? ' · 내 캐릭터' : sbAlias[p.id] && !/^me(_|$)/.test(sbAlias[p.id]) ? ' · 캐릭터' : '') + '</small></span><span class="dm-ck"></span></button>';
            }).join('') || '<p class="dm-none">고를 사람이 없어요. 디엠은 한쪽이라도 팔로우가 수락된 사이에서 보낼 수 있어요</p>';
            encLoad($('#dmPl'));
            $('#dmGN').textContent = sel.length ? sel.length + '명 골랐어요' : addTo ? '초대할 사람을 골라요' : '두 명 이상 골라요';
            $('#dmGGo').disabled = addTo ? !sel.length : sel.length < 2;
        };
        draw(); $('#dmQ').oninput = draw;
        $('#dmPl').onclick = function (e) { var x = e.target.closest('[data-dmg]'); if (!x) return; var i = sel.indexOf(x.dataset.dmg); if (i >= 0) sel.splice(i, 1); else if (sel.length < 30) sel.push(x.dataset.dmg); draw(); };
        $('#dmGGo').onclick = async function () {
            var b = this; b.disabled = true;
            if (addTo) { if (await dmGAct({ t: 'gadd', ckey: addTo.my.ckey, grp: addTo.g.id, members: sel }, '초대했어요')) { addTo.g.members = (addTo.g.members || []).concat(sel); $('#sheet').hidden = true; } else b.disabled = false; sbAt = 0; sbLoad(true); return; }
            var my = mine[meA]; if (!my) { b.disabled = false; return toast('잠시 뒤 다시 해 주세요', 1500); }
            var lid = 'g' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7), nm = ($('#dmGName').value || '').trim().slice(0, 60);
            var g = { id: lid, lid: lid, name: nm, mine: true, at: new Date().toISOString(), members: [meA].concat(sel), pend: 1 };
            dmGLocal.push(g); $('#sheet').hidden = true; feedGo({ p: 'dmg', g: lid });
            if (!(await dmGAct({ t: 'gnew', ckey: my.ckey, lid: lid, name: nm, members: sel }))) { dmGLocal = dmGLocal.filter(function (x) { return x !== g; }); feedBack(); return; }
            sbAt = 0; await sbLoad(true);
            if (sel.some(function (x) { return mine[x]; })) dmAi({});
        };
    }
    function dmGInfo(t) {
        var ppl = dmPpl(), mine = dmMine();
        sheet('단체방', '<div class="dm-pick"><div class="dm-gname"><input id="dmGRen" maxlength="60" placeholder="방 이름" value="' + esc(t.g.name || '') + '"></div>' +
            '<div class="dm-gb"><button type="button" class="dm-pill" id="dmGSave">이름 저장</button><button type="button" class="dm-pill" id="dmGAdd">' + fi('addp') + '<span>사람 초대</span></button></div>' +
            '<p class="dm-h"><b>사람 ' + (t.g.members || []).length + '</b></p>' + (t.g.members || []).map(function (x) {
                var a = ppl[x] || mine[x] || {}, pk = dmPk(a);
                return '<div class="dm-row"' + (pk ? ' data-prof="' + esc(pk) + '"' : '') + '>' + dmAvX(Object.assign({ id: x }, a), 'dm-av') + '<span class="dm-rt"><b>' + esc(a.handle || '') + '</b><small>' + esc(a.name || '') + (mine[x] ? (dmIsUser(mine[x].lk) ? ' · 나' : ' · 내 캐릭터') : '') + '</small></span></div>';
            }).join('') + '<button type="button" class="dm-pill dm-gout" id="dmGOut">@' + esc(t.my.handle || '') + ' 방에서 나가기</button></div>');
        $('#sheet').classList.add('fd-sheet');
        $('#dmGSave').onclick = async function () { var v = $('#dmGRen').value.trim().slice(0, 60); if (await dmGAct({ t: 'gname', ckey: t.my.ckey, grp: t.g.id, name: v }, '바꿨어요')) { t.g.name = v; $('#sheet').hidden = true; renderFeed(); } sbAt = 0; sbLoad(true); };
        $('#dmGAdd').onclick = function () { dmGPick(t); };
        $('#dmGOut').onclick = async function () {
            if (!(await confirmBox('이 단체방에서 나갈까요? (@' + (t.my.handle || '') + ')', '나가기', true))) return;
            if (!(await dmGAct({ t: 'gleave', ckey: t.my.ckey, grp: t.g.id }))) return;
            $('#sheet').hidden = true; if (sbSt && sbSt.groups) sbSt.groups = sbSt.groups.filter(function (x) { return x !== t.g; });
            dmGLocal = dmGLocal.filter(function (x) { return x !== t.g; }); feedBack(); sbAt = 0; sbLoad(true);
        };
    }
    async function dmGSend(t, text, image, pre) {
        var lid = (pre || 'd') + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
        var d = { id: lid, lid: lid, from_acc: t.me, to_acc: null, grp: t.g.id, text: text || (image ? '(사진 보내는 중…)' : ''), created_at: new Date().toISOString(), mine: true, pend: 1 };
        dmLocal.push(d); if (tab === 'feed') renderFeed();
        try {
            var r = await sbRpc('zz_act', { acts: [Object.assign({ t: 'gdm', ckey: t.my.ckey, grp: t.g.id, text: text || '', lid: lid, at: stamp() }, image ? { image: image } : {})] });
            if (r && r[0] && r[0].error) throw new Error('g');
            d.pend = 0;
        } catch (e) { d.pend = 0; d.fail = 1; toast('못 보냈어요. 잠시 뒤 다시 해 주세요', 2000); if (tab === 'feed') renderFeed(); return; }
        sbAt = 0; await sbLoad(true);
        var mine = dmMine(); if ((t.g.members || []).some(function (x) { return mine[x] && !dmIsUser(mine[x].lk); })) dmAi({});     // 방에 내 캐릭터가 있으면 바로 끼어들게
    }
    function dmFit(inp) {                  // 입력창 높이: 줄이 바뀔 때만 다시 잼 (글자마다 화면 전체를 다시 계산하지 않게)
        var go = $('#dmGo'); if (go) go.disabled = !inp.value.trim();
        var n = inp.value.length;
        if (n >= (inp._n || 0) && inp.scrollHeight <= inp.clientHeight + 1) { inp._n = n; return; }
        inp._n = n; inp.style.height = 'auto'; inp.style.height = Math.min(inp.scrollHeight, 120) + 'px';
    }
    function dmGRender(pg, top, box) {
        var t = dmGThreads().filter(function (x) { return x.g.id === pg.g || x.g.lid === pg.g; })[0];
        if (t) pg._t = t; else if (pg._t && !sbSt) t = pg._t;
        if (!t) { if (!sbSt) { box.innerHTML = '<div class="fd-busy"><span class="dots"><i></i><i></i><i></i></span>불러오는 중…</div>'; return; } feedPage = null; feedStack = []; renderFeed(); toast('이 단체방에 없어요', 1800); return; }
        var ppl = dmPpl(), mine = dmMine(), k = t.k;
        top.innerHTML = '<button type="button" class="fd-hb" data-back="1" aria-label="뒤로">' + fi('back') + '</button>' +
            '<span class="dm-who" id="dmGI">' + dmGAv(t.g, t.me, 'sm') + '<span><b>' + esc(dmGName(t.g, t.me)) + '</b><small>' + (t.g.members || []).length + '명' + (t.user ? '' : ' · ' + esc(t.my.handle) + ' 계정') + '</small></span></span>' +
            '<button type="button" class="fd-hb" id="dmGI2" aria-label="방 정보">' + fi('more') + '</button>';
        var h = '<div class="dm-th">', day = '';
        if (!t.l.length) h += '<div class="dm-hi">' + dmGAv(t.g, t.me, 'big') + '<b>' + esc(dmGName(t.g, t.me)) + '</b><small>' + (t.g.members || []).map(function (x) { return '@' + esc((ppl[x] || mine[x] || {}).handle || ''); }).join(' ') + '</small></div>';
        t.l.forEach(function (d, i) {
            var dd = dmAt(d).slice(0, 10); if (dd !== day) { day = dd; h += '<p class="dm-day">' + esc(fWhen(dmAt(d))) + '</p>'; }
            var me = d.from_acc === t.me, a = ppl[d.from_acc] || mine[d.from_acc] || {}, pv = t.l[i - 1], nx = t.l[i + 1], tail = !nx || nx.from_acc !== d.from_acc, head = !me && (!pv || pv.from_acc !== d.from_acc);
            var fid = d.mine ? (shareCfg().id || '') : a.fid || '';
            h += (head ? '<p class="dm-gwho">' + esc(a.name || a.handle || '') + '</p>' : '') + '<div class="dm-m ' + (me ? 'me' : 'you') + (tail ? ' tail' : '') + (d.pend ? ' pend' : '') + (d.fail ? ' fail' : '') + '">' +
                (!me ? (tail ? dmAvX(Object.assign({ id: d.from_acc }, a), 'dm-mav') : '<span class="dm-mav"></span>') : '') +
                '<span class="dm-b' + (d.image && !d.text ? (/^stk/.test(d.lid || '') ? ' dmstk' : ' dmph') : '') + '">' + (d.image ? '<img data-fenc="' + esc(fid + '|sb:' + d.image) + '" alt="">' : '') + (d.text ? esc(d.text) : '') + '</span>' +
                (tail ? '<small class="dm-t">' + (d.fail ? '못 보냄' : d.pend ? '보내는 중' : esc(dmWhen(dmAt(d)))) + '</small>' : '') + '</div>';
        });
        h += '</div>';
        if (t.user) h += '<div class="dm-bar"><label class="dm-pic" aria-label="사진 보내기">' + fi('cam') + '<input type="file" id="dmPic" accept="image/*" hidden></label><button type="button" class="dm-pic" id="dmStk" aria-label="이모티콘">' + fi('smile') + '</button><button type="button" class="dm-pic" id="dmAim" aria-label="AI로 사진 만들기">' + fi('spark') + '</button><textarea id="dmIn" rows="1" maxlength="2000" placeholder="메시지 보내기…"></textarea><button type="button" id="dmGo" aria-label="보내기">' + fi('send') + '</button></div>';
        else h += '<div class="dm-ro"><span>' + fi('spark') + '</span><p><b>' + esc(t.my.name || t.my.handle) + ' 계정이 있는 단체방이에요</b><small>캐릭터가 알아서 끼어들어요</small></p><button type="button" class="dm-pill" id="dmAsk">' + (dmBusy ? '쓰는 중…' : '지금 말하게 하기') + '</button></div>';
        var had = document.activeElement && document.activeElement.id === 'dmIn';
        var stick = dmLastK !== 'g' + k || box.scrollHeight - box.scrollTop - box.clientHeight < 120, keepY = box.scrollTop; dmLastK = 'g' + k;
        var thEl = $('.dm-th', box), keep = !!(t.user && thEl && $('#dmIn', box) && box.dataset.dmk === 'g' + k);
        if (keep) { var tmp_ = document.createElement('div'); tmp_.innerHTML = h; thEl.replaceWith(tmp_.firstChild); } else box.innerHTML = h;
        box.dataset.dmk = 'g' + k; encLoad(top); encLoad(box);
        dmGMark(t);
        if (stick) { var toEnd = function () { box.scrollTop = box.scrollHeight; }; setTimeout(toEnd, 0); $$('img', box).forEach(function (im) { if (!im.complete) im.addEventListener('load', function () { if (box.scrollHeight - box.scrollTop - box.clientHeight < 400) toEnd(); }, { once: true }); }); }
        else box.scrollTop = keepY;
        $('#dmGI').onclick = $('#dmGI2').onclick = function () { dmGInfo(t); };
        var inp = $('#dmIn');
        if (inp && !keep) {
            var fit = function () { dmFit(inp); };
            inp.value = dmDraft['g' + k] || ''; fit(); if (had) inp.focus();
            inp.oninput = function () { dmDraft['g' + k] = inp.value; fit(); };
            $('#dmGo').onclick = function () { var v = inp.value.trim(); if (!v) return; dmDraft['g' + k] = ''; inp.value = ''; fit(); dmGSend(t, v); };
            $('#dmPic').onchange = async function () { var f = this.files && this.files[0]; this.value = ''; if (!f) return; toast('사진 보내는 중…', 1500); var b = await fileB64(f); if (!b) { toast('사진을 못 읽었어요', 2000); return; } dmGSend(t, '', b); };
            $('#dmStk').onclick = function () { dmStkPick(function (b) { dmGSend(t, '', b, 'stk'); }); };
            $('#dmAim').onclick = function () { dmAiPic(function (b) { dmGSend(t, '', b); }); };
        }
        var ask = $('#dmAsk'); if (ask) ask.onclick = function () { if (!dmBusy) dmAi({}); };
    }
    function dmUnread() { return sbOn() && (dmThreads().some(function (t) { return t.unread; }) || dmGThreads().some(function (t) { return t.unread; })); }
    function dmAv(p, cls) { var k = dmPk(p); return k ? fAv(k, cls) : '<span class="fd-av me ' + (cls || '') + '">' + esc(String(p.name || p.handle || '?').slice(0, 1).toUpperCase()) + '</span>'; }
    function dmWhen(at) { var d = new Date(at), n = new Date(); if (isNaN(d)) return ''; return d.toDateString() === n.toDateString() ? (d.getHours() < 12 ? '오전 ' : '오후 ') + ((d.getHours() % 12) || 12) + ':' + String(d.getMinutes()).padStart(2, '0') : fWhen(at); }
    function dmLine(d) { return d.text ? String(d.text) : d.image ? '사진' : ''; }
    var dmLastK = '';
    function dmRender(pg, top, box) {
        if (!sbOn()) {
            top.innerHTML = '<button type="button" class="fd-hb" data-back="1" aria-label="뒤로">' + fi('back') + '</button><b class="fd-title">메시지</b><span class="fd-hb"></span>';
            box.innerHTML = '<div class="fd-empty"><span class="fd-empty-ic">' + fi('send') + '</span><b>공용 서버에 로그인해 주세요</b><small>디엠은 공용 서버로 주고받아요.<br>위 사람 모양 버튼 → 공용 서버 → GitHub로 로그인</small><button type="button" class="dm-pill" data-ffopen="1">' + fi('addp') + '<span>공용 서버 열기</span></button></div>';
            return;
        }
        var all = dmThreads();
        if (pg.p === 'dm') {
            top.innerHTML = '<button type="button" class="fd-hb" data-back="1" aria-label="뒤로">' + fi('back') + '</button><b class="fd-title">메시지</b>' +
                '<button type="button" class="fd-hb" id="dmNew" aria-label="새 메시지">' + fi('edit') + '</button>';
            var row = function (t) {
                var mineLast = t.last.from_acc === t.me;
                return '<button type="button" class="dm-row' + (t.unread ? ' new' : '') + '" data-dmth="' + esc(t.me + ':' + t.to) + '">' + dmAv(t.p, 'dm-av') +
                    '<span class="dm-rt"><b>' + esc(t.p.name || t.p.handle) + '</b><small>' + (t.user ? '' : '<em>' + esc(t.my.handle) + '</em> · ') + esc((mineLast ? '나: ' : '') + clipS(dmLine(t.last), 40)) + ' · ' + esc(dmWhen(dmAt(t.last))) + '</small></span>' +
                    (t.unread ? '<i class="dm-dot"></i>' : '<span class="dm-go">' + fi('chev') + '</span>') + '</button>';
            };
            var grow = function (t) {
                var lt = t.last, mine = dmMine(), ppl = dmPpl(), wa = lt ? (mine[lt.from_acc] ? (lt.from_acc === t.me ? '나' : mine[lt.from_acc].name || mine[lt.from_acc].handle) : ((ppl[lt.from_acc] || {}).name || (ppl[lt.from_acc] || {}).handle || '')) : '';
                return '<button type="button" class="dm-row' + (t.unread ? ' new' : '') + '" data-dmgr="' + esc(t.g.id) + '">' + dmGAv(t.g, t.me, 'dm-av') +
                    '<span class="dm-rt"><b>' + esc(dmGName(t.g, t.me)) + ' <span class="dm-gc">' + (t.g.members || []).length + '</span></b><small>' + (t.user ? '' : '<em>' + esc(t.my.handle) + '</em> · ') + (lt ? esc(wa + ': ' + clipS(dmLine(lt), 36)) + ' · ' + esc(dmWhen(dmAt(lt))) : '단체방을 만들었어요') + '</small></span>' +
                    (t.unread ? '<i class="dm-dot"></i>' : '<span class="dm-go">' + fi('chev') + '</span>') + '</button>';
            };
            all.forEach(function (t) { t.at = dmAt(t.last); });
            all = all.concat(dmGThreads()).sort(function (a, b) { return a.at < b.at ? 1 : -1; });
            row = (function (one) { return function (t) { return t.g ? grow(t) : one(t); }; })(row);
            var us = all.filter(function (t) { return t.user; }), cs = all.filter(function (t) { return !t.user; });
            var html = '<div class="dm-list">' +
                '<p class="dm-h"><b>내 메시지</b></p>' + (us.length ? us.map(row).join('') : '<p class="dm-none">아직 없어요. 오른쪽 위 연필로 친구에게 보내 보세요</p>') +
                '<p class="dm-h"><b>캐릭터 메시지</b><small>캐릭터 계정으로 온 디엠은 캐릭터가 답해요</small></p>' +
                '<button type="button" class="dm-row dm-start" id="dmStart"><span class="dm-sic">' + fi('spark') + '</span><span class="dm-rt"><b>캐릭터가 먼저 말 걸기</b><small>친구나 친구의 캐릭터에게 내 캐릭터가 디엠을 보내요</small></span><span class="dm-go">' + fi('chev') + '</span></button>' +
                cs.map(row).join('') + (dmBusy ? '<div class="fd-busy"><span class="dots"><i></i><i></i><i></i></span>캐릭터가 디엠 쓰는 중…</div>' : '') + '</div>';
            box.innerHTML = html;
            encLoad(box);
            $('#dmNew').onclick = function () {
                dmPick('새 메시지', function (p) { var me = dmMeAcc(); if (!me) return toast('잠시 뒤 다시 해 주세요', 1500); $('#sheet').hidden = true; feedGo({ p: 'dmt', me: me, to: p.id }); },
                    '<button type="button" class="dm-row dm-start" id="dmGNew"><span class="dm-sic">' + fi('users') + '</span><span class="dm-rt"><b>단체방 만들기</b><small>여러 명 (내 캐릭터 · 친구 캐릭터도) 한 방에서</small></span><span class="dm-go">' + fi('chev') + '</span></button>');
                $('#dmGNew').onclick = function () { dmGPick(); };
            };
            $('#dmStart').onclick = dmStartBox;
            return;
        }
        var k = pg.me + ':' + pg.to, mine = dmMine(), ppl = dmPpl(), p = ppl[pg.to], my = mine[pg.me];
        if (p && my) { pg._p = p; pg._my = my; }               // 서버를 다시 받는 중 잠깐 비어도 튕기지 않게: 처음 연 상대를 기억
        else if (pg._p && pg._my) { p = pg._p; my = pg._my; }
        else if (!sbSt) { top.innerHTML = '<button type="button" class="fd-hb" data-back="1" aria-label="뒤로">' + fi('back') + '</button><b class="fd-title">메시지</b><span class="fd-hb"></span>'; box.innerHTML = '<div class="fd-busy"><span class="dots"><i></i><i></i><i></i></span>불러오는 중…</div>'; return; }
        else { feedPage = null; feedStack = []; renderFeed(); toast('이 대화를 열 수 없어요', 1800); return; }
        var t = all.filter(function (x) { return x.k === k; })[0] || { l: [], user: dmIsUser(my.lk) };
        var pk = dmPk(p);
        top.innerHTML = '<button type="button" class="fd-hb" data-back="1" aria-label="뒤로">' + fi('back') + '</button>' +
            '<span class="dm-who"' + (pk ? ' data-prof="' + esc(pk) + '"' : '') + '>' + dmAv(p, 'xs') + '<span><b>' + esc(p.name || p.handle) + '</b><small>@' + esc(p.handle) + (t.user ? '' : ' · ' + esc(my.handle) + ' 계정') + '</small></span></span><span class="fd-hb"></span>';
        var h = '<div class="dm-th">', day = '';
        if (!t.l.length) h += '<div class="dm-hi">' + dmAv(p, 'huge') + '<b>' + esc(p.name || p.handle) + '</b><small>@' + esc(p.handle) + '</small>' + (pk ? '<button type="button" class="dm-pill" data-prof="' + esc(pk) + '">프로필 보기</button>' : '') + '</div>';
        t.l.forEach(function (d, i) {
            var dd = dmAt(d).slice(0, 10); if (dd !== day) { day = dd; h += '<p class="dm-day">' + esc(fWhen(dmAt(d))) + '</p>'; }
            var me = d.from_acc === pg.me, nx = t.l[i + 1], tail = !nx || nx.from_acc !== d.from_acc;
            h += '<div class="dm-m ' + (me ? 'me' : 'you') + (tail ? ' tail' : '') + (d.pend ? ' pend' : '') + (d.fail ? ' fail' : '') + '">' +
                (!me ? (tail ? dmAv(p, 'dm-mav') : '<span class="dm-mav"></span>') : '') +
                '<span class="dm-b' + (d.image && !d.text ? (/^stk/.test(d.lid || '') ? ' dmstk' : ' dmph') : '') + '">' + (d.image ? '<img data-fenc="' + esc((d.mine ? (shareCfg().id || '') : p.fid) + '|sb:' + d.image) + '" alt="">' : '') + (d.text ? esc(d.text) : '') + '</span>' +
                (tail ? '<small class="dm-t">' + (d.fail ? '못 보냄' : d.pend ? '보내는 중' : esc(dmWhen(dmAt(d)))) + '</small>' : '') + '</div>';
        });
        h += '</div>';
        if (t.user) h += '<div class="dm-bar"><label class="dm-pic" aria-label="사진 보내기">' + fi('cam') + '<input type="file" id="dmPic" accept="image/*" hidden></label><button type="button" class="dm-pic" id="dmStk" aria-label="이모티콘">' + fi('smile') + '</button><button type="button" class="dm-pic" id="dmAim" aria-label="AI로 사진 만들기">' + fi('spark') + '</button><textarea id="dmIn" rows="1" maxlength="2000" placeholder="메시지 보내기…"></textarea><button type="button" id="dmGo" aria-label="보내기">' + fi('send') + '</button></div>';
        else h += '<div class="dm-ro"><span>' + fi('spark') + '</span><p><b>' + esc(my.name || my.handle) + ' 계정의 디엠이에요</b><small>캐릭터가 알아서 답해요. 지금 답하게 하려면 옆 버튼</small></p><button type="button" class="dm-pill" id="dmAsk">' + (dmBusy ? '쓰는 중…' : '지금 답장하게 하기') + '</button></div>';
        var had = document.activeElement && document.activeElement.id === 'dmIn';
        var stick = dmLastK !== k || box.scrollHeight - box.scrollTop - box.clientHeight < 120, keepY = box.scrollTop; dmLastK = k;
        var thEl = $('.dm-th', box), keep = !!(t.user && thEl && $('#dmIn', box) && box.dataset.dmk === k);
        if (keep) { var tmp_ = document.createElement('div'); tmp_.innerHTML = h; thEl.replaceWith(tmp_.firstChild); } else box.innerHTML = h;
        box.dataset.dmk = k; encLoad(top); encLoad(box);
        if (t.last) dmMarkSeen(k, dmAt(t.last));
        if (stick) { var toEnd = function () { box.scrollTop = box.scrollHeight; }; setTimeout(toEnd, 0);      // 처음 열 때 · 맨 아래 보고 있을 때만 아래로 (위로 올려 보는 중이면 그대로)
            $$('img', box).forEach(function (im) { if (!im.complete) im.addEventListener('load', function () { if (box.scrollHeight - box.scrollTop - box.clientHeight < 400) toEnd(); }, { once: true }); }); }
        else box.scrollTop = keepY;
        var inp = $('#dmIn');
        if (inp && !keep) {
            var fit = function () { dmFit(inp); };
            inp.value = dmDraft[k] || ''; fit(); if (had) inp.focus();
            inp.oninput = function () { dmDraft[k] = inp.value; fit(); };     // 엔터는 줄바꿈, 보내기는 버튼으로만
            $('#dmGo').onclick = function () { var v = inp.value.trim(); if (!v) return; dmDraft[k] = ''; inp.value = ''; fit(); dmSend(pg.me, pg.to, v); };
            $('#dmPic').onchange = async function () {            // 사진 보내기 (JPEG 로 줄여서 공용 서버에)
                var f = this.files && this.files[0]; this.value = ''; if (!f) return;
                toast('사진 보내는 중…', 1500);
                var b = await fileB64(f); if (!b) { toast('사진을 못 읽었어요', 2000); return; }
                dmSend(pg.me, pg.to, '', b);
            };
            $('#dmStk').onclick = function () { dmStkPick(function (b) { dmSend(pg.me, pg.to, '', b, 'stk'); }); };
            $('#dmAim').onclick = function () { dmAiPic(function (b) { dmSend(pg.me, pg.to, '', b); }); };
        }
        var ask = $('#dmAsk'); if (ask) ask.onclick = function () { if (!dmBusy) dmAi({}); };
    }
    // 디엠 이모티콘: 내가 올린 이모티콘 → 투명 PNG (카톡 이모티콘 크기로 보이게 lid 를 stk 로 시작) (친구 · 다른 앱에서도 보이게 공용 서버에 사진으로 올림)
    async function stkB64(u) {
        try {
            var bl = await (await fetch(u)).blob(), bm = await createImageBitmap(bl), sc = Math.min(1, 240 / Math.max(bm.width, bm.height));
            var cv = document.createElement('canvas'); cv.width = Math.max(2, Math.round(bm.width * sc)); cv.height = Math.max(2, Math.round(bm.height * sc));
            cv.getContext('2d').drawImage(bm, 0, 0, cv.width, cv.height);
            var b = await new Promise(function (ok) { cv.toBlob(ok, 'image/png'); });
            return b ? Core.b64(new Uint8Array(await b.arrayBuffer())) : '';
        } catch (e) { return ''; }
    }
    function dmAiPic(send) {          // 디엠 · 단체방에 AI 사진: 채팅의 'AI로 사진 만들기' 그대로 → 다 되면 공용 서버에 사진으로
        aiPhotoBox(sheet('AI로 사진 만들기', '<div id="aimBox"></div>'), async function (path, url) {
            $('#sheet').hidden = true;
            toast('사진 보내는 중…', 1500);
            var b = '';
            try { var u = url || await Core.imageURL(path); b = await fileB64(await (await fetch(u)).blob()); } catch (e) {}
            if (!b) return toast('사진을 못 보냈어요', 2000);
            send(b);
        });
    }
    function dmStkPick(send) {
        if (!window.Stk || !Stk.list) return toast('이모티콘을 못 불러왔어요', 1800);
        sheet('이모티콘', '<div class="stk-grid dm-stk" id="dmStkG"><p class="stk-empty">불러오는 중…</p></div>');
        $('#sheet').classList.add('fd-sheet');
        Stk.ready().then(function () {
            var l = Stk.list(), g = $('#dmStkG'); if (!g) return;
            if (!l.length) { g.innerHTML = '<p class="stk-empty">아직 이모티콘이 없어요.<br>설정 → 이모티콘에서 올려 주세요</p>'; return; }
            g.innerHTML = l.map(function (x, i) { return '<button type="button" class="stk-cell" data-i="' + i + '"><img alt=""><span>' + esc(x.name) + '</span></button>'; }).join('');
            $$('.stk-cell', g).forEach(function (b) { Stk.url(l[+b.dataset.i]).then(function (u) { if (u) $('img', b).src = u; }).catch(function () {}); });
            g.onclick = async function (e) {
                var b = e.target.closest('.stk-cell'); if (!b) return;
                var src = $('img', b).src; if (!src) return toast('잠깐만요, 아직 불러오는 중이에요', 1500);
                $('#sheet').hidden = true;
                var v = await stkB64(src); if (!v) return toast('이모티콘을 못 보냈어요', 2000);
                send(v);
            };
        });
    }
    async function fileB64(f) {      // 고른 사진 → 1MB 아래 JPEG base64
        try {
            var bm = await createImageBitmap(f), sc = Math.min(1, 1440 / Math.max(bm.width, bm.height));
            var cv = document.createElement('canvas'); cv.width = Math.round(bm.width * sc); cv.height = Math.round(bm.height * sc);
            cv.getContext('2d').drawImage(bm, 0, 0, cv.width, cv.height);
            for (var q = .86; q > .3; q -= .12) {
                var bl = await new Promise(function (ok) { cv.toBlob(ok, 'image/jpeg', q); });
                if (bl && bl.size <= 1000000) return Core.b64(new Uint8Array(await bl.arrayBuffer()));
            }
        } catch (e) {}
        return '';
    }
    async function dmSend(me, to, text, image, pre) {
        var my = dmMine()[me]; if (!my) return;
        var lid = (pre || 'd') + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
        var d = { id: lid, lid: lid, from_acc: me, to_acc: to, text: text || (image ? '(사진 보내는 중…)' : ''), created_at: new Date().toISOString(), mine: true, pend: 1 };
        dmLocal.push(d); if (tab === 'feed') renderFeed();
        try {
            var r = await sbRpc('zz_act', { acts: [Object.assign({ t: 'dm', ckey: my.ckey, to: to, text: text || '', lid: lid, at: stamp() }, image ? { image: image } : {})] });
            if (r && r[0] && r[0].error) throw Object.assign(new Error('dm'), { code: 'dm' });
            d.pend = 0;
        } catch (e) { d.pend = 0; d.fail = 1; toast('못 보냈어요. 잠시 뒤 다시 해 주세요', 2000); if (tab === 'feed') renderFeed(); return; }
        sbAt = 0; await sbLoad(true);
        var tm = dmMine()[to]; if (tm && !dmIsUser(tm.lk)) dmAi({});     // 내 캐릭터에게 보낸 디엠: 바로 답장 쓰게
    }
    function dmCan() {           // 디엠 보낼 수 있는 사람: 한쪽이라도 팔로우가 수락된 사이 (서버 규칙과 같음)
        return ((sbSt || {}).people || []).filter(function (p) { return p.see || p.seesme; })
            .sort(function (a, b) { return String(a.handle) < String(b.handle) ? -1 : 1; });
    }
    function dmPick(title, done, extra) {
        var l = dmCan();
        sheet(title, (extra || '') + '<div class="dm-pick"><div class="dm-q"><span>' + fi('search') + '</span><input id="dmQ" placeholder="검색" autocomplete="off" autocapitalize="off" spellcheck="false"></div><div id="dmPl"></div></div>');
        $('#sheet').classList.add('fd-sheet');
        var found = [], sq = '', sT = 0, sBusy = '', asked = {};
        var draw = function () {
            var q = ($('#dmQ').value || '').trim().toLowerCase().replace(/^@/, '');
            var m = l.filter(function (p) { return !q || String(p.handle).toLowerCase().indexOf(q) >= 0 || String(p.name || '').toLowerCase().indexOf(q) >= 0; });
            var ids = {}; m.forEach(function (p) { ids[p.id] = 1; });
            var more = q && sq === q ? found.filter(function (p) { return !p.mine && !ids[p.id]; }) : [];
            var h = m.map(function (p) {
                return '<button type="button" class="dm-row" data-dmp="' + l.indexOf(p) + '">' + dmAv(p, 'dm-av') + '<span class="dm-rt"><b>' + esc(p.handle) + '</b><small>' + esc(p.name || '') + (sbAlias[p.id] && !/^me(_|$)/.test(sbAlias[p.id]) ? ' · 캐릭터' : '') + '</small></span><span class="dm-go">' + fi('chev') + '</span></button>';
            }).join('') + more.map(function (p) {
                var ok = p.see, req = asked[p.id];
                return '<div class="dm-row" ' + (ok ? 'data-dmf="' + found.indexOf(p) + '" role="button"' : '') + '>' + dmAv(p, 'dm-av') + '<span class="dm-rt"><b>' + esc(p.handle) + '</b><small>' + esc(p.name || '') + (ok ? '' : ' · 공용 서버에서 아직 팔로우 전이에요 (친구 코드 맞팔과는 따로)') + '</small></span>' +
                    (ok ? '<span class="dm-go">' + fi('chev') + '</span>' : '<button type="button" class="ff-paste dm-fo" data-dmfo="' + found.indexOf(p) + '"' + (req ? ' disabled' : '') + '>' + (req ? '요청함' : '팔로우') + '</button>') + '</div>';
            }).join('');
            $('#dmPl').innerHTML = h || '<p class="dm-none">' + (q ? (sBusy === q ? '찾는 중…' : '@' + esc(q) + ' 를 못 찾았어요') : l.length ? '' : '아이디로 검색해서 친구를 찾아 보세요.<br>디엠은 한쪽이라도 팔로우가 수락된 사이에서 보낼 수 있어요') + '</p>';
            encLoad($('#dmPl'));
        };
        var search = function () {
            var q = ($('#dmQ').value || '').trim().toLowerCase().replace(/^@/, '');
            clearTimeout(sT); if (!q || !sbOn()) { draw(); return; }
            sBusy = q; draw();
            sT = setTimeout(async function () {
                var r = []; try { r = await sbRpc('zz_search', { q: q }) || []; } catch (e) { r = []; }
                if (($('#dmQ') || {}).value === undefined) return;
                var okF = {}; dmCan().forEach(function (x) { okF[x.fid] = 1; });
                found = r.map(function (x) { return okF[x.fid] ? Object.assign({}, x, { see: true }) : x; }); sq = q; if (sBusy === q) sBusy = ''; draw();
            }, 300);
        };
        draw(); $('#dmQ').oninput = search;
        $('#dmPl').onclick = async function (e) {
            var fo = e.target.closest('[data-dmfo]');
            if (fo) { var p = found[+fo.dataset.dmfo]; if (!p) return; fo.disabled = true; asked[p.id] = 1; await sbFollow(p.id); l = dmCan(); found = found.map(function (x) { var y = l.filter(function (z) { return z.id === x.id; })[0]; return y ? Object.assign({}, x, { see: true }) : x; }); draw(); return; }
            var x = e.target.closest('[data-dmp]'); if (x) return done(l[+x.dataset.dmp]);
            var f = e.target.closest('[data-dmf]'); if (f) { var q2 = found[+f.dataset.dmf]; if (q2) { dmExtra[q2.id] = q2; done(q2); } }
        };
    }
    function dmStartBox() {
        var chars = dmChars(); if (!chars.length) return toast('서버에 캐릭터 계정이 아직 없어요', 1800);
        var sel = chars[0];
        var extra = '<div class="dm-sb">' + (chars.length > 1 ? '<p class="dm-sl">누가 보낼까요</p><div class="dm-chips">' + chars.map(function (c, i) { return '<button type="button" class="' + (i ? '' : 'on') + '" data-dmc="' + i + '">' + esc(c.name || c.handle) + '</button>'; }).join('') + '</div>' : '') +
            '<p class="dm-sl">무슨 일로 (안 써도 돼요)</p><input id="dmWhy" maxlength="200" placeholder="예: 어제 올린 사진 보고 궁금해서" autocomplete="off"><p class="dm-sl">누구에게</p></div>';
        dmPick('캐릭터가 먼저 말 걸기', function (p) {
            var why = ($('#dmWhy') || {}).value || '';
            $('#sheet').hidden = true;
            dmAi({ to: p.id, hint: why.trim(), c: dmCharArg(sel.lk) }, sel.name || sel.handle);
        }, extra);
        var ch = $('.dm-chips'); if (ch) ch.onclick = function (e) { var x = e.target.closest('[data-dmc]'); if (!x) return; sel = chars[+x.dataset.dmc]; $$('.dm-chips button').forEach(function (b) { b.classList.toggle('on', b === x); }); };
    }
    function dmChars() { var m = dmMine(); return Object.keys(m).map(function (id) { return m[id]; }).filter(function (a) { return !dmIsUser(a.lk); }); }
    async function dmAi(inp, who) {
        if (dmBusy || !cfgReady()) return;
        dmBusy = true; if (tab === 'feed') renderFeed();
        if (inp.to) toast(josa((who || '캐릭터') + '이(가) 디엠 쓰는 중이에요'), 1800);
        var res; try { res = await Core.runAI('dm', inp); } catch (e) { res = 'error'; fail(e); }
        dmBusy = false;
        if (res !== 'success' && res !== 'error') toast('디엠을 못 보냈어요. 잠시 뒤 다시 해 주세요', 2500);
        sbAt = 0; await sbLoad(true);
    }
    function dmAfterLoad() {
        var b = $('#feedDm'); if (b) { var dt = b.querySelector('.fd-dot'), u = dmUnread(); if (u && !dt) b.insertAdjacentHTML('beforeend', '<i class="fd-dot"></i>'); else if (!u && dt) dt.remove(); }
        if (dmBusy || !cfgReady()) return;
        var lim = Date.now() - 2 * 86400000;      // 캐릭터 계정으로 온 디엠 (이틀 안) 에 아직 답이 없으면 → 캐릭터가 답하게
        var todo = dmThreads().filter(function (t) {
            if (t.user || t.last.from_acc !== t.to || Date.parse(dmAt(t.last)) < lim) return false;
            var n = 0; for (var i = t.l.length - 1; i >= 0 && t.l[i].bot; i--) n++; return n < 8;
        });
        dmGThreads().forEach(function (t) {          // 내 캐릭터가 있는 단체방에 새 말 (이틀 안) → 바로 답하게. 캐릭터끼리도 (사람 말 없이 8번 넘게 주고받으면 쉼)
            var mine = dmMine(), lt = t.last, n = 0;
            if (!lt || Date.parse(dmAt(lt)) < lim) return;
            for (var i = t.l.length - 1; i >= 0 && t.l[i].bot; i--) n++; if (n >= 8) return;
            var cs = (t.g.members || []).filter(function (x) { return mine[x] && !dmIsUser(mine[x].lk); });
            if (cs.some(function (x) { return x !== lt.from_acc; })) todo.push(t);
        });
        if (!todo.length) return;
        var key = todo.map(function (t) { return t.last.id; }).sort().join(','), m = dmStoreGet('dm_ai');
        if (m.key === key || Date.now() - (m.t || 0) < 180000) return;           // 같은 디엠에 두 번 안 돌림 · 3분에 한 번까지
        dmStoreSet('dm_ai', { key: key, t: Date.now() });
        dmAi({});
    }
    setInterval(function () { if (tab === 'feed' && feedPage && (feedPage.p === 'dmt' || feedPage.p === 'dmg') && sbOn() && !document.hidden) { sbAt = 0; sbLoad(); } }, 15000);
    function dmIsUser(lk) { return lk === 'me'; }
    function dmMeLk() { return 'me'; }
    function dmCharArg(lk) { return ''; }
    function newShareId() { return Array.from(crypto.getRandomValues(new Uint8Array(6)), function (b) { return b.toString(16).padStart(2, '0'); }).join(''); }
    function feedFriends(keep) {
        var s = shareCfg(), list = friendList();
        var rows = list.map(function (fr, i) {
            var d = fr.id && friendData[fr.id], acc = d && (d.accounts.me || d.accounts[Object.keys(d.accounts)[0]]);
            var st = d ? (fr.sb ? '공용 서버 · ' : '') + '게시물 ' + (d.posts || []).length + '개 · ' + (followsMe(fr.id) ? '맞팔로우' : '아직 나를 팔로우 안 함') : fr.err === 'key' ? '코드가 바뀌었거나 틀려요. 새 코드를 받아 주세요' : fr.err === 'off' ? '친구가 공유를 꺼 뒀어요' : fr.err === 'none' ? '아직 공유를 안 켰어요 (친구가 켜야 보여요)' : '불러오는 중…';
            var av = d && acc ? fAv('f.' + fr.id + '.' + (d.accounts.me ? 'me' : Object.keys(d.accounts)[0]), 'sm') : '<span class="fd-av me sm">?</span>';
            return '<div class="ff-row">' + av + '<span class="ff-t"><b>' + esc(acc ? acc.handle : fr.r) + '</b><small>' + esc(st) + '</small></span>' + (d && !fr.sb && !followsMe(fr.id) ? '<button type="button" class="ff-rm ff-rq" data-ffrq="' + i + '">요청</button>' : '') + '<button type="button" class="ff-rm" data-ffdel="' + i + '">삭제</button></div>';
        }).join('');
        var code = s.on && s.key ? friendCode() : '';
        var sw = function (id, on) { return '<input type="checkbox" class="ff-tg" id="' + id + '"' + (on ? ' checked' : '') + '>'; };
        var html = '<div class="ff"><div class="ff-hero"><span class="ff-hic">' + fi('addp') + '</span><b>친구와 피드 주고받기</b><p>코드를 주고받은 사람끼리만 서로의 게시물을 봐요</p></div>' +
            
            '<p class="ff-h">내 피드 공유</p><div class="ff-grp">' +
            '<label class="ff-li"><span><b>친구에게 보여 주기</b><small>내 코드를 받은 사람만 볼 수 있어요</small></span>' + sw('ffOn', s.on) + '</label>' +
            (s.on ? '<label class="ff-li"><span><b>' + esc(josa(fName('ai') + '의 계정도 같이')) + '</b><small>끄면 내 게시물만 보여요</small></span>' + sw('ffAi', s.ai !== false) + '</label>' : '') +
            (s.on ? '<label class="ff-li"><span><b>내 게시물의 친구 댓글에 답글</b><small>켜면 친구 · 친구 캐릭터가 단 댓글마다 답글, 끄면 끼어들 만할 때만</small></span>' + sw('ffPc', s.pc !== false) + '</label>' : '') +
            '<label class="ff-li"><span><b>남의 게시물에 댓글 다는 빈도</b><small>캐릭터가 친구 · 같은 세계관 사람의 새 게시물에 댓글을 얼마나 달지</small></span><select id="ffFc" class="ff-sel">' +
            [['0', '안 함'], ['1', '가끔'], ['2', '보통'], ['3', '자주']].map(function (o) { return '<option value="' + o[0] + '"' + (String(s.fc === undefined ? 2 : s.fc) === o[0] ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select></label>' + '</div>' +
            (s.on ? '<div class="ff-code"><small>내 친구 코드</small><code>' + esc(code.slice(0, 40)) + '…</code><div class="ff-btn2"><button type="button" class="pri" id="ffCopy">코드 복사</button><button type="button" id="ffShare">보내기</button></div>' +
                '<button type="button" class="ff-link" id="ffNew">코드 바꾸기</button></div>' : '') +
            '<p class="ff-h">친구 추가</p><div class="ff-add"><input id="ffIn" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="받은 코드 (FEED1.…)"><button type="button" class="ff-paste" id="ffPaste">붙여넣기</button></div>' +
            '<button type="button" class="ff-go" id="ffGo">팔로우</button>' +
            (netOut().length ? '<p class="ff-h">보낸 요청 <em>' + netOut().length + '</em></p><div class="ff-grp">' + netOut().map(function (o, i) {
                var nm = o.handle ? '@' + o.handle : o.name || o.r;
                return '<div class="ff-row"><span class="fd-av me sm">' + esc(String(nm).replace('@', '').slice(0, 1).toUpperCase()) + '</span><span class="ff-t"><b>' + esc(nm) + '</b><small>수락을 기다리는 중</small></span><button type="button" class="ff-rm" data-ffcx="' + i + '">취소</button></div>';
            }).join('') + '</div>' : '') +
            '<p class="ff-h">팔로잉 <em>' + list.length + '</em></p><div class="ff-grp" id="ffList">' + (rows || '<p class="ff-none">아직 팔로우한 친구가 없어요</p>') + '</div>' +
            '<p class="ff-note">친구 코드를 넣어 팔로우하면 친구에게 보낼 요청 링크가 나와요. 친구가 열어서 수락하면 맞팔이고, 내 알림에 떠요. 같은 기능이 있는 사이트끼리는 t · cotalk · 다른 사람 사이트 상관없이 돼요. 친구 게시물은 피드를 열 때, 열어 두면 1분마다 새로 받아요.</p></div>';
        html = html.replace('<p class="ff-h">', sbBox() + '<p class="ff-h">');
        if (keep && !$('#sheet').hidden) $('#sheetBody').innerHTML = html; else { sheet('피드 친구', html); $('#sheet').classList.add('fd-sheet'); }
        encLoad($('#sheetBody')); sbBoxWire();
        $('#ffOn').onchange = async function () {
            var on = this.checked; this.disabled = true;
            try {
                await cfgSet(function (d) {
                    var x = d.feed_share && typeof d.feed_share === 'object' ? d.feed_share : {};
                    if (!x.id) x.id = newShareId();
                    if (!x.key) x.key = Core.newKey();
                    x.on = on; d.feed_share = x;
                });
                if (on) { shareLast = ''; shareArm(true); toast('켰어요. 코드를 친구에게 보내 주세요', 2000); }
                else {
                    var s2 = shareCfg();
                    await Core.putFile(SHARE, await Core.sealWith(s2.key, new TextEncoder().encode(JSON.stringify({ v: 1, id: s2.id, off: true })))); shareLast = '';
                    toast('껐어요. 친구에게 내 게시물이 안 보여요', 2000);
                }
            } catch (e) { fail(e); }
            feedFriends(true);
        };
        var ai = $('#ffAi'); if (ai) ai.onchange = async function () {
            var v = this.checked;
            try { await cfgSet(function (d) { d.feed_share.ai = v; }); shareArm(true); } catch (e) { fail(e); }
        };
        var fcs = $('#ffFc'); if (fcs) fcs.onchange = async function () {
            var v = +this.value;
            try { await cfgSet(function (d) { d.feed_share.fc = v; }); toast(['남의 게시물엔 댓글 안 달아요 (마음 · 답글은 그대로)', '가끔 댓글 달아요', '보통으로 댓글 달아요', '자주 댓글 달아요'][v], 1800); } catch (e) { fail(e); }
        };
        var pc = $('#ffPc'); if (pc) pc.onchange = async function () {
            var v = this.checked;
            try { await cfgSet(function (d) { d.feed_share.pc = v; }); toast(v ? '친구 댓글마다 답글을 달아요' : '끼어들 만할 때만 답글을 달아요', 1800); } catch (e) { fail(e); }
        };
        var cp = $('#ffCopy'); if (cp) cp.onclick = function () { copy(friendCode()); };
        var sh = $('#ffShare'); if (sh) sh.onclick = function () {
            var t = '내 피드 친구 코드야. 피드 → 친구 → 친구 추가에 붙여 넣어 줘\n' + friendCode();
            if (navigator.share) navigator.share({ text: t }).catch(function () {}); else copy(t);
        };
        var nw = $('#ffNew'); if (nw) nw.onclick = function () {
            confirmBox('코드를 바꿀까요? 지금 친구들은 새 코드를 다시 받아야 내 게시물을 볼 수 있어요.', '바꾸기', true).then(async function (ok) {
                if (!ok) return;
                try { await cfgSet(function (d) { d.feed_share.key = Core.newKey(); d.feed_share.n = (d.feed_share.n || 0) + 1; }); shareHave = null; shareLast = ''; shareArm(true); toast('바꿨어요. 새 코드를 보내 주세요', 2000); }
                catch (e) { fail(e); }
                feedFriends(true);
            });
        };
        $('#ffPaste').onclick = function () {
            if (navigator.clipboard && navigator.clipboard.readText) navigator.clipboard.readText().then(function (v) { $('#ffIn').value = (v || '').trim(); }).catch(function () { toast('칸을 길게 눌러 붙여 넣어 주세요', 1800); });
            else toast('칸을 길게 눌러 붙여 넣어 주세요', 1800);
        };
        $('#ffGo').onclick = async function () {
            var c = codeRead($('#ffIn').value);
            if (!c) { toast('코드가 이상해요. FEED1. 로 시작하는 걸 통째로 붙여 넣어 주세요', 2500); return; }
            if (c.r.toLowerCase() === Core.repo().toLowerCase()) { toast('내 코드예요 🙂', 1500); return; }
            this.disabled = true;
            var p = await codePeek(c); c.handle = p.handle;
            try { await shareOn(); await ffFollow(c); } catch (e) { fail(e); feedFriends(true); return; }
            friendsLoad(true);
            if (p.fol) { toast('맞팔로우했어요', 1500); feedFriends(true); }
            else { try { await netSend(c, 'req'); } catch (e) {} reqOffer(c); }   // 겹치는 친구가 있으면 상대 알림에 바로 뜨고, 없으면 링크로
        };
        $$('[data-ffrq]').forEach(function (b) {
            b.onclick = function () { var fr = list[+b.dataset.ffrq], d = fr && friendData[fr.id], a = d && (d.accounts.me || d.accounts[Object.keys(d.accounts)[0]]); if (!fr) return; b.disabled = true; netSend(fr, 'req').then(function () { toast('맞팔 요청을 보냈어요', 1800); }).catch(function () { reqOffer({ r: fr.r, handle: a && a.handle }, '맞팔 요청'); }); };
        });
        $$('[data-ffcx]').forEach(function (b) {
            b.onclick = async function () { var o = netOut()[+b.dataset.ffcx]; if (!o) return; b.disabled = true; await netCancel(o.r); feedFriends(true); };
        });
        $$('[data-ffdel]').forEach(function (b) {
            b.onclick = function () { var fr = list[+b.dataset.ffdel]; if (fr) unfollow(fr.r); };
        });
    }
    function unfollow(repo) {
        confirmBox('팔로우를 취소할까요? 이 친구 게시물이 피드에서 사라져요.', '팔로우 취소', true).then(async function (ok) {
            if (!ok) return;
            if (/^sb:/.test(repo)) { feedPage = null; feedStack = []; await sbUnfollow(sbFidAids(repo.slice(3))); if (!$('#sheet').hidden && $('#ffList')) feedFriends(true); return; }
            try { await cfgSet(function (d) { d.feed_friends = (Array.isArray(d.feed_friends) ? d.feed_friends : []).filter(function (x) { return x.r !== repo; }); }); }
            catch (e) { return fail(e); }
            feedPage = null; feedStack = [];
            friendsLoad(true);
            if (!$('#sheet').hidden && $('#ffList')) feedFriends(true);
        });
    }
    function actEdit(post, fn) {
        feedSave(function (d) {
            d.feed_acts = d.feed_acts || [];
            var a = d.feed_acts.filter(function (x) { return x.f === post.fr && x.pid === post.oid; })[0];
            if (!a) { a = { f: post.fr, pid: post.oid, likes: [], comments: [] }; d.feed_acts.push(a); }
            fn(a);
            if (d.feed_acts.length > 500) d.feed_acts = d.feed_acts.slice(-500);
        }, '피드');
    }
    // 화면: 홈(스토리 줄 + 게시물) → 프로필(그리드) → 게시물 하나. 댓글은 아래에서 올라오는 창
    var feedPage = null, feedStack = [], feedBusy = false, feedPosting = false, feedTimer = null, feedNeed = false;
    var feedQ = [], feedImgs = {}, feedReply = null, feedDraft = '', feedCm = null, feedMore = {};
    function fPrivK(k) {          // 친구 계정이 비공개이고 서로 맞팔이 아님
        var p = fParse(k); if (!p) return false;
        var d = friendData[p.id], a = d && d.accounts && d.accounts[p.a]; if (!a || !a.private) return false;
        return d.sb ? !a.mutual : !followsMe(p.id);
    }
    var FI = {
        lock: '<rect x="5" y="10.5" width="14" height="10" rx="2.5"/><path d="M8 10.5V7.8a4 4 0 0 1 8 0v2.7"/>',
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
        edit: '<path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16z"/>',
        link: '<path d="M10 14a4.2 4.2 0 0 0 6 0l3-3a4.2 4.2 0 0 0-6-6l-1 1"/><path d="M14 10a4.2 4.2 0 0 0-6 0l-3 3a4.2 4.2 0 0 0 6 6l1-1"/>',
        down: '<path d="m6.5 9.5 5.5 5.5 5.5-5.5"/>',
        chev: '<path d="m9.5 5.5 6.5 6.5-6.5 6.5"/>',
        x: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
        up: '<path d="M7.2 17.5H6.8a4.3 4.3 0 0 1-.6-8.6 6 6 0 0 1 11.6 0 4.3 4.3 0 0 1-.6 8.6h-.4"/><path d="M12 11v8.5M9 13.8l3-3 3 3"/>',
        mail: '<rect x="3" y="5.5" width="18" height="13" rx="2.5"/><path d="m3.8 7 8.2 6.2L20.2 7"/>',
        smile: '<circle cx="12" cy="12" r="9"/><path d="M8.5 14.5a4.5 4.5 0 0 0 7 0M9 10h.01M15 10h.01"/>',
        users: '<circle cx="9" cy="8.5" r="3.5"/><path d="M2.5 19.5c.7-3.4 3.2-5.2 6.5-5.2s5.8 1.8 6.5 5.2"/><path d="M15.5 5.3a3.4 3.4 0 010 6.4M18 14.6c1.9.7 3.1 2.4 3.5 4.9"/>',
        addp: '<circle cx="10" cy="8.2" r="3.6"/><path d="M3.8 19.5a6.3 6.3 0 0 1 12.4 0M18.5 7.5v6M15.5 10.5h6"/>',
        refresh: '<path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3"/><path d="M19.8 4.6v4.2h-4.2"/>',
        tag: '<rect x="3.5" y="3.5" width="17" height="17" rx="3"/><circle cx="12" cy="10" r="3"/><path d="M6.8 20.4a5.6 5.6 0 0 1 10.4 0"/>'
    };
    function fi(n, cls) { return '<svg viewBox="0 0 24 24" class="fi' + (cls ? ' ' + cls : '') + '" aria-hidden="true">' + FI[n] + '</svg>'; }
    function FP(k) { var f = fParse(k); if (f) { var d = friendData[f.id]; return (d && d.accounts && d.accounts[f.a]) || {}; } return ((store.feed_prof || {})[k]) || {}; }
    function fName(k) { if (fParse(k)) return FP(k).name || FP(k).handle || '친구'; return FP(k).name || (k === 'ai' ? (C('ai_name') || 'AI') : (C('user_name') || '나')); }
    // @태그: 아는 계정(나 · 캐릭터 · 친구 · 친구의 캐릭터) 아이디면 눌러서 프로필로
    function fAllKeys() {
        var o = myKeys().slice();
        Object.keys(friendData).forEach(function (g) { Object.keys(friendData[g].accounts || {}).forEach(function (a) { o.push('f.' + g + '.' + a); }); });
        return o;
    }
    function fTagKey(h) { h = String(h || '').toLowerCase(); return fAllKeys().filter(function (k) { return String(fHandle(k)).toLowerCase() === h; })[0] || ''; }
    function fTags(h) {            // 이미 esc 된 글에서 @아이디 → 태그
        return String(h).replace(/(^|[^A-Za-z0-9._가-힣\/@&;])@([A-Za-z0-9._가-힣]{1,30})/g, function (m, pre, id) {
            for (var n = id.length; n > 0; n--) {          // '@하루랑' → 하루 + 랑 (가장 길게 맞는 아이디)
                var k = fTagKey(id.slice(0, n));
                if (k) return pre + '<b class="fd-tag" data-tagh="' + esc(k) + '">@' + id.slice(0, n) + '</b>' + id.slice(n);
            }
            return m;
        });
    }
    function tagSug(ta, where) {   // '@' 치면 계정 목록 → 누르면 '@아이디 ' 넣기
        var box = document.createElement('div'); box.className = 'tag-sug'; box.hidden = true;
        var host = where === 'after' ? ta.parentNode : ta.parentNode;
        if (where === 'after') host.parentNode.insertBefore(box, host.nextSibling); else host.parentNode.insertBefore(box, host);
        var cur = null;
        var upd = function () {
            var pos = ta.selectionStart || 0, before = ta.value.slice(0, pos), m = before.match(/(^|\s)@([A-Za-z0-9._가-힣]{0,30})$/);
            if (!m) { box.hidden = true; cur = null; return; }
            var q = m[2].toLowerCase();
            var ks = fAllKeys().filter(function (k) { return k !== 'me' && (String(fHandle(k)).toLowerCase().indexOf(q) === 0 || String(fName(k)).toLowerCase().indexOf(q) >= 0); }).slice(0, 6);
            if (!ks.length) { box.hidden = true; cur = null; return; }
            cur = { start: pos - m[2].length - 1, end: pos };
            box.innerHTML = ks.map(function (k) { return '<button type="button" data-tk="' + esc(k) + '">' + fAv(k, 'sm') + '<span><b>' + esc(fHandle(k)) + '</b><small>' + esc(fName(k)) + '</small></span></button>'; }).join('');
            box.hidden = false; encLoad(box);
        };
        box.onmousedown = function (e) { e.preventDefault(); };
        box.onclick = function (e) {
            var b = e.target.closest('[data-tk]'); if (!b || !cur) return;
            var ins = '@' + fHandle(b.dataset.tk) + ' ';
            ta.value = ta.value.slice(0, cur.start) + ins + ta.value.slice(cur.end);
            var p = cur.start + ins.length; ta.focus(); ta.setSelectionRange(p, p);
            box.hidden = true; cur = null; ta.dispatchEvent(new Event('input'));
        };
        ta.addEventListener('input', upd); ta.addEventListener('click', upd);
        ta.addEventListener('blur', function () { setTimeout(function () { box.hidden = true; }, 150); });
    }
    document.addEventListener('click', function (e) {
        var x = e.target.closest && e.target.closest('[data-tagh]'); if (!x) return;
        e.preventDefault(); e.stopPropagation();
        $('#sheet').hidden = true; feedGo({ p: 'prof', who: x.dataset.tagh });
    }, true);
    function fHandle(k) { if (fParse(k)) return FP(k).handle || 'friend'; return FP(k).handle || String(k === 'ai' ? (C('ai_name') || 'ai') : (C('user_name') || 'me')).replace(/\s+/g, '').toLowerCase(); }
    function fInit(k) { var n = String(fName(k)).trim() || '나'; return n.length >= 3 && /^[가-힣]+$/.test(n) ? n[1] : n[0]; }
    function fAv(k, cls) {          // 프로필 사진 (따로 고른 것 → 캐릭터는 채팅 프사 → 내 건 이름 글자)
        var p = FP(k).photo, fp = fParse(k);
        if (fp) return p ? '<img class="fd-av ' + (cls || '') + '" data-fenc="' + esc(fp.id + '|' + p) + '"' + (feedImgs[fp.id + '|' + p] ? ' src="' + esc(feedImgs[fp.id + '|' + p]) + '"' : '') + ' alt="">' : '<span class="fd-av me ' + (cls || '') + '">' + esc(fInit(k)) + '</span>';
        if (p) return '<img class="fd-av ' + (cls || '') + '" data-enc="' + esc(p) + '"' + (feedImgs[p] ? ' src="' + esc(feedImgs[p]) + '"' : '') + ' alt="">';
        if (k === 'ai') return '<img class="fd-av ' + (cls || '') + '" src="' + esc(avURL) + '" alt="">';
        return '<span class="fd-av me ' + (cls || '') + '">' + esc(fInit(k)) + '</span>';
    }
    function fRing(k, cls, seen) { return '<span class="fd-ring ' + (cls || '') + (seen ? ' seen' : '') + '" data-prof="' + k + '">' + fAv(k) + '</span>'; }
    function fLinks(k) {           // 한 줄에 하나: '이름 주소' 또는 '주소'
        var pr = FP(k), raw = String(pr.links || pr.link || '');
        return raw.split('\n').map(function (l) {
            l = l.trim(); if (!l) return null;
            var m = /(\S+\.[a-z]{2,}\S*)\s*$/i.exec(l); if (!m) return null;
            var url = m[1], title = l.slice(0, m.index).trim(), href = /^https?:\/\//i.test(url) ? url : 'https://' + url;
            return { title: title, url: href, short: url.replace(/^https?:\/\//i, '').replace(/\/$/, '') };
        }).filter(Boolean).slice(0, 5);
    }
    function fRecent(k) { return feedAll().some(function (p) { return p.by === k && Date.now() - new Date(p.at) < 864e5; }); }
    function fWhen(at) {
        var s = (Date.now() - new Date(at)) / 1000;
        if (s < 60) return '방금 전'; if (s < 3600) return Math.floor(s / 60) + '분 전'; if (s < 86400) return Math.floor(s / 3600) + '시간 전';
        if (s < 7 * 86400) return Math.floor(s / 86400) + '일 전';
        var d = new Date(at), y = d.getFullYear() !== new Date().getFullYear();
        return (y ? d.getFullYear() + '년 ' : '') + (d.getMonth() + 1) + '월 ' + d.getDate() + '일';
    }
    function fPost(id) { return feedAll().filter(function (p) { return p.id === id; })[0]; }
    function encLoad(root) {
        $$('[data-enc]', root).forEach(function (el) {
            var p = el.dataset.enc; if (el.getAttribute('src')) return;
            if (feedImgs[p]) { el.src = feedImgs[p]; return; }
            Core.imageURL(p).then(function (u) { if (u) { feedImgs[p] = u; $$('[data-enc="' + p + '"]').forEach(function (x) { x.src = u; }); } }).catch(function () {});
        });
        $$('[data-fenc]', root).forEach(function (el) {
            var v = el.dataset.fenc; if (el.getAttribute('src')) return;
            if (feedImgs[v]) { el.src = feedImgs[v]; return; }
            fImgLoad(v).then(function (u) { if (u) { feedImgs[v] = u; $$('[data-fenc]').forEach(function (x) { if (x.dataset.fenc === v) x.src = u; }); } }).catch(function () {});
        });
    }
    var feedYs = {}, feedLastK = '';
    function feedGo(pg) { feedStack.push(feedPage); feedPage = pg; feedYs[JSON.stringify(pg || null)] = 0; renderFeed(); $('#feedList').scrollTop = 0; }
    function feedBack() { feedPage = feedStack.length ? feedStack.pop() : null; renderFeed(); }
    function renderFeed() {
        var top = $('#feedTop'), box = $('#feedList'), pg = feedPage;
        if (pg && pg.p === 'post' && !fPost(pg.id)) { feedPage = pg = null; feedStack = []; }
        var fk = JSON.stringify(pg || null), moved = fk !== feedLastK;        // 다른 화면으로 넘어갈 때: 보던 위치 기억, 돌아오면 그 위치 (디엠에서 맨 아래로 내린 게 홈에 남지 않게)
        if (moved) { if (feedLastK && !/"p":"dmt?"/.test(feedLastK)) feedYs[feedLastK] = box.scrollTop; feedLastK = fk; }
        if (pg && pg.p === 'dmg') { if (moved) dmLastK = ''; dmGRender(pg, top, box); return; }
        if (pg && (pg.p === 'dm' || pg.p === 'dmt')) { if (moved) dmLastK = ''; dmRender(pg, top, box); if (moved && pg.p === 'dm') box.scrollTop = 0; return; }
        if (moved) { var want = feedYs[fk] || 0, tries = 0, goY = function () { if (feedLastK !== fk) return; box.scrollTop = want; if (box.scrollTop < want - 2 && tries++ < 12) setTimeout(goY, 120); };   // 사진이 늦게 떠서 길이가 모자라면 조금 기다렸다 다시
            setTimeout(goY, 0); }
        if (pg && pg.p === 'act') {
            top.innerHTML = '<button type="button" class="fd-hb" data-back="1" aria-label="뒤로">' + fi('back') + '</button><b class="fd-title">알림</b><span class="fd-hb"></span>';
            box.innerHTML = '<div class="fa">' + actHTML() + '</div>';
            var ev0 = feedEvents()[0]; if (ev0 && tms(ev0.at) > tms(actSeen())) actSeen(new Date(tms(ev0.at)).toISOString());
            encLoad(top); encLoad(box);
            return;
        }
        if (!pg) {
            top.innerHTML = '<b class="fd-logo">피드</b><button type="button" class="fd-hb fd-rf" id="feedRf" aria-label="새로고침">' + fi('refresh') + '</button><button type="button" class="fd-hb fd-actb" id="feedAct" aria-label="알림">' + fi('heart') + (actNew() ? '<i class="fd-dot"></i>' : '') + '</button><button type="button" class="fd-hb fd-actb" id="feedDm" aria-label="메시지">' + fi('send') + (dmUnread() ? '<i class="fd-dot"></i>' : '') + '</button><button type="button" class="fd-hb" id="feedFr" aria-label="피드 친구">' + fi('addp') + '</button><button type="button" class="fd-hb" id="feedAsk" aria-label="게시물 올려 달라고 하기">' + fi('spark') + '</button>' +
                '<button type="button" class="fd-hb" id="feedNew" aria-label="새 게시물">' + fi('plus') + '</button>';
            var posts = feedAll().reverse();
            var html = '<div class="fd-stories">' +
                '<button type="button" class="fd-story" data-prof="me">' + fRing('me', 'big', !fRecent('me')) + '<i class="fd-add" data-new="1">+</i><span>내 프로필</span></button>' +
                '<button type="button" class="fd-story" data-prof="ai">' + fRing('ai', 'big', !fRecent('ai')) + '<span>' + esc(fHandle('ai')) + '</span></button>' +
                friendKeys().map(function (fk) { return '<button type="button" class="fd-story" data-prof="' + esc(fk) + '">' + fRing(fk, 'big', !fRecent(fk)) + '<span>' + esc(fHandle(fk)) + '</span></button>'; }).join('') + '</div>';
            if (feedBusy) html += feedBusyLine();
            if (!posts.length) html += '<div class="fd-empty"><span class="fd-empty-ic">' + fi('cam') + '</span><b>아직 게시물이 없어요</b><small>오른쪽 위 ＋로 첫 게시물을 올려 보세요.<br>' + esc(josa(fName('ai') + '도(이도)')) + ' 하루 0~2개쯤 알아서 올려요.</small></div>';
            html += posts.map(feedPost).join('');
            box.innerHTML = html;
        } else if (pg.p === 'prof') {
            var k = pg.who, fk = fParse(k), other = k === 'ai' ? 'me' : 'ai', pr = FP(k), ptab = pg.tab || 'grid', all = feedAll(true);
            var same = function (b) { var q = fParse(b); return fk ? q && q.id === fk.id && b !== k : b === other; };
            var mine = all.filter(function (p) { return p.by === k; }).reverse();
            var tagged = all.filter(function (p) { return same(p.by); }).reverse();
            var fAll = fk ? Object.keys((friendData[fk.id] || {}).accounts || {}).map(function (a) { return 'f.' + fk.id + '.' + a; }) : [];
            if (fk) other = (fAll.filter(same)[0]) || k;      // 같이 나온 게시물: 상대가 올린 것
            top.innerHTML = '<button type="button" class="fd-hb" data-back="1" aria-label="뒤로">' + fi('back') + '</button><b class="fd-title">' + esc(fHandle(k)) + '</b>' +
                '<button type="button" class="fd-hb" data-pmenu="' + k + '" aria-label="더 보기">' + fi('more') + '</button>';
            var links = fLinks(k);
            var html2 = '<div class="fp">' +
                '<div class="fp-head">' + fRing(k, 'huge', false) +
                '<div class="fp-stats"><span><b>' + mine.length + '</b>게시물</span>' + (function () { var c = fFollow(k), m = !fParse(k) || !!fPeople(k) || !!sbAid(k); return c ? '<span' + (m ? ' data-fl="fol" data-flk="' + esc(k) + '"' : '') + '><b>' + c[0] + '</b>팔로워</span><span' + (m ? ' data-fl="ing" data-flk="' + esc(k) + '"' : '') + '><b>' + c[1] + '</b>팔로잉</span>' : ''; })() + '</div></div>' +
                '<b class="fp-name">' + esc(fName(k)) + '</b>' +
                (pr.category ? '<p class="fp-cat">' + esc(pr.category) + '</p>' : '') +
                (pr.bio ? '<p class="fp-bio">' + esc(pr.bio) + '</p>' : '') +
                (k === 'ai' || (fk && fOn(fk.id, fk.a)) ? '<p class="fp-fby"><span class="fd-lkav">' + fAv('me', 'xs') + '</span><span><b>' + esc(fHandle('me')) + '</b>님이 팔로우합니다</span></p>' : '') +
                (links.length ? '<button type="button" class="fp-link" data-links="' + k + '">' + fi('link') + '<span><b>' + esc(links[0].short) + '</b>' + (links.length > 1 ? ' 외 링크 ' + (links.length - 1) + '개' : '') + '</span></button>' : '') +
                '<div class="fp-btns">' +
                (fk ? (fOn(fk.id, fk.a) ? '<button type="button" class="on" data-unf="' + esc(k) + '">팔로잉 ' + fi('down') + '</button>'
                        : '<button type="button" class="pri" data-fon="' + esc(k) + '">' + (fk.a === 'me' && fIn(fk.id, 'me') ? '맞팔로우 하기' : '팔로우') + '</button>') + ((friendOf(fk.id) || {}).sb ? '<button type="button" data-dmto="' + esc(k) + '">메시지</button>' : '<button type="button" data-ffopen="1">친구</button>')
                    : k === 'ai' ? '<button type="button" class="on" data-follow="1">팔로잉 ' + fi('down') + '</button><button type="button" data-dm="1">메시지</button>'
                    : '<button type="button" data-edit="me">프로필 편집</button><button type="button" data-share="me">프로필 공유</button>') +
                (fk ? '' : '<button type="button" class="sq" data-edit="' + k + '" aria-label="프로필 편집">' + fi('addp') + '</button>') + '</div></div>' +
                (fk && fAll.length > 1 ? '<div class="fp-accs"><p><b>이 친구의 다른 계정</b><small>계정마다 따로 팔로우해요</small></p><div class="fp-accrow">' + fAll.filter(function (x) { return x !== k; }).map(function (x) {
                    var on = fOnK(x);
                    return '<div class="fp-acc"><span class="fp-acc-av" data-prof="' + esc(x) + '">' + fAv(x, 'acc') + '</span><b data-prof="' + esc(x) + '">' + esc(fHandle(x)) + '</b><small>' + esc(fName(x)) + '</small>' +
                        (on ? '<button type="button" class="on" data-unf="' + esc(x) + '">팔로잉</button>' : '<button type="button" class="pri" data-fon="' + esc(x) + '">팔로우</button>') + '</div>';
                }).join('') + '</div></div>' : '') +
                '<div class="fp-tabs"><button type="button" data-ptab="grid" class="' + (ptab === 'grid' ? 'on' : '') + '" aria-label="게시물">' + fi('grid') + '</button>' +
                '<button type="button" data-ptab="tag" class="' + (ptab === 'tag' ? 'on' : '') + '" aria-label="함께 나온 게시물">' + fi('tag') + '</button></div>';
            if (k === 'ai' && feedBusy) html2 += feedBusyLine();
            var list = ptab === 'tag' ? tagged : mine;
            html2 += list.length ? '<div class="fp-grid">' + list.map(feedTile).join('') + '</div>'
                : fPrivK(k) ? '<div class="fd-empty"><span class="fd-empty-ic">' + fi('lock') + '</span><b>비공개 계정이에요</b><small>서로 맞팔하면 게시물을 볼 수 있어요</small></div>' : '<div class="fd-empty"><span class="fd-empty-ic">' + fi(ptab === 'tag' ? 'tag' : 'cam') + '</span><b>' + (ptab === 'tag' ? '함께 나온 사진 없음' : '게시물 없음') + '</b>' +
                  (ptab === 'tag' ? '<small>' + esc(josa(fName(other) + '이(가)')) + ' 올린 게시물이 여기 보여요</small>' : k === 'me' ? '<small>오른쪽 아래 ＋ 또는 홈의 ＋로 올려 보세요</small>' : '') + '</div>';
            box.innerHTML = html2;
        } else {
            top.innerHTML = '<button type="button" class="fd-hb" data-back="1" aria-label="뒤로">' + fi('back') + '</button><b class="fd-title">게시물</b><span class="fd-hb"></span>';
            box.innerHTML = feedPost(fPost(pg.id));
        }
        encLoad(top); encLoad(box);
        var a = $('#feedAsk'); if (a) a.onclick = feedAsk;
        var n = $('#feedNew'); if (n) n.onclick = feedNew;
        var rfb = $('#feedRf'); if (rfb) rfb.onclick = feedRefresh;
        var acb = $('#feedAct'); if (acb) acb.onclick = function () { feedGo({ p: 'act' }); };
        var dmb = $('#feedDm'); if (dmb) dmb.onclick = function () { feedGo({ p: 'dm' }); };
        var ffb = $('#feedFr'); if (ffb) ffb.onclick = function () { feedFriends(); friendsLoad(true); };
        if (!fdInit) { fdInit = true; shareArm(); }
        friendsLoad();
        if (feedCm && !$('#sheet').hidden && $('#fcList')) feedComments(feedCm, true);
    }
    function feedBusyLine() {
        return '<div class="fd-busy"><span class="dots"><i></i><i></i><i></i></span>' + esc(josa(fName('ai') + '이(가) ' + (feedPosting ? '게시물 올리는 중…' : '보는 중…'))) + '</div>';
    }
    function feedTile(p) {
        var inner = p.fimg ? '<img data-fenc="' + esc(p.fimg) + '" alt="">' : p.img ? '<img data-enc="' + esc(p.img) + '" alt="">' : p.photo ? '<span class="ft-card">' + fi('cam') + '<em>' + esc(clipS(p.photo, 70)) + '</em></span>' : '<span class="ft-text">' + esc(clipS(p.text, 80)) + '</span>';
        return '<button type="button" class="fp-tile" data-post="' + esc(p.id) + '">' + inner + ((p.comments || []).length ? '<i>' + fi('comment') + (p.comments || []).length + '</i>' : '') + '</button>';
    }
    function clipS(s, n) { s = String(s || ''); return s.length > n ? s.slice(0, n) + '…' : s; }
    function feedPost(p) {
        var likes = p.likes || [], liked = likes.indexOf('me') >= 0, cm = p.comments || [];
        var media = p.img || p.fimg ? '<div class="fd-pic" data-like="' + esc(p.id) + '"><img ' + (p.fimg ? 'data-fenc="' + esc(p.fimg) : 'data-enc="' + esc(p.img)) + '" alt=""></div>'
            : p.photo ? '<div class="fd-card" data-like="' + esc(p.id) + '">' + fi('cam') + '<p>' + esc(p.photo) + '</p><small>사진 설명</small></div>'
            : '<div class="fd-textpost" data-like="' + esc(p.id) + '"><p>' + fTags(esc(p.text)) + '</p>' + trUI(p.text, p.tr, 'fd-tr') + '</div>';
        var lk = '';
        if (likes.length) {
            var first = likes.indexOf('me') >= 0 && likes.length > 1 ? likes.filter(function (x) { return x !== 'me'; })[0] : likes[0];
            lk = '<p class="fd-likes">' + '<span class="fd-lkav">' + likes.map(function (k) { return fAv(k, 'xs'); }).join('') + '</span>' +
                '<span><b data-prof="' + first + '">' + esc(fHandle(first)) + '</b>님' + (likes.length > 1 ? ' 외 <b>' + (likes.length - 1) + '명</b>이' : '이') + ' 좋아합니다</span></p>';
        }
        var cap = '';
        if (p.text && (p.img || p.fimg || p.photo)) {
            var long = p.text.length > 90 || (p.text.match(/\n/g) || []).length > 1, open = feedMore[p.id];
            cap = '<p class="fd-cap' + (long && !open ? ' cut' : '') + '"><b data-prof="' + p.by + '">' + esc(fHandle(p.by)) + '</b> ' + fTags(linkify(p.text)) + trUI(p.text, p.tr, 'fd-tr') + '</p>' +
                (long && !open ? '<button type="button" class="fd-moretxt" data-moretxt="' + esc(p.id) + '">더 보기</button>' : '');
        }
        var prev = cm.slice(-2).map(function (c) { return '<p class="fd-cprev"><b data-prof="' + c.by + '">' + esc(fHandle(c.by)) + '</b> ' + fTags(esc(c.text)) + trUI(c.text, c.tr, 'fd-tr') + '</p>'; }).join('');
        return '<article class="fd-post" data-pid="' + esc(p.id) + '">' +
            '<header>' + fRing(p.by, 'sm', true) + '<b data-prof="' + p.by + '">' + esc(fHandle(p.by)) + '</b><button type="button" class="fd-more" data-more="' + esc(p.id) + '" aria-label="더 보기">' + fi('more') + '</button></header>' +
            media +
            '<div class="fd-act"><button type="button" class="fd-heart' + (liked ? ' on' : '') + '" data-heart="' + esc(p.id) + '" aria-label="좋아요">' + fi('heart') + (likes.length ? '<span>' + likes.length + '</span>' : '') + '</button>' +
            '<button type="button" data-cm="' + esc(p.id) + '" aria-label="댓글">' + fi('comment') + (cm.length ? '<span>' + cm.length + '</span>' : '') + '</button>' +
            '<button type="button" data-sendp="' + esc(p.id) + '" aria-label="공유">' + fi('send') + '</button>' +
            '<button type="button" class="fd-save' + (p.saved ? ' on' : '') + '" data-save="' + esc(p.id) + '" aria-label="저장">' + fi('save') + '</button></div>' +
            lk + cap +
            (cm.length > 2 ? '<button type="button" class="fd-allc" data-cm="' + esc(p.id) + '">댓글 ' + cm.length + '개 모두 보기</button>' : '') + prev +
            '<button type="button" class="fd-addc" data-cm="' + esc(p.id) + '">' + fAv('me', 'xs') + '<span>댓글 달기…</span></button>' +
            '<p class="fd-time">' + fWhen(p.at) + '</p></article>';
    }
    // 댓글 창 (아래에서 올라옴): 댓글 · 답글 · 입력
    function cMyAid() { var k = sbMe(); return Object.keys(sbMine || {}).filter(function (id) { return sbMine[id] === k; })[0] || ''; }
    function cLikeOk(c) { return !!(sbOn() && sbCL[c.id] && cMyAid()); }
    function cLikeN(c) { var x = sbCL[c.id]; return x ? x.likes.length : 0; }
    function cLiked(c) { var x = sbCL[c.id], me = cMyAid(); return !!(x && me && x.likes.indexOf(me) >= 0); }
    function feedComments(pid, keep) {
        var p = fPost(pid); if (!p) return;
        feedCm = pid;
        var ta0 = $('#fcIn'); if (keep && ta0) feedDraft = ta0.value;
        var cm = p.comments || [], byId = {}, sameC = {}, intoC = {};
        cm = cm.filter(function (c) {            // 같은 사람(보이는 아이디)이 같은 말을 3분 안에 두 번 → 하나만
            var k = fHandle(c.by) + '\u0001' + String(c.text || '').trim(), x = sameC[k];
            if (x && Math.abs(tms(c.at) - tms(x.at)) < 180000) { intoC[c.id] = x.id; if (c.lid) intoC[c.lid] = x.id; return false; }
            sameC[k] = c; return true;
        });
        cm = cm.map(function (c) { return c.to && intoC[c.to] ? Object.assign({}, c, { to: intoC[c.to] }) : c; });
        cm.forEach(function (c) { byId[c.id] = c; });
        cm.forEach(function (c) { if (c.lid && !byId[c.lid]) byId[c.lid] = c; });      // 서버 쪽 댓글을 원래 id 로도
        cm = cm.map(function (c) { if (!c.to || byId[c.to]) return c; var t2 = sbCid[c.to]; return t2 && byId[t2] ? Object.assign({}, c, { to: t2 }) : c; });
        var root = function (c) { var n = 0; while (c.to && byId[c.to] && n++ < 50) c = byId[c.to]; return c; };      // 답글의 답글도 맨 위 댓글 밑에 (인스타처럼)
        var tops = cm.filter(function (c) { return root(c) === c; });
        var kids = function (id) { return cm.filter(function (c) { return c.id !== id && root(c).id === id; }); };
        var one = function (c, sub) {
            return '<div class="fc' + (sub ? ' sub' : '') + '" data-cid="' + esc(c.id) + '">' + fAv(c.by, 'sm') + '<div class="fc-b"><p class="fc-h"><b>' + esc(fHandle(c.by)) + '</b><span>' + fWhen(c.at) + '</span></p>' +
                '<p class="fc-t">' + (sub && c.to && byId[c.to] && byId[c.to].by !== c.by && String(c.text || '').trim().toLowerCase().indexOf('@' + String(fHandle(byId[c.to].by)).toLowerCase()) !== 0 ? '<em class="fc-at">@' + esc(fHandle(byId[c.to].by)) + '</em> ' : '') + fTags(esc(String(c.text || '').replace(/(@[\w.가-힣]+)(\s+\1)+(?![\w.가-힣])/g, '$1'))) + trUI(c.text, c.tr, 'fd-tr') + '</p><button type="button" data-rep="' + esc(c.id) + '">답글 달기</button>' + (cLikeN(c) ? '<button type="button" data-clist="' + esc(c.id) + '">마음 ' + cLikeN(c) + '개</button>' : '') + '</div>' +
                (cLikeOk(c) ? '<button type="button" class="fc-heart' + (cLiked(c) ? ' on' : '') + '" data-clike="' + esc(c.id) + '" aria-label="댓글 마음">' + fi('heart') + (cLikeN(c) ? '<small>' + cLikeN(c) + '</small>' : '') + '</button>' : '') + '</div>';
        };
        var list = [];
        if (p.text && (p.img || p.fimg || p.photo)) list.push('<div class="fc cap">' + fAv(p.by, 'sm') + '<div class="fc-b"><p class="fc-h"><b>' + esc(fHandle(p.by)) + '</b><span>' + fWhen(p.at) + '</span></p><p class="fc-t">' + fTags(esc(p.text)) + trUI(p.text, p.tr, 'fd-tr') + '</p></div></div>');
        tops.forEach(function (c) { list.push(one(c)); kids(c.id).forEach(function (k) { list.push(one(k, true)); }); });
        var busy = feedBusy && !feedPosting ? '<div class="fc typing">' + fAv('ai', 'sm') + '<span class="dots"><i></i><i></i><i></i></span></div>' : '';
        var rep = feedReply && cm.filter(function (c) { return c.id === feedReply; })[0];
        var html = '<div class="fc-list" id="fcList">' + (list.length ? list.join('') : '<p class="fc-none"><b>아직 댓글이 없습니다</b>대화를 시작하세요.</p>') + busy + '</div>' +
            (rep ? '<div class="fc-to">' + esc(fHandle(rep.by)) + '님에게 남기는 답글<button type="button" id="fcUnrep" aria-label="취소">✕</button></div>' : '') +
            '<div class="fc-in">' + fAv('me', 'sm') + '<textarea id="fcIn" rows="1" placeholder="' + esc(rep ? fHandle(rep.by) + '님에게 답글 남기기…' : fHandle(p.by) + '님에게 댓글 추가…') + '">' + esc(feedDraft) + '</textarea><button type="button" id="fcGo">게시</button></div>';
        if (!keep || $('#sheet').hidden) { sheet('댓글', html); $('#sheet').classList.add('fd-sheet'); }
        else $('#sheetBody').innerHTML = html;
        encLoad($('#sheetBody'));
        var l = $('#fcList'); l.scrollTop = l.scrollHeight;
        var ta = $('#fcIn');
        ta.oninput = function () { autoGrow(ta); feedDraft = ta.value; };
        tagSug(ta, 'before');
        // 엔터는 줄바꿈 (잘못 눌러서 올라가지 않게). 올리기는 '게시' 버튼으로만
        $('#fcGo').onclick = function () { feedComment(pid, ta.value); };
        var u = $('#fcUnrep'); if (u) u.onclick = function () { feedReply = null; feedComments(pid, true); };
        $$('[data-rep]', l).forEach(function (b) { b.onclick = function () { feedReply = b.dataset.rep; feedComments(pid, true); $('#fcIn').focus(); }; });
        $$('[data-clike]', l).forEach(function (b) { b.onclick = function () {         // 댓글 마음 (서버에 있는 댓글만)
            var x = sbCL[b.dataset.clike], me = cMyAid(); if (!x || !me) return;
            var on = x.likes.indexOf(me) >= 0;
            x.likes = on ? x.likes.filter(function (y) { return y !== me; }) : x.likes.concat([me]);
            sbDo([{ t: on ? 'cunlike' : 'clike', ckey: sbCk(shareKey(sbMe())), cid: x.sid }]);
            feedComments(pid, true);
        }; });
        $$('[data-clist]', l).forEach(function (b) { b.onclick = function () {
            var x = sbCL[b.dataset.clist]; if (!x) return;
            toast('마음: ' + x.likes.map(function (id) { var a = (sbSt && (sbSt.people || []).concat(sbSt.accounts || []).filter(function (q) { return q.id === id; })[0]) || {}; return '@' + (a.handle || '?'); }).join(', '), 2600);
        }; });
        longPress(l, '[data-cid]', function (el, x, y) {
            var c = cm.filter(function (z) { return z.id === el.dataset.cid; })[0]; if (!c) return;
            var it = [['복사', function () { copy(c.text); }]];
            if (p.fr ? c.by === 'me' : (!fParse(c.by) || (sbOn() && /^[0-9a-f-]{36}$/.test(c.id)))) it.push(['삭제', function () {
                sbDo([{ t: 'del_comment', lid: c.id }]);
                if (fParse(c.by) && !p.fr) return;           // 내 글에 친구가 단 댓글 (서버에서만 지움)
                if (p.fr) actEdit(p, function (a) { a.comments = (a.comments || []).filter(function (z) { return z.id !== c.id; }); });
                else feedSave(function (d) { (d.feed || []).forEach(function (q) { if (q.id === pid) q.comments = (q.comments || []).filter(function (z) { return z.id !== c.id && z.to !== c.id; }); }); }, '댓글');
            }]);
            menu(x, y, it);
        });
        if (!keep) setTimeout(function () { ta.focus(); }, 250);
    }
    async function feedSave(fn, label) {
        fn(store); if (tab === 'feed') renderFeed();
        try { setStore(await Core.modifyJSON(CHAT, STORE0(), function (d) { d.feed = d.feed || []; fn(d); }, label || '피드')); } catch (e) { fail(e); }
        if (tab === 'feed') renderFeed();
        shareArm();
    }
    function feedArm() {             // 마지막으로 올리거나 댓글 단 뒤 4초 조용하면 캐릭터가 한 번에 봄
        feedNeed = true; clearTimeout(feedTimer);
        feedTimer = setTimeout(function () { if (feedNeed && !feedBusy) feedRun('feed'); }, 4000);
    }
    // 앱을 다시 열었을 때: 내 게시물 · 댓글에 캐릭터가 아직 반응 안 했으면 이어서 (5분마다 도는 확인도 따로 챙김)
    function feedPend() {
        return (store && store.feed || []).some(function (p) {
            var seen = p.ai_at || '';
            return (p.by === 'me' && !seen) || (p.comments || []).some(function (c) { return c.by === 'me' && (c.at || '') > seen; });
        });
    }
    function feedTried() {          // 방금 못 했으면 20분은 다시 안 함 (계속 '보는 중'만 뜨지 않게)
        var t = ((store || {}).feed_try) || ''; return t && Date.now() - new Date(t).getTime() < 20 * 60000;
    }
    function feedResume() { if (!feedBusy && !feedNeed && cfgReady() && !feedTried() && feedPend()) feedArm(); }
    setTimeout(feedResume, 8000);
    document.addEventListener('visibilitychange', function () { if (!document.hidden) setTimeout(feedResume, 3000); });
    async function feedRun(mode) {
        if (!cfgReady()) return;
        if (feedBusy) {                // 하던 게 끝나면 이어서 (부탁이 그냥 사라지지 않게)
            if (mode !== 'feed' && feedQ.indexOf(mode) < 0) { feedQ.push(mode); toast(josa(fName('ai') + '이(가) 하던 걸 마치고 바로 할게요'), 1800); }
            return;
        }
        feedBusy = true; feedPosting = mode === 'post'; if (mode === 'feed') feedNeed = false; if (tab === 'feed') renderFeed();
        var old = store.updated_at, res;
        try { res = await Core.runAI(mode, {}); } catch (e) { res = 'error'; fail(e); }
        if (res === 'success') { try { setStore(await Core.reloadUntilChanged(CHAT, STORE0(), old)); } catch (e) {} if (store.updated_at === old) res = 'empty'; }
        if (res !== 'success' && res !== 'error') toast(mode === 'post' ? '게시물을 못 받았어요. 잠시 뒤 다시 해 주세요' : mode === 'feedprof' ? '프로필을 못 바꿨어요. 잠시 뒤 다시 해 주세요' : josa(fName('ai') + '이(가) 아직 못 봤어요. 잠시 뒤 다시 해 볼게요'), 3000);
        feedBusy = false; feedPosting = false;
        if (tab === 'feed') renderFeed();
        var nx = feedQ.shift();
        if (nx) feedRun(nx); else if (feedNeed) feedArm();
    }
    function feedAsk() {
        confirmBox(josa(fName('ai') + '에게 지금 게시물 하나 올려 달라고 할까요?'), '부탁하기').then(function (ok) { if (ok) feedRun('post'); });
    }
    function feedNew() {
        var file = null;
        sheet('새 게시물', '<div class="fd-new">' +
            '<div class="fdn-who">' + fAv('me', 'sm') + '<span><b>' + esc(fHandle('me')) + '</b><small>' + esc(fName('me')) + '</small></span></div>' +
            '<div class="fdn-capbox"><textarea id="fdCap" rows="4" maxlength="2200" placeholder="문구를 작성하세요 (@로 태그)"></textarea><small id="fdN">0 / 2200</small></div>' +
            '<div class="fdn-zone"><button type="button" class="fd-pick" id="fdPick"><span class="fdn-ic">' + fi('up') + '</span><b>사진 고르기</b><small>없어도 돼요 · 앨범에서 한 장</small></button>' +
            '<button type="button" class="fdn-x" id="fdClr" aria-label="사진 빼기" hidden>' + fi('x') + '</button></div><input type="file" id="fdFile" accept="image/*" hidden>' +
            '<button type="button" class="fdn-row" id="fdAi"><span class="fdn-ric">' + fi('spark') + '</span><span class="fdn-rt"><b>AI로 사진 만들기</b><small>어떤 사진인지 글로 쓰면 만들어 줘요</small></span><span class="fdn-chev">' + fi('chev') + '</span></button><div id="fdAim" hidden></div>' +
            '<div class="fdn-btns"><button type="button" id="fdCancel">취소</button><button type="button" class="pri fd-share" id="fdGo">공유</button></div></div>');
        $('#sheet').classList.add('fd-sheet'); encLoad($('#sheetBody'));
        var aiPath = '';
        var setPick = function (html) {
            var pk = $('#fdPick'); pk.classList.toggle('has', !!html); $('#fdClr').hidden = !html;
            pk.innerHTML = html || '<span class="fdn-ic">' + fi('up') + '</span><b>사진 고르기</b><small>없어도 돼요 · 앨범에서 한 장</small>';
            if (html) encLoad(pk);
        };
        $('#fdClr').onclick = function () { file = null; aiPath = ''; $('#fdFile').value = ''; setPick(''); };
        $('#fdCancel').onclick = function () { $('#sheet').hidden = true; };
        $('#fdCap').oninput = function () { $('#fdN').textContent = this.value.length + ' / 2200'; };
        $('#fdPick').onclick = function () { if (!$('#fdPick').classList.contains('has')) $('#fdFile').click(); };
        $('#fdAi').onclick = function () {
            var bx = $('#fdAim'); bx.hidden = !bx.hidden; if (bx.hidden) return;
            aiPhotoBox(bx, function (p, u) {
                file = null; aiPath = p; bx.hidden = true;
                setPick('<img ' + (u ? 'src="' + u + '"' : 'data-enc="' + esc(p) + '"') + ' alt="">');
            });
        };
        $('#fdCap').onfocus = function () { var ta = this; setTimeout(function () { ta.scrollIntoView({ block: 'nearest' }); }, 300); };
        tagSug($('#fdCap'), 'after');
        $('#fdFile').onchange = function () {
            file = this.files[0] || null; if (!file) return; aiPath = '';
            setPick('<img src="' + URL.createObjectURL(file) + '" alt="">');
        };
        $('#fdGo').onclick = async function () {
            var cap = $('#fdCap').value.trim(); if (!cap && !file && !aiPath) { toast('사진이나 글을 넣어 주세요'); return; }
            var b = this; b.disabled = true; b.textContent = file ? '사진 올리는 중…' : '올리는 중…';
            var post = { id: uid('p'), by: 'me', at: stamp(), text: cap.slice(0, 2200), likes: [], comments: [] };
            if (aiPath) post.img = aiPath;
            if (file) {
                try { var up = await Core.uploadImage(file, 'feed'); post.img = up.path; feedImgs[up.path] = up.url; }
                catch (e) { b.disabled = false; b.textContent = '공유'; return fail(e); }
            }
            $('#sheet').hidden = true; feedPage = null; feedStack = [];
            await feedSave(function (d) { d.feed = d.feed || []; if (!d.feed.some(function (x) { return x.id === post.id; })) d.feed.push(post); }, '게시물');
            $('#feedList').scrollTop = 0; feedArm();
        };
    }
    // 프로필 편집 (캐릭터 계정 · 내 계정 따로)
    function feedEdit(k) {
        var pr = FP(k), photo = pr.photo || '', file = null;
        var f = function (id, label, v, ph, area) {
            return '<label class="fe-row"><span>' + label + '</span>' + (area ? '<textarea id="' + id + '" rows="3" maxlength="150" placeholder="' + esc(ph) + '">' + esc(v || '') + '</textarea>'
                : '<input id="' + id + '" value="' + esc(v || '') + '" placeholder="' + esc(ph) + '" maxlength="40">') + '</label>';
        };
        sheet('프로필 편집', '<div class="fe"><div class="fe-av"><span id="feAvBox">' + fAv(k, 'huge') + '</span><button type="button" id="feAv">사진 수정</button>' +
            (photo ? '<button type="button" id="feAvClr" class="sub">기본 사진으로</button>' : '') + '<input type="file" id="feAvIn" accept="image/*" hidden></div>' +
            f('feName', '이름', pr.name, fName(k)) + f('feHandle', '사용자 이름', pr.handle, fHandle(k)) + f('feBio', '소개', pr.bio, '소개를 써 보세요', true) +
            f('feCat', '카테고리', pr.category, '예: 사진가 · 대학생 · 바리스타') +
            '<label class="fe-row fe-priv"><span><b>비공개 계정</b><small>켜면 서로 맞팔인 사람만 이 계정 글을 봐요</small></span><input type="checkbox" class="ff-tg" id="fePriv"' + (pr.private ? ' checked' : '') + '></label>' +
            '<label class="fe-row"><span>링크 (한 줄에 하나: 이름 주소)</span><textarea id="feLinks" rows="2" maxlength="400" placeholder="블로그 blog.example.com\nexample.com">' + esc(pr.links || pr.link || '') + '</textarea></label>' +
            (k === 'ai' ? '<button type="button" class="fe-ai" id="feAi">' + fi('spark') + esc(josa(fName('ai') + '이(가) 직접 꾸미기')) + '<small>이름 · 사용자 이름 · 소개를 캐릭터가 써요</small></button>' : '') +
            '<button type="button" class="fd-share" id="feSave">완료</button></div>');
        $('#sheet').classList.add('fd-sheet'); encLoad($('#sheetBody'));
        $('#feAv').onclick = function () { $('#feAvIn').click(); };
        $('#feAvIn').onchange = function () {
            file = this.files[0] || null; if (!file) return;
            $('#feAvBox').innerHTML = '<img class="fd-av huge" src="' + URL.createObjectURL(file) + '" alt="">';
        };
        var clr = $('#feAvClr'); if (clr) clr.onclick = function () { photo = ''; file = null; $('#feAvBox').innerHTML = k === 'ai' ? '<img class="fd-av huge" src="' + esc(avURL) + '" alt="">' : '<span class="fd-av me huge">' + esc(fInit(k)) + '</span>'; };
        var ai = $('#feAi'); if (ai) ai.onclick = function () { $('#sheet').hidden = true; feedRun('feedprof'); };
        $('#feSave').onclick = async function () {
            var b = this, nh = sbHandleNorm($('#feHandle').value);
            if (nh && !/^[a-z0-9._가-힣]{1,30}$/.test(nh)) return toast('사용자 이름은 영어 소문자 · 숫자 · 한글 · 점(.) · 밑줄(_)만 쓸 수 있어요', 2600);
            b.disabled = true;
            if (nh && nh !== sbHandleNorm(pr.handle)) {
                var why = ''; try { why = await sbHandleFree(nh, k); } catch (e) { b.disabled = false; return toast('아이디를 확인하지 못했어요. 잠시 뒤 다시 해 주세요', 2200); }
                if (why) { b.disabled = false; $('#feHandle').focus(); return toast(why === 'mine' ? '@' + nh + ' 는 내 다른 계정이 쓰고 있어요' : '@' + nh + ' 는 이미 다른 사람이 쓰고 있어요. 다른 아이디로 해 주세요', 2600); }
            }
            if (file) { try { var up = await Core.uploadImage(file, 'feed'); photo = up.path; feedImgs[up.path] = up.url; } catch (e) { b.disabled = false; return fail(e); } }
            var v = {
                name: $('#feName').value.trim().slice(0, 30), handle: nh.slice(0, 30), bio: $('#feBio').value.trim().slice(0, 150),
                category: $('#feCat').value.trim().slice(0, 30), links: $('#feLinks').value.trim().slice(0, 400), link: '', photo: photo, private: !!($('#fePriv') || {}).checked
            };
            $('#sheet').hidden = true;
            feedSave(function (d) { d.feed_prof = d.feed_prof || {}; d.feed_prof[k] = Object.assign({}, d.feed_prof[k] || {}, v); }, '프로필');
            toast('프로필을 바꿨어요', 1500);
            if (sbOn()) setTimeout(function () { sbLoad(true); }, 1500);      // 공용 서버 프로필도 바로
        };
    }
    function feedComment(pid, v) {
        v = String(v || '').trim(); if (!v) return;
        var c = { id: uid('c'), by: 'me', text: v.slice(0, 500), at: stamp() };
        if (feedReply) c.to = feedReply;
        feedReply = null; feedDraft = '';
        var ta1 = $('#fcIn'); if (ta1) { ta1.value = ''; ta1.style.height = ''; }      // 다시 그릴 때 옛 글이 되살아나지 않게
        var fp0 = fPost(pid);
        if (fp0 && fp0.fr) {
            actEdit(fp0, function (a) { a.comments = a.comments || []; if (!a.comments.some(function (x) { return x.id === c.id; })) a.comments.push(c); });
            if (!$('#sheet').hidden) feedComments(pid, true);
            return;
        }
        feedSave(function (d) { (d.feed || []).forEach(function (p) { if (p.id === pid) { p.comments = p.comments || []; if (!p.comments.some(function (x) { return x.id === c.id; })) p.comments.push(c); } }); }, '댓글');
        if (!$('#sheet').hidden) feedComments(pid, true);
        feedArm();
    }
    function feedLike(pid, on) {
        var fp0 = fPost(pid);
        if (!on) sbDo([fp0 && fp0.fr ? { t: 'unlike', ckey: sbCk('me'), post: fp0.oid } : { t: 'unlike', ckey: sbCk('me'), post_lid: pid }]);
        if (fp0 && fp0.fr) return actEdit(fp0, function (a) { a.likes = (a.likes || []).filter(function (k) { return k !== 'me'; }); if (on) a.likes.push('me'); });
        feedSave(function (d) {
            (d.feed || []).forEach(function (p) {
                if (p.id !== pid) return; p.likes = (p.likes || []).filter(function (k) { return k !== 'me'; });
                if (on) p.likes.push('me');
            });
        }, '마음');
    }
    var feedTap = 0;
    $('#feedTop').addEventListener('click', function (e) {
        if (e.target.closest('[data-back]')) return feedBack();
        var pf = e.target.closest('.dm-who[data-prof]'); if (pf) return feedGo({ p: 'prof', who: pf.dataset.prof });
        var m = e.target.closest('[data-pmenu]'); if (!m) return;
        var k = m.dataset.pmenu, r = m.getBoundingClientRect();
        if (fParse(k)) {
            var fr0 = friendOf(fParse(k).id);
            return menu(r.right - 190, r.bottom + 4, [['프로필 정보 복사', function () { copy(fName(k) + ' (@' + fHandle(k) + ')' + (FP(k).bio ? '\n' + FP(k).bio : '')); }],
                ['팔로우 취소', function () { if (fr0) unfollow(fr0.r); }]]);
        }
        menu(r.right - 190, r.bottom + 4, [
            k === 'ai' ? ['게시물 올려 달라고 하기', feedAsk] : ['새 게시물', feedNew],
            ['프로필 편집', function () { feedEdit(k); }],
            ['프로필 정보 복사', function () { copy(fName(k) + ' (@' + fHandle(k) + ')' + (FP(k).bio ? '\n' + FP(k).bio : '')); }]
        ]);
    });
    $('#feedList').addEventListener('click', function (e) {
        var t = e.target, x;
        if ((x = t.closest('[data-new]'))) { e.stopPropagation(); feedNew(); return; }
        if ((x = t.closest('[data-heart]'))) { var p = fPost(x.dataset.heart); if (p) feedLike(p.id, (p.likes || []).indexOf('me') < 0); return; }
        if ((x = t.closest('[data-like]'))) {                 // 사진 두 번 누르면 좋아요
            if (Date.now() - feedTap < 350) {
                feedTap = 0; var q = fPost(x.dataset.like);
                if (q && (q.likes || []).indexOf('me') < 0) feedLike(q.id, true);
                x.insertAdjacentHTML('beforeend', '<i class="fd-pop">' + fi('heart') + '</i>');
                return;
            }
            feedTap = Date.now(); return;
        }
        if ((x = t.closest('[data-cm]'))) { feedReply = null; feedComments(x.dataset.cm); return; }
        if ((x = t.closest('[data-save]'))) { var sp = fPost(x.dataset.save); if (sp && sp.fr) { actEdit(sp, function (a) { a.saved = !a.saved; }); return; } if (sp) feedSave(function (d) { (d.feed || []).forEach(function (y) { if (y.id === sp.id) y.saved = !y.saved; }); }, '저장'); return; }
        if ((x = t.closest('[data-sendp]'))) { var pp = fPost(x.dataset.sendp); if (pp) { if (navigator.share) navigator.share({ text: pp.text || pp.photo || '' }).catch(function () {}); else copy(pp.text || pp.photo || ''); } return; }
        if ((x = t.closest('[data-moretxt]'))) { feedMore[x.dataset.moretxt] = 1; renderFeed(); return; }
        if ((x = t.closest('[data-ffok]'))) { x.disabled = true; ffAccept(x.dataset.ffok); return; }
        if ((x = t.closest('[data-ffno]'))) { ffDecline(x.dataset.ffno); return; }
        if ((x = t.closest('[data-fl]'))) { fListSheet(x.dataset.flk, x.dataset.fl); return; }
        if ((x = t.closest('[data-prof]'))) { var k = x.dataset.prof; if (!feedPage || feedPage.p !== 'prof' || feedPage.who !== k) feedGo({ p: 'prof', who: k }); return; }
        if ((x = t.closest('[data-post]'))) { feedGo({ p: 'post', id: x.dataset.post }); return; }
        if ((x = t.closest('[data-edit]'))) { feedEdit(x.dataset.edit); return; }
        if ((x = t.closest('[data-ptab]'))) { if (feedPage) { feedPage.tab = x.dataset.ptab; renderFeed(); } return; }
        if ((x = t.closest('[data-links]'))) {
            sheet('링크', '<div class="fl">' + fLinks(x.dataset.links).map(function (l) {
                return '<a class="fl-row" href="' + esc(l.url) + '" target="_blank" rel="noopener"><span class="fl-ic">' + fi('link') + '</span><span><b>' + esc(l.title || l.short) + '</b>' + (l.title ? '<small>' + esc(l.short) + '</small>' : '') + '</span></a>';
            }).join('') + '</div>');
            $('#sheet').classList.add('fd-sheet', 'fd-short'); return;
        }
        if ((x = t.closest('[data-follow]'))) {
            var rr = x.getBoundingClientRect();
            menu(rr.left, rr.bottom + 4, [['친한 친구 ⭐', function () { toast(josa(fName('ai') + '은(는) 이미 제일 친한 친구예요 💚'), 1800); }], ['팔로우 취소', function () { toast('둘만의 계정이라 팔로우는 끊을 수 없어요 🥺', 2000); }]]);
            return;
        }
        if ((x = t.closest('[data-fon]'))) { accFollow(x.dataset.fon, true); return; }
        if ((x = t.closest('[data-unf]'))) {
            var uk = x.dataset.unf, uf = friendOf((fParse(uk) || {}).id), ur = x.getBoundingClientRect(); if (!uf) return;
            menu(ur.left, ur.bottom + 4, [['이 계정 팔로우 취소', function () { accFollow(uk, false); }], ['친구 끊기 (모든 계정)', function () { unfollow(uf.r); }]]);
            return;
        }
        if ((x = t.closest('[data-dmto]'))) { var aid = sbAccOf(x.dataset.dmto), me0 = dmMeAcc(); if (aid && me0) feedGo({ p: 'dmt', me: me0, to: aid }); else toast('잠시 뒤 다시 해 주세요', 1500); return; }
        if ((x = t.closest('[data-dmgr]'))) { feedGo({ p: 'dmg', g: x.dataset.dmgr }); return; }
        if ((x = t.closest('[data-dmth]'))) { var pr2 = x.dataset.dmth.split(':'); feedGo({ p: 'dmt', me: pr2[0], to: pr2[1] }); return; }
        if ((x = t.closest('[data-ffopen]'))) { feedFriends(); friendsLoad(true); return; }
        if ((x = t.closest('[data-dm]'))) { show('chat'); renderChat(); scrollBottom(); return; }
        if ((x = t.closest('[data-share]'))) { var tx = fName('me') + ' (@' + fHandle('me') + ')' + (FP('me').bio ? '\n' + FP('me').bio : ''); if (navigator.share) navigator.share({ text: tx }).catch(function () {}); else copy(tx); return; }
        if ((x = t.closest('[data-more]'))) {
            var r = x.getBoundingClientRect(), pid = x.dataset.more, post = fPost(pid); if (!post) return;
            var items = [];
            if (post.text) items.push(['글 복사', function () { copy(post.text); }]);
            if (post.fr) { if (items.length) menu(r.right - 170, r.bottom + 4, items); return; }
            if (post.by === 'me') items.push(['수정', function () {
                editBox('수정', post.text || '').then(function (v) { if (v == null) return; sbDo([{ t: 'edit', lid: pid, text: v.trim().slice(0, 2200) }]); feedSave(function (d) { (d.feed || []).forEach(function (y) { if (y.id === pid) y.text = v.trim().slice(0, 2200); }); }, '게시물'); });
            }]);
            items.push(['삭제', function () {
                confirmBox('게시물을 삭제할까요? 댓글도 같이 지워져요.', '삭제', true).then(function (ok) {
                    if (!ok) return;
                    if (feedPage && feedPage.p === 'post' && feedPage.id === pid) feedBack();
                    feedSave(function (d) { d.feed = (d.feed || []).filter(function (y) { return y.id !== pid; }); }, '게시물');
                    var tb = sbTomb(); tb[pid] = 1; sbTomb(tb); sbDo([{ t: 'del_post', lid: pid }]);
                });
            }]);
            menu(r.right - 170, r.bottom + 4, items);
        }
    });
    // ---------------------------------------------------------------- 피드 알림 (인스타 활동 화면처럼) · 새로고침 (버튼 · 당겨서)
    var feedRefreshing = false;
    var actSeenMem = '', fbMem = {};
    function actSeen(v) {
        var k = 'fd_act_seen:' + Core.repo();
        if (v !== undefined) { actSeenMem = v; try { localStorage.setItem(k, v); } catch (e) {} return v; }
        var l = ''; try { l = localStorage.getItem(k) || ''; } catch (e) {}
        return tms(l) >= tms(actSeenMem) ? l : actSeenMem;
    }
    function fbSeen(g) {        // 맞팔한 시각을 모를 때(예전 버전 친구): 처음 알아챈 시각을 이 기기에 기억 (안 그러면 친구가 글 올릴 때마다 새 알림이 됨)
        var k = 'fd_fb:' + Core.repo(), m = {};
        try { m = JSON.parse(localStorage.getItem(k) || '{}') || {}; } catch (e) {}
        if (!m[g] && fbMem[g]) m[g] = fbMem[g];
        if (!m[g]) { m[g] = new Date().toISOString(); try { localStorage.setItem(k, JSON.stringify(m)); } catch (e) {} }
        fbMem[g] = m[g];
        return m[g];
    }
    function feedEvents() {
        var ev = [];
        feedAll().forEach(function (p) {
            var cm = p.comments || [], myCm = {};
            cm.forEach(function (c) { if (c.by === 'me') myCm[c.id] = 1; });
            if (p.by === 'me') {
                var lk = (p.likes || []).filter(function (k) { return k !== 'me'; });
                if (lk.length) ev.push({ t: 'like', who: lk, at: p.ai_at || p.seen_all || p.at, p: p });
                cm.forEach(function (c) { if (c.by !== 'me') ev.push({ t: c.to && myCm[c.to] ? 'reply' : 'cm', who: [c.by], at: c.at, p: p, c: c }); });
            } else {
                ev.push({ t: 'post', who: [p.by], at: p.at, p: p });
                cm.forEach(function (c) { if (c.by !== 'me' && c.to && myCm[c.to]) ev.push({ t: 'reply', who: [c.by], at: c.at, p: p, c: c }); });
            }
        });
        Object.keys(friendData).forEach(function (g) {
            var my = shareCfg().id, x = my && (friendData[g].following || []).filter(function (y) { return y.id === my; })[0], a = friendData[g].accounts || {};
            var acc = a.me ? 'me' : Object.keys(a)[0];
            if (x && acc && !x.self) ev.push({ t: 'follow', who: ['f.' + g + '.' + acc], at: (function () { var f0 = fbSeen(g); return x.at && tms(x.at) && (!f0 || tms(x.at) <= tms(f0)) ? x.at : f0; })() });
        });
        ffReqs().forEach(function (q) { ev.push({ t: 'req', who: [], at: q.at, q: q }); });
        var now0 = Date.now(); ev.forEach(function (e) { e.show = tms(e.at) > now0 ? new Date(now0).toISOString() : e.at; });
        return ev.filter(function (e) { return e.at; }).sort(function (a, b) { return tms(b.at) - tms(a.at); }).slice(0, 100);
    }
    function fShort(at) {
        var s = Math.max(0, (Date.now() - tms(at)) / 1000);
        return s < 60 ? '방금' : s < 3600 ? Math.floor(s / 60) + '분' : s < 86400 ? Math.floor(s / 3600) + '시간' : s < 7 * 86400 ? Math.floor(s / 86400) + '일' : Math.floor(s / 604800) + '주';
    }
    function actNew() { var e = feedEvents()[0]; return !!(e && tms(e.at) > tms(actSeen())); }
    function actHTML() {
        var ev = feedEvents(), seen = actSeen(), now = Date.now(), groups = [['오늘', []], ['이번 주', []], ['이번 달', []], ['이전 활동', []]];
        var today = new Date(); today.setHours(0, 0, 0, 0);
        ev.forEach(function (e) {
            var t = tms(e.show || e.at);
            groups[t >= today.getTime() ? 0 : now - t < 7 * 864e5 ? 1 : now - t < 30 * 864e5 ? 2 : 3][1].push(e);
        });
        var row = function (e) {
            if (e.t === 'req') {
                var q = e.q, nm = q.handle || q.name || q.r;
                return '<div class="fa-row fa-req' + (tms(e.at) > tms(seen) ? ' new' : '') + '"><span class="fa-av"><span class="fd-av me">' + esc(String(nm).slice(0, 1).toUpperCase()) + '</span></span><p><b>' + esc(nm) + '</b>님이 팔로우를 요청했어요. 수락하면 서로 팔로우해요. <span>' + fShort(e.show || e.at) + '</span></p>' +
                    '<span class="fa-btns"><button type="button" class="fa-ok" data-ffok="' + esc(q.r) + '">수락</button><button type="button" class="fa-no" data-ffno="' + esc(q.r) + '">삭제</button></span></div>';
            }
            if (e.t === 'follow') {
                return '<div class="fa-row' + (tms(e.at) > tms(seen) ? ' new' : '') + '" data-prof="' + esc(e.who[0]) + '"><span class="fa-av">' + fAv(e.who[0]) + '</span><p><b>' + esc(fHandle(e.who[0])) + '</b>님이 회원님을 팔로우하기 시작했어요. <span>' + fShort(e.show || e.at) + '</span></p><span class="fa-btns"><span class="fa-mut">맞팔로우</span></span></div>';
            }
            var k = e.who[0], p = e.p;
            var name = '<b data-prof="' + esc(k) + '">' + esc(fHandle(k)) + '</b>' + (e.who.length > 1 ? '님 외 ' + (e.who.length - 1) + '명' : '님');
            var txt = e.t === 'like' ? '이 회원님의 게시물을 좋아합니다.' : e.t === 'cm' ? '이 댓글을 남겼습니다: ' + esc(clipS(e.c.text, 70))
                : e.t === 'reply' ? '이 회원님의 댓글에 답글을 남겼습니다: ' + esc(clipS(e.c.text, 70)) : '이 새 게시물을 올렸습니다.';
            var th = p.fimg ? '<img data-fenc="' + esc(p.fimg) + '" alt="">' : p.img ? '<img data-enc="' + esc(p.img) + '" alt="">' : '<span class="fa-tx">' + esc(clipS(p.text || p.photo || '', 24)) + '</span>';
            var av = e.who.length > 1 ? '<span class="fa-av two"><span data-prof="' + esc(e.who[1]) + '">' + fAv(e.who[1]) + '</span><span data-prof="' + esc(k) + '">' + fAv(k) + '</span></span>'
                : '<span class="fa-av" data-prof="' + esc(k) + '">' + fAv(k) + '</span>';
            return '<div class="fa-row' + (tms(e.at) > tms(seen) ? ' new' : '') + '" data-post="' + esc(p.id) + '">' + av + '<p>' + name + josa(txt) + ' <span>' + fShort(e.show || e.at) + '</span></p><span class="fa-th">' + th + '</span></div>';
        };
        var html = groups.filter(function (g) { return g[1].length; }).map(function (g) { return '<h3 class="fa-h">' + g[0] + '</h3>' + g[1].map(row).join(''); }).join('');
        return html || '<div class="fd-empty"><span class="fd-empty-ic">' + fi('heart') + '</span><b>게시물 활동</b><small>누가 회원님 게시물에 마음을 누르거나 댓글을 달면 여기에 보여요</small></div>';
    }
    async function feedRefresh() {
        if (feedRefreshing) return;
        feedRefreshing = true;
        var b = $('#feedRf'); if (b) b.classList.add('spin');
        try { setStore((await Core.readJSON(CHAT, STORE0())).data); } catch (e) {}
        await friendsLoad(true);
        feedRefreshing = false;
        if (tab === 'feed') renderFeed();
    }
    (function () {                  // 당겨서 새로고침 (맨 위에서 아래로 끌었다 놓기)
        var el = $('#feedList'), y0 = null, ind = document.createElement('div');
        ind.className = 'fd-ptr'; ind.innerHTML = '<i></i>';
        el.parentNode.insertBefore(ind, el);
        el.addEventListener('touchstart', function (e) { y0 = el.scrollTop <= 0 && !feedRefreshing ? e.touches[0].clientY : null; }, { passive: true });
        el.addEventListener('touchmove', function (e) {
            if (y0 === null) return;
            var dy = e.touches[0].clientY - y0;
            if (dy <= 0 || el.scrollTop > 0) { ind.style.height = '0px'; return; }
            var h = Math.min(84, dy * 0.45);
            ind.style.transition = 'none'; ind.style.height = h + 'px';
            ind.style.setProperty('--r', Math.round(h / 60 * 300) + 'deg');
            ind.classList.toggle('ready', h >= 60);
        }, { passive: true });
        el.addEventListener('touchend', function () {
            if (y0 === null) return;
            y0 = null; ind.style.transition = '';
            if (!ind.classList.contains('ready')) { ind.style.height = '0px'; return; }
            ind.style.height = '52px'; ind.classList.add('spin');
            feedRefresh().then(function () { ind.classList.remove('spin', 'ready'); ind.style.height = '0px'; });
        });
    })();
    // 팔로워 · 팔로잉: 직접 정하지 않고 실제 관계로 셈 (나 ↔ 캐릭터 + 팔로우한 친구). 친구 계정은 모름 → 안 보임
    function fLists(k) {           // 팔로워 · 팔로잉 목록 [{k: 계정} | {name: 요청 보낸 사람}]  (숫자는 이 목록 길이)
        //   캐릭터는 자기를 팔로우한 사람을 바로 맞팔 (친구 캐릭터 → 나, 내 캐릭터 → 친구)
        //   나: 팔로워 = 내 캐릭터들 + 나를 팔로우한 친구 + 내가 팔로우한 친구 캐릭터 (맞팔) + 요청 보낸 사람 / 팔로잉 = 내 캐릭터들 + 내가 팔로우한 친구 계정들
        //   내 캐릭터: 팔로워 = 팔로잉 = 나 (+ 같은 피드 캐릭터들) + 이 캐릭터를 팔로우한 친구
        var mk = myKeys().filter(function (x) { return x !== k; }).map(function (x) { return { k: x }; }), fids = Object.keys(friendData);
        var main = function (g) { var a = friendData[g].accounts || {}; return 'f.' + g + '.' + (a.me ? 'me' : Object.keys(a)[0]); };
        if (k !== 'me') { var l = mk.concat(fids.filter(function (g) { return fIn(g, k); }).map(function (g) { return { k: main(g) }; })), s0 = {}; l = l.filter(function (x) { var h = String(fHandle(x.k) || x.k).toLowerCase(); return !s0[h] && (s0[h] = 1); }); return { fol: l, ing: l }; }
        var ing = [], chr = [];
        fids.forEach(function (g) { Object.keys(friendData[g].accounts || {}).forEach(function (a) { if (fOn(g, a)) { ing.push({ k: 'f.' + g + '.' + a }); if (a !== 'me') chr.push({ k: 'f.' + g + '.' + a }); } }); });
        var fol = mk.concat(fids.filter(function (g) { return fIn(g, 'me'); }).map(function (g) { return { k: main(g) }; }), chr);
        fids.forEach(function (g) { (friendData[g].following || []).forEach(function (y) { if (y.id === shareCfg().id && y.by) Object.keys(y.by).forEach(function (a) { if (a && a !== 'undefined') fol.push({ k: 'f.' + g + '.' + a }); }); }); });
        // 같은 친구가 친구 코드 + 공용 서버 둘 다로 들어오면 계정이 두 번 → 아이디로 한 번만
        var one = function (l) { var seen = {}; return l.filter(function (x) { var h = 'h:' + String(fHandle(x.k) || x.k).toLowerCase(); if (seen[x.k] || seen[h]) return false; seen[x.k] = seen[h] = 1; return true; }); };
        fol = one(fol);
        ffReqs().forEach(function (q) { fol.push({ name: q.handle || q.name || q.r, req: 1 }); });
        return { fol: fol, ing: one(mk.concat(ing)) };
    }
    function sbAid(k) {            // 이 계정의 공용 서버 계정 id (없으면 '')
        if (!sbSt || !sbSt.fc) return '';
        var f = fParse(k);
        if (f) { var d = friendData[f.id], a = d && d.sb && (d.accounts || {})[f.a]; return (a && a.aid) || ''; }
        var x = (sbSt.accounts || []).filter(function (a) { return sbLk(a.ckey) === k; })[0]; return x ? x.id : '';
    }
    function sbKeyOf(r) {          // 서버 계정 → 이 앱의 계정 키 (모르면 '')
        if (sbMine && sbMine[r.id]) return sbMine[r.id];
        var al = sbAlias && sbAlias[r.id]; if (!al) return '';
        var g = r.mine ? 'self' + String((sbSt || {}).me || 'x').replace(/[^a-z0-9]/gi, '') : r.fid;
        return friendData[g] ? 'f.' + g + '.' + al : '';
    }
    function fFollow(k) {
        var aid = sbAid(k), c = aid && sbSt.fc[aid];       // 공용 서버 계정이면 서버 숫자 (zzunsta · t · cotalk 모두 같은 숫자)
        if (Array.isArray(c)) return [+c[0] || 0, +c[1] || 0];
        var f = fParse(k);
        if (f) { var pp = fPeople(k); if (pp) return [pp.fol.length, pp.ing.length]; var d = friendData[f.id], x = d && d.stat && d.stat[f.a]; return Array.isArray(x) ? [+x[0] || 0, +x[1] || 0] : null; }
        var l = fLists(k); return [l.fol.length, l.ing.length];
    }
    function fPeople(k) {          // 친구 본인 계정의 팔로워 · 팔로잉 (친구 공유 파일의 people)
        var f = fParse(k); if (!f) return null;
        var d = friendData[f.id]; if (!d || !Array.isArray(d.people) || !d.people.length) return null;
        var a = d.accounts || {}, main = a.me ? 'me' : Object.keys(a)[0]; if (f.a !== main) return null;
        return { fol: d.people.filter(function (p) { return p.fol; }), ing: d.people.filter(function (p) { return p.ing; }) };
    }
    function fPeopleSheet(k, w, l, fid) {   // 친구의 팔로워 · 팔로잉 목록: 모르는 사람은 바로 팔로우 요청
        var my = shareCfg().id, low = function (r) { return String(r || '').toLowerCase(); };
        var main = function (g) { var a = (friendData[g] || {}).accounts || {}; return 'f.' + g + '.' + (a.me ? 'me' : Object.keys(a)[0]); };
        var rows = l.map(function (p, i) {
            var key = p.own ? 'f.' + fid + '.' + p.a : p.id === my ? 'me' : friendOf(p.id) ? main(p.id) : '';
            var nm = key ? fHandle(key) : (p.handle || p.name || p.r), sub = p.own ? fName(key) + ' · 캐릭터' : p.id === my ? '나' : key ? fName(key) : (p.name || '');
            var pend = !key && netOut().some(function (o) { return low(o.r) === low(p.r); }), req = !key && ffReqs().some(function (q) { return low(q.r) === low(p.r); });
            var btn = key ? (p.own || p.id === my ? '' : '<span class="ff-st">팔로잉</span>')
                : pend ? '<button type="button" class="ff-rm" data-netcx="' + i + '">요청됨</button>'
                : req ? '<button type="button" class="ff-rm ff-rq" data-netok="' + i + '">수락</button>'
                : '<button type="button" class="ff-rm ff-rq" data-netrq="' + i + '">팔로우</button>';
            var av = key ? fAv(key, 'sm') : '<span class="fd-av me sm">' + esc(String(nm).slice(0, 1).toUpperCase()) + '</span>';
            return '<div class="ff-row"' + (key ? ' data-prof="' + esc(key) + '"' : '') + '>' + av + '<span class="ff-t"><b>' + esc(nm) + '</b><small>' + esc(sub) + '</small></span>' + btn + '</div>';
        }).join('');
        var b = sheet((w === 'fol' ? '팔로워 ' : '팔로잉 ') + l.length, '<div class="ff"><div class="ff-grp">' + (rows || '<p class="ff-none">아무도 없어요</p>') + '</div>' +
            '<p class="ff-note">모르는 사람에게 팔로우를 누르면 그 사람 알림에 요청이 가요. 수락하면 게시물이 보여요.</p></div>');
        $('#sheet').classList.add('fd-sheet');
        b.onclick = async function (e) {
            var x = e.target.closest('[data-netrq],[data-netcx],[data-netok]');
            if (x) {
                e.stopPropagation(); x.disabled = true;
                var p = l[+(x.dataset.netrq || x.dataset.netcx || x.dataset.netok)];
                if (x.dataset.netrq) await netRequest(p);
                else if (x.dataset.netcx) await netCancel((netOut().filter(function (o) { return low(o.r) === low(p.r); })[0] || {}).r);
                else { var q = ffReqs().filter(function (o) { return low(o.r) === low(p.r); })[0]; if (q) await ffAccept(q.r); }
                if (!$('#sheet').hidden) fListSheet(k, w);
                return;
            }
            var r = e.target.closest('[data-prof]'); if (!r) return; $('#sheet').hidden = true; feedGo({ p: 'prof', who: r.dataset.prof });
        };
    }
    function fListSheet(k, w) {    // 팔로워 · 팔로잉 숫자 누르면 목록
        var aid = sbAid(k);
        if (aid) {                     // 공용 서버 계정: 서버 목록 그대로
            var bx = sheet(w === 'fol' ? '팔로워' : '팔로잉', '<p class="ff-none">불러오는 중…</p>'); $('#sheet').classList.add('fd-sheet');
            sbRpc('zz_fl', { aid: aid, w: w }).then(function (r) {
                r = r || [];
                var t = $('#sheetTitle'); if (t) t.textContent = (w === 'fol' ? '팔로워 ' : '팔로잉 ') + r.length;
                var nm = r.filter(function (x) { return x.mutual === false; }).length;
                bx.innerHTML = (nm ? '<p class="ff-nm">맞팔 아님 <b>' + nm + '</b> · ' + (w === 'fol' ? '내가 팔로우 안 한 사람' : '나를 팔로우 안 하는 사람') + '</p>' : '') + '<div class="ff"><div class="ff-grp">' + (r.map(function (x) {
                    var kk = sbKeyOf(x), why = x.mine ? '내 계정' : !/(^|-)me(_|$)/.test(String(x.ckey || '').replace(/^[a-z0-9]+-/, '')) ? '캐릭터' : '';
                    return '<div class="ff-row"' + (kk ? ' data-prof="' + esc(kk) + '"' : '') + '>' + (kk ? fAv(kk, 'sm') : '<span class="fd-av sm">' + esc(String(x.handle || '?')[0]) + '</span>') +
                        '<span class="ff-t"><b>' + esc(x.handle || '') + '</b><small>' + esc([x.name, why].filter(Boolean).join(' · ')) + '</small></span>' + (x.mutual === false ? '<span class="nm-b">맞팔 아님</span>' : '') + '</div>';
                }).join('') || '<p class="ff-none">아무도 없어요</p>') + '</div></div>';
            }).catch(function (e) { bx.innerHTML = '<p class="ff-none">' + (e && e.status === 400 ? '비공개 계정이에요. 서로 팔로우하면 볼 수 있어요' : '못 불러왔어요') + '</p>'; });
            bx.onclick = function (e) { var r = e.target.closest('[data-prof]'); if (!r) return; $('#sheet').hidden = true; feedGo({ p: 'prof', who: r.dataset.prof }); };
            return;
        }
        var pp = fPeople(k); if (pp) return fPeopleSheet(k, w, pp[w], fParse(k).id);
        var l = fLists(k)[w];
        var rows = l.map(function (x) {
            if (!x.k) return '<div class="ff-row"><span class="fd-av sm">' + esc(String(x.name || '?')[0]) + '</span><span class="ff-t"><b>' + esc(x.name) + '</b><small>팔로우 요청 (알림에서 수락 · 삭제)</small></span></div>';
            var fk = fParse(x.k), why = fk ? (fk.a === 'me' ? '친구' : '친구의 캐릭터' + (w === 'fol' ? ' · 내가 팔로우해서 맞팔' : '')) : '내 캐릭터';
            return '<div class="ff-row" data-prof="' + esc(x.k) + '">' + fAv(x.k, 'sm') + '<span class="ff-t"><b>' + esc(fHandle(x.k)) + '</b><small>' + esc(fName(x.k) + ' · ' + why) + '</small></span></div>';
        }).join('');
        var b = sheet((w === 'fol' ? '팔로워 ' : '팔로잉 ') + l.length, '<div class="ff"><div class="ff-grp">' + (rows || '<p class="ff-none">아무도 없어요</p>') + '</div></div>');
        $('#sheet').classList.add('fd-sheet');
        b.onclick = function (e) { var r = e.target.closest('[data-prof]'); if (!r) return; $('#sheet').hidden = true; feedGo({ p: 'prof', who: r.dataset.prof }); };
    }
    var feedTabTap = 0;
    $('#tabs [data-tab=feed]').addEventListener('click', function () {     // 피드 탭을 한 번 더 누르면 홈 맨 위로
        if (tab === 'feed' && Date.now() - feedTabTap > 300 && feedPage) { feedPage = null; feedStack = []; renderFeed(); }
        else if (tab === 'feed' && !feedPage) $('#feedList').scrollTo({ top: 0, behavior: 'smooth' });
        feedTabTap = Date.now();
    });

    // ---------------------------------------------------------------- 커플 할 일 (미리 알림처럼)
    var tdShowDone = false, tdAdding = false;      // tdAdding: 'ai' | 'me' (어느 칸에 적는 중인지)
    function tdWho(x) { return x.who || x.by || 'me'; }
    function renderTodo() {
        var all = store.todo || [], done = all.filter(function (x) { return x.done; });
        done.sort(function (a, b) { return (b.done_at || '') < (a.done_at || '') ? -1 : 1; });
        var a = C('ai_name') || 'AI', u = C('user_name') || '나', nm = function (k) { return k === 'ai' ? a : u; };
        var row = function (x) {
            var w = tdWho(x), meta = x.done ? whenShort(x.done_at) + ' 완료' : (x.by && x.by !== w ? nm(x.by) + '이(가) 적어 줌' : '');
            if (x.done && tdShowDone) meta = nm(w) + ' · ' + meta;
            return '<div class="td-row' + (x.done ? ' done' : '') + (w === 'ai' ? ' theirs' : '') + '" data-td="' + esc(x.id) + '"><button class="td-ck" aria-label="' + (x.done ? '안 한 걸로' : '완료') + '"></button>' +
                '<div class="td-t"><span>' + esc(x.text) + '</span>' + (meta ? '<small>' + esc(josa(meta)) + '</small>' : '') + '</div><button class="td-x" aria-label="지우기">' + pg('x') + '</button></div>';
        };
        var today = new Date().toDateString();
        var col = function (k) {
            var items = all.filter(function (x) { return tdWho(x) === k && (!x.done || new Date(x.done_at).toDateString() === today); });
            items.sort(function (p, q) { return (p.done ? 1 : 0) - (q.done ? 1 : 0); });
            var left = items.filter(function (x) { return !x.done; }).length;
            return '<div class="td-col ' + k + '"><div class="td-ch"><b>' + esc(k === 'ai' ? a : u + ' (나)') + '</b><small>' + (left ? left + '개 남음' : items.length ? '다 했어요' : '') + '</small>' +
                '<button class="td-plus" data-add="' + k + '" aria-label="' + esc(nm(k)) + ' 칸에 적기">' + pg('plus') + '</button></div>' +
                '<div class="nt-group td-group">' + items.map(row).join('') +
                (tdAdding === k ? '<div class="td-row adding"><span class="td-ck"></span><div class="td-t"><input id="tdIn" maxlength="60" placeholder="' + esc(josa(k === 'ai' ? a + '이(가) 할 일 적어 주기' : '내 할 일')) + '" enterkeyhint="done"></div></div>' : '') +
                (!items.length && tdAdding !== k ? '<div class="td-none">' + (k === 'ai' ? esc(josa(a + '이(가) 대화하다 자기 할 일을 적어요. 여기 적어 줘도 돼요')) : '할 일을 적어 보세요. ' + esc(josa(a + '도(이도)')) + ' 적어 줄 수 있어요') + '</div>' : '') +
                '</div></div>';
        };
        var html = col('ai') + col('me');
        var old = done.filter(function (x) { return new Date(x.done_at).toDateString() !== today; });
        if (old.length) html += '<button class="td-dh" id="tdDh">지난 완료 ' + old.length + '<i class="' + (tdShowDone ? 'open' : '') + '">' + CHEV + '</i></button>' +
            (tdShowDone ? '<div class="nt-group td-group">' + old.slice(0, 50).map(row).join('') + '</div><button class="td-clr" id="tdClr">지난 완료 모두 지우기</button>' : '');
        $('#todoList').innerHTML = html;
        var open = all.filter(function (x) { return !x.done; }).length;
        $('#tdCount').textContent = open ? open + '개 남음' : '';
        var inp = $('#tdIn');
        if (inp) {
            var who = tdAdding;
            inp.focus();
            var commit = function () { var v = inp.value.trim(); tdAdding = false; if (v) todoAdd(v, who); else renderTodo(); };
            inp.onkeydown = function (e) { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); var v = inp.value.trim(); if (v) { todoAdd(v, who); tdAdding = who; renderTodo(); } else commit(); } };
            inp.onblur = function () { setTimeout(function () { if (tdAdding && document.activeElement !== $('#tdIn')) commit(); }, 120); };
        }
        var dh = $('#tdDh'); if (dh) dh.onclick = function () { tdShowDone = !tdShowDone; renderTodo(); };
    }
    async function keyId(k) {     // 열쇠 확인값: 열쇠로 0 블록을 잠근 앞 4바이트 (위젯 · 저장소 Action 과 같은 계산)
        try {
            k = String(k || '').replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/'); k += '='.repeat((4 - k.length % 4) % 4);
            var raw = Uint8Array.from(atob(k), function (c) { return c.charCodeAt(0); });
            var ck = await crypto.subtle.importKey('raw', raw, 'AES-CBC', false, ['encrypt']);
            var ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-CBC', iv: new Uint8Array(16) }, ck, new Uint8Array(16)));
            return Array.from(ct.slice(0, 4)).map(function (b) { return b.toString(16).padStart(2, '0'); }).join('');
        } catch (e) { return '?'; }
    }
    function failWhy(t) {          // 사용량 기록의 실패 이유를 쉬운 말로
        t = String(t || ''); var m = /HTTP (\d{3})/.exec(t), c = m ? +m[1] : 0, vx = /버텍스/.test(t);
        if (/Horde/.test(t)) {
            if (c === 401 || c === 403) return 'Horde 키 문제: Secret AI_HORDE_KEY 가 틀렸거나 없음 (없으면 익명이라 큰 그림 · 많은 단계는 거절될 수 있음)';
            if (c === 400) return 'Horde 가 요청을 거부: 이 키로는 크기 · 단계가 너무 크거나 모델 이름 · 설정이 안 맞음';
            if (c === 429) return 'Horde 요청이 너무 잦음 → 잠시 뒤 다시';
            if (/처리할 서버 없음/.test(t)) return '이 모델을 돌리는 Horde 서버가 지금 없음 (NSFW 를 받는 서버가 없을 때도) → 다른 Horde 모델도 켜 두기';
            if (/검열/.test(t)) return '검열됨: 설정에서 AI Horde 성인 이미지 허용을 켜고 저장했는지 확인';
            if (/시간 초과|줄이 김/.test(t)) return '줄이 길어서 4분 안에 못 받음 (무료 서버가 붐빔) → 잠시 뒤 다시 · 키가 있으면 덜 기다림';
            if (/접수 안 됨/.test(t)) return 'Horde 가 요청을 받지 않음 → 잠시 뒤 다시';
        }
        if (/RESOURCE_EXHAUSTED/.test(t) && c === 402) return '잔액 부족: AI 스튜디오(또는 결제 계정)에 충전한 돈이 다 떨어짐 → Billing 에서 충전';
        if (c === 402) return '결제 필요: 크레딧 · 잔액이 바닥남 → 결제 계정 확인';
        if (c === 429) return vx ? '한도 초과: 이 프로젝트 · 지역에서 이 모델을 쓸 수 있는 양을 넘었거나 (할당량 0 포함) 구글 쪽이 붐빔 → 잠시 뒤 다시 · 할당량 페이지에서 확인 · 늘리기' : '한도 초과: 이 키의 분당 · 하루 사용량을 넘음 → 잠시 뒤 다시 · AI 스튜디오 Usage 에서 확인';
        if (c === 404) return vx ? '모델 없음: 이 지역에선 이 모델을 안 줌 (또는 모델 이름이 틀림 · Model Garden 에서 안 켬) → 설정의 버텍스 지역을 global 로' : '모델 없음: 모델 이름이 틀렸거나 이 키로는 못 씀';
        if (c === 400) return '요청이 거부됨: 모델이 이 설정(생각하기 · 길이 · 사진 등)을 지원 안 하거나 키 · 형식이 잘못됨';
        if (c === 401) return '인증 실패: 키나 버텍스 계정 정보가 틀렸거나 만료됨';
        if (c === 403) return '권한 없음: 이 프로젝트에서 이 모델이 안 켜졌거나 (Model Garden 에서 사용 신청) API 가 꺼짐 · 결제 계정 문제';
        if (c === 408 || c === 504) return '시간 초과: 답이 너무 오래 걸림 → 다시 하면 되는 경우가 많음';
        if (c === 499) return '요청이 중간에 취소됨';
        if (c === 500 || c === 502) return '구글 서버 오류: 우리 쪽 문제 아님 → 잠시 뒤 다시';
        if (c === 503) return '서버가 바쁨 · 과부하: 구글 쪽이 붐빔 → 잠시 뒤 다시';
        if (c === 529) return '과부하: 모델 서버가 붐빔 → 잠시 뒤 다시';
        if (/빈 응답/.test(t)) return '빈 답: 모델이 아무 말도 안 함 (안전 필터에 걸렸거나 생각만 하다 끝남)';
        if (/거절/.test(t)) return '거절: 모델이 캐릭터를 벗어나 답을 거부함';
        if (/그림 없음/.test(t)) return '그림이 안 나옴: 사진 모델이 글만 돌려줌 (안전 필터 등)';
        if (/앞에서 막혀서|앞선 호출/.test(t)) return '이번 실행에서 앞서 이미 실패한 곳이라 다시 안 부르고 건너뜀';
        if (/Timeout|timed out|TimeoutError/i.test(t)) return '시간 초과: 응답이 너무 늦음 → 다시 하면 되는 경우가 많음';
        if (/URLError|ConnectionError|RemoteDisconnected|ConnectionReset/i.test(t)) return '연결 실패: 네트워크가 끊김 → 다시 하면 되는 경우가 많음';
        if (/JSONDecodeError|형식/.test(t)) return '형식 오류: 답이 깨져서 왔음';
        return '';
    }
    function josa(s) {    // '오빠이(가)' → '오빠가'
        return String(s).replace(/([가-힣])(이\(가\)|도\(이도\))/g, function (m, ch, j) {
            var bat = (ch.charCodeAt(0) - 0xac00) % 28 > 0;
            return ch + (j === '이(가)' ? (bat ? '이' : '가') : '도');
        });
    }
    function whenShort(at) {
        if (!at) return '';
        var d = new Date(at), t = new Date(), y = new Date(Date.now() - 864e5);
        var same = function (a, b) { return a.toDateString() === b.toDateString(); };
        return same(d, t) ? '오늘 ' + timeLabel(at) : same(d, y) ? '어제' : (d.getMonth() + 1) + '. ' + d.getDate() + '.';
    }
    async function todoSave(fn) {
        fn(store); renderTodo();
        try { setStore(await Core.modifyJSON(CHAT, STORE0(), fn, '할 일')); } catch (e) { fail(e); }
        if (tab === 'todo') renderTodo();
    }
    function todoAdd(text, who) {
        var x = { id: uid('t'), text: text.slice(0, 60), by: 'me', who: who || 'me', at: stamp(), done: false };
        todoSave(function (d) { d.todo = d.todo || []; if (!d.todo.some(function (y) { return y.id === x.id; })) d.todo.push(x); });
    }
    $('#tdAdd').onclick = function () { tdAdding = 'me'; renderTodo(); };
    $('#todoList').addEventListener('click', function (e) {
        var pl = e.target.closest('[data-add]'); if (pl) { tdAdding = pl.dataset.add; renderTodo(); return; }
        if (e.target.closest('#tdClr')) {
            if (!confirm('지난 완료 할 일을 모두 지울까요?')) return;
            var td = new Date().toDateString();
            todoSave(function (d) { d.todo = (d.todo || []).filter(function (y) { return !y.done || new Date(y.done_at).toDateString() === td; }); });
            return;
        }
        var r = e.target.closest('[data-td]'); if (!r) return;
        var id = r.dataset.td, x = (store.todo || []).filter(function (y) { return y.id === id; })[0]; if (!x) return;
        if (e.target.closest('.td-x')) {
            if (!confirm('\u2018' + x.text + '\u2019 을(를) 지울까요?')) return;
            r.style.opacity = '.3';
            todoSave(function (d) { d.todo = (d.todo || []).filter(function (y) { return y.id !== id; }); });
            return;
        }
        if (e.target.closest('.td-ck') && tdWho(x) === 'ai') { toast(josa((C('ai_name') || 'AI') + '이(가) 자기 할 일은 직접 체크해요'), 1800); return; }
        if (e.target.closest('.td-ck')) {
            var v = !x.done, at = stamp();
            r.classList.toggle('done', v);
            setTimeout(function () {
                todoSave(function (d) { (d.todo || []).forEach(function (y) { if (y.id === id) { y.done = v; y.done_at = v ? at : ''; y.done_by = v ? 'me' : ''; } }); });
            }, v ? 350 : 0);
            return;
        }
        sheet('할 일', '<div class="fld"><input id="tdEdit" maxlength="60" value="' + esc(x.text) + '"></div>' +
            '<div class="btns"><button class="btn small primary" id="tdSave">저장</button><button class="btn small danger" id="tdDel">지우기</button></div>');
        $('#tdSave').onclick = function () {
            var v = $('#tdEdit').value.trim(); $('#sheet').hidden = true; if (!v) return;
            todoSave(function (d) { (d.todo || []).forEach(function (y) { if (y.id === id) y.text = v.slice(0, 60); }); });
        };
        $('#tdDel').onclick = function () {
            $('#sheet').hidden = true;
            todoSave(function (d) { d.todo = (d.todo || []).filter(function (y) { return y.id !== id; }); });
        };
    });
    async function getLetter(day, force) {
        if (letterBusy || !cfgReady()) return;
        letterBusy = true; if (tab === 'letters') renderLetters(); if (tab === 'letterView') renderLetter(day);
        var old = store.updated_at, res;
        try { res = await Core.runAI('letter', Object.assign({ date: day }, force ? { force: 'true' } : {})); } catch (e) { res = 'error'; fail(e); }
        if (res === 'success') { try { setStore(await Core.reloadUntilChanged(CHAT, STORE0(), old)); } catch (e) {} if (store.updated_at === old) res = 'empty'; }
        if (res !== 'success' && res !== 'error') toast('편지를 못 받았어요. 잠시 뒤 다시 눌러 주세요', 3500);
        letterBusy = false;
        if (tab === 'letters') renderLetters(); if (tab === 'letterView' && openLetter) renderLetter(openLetter);
    }
    var replyBusy = false;
    function renderLetter(day) {
        var l = store.letters[day], box = $('#letterBody');
        $('#letterTitle').textContent = dateLabel(day);
        if (!l) { box.innerHTML = '<p class="muted">' + (letterBusy ? '편지 쓰는 중…' : '편지가 없어요.') + '</p>'; return; }
        var reps = l.replies || [], aiN = reps.filter(function (r) { return r.from === 'ai'; }).length;
        var html = '<p class="nt-date">' + dateLabel(day) + (l.at ? ' ' + timeLabel(l.at) : '') + '</p><div class="nt-note" id="paper">' + esc(String(l.body || '').trim()) + '</div>';
        if (reps.length || replyBusy) html += '<hr class="nt-hr"><p class="nt-reps-h">답장</p>';
        reps.forEach(function (r) {
            html += '<div class="nt-rep ' + (r.from === 'me' ? 'me' : 'ai') + '" data-rid="' + esc(r.id) + '"><div class="by">' + esc(r.from === 'me' ? (C('user_name') || '나') : (C('ai_name') || 'AI')) +
                '<span class="tm">' + timeLabel(r.at) + '</span></div>' + linkify(r.text) + '</div>';
        });
        if (replyBusy || letterBusy) html += '<div class="nt-rep ai typing"><span class="dots"><i></i><i></i><i></i></span></div>';
        if (aiN >= +C('max_letter_replies')) html += '<p class="nt-end">이 편지에는 더 답장할 수 없어요</p>';
        else html += '<div class="nt-reply"><textarea id="replyIn" rows="1" placeholder="답장 쓰기"></textarea><button class="nt-send" id="replySend" aria-label="보내기"' + (replyBusy ? ' disabled' : '') + '><svg viewBox="0 0 24 24" class="pg"><path d="M12 19V5M6 11l6-6 6 6"/></svg></button></div>';
        box.innerHTML = html;
        bindReps(day, box);
        var ta = $('#replyIn'); if (ta) { ta.oninput = function () { autoGrow(ta); }; $('#replySend').onclick = function () { sendReply(day, ta.value); }; }
    }
    // 답장 · 답글: 꾹 눌러서 메뉴 (다시 받기 · 복사 · 삭제)
    function bindReps(day, box) {
        var l = store.letters[day], reps = (l && l.replies) || [];
        $$('[data-rid]', box).forEach(function (el) {
            var lt = null, sx = 0, sy = 0;           // 꾹 누르면 메뉴 (컴퓨터는 오른쪽 클릭)
            el.addEventListener('pointerdown', function (e) {
                if (e.target.closest('a, button')) return;
                sx = e.clientX; sy = e.clientY; clearTimeout(lt);
                lt = setTimeout(function () { lt = null; if (navigator.vibrate) navigator.vibrate(10); repMenu(day, el.dataset.rid, sx, sy); }, 480);
            });
            el.addEventListener('pointermove', function (e) { if (lt && Math.abs(e.clientX - sx) + Math.abs(e.clientY - sy) > 10) { clearTimeout(lt); lt = null; } });
            ['pointerup', 'pointercancel', 'pointerleave'].forEach(function (k) { el.addEventListener(k, function () { clearTimeout(lt); lt = null; }); });
            el.addEventListener('contextmenu', function (e) { e.preventDefault(); clearTimeout(lt); lt = null; repMenu(day, el.dataset.rid, e.clientX, e.clientY); });
        });
        var last = reps[reps.length - 1];
        if (last && !replyBusy && !letterBusy) {
            var el = $('[data-rid="' + last.id + '"]', box);
            if (el && last.from === 'me') { el.insertAdjacentHTML('beforeend', '<button type="button" class="nt-rr ask">답글 받기</button>'); $('.nt-rr.ask', el).onclick = function (e) { e.stopPropagation(); askReply(day); }; }
        }
    }
    function repMenu(day, id, x, y) {
        var l = store.letters[day], reps = (l && l.replies) || [], i = reps.findIndex(function (r) { return r.id === id; }), r = reps[i];
        if (!r || replyBusy) return;
        var items = [];
        if (r.from === 'ai') items.push(['다시 받기', function () { rerollRep(day, id); }]);
        if (r.from === 'me' && i === reps.length - 1) items.push(['답글 받기', function () { askReply(day); }]);
        items.push(['복사', function () { copy(r.text); }]);
        items.push(['삭제', function () {
            var nx = reps[i + 1], withAi = r.from === 'me' && nx && nx.from === 'ai';
            confirmBox(r.from === 'me' ? '이 답장을 지울까요?' + (withAi ? ' 여기에 달린 답글도 같이 지워져요.' : '') : '이 답글을 지울까요?', '삭제', true).then(function (ok) {
                if (ok) cutReps(day, function (list) { return list.filter(function (x) { return x.id !== id && !(withAi && x.id === nx.id); }); }, '지웠어요');
            });
        }]);
        menu(x, y, items);
    }
    async function cutReps(day, fn, msg) {
        try {
            setStore(await Core.modifyJSON(CHAT, STORE0(), function (d) { var l = d.letters && d.letters[day]; if (l) l.replies = fn(l.replies || []); }, '편지 답장'));
            if (msg) toast(msg, 1500);
            if (tab === 'letterView' && openLetter === day) renderLetter(day);
            return true;
        } catch (e) { fail(e); return false; }
    }
    async function rerollRep(day, id) {          // 그 답글(과 그 뒤)을 지우고 새로 받기
        var reps = ((store.letters[day] || {}).replies) || [], i = reps.findIndex(function (r) { return r.id === id; });
        if (i < 0 || replyBusy) return;
        if (i < reps.length - 1 && !(await confirmBox('이 답글 뒤의 답장 · 답글도 같이 지워지고 새로 받아요.', '다시 받기'))) return;
        if (await cutReps(day, function (list) { return list.slice(0, i); })) askReply(day);
    }
    async function askReply(day) {
        if (replyBusy || !cfgReady()) return;
        replyBusy = true; renderLetter(day);
        var old = store.updated_at, res;
        try { res = await Core.runAI('reply', { date: day }); } catch (e) { res = 'error'; fail(e); }
        if (res === 'success') { try { setStore(await Core.reloadUntilChanged(CHAT, STORE0(), old)); } catch (e) {} if (store.updated_at === old) res = 'empty'; }
        if (res !== 'success' && res !== 'error') toast('답글을 못 받았어요. 잠시 뒤 다시 해 주세요', 3500);
        replyBusy = false;
        if (tab === 'letterView' && openLetter === day) renderLetter(day);
    }
    async function sendReply(day, text) {
        text = String(text || '').trim(); if (!text || replyBusy || !cfgReady()) return;
        var r = { id: uid('r'), from: 'me', text: text, at: stamp() };
        replyBusy = true;
        try {
            setStore(await Core.modifyJSON(CHAT, STORE0(), function (d) {
                var l = d.letters && d.letters[day]; if (!l) throw new Error('편지가 없어요.');
                l.replies = l.replies || []; if (!l.replies.some(function (x) { return x.id === r.id; })) l.replies.push(r);
            }, '편지 답장'));
        } catch (e) { replyBusy = false; return fail(e); }
        renderLetter(day);
        var old = store.updated_at, res;
        try { res = await Core.runAI('reply', { date: day }); } catch (e) { res = 'error'; fail(e); }
        if (res === 'success') { try { setStore(await Core.reloadUntilChanged(CHAT, STORE0(), old)); } catch (e) {} if (store.updated_at === old) res = 'empty'; }
        if (res !== 'success' && res !== 'error') toast('답글을 못 받았어요. 잠시 뒤 다시 보내 주세요', 3500);
        replyBusy = false;
        if (tab === 'letterView' && openLetter === day) renderLetter(day);
    }
    function letterMenu(day, x, y) {
        var l = store.letters[day]; if (!l) return;
        menu(x, y, [
            ['다시 쓰기', function () { confirmBox('이 날 편지를 새로 쓸까요? 지금 편지와 답장은 바뀌어요.', '다시 쓰기').then(function (ok) { if (ok) getLetter(day, true); }); }],
            ['복사', function () { copy(l.body); }],
            ['삭제', function () {
                confirmBox('이 편지를 지울까요?', '삭제', true).then(async function (ok) {
                    if (!ok) return;
                    try { setStore(await Core.modifyJSON(CHAT, STORE0(), function (d) { if (d.letters) delete d.letters[day]; }, '편지 삭제')); } catch (e) { return fail(e); }
                    openLetter = null; show('letters');
                });
            }]
        ]);
    }
    longPress($('#letterList'), '[data-day]', function (el, x, y) { letterMenu(el.dataset.day, x, y); });
    longPress($('#letterBody'), '#paper', function (el, x, y) { if (openLetter) letterMenu(openLetter, x, y); });

    // ---------------------------------------------------------------- 설정
    function getP(o, p) { return p.split('.').reduce(function (a, k) { return a == null ? undefined : a[k]; }, o); }
    function setP(o, p, v) { var ks = p.split('.'), last = ks.pop(); ks.forEach(function (k) { if (typeof o[k] !== 'object' || o[k] === null) o[k] = {}; o = o[k]; }); o[last] = v; }
    function merged() {
        var d = clone(DEF), c = clone(cfg || {});
        Object.keys(c).forEach(function (k) {
            if (c[k] && typeof c[k] === 'object' && !Array.isArray(c[k]) && d[k] && typeof d[k] === 'object' && !Array.isArray(d[k])) Object.assign(d[k], c[k]);
            else if (c[k] !== null && c[k] !== undefined) d[k] = c[k];
        });
        return d;
    }
    function dirty() { return !!draft && (!cfgExists || JSON.stringify(draft) !== JSON.stringify(orig)); }
    function updateBar() { $('#saveBar').hidden = !dirty(); }

    // 이미지 모델 목록 (켜고 끄기 · 순서). 저장은 예전처럼 feed_img_models (켠 것, 줄바꿈) + img_model_pool (전체 순서)
    var IMGM = [['gemini-nano-banana-2.1', '나노바나나 2.1'], ['gemini-3.1-flash-image', '나노바나나 2'], ['gemini-3.1-flash-image-preview', '나노바나나 2 (preview 이름)'],
        ['gemini-3-pro-image', '나노바나나 Pro'], ['gemini-3-pro-image-preview', '나노바나나 Pro (preview 이름)'], ['gemini-3.1-flash-lite-image', '나노바나나 2 Lite (빠르고 쌈)'],
        ['gemini-2.5-flash-image', '처음 나노바나나']];
    var IMGM_DEF = ['gemini-nano-banana-2.1', 'gemini-3.1-flash-image', 'gemini-3.1-flash-image-preview', 'gemini-3-pro-image', 'gemini-3-pro-image-preview', 'gemini-3.1-flash-lite-image', 'gemini-2.5-flash-image'];
    function imgmOn(src) { var l = String((src || {}).feed_img_models || '').split(/[\n,，]/).map(function (x) { return x.trim(); }).filter(Boolean); l = l.filter(function (x) { return !/^horde/i.test(x); }); return l.length ? l : IMGM_DEF.slice(); }
    function imgmName(id) { var k = IMGM.filter(function (x) { return x[0] === id; })[0]; return k ? k[1] : (/^horde/i.test(id) ? 'AI Horde · ' + (id.split(':')[1] || '아무 모델') : id); }
    function fld(k, label, desc, kind, opt) {
        opt = opt || {};
        var v = getP(draft, k), id = 'f_' + k.replace(/\./g, '_'), inner;
        if (kind === 'area' || kind === 'lines') {
            var val = kind === 'lines' ? (v || []).join('\n') : (v || '');
            inner = '<textarea id="' + id + '" data-k="' + k + '" data-kind="' + kind + '" class="' + (opt.big ? 'big' : '') + '" placeholder="' + esc(opt.ph || '') + '">' + esc(val) + '</textarea>';
        } else if (kind === 'num') {
            inner = '<input type="number" id="' + id + '" data-k="' + k + '" data-kind="num" value="' + esc(v) + '" min="' + (opt.min ?? '') + '" max="' + (opt.max ?? '') + '" step="' + (opt.step || 1) + '" inputmode="decimal">';
        } else if (kind === 'sel') {
            inner = '<select id="' + id + '" data-k="' + k + '" data-kind="sel">' + opt.options.map(function (o) { return '<option value="' + o[0] + '"' + (String(v) === o[0] ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select>';
        } else if (kind === 'chk') {
            return '<label class="chk fld"><input type="checkbox" id="' + id + '" data-k="' + k + '" data-kind="chk"' + (v ? ' checked' : '') + '> ' + esc(label) + '</label>';
        } else {
            inner = '<input type="text" id="' + id + '" data-k="' + k + '" data-kind="text" value="' + esc(v) + '" placeholder="' + esc(opt.ph || '') + '">';
        }
        var cnt = kind === 'area' ? '<span class="cnt" data-cnt="' + id + '">' + String(v || '').length + '자</span>' : '';
        return '<div class="fld"><label for="' + id + '">' + esc(label) + cnt + '</label>' + (desc ? '<p class="desc">' + desc + '</p>' : '') + inner + '</div>';
    }
    var THINK = [['off', '끄기'], ['low', '낮음'], ['medium', '보통'], ['high', '높음']];

    // ---------------------------------------------------------------- 사용량 · 비용 (data/usage.json, AI가 실행할 때마다 모델 · 토큰만 기록)
    //   단가: 달러 / 100만 토큰 [입력, 출력(생각 포함)]. 위에서부터 이름이 들어 있는 첫 줄을 씀. 2026-12 기준 Gemini API 표준 가격 (추정)
    var PRICE0 = [
        ['nano-banana-2.1', 0.5, 30], ['flash-lite-image', 0.25, 30], ['3.1-flash-image', 0.5, 60], ['3-pro-image', 2, 120], ['2.5-flash-image', 0.3, 30],
        ['3.1-pro', 2, 12], ['3-pro', 2, 12], ['3.1-flash-lite', 0.25, 1.5], ['3-flash', 0.5, 3], ['flash-lite', 0.1, 0.4],
        ['2.5-pro', 1.25, 10], ['2.5-flash', 0.3, 2.5], ['claude-opus', 5, 25], ['claude-sonnet', 3, 15], ['claude-haiku', 1, 5]
    ];
    function useLsGet(k) { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } }
    function useLsSet(k, v) { try { if (v) localStorage.setItem(k, v); else localStorage.removeItem(k); } catch (e) {} }
    var USAGEF = 'data/usage.json';
    function priceList() {      // 이 기기에서 고친 단가 (한 줄: 이름 입력 출력) + 기본
        var out = [], rate = 1450;
        useLsGet('price_over').split('\n').forEach(function (l) {
            var m = l.trim().match(/^(\S+)\s+([\d.]+)\s+([\d.]+)/); if (m) out.push([m[1], +m[2], +m[3]]);
            var x = l.trim().match(/^환율\s+([\d.]+)/); if (x) rate = +x[1];
        });
        return { list: out.concat(PRICE0), rate: rate };
    }
    function priceOf(model, pl) { var m = String(model || '').toLowerCase(); for (var i = 0; i < pl.list.length; i++) if (m.indexOf(pl.list[i][0].toLowerCase()) >= 0) return pl.list[i]; return null; }
    function costOf(model, x, pl) {        // 캐시로 읽은 입력은 1/10 값으로
        var p = priceOf(model, pl); if (!p) return null;
        var inp = Math.max(0, (x.in || 0) - (x.cache || 0)) + (x.cache || 0) * 0.1;
        return (inp * p[1] + ((x.out || 0) + (x.think || 0)) * p[2]) / 1e6;
    }
    function money(usd, pl) { return usd == null ? '단가 모름' : '$' + (usd < 0.01 ? usd.toFixed(4) : usd.toFixed(2)) + ' <small>≈ ' + Math.round(usd * pl.rate).toLocaleString() + '원</small>'; }
    function tok(n) { n = n || 0; return n >= 1e6 ? (n / 1e6).toFixed(2) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'K' : String(n); }
    var USE_MODE = { chat: '카톡', nudge: '먼저 연락', letter: '편지', reply: '편지 답장', memory: '기억 정리', rp: '행동', call: '통화', status: '상태메시지', now: '지금', song: '오늘의 노래', feed: '인스타 반응', post: '인스타 게시물', feedprof: '인스타 프로필' };
    async function useRender() {
        var box = $('#useBox'); if (!box) return;
        var d = {};
        try { d = (await Core.readJSON(USAGEF, {})).data || {}; } catch (e) { box.textContent = '불러오지 못했어요'; return; }
        var pl = priceList(), months = Object.keys(d.months || {}).sort().reverse();
        if (!months.length) { box.innerHTML = '<p class="desc">아직 기록이 없어요. 이 기능을 넣은 뒤부터 AI를 쓸 때마다 쌓여요.</p>' + useOver(); useBind(); return; }
        var mon = function (k) {
            var rows = d.months[k], tot = 0, unk = false, html = '';
            Object.keys(rows).sort(function (a, b) { return (costOf(b, rows[b], pl) || 0) - (costOf(a, rows[a], pl) || 0); }).forEach(function (m) {
                var x = rows[m], c = costOf(m, x, pl); if (c == null) unk = true; else tot += c;
                html += '<tr><td><b>' + esc(m) + '</b><small>' + x.n + '번' + (x.img ? ' · 사진 ' + x.img + '장' : '') + '</small></td><td>' + tok(x.in) + '<small>입력</small></td><td>' + tok((x.out || 0) + (x.think || 0)) + '<small>출력' + (x.think ? ' (생각 ' + tok(x.think) + ')' : '') + '</small></td><td>' + money(c, pl) + '</td></tr>';
            });
            return { tot: tot, unk: unk, html: html };
        };
        var cur = mon(months[0]);
        var h = '<div class="use-hero"><small>' + esc(months[0].replace('-', '년 ') + '월') + ' 추정 비용</small><b>' + money(cur.tot, pl) + '</b>' + (cur.unk ? '<small>단가를 모르는 모델은 빠졌어요</small>' : '') + '</div>' +
            '<div class="use-tbl"><table>' + cur.html + '</table></div>';
        if (months.length > 1) h += '<p class="use-h">지난달들</p><div class="use-tbl"><table>' + months.slice(1, 13).map(function (k) { var m = mon(k); return '<tr><td><b>' + esc(k) + '</b></td><td colspan="2"></td><td>' + money(m.tot, pl) + '</td></tr>'; }).join('') + '</table></div>';
        var log = (d.log || []).slice(-60).reverse();
        h += '<p class="use-h">최근 기록 <small>(최근 300번까지 보관 · 빨간 줄 = 그 모델이 실패해서 다음 모델로 넘어감)</small></p><div class="use-log">' + log.map(function (x) {
            if (x.fail) return '<div class="use-fail"><span>' + esc(String(x.at || '').slice(5, 16).replace('T', ' ')) + '</span><span>' + esc(USE_MODE[x.mode] || x.mode || '') + '</span><span>' + esc(x.model) + '</span><span>실패: ' + esc(x.fail) + (failWhy(x.fail) ? '<small class="use-why">' + esc(failWhy(x.fail)) + '</small>' : '') + '</span><span></span></div>';
            var c = costOf(x.model, x, pl);
            return '<div><span>' + esc(String(x.at || '').slice(5, 16).replace('T', ' ')) + '</span><span>' + esc(USE_MODE[x.mode] || x.mode || '') + (x.c ? ' · ' + esc((charMetaName(x.c)) || x.c) : '') + '</span><span>' + esc(x.model) + (x.img ? ' 🖼' : '') + '</span><span>' + tok(x.in) + '→' + tok((x.out || 0) + (x.think || 0)) + '</span><span>' + (c == null ? '?' : '$' + c.toFixed(4)) + '</span></div>';
        }).join('') + '</div>' + useOver();
        box.innerHTML = h; useBind();
    }
    function charMetaName(id) { try { return typeof charMeta !== 'undefined' && charMeta[id] && charMeta[id].name || (id === 'main' ? '' : ''); } catch (e) { return ''; } }
    function useOver() {
        return '<details class="dc-help"><summary>단가 고치기</summary><p class="desc">한 줄에 하나: <code>모델이름(일부) 입력 출력</code> (달러 / 100만 토큰). <code>환율 1450</code> 처럼 원 환율도 바꿀 수 있어요. 이 기기에만 저장돼요. 기본값은 2026년 12월 Gemini API 표준 가격이고, 생각 토큰은 출력 값으로, 캐시로 읽은 입력은 1/10로 셌어요. 실제 청구액과 조금 다를 수 있어요.</p>' +
            '<textarea id="useOver" rows="3" placeholder="gemini-3-flash 0.5 3&#10;환율 1450">' + esc(useLsGet('price_over')) + '</textarea>' +
            '<div class="btns"><button type="button" class="btn small" id="useOverSave">적용</button></div>' +
            '<p class="desc">기본 단가: ' + PRICE0.map(function (p) { return esc(p[0]) + ' ' + p[1] + '/' + p[2]; }).join(' · ') + '</p></details>';
    }
    function useBind() { var b = $('#useOverSave'); if (b) b.onclick = function () { useLsSet('price_over', $('#useOver').value.trim()); useRender(); toast('단가를 바꿨어요', 1500); }; }

    function renderSettings() {
        if (!draft) { draft = merged(); orig = clone(draft); }
        var mem = store.memory || {}, view = store.chat.filter(function (r) { return !(r.from === 'me' && !visible(r.text) && !r.img); });
        var shorts = store.short || [], sUpto = [mem.upto || ''].concat(shorts.map(function (b) { return b.upto || ''; })).sort().pop();
        var doneTurns = {}; view.concat(store.rp || []).forEach(function (r) { if (r.from === 'ai' && r.at > sUpto) doneTurns[r.at] = 1; });
        var left = Math.max(0, +C('short_every') - Object.keys(doneTurns).length);
        var h = [];
        h.push('<p class="note">프롬프트 어디서든 <code>{ai}</code> <code>{user}</code>는 이름으로 바뀌어요. <code>{user}이(가)</code>처럼 쓰면 조사도 맞춰져요.</p>');

        // 1. 프로필
        h.push('<details class="card" open><summary>프로필</summary>' +
            '<div class="row-prof"><img class="av" id="setAv" src="theme/profile.png" alt=""><div class="btns"><button class="btn small" id="pickAv">프사 바꾸기</button>' +
            '<button class="btn small" id="clearAv">기본 그림</button><input type="file" id="avIn" accept="image/*" hidden></div></div>' +
            '<div class="grid2">' + fld('ai_name', 'AI 이름 (카톡 이름)', '', 'text') + fld('user_name', 'AI가 나를 부를 이름', '', 'text') + '</div>' +
            fld('ai_real_name', '캐릭터 실제 이름', '단기 · 장기 기억 같은 기록엔 이 이름으로 적어요. 카톡 이름은 채팅방 · 알림 · 위젯에만 보여요. 비우면 카톡 이름 그대로', 'text', { ph: '예: 성유진' }) + '<br>' +
            fld('timezone', '시간대', '이 기기의 시간대: ' + esc(deviceTZ()) + ' (같아야 해요)', 'text', { ph: 'Asia/Seoul' }) +
            '<div class="grid2">' + fld('weather_ai', '캐릭터가 있는 곳', '', 'text', { ph: '예: 서울 마포' }) + fld('weather_user', '내가 있는 곳', '', 'text', { ph: '예: 부산' }) + '</div>' +
            '<p class="desc">적어 두면 그곳의 실제 날씨를 카톡 · 선톡 · 통화 · 편지 · 상태메시지에 반영해요. 도시 이름이나 \'위도,경도\'. 비우면 안 써요. 같은 곳이면 하나만 적어도 돼요.</p>' +
            fld('loc_auto', '내가 있는 곳은 휴대폰 GPS로', '앱을 열 때마다 이 휴대폰 위치(약 1km 단위)를 잠가서 올려요. 위의 \'내가 있는 곳\' 대신 써요', 'chk') +
            '<div class="st-state" id="gpsState">' + gpsInfo() + '</div><div class="btns"><button class="btn small" id="gpsNow">지금 위치 올리기</button></div>' +
            '<div class="fld"><div class="lbl">상태메시지</div><p class="desc">캐릭터가 요즘 기분이나 대화를 보고 2~5일에 한 번씩 아무 때나 알아서 바꿔요. 채팅방에서 프사를 누르면 보여요.</p>' +
            '<div class="st-state" id="stState">' + statusInfo() + '</div><div class="btns"><button class="btn small" id="stNow">지금 바꾸기</button></div></div>' +
            fld('status_auto', '상태메시지 자동으로 바꾸기', '', 'chk') + '</details>');

        // 2. 캐릭터
        h.push('<details class="card" open><summary>캐릭터<span class="sum-sub">설명 · 세계관 · 첫 메시지 · 예시</span></summary>' +
            '<div class="btns" style="margin-bottom:12px"><button class="btn small" id="importCard">캐릭터 카드 가져오기</button><button class="btn small" id="exportCard">내보내기</button>' +
            '<input type="file" id="cardIn" accept=".json,.png,application/json,image/png" hidden></div>' +
            fld('prompt.character', '캐릭터 설명', '성격·관계·말투·외모·배경 등. 캐릭터 프롬프트를 통째로 붙여 넣어도 돼요.', 'area', { big: true }) +
            fld('prompt.scenario', '상황 · 세계관', '둘이 어떤 상황·세계에 있는지 (선택)', 'area') +
            fld('prompt.first', '첫 메시지', '대화가 비어 있을 때 {ai}이(가) 먼저 보내는 말. 줄마다 말풍선 하나.', 'area') +
            fld('prompt.examples', '말투 예시', '예시 대화 (선택)', 'area') +
            fld('lang', '기본 언어', '이 캐릭터가 메시지 · 편지 · 행동을 이 언어로 써요 (다음 답장부터). 내가 한국어로 보내도 이 언어로 답해요.', 'sel',
                { options: [['ko', '한국어'], ['en', '영어 (English)'], ['ja', '일본어 (日本語)'], ['zh', '중국어 (中文)'], ['es', '스페인어 (Español)'], ['fr', '프랑스어 (Français)'], ['de', '독일어 (Deutsch)']] }) +
            fld('translate', '번역 보이기', '켜면 다음 답장부터 캐릭터의 외국어 말풍선 밑에 한국어 번역이, 내 말풍선은 캐릭터 언어(한국어 캐릭터면 영어) 번역이 크게, 내가 쓴 말이 밑에 작게 나와요. 내 번역은 답장이 올 때 같이 붙어요. 번역에 AI를 한 번 더 써요.', 'chk') + '</details>');


        // 3. 페르소나
        h.push('<details class="card"><summary>페르소나<span class="sum-sub">나에 대해</span></summary>' +
            fld('prompt.user', '나에 대해', '{ai}이(가) 알아야 할 내 정보 (선택)', 'area', { big: true }) + '</details>');

        // 4. 프롬프트 · 문체
        h.push('<details class="card"><summary>프롬프트 · 문체<span class="sum-sub">시스템 · 문체 · 형식 · 규칙</span></summary>' +
            fld('prompt.main', '메인 프롬프트', '모든 지시의 맨 앞에 들어가는 시스템 프롬프트 (선택)', 'area') +
            fld('prompt.style', '문체', '말투·어조·문장 길이·이모티콘·맞춤법 습관 등', 'area', { ph: '예: 반말. 짧게 끊어 말함. ㅋㅋ 자주 씀. 물음표 대신 마침표.' }) +
            fld('prompt.format', '형식 규칙', '출력 형식. 비우면 기본 규칙', 'area', { ph: PH.format }) +
            fld('prompt.rules', '절대 규칙', '어떤 경우에도 지킬 것 (선택)', 'area') +
            fld('prompt.note', '작가 노트', '대화 바로 뒤, 매 답장 직전에 들어가는 지시 (가장 강하게 반영)', 'area') +
            fld('prompt.chat', '메시지 쓰는 법', '', 'area', { ph: PH.chat }) +
            fld('prompt.letter', '편지 쓰는 법', '', 'area', { ph: PH.letter }) +
            fld('prompt.reply', '편지 답글 쓰는 법', '', 'area', { ph: PH.reply }) +
            fld('prompt.photo', '사진 규칙', '사진을 아예 안 보내게 하려면 "사진은 보내지 마."', 'area', { ph: PH.photo }) + '</details>');

        // 5. 로어북
        h.push('<details class="card" id="loreCard"><summary>로어북<span class="sum-sub">' + (draft.lorebook || []).length + '개</span></summary>' +
            '<p class="desc">최근 대화에 키워드가 나오면 그 항목이 프롬프트에 들어가요. "항상"은 키워드 없이 늘 들어가요.</p>' +
            '<div class="grid2" style="margin-bottom:12px">' + fld('lore_scan', '훑을 최근 메시지 수', '', 'num', { min: 1, max: 100 }) + fld('lore_budget', '로어북 최대 글자', '', 'num', { min: 200, max: 50000, step: 100 }) + '</div>' +
            '<div id="loreList"></div><button class="btn small" id="loreAdd">＋ 항목 추가</button></details>');

        // 6. 정규식
        h.push('<details class="card" id="rxCard"><summary>정규식<span class="sum-sub">' + (draft.regex || []).length + '개</span></summary>' +
            '<p class="desc">AI 답을 저장하기 전에 찾아 바꿔요. 바꿀 말에 <code>$1</code> 사용 가능, 플래그는 i · s · m.</p>' +
            '<div id="rxList"></div><button class="btn small" id="rxAdd">＋ 규칙 추가</button></details>');

        // 행동 (직접 만나서)
        var THK = [['', '메시지와 같게']].concat(THINK);
        h.push('<details class="card"><summary>행동<span class="sum-sub">직접 만나서 · 롤플레이</span></summary>' +
            '<p class="desc">행동 탭은 카톡과 캐릭터·로어북·페르소나·기억을 함께 써요. 최근 카톡을 보고 이어지고, 카톡도 최근에 만난 장면을 알아요.</p>' +
            fld('rp.user_note', '유저노트', '지금 상황·장소·관계, 내 캐릭터 설정 등 행동에서 꼭 반영할 것', 'area', { big: true }) +
            fld('rp.style', '출력 문체', '행동에서의 문체 (예: 소설체, 3인칭 지문, 감각 묘사 위주, 대사는 짧게)', 'area') +
            fld('rp.note', '작가 노트', '매 장면 직전에 넣는 지시 (가장 강하게 반영)', 'area') +
            fld('rp.format', '장면 형식 규칙', '비우면 기본: *지문* + 대사, 내 행동은 대신 쓰지 않음', 'area', { ph: '- 행동·표정·분위기는 *별표* 안에 3인칭 지문으로, 말은 별표 밖에.\n- {user}의 말·행동은 대신 쓰지 마.' }) +
            fld('rp.cmds', '단축어', '한 줄에 하나, <code>!키 = 지시</code>. 행동에서 <code>!키 추가요청</code>으로 써요. 비우면 기본 !설 !롬 !만남 !사칭', 'area', { ph: RP_CMDS }) +
            fld('rp.first', '첫 장면', '행동이 비어 있을 때 {ai}이(가) 먼저 쓰는 장면', 'area') +
            fld('rp.len_on', '출력 길이 지침 쓰기', '', 'chk') +
            '<div class="grid2">' + fld('rp.len_min', '최소 글자', '', 'num', { min: 50, max: 10000, step: 50 }) + fld('rp.len_max', '최대 글자', '', 'num', { min: 50, max: 20000, step: 50 }) +
            fld('rp.max_tokens', '최대 토큰', '', 'num', { min: 1024, max: 65536, step: 1024 }) +
            fld('rp.think', '생각 단계', '', 'sel', { options: THK }) +
            fld('rp.history', '기억할 장면 수', '최근 N개', 'num', { min: 4, max: 100 }) +
            fld('rp.kakao', '참고할 카톡 수', '최근 N개', 'num', { min: 0, max: 100 }) + '</div><br>' +
            fld('rp.web', '웹 검색 (Gemini만)', '', 'chk') +
            fld('rp.models', '행동용 모델', '비우면 메시지용 모델. 긴 글이라 좋은 모델 추천 (한 줄에 하나)', 'lines', { ph: '예: gemini-4-carbon' }) + '</details>');

        // 보이스톡 · 페이스톡
        var VOICES = [['Algieba', 'Algieba · 매끄럽고 부드러운 저음 (추천)'], ['Enceladus', 'Enceladus · 숨결 섞인 낮은 목소리 (추천)'], ['Charon', 'Charon · 차분한 중저음'],
                      ['Umbriel', 'Umbriel · 느긋하고 편안한 저음'], ['Iapetus', 'Iapetus · 또렷한 중저음'], ['Algenib', 'Algenib · 살짝 거친 허스키'],
                      ['Orus', 'Orus · 단단한 목소리'], ['Alnilam', 'Alnilam · 단단하고 힘 있는'], ['Schedar', 'Schedar · 고른 톤'], ['Sadaltager', 'Sadaltager · 지적인 톤'],
                      ['Zubenelgenubi', 'Zubenelgenubi · 캐주얼'], ['Achird', 'Achird · 친근한'], ['Rasalgethi', 'Rasalgethi · 설명하는 톤'], ['Fenrir', 'Fenrir · 들뜬'], ['Puck', 'Puck · 밝은'],
                      ['Sulafat', 'Sulafat · 따뜻한'], ['Gacrux', 'Gacrux · 성숙한'], ['Vindemiatrix', 'Vindemiatrix · 다정한'], ['Achernar', 'Achernar · 부드러운'], ['Despina', 'Despina · 매끄러운'],
                      ['Kore', 'Kore · 단단한'], ['Aoede', 'Aoede · 산뜻한'], ['Leda', 'Leda · 어린'], ['Zephyr', 'Zephyr · 밝은'], ['Callirrhoe', 'Callirrhoe · 편안한'],
                      ['Autonoe', 'Autonoe · 밝은'], ['Erinome', 'Erinome · 또렷한'], ['Laomedeia', 'Laomedeia · 경쾌한'], ['Pulcherrima', 'Pulcherrima · 적극적인'], ['Sadachbia', 'Sadachbia · 생기 있는']];
        h.push('<details class="card"><summary>보이스톡 · 페이스톡<span class="sum-sub">실시간 통화</span></summary>' +
            '<p class="desc">통화는 구글 Gemini Live(실시간 음성)에 브라우저가 직접 연결돼요. 걸 때마다 Actions가 1회용 임시 키를 만들어서 연결까지 20~40초 걸려요. ' +
            '버텍스(VERTEX_JSON · 구글 클라우드 크레딧) 또는 AI Studio 키(GEMINI_API_KEY) 중 하나로 연결해요.</p>' +
            fld('call_provider', '통화에 쓸 곳', '자동: ElevenLabs(에이전트 ID가 있으면) → 버텍스 → AI Studio', 'sel', { options: [['auto', '자동'], ['eleven', 'ElevenLabs (가장 자연스러운 목소리)'], ['vertex', '버텍스 (클라우드 크레딧)'], ['studio', 'AI Studio 키']] }) +
            fld('eleven_agent', 'ElevenLabs 에이전트 ID', 'ElevenLabs → Agents → 만든 에이전트의 ID (agent_…). Secret ELEVENLABS_API_KEY 도 필요해요', 'text', { ph: 'agent_…' }) +
            fld('eleven_voice', 'ElevenLabs 목소리 ID (선택)', '비우면 에이전트에서 고른 목소리. 여기서 바꾸려면 에이전트 Security → Overrides 에서 Voice 를 켜야 해요', 'text') +
            '<div class="grid2">' + fld('call_first_out', '내가 걸었을 때 첫마디', '', 'text') + fld('call_first_in', '캐릭터가 걸었을 때 첫마디', '', 'text') + '</div><br>' +
            fld('call_wait', '대답 속도', '내가 말을 멈추고 얼마나 기다렸다가 대답할지. 빠를수록 자연스럽지만, 말하다 잠깐 쉬어도 끼어들 수 있어요', 'sel', { options: [['300', '아주 빠르게'], ['450', '빠르게'], ['700', '보통'], ['1000', '느긋하게']] }) +
            fld('call_bargein', '캐릭터가 말하는 중에 끼어들기 허용 (이어폰 쓸 때만 추천. 스피커로 하면 캐릭터 목소리가 마이크로 다시 들어가 말이 자꾸 끊겨요)', '', 'chk') +
            fld('call_face', '페이스톡', 'ElevenLabs는 카메라를 못 봐요. 화면을 보게 하려면 페이스톡만 구글로', 'sel', { options: [['same', '보이스톡과 같게'], ['google', '페이스톡은 구글 (화면 보기)']] }) +
            fld('call_location', '버텍스 통화 지역', '안 되면 global 이나 다른 지역으로', 'text', { ph: 'us-central1' }) +
            fld('call_model', '통화 모델', 'AI Studio의 Live(실시간) 모델 이름', 'text', { ph: DEF.call_model }) +
            fld('call_voice', '목소리', '위쪽이 낮은 목소리예요. 이름만 보고 고르기 어려우면 몇 개 바꿔 가며 걸어 보세요. 톤·속도는 통화 노트로 더 조절돼요.', 'sel', { options: VOICES.concat(VOICES.some(function (v) { return v[0] === draft.call_voice; }) || !draft.call_voice ? [] : [[draft.call_voice, draft.call_voice]]) }) +
            fld('call_ai', '캐릭터가 먼저 전화 걸기', '카톡·먼저 연락하기 중에 가끔 [보이스톡]/[페이스톡]을 걸어요', 'sel', { options: [['off', '끄기'], ['some', '가끔']] }) +
            fld('call_captions', '통화 중 자막 보이기', '', 'chk') +
            fld('call_note', '통화 노트', '통화할 때만 쓰는 지시 (예: 목소리 톤, 말 빠르기, 부르는 호칭)', 'area') + '</details>');

        // 먼저 연락하기
        h.push('<details class="card"><summary>먼저 연락하기<span class="sum-sub">' + (draft.nudge ? '켜짐' : '꺼짐') + '</span></summary>' +
            '<p class="desc">한동안 연락이 없으면 {ai}이(가) 먼저 메시지를 보내요. 한 시간마다 확인하고, 조건이 맞아도 매번 바로 보내진 않아요 (자연스럽게). 알림을 켜 두면 폰으로 와요.</p>' +
            fld('nudge', '먼저 연락하기 켜기', '', 'chk') +
            fld('nudge_mode', '방식', '', 'sel', { options: [['gap', '오래 연락이 없을 때만'], ['free', '자유: 답장·시간 상관없이 아무 때나']] }) +
            fld('nudge_per_day', '자유 모드: 하루 평균 몇 번', '무작위 시각에 이 정도 (하루 최대를 넘지 않음)', 'num', { min: 1, max: 10, step: 0.5 }) +
            '<div class="grid2">' + fld('nudge_hours', '연락 없는 시간', '"오래 연락이 없을 때만" 방식에서 이 시간이 지나면', 'num', { min: 1, max: 72, step: 0.5 }) +
            fld('nudge_max', '하루 최대', '번', 'num', { min: 1, max: 10 }) + '</div><br>' +
            fld('nudge_quiet', '방해 금지 시간', '이 시간엔 안 보냄. 예: 0-8 (자정~아침 8시), 23-7. 비우면 밤에도 보냄', 'text', { ph: '0-8' }) +
            '<p class="note">정확한 시각에 오게 하려면 구글 <b>Cloud Scheduler</b>를 한 번 설정해 주세요 (README의 "먼저 연락하기 정확하게"). 설정 전엔 GitHub 예약으로 가끔만 확인해요.</p>' +
            fld('prompt.nudge', '먼저 보낼 때 쓰는 법', '', 'area', { ph: '{user}이(가) 한동안 연락이 없어서 {ai}이(가) 먼저 메시지를 보내는 상황이야. 안부, 하던 이야기, 갑자기 생각난 것 등...' }) + '</details>');

        // 둘만 보는 SNS
        h.push(names('<details class="card"><summary>SNS (피드)<span class="sum-sub">' + (draft.feed_auto ? '캐릭터도 올림' : '나만 올림') + (draft.feed_img ? ' · AI 사진' : '') + '</span></summary>' +
            '<p class="desc">아래 탭의 <b>피드</b>는 {ai}와(과) 둘만 보는 SNS예요. 게시물 · 마음 · 댓글 · 답글을 서로 달아요. 내가 올리거나 댓글을 달면 {ai}이(가) 보고 반응해요.</p>' +
            fld('feed_lang', '인스타 언어', '{ai}의 게시물 · 댓글 · 답글 · 프로필을 이 언어로 써요. 비우면 기본 언어(캐릭터 탭)를 따라가요.', 'sel',
                { options: [['', '기본 언어 따라가기'], ['ko', '한국어'], ['en', '영어 (English)'], ['ja', '일본어 (日本語)'], ['zh', '중국어 (中文)'], ['es', '스페인어 (Español)'], ['fr', '프랑스어 (Français)'], ['de', '독일어 (Deutsch)']] }) +
            fld('feed_tr', '외국어면 한국어 번역 같이 보기', '게시물 글 · 댓글 밑에 작게 나와요', 'chk') +
            fld('feed_auto', '{ai}도 알아서 게시물 올리기 (하루 0~2개쯤, 밤엔 안 올림)', '', 'chk') +
            fld('feed_img', '{ai}의 게시물 사진을 AI로 진짜 그리기 (나노바나나)', '', 'chk') +
            '<p class="desc">끄면 어떤 사진인지 글로 보여 주는 사진 카드로 올려요. 켜면 Gemini 이미지 모델로 실제 사진을 만들어요. 프사가 있으면 {ai}이(가) 나오는 사진은 프사와 같은 사람으로 그려요. ' +
            '이미지 모델은 무료 한도가 없거나 아주 적을 수 있어요 (AI Studio 결제 · 버텍스 필요). 실패하면 사진 카드로 올라가요.</p>' +
            fld('chat_img', '카톡에서 보내는 사진도 AI로 진짜 만들기', '{ai}이(가) 채팅에서 사진을 보낼 때 사진 카드 대신 실제 사진을 만들어 보내요. 답장이 10~30초쯤 늦어질 수 있고, 실패하면 사진 카드로 와요. 아래 이미지 모델 · 외형 · 참고 사진을 같이 써요.', 'chk') +
            '<div class="fld"><label>이미지 모델</label><p class="desc">켠 것만 위에서부터 차례로 써요 (앞 모델이 실패하면 다음). ↑ 로 순서를 바꿔요. 다 끄면 기본 순서로 해요. 이름이 바뀐 새 모델은 아래에 직접 넣어요.</p>' +
            '<div class="imgm" id="imgmList"></div><div class="imgm-add"><input type="text" id="imgmNew" placeholder="직접 추가: 모델 이름"><button type="button" class="btn small" id="imgmAdd">추가</button></div></div>' +
            fld('img_note', 'AI 사진 주의사항', 'AI로 사진을 만들 때마다 꼭 지키게 해요 (캐릭터 사진 · 내 사진 모두). 메인 프롬프트 · 캐릭터 · 세계관 · 로어북도 같이 보내서 그 세계에 맞는 사진으로 만들어요.', 'area', { ph: '예: 현대 서울 배경. 분장실 · 촬영장 · 무대 · 스튜디오 사진 금지, 늘 평범한 일상 사진. 교복 금지. 담배 안 나오게.' }) +
            fld('user_look', '{user}의 외형 (내 사진 만들 때)', '사진 보내기 · 게시물 올리기에서 “AI로 만들기”로 {user}이(가) 나오는 사진을 만들 때 이 모습으로 그려요.', 'area', { ph: '예: 20대 초반 한국인 여자, 긴 갈색 생머리, 앞머리, 160cm, 주로 니트 · 청바지' }) +
            fld('prompt.post', '게시물 쓰는 법', '비우면 기본 (일상 · SNS 말투 · 해시태그 0~3개)', 'area', { ph: '예: 사진은 주로 카페 · 하늘 · 고양이. 해시태그는 안 씀.' }) +
            fld('prompt.feed', '댓글 쓰는 법', '비우면 기본', 'area', { ph: '예: 댓글엔 이모지를 자주 씀.' }) +
            fld('feed_look', '{ai}의 고정 외형', 'AI 사진에 {ai}이(가) 나올 때 늘 이 모습으로 그려요. 게시물 사진 설명에도 써요.', 'area', { ph: '예: 20대 중반 한국인 남자, 키 180cm, 검은 단발 웨이브 머리, 쌍꺼풀 없는 눈, 왼쪽 눈 밑 점, 마른 체형, 주로 오버핏 니트 · 검은 슬랙스, 은색 반지' }) +
            fld('feed_rel', '{ai}의 인스타 관계', '한 줄에 한 명: @아이디 : 관계. 댓글 · 디엠 · 태그에서 이 아이디를 보면 {ai}이(가) 누군지 알아보고 이 관계대로 대해요 (zzunsta · 친구 사이트 계정 모두).', 'area', { ph: '@syndrome : 뱅가드 2팀 팀장, 동경함, 잔소리꾼' }) + '<div class="bonds" data-bfor="f_feed_rel"></div>' +
            '<div class="fld"><span class="lbl">외형 참고 사진 <small class="cnt">최대 3장</small></span><p class="desc">얼굴 · 머리 · 분위기를 이 사진들과 같게 만들어요. 비우면 프사를 써요. 그림 · 애니 사진이어도 결과는 실사로 나와요.</p>' +
            '<div class="ref-grid" id="refGrid"></div><input type="file" id="refIn" accept="image/*" multiple hidden></div>' + '</details>'));

        // 7. AI 옵션
        h.push('<details class="card"' + (cfgExists ? '' : ' open') + '><summary>AI 옵션<span class="sum-sub">모델 · 생각 · 샘플링 · 한도</span></summary>' +
            '<p class="desc">모델 이름(ID)을 복사해 넣으세요. AI Studio 키는 AI Studio 모델 목록, 버텍스는 Vertex AI Model Garden의 ID (Claude도 됨: claude-opus-5-5). 한 줄에 하나, 위에서부터 시도해요. Claude엔 창의성·top_p·top_k가 적용되지 않아요.</p>' +
            '<div class="grid2">' + fld('provider', '먼저 쓸 곳', 'Secret이 둘 다 있을 때', 'sel', { options: [['vertex', '버텍스 (VERTEX_JSON)'], ['vertex_only', '버텍스만 (실패해도 AI Studio 키로 안 넘어감)'], ['studio', 'AI Studio (GEMINI_API_KEY)']] }) +
            fld('vertex_location', '버텍스 지역', '쉼표로 여러 개: 한도(429) 걸리면 다음 지역. 예: global, us-central1', 'text', { ph: 'global, us-central1' }) + '</div><br>' +
            '<div class="grid2">' + fld('models.light', '메시지용 모델', '메시지·답글·기억', 'lines', { ph: '예: gemini-2.5-flash' }) + fld('models.main', '편지용 모델', '', 'lines', { ph: '예: gemini-2.5-pro' }) + '</div><br>' +
            '<p class="desc">생각 단계: 높을수록 깊지만 느리고 무료 한도를 빨리 써요.</p>' +
            '<div class="grid2">' + fld('think.chat', '생각 (메시지)', '', 'sel', { options: THINK }) + fld('think.letter', '생각 (편지)', '', 'sel', { options: THINK }) + '</div><br>' +
            '<div class="grid2">' +
            fld('temperature', '창의성 (temperature)', '0~2', 'num', { min: 0, max: 2, step: 0.05 }) +
            fld('top_p', 'top_p', '0~1', 'num', { min: 0, max: 1, step: 0.01 }) +
            fld('top_k', 'top_k', '0 = 안 씀', 'num', { min: 0, max: 200 }) +
            fld('max_bubbles', '말풍선 최대 개수', '상한일 뿐, 매번 이만큼 오진 않아요', 'num', { min: 1, max: 8 }) +
            fld('max_tokens_chat', '최대 출력 토큰 (메시지)', '', 'num', { min: 256, max: 65536, step: 256 }) +
            fld('max_tokens_letter', '최대 출력 토큰 (편지)', '', 'num', { min: 256, max: 65536, step: 256 }) +
            fld('max_chat_replies_per_day', '하루 답장 한도', '', 'num', { min: 1, max: 1000 }) +
            fld('max_letter_replies', '편지 답글 한도', '편지 한 통에', 'num', { min: 0, max: 50 }) +
            fld('short_every', '단기 기억 생성 주기', 'N턴마다', 'num', { min: 2, max: 100 }) +
            fld('short_count', '단기 기억 활성화 개수', '넘으면 장기로', 'num', { min: 1, max: 50 }) +
            fld('short_chars', '대화 당 요약 글자 수', '자 / 턴', 'num', { min: 30, max: 600, step: 10 }) +
            fld('memory_chars', '장기 기억 길이', '자', 'num', { min: 100, max: 8000, step: 50 }) +
            fld('history', '읽을 대화 (개)', '최근 N개', 'num', { min: 4, max: 300 }) +
            fld('history_days', '읽을 대화 (일)', '최근 N일', 'num', { min: 0.5, max: 90, step: 0.5 }) +
            '</div>' + fld('short_style', '단답 · 잘게 끊어 보내기 섞기', '응 / ㅇㅇ 같은 단답이나 어 / 아니 / 그게 아니라 처럼 끊어 보내는 답장을 가끔 섞어요', 'sel', { options: [['off', '끄기'], ['some', '가끔'], ['often', '자주']] }) +
            fld('one_sentence', '말풍선 하나에 한 문장씩 끊기', '', 'chk') +
            fld('web_search', '웹 검색 (Gemini만 · 최신 정보를 찾아서 답에 반영)', '', 'chk') +
            fld('safety', '안전 필터 (Gemini)', '구글이 공식으로 조절하게 해 주는 필터예요. 꺼도 모델 자체의 이용 정책은 그대로 적용돼요. Claude에는 해당 없음.', 'sel',
                { options: [['off', '끄기 (기본)'], ['high', '높은 위험만 막기'], ['medium', '보통 이상 막기']] }) +
            fld('youtube', '유튜브 링크를 보내면 영상을 직접 보기 (Gemini만 · 한도/크레딧을 많이 씀)', '', 'chk') +
            fld('youtube_minutes', '영상은 앞에서부터 몇 분까지 볼지', '길수록 비싸요', 'num', { min: 1, max: 60 }) + '</details>');

        // 8. 기억
        h.push('<details class="card"><summary>기억<span class="sum-sub">단기 ' + shorts.length + '개 · 다음 정리까지 ' + left + '턴</span></summary>' +
            '<p class="desc">N턴마다 그 구간을 요약해 <b>단기 기억</b>을 하나 만들어요. 단기 기억이 활성화 개수를 넘으면 오래된 것부터 <b>장기 기억</b>에 합쳐요. (채팅 설정 → 단기 기억 설정)</p>' +
            '<div class="fld"><label>장기 기억<span class="cnt">' + (mem.edited ? '직접 고침 · ' : '') + (mem.at ? timeLabel(mem.at) + ' ' + mem.at.slice(0, 10) : '') + '</span></label>' +
            '<textarea id="memTa" class="big">' + esc(mem.summary || '') + '</textarea></div>' +
            '<div class="fld"><div class="lbl">단기 기억 (오래된 순)</div>' + (shorts.length ? shorts.map(function (b) {
                return '<div class="reply"><div class="by">' + esc((b.from || '').slice(5, 16).replace('T', ' ')) + ' ~ ' + esc((b.upto || '').slice(5, 16).replace('T', ' ')) +
                    ' <button class="btn small danger" data-sdel="' + esc(b.id) + '" style="float:right;padding:1px 8px">삭제</button></div>' + esc(b.summary) + '</div>';
            }).join('') : '<p class="muted">아직 없어요.</p>') + '</div>' +
            '<div class="btns"><button class="btn small primary" id="memSave">기억 저장</button><button class="btn small" id="memRun">지금 다시 정리</button>' +
            '<button class="btn small danger" id="newChat">대화 새로 시작</button></div>' +
            ((store.memory_log || []).length ? '<details style="margin-top:12px"><summary class="desc">지난 기억 ' + store.memory_log.length + '개</summary>' +
                store.memory_log.slice().reverse().map(function (x) { return '<div class="reply"><div class="by">' + esc((x.at || '').slice(0, 16).replace('T', ' ')) + '</div>' + esc(x.summary) + '</div>'; }).join('') + '</details>' : '') +
            '</details>');

        // 9. 보관함
        h.push('<details class="card" id="archCard"><summary>보관함<span class="sum-sub">지난달까지 대화</span></summary><div id="archList" class="muted">여는 중…</div></details>');
        h.push('<details class="card" id="useCard"><summary>사용량 · 비용<span class="sum-sub">모델 · 토큰 · 추정 비용</span></summary><div id="useBox" class="muted">여는 중…</div></details>');

        h.push(window.Theme ? Theme.card() : '');
        h.push(window.Deco ? Deco.card() : '');
        h.push(window.Stk ? Stk.card() : '');
        // 위젯 (Scriptable)
        h.push('<details class="card"><summary>위젯<span class="sum-sub">홈 화면 · 잠금 화면 (Scriptable)</span></summary>' +
            '<p class="desc">아이폰 홈 화면에 ' + esc(C('ai_name') || 'AI') + '의 <b>지금</b>(하는 일 · 있는 곳 · 기분 · 속마음 · 보고 싶은 정도) · 우리 할 일 · 둘의 날씨와 거리 · 만난 지 며칠째를 띄워요. 15~30분마다 iOS가 알아서 새로 고쳐요.</p>' +
            '<ol class="wg-steps"><li>App Store에서 <b>Scriptable</b>을 설치해요.</li>' +
            '<li><b>스크립트 복사</b> → Scriptable 열고 오른쪽 위 <b>+</b> → 붙여 넣기 → 위쪽 제목을 눌러 이름을 <b>톡 위젯</b>으로.</li>' +
            '<li><b>열쇠 복사</b> → Scriptable에서 ▶︎로 한 번 실행 → 열쇠 칸에 붙여 넣고 저장. (열쇠는 아이폰 키체인에만 저장돼요)</li>' +
            '<li>홈 화면을 길게 눌러 <b>+</b> → Scriptable → 크기 고르기(작게 · 중간 · 크게, 잠금 화면도 돼요) → 추가한 위젯을 길게 눌러 <b>위젯 편집</b> → Script: <b>톡 위젯</b>.</li></ol>' +
            '<div class="btns"><button class="btn small primary" id="wgScript">스크립트 복사</button><button class="btn small" id="wgKey">열쇠 복사</button></div>' +
            '<p class="desc">열쇠가 있으면 대화를 볼 수 있으니 복사한 다음엔 다른 데 붙여 넣지 마세요.</p><p class="desc" id="wgKid"></p>' +
            wgColorsHTML() +
            fld('wcss', '위젯 CSS', '진짜 CSS 를 아이폰 위젯에 맞게 비슷하게 읽어서 입혀요 (Scriptable 은 원래 CSS 를 못 써서 자주 쓰는 속성만 돼요). 위 색보다 나중에 적용돼요.', 'area', { ph: "/* 예시 */\n.widget { background: linear-gradient(#fff0f5, #ffd6e7); }\n.now { background: rgba(255,255,255,.7); border: 2px solid #ff8fb1; border-radius: 22px; }\n.doing { font-size: 17px; color: #5a2340; }\n.heart { color: #ff3366; }\n.medium .think { display: none; }" }) +
            '<details class="dc-help"><summary>위젯 클래스 · 속성 보기</summary><table><tr><td><code>.widget</code></td><td>위젯 전체 (배경 · padding · background-image)</td></tr><tr><td><code>.header</code></td><td>위쪽 줄 (프사 · 이름 · D+)</td></tr><tr><td><code>.avatar</code></td><td>프사 (width · border-radius)</td></tr><tr><td><code>.name / .status</code></td><td>이름 / 상태메시지</td></tr><tr><td><code>.dday</code></td><td>D+ 칩 (배경 · 글자색)</td></tr><tr><td><code>.now</code></td><td>지금 카드 (상자)</td></tr><tr><td><code>.now-label / .now-time</code></td><td>"지금 OO은" / "몇 분 전"</td></tr><tr><td><code>.doing / .place</code></td><td>하는 일 / 있는 곳</td></tr><tr><td><code>.think</code></td><td>속마음 한 줄</td></tr><tr><td><code>.mood</code></td><td>기분 칩</td></tr><tr><td><code>.miss</code></td><td>"보고 싶음" 글자</td></tr><tr><td><code>.hearts / .heart / .heart-empty</code></td><td>하트 줄 / 찬 하트 / 빈 하트</td></tr><tr><td><code>.song</code></td><td>오늘의 노래 카드 (상자)</td></tr><tr><td><code>.song-cover / .song-play</code></td><td>앨범 그림 / 재생 아이콘</td></tr><tr><td><code>.song-label / .song-title / .song-artist / .song-say</code></td><td>노래 글자들</td></tr><tr><td><code>.todos / .todo-title / .todo-left</code></td><td>할 일 묶음 / 제목 / 남은 개수</td></tr><tr><td><code>.todo / .todo-done / .todo-icon / .todo-by</code></td><td>할 일 줄 / 끝낸 것 / 동그라미 / 누가 넣었는지</td></tr><tr><td><code>.footer</code></td><td>맨 아래 줄</td></tr><tr><td><code>.weather / .weather-icon</code></td><td>날씨 글자 / 아이콘</td></tr><tr><td><code>.distance / .last-talk</code></td><td>거리 / 마지막 연락</td></tr><tr><td><code>.small .X / .medium .X / .large .X</code></td><td>그 크기 위젯에서만</td></tr></table><p class="desc"><b>되는 속성</b>: background (색 · linear-gradient(to right, 색, 색)) · background-image: url(https://…) (.widget 만) · color · border (2px solid 색) · border-color · border-width · border-radius · padding · font-size · font-weight · font-family (아이폰 글꼴 이름 · rounded) · opacity · text-align · max-lines · width (그림) · display: none (숨기기)</p></details>' +
            fld('wg_name', '위젯에 보일 이름', '‘지금 OO는’ · ‘OO의 추천’처럼 위젯에서 부르는 이름. 비우면 실제 이름 (없으면 카톡 이름)', 'text', { ph: '예: 자기 · 애기' }) +
            fld('anniv', '처음 만난 날 (D+)', '비우면 첫 대화 날부터 세요', 'text', { ph: '2026-01-01' }) +
            fld('now_auto', '캐릭터의 지금 · 속마음 정하기', '2~4시간마다 캐릭터 설정 · 시각 · 날씨 · 최근 대화를 보고 AI가 한 번 정해요 (가벼운 모델로 하루 6~10번)', 'chk') +
            fld('song_auto', '오늘의 노래', '아침마다 캐릭터가 실제로 있는 곡을 하나 골라요 (검색해서 확인). 위젯에서 누르면 스포티파이로 열려요. 위젯 편집 → Parameter 에 노래 라고 쓰면 노래만 크게 보여요', 'chk') +
            ((store.song || {}).title ? '<div class="st-state"><b>' + esc(store.song.title + ' — ' + store.song.artist) + '</b><small>' + esc(store.song.say || '') + (store.song.url ? ' · <a href="' + esc(store.song.url) + '" target="_blank" rel="noopener">스포티파이</a>' : '') + '</small></div>' : '') +
            ((store.now || {}).doing ? '<div class="st-state"><b>' + esc(store.now.doing + (store.now.place ? ' · ' + store.now.place : '')) + '</b><small>' + esc(store.now.think || '') + '</small></div>' : '') + '</details>');
        // 오류 · 버그 제보 (공용 서버로 · 서버 관리자에게 알림)
        h.push('<details class="card"><summary>오류 · 버그 제보</summary>' +
            '<p class="desc">어디서 무엇을 했을 때 어떻게 됐는지 적어 주세요. 대화 내용 · 열쇠 · 비밀번호는 적지 마세요.</p>' +
            '<div class="fld"><textarea id="bugT" rows="5" maxlength="2000" placeholder="예: 인스타에서 디엠을 보냈는데 답장이 안 와요"></textarea></div>' +
            '<div class="btns"><button class="btn small primary" id="bugGo">보내기</button></div></details>');
        // 관리자 (서버 주인): 로그인 단위라 어느 프로필 · 어느 앱(t · cotalk · zzunsta)에서도 똑같음
        var admC = admCache();
        if (admC && (admC.admin || admC.none)) h.push('<details class="card"><summary>관리자</summary>' +
            '<p class="desc">서버 관리자 메뉴예요. 제보함과 공용 세계관을 여기서 관리해요.</p><div id="admBox"><p class="desc">확인 중…</p></div></details>');
        // 10. 이 기기
        h.push('<details class="card"><summary>이 기기</summary>' +
            '<p class="desc">저장소: <b>' + esc(Core.repo()) + '</b> · <a href="https://github.com/' + esc(Core.repo()) + '/actions" target="_blank" rel="noopener">Actions 기록 열기</a></p>' +
            '<div class="fld"><div class="lbl">GitHub 사용량</div><p class="desc">1시간에 5000번까지 (t · cotalk 같이). 이 앱이 무엇에 많이 썼는지 보여 줘요.</p><button type="button" class="btn small" id="ghUseBtn">사용량 보기</button></div>' +
            '<div class="fld"><div class="lbl">답장 알림 <span class="cnt" id="pushState">확인 중…</span></div>' +
            '<p class="desc">아이폰은 사파리 공유 → <b>홈 화면에 추가</b>한 앱에서 켜야 해요 (iOS 16.4 이상).</p>' +
            '<label class="chk"><input type="checkbox" id="pushPreview"' + (pushPrev() ? ' checked' : '') + '> 알림에 메시지 내용 보이기</label>' +
            '<div class="btns"><button class="btn small primary" id="pushOn">알림 켜기</button><button class="btn small" id="pushTest">테스트 알림</button>' +
            '<button class="btn small danger" id="pushOff">끄기</button></div></div>' +
            '<div class="fld"><label for="fsSel">대화 글자 크기</label><select id="fsSel">' + FS.map(function (f) { return '<option value="' + f[0] + '"' + (chatFS() === f[0] ? ' selected' : '') + '>' + f[1] + '</option>'; }).join('') + '</select></div>' +
            '<div class="fld"><div class="lbl">아이디 · 비밀번호 로그인 <span class="cnt" id="pwState">확인 중…</span></div><p class="desc">만들어 두면 새 기기나 기록이 지워졌을 때 <b>아이디와 비밀번호만</b> 넣고 들어올 수 있어요. 토큰과 열쇠를 이 아이디 · 비밀번호로 잠가서 저장소에 올려 둬요. 저장소가 공개라 <b>10자 이상, 다른 데서 안 쓰는 비밀번호</b>로 해 주세요.</p><div class="btns"><button class="btn small primary" id="pwSet">만들기 · 바꾸기</button><button class="btn small danger" id="pwDel">없애기</button></div></div>' +
            '<div class="fld"><div class="lbl">GitHub 토큰</div><p class="desc">먼저 연락하기용 Cloud Scheduler의 Authorization 값에는 <b>Bearer + 이 토큰</b>을 넣으면 돼요.</p><div class="btns"><button class="btn small" id="tokCopy">복사</button><button class="btn small" id="tokChange">바꾸기</button><button class="btn small danger" id="tokClear">지우기</button></div></div>' +
            '<div class="fld"><div class="lbl">열쇠</div><div class="keybox" id="keyShow" style="font-size:13px">••••••••  (누르면 보여요)</div>' +
            '<div class="btns" style="margin-top:8px"><button class="btn small" id="keyCopy">복사</button><button class="btn small danger" id="keyChange">바꾸기</button></div></div>' +
            '</details>');

        $('#setBody').innerHTML = h.join('');
        renderLore(); renderRx(); bindSettings(); updateBar();
        $$('#setBody textarea').forEach(autoGrow);
        $$('#setBody details').forEach(function (d) { d.addEventListener('toggle', function () { $$('textarea', d).forEach(autoGrow); }); });
        setAvatar();
        helpify($('#setBody'));
        iosSettings();
        bindBugAdm();
        if (window.Theme) Theme.bind(toast);
        if (window.Deco) Deco.bind(toast);
        if (window.Stk) Stk.bind();
        wgBind();
    }

    // ---------------------------------------------------------------- 위젯 색 (직접 꾸미기)
    var WG_KEYS = [['bg', '배경 (위)', '#ffffff'], ['bg2', '배경 (아래)', '#f0f7fd'], ['card', '카드', '#e6f1fa'], ['line', '테두리 · 칩', '#c9deef'],
                   ['acc', '포인트', '#6f97bf'], ['text', '글자', '#243447'], ['sub', '흐린 글자', '#8aa0b5']];
    var WG_PRESETS = [
        ['파우더 블루', {}],
        ['벚꽃', { bg: '#fffafb', bg2: '#fdecf1', card: '#fbe3ea', line: '#f3c6d3', acc: '#e58fa6', text: '#4a2f38', sub: '#b38a97' }],
        ['라벤더', { bg: '#fcfbff', bg2: '#f1edfb', card: '#ebe5f8', line: '#d6cbf0', acc: '#9a86d1', text: '#352e4a', sub: '#9a91b3' }],
        ['민트', { bg: '#fbfffd', bg2: '#eaf7f1', card: '#e0f3ea', line: '#c3e6d6', acc: '#5fae8c', text: '#23413a', sub: '#86a89b' }],
        ['버터', { bg: '#fffefa', bg2: '#fdf6e3', card: '#fbf0d2', line: '#f1dfaa', acc: '#d4a53c', text: '#47391b', sub: '#ae9c74' }],
        ['밤하늘', { bg: '#1b2433', bg2: '#111823', card: '#243247', line: '#33465f', acc: '#9fc3e6', text: '#eaf2fa', sub: '#8fa4b8' }]
    ];
    function wgCol(k) { var c = draft && draft.wcolor || {}, d = WG_KEYS.find(function (x) { return x[0] === k; }); return /^#[0-9a-f]{6}$/i.test(c[k] || '') ? c[k] : d[2]; }
    function wgColorsHTML() {
        return '<div class="fld"><div class="lbl">위젯 색</div><p class="desc">마음에 드는 색 묶음을 고르거나 칸마다 직접 골라요. 저장하면 위젯에 바로 보내요 (아이폰이 다시 그릴 때 바뀌어요).</p>' +
            '<div class="wg-presets">' + WG_PRESETS.map(function (p, i) {
                var c = function (k) { return p[1][k] || WG_KEYS.find(function (x) { return x[0] === k; })[2]; };
                return '<button type="button" class="wg-pre" data-pre="' + i + '"><i style="background:linear-gradient(135deg,' + c('bg2') + ' 0 50%,' + c('acc') + ' 50%)"></i>' + esc(p[0]) + '</button>';
            }).join('') + '</div>' +
            '<div class="wg-prev" id="wgPrev"><div class="wp-card"><b class="wp-acc">지금 ' + esc(josaWG(C('ai_name') || 'AI')) + '</b><span class="wp-t">카페에서 책 읽는 중</span><span class="wp-s">“오늘 날씨 좋다”</span><span class="wp-chip">D+100</span></div></div>' +
            '<div class="wg-cols">' + WG_KEYS.map(function (k) {
                return '<label class="wg-col"><input type="color" data-k="wcolor.' + k[0] + '" data-kind="text" value="' + wgCol(k[0]) + '"><span>' + esc(k[1]) + '</span></label>';
            }).join('') + '</div>' +
            '<div class="btns"><button type="button" class="btn small" id="wgReset">기본 색으로</button></div></div>';
    }
    function josaWG(n) { var c = n.charCodeAt(n.length - 1) - 0xac00; return n + (c >= 0 && c <= 11171 && c % 28 ? '은' : '는'); }
    function wgPrev() {
        var el = $('#wgPrev'); if (!el) return;
        WG_KEYS.forEach(function (k) { el.style.setProperty('--w-' + k[0], wgCol(k[0])); });
        $$('.wg-col input').forEach(function (i) { var k = i.dataset.k.split('.')[1]; if (i.value !== wgCol(k)) i.value = wgCol(k); });
    }
    function wgBind() {
        if (!$('#wgPrev')) return;
        wgPrev();
        $$('.wg-col input').forEach(function (i) { i.addEventListener('input', function () { setTimeout(wgPrev, 0); }); });
        $$('.wg-pre').forEach(function (b) { b.onclick = function () { draft.wcolor = clone(WG_PRESETS[+b.dataset.pre][1]); wgPrev(); updateBar(); }; });
        $('#wgReset').onclick = function () { draft.wcolor = {}; wgPrev(); updateBar(); };
    }
    async function wgPush(colors, css) {     // 위젯 파일에도 바로 (다음 tick 을 안 기다려도 되게)
        var c = {}; WG_KEYS.forEach(function (k) { if (/^#[0-9a-f]{6}$/i.test((colors || {})[k[0]] || '')) c[k[0]] = colors[k[0]].toLowerCase(); });
        try { await Core.modifyJSON('data/widget.json', {}, function (d) { d.colors = c; d.css = String(css || '').slice(0, 8000); }, '위젯 꾸미기'); } catch (e) {}
    }

    // ---------------------------------------------------------------- 설명은 ? 를 눌러야 보이게
    function helpify(root) {
        if (!root) return;
        var Q = function () { var b = document.createElement('button'); b.type = 'button'; b.className = 'hint-q'; b.textContent = '?'; b.setAttribute('aria-label', '설명 보기'); return b; };
        var groups = [];
        $$(':scope > .note', root).forEach(function (n) { n.classList.add('root-note'); root.appendChild(n); });   // 공통 안내는 설정 첫 화면 맨 아래에만
        $$('.desc, .wg-steps, .note', root).forEach(function (el) {
            if (el.id || el.classList.contains('root-note') || el.closest('.dc-help, .dc-prev, .modal, .hint-skip') || el.querySelector('input, select, textarea, button')) return;
            if (!el.querySelector('br, li, p, ol, ul') && el.textContent.trim().length <= 70) return;     // 1~2줄 짜리는 그냥 보이게
            var box = el.closest('.fld') || el.closest('details') || el.parentNode;
            var g = groups.find(function (x) { return x.box === box; });
            if (!g) { g = { box: box, els: [] }; groups.push(g); }
            g.els.push(el);
        });
        groups.forEach(function (g) {
            var b = Q(), lab = g.box.classList.contains('fld') && g.box.querySelector(':scope > label, :scope > .lbl');
            g.els.forEach(function (el) { el.hidden = true; el.classList.add('hint'); });
            if (lab) lab.insertBefore(b, lab.querySelector('.cnt'));
            else { b.classList.add('hint-top'); g.els[0].parentNode.insertBefore(b, g.els[0]); }
            b.addEventListener('click', function (e) {
                e.preventDefault(); e.stopPropagation();
                var open = g.els[0].hidden;
                g.els.forEach(function (el) { el.hidden = !open; });
                b.classList.toggle('on', open);
            });
        });
    }
    // ---------------------------------------------------------------- 오류 제보 · 관리자 (공용 서버)
    function admKey() { return 'sb_adm:' + Core.repo(); }
    function admCache() { try { return JSON.parse(localStorage.getItem(admKey()) || 'null'); } catch (e) { return null; } }
    function bindBugAdm() {
        if ($('#bugGo')) $('#bugGo').onclick = async function () {
            var t = $('#bugT').value.trim(); if (!t) return toast('내용을 적어 주세요');
            var info = ['t', (document.querySelector('meta[name=build]') || {}).content || '', (navigator.userAgent.match(/(iPhone|iPad|Android|Mac OS X|Windows NT)[^;)]*/) || [''])[0], innerWidth + 'x' + innerHeight].join(' · ');
            var b = this; b.disabled = true;
            try {
                var body = { t: t, site: 't', info: info.slice(0, 300) };
                if (sbOn()) await sbRpc('report_bug', body);
                else { var r = await fetch(SB_URL + '/rest/v1/rpc/report_bug', { method: 'POST', headers: { apikey: SB_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); if (!r.ok) throw new Error('http'); }
                $('#bugT').value = ''; toast('보냈어요. 고마워요', 2000);
            } catch (e) { toast('못 보냈어요. 잠시 뒤 다시 해 주세요', 2200); }
            b.disabled = false;
        };
        if (!sbOn()) return;
        var had = admCache();
        sbRpc('zu_admin', {}).then(function (r) {
            if (!r) return;
            try { localStorage.setItem(admKey(), JSON.stringify(r)); } catch (e) {}
            var show = !!(r.admin || r.none), was = !!(had && (had.admin || had.none));
            if (show !== was) { if (!setPage && !$('#settings').hidden) renderSettings(); return; }
            admFill(r);
        }).catch(function () { if (had) admFill(had); });
    }
    var admReps = null, admWorlds = null;
    function admFill(r) {
        var box = $('#admBox'); if (!box) return;
        var ZU = 'https://s2ndrome.github.io/zzunsta/';
        if (!r.admin) {
            box.innerHTML = '<p class="desc">아직 관리자가 없어요. 서버 주인이면 등록하세요 (처음 한 사람만 돼요).</p><div class="btns"><button class="btn small primary" id="admClaim">관리자로 등록</button></div>';
            $('#admClaim').onclick = async function () {
                if (!confirm('이 로그인을 서버 관리자로 등록할까요? 한 번 정하면 바꿀 수 없어요')) return;
                try { var ok = await sbRpc('zu_admin_claim', {}); toast(ok ? '관리자로 등록했어요' : '이미 다른 관리자가 있어요', 2200); localStorage.removeItem(admKey()); bindBugAdm(); } catch (e) { toast('못 했어요', 2000); }
            };
            return;
        }
        var draw = function () {
            var l = admReps || [], open = l.filter(function (x) { return !x.done; }).length;
            box.innerHTML = '<div class="fld"><div class="lbl">제보함 <span class="cnt">' + (admReps ? '새 제보 ' + open + '개' : '불러오는 중…') + '</span></div>' +
                l.slice(0, 40).map(function (x) {
                    return '<div class="st-state"' + (x.done ? ' style="opacity:.5"' : '') + '><b>' + esc((x.site || '?') + (x.who ? ' · @' + x.who : '') + ' · ' + new Date(x.at).toLocaleString()) + '</b>' +
                        '<small style="white-space:pre-wrap">' + esc(x.text) + (x.info ? '\n' + esc(x.info) : '') + '</small>' +
                        '<div class="btns"><button class="btn small' + (x.done ? '' : ' primary') + '" data-admdone="' + x.id + '">' + (x.done ? '다시 열기' : '처리함') + '</button></div></div>';
                }).join('') + '</div>' +
                '<div class="fld"><div class="lbl">공용 세계관 <span class="cnt">' + (admWorlds ? admWorlds.length + '개' : '불러오는 중…') + '</span></div><p class="desc">여러 개 만들 수 있어요. 캐릭터 주인이 zzunsta 캐릭터 설정에서 하나를 고르면 그 세계관 안에서 움직여요.</p>' +
                (admWorlds || []).map(function (w) {
                    return '<details class="st-state" data-wid="' + w.id + '"><summary><b>' + esc(w.name) + '</b> <small>캐릭터 ' + (w.used || 0) + '명</small></summary>' +
                        '<input class="wN" maxlength="40" value="' + esc(w.name) + '"><textarea class="wT" rows="8" maxlength="20000">' + esc(w.text || '') + '</textarea>' +
                        '<div class="btns"><button class="btn small primary" data-wsave="' + w.id + '">저장</button><button class="btn small danger" data-wdel="' + w.id + '">지우기</button></div></details>';
                }).join('') +
                '<details class="st-state" data-wid=""><summary><b>＋ 새 세계관</b></summary><input class="wN" maxlength="40" placeholder="이름 (예: 마법 학교)"><textarea class="wT" rows="8" maxlength="20000" placeholder="세계 · 장소 · 규칙 · 인물 관계 등"></textarea>' +
                '<div class="btns"><button class="btn small primary" data-wsave="">만들기</button></div></details></div>';
            $$('[data-wsave]', box).forEach(function (b) { b.onclick = async function () {
                var d = b.closest('[data-wid]'), n = $('.wN', d).value.trim(); if (!n) return toast('이름을 적어 주세요');
                b.disabled = true;
                try { await sbRpc('zu_world_save', { wid: b.dataset.wsave ? Number(b.dataset.wsave) : null, nm: n, t: $('.wT', d).value }); toast('저장했어요'); loadW(); }
                catch (e) { b.disabled = false; toast('저장을 못 했어요', 2000); }
            }; });
            $$('[data-wdel]', box).forEach(function (b) { b.onclick = async function () {
                if (!confirm('이 세계관을 지울까요? 고른 캐릭터들은 \'안 씀\'이 돼요')) return;
                try { await sbRpc('zu_world_del', { wid: Number(b.dataset.wdel) }); toast('지웠어요'); loadW(); } catch (e) { toast('못 지웠어요', 2000); }
            }; });
            $$('[data-admdone]', box).forEach(function (b) { b.onclick = async function () {
                var x = (admReps || []).filter(function (y) { return String(y.id) === b.dataset.admdone; })[0]; if (!x) return;
                try { await sbRpc('zu_report_done', { rid: x.id, v: !x.done }); x.done = !x.done; draw(); } catch (e) { toast('못 바꿨어요'); }
            }; });
        };
        var loadW = function () { sbRpc('zu_worlds_get', {}).then(function (l) { admWorlds = l || []; draw(); }).catch(function () { admWorlds = admWorlds || []; draw(); }); };
        draw(); loadW();
        sbRpc('zu_reports', {}).then(function (l) { admReps = l || []; draw(); }).catch(function () { admReps = admReps || []; draw(); });
    }
    // ---------------------------------------------------------------- 아이폰 설정처럼: 목록 → 눌러서 들어가기
    var setPage = null;    // 지금 들어가 있는 항목 이름 (null = 목록)
    var IOS_GROUPS = [['프로필', '캐릭터', '페르소나'], ['프롬프트 · 문체', '로어북', '정규식', '이모티콘'],
                      ['행동', '보이스톡 · 페이스톡', '먼저 연락하기'], ['AI 옵션', '사용량 · 비용', '기억', '보관함'], ['테마', '채팅방 꾸미기', '위젯', '이 기기']];
    var IOS_HEAD = ['캐릭터', '대화', '연락', '데이터', '기기'];
    var IOS_ICON = {
        '프로필': 'user', '캐릭터': 'chat', '페르소나': 'persona',
        '프롬프트 · 문체': 'pen', '로어북': 'book', '정규식': 'code',
        '행동': 'spark', '보이스톡 · 페이스톡': 'phone', '먼저 연락하기': 'bell',
        'AI 옵션': 'cpu', '기억': 'folder', '사용량 · 비용': 'cpu', '보관함': 'box', '이 기기': 'device', '테마': 'palette', '채팅방 꾸미기': 'image', '이모티콘': 'smile', '위젯': 'widget'
    };
    var CHEV = '<svg viewBox="0 0 24 24" class="pg"><path d="m9 6 6 6-6 6"/></svg>';
    function iosSettings() {
        var body = $('#setBody'), cards = $$('#setBody > details.card'), byName = {};
        cards.forEach(function (d) {
            var sm = d.querySelector('summary'), sub = sm.querySelector('.sum-sub');
            var name = (sm.childNodes[0] && sm.childNodes[0].textContent || '').trim();
            d.dataset.page = name; byName[name] = d; d.classList.add('ios-page');
            d.dataset.sub = sub ? sub.textContent : '';
            d.open = false;
        });
        var row = function (name) {
            var d = byName[name]; if (!d) return '';
            return '<button class="ios-row" data-go="' + esc(name) + '"><span class="ios-ic">' + pg(IOS_ICON[name] || 'gear') + '</span>' +
                '<span class="ios-t">' + esc(name) + '</span><span class="ios-v">' + esc(d.dataset.sub) + '</span><span class="ios-chev">' + CHEV + '</span></button>';
        };
        var used = {}, groups = IOS_GROUPS.map(function (g) { g.forEach(function (n) { used[n] = 1; }); return g; });
        var rest = Object.keys(byName).filter(function (n) { return !used[n]; });
        if (rest.length) groups.push(rest);
        var name = C('ai_name') || '캐릭터';
        var html = '<div class="ios-list" id="iosList">' +
            '<button class="ios-prof" data-go="프로필"><img class="av" id="iosAv" src="' + esc(avURL || 'theme/profile.png') + '" alt="">' +
            '<span><b>' + esc(name) + '</b><small>' + esc(statusText() || '프로필 · 이름 · 프사') + '</small></span><span class="ios-edit">' + pg('pen') + '</span></button>' +
            groups.map(function (g, gi) {
                var rows = g.filter(function (n) { return n !== '프로필'; }).map(row).join('');
                return rows ? '<p class="ios-head">' + esc(IOS_HEAD[gi] || '기타') + '</p><div class="ios-group">' + rows + '</div>' : '';
            }).join('') + '</div>';
        body.insertAdjacentHTML('afterbegin', html);
        var prev = body.onclick;      // 로어북 · 정규식 삭제/이동 버튼 처리도 같이
        body.onclick = function (e) {
            var go = e.target.closest('[data-go]'); if (go) return openSetPage(go.dataset.go);
            if (prev) return prev.call(this, e);
        };
        openSetPage(setPage && byName[setPage] ? setPage : null, true);
    }
    function openSetPage(name, keepScroll) {
        setTimeout(saveView, 0);
        setPage = name;
        var body = $('#setBody');
        $('#iosList').hidden = !!name;
        $$('#setBody > details.ios-page').forEach(function (d) {
            var on = d.dataset.page === name;
            d.hidden = !on;
            if (on && !d.open) d.open = true;
            if (!on && d.open) d.open = false;
        });
        $('#setBack').hidden = !name;
        $$('#setBody > .root-note').forEach(function (n) { n.hidden = !!name; });
        $('#setTitle').textContent = name || '설정';
        $('#settings').classList.toggle('in-page', !!name);
        if (!keepScroll) body.scrollTop = 0;
    }
    $('#setBack').onclick = function () { openSetPage(null); };
    async function setAvatar() {
        var p = draft.ai_photo, el = $('#setAv'); if (!el) return;
        el.src = 'theme/profile.png';
        if (p) { try { el.src = (await Core.imageURL(p)) || el.src; } catch (e) {} }
    }

    function renderLore() {
        var list = draft.lorebook = draft.lorebook || [];
        $('#loreList').innerHTML = list.map(function (e, i) {
            var p = 'lorebook.' + i + '.';
            return '<div class="item' + (e.enabled === false ? ' off' : '') + '" data-i="' + i + '"><div class="item-head">' +
                '<input type="text" data-k="' + p + 'name" data-kind="text" value="' + esc(e.name || '') + '" placeholder="항목 이름">' +
                '<button class="ic" data-mv="-1" data-list="lorebook" title="위로">↑</button><button class="ic" data-mv="1" data-list="lorebook" title="아래로">↓</button>' +
                '<button class="ic" data-del="lorebook" title="삭제">' + pg('trash') + '</button></div>' +
                '<div class="tags"><label class="chk"><input type="checkbox" data-k="' + p + 'enabled" data-kind="chk"' + (e.enabled !== false ? ' checked' : '') + '> 켜기</label>' +
                '<label class="chk"><input type="checkbox" data-k="' + p + 'always" data-kind="chk"' + (e.always ? ' checked' : '') + '> 항상</label>' +
                '<label class="chk"><input type="checkbox" data-k="' + p + 'char" data-kind="chk" data-lchar="1"' + (e.char ? ' checked' : '') + '> 캐릭터</label></div>' +
                '<div class="grid2" style="margin:6px 0 8px">' +
                '<div class="fld"><label>키워드</label><input type="text" data-k="' + p + 'keys" data-kind="csv" value="' + esc((e.keys || []).join(', ')) + '" placeholder="쉼표로 구분"></div>' +
                '<div class="fld"><label>보조 키워드</label><input type="text" data-k="' + p + 'secondary" data-kind="csv" value="' + esc((e.secondary || []).join(', ')) + '" placeholder="있으면 이것도 나와야 함"></div></div>' +
                (e.char ? '<div class="fld"><label>인스타 아이디 <span class="cnt">이 인물의 인스타 계정 (팔로우한 친구 캐릭터)</span></label><input type="text" data-k="' + p + 'insta" data-kind="text" value="' + esc(e.insta || '') + '" placeholder="예: luna.moon (여러 개면 쉼표로)" autocapitalize="off" spellcheck="false"></div>' : '') +
                '<div class="fld"><label>내용<span class="cnt">순서 <input type="number" data-k="' + p + 'order" data-kind="num" value="' + esc(e.order || 0) + '" style="width:64px;padding:2px 6px;border:1px solid #c9dfeb;border-radius:8px"></span></label>' +
                '<textarea data-k="' + p + 'content" data-kind="area">' + esc(e.content || '') + '</textarea></div></div>';
        }).join('') || '<p class="muted">항목이 없어요.</p>';
        $$('#loreList textarea').forEach(autoGrow);
        $$('#loreList [data-lchar]').forEach(function (b) {     // '캐릭터'를 켜야 인스타 아이디 칸이 보임
            b.addEventListener('change', function () { setP(draft, b.dataset.k, b.checked); renderLore(); updateBar(); });
        });
    }
    function renderRx() {
        var list = draft.regex = draft.regex || [];
        $('#rxList').innerHTML = list.map(function (e, i) {
            var p = 'regex.' + i + '.';
            return '<div class="item' + (e.enabled === false ? ' off' : '') + '" data-i="' + i + '"><div class="item-head">' +
                '<input type="text" data-k="' + p + 'name" data-kind="text" value="' + esc(e.name || '') + '" placeholder="규칙 이름">' +
                '<label class="chk" style="margin:0"><input type="checkbox" data-k="' + p + 'enabled" data-kind="chk"' + (e.enabled !== false ? ' checked' : '') + '></label>' +
                '<button class="ic" data-mv="-1" data-list="regex">↑</button><button class="ic" data-mv="1" data-list="regex">↓</button><button class="ic" data-del="regex" title="삭제">' + pg('trash') + '</button></div>' +
                '<div class="fld"><label>찾을 것 (정규식)</label><input type="text" data-k="' + p + 'find" data-kind="text" value="' + esc(e.find || '') + '" placeholder="예: ~+"></div>' +
                '<div class="grid2"><div class="fld"><label>바꿀 말</label><input type="text" data-k="' + p + 'replace" data-kind="text" value="' + esc(e.replace || '') + '" placeholder="비우면 지움"></div>' +
                '<div class="fld"><label>플래그</label><input type="text" data-k="' + p + 'flags" data-kind="text" value="' + esc(e.flags || '') + '" placeholder="i s m"></div></div></div>';
        }).join('') || '<p class="muted">규칙이 없어요.</p>';
    }
    function readField(el) {
        var kind = el.dataset.kind, v = el.value;
        if (kind === 'chk') return el.checked;
        if (kind === 'num') return v === '' ? '' : Number(v);
        if (kind === 'lines') return v.split('\n').map(function (s) { return s.trim(); }).filter(Boolean);
        if (kind === 'csv') return v.split(/[,，]/).map(function (s) { return s.trim(); }).filter(Boolean);
        return v;
    }

    // ---- 친분도: 관계 글 한 줄 (@아이디 : 관계 · 친분 80%) ↔ 게이지
    var BOND_RX = /친분\s*(\d{1,3})\s*%/;
    function bondRows(txt) {
        return String(txt || '').split('\n').map(function (ln, i) {
            var m = ln.match(/^\s*@([A-Za-z0-9._]+)/); if (!m) return null;
            var p = ln.match(BOND_RX); return { i: i, h: m[1], p: p ? Math.min(100, +p[1]) : null };
        }).filter(Boolean);
    }
    function bondSet(txt, i, p) {
        var ls = String(txt).split('\n'), ln = ls[i] || '';
        ls[i] = BOND_RX.test(ln) ? ln.replace(BOND_RX, '친분 ' + p + '%') : ln.replace(/\s+$/, '') + ' · 친분 ' + p + '%';
        return ls.join('\n');
    }
    function bondWord(p) { return p == null ? '안 정함 (보통)' : p < 15 ? '거의 모름' : p < 35 ? '아는 사이' : p < 60 ? '친한 편' : p < 85 ? '친함' : '아주 가까움'; }
    function mountBonds(box, ta) {
        if (!box || !ta || box.dataset.on) return; box.dataset.on = '1';
        var busy = false, last = null;
        var draw = function () {
            if (ta.value === last) return; last = ta.value;
            var rs = bondRows(ta.value);
            box.innerHTML = rs.length ? '<p class="bond-h">친분도 <small>높을수록 마음 · 댓글을 자주, 더 친하게 해요. 0% 면 아는 척 안 해요</small></p>' + rs.map(function (r) {
                var v = r.p == null ? 50 : r.p;
                return '<div class="bond' + (r.p == null ? ' unset' : '') + '"><span class="bond-n">@' + esc(r.h) + '</span>' +
                    '<input type="range" min="0" max="100" step="5" value="' + v + '" data-bi="' + r.i + '" style="--p:' + v + '%" aria-label="@' + esc(r.h) + ' 친분도">' +
                    '<b class="bond-v">' + (r.p == null ? '–' : r.p + '%') + '</b><small class="bond-w">' + bondWord(r.p) + '</small></div>';
            }).join('') : '<p class="bond-h"><small>@아이디로 시작하는 줄을 쓰면 여기에 친분도 게이지가 생겨요</small></p>';
            Array.prototype.forEach.call(box.querySelectorAll('[data-bi]'), function (s) {
                s.oninput = function () {
                    var p = +s.value, row = s.closest('.bond'); s.style.setProperty('--p', p + '%');
                    row.classList.remove('unset'); row.querySelector('.bond-v').textContent = p + '%'; row.querySelector('.bond-w').textContent = bondWord(p);
                    busy = true; ta.value = bondSet(ta.value, +s.dataset.bi, p); last = ta.value;
                    ta.dispatchEvent(new Event('input', { bubbles: true })); busy = false;
                };
            });
        };
        ta.addEventListener('input', function () { if (!busy) draw(); });
        draw(); setTimeout(draw, 0);
    }
    function bindSettings() {
        var body = $('#setBody');
        $$('.bonds', body).forEach(function (b) { mountBonds(b, document.getElementById(b.dataset.bfor)); });
        body.oninput = body.onchange = function (e) {
            var el = e.target; if (!el.dataset || !el.dataset.k) return;
            setP(draft, el.dataset.k, readField(el));
            if (el.tagName === 'TEXTAREA') autoGrow(el);
            var c = $('[data-cnt="' + el.id + '"]'); if (c) c.textContent = el.value.length + '자';
            if (/enabled$/.test(el.dataset.k)) { var it = el.closest('.item'); if (it) it.classList.toggle('off', !el.checked); }
            updateBar();
        };
        body.onclick = function (e) {
            var b = e.target.closest('[data-del], [data-mv]'); if (!b) return;
            var listName = b.dataset.del || b.dataset.list, i = +b.closest('.item').dataset.i, list = draft[listName];
            if (b.dataset.del) {
                confirmBox('이 항목을 지울까요?', '삭제', true).then(function (ok) { if (ok) { list.splice(i, 1); listName === 'lorebook' ? renderLore() : renderRx(); updateBar(); } });
            } else {
                var j = i + +b.dataset.mv; if (j < 0 || j >= list.length) return;
                var t = list[i]; list[i] = list[j]; list[j] = t; listName === 'lorebook' ? renderLore() : renderRx(); updateBar();
            }
        };
        $('#loreAdd').onclick = function () { draft.lorebook.push({ id: uid('l'), name: '', keys: [], secondary: [], content: '', always: false, enabled: true, order: 0 }); renderLore(); updateBar(); };
        $('#rxAdd').onclick = function () { draft.regex.push({ id: uid('x'), name: '', find: '', replace: '', flags: 'g', enabled: true }); renderRx(); updateBar(); };

        // 프사
        $('#pickAv').onclick = function () { $('#avIn').click(); };
        // 이미지 모델 토글
        var imgmDraw = function () {
            var g = $('#imgmList'); if (!g) return;
            var on = imgmOn(draft), pool = (Array.isArray(draft.img_model_pool) ? draft.img_model_pool.slice() : []).filter(function (x) { return !/^horde/i.test(x); });
            on.concat(IMGM.map(function (x) { return x[0]; })).forEach(function (x) { if (pool.indexOf(x) < 0) pool.push(x); });
            draft.img_model_pool = pool;
            g.innerHTML = pool.map(function (id, i) {
                var known = IMGM.some(function (x) { return x[0] === id; });
                return '<div class="imgm-row' + (on.indexOf(id) >= 0 ? '' : ' off') + '" data-ii="' + i + '"><span class="imgm-grip" aria-label="끌어서 옮기기">' +
                    '<svg viewBox="0 0 24 24"><circle cx="9" cy="6" r="1.4"/><circle cx="15" cy="6" r="1.4"/><circle cx="9" cy="12" r="1.4"/><circle cx="15" cy="12" r="1.4"/><circle cx="9" cy="18" r="1.4"/><circle cx="15" cy="18" r="1.4"/></svg></span><label class="sw"><input type="checkbox" data-im="' + esc(id) + '"' + (on.indexOf(id) >= 0 ? ' checked' : '') + '><i></i></label>' +
                    '<span class="imgm-t"><b>' + esc(imgmName(id)) + '</b><small>' + esc(id) + '</small></span>' +
                    (i ? '<button type="button" class="imgm-top" data-imtop="' + i + '">맨 위로</button><button type="button" class="ic" data-imup="' + i + '" aria-label="위로">↑</button>' : '') + (known ? '' : '<button type="button" class="ic" data-imdel="' + i + '" aria-label="빼기">×</button>') + '</div>';
            }).join('');
        };
        var imgmSave = function () {
            var chk = Array.prototype.map.call($$('#imgmList [data-im]:checked'), function (x) { return x.dataset.im; });
            draft.feed_img_models = (draft.img_model_pool || []).filter(function (id) { return chk.indexOf(id) >= 0; }).join('\n'); imgmDraw(); updateBar();
        };
        var imgmBox = $('#imgmList');
        if (imgmBox) {
            imgmBox.onchange = function (e) { if (e.target.dataset.im != null) { e.stopPropagation(); imgmSave(); } };
            imgmBox.onclick = function (e) {
                var b = e.target.closest('[data-imup],[data-imdel],[data-imtop]'); if (!b) return;
                var pool = draft.img_model_pool;
                if (b.dataset.imtop) pool.unshift(pool.splice(+b.dataset.imtop, 1)[0]);
                else if (b.dataset.imup) { var i = +b.dataset.imup; pool.splice(i - 1, 0, pool.splice(i, 1)[0]); }
                else pool.splice(+b.dataset.imdel, 1);
                draft.img_model_pool = pool; imgmSave();
            };
            $('#imgmAdd').onclick = function () {
                var v = $('#imgmNew').value.trim(); if (!v) return; if (/^horde/i.test(v)) { toast('AI Horde 는 뺐어요'); return; }
                var pool = draft.img_model_pool || [];
                if (pool.indexOf(v) < 0) pool.unshift(v);
                var on = imgmOn(draft); if (on.indexOf(v) < 0) on.unshift(v);
                draft.img_model_pool = pool; draft.feed_img_models = on.join('\n'); $('#imgmNew').value = ''; imgmDraw(); updateBar();
            };
            // 손잡이(점 6개)를 잡고 위아래로 끌기 — 손가락 · 마우스 둘 다
            imgmBox.onpointerdown = function (e) {
                var g = e.target.closest('.imgm-grip'); if (!g) return;
                e.preventDefault();
                var row = g.closest('.imgm-row'), from = +row.dataset.ii, rows = Array.prototype.slice.call(imgmBox.children), y0 = e.clientY, to = from;
                var h = row.getBoundingClientRect().height + 6;
                row.classList.add('drag'); g.setPointerCapture(e.pointerId);
                g.onpointermove = function (ev) {
                    var dy = ev.clientY - y0; row.style.transform = 'translateY(' + dy + 'px)';
                    to = Math.max(0, Math.min(rows.length - 1, from + Math.round(dy / h)));
                    rows.forEach(function (r, k) {
                        if (r === row) return;
                        var sh = (from < to && k > from && k <= to) ? -h : (from > to && k < from && k >= to) ? h : 0;
                        r.style.transform = sh ? 'translateY(' + sh + 'px)' : '';
                    });
                };
                g.onpointerup = g.onpointercancel = function () {
                    g.onpointermove = g.onpointerup = g.onpointercancel = null;
                    rows.forEach(function (r) { r.style.transform = ''; }); row.classList.remove('drag');
                    if (to !== from) { var pool = draft.img_model_pool; pool.splice(to, 0, pool.splice(from, 1)[0]); imgmSave(); }
                };
            };
            imgmDraw();
        }
        // 외형 참고 사진
        var refDraw = async function () {
            var g = $('#refGrid'); if (!g) return;
            var list = (draft.feed_refs = Array.isArray(draft.feed_refs) ? draft.feed_refs : []);
            g.innerHTML = list.map(function (p, i) { return '<div class="ref-it"><img alt="" data-ri="' + i + '"><button type="button" data-rx="' + i + '" aria-label="빼기">×</button></div>'; }).join('') +
                (list.length < 3 ? '<button type="button" class="ref-add" id="refAdd">＋<small>사진 추가</small></button>' : '');
            Array.prototype.forEach.call(g.querySelectorAll('[data-rx]'), function (b) { b.onclick = function () { draft.feed_refs.splice(+b.dataset.rx, 1); refDraw(); updateBar(); }; });
            var ad = $('#refAdd'); if (ad) ad.onclick = function () { $('#refIn').click(); };
            for (var i = 0; i < list.length; i++) { try { var u = await Core.imageURL(list[i]); var im = g.querySelector('[data-ri="' + i + '"]'); if (im && u) im.src = u; } catch (e) {} }
        };
        if ($('#refIn')) {
            $('#refIn').onchange = async function () {
                var fs = Array.from(this.files || []); this.value = '';
                draft.feed_refs = Array.isArray(draft.feed_refs) ? draft.feed_refs : [];
                for (var i = 0; i < fs.length && draft.feed_refs.length < 3; i++) {
                    toast('사진 올리는 중…');
                    try { var up = await Core.uploadImage(fs[i], 'ref'); draft.feed_refs.push(up.path); } catch (e) { fail(e); break; }
                }
                refDraw(); updateBar(); toast('저장을 눌러야 바뀌어요');
            };
            refDraw();
        }
        $('#stNow').onclick = function () { changeStatus(this); };
        $('#gpsNow').onclick = function () { updateGps(true); };
        $('#avIn').onchange = async function () {
            var f = this.files[0]; this.value = ''; if (!f) return;
            toast('프사 올리는 중…');
            try { var up = await Core.uploadImage(f, 'profile'); draft.ai_photo = up.path; setAvatar(); updateBar(); toast('저장을 눌러야 바뀌어요'); } catch (e) { fail(e); }
        };
        $('#clearAv').onclick = function () { draft.ai_photo = ''; setAvatar(); updateBar(); };

        // 캐릭터 카드
        $('#importCard').onclick = function () { $('#cardIn').click(); };
        $('#cardIn').onchange = async function () { var f = this.files[0]; this.value = ''; if (f) importCard(f); };
        $('#exportCard').onclick = exportCard;

        // 기억
        $$('[data-sdel]').forEach(function (b) {
            b.onclick = async function (e) {
                e.preventDefault(); var id = b.dataset.sdel;
                if (!(await confirmBox('이 단기 기억을 지울까요?', '삭제', true))) return;
                try { setStore(await Core.modifyJSON(CHAT, STORE0(), function (d) { d.short = (d.short || []).filter(function (x) { return x.id !== id; }); }, '기억 삭제')); renderSettings(); }
                catch (err) { fail(err); }
            };
        });
        $('#memSave').onclick = async function () {
            var t = $('#memTa').value;
            try { setStore(await Core.modifyJSON(CHAT, STORE0(), function (d) { d.memory = Object.assign({}, d.memory || {}, { summary: t, edited: true }); }, '기억 수정')); toast('기억을 저장했어요'); }
            catch (e) { fail(e); }
        };
        $('#memRun').onclick = async function () {
            if (!cfgReady()) return;
            var b = this; b.disabled = true; b.textContent = '정리하는 중…';
            var old = store.updated_at, res;
            try { res = await Core.runAI('memory'); } catch (e) { res = 'error'; fail(e); }
            if (res === 'success') { try { setStore(await Core.reloadUntilChanged(CHAT, STORE0(), old)); } catch (e) {} if (store.updated_at === old) res = 'empty'; }
            if (res === 'success') toast('기억을 다시 정리했어요');
            else if (res !== 'error') toast('정리하지 못했어요. 잠시 뒤 다시 눌러 주세요', 3000);
            if (tab === 'settings') renderSettings();
        };
        $('#newChat').onclick = async function () {
            var ok = await confirmBox('채팅창의 대화와 지금 기억을 모두 지우고 새로 시작할까요?\n(편지·지난달 보관함은 남아요. 되돌릴 수 없어요.)', '새로 시작', true);
            if (!ok) return;
            try {
                setStore(await Core.modifyJSON(CHAT, STORE0(), function (d) {
                    d.chat = []; d.answered_upto = stamp();
                    if (d.memory && d.memory.summary) { d.memory_log = (d.memory_log || []).concat([d.memory]).slice(-40); }
                    d.memory = { summary: '', upto: stamp() };
                }, '대화 새로 시작'));
                toast('새로 시작했어요'); firstMessage(); renderSettings();
            } catch (e) { fail(e); }
        };

        // 보관함
        $('#useCard').addEventListener('toggle', function () { if (this.open) useRender(); });
        $('#archCard').addEventListener('toggle', async function () {
            if (!this.open) return;
            var box = $('#archList');
            try {
                var files = await Core.api('/contents/data/archive?t=' + Date.now());
                var months = (files || []).map(function (f) { return (/^chat-(\d{4}-\d{2})\.json$/.exec(f.name) || [])[1]; }).filter(Boolean).sort().reverse();
                box.innerHTML = months.map(function (m) { return '<button class="btn small" data-month="' + m + '" style="margin:0 6px 6px 0">' + m.replace('-', '년 ') + '월</button>'; }).join('') || '아직 없어요.';
                box.className = '';
                $$('[data-month]', box).forEach(function (b) { b.onclick = function () { openArchive(b.dataset.month); }; });
            } catch (e) { box.textContent = e.status === 404 ? '아직 없어요.' : errMsg(e); }
        });

        // 이 기기
        $('#tokChange').onclick = async function () {
            var t = await modal('<p><b>새 GitHub 토큰</b></p><input type="password" id="newTok" style="width:100%;border:1px solid #c9dfeb;border-radius:10px;padding:8px">',
                [{ label: '취소', value: null }, { label: '저장', cls: 'primary', value: function () { return $('#newTok').value.trim(); } }]);
            if (!t) return;
            var old = Core.token(); Core.token(t);
            try { await Core.api(''); toast('토큰을 바꿨어요'); } catch (e) { Core.token(old); toast('이 토큰으로는 저장소에 접근할 수 없어요', 3000); }
        };
        $('#tokCopy').onclick = function () { copy(Core.token()); };
        Core.loginInfo().then(function (j) { var s = $('#pwState'); if (s) s.textContent = j ? '켜짐' : '없음'; });
        $('#pwSet').onclick = async function () {
            var ip = 'style="width:100%;border:1px solid #c9dfeb;border-radius:10px;padding:8px;margin-top:6px"';
            var r = await modal('<p><b>아이디 · 비밀번호 정하기</b></p><input type="text" id="pw0" autocomplete="username" autocapitalize="off" placeholder="아이디" ' + ip + '><input type="password" id="pw1" autocomplete="new-password" placeholder="비밀번호 (10자 이상)" ' + ip + '><input type="password" id="pw2" autocomplete="new-password" placeholder="한 번 더" ' + ip + '>',
                [{ label: '취소', value: null }, { label: '저장', cls: 'primary', value: function () { return [$('#pw1').value, $('#pw2').value, $('#pw0').value.trim().toLowerCase()]; } }]);
            if (!r) return;
            if (!r[2]) return toast('아이디를 넣어 주세요', 2500);
            if (r[0].length < 10) return toast('비밀번호는 10자 이상으로 해 주세요', 2500);
            if (r[0] !== r[1]) return toast('두 비밀번호가 달라요', 2500);
            var b = this; b.disabled = true; toast('잠그는 중…');
            try { await Core.setLogin(r[2] + '\n' + r[0]); toast('아이디 로그인을 만들었어요 (1~2분 뒤부터 돼요)', 3500); $('#pwState').textContent = '켜짐'; }
            catch (e) { fail(e); }
            b.disabled = false;
        };
        $('#pwDel').onclick = async function () {
            if (!(await confirmBox('아이디 로그인을 없앨까요? (토큰으로만 들어갈 수 있게 돼요)', '없애기', true))) return;
            try { await Core.setLogin(''); toast('없앴어요'); $('#pwState').textContent = '없음'; } catch (e) { fail(e); }
        };
        $('#tokClear').onclick = async function () {
            if (await confirmBox('이 기기에서 토큰을 지울까요?', '지우기', true)) { Core.token(''); draft = null; startSetup(); }
        };
        $('#keyShow').onclick = function () { this.textContent = Core.keyText(); };
        $('#fsSel').onchange = function (e) { e.stopPropagation(); chatFS(this.value); toast('글자 크기를 바꿨어요'); };
        $('#pushOn').onclick = function () { pushOn(); };
        $('#pushOff').onclick = function () { pushOff(); };
        $('#pushTest').onclick = async function () {
            var b = this; b.disabled = true; toast('보내는 중… (30초쯤)');
            try { var r = await Core.runAI('ping'); if (r !== 'success') toast('실패했어요. Actions 기록을 확인해 주세요', 3000); } catch (e) { fail(e); }
            b.disabled = false;
        };
        $('#pushPreview').onchange = function (e) { e.stopPropagation(); pushPrev(this.checked ? '1' : '0'); if (pushReady()) pushOn(true); };
        pushStatus();
        $('#keyCopy').onclick = function () { copy(Core.keyText()); };
        var wgSrc = '';
        fetch('widget.js', { cache: 'no-store' }).then(function (r) { return r.text(); }).then(function (t) {
            wgSrc = t.replace("'__REPO__'", JSON.stringify(Core.repo())).replace("'__SITE__'", JSON.stringify(location.origin + location.pathname + '#todo'));
        }).catch(function () {});
        $('#wgScript').onclick = function () { if (wgSrc) copy(wgSrc); else toast('스크립트를 아직 못 받았어요. 잠시 뒤 다시 눌러 주세요'); };
        $('#wgKey').onclick = function () { copy(Core.keyText()); };
        keyId(Core.keyText()).then(function (id) { var el = $('#wgKid'); if (el) el.textContent = '이 사이트 열쇠 확인값: ' + id + ' — 위젯이 열쇠 오류를 띄우면 거기 나오는 확인값과 비교해 보세요 (열쇠 자체는 알 수 없는 값이에요)'; });
        $('#keyChange').onclick = async function () {
            var k = await modal('<p><b>열쇠 바꾸기</b></p><p class="desc">다른 기기에서 쓰는 열쇠를 넣을 때만 쓰세요. 틀리면 대화를 못 열어요.</p><input type="password" id="newKeyIn" style="width:100%;border:1px solid #c9dfeb;border-radius:10px;padding:8px">',
                [{ label: '취소', value: null }, { label: '바꾸기', cls: 'danger', value: function () { return $('#newKeyIn').value.replace(/\s+/g, ''); } }]);
            if (!k) return;
            var old = Core.keyText(); Core.keyText(k);
            try { await Core.readJSON(CONFIG, null); toast('열쇠를 바꿨어요'); draft = null; reload(); }
            catch (e) { Core.keyText(old); toast(e.code === 'badkey' ? '열쇠가 맞지 않아요' : errMsg(e), 3000); }
        };
    }
    async function openArchive(month) {
        var b = sheet(month.replace('-', '년 ') + '월 대화', '<p class="muted">여는 중…</p>');
        try {
            var d = (await Core.readJSON('data/archive/chat-' + month + '.json', { chat: [] })).data;
            b.innerHTML = (d.chat || []).map(function (m) { return hitHTML(m).replace(/ data-jump="[^"]*"/, ''); }).join('') || '<p class="muted">비어 있어요.</p>';
        } catch (e) { b.innerHTML = '<p class="muted">' + esc(errMsg(e)) + '</p>'; }
    }

    $('#setRevert').onclick = function () { draft = null; renderSettings(); };
    $('#setSave').onclick = async function () {
        var btn = this; btn.disabled = true;
        var tz = String(draft.timezone || '').trim();
        if (tz) { try { new Intl.DateTimeFormat('ko', { timeZone: tz }); } catch (e) { btn.disabled = false; return toast('시간대 이름이 틀려요 (예: Asia/Seoul)', 3000); } }
        draft.lorebook = (draft.lorebook || []).map(function (e) { e.keys = e.keys || []; e.secondary = e.secondary || []; return e; });
        // 숫자 칸이 비었으면 기본값
        Object.keys(DEF).forEach(function (k) { if (typeof DEF[k] === 'number' && (draft[k] === '' || isNaN(draft[k]))) draft[k] = DEF[k]; });
        var changed = {};
        Object.keys(draft).forEach(function (k) {
            if (!cfgExists || JSON.stringify(draft[k]) !== JSON.stringify(orig[k])) changed[k] = clone(draft[k]);
        });
        try {
            cfg = await Core.modifyJSON(CONFIG, {}, function (d) {
                Object.keys(changed).forEach(function (k) {
                    if (k === 'prompt' || k === 'models' || k === 'think') {   // 고친 칸만
                        d[k] = d[k] || {};
                        Object.keys(changed[k]).forEach(function (s) { if (!orig || !cfgExists || JSON.stringify(changed[k][s]) !== JSON.stringify((orig[k] || {})[s])) d[k][s] = changed[k][s]; });
                    } else d[k] = changed[k];
                });
            }, '설정');
            if (changed.wcolor || 'wcss' in changed) wgPush(cfg.wcolor, cfg.wcss);
            cfgExists = true; draft = null; toast('저장했어요');
            renderSettings(); header(); firstMessage();
        } catch (e) { fail(e); }
        btn.disabled = false;
    };

    // ---------------------------------------------------------------- 캐릭터 카드 (RisuAI · SillyTavern v2/v3 JSON · PNG, 이 앱의 내보내기 파일)
    async function importCard(file) {
        var card;
        try {
            if (/png$/i.test(file.type) || /\.png$/i.test(file.name)) card = pngCard(new Uint8Array(await file.arrayBuffer()));
            else card = JSON.parse(await file.text());
        } catch (e) { return toast('카드를 읽지 못했어요', 3000); }
        if (!card) return toast('카드 정보가 없는 파일이에요', 3000);
        if (card.app === 'ai-talk') {   // 이 앱에서 내보낸 것
            var c = card.config || {};
            Object.keys(c).forEach(function (k) { if (k !== 'ai_photo' && k !== 'feed_refs' && k in DEF) draft[k] = (typeof DEF[k] === 'object' && !Array.isArray(DEF[k])) ? Object.assign(clone(DEF[k]), c[k]) : c[k]; });
        } else {
            var d = card.data || card, tv = function (s) { return String(s || '').replace(/\{\{\s*char\s*\}\}|<BOT>/gi, '{ai}').replace(/\{\{\s*user\s*\}\}|<USER>/gi, '{user}').trim(); };
            if (d.name) draft.ai_name = d.name;
            draft.prompt.character = [tv(d.description), d.personality ? '성격: ' + tv(d.personality) : ''].filter(Boolean).join('\n\n');
            draft.prompt.scenario = tv(d.scenario);
            draft.prompt.first = tv(d.first_mes);
            draft.prompt.examples = tv(d.mes_example);
            if (d.system_prompt) draft.prompt.main = tv(d.system_prompt);
            if (d.post_history_instructions) draft.prompt.note = tv(d.post_history_instructions);
            var book = d.character_book || {};
            (book.entries || []).forEach(function (e) {
                draft.lorebook.push({ id: uid('l'), name: e.name || e.comment || '', keys: e.keys || e.key || [], secondary: e.selective ? (e.secondary_keys || e.keysecondary || []) : [],
                    content: tv(e.content), always: !!e.constant, enabled: e.enabled !== false, order: e.insertion_order || e.order || 0 });
            });
        }
        renderSettings();
        toast('가져왔어요. 확인하고 저장을 눌러 주세요', 3000);
    }
    function pngCard(u8) {   // tEXt 청크 'chara' / 'ccv3' (base64 JSON)
        var i = 8, found = {}, td = new TextDecoder();
        while (i < u8.length) {
            var len = (u8[i] << 24 | u8[i + 1] << 16 | u8[i + 2] << 8 | u8[i + 3]) >>> 0, type = td.decode(u8.subarray(i + 4, i + 8));
            if (type === 'tEXt') {
                var data = u8.subarray(i + 8, i + 8 + len), z = data.indexOf(0);
                found[td.decode(data.subarray(0, z))] = td.decode(data.subarray(z + 1));
            }
            if (type === 'IEND') break;
            i += 12 + len;
        }
        var b = found.ccv3 || found.chara; if (!b) return null;
        return JSON.parse(td.decode(Core.unb64(b)));
    }
    function exportCard() {
        var c = clone(draft); delete c.ai_photo; delete c.feed_refs;
        var blob = new Blob([JSON.stringify({ app: 'ai-talk', version: 1, config: c }, null, 1)], { type: 'application/json' });
        var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = (draft.ai_name || 'character') + '.json'; a.click();
        setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
    }

    // ---------------------------------------------------------------- 답장 알림 (웹 푸시)
    var PUSH = 'data/push.json';
    var b64u = function (u8) { return Core.b64(u8).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
    function pushPrev(v) { try { if (v) Core.ls('push_preview', v); return Core.ls('push_preview') !== '0'; } catch (e) { return true; } }
    function devId() { try { var d = Core.ls('dev_id') || localStorage.getItem('dev_id'); if (!d) d = uid('d'); Core.ls('dev_id', d); return d; } catch (e) { return 'd'; } }
    var pushReady = function () { return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window; };
    async function pushStatus() {
        var el = $('#pushState'); if (!el) return;
        if (!pushReady()) { el.textContent = /iPhone|iPad/.test(navigator.userAgent) ? '홈 화면 앱에서만 돼요' : '이 브라우저는 안 돼요'; return; }
        var sub = null; try { sub = await (await navigator.serviceWorker.ready).pushManager.getSubscription(); } catch (e) {}
        el.textContent = Notification.permission === 'denied' ? '차단됨 (기기 설정에서 허용)' : sub ? '켜짐' : '꺼짐';
    }
    async function backCheck() {           // 앱을 지웠다 다시 깔면 이 기기의 알림 · 공용 서버 로그인이 풀림 → 다시 켜라고 알려 줌
        if (!cfgReady()) return;
        var k = 'back_ck:' + Core.repo(), last = 0; try { last = +localStorage.getItem(k) || 0; } catch (e) {}
        if (Date.now() - last < 3 * 86400000) return;
        var needSb = C('sb_used') && !sbOn(), needPush = false;
        var app = (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone;
        if (app && 'PushManager' in window && window.Notification && Notification.permission !== 'denied') {
            try { needPush = !(await (await navigator.serviceWorker.ready).pushManager.getSubscription()); } catch (e) {}
        }
        if (!needSb && !needPush) return;
        try { localStorage.setItem(k, String(Date.now())); } catch (e) {}
        sheet('다시 켜 주세요', '<p class="desc">이 기기에서 꺼져 있는 게 있어요. 앱을 지웠다 다시 깔면 기기에 저장된 알림 · 로그인이 풀려요. 대화 · 기억은 그대로예요.</p>' +
            (needPush ? '<div class="btns"><button type="button" class="btn primary" id="bkPush">알림 다시 켜기</button></div>' : '') +
            (needSb ? '<p class="desc">공용 서버(인스타 친구 · 디엠) 로그인이 풀렸어요. 전에 쓰던 방법으로 다시 로그인하면 친구가 그대로 돌아와요.</p><div class="btns"><button type="button" class="btn" id="bkGh">GitHub로 로그인</button><button type="button" class="btn" id="bkKk">카카오로 로그인</button></div>' : ''));
        var b = $('#bkPush'); if (b) b.onclick = function () { $('#sheet').hidden = true; pushOn(); };
        b = $('#bkGh'); if (b) b.onclick = function () { sbLogin('github'); };
        b = $('#bkKk'); if (b) b.onclick = function () { sbLogin('kakao'); };
    }
    setTimeout(function () { backCheck().catch(function () {}); }, 9000);
    async function pushOn(quiet) {
        if (!pushReady()) return toast(/iPhone|iPad/.test(navigator.userAgent) ? '사파리 공유 → 홈 화면에 추가한 앱에서 켜 주세요' : '이 브라우저는 알림을 못 받아요', 3500);
        var perm = await Notification.requestPermission();          // 버튼 누른 직후에 바로 물어야 함 (아이폰)
        if (perm !== 'granted') return toast('알림을 허용해 주세요', 3000);
        try {
            var reg = await navigator.serviceWorker.ready;
            var cur = (await Core.readJSON(PUSH, { subs: [] })).data || { subs: [] };
            var v = cur.vapid;
            if (!v) {                                                   // 처음 한 번: 알림용 열쇠 만들기 (암호화돼서 저장)
                var kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign']);
                var nv = { d: (await crypto.subtle.exportKey('jwk', kp.privateKey)).d, pub: b64u(new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey))) };
                v = (await Core.modifyJSON(PUSH, { subs: [] }, function (d) { if (!d.vapid) d.vapid = nv; })).vapid;
            }
            var old = await reg.pushManager.getSubscription();
            if (old) await old.unsubscribe();
            var sub = (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: Core.unb64(v.pub) })).toJSON();
            var me = { id: devId(), endpoint: sub.endpoint, keys: sub.keys, preview: pushPrev(), label: /iPhone|iPad/.test(navigator.userAgent) ? 'iPhone' : /Android/.test(navigator.userAgent) ? 'Android' : 'PC', at: stamp() };
            await Core.modifyJSON(PUSH, { subs: [] }, function (d) {
                d.subs = (d.subs || []).filter(function (x) { return x.id !== me.id && x.endpoint !== me.endpoint; }).concat([me]);
            });
            if (!quiet) toast('알림을 켰어요. 테스트 알림을 눌러 확인해 보세요', 3000);
        } catch (e) { toast('알림을 켜지 못했어요: ' + ((e && e.message) || ''), 3500); }
        pushStatus();
    }
    async function pushOff() {
        try {
            var reg = await navigator.serviceWorker.ready, sub = await reg.pushManager.getSubscription();
            if (sub) await sub.unsubscribe();
            var id = devId();
            await Core.modifyJSON(PUSH, { subs: [] }, function (d) { d.subs = (d.subs || []).filter(function (x) { return x.id !== id; }); });
            toast('이 기기 알림을 껐어요');
        } catch (e) { fail(e); }
        pushStatus();
    }
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(function () {});
    function clearBadge() {
        if (navigator.clearAppBadge) navigator.clearAppBadge().catch(function () {});
        if ('serviceWorker' in navigator) navigator.serviceWorker.getRegistration().then(function (r) {
            if (r && r.getNotifications) r.getNotifications().then(function (ns) { ns.forEach(function (n) { n.close(); }); });
        }).catch(function () {});
    }
    clearBadge();
    document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') clearBadge(); });

    // ---------------------------------------------------------------- 시작
    try { if (navigator.storage && navigator.storage.persist && Core.token()) navigator.storage.persist(); } catch (e) {}   // 브라우저가 기록을 함부로 안 지우게
    // 예전(이름 앞에 저장소 이름이 없던 때) 기록 옮기기: 이 저장소에 실제로 맞는 토큰·열쇠일 때만
    async function migrateOld() {
        var ot, ok;
        try { ot = localStorage.getItem('gh_token'); ok = localStorage.getItem('vault_key'); } catch (e) { return; }
        if (!ot || !ok || Core.token()) return;
        Core.token(ot); Core.keyText(ok);
        try { await Core.api(''); await Core.readJSON(CONFIG, null); }
        catch (e) { Core.token(''); Core.keyText(''); return; }
        ['chat_fs', 'seen_at', 'push_preview'].forEach(function (k) { try { var v = localStorage.getItem(k); if (v && !Core.ls(k)) Core.ls(k, v); } catch (e) {} });
    }

    // ---------------------------------------------------------------- PC 화면 (넓은 창 + 마우스): 왼쪽 메뉴 · 가운데 카톡 · 오른쪽 캐릭터 패널, 만나기 = 카톡 | 행동 나란히
    var PCQ = matchMedia('(min-width: 1100px) and (pointer: fine)');
    var pcOpt = (function () { try { return JSON.parse(localStorage.getItem('pc_opt') || '{}') || {}; } catch (e) { return {}; } })();
    function pcSave() { try { localStorage.setItem('pc_opt', JSON.stringify(pcOpt)); } catch (e) {} }
    function pcOn() { return document.body.classList.contains('pc'); }
    function pcBuild() {
        if ($('#pcPanel')) return;
        var nav = $('#tabs'), keys = { chat: 1, rp: 2, letters: 3, feed: 4, settings: ',' };
        $$('#tabs button').forEach(function (b) { var k = keys[b.dataset.tab]; if (k != null && !b.querySelector('.pc-kb')) b.insertAdjacentHTML('beforeend', '<kbd class="pc-kb">' + (navigator.platform.indexOf('Mac') >= 0 ? '⌘' : 'Ctrl ') + k + '</kbd>'); });
        nav.insertAdjacentHTML('afterbegin', '<div class="pc-me" id="pcMe"></div>');
        nav.insertAdjacentHTML('beforeend', '<button type="button" class="pc-slim" id="pcSlim"><i class="pc-ham"></i><span>메뉴 접기</span></button>');
        $('#pcSlim').onclick = function () { pcOpt.slim = !pcOpt.slim; pcSave(); pcApply(); };
        // 카톡 머리: 만나기
        var acts = $('#chat .top.room .acts');
        acts.insertAdjacentHTML('afterbegin', '<button type="button" class="pc-meet" id="pcMeet">만나기</button>');
        $('#pcMeet').onclick = function () { pcMeet(!pcOpt.split); };
        // 행동 머리: 크게 · 헤어지기
        $('#rp .rp-top').insertAdjacentHTML('beforeend', '<span class="pc-rpb"><button type="button" id="pcWide">크게</button><button type="button" id="pcLeave">헤어지기</button></span>');
        $('#pcWide').onclick = function () { pcOpt.wide = !pcOpt.wide; pcSave(); pcApply(); };
        $('#pcLeave').onclick = function () { pcMeet(false); };
        // 경계선 · 패널
        $('#rp').insertAdjacentHTML('beforebegin', '<div class="pc-div" id="pcDiv" title="끌어서 비율 바꾸기 · 두 번 누르면 반반"></div>');
        $('#app').insertAdjacentHTML('beforeend', '<aside class="pc-panel" id="pcPanel"><nav class="pc-ptabs"><button type="button" data-pt="now">지금</button><button type="button" data-pt="mem">기억</button>' +
            '<button type="button" class="pc-pfold" id="pcFold" title="패널 접기">⇥</button></nav><div class="pc-pbody" id="pcPBody"></div></aside>' +
            '<button type="button" class="pc-punfold" id="pcUnfold" title="패널 펴기">⇤</button>');
        $('#pcFold').onclick = function () { pcOpt.fold = true; pcSave(); pcApply(); };
        $('#pcUnfold').onclick = function () { pcOpt.fold = false; pcSave(); pcApply(); };
        $$('#pcPanel [data-pt]').forEach(function (b) { b.onclick = function () { pcOpt.pt = b.dataset.pt; pcSave(); pcPanel(); }; });
        var dv = $('#pcDiv');
        dv.addEventListener('pointerdown', function (e) {
            e.preventDefault(); dv.setPointerCapture(e.pointerId); document.body.classList.add('pc-drag');
            var box = $('#app').getBoundingClientRect(), left = $('#chat').getBoundingClientRect().left, right = $('#rp').getBoundingClientRect().right;
            var mv = function (ev) { var r = (ev.clientX - left) / (right - left); pcOpt.ratio = Math.min(.75, Math.max(.25, r)); pcOpt.wide = false; pcApply(); };
            var up = function () { dv.removeEventListener('pointermove', mv); dv.removeEventListener('pointerup', up); document.body.classList.remove('pc-drag'); pcSave(); };
            dv.addEventListener('pointermove', mv); dv.addEventListener('pointerup', up);
        });
        dv.addEventListener('dblclick', function () { pcOpt.ratio = .5; pcOpt.wide = false; pcSave(); pcApply(); });
        document.addEventListener('keydown', function (e) {
            if (!pcOn() || !(e.metaKey || e.ctrlKey) || e.altKey) return;
            var m = { '1': 'chat', '2': 'rp', '3': 'letters', '4': 'feed', ',': 'settings' }[e.key];
            if (m) { e.preventDefault(); var b = $('#tabs [data-tab=' + m + ']'); if (b) b.click(); return; }
            if (e.key === 'm' || e.key === 'M') { e.preventDefault(); pcMeet(!pcOpt.split); }
        });
    }
    function pcMeet(on) {
        pcOpt.split = !!on; pcSave();
        if (on) { show('chat'); rpBottom(); setTimeout(function () { $('#rpIn').focus(); }, 50); } else if (tab === 'rp') show('chat'); else pcApply();
    }
    function pcApply() {
        var b = document.body, pc = PCQ.matches && tab !== 'setup';
        b.classList.toggle('pc', pc);
        if (!pc) { b.classList.remove('pc-split', 'pc-slim', 'pc-fold', 'pc-wide', 'pc-chat'); $('#chat').style.flex = ''; $('#rp').style.flex = ''; return; }
        pcBuild();
        var two = !!pcOpt.split && (tab === 'chat' || tab === 'rp');     // !! : undefined 면 classList.toggle 이 켰다 껐다 해 버림
        b.classList.toggle('pc-split', two);
        b.classList.toggle('pc-slim', !!pcOpt.slim);
        b.classList.toggle('pc-fold', !!pcOpt.fold);
        b.classList.toggle('pc-wide', two && !!pcOpt.wide);
        b.classList.toggle('pc-chat', tab === 'chat' || two);
        if (two) { $('#chat').hidden = false; $('#rp').hidden = false; $('#rooms').hidden = true; }
        else { if (tab !== 'rp') $('#rp').hidden = true; if (tab !== 'chat') $('#chat').hidden = true; }
        var r = Math.min(.75, Math.max(.25, +pcOpt.ratio || .5));          // 사파리는 flex 안의 calc() 를 못 읽어서 직접 넣음
        $('#chat').style.flex = two ? (pcOpt.wide ? '0 0 340px' : r + ' 1 0px') : '';
        $('#rp').style.flex = two ? (pcOpt.wide ? '1 1 0px' : (1 - r) + ' 1 0px') : '';
        try {
        $('#tabs').hidden = tab === 'setup';
        $('#pcMeet').classList.toggle('on', !!pcOpt.split); $('#pcMeet').textContent = pcOpt.split ? '만나는 중' : '만나기';
        $('#pcWide').textContent = pcOpt.wide ? '반반' : '크게';
        $('#pcSlim span').textContent = pcOpt.slim ? '메뉴 펴기' : '메뉴 접기';
        $$('#tabs button[data-tab]').forEach(function (x) { x.classList.toggle('on', x.dataset.tab === (two ? 'chat' : tab === 'rooms' ? 'chat' : tab === 'letterView' || tab === 'todo' ? 'letters' : tab)); });
        $('#pcMe').innerHTML = '<span class="pc-meav">' + esc(String(C('user_name') || '나').trim()[0] || '나') + '</span><b>' + esc(C('user_name') || '나') + '</b>';
        pcPanel();
        } catch (e) { console.error(e); toast('PC 화면 오류: ' + (e && e.message || e), 4000); }
    }
    function pcAfter(name) {
        if (!PCQ.matches) return;
        if (name === 'rooms') { show('chat'); return; }        // PC 는 방 목록 없이 바로 카톡
        pcApply();
        try {
            if (pcOpt.split && name === 'rp') { renderChat(); scrollBottom(); }
            if (pcOpt.split && name === 'chat') { renderRp(); rpBottom(); }
        } catch (e) { console.error(e); toast('PC 화면 오류: ' + (e && e.message || e), 4000); }
    }
    function pcPanel() {
        var el = $('#pcPBody'); if (!el || !pcOn()) return;
        var pt = pcOpt.pt || 'now', n = store.now || {}, sg = store.song || {}, nm = C('ai_name') || 'AI';
        $$('#pcPanel [data-pt]').forEach(function (b) { b.classList.toggle('on', b.dataset.pt === pt); });
        var since = String(C('anniv') || '').trim() || (store.chat && store.chat[0] ? store.chat[0].at.slice(0, 10) : ''), dd = 0;
        if (since) { dd = Math.floor((Date.now() - new Date(since + 'T00:00:00').getTime()) / 864e5) + 1; }
        var last = (store.chat || []).filter(function (m) { return m.from === 'ai'; }).slice(-1)[0];
        var h = '<div class="pc-who"><img class="pc-av" src="' + esc(avURL || 'theme/profile.png') + '" alt=""><b>' + esc(nm) + '</b><small>' +
            [dd > 0 ? 'D+' + dd : '', last ? '마지막 대화 ' + whenLabel(last.at) : ''].filter(Boolean).map(esc).join(' · ') + '</small></div>';
        if (pt === 'mem') {
            var mem = ((store.memory || {}).summary || '').trim();
            h += '<div class="pc-card"><small>' + esc(nm) + '이(가) 기억하는 것</small><p class="pc-mem">' + (mem ? esc(mem) : '아직 정리된 기억이 없어요') + '</p></div>';
        } else {
            h += n.doing ? '<div class="pc-card pc-now"><small>지금 ' + esc(nm) + '은(는)</small><b>' + esc(n.doing + (n.place ? ' · ' + n.place : '')) + '</b>' + (n.think ? '<p>“' + esc(n.think) + '”</p>' : '') + (n.mood ? '<em>' + esc(n.mood) + '</em>' : '') + '</div>'
                : '<div class="pc-card"><small>지금</small><p>' + esc(statusText() || '아직 정해진 “지금”이 없어요 (설정 → 위젯에서 켜기)') + '</p></div>';
            if (n.miss != null) h += '<div class="pc-miss"><small>보고 싶은 정도</small><i><b style="width:' + Math.max(0, Math.min(100, +n.miss || 0)) + '%"></b></i></div>';
            if (sg.title) h += '<div class="pc-song"><small>오늘의 노래</small>' + (sg.url ? '<a href="' + esc(sg.url) + '" target="_blank" rel="noopener">' : '<div>') +
                '<b>' + esc(sg.title) + '</b><span>' + esc(sg.artist || '') + (sg.url ? ' · 눌러서 스포티파이' : '') + '</span>' + (sg.url ? '</a>' : '</div>') + (sg.say ? '<p>“' + esc(sg.say) + '”</p>' : '') + '</div>';
            if (statusText() && n.doing) h += '<div class="pc-st"><small>상태메시지</small><p>' + esc(statusText()) + '</p></div>';
        }
        el.innerHTML = h;
    }
    PCQ.addEventListener('change', function () { pcApply(); if (!PCQ.matches) show(tab); });
    Core.restoreAuth().then(migrateOld).then(function () {
        if (!Core.token() || !Core.keyText()) startSetup(); else enter();
    });
})();

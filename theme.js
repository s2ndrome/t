/* ==========================================================================
   theme.js — 테마 (이 기기에만 저장)
     zin     : 기본 (부르부르)
     kakao   : 카카오톡 기본 UI (채팅방 색 바꾸기)
     imsg    : 아이메시지 UI
     custom  : .ktheme 파일을 올리면 브라우저에서 바로 풀어서 적용
   ========================================================================== */
(function (g) {
    'use strict';
    var Core = g.Core;
    var ROOMS = ['#b2c7da', '#9bbbd4', '#c9d8c5', '#f4d9d0', '#e3d7f0', '#f5ecd7', '#2f3437', '#ffffff'];

    function get(k) { return Core.ls(k); }
    function set(k, v) { Core.ls(k, v); }
    function idbGet(k) { return Core.idbGet ? Core.idbGet(k) : Promise.resolve(null); }

    // ---------------------------------------------------------------- 선 아이콘 (탭용, CSS 배경 그림)
    var TAB = {
        chat: '<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/>',
        rp: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18.5 20a6.5 6.5 0 0 0-2.5-5.1"/>',
        letter: '<rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="m3.5 6.5 8.5 6.5 8.5-6.5"/>',
        set: '<circle cx="12" cy="12" r="3"/><circle cx="12" cy="12" r="7"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9 7 7M17 17l2.1 2.1M4.9 19.1 7 17M17 7l2.1-2.1"/>'
    };
    function svgURL(name, color, fill) {
        var s = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="' + (fill || 'none') + '" stroke="' + color +
            '" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' + TAB[name] + '</svg>';
        return 'url("data:image/svg+xml,' + encodeURIComponent(s) + '")';
    }
    function tabCSS(P, off, on) {
        return ['chat', 'rp', 'letter', 'set'].map(function (n) {
            return P + ' .tabs .t-' + n + ' { background-image: ' + svgURL(n, off) + '; background-size: 25px; }\n' +
                   P + ' .tabs .on .t-' + n + ' { background-image: ' + svgURL(n, on) + '; }';
        }).join('\n') + '\n' + P + ' .tabs i { width: 30px; height: 30px; margin: 3px 0 2px; }';
    }

    // ---------------------------------------------------------------- 공통: 원래 테마(부르부르) 그림 끄기
    function reset(P) {
        return P + ' .bub { border-image: none; border: 0; }\n' +
            P + ' .row.me.first .bub.txt { margin-top: 0; }\n' +
            P + ' .row.me .bub.txt::after { content: none; }\n' +
            P + ' .row.me .col { margin-right: 0; }\n';
    }

    // ---------------------------------------------------------------- 카카오톡 기본
    function kakaoCSS() {
        var room = get('theme_room') || ROOMS[0], P = 'html[data-theme="kakao"]';
        var dark = luma(room) < 0.45;
        return P + ' { --bg: ' + room + '; --bar: #fff; --text: #191919; --sub: #555; --bub-text: #191919; --accent: #fee500; --accent-strong: #3c1e1e; }\n' +
            P + ' #app { background: #fff; }\n' +
            P + ' #chat { background: ' + room + '; }\n' +
            P + ' .top.room { background: linear-gradient(' + hexA(room, .92) + ', ' + hexA(room, 0) + '); }\n' +
            P + ' .top.room .title { color: ' + (dark ? '#fff' : '#191919') + '; }\n' +
            P + ' .name { color: ' + (dark ? '#e5e5e5' : '#3b3b3b') + '; }\n' +
            P + ' .meta { color: ' + (dark ? '#cfcfcf' : '#555') + '; }\n' +
            P + ' .day span { background: rgba(0,0,0,.18); color: #fff; }\n' +
            reset(P) +
            P + ' .bub { background: #fff; color: #191919; border-radius: 14px; padding: 7px 10px; }\n' +
            P + ' .row.me .bub { background: #fee500; }\n' +
            P + ' .row.ai.first .line:first-child .bub::before { content: ""; position: absolute; left: -5px; top: 9px; border: 5px solid transparent; border-right: 6px solid #fff; border-left: 0; }\n' +
            P + ' .row.me.first .line:first-child .bub::before { content: ""; position: absolute; right: -5px; top: 9px; border: 5px solid transparent; border-left: 6px solid #fee500; border-right: 0; }\n' +
            P + ' .row.ai.first .line:first-child .bub { border-top-left-radius: 6px; }\n' +
            P + ' .row.me.first .line:first-child .bub { border-top-right-radius: 6px; }\n' +
            P + ' .typing .bub { padding: 7px 12px; }\n' +
            P + ' .composer { background: #fff; border: 0; border-radius: 0; margin: 0; padding: 7px 10px calc(7px + env(safe-area-inset-bottom)); box-shadow: 0 -1px 0 #eee; backdrop-filter: none; -webkit-backdrop-filter: none; }\n' +
            P + ' .composer .field { background: #f4f4f4; border-radius: 20px; }\n' +
            P + ' .plus { background: none; color: #8a8a8a; }\n' +
            P + ' .send { background: #fee500; color: #3c1e1e; }\n' +
            P + ' .send:disabled, ' + P + ' .send.mic { background: #f4f4f4; color: #8a8a8a; }\n' +
            P + ' .tabs { background: #fff; border-top: 1px solid #eee; }\n' +
            P + ' .tabs .on { color: #191919; }\n' +
            tabCSS(P, '#9a9a9a', '#191919') + '\n' +
            P + ' .model-chip { background: rgba(255,255,255,.8); color: #3c1e1e; }\n' +
            P + ' .top:not(.room):not(.set-top) { background: #fff; }\n' +
            P + ' .paper-bg:not(#settings), ' + P + ' #rp { background: #fff; }\n';
    }

    // ---------------------------------------------------------------- 아이메시지
    function imsgCSS() {
        var P = 'html[data-theme="imsg"]', BLUE = '#0b84ff', GRAY = '#e9e9eb';
        return P + ' { --bg: #fff; --bar: #f9f9f9; --text: #000; --sub: #8e8e93; --bub-text: #000; --accent: ' + BLUE + '; --accent-strong: ' + BLUE + '; }\n' +
            P + ' #app { background: #fff; }\n' +
            P + ' #chat { background: #fff; }\n' +
            // 위: 가운데 프사 + 이름 (작게)
            P + ' .top.room { background: rgba(249,249,249,.94); backdrop-filter: blur(20px); -webkit-backdrop-filter: blur(20px); border-bottom: .5px solid #d1d1d6; padding-bottom: 6px; align-items: start; }\n' +
            P + ' .top.room .glass { background: none; border: 0; box-shadow: none; backdrop-filter: none; -webkit-backdrop-filter: none; }\n' +
            P + ' .top.room .back, ' + P + ' .top.room .ic { color: ' + BLUE + '; }\n' +
            P + ' .top-av { display: block; width: 44px; height: 44px; border-radius: 50%; margin: 2px auto 3px; }\n' +
            P + ' .top.room .title { font-size: 11.5px; font-weight: 400; color: #000; }\n' +
            P + ' .model-chip { background: none; box-shadow: none; color: #8e8e93; font-weight: 400; padding: 0 6px; }\n' +
            P + ' #chat .msgs { padding-top: calc(env(safe-area-inset-top) + 104px); }\n' +
            // 프사 · 이름 없이
            P + ' .row .av, ' + P + ' .row .name, ' + P + ' .row .gap { display: none; }\n' +
            P + ' .row { margin-top: 2px; } ' + P + ' .row.first { margin-top: 10px; }\n' +
            P + ' .col { max-width: 75%; } ' + P + ' .row.me .col { max-width: 75%; }\n' +
            reset(P) +
            P + ' .bub { background: ' + GRAY + '; color: #000; border-radius: 18px; padding: 7px 12px; }\n' +
            P + ' .row.me .bub { background: ' + BLUE + '; color: #fff; }\n' +
            P + ' .row.me .bub a { color: #fff; text-decoration: underline; }\n' +
            // 꼬리: 같은 사람 묶음의 마지막 말풍선
            // 꼬리: 같은 사람 묶음의 마지막 말풍선 (말풍선 안쪽에 그려서 화면 밖으로 안 나감)
            P + ' .row.me:not(:has(+ .row.me)) .line:last-child .bub::before { content: ""; position: absolute; top: auto; left: auto; bottom: 0; right: -8px; width: 20px; height: 20px; z-index: -1; background: ' + BLUE + '; border-bottom-left-radius: 15px; }\n' +
            P + ' .row.me:not(:has(+ .row.me)) .line:last-child .bub::after { content: ""; position: absolute; top: auto; left: auto; bottom: 0; right: -10px; width: 10px; height: 20px; z-index: -1; background: #fff; border-bottom-left-radius: 10px; }\n' +
            P + ' .row.ai:not(:has(+ .row.ai)) .line:last-child .bub::before { content: ""; position: absolute; top: auto; right: auto; bottom: 0; left: -8px; width: 20px; height: 20px; z-index: -1; background: ' + GRAY + '; border-bottom-right-radius: 15px; }\n' +
            P + ' .row.ai:not(:has(+ .row.ai)) .line:last-child .bub::after { content: ""; position: absolute; top: auto; right: auto; bottom: 0; left: -10px; width: 10px; height: 20px; z-index: -1; background: #fff; border-bottom-right-radius: 10px; }\n' +
            P + ' .row.me { padding-right: 10px; } ' + P + ' .row.ai { padding-left: 10px; }\n' +
            P + ' #chat .msgs { overflow-x: hidden; }\n' +
            P + ' .bub::after { content: none; }\n' +
            P + ', ' + P + ' body { background: #f9f9f9; }\n' +
            P + ' .bub { max-width: 100%; }\n' +
            P + ' .bub { isolation: isolate; }\n' +
            // 선택 모드: 그림자 대신 살짝 어둡게 (꼬리 조각이 비치지 않게)
            P + ' body.selecting .row.picked .bub, ' + P + ' body.selecting .row.picked .pic { filter: none; opacity: .55; }\n' +
            P + ' .bub.hl { animation: none; filter: brightness(.9); }\n' +
            // 음성 · 통화 말풍선
            P + ' .row.me .bub.voice .pl, ' + P + ' .row.me .bub.callcard .ci { background: rgba(255,255,255,.28); }\n' +
            P + ' .row.me .bub.voice .wave { background: repeating-linear-gradient(90deg, rgba(255,255,255,.85) 0 2px, transparent 2px 5px); }\n' +
            P + ' .row.me .bub.callcard small { color: rgba(255,255,255,.8); }\n' +
            P + ' .row.ai .bub.voice .pl, ' + P + ' .row.ai .bub.callcard .ci { background: ' + BLUE + '; }\n' +
            P + ' .row.ai .bub.voice .wave { background: repeating-linear-gradient(90deg, #a1a1a6 0 2px, transparent 2px 5px); }\n' +
            P + ' .bub.callcard small { color: #8e8e93; }\n' +
            P + ' .typing .dots i { background: #8e8e93; }\n' +
            P + ' .meta { color: #8e8e93; }\n' +
            P + ' .meta .one { color: ' + BLUE + '; }\n' +
            P + ' .day span { background: none; color: #8e8e93; font-size: 11px; padding: 0; }\n' +
            // 아래 입력창
            P + ' .composer { background: #fff; border: 0; border-radius: 0; margin: 0; padding: 6px 10px calc(6px + env(safe-area-inset-bottom)); box-shadow: none; backdrop-filter: none; -webkit-backdrop-filter: none; align-items: center; }\n' +
            P + ' .composer .field { border: 1px solid #c7c7cc; border-radius: 18px; padding: 0 2px 0 4px; }\n' +
            P + ' .composer textarea { padding: 6px 8px; }\n' +
            P + ' .composer textarea::placeholder { color: #a1a1a6; }\n' +
            P + ' .plus { background: #e9e9eb; color: #8e8e93; width: 32px; height: 32px; }\n' +
            P + ' .send { background: ' + BLUE + '; color: #fff; width: 30px; height: 30px; }\n' +
            P + ' .send:disabled, ' + P + ' .send.mic { background: none; color: #8e8e93; }\n' +
            P + ' .tabs { background: rgba(249,249,249,.94); border-top: .5px solid #d1d1d6; }\n' +
            P + ' .tabs .on { color: ' + BLUE + '; }\n' +
            tabCSS(P, '#8e8e93', BLUE) + '\n' +
            P + ' .room-row:active { background: #f2f2f7; }\n' +
            P + ' .top:not(.room):not(.set-top) { background: rgba(249,249,249,.94); border-bottom: .5px solid #d1d1d6; }\n' +
            P + ' .paper-bg:not(#settings), ' + P + ' #rp { background: #fff; }\n';
    }

    // 아이메시지 꼬리 그림 (오른쪽 = 내 것)
    function tail(c, right) {
        var d = right ? 'M0 0 C1 8 3 13 0 17 C5 17 10 15 15 12.5 C10 10 8 5 8 0 Z' : 'M15 0 C14 8 12 13 15 17 C10 17 5 15 0 12.5 C5 10 7 5 7 0 Z';
        return 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 15 17"><path fill="' + c + '" d="' + d + '"/></svg>');
    }
    // ---------------------------------------------------------------- 색 도우미
    function hex(c) { c = String(c || '').trim(); if (!c) return ''; if (/^[0-9a-f]{3,8}$/i.test(c)) c = '#' + c; return /^#[0-9a-f]{3,8}$/i.test(c) ? c : ''; }
    function rgb(c) { c = hex(c).slice(1); if (c.length === 3) c = c.replace(/./g, '$&$&'); var n = parseInt(c.slice(0, 6), 16) || 0; return [n >> 16 & 255, n >> 8 & 255, n & 255]; }
    function luma(c) { var r = rgb(c); return (0.299 * r[0] + 0.587 * r[1] + 0.114 * r[2]) / 255; }
    function hexA(c, a) { var r = rgb(c); return 'rgba(' + r.join(',') + ',' + a + ')'; }

    // ---------------------------------------------------------------- .ktheme (zip) 풀기
    async function unzip(buf) {
        var u8 = new Uint8Array(buf), dv = new DataView(buf), i, files = {};
        for (i = u8.length - 22; i >= Math.max(0, u8.length - 65600); i--) if (dv.getUint32(i, true) === 0x06054b50) break;
        if (i < 0 || dv.getUint32(i, true) !== 0x06054b50) throw new Error('zip 파일이 아니에요');
        var n = dv.getUint16(i + 10, true), off = dv.getUint32(i + 16, true), td = new TextDecoder();
        for (var k = 0; k < n; k++) {
            if (dv.getUint32(off, true) !== 0x02014b50) break;
            var method = dv.getUint16(off + 10, true), csize = dv.getUint32(off + 20, true);
            var nl = dv.getUint16(off + 28, true), el = dv.getUint16(off + 30, true), cl = dv.getUint16(off + 32, true), lho = dv.getUint32(off + 42, true);
            var name = td.decode(u8.subarray(off + 46, off + 46 + nl));
            off += 46 + nl + el + cl;
            if (/\/$/.test(name) || /(^|\/)(__MACOSX|\.)/.test(name)) continue;
            files[name] = { method: method, csize: csize, lho: lho };
        }
        async function read(name) {
            var f = files[name], h = f.lho, start = h + 30 + dv.getUint16(h + 26, true) + dv.getUint16(h + 28, true);
            var data = u8.slice(start, start + f.csize);
            if (f.method === 0) return data;
            if (f.method !== 8) throw new Error('이 압축 방식은 못 읽어요');
            if (!g.DecompressionStream) throw new Error('이 브라우저는 테마 파일을 못 풀어요 (최신 사파리 · 크롬에서 해 주세요)');
            var st = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
            return new Uint8Array(await new Response(st).arrayBuffer());
        }
        return { names: Object.keys(files), read: read };
    }

    function parseCSS(text) {
        text = text.replace(/^﻿/, '').replace(/\/\*[\s\S]*?\*\//g, '');
        var out = {}, re = /([A-Za-z][\w-]*)\s*\{([^}]*)\}/g, m;
        while ((m = re.exec(text))) {
            var o = out[m[1]] = {};
            m[2].split(';').forEach(function (line) {
                var i = line.indexOf(':'); if (i < 0) return;
                o[line.slice(0, i).trim().toLowerCase()] = line.slice(i + 1).trim();
            });
        }
        return out;
    }
    function imgRef(v) {   // 'file.png' 15px 55px
        var m = /['"]([^'"]+)['"](?:\s+([\d.]+)(?:px)?\s+([\d.]+)(?:px)?)?/.exec(v || '');
        return m ? { file: m[1], x: m[2] ? +m[2] : null, y: m[3] ? +m[3] : null } : null;
    }
    function insets(v) { var a = String(v || '').match(/-?[\d.]+/g); return a && a.length >= 4 ? a.map(Number) : null; }   // top left bottom right

    function toDataURL(bytes, type) {
        return new Promise(function (res) { var r = new FileReader(); r.onload = function () { res(r.result); }; r.readAsDataURL(new Blob([bytes], { type: type })); });
    }
    function size(url) {
        return new Promise(function (res) { var i = new Image(); i.onload = function () { res([i.naturalWidth, i.naturalHeight]); }; i.onerror = function () { res(null); }; i.src = url; });
    }

    async function buildCustom(file) {
        var z = await unzip(await file.arrayBuffer());
        var byBase = {};
        z.names.forEach(function (n) { byBase[n.split('/').pop().toLowerCase()] = n; });
        var cssName = z.names.find(function (n) { return /kakaotalktheme\.css$/i.test(n); }) || z.names.find(function (n) { return /\.css$/i.test(n); });
        if (!cssName) throw new Error('테마 파일 안에 KakaoTalkTheme.css 가 없어요');
        var css = parseCSS(new TextDecoder().decode(await z.read(cssName)));
        var cache = {};
        async function img(fname) {      // 'a.png' → { url, w, h, s(배율) }
            if (!fname) return null;
            if (cache[fname] !== undefined) return cache[fname];
            var base = fname.replace(/\.png$/i, '').toLowerCase(), hit = null;
            [['@3x.png', 3], ['@2x.png', 2], ['.png', 1]].some(function (c) { var n = byBase[base + c[0]]; if (n) { hit = [n, c[1]]; return true; } return false; });
            if (!hit) return (cache[fname] = null);
            var url = await toDataURL(await z.read(hit[0]), 'image/png'), wh = await size(url);
            return (cache[fname] = wh ? { url: url, w: wh[0], h: wh[1], s: hit[1] } : null);
        }
        var P = 'html[data-theme="custom"]', out = [];
        var S = function (sec, k) { return (css[sec] || {})[k] || ''; };
        var name = (S('ManifestStyle', '-kakaotalk-theme-name') || file.name.replace(/\.\w+$/, '')).replace(/^['"]|['"]$/g, '');

        // 색
        var chatBg = hex(S('BackgroundStyle-ChatRoom', 'background-color')) || '#ffffff';
        var bar = hex(S('InputBarStyle-Chat', 'background-color')) || '#ffffff';
        var head = hex(S('HeaderStyle-Main', '-ios-text-color')) || hex(S('MainViewStyle-Primary', '-ios-text-color')) || '#191919';
        var sub = hex(S('MainViewStyle-Primary', '-ios-description-text-color')) || '#666666';
        var sendTx = hex(S('MessageCellStyle-Send', '-ios-text-color')) || '#191919';
        var recvTx = hex(S('MessageCellStyle-Receive', '-ios-text-color')) || '#191919';
        var btn = hex(S('InputBarStyle-Chat', '-ios-send-normal-foreground-color')) || head;
        var sendBg = hex(S('InputBarStyle-Chat', '-ios-send-normal-background-color')) || bar;
        out.push(P + ' { --bg: ' + chatBg + '; --bar: ' + bar + '; --text: ' + head + '; --sub: ' + sub + '; --bub-text: ' + recvTx + '; --btn: ' + btn + '; }');

        // 배경
        var bg = await img((imgRef(S('BackgroundStyle-ChatRoom', '-ios-background-image')) || {}).file);
        out.push(P + ' #app { background: ' + chatBg + (bg ? ' url("' + bg.url + '") center / cover no-repeat' : '') + '; }');
        out.push(P + ' .top.room { background: linear-gradient(' + hexA(chatBg, .85) + ', ' + hexA(chatBg, 0) + '); }');
        out.push(P + ' .top.room .title, ' + P + ' .name { color: ' + head + '; }');

        // 말풍선: 그림의 늘어나는 점(x, y)을 기준으로 border-image 를 만듦
        out.push(reset(P));
        async function bubble(sel, sec, key, inKey, txt) {
            var r = imgRef(S(sec, key)), im = r && await img(r.file), ins = insets(S(sec, inKey));
            if (!im) return false;
            var s = im.s, W = im.w / s, H = im.h / s;
            var x = r.x != null ? r.x : Math.floor(W / 2), y = r.y != null ? r.y : Math.floor(H / 2);
            var L = Math.max(0, Math.min(x, W - 1)), T = Math.max(0, Math.min(y, H - 1)), R = Math.max(0, W - L - 1), B = Math.max(0, H - T - 1);
            var pad = ins ? [ins[0], ins[3], ins[2], ins[1]] : [8, 12, 8, 12];          // top right bottom left
            out.push(sel + ' { border-style: solid; border-color: transparent; border-width: 0; color: ' + txt + '; ' +
                'padding: ' + pad.map(function (v) { return Math.max(0, v) + 'px'; }).join(' ') + '; ' +
                'min-width: ' + (L + R + 1) + 'px; min-height: ' + (T + B + 1) + 'px; ' +
                'border-image: url("' + im.url + '") ' + [T * s, R * s, B * s, L * s].map(Math.round).join(' ') + ' fill / ' +
                [T, R, B, L].map(function (v) { return v + 'px'; }).join(' ') + ' stretch; }');
            return true;
        }
        var R1 = P + ' .row.ai.first .line:first-child .bub', R2 = P + ' .row.ai .bub';
        var S1 = P + ' .row.me.first .line:first-child .bub', S2 = P + ' .row.me .bub';
        // 묶음(2번째부터) 먼저, 첫 말풍선은 뒤에 (뒤가 이김)
        if (!(await bubble(R2, 'MessageCellStyle-Receive', '-ios-group-background-image', '-ios-group-title-edgeinsets', recvTx)))
            await bubble(R2, 'MessageCellStyle-Receive', '-ios-background-image', '-ios-title-edgeinsets', recvTx);
        await bubble(R1, 'MessageCellStyle-Receive', '-ios-background-image', '-ios-title-edgeinsets', recvTx);
        if (!(await bubble(S2, 'MessageCellStyle-Send', '-ios-group-background-image', '-ios-group-title-edgeinsets', sendTx)))
            await bubble(S2, 'MessageCellStyle-Send', '-ios-background-image', '-ios-title-edgeinsets', sendTx);
        await bubble(S1, 'MessageCellStyle-Send', '-ios-background-image', '-ios-title-edgeinsets', sendTx);

        // 입력창 · 탭
        out.push(P + ' .send { background: ' + sendBg + '; color: ' + btn + '; }');
        var tabBg = await img((imgRef(S('TabBarStyle-Main', '-ios-background-image')) || {}).file);
        var tabC = hex(S('TabBarStyle-Main', 'background-color')) || bar;
        out.push(P + ' .tabs { background: ' + tabC + (tabBg ? ' url("' + tabBg.url + '") center top / cover no-repeat' : '') + '; }');
        out.push(P + ' .tabs .on { color: ' + (hex(S('HeaderStyle-Main', '-ios-tab-highlighted-text-color')) || head) + '; }');
        out.push(P + ' .tabs button { color: ' + (hex(S('HeaderStyle-Main', '-ios-tab-text-color')) || '#888') + '; }');
        var TABS = { chat: ['chats'], rp: ['friends'], letter: ['view', 'browse', 'shopping'], set: ['more'] };
        for (var t in TABS) {
            for (var j = 0; j < TABS[t].length; j++) {
                var k = TABS[t][j];
                var a = await img((imgRef(S('TabBarStyle-Main', '-ios-' + k + '-normal-icon-image')) || {}).file);
                var b = await img((imgRef(S('TabBarStyle-Main', '-ios-' + k + '-selected-icon-image')) || {}).file);
                if (!a) continue;
                out.push(P + ' .tabs .t-' + t + ' { background-image: url("' + a.url + '"); }');
                if (b) out.push(P + ' .tabs .on .t-' + t + ' { background-image: url("' + b.url + '"); }');
                break;
            }
        }
        // 미리보기용
        var pv = await img((imgRef(S('MessageCellStyle-Receive', '-ios-background-image')) || {}).file);
        return { name: name, css: out.join('\n'), color: chatBg, bg: bg ? bg.url : '', pv: pv ? pv.url : '' };
    }

    // ---------------------------------------------------------------- 적용
    var custom = null;
    function styleEl() {
        var s = document.getElementById('themeStyle');
        if (!s) { s = document.createElement('style'); s.id = 'themeStyle'; document.head.appendChild(s); }
        return s;
    }
    function mode() { return get('theme') || 'zin'; }
    async function apply() {
        var m = mode(), css = '';
        if (m === 'kakao') css = kakaoCSS();
        else if (m === 'imsg') css = imsgCSS();
        else if (m === 'custom') {
            if (!custom) custom = await idbGet('theme_custom');
            if (custom && custom.css) css = custom.css; else m = 'zin';
        }
        document.documentElement.dataset.theme = m;
        styleEl().textContent = css;
        var inp = document.getElementById('input');
        if (inp) inp.placeholder = m === 'imsg' ? 'iMessage' : '메시지 입력';
        var meta = document.querySelector('meta[name=theme-color]');
        if (meta) meta.content = m === 'imsg' ? '#f9f9f9' : m === 'kakao' ? '#ffffff' : (m === 'custom' && custom ? custom.color : '#dff1fa');
        return m;
    }

    // ---------------------------------------------------------------- 설정 화면
    function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
    function label() { var m = mode(); return m === 'kakao' ? '카카오톡' : m === 'imsg' ? '아이메시지' : m === 'custom' ? (custom && custom.name || '내 테마') : '부르부르'; }
    function card() {
        return '<details class="card" id="themeCard"><summary>테마<span class="sum-sub">' + esc(label()) + '</span></summary>' +
            '<div class="fld"><div class="lbl">테마 고르기</div><p class="desc">이 기기에만 적용돼요. 누르면 바로 바뀌어요.</p><div class="th-grid" id="thGrid"></div></div>' +
            '<div class="fld" id="thRoomF"><div class="lbl">채팅방 배경색</div><p class="desc">카카오톡 기본 테마에서 쓰여요.</p>' +
            '<div class="th-sw" id="thSw"></div></div>' +
            '<div class="fld"><div class="lbl">카카오톡 테마 파일</div><p class="desc">.ktheme 파일을 올리면 말풍선 · 배경 · 탭 아이콘을 그대로 가져와요.</p>' +
            '<div class="btns"><button class="btn small primary" id="thUp">파일 올리기</button><button class="btn small danger" id="thDel" hidden>지우기</button></div>' +
            '<input type="file" id="thFile" accept=".ktheme,.zip,application/zip,application/octet-stream" hidden><p class="desc" id="thMsg" style="margin-top:8px"></p></div>' +
            '</details>';
    }
    function opt(id, nm, pv) {
        return '<button type="button" class="th-opt' + (mode() === id ? ' on' : '') + '" data-th="' + id + '"><span class="th-pv" style="' + pv.bg + '">' +
            '<i style="' + pv.a + '"></i><i style="' + pv.b + '"></i></span><span class="th-nm">' + esc(nm) + '</span></button>';
    }
    function drawGrid() {
        var room = get('theme_room') || ROOMS[0];
        var h = opt('zin', '부르부르', { bg: 'background:#dff1fa url(theme/bg.jpg) center/cover', a: 'background:#fff', b: 'background:#fff' }) +
            opt('kakao', '카카오톡', { bg: 'background:' + room, a: 'background:#fff', b: 'background:#fee500' }) +
            opt('imsg', '아이메시지', { bg: 'background:#fff', a: 'background:#e9e9eb', b: 'background:#0b84ff' });
        if (custom) h += opt('custom', custom.name || '내 테마', { bg: 'background:' + custom.color + (custom.bg ? ' url(' + custom.bg + ') center/cover' : ''),
            a: custom.pv ? 'background:url(' + custom.pv + ') center/contain no-repeat' : 'background:#fff', b: 'background:rgba(255,255,255,.85)' });
        document.getElementById('thGrid').innerHTML = h;
        document.getElementById('thSw').innerHTML = ROOMS.map(function (c) {
            return '<button type="button" class="th-dot' + (c === room ? ' on' : '') + '" data-c="' + c + '" style="background:' + c + '" aria-label="' + c + '"></button>';
        }).join('') + '<label class="th-dot th-pick" aria-label="직접 고르기"><input type="color" id="thColor" value="' + room + '"></label>';
        document.getElementById('thRoomF').hidden = mode() !== 'kakao';
        document.getElementById('thDel').hidden = !custom;
        var sub = document.querySelector('#themeCard .sum-sub'); if (sub) sub.textContent = label();
    }
    function bind(toast) {
        if (!document.getElementById('themeCard')) return;
        drawGrid();
        var pick = async function (m) { set('theme', m); await apply(); drawGrid(); };
        document.getElementById('thGrid').onclick = function (e) { var b = e.target.closest('[data-th]'); if (b) pick(b.dataset.th); };
        document.getElementById('thSw').onclick = function (e) { var b = e.target.closest('[data-c]'); if (b) { set('theme_room', b.dataset.c); pick('kakao'); } };
        document.getElementById('thSw').oninput = function (e) { if (e.target.id === 'thColor') { set('theme_room', e.target.value); apply(); } };
        document.getElementById('thSw').onchange = function (e) { e.stopPropagation(); if (e.target.id === 'thColor') drawGrid(); };
        document.getElementById('thUp').onclick = function () { document.getElementById('thFile').click(); };
        document.getElementById('thFile').onchange = async function (e) {
            e.stopPropagation();
            var f = this.files[0], msg = document.getElementById('thMsg'); this.value = '';
            if (!f) return;
            msg.textContent = '테마 푸는 중…';
            try {
                var t = await buildCustom(f);
                await Core.idbPut('theme_custom', t);
                custom = t; set('theme', 'custom'); await apply(); drawGrid();
                msg.textContent = '‘' + t.name + '’ 적용했어요';
                if (toast) toast('테마를 적용했어요');
            } catch (err) { msg.textContent = '못 읽었어요: ' + (err && err.message || err); }
        };
        document.getElementById('thDel').onclick = async function () {
            await Core.idbPut('theme_custom', null); custom = null;
            if (mode() === 'custom') set('theme', 'zin');
            await apply(); drawGrid(); document.getElementById('thMsg').textContent = '지웠어요';
        };
    }

    g.Theme = { apply: apply, card: card, bind: bind, buildCustom: buildCustom };
    apply();
})(window);

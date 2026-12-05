// 톡 위젯 (Scriptable) — 사이트 설정 → 위젯 → '스크립트 복사'로 받은 그대로 붙여 넣어 쓰세요.
// 저장소의 data/widget.json (열쇠로 잠긴 작은 파일)을 받아 이 아이폰 안에서만 풀어서 보여 줘요.
// 열쇠는 처음 한 번 물어보고 아이폰 키체인에만 둬요. GitHub 토큰은 필요 없어요.
const REPO = '__REPO__';            // 예: 아이디/저장소
const SITE = '__SITE__';            // 위젯을 누르면 열리는 사이트
const ACCENT = '#6f97bf';           // 포인트 색 (바꿔도 돼요)

const KC = 'talkw_key_' + REPO;
const RAW = 'https://raw.githubusercontent.com/' + REPO + '/main/';
const fm = FileManager.local();
const CACHE = fm.joinPath(fm.cacheDirectory(), 'talkw_' + REPO.replace(/\W/g, '_'));
if (!fm.fileExists(CACHE)) fm.createDirectory(CACHE, true);

// ---------------------------------------------------------------- base64 · UTF-8
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64I = (() => { const t = new Int16Array(256).fill(-1); for (let i = 0; i < 64; i++) t[B64.charCodeAt(i)] = i; t[45] = 62; t[95] = 63; return t; })();
function unb64(s) {
  s = s.replace(/[^A-Za-z0-9+/_-]/g, '');
  const out = new Uint8Array(Math.floor(s.length * 3 / 4)); let o = 0, buf = 0, bits = 0;
  for (let i = 0; i < s.length; i++) { buf = (buf << 6) | B64I[s.charCodeAt(i)]; bits += 6; if (bits >= 8) { bits -= 8; out[o++] = (buf >> bits) & 255; } }
  return out.subarray(0, o);
}
function b64(u) {
  let s = '';
  for (let i = 0; i < u.length; i += 3) {
    const n = (u[i] << 16) | ((u[i + 1] || 0) << 8) | (u[i + 2] || 0);
    s += B64[n >> 18 & 63] + B64[n >> 12 & 63] + (i + 1 < u.length ? B64[n >> 6 & 63] : '=') + (i + 2 < u.length ? B64[n & 63] : '=');
  }
  return s;
}
function utf8(u) {
  let s = '';
  for (let i = 0; i < u.length;) {
    let c = u[i++];
    if (c >= 0xf0) c = ((c & 7) << 18) | ((u[i++] & 63) << 12) | ((u[i++] & 63) << 6) | (u[i++] & 63);
    else if (c >= 0xe0) c = ((c & 15) << 12) | ((u[i++] & 63) << 6) | (u[i++] & 63);
    else if (c >= 0xc0) c = ((c & 31) << 6) | (u[i++] & 63);
    s += String.fromCodePoint(c);
  }
  return s;
}

// ---------------------------------------------------------------- AES-256-GCM 풀기 (암호문 부분만: CTR. 아이폰 위젯엔 브라우저 암호 기능이 없어서 직접)
const SB = new Uint8Array(256), T0 = new Uint32Array(256), T1 = new Uint32Array(256), T2 = new Uint32Array(256), T3 = new Uint32Array(256);
(() => {                             // 표 만들기 (sjcl 방식)
  const d = [], th = [], T = [T0, T1, T2, T3];
  for (let i = 0; i < 256; i++) th[(d[i] = i << 1 ^ (i >> 7) * 283) ^ i] = i;
  const seen = new Uint8Array(256);
  for (let x = 0, xi = 0; !seen[x]; x ^= d[x] || 1, xi = th[xi] || 1) {
    let s = xi ^ xi << 1 ^ xi << 2 ^ xi << 3 ^ xi << 4; s = s >> 8 ^ s & 255 ^ 99;
    SB[x] = s; seen[x] = 1;
    let t = d[s] * 0x101 ^ s * 0x1010100;
    for (let i = 0; i < 4; i++) T[i][x] = t = t << 24 ^ t >>> 8;
  }
})();
function expand(key) {
  const w = new Uint32Array(60);
  for (let i = 0; i < 8; i++) w[i] = (key[4 * i] << 24 | key[4 * i + 1] << 16 | key[4 * i + 2] << 8 | key[4 * i + 3]) >>> 0;
  let rc = 1;
  for (let i = 8; i < 60; i++) {
    let t = w[i - 1];
    if (i % 8 === 0) { t = ((SB[t >>> 16 & 255] << 24) | (SB[t >>> 8 & 255] << 16) | (SB[t & 255] << 8) | SB[t >>> 24]) ^ (rc << 24); rc = (rc << 1) ^ ((rc >> 7) * 0x11b); }
    else if (i % 8 === 4) t = (SB[t >>> 24] << 24) | (SB[t >>> 16 & 255] << 16) | (SB[t >>> 8 & 255] << 8) | SB[t & 255];
    w[i] = (w[i - 8] ^ t) >>> 0;
  }
  return w;
}
function encBlock(w, a, b, c, d, out) {
  a ^= w[0]; b ^= w[1]; c ^= w[2]; d ^= w[3];
  let k = 4;
  for (let r = 1; r < 14; r++) {
    const a2 = T0[a >>> 24] ^ T1[b >>> 16 & 255] ^ T2[c >>> 8 & 255] ^ T3[d & 255] ^ w[k];
    const b2 = T0[b >>> 24] ^ T1[c >>> 16 & 255] ^ T2[d >>> 8 & 255] ^ T3[a & 255] ^ w[k + 1];
    const c2 = T0[c >>> 24] ^ T1[d >>> 16 & 255] ^ T2[a >>> 8 & 255] ^ T3[b & 255] ^ w[k + 2];
    const d2 = T0[d >>> 24] ^ T1[a >>> 16 & 255] ^ T2[b >>> 8 & 255] ^ T3[c & 255] ^ w[k + 3];
    a = a2; b = b2; c = c2; d = d2; k += 4;
  }
  out[0] = ((SB[a >>> 24] << 24) | (SB[b >>> 16 & 255] << 16) | (SB[c >>> 8 & 255] << 8) | SB[d & 255]) ^ w[k];
  out[1] = ((SB[b >>> 24] << 24) | (SB[c >>> 16 & 255] << 16) | (SB[d >>> 8 & 255] << 8) | SB[a & 255]) ^ w[k + 1];
  out[2] = ((SB[c >>> 24] << 24) | (SB[d >>> 16 & 255] << 16) | (SB[a >>> 8 & 255] << 8) | SB[b & 255]) ^ w[k + 2];
  out[3] = ((SB[d >>> 24] << 24) | (SB[a >>> 16 & 255] << 16) | (SB[b >>> 8 & 255] << 8) | SB[c & 255]) ^ w[k + 3];
}
function unseal(text, keyB64) {      // 'ENC1.' + base64(iv 12 + 암호문 + 태그 16)
  text = String(text).trim();
  if (text.indexOf('ENC1.') !== 0) return unb64(b64(Array.from(text, (ch) => ch.charCodeAt(0) & 255)));
  const raw = unb64(text.slice(5)), key = unb64(keyB64);
  if (key.length !== 32) throw new Error('열쇠 모양이 틀려요');
  const w = expand(key), iv = raw.subarray(0, 12), ct = raw.subarray(12, raw.length - 16), out = new Uint8Array(ct.length), ks = new Uint32Array(4);
  const n0 = (iv[0] << 24 | iv[1] << 16 | iv[2] << 8 | iv[3]) >>> 0, n1 = (iv[4] << 24 | iv[5] << 16 | iv[6] << 8 | iv[7]) >>> 0, n2 = (iv[8] << 24 | iv[9] << 16 | iv[10] << 8 | iv[11]) >>> 0;
  let ctr = 2;
  for (let i = 0; i < ct.length; i += 16, ctr++) {
    encBlock(w, n0, n1, n2, ctr >>> 0, ks);
    for (let j = 0; j < 16 && i + j < ct.length; j++) out[i + j] = ct[i + j] ^ (ks[j >> 2] >>> (24 - 8 * (j & 3)) & 255);
  }
  return out;
}

// ---------------------------------------------------------------- 데이터
async function askKey() {
  const a = new Alert();
  a.title = '열쇠 넣기';
  a.message = '사이트 → 설정 → 위젯 → "열쇠 복사"를 누른 뒤 여기에 붙여 넣어 주세요. 이 아이폰 키체인에만 저장돼요.';
  const p = (Pasteboard.paste() || '').trim();
  a.addSecureTextField('열쇠', /^[A-Za-z0-9+/=]{43,44}$/.test(p) ? p : '');
  a.addAction('저장'); a.addCancelAction('취소');
  if ((await a.present()) === -1) return null;
  const k = a.textFieldValue(0).replace(/\s+/g, '');
  if (k) Keychain.set(KC, k);
  return k || null;
}
async function key() {
  if (Keychain.contains(KC)) return Keychain.get(KC);
  return config.runsInWidget ? null : askKey();
}
async function fetchText(p) {
  const r = new Request(RAW + p + '?t=' + Date.now()); r.timeoutInterval = 15;
  return r.loadString();
}
async function loadData(k) {
  const f = fm.joinPath(CACHE, 'data.json');
  try {
    const d = JSON.parse(utf8(unseal(await fetchText('data/widget.json'), k)));
    fm.writeString(f, JSON.stringify(d));
    return d;
  } catch (e) {
    if (String(e.message || e).indexOf('열쇠') >= 0) throw e;
    if (fm.fileExists(f)) return Object.assign(JSON.parse(fm.readString(f)), { offline: true });   // 인터넷이 없으면 지난 것
    throw e;
  }
}
async function avatar(d, k) {
  if (!d.av) return null;
  const f = fm.joinPath(CACHE, 'av_' + d.av.replace(/\W/g, '_') + '.jpg');
  if (fm.fileExists(f)) return fm.readImage(f);
  try {
    const img = Image.fromData(Data.fromBase64String(b64(unseal(await fetchText(d.av), k))));
    const s = 160, dc = new DrawContext(); dc.size = new Size(s, s); dc.opaque = false; dc.respectScreenScale = false;
    const w = img.size.width, h = img.size.height, m = Math.min(w, h), z = s / m;
    dc.drawImageInRect(img, new Rect(-(w - m) / 2 * z, -(h - m) / 2 * z, w * z, h * z));
    const small = dc.getImage();
    fm.listContents(CACHE).filter((x) => x.indexOf('av_') === 0).forEach((x) => fm.remove(fm.joinPath(CACHE, x)));
    fm.writeImage(f, small);
    return small;
  } catch (e) { return null; }
}

// ---------------------------------------------------------------- 그리기
// 흰 바탕 + 파우더 블루 (Whisper Ice · Angel Mist · Baby Blue Cloud · Soft Sky · Powder Blue)
const C = {
  bg: Color.dynamic(new Color('#ffffff'), new Color('#151c25')),
  bg2: Color.dynamic(new Color('#f0f7fd'), new Color('#1b2633')),
  text: Color.dynamic(new Color('#243447'), new Color('#eaf2fa')),
  sub: Color.dynamic(new Color('#8aa0b5'), new Color('#8fa4b8')),
  bub: Color.dynamic(new Color('#e6f1fa'), new Color('#223142')),
  chip: Color.dynamic(new Color('#c9deef'), new Color('#2e4257')),
  soft: Color.dynamic(new Color('#f7fbfe'), new Color('#1d2a38')),
  line: Color.dynamic(new Color('#c9deef'), new Color('#2e4257')),
  heart: Color.dynamic(new Color('#afcbe3'), new Color('#afcbe3')),
  acc: Color.dynamic(new Color(ACCENT), new Color('#afcbe3')),
};
function useColors(c) {           // 사이트 설정 → 위젯 → 위젯 색 (고른 색은 밝을 때 · 어두울 때 똑같이)
  if (!c || !Object.keys(c).length) return;
  const H = (k) => (/^#[0-9a-f]{6}$/i.test(c[k] || '') ? c[k] : null);
  if (H('bg')) C.bg = new Color(H('bg'));
  if (H('bg2')) C.bg2 = new Color(H('bg2'));
  if (H('card')) { C.bub = new Color(H('card')); C.soft = new Color(H('card'), 0.6); }
  if (H('line')) { C.line = new Color(H('line')); C.chip = new Color(H('line')); C.heart = new Color(H('line')); }
  if (H('acc')) C.acc = new Color(H('acc'));
  if (H('text')) C.text = new Color(H('text'));
  if (H('sub')) C.sub = new Color(H('sub'));
}
function paint(w) {             // 위에서 아래로 아주 옅은 하늘색
  const g = new LinearGradient(); g.colors = [C.bg, C.bg2]; g.locations = [0, 1];
  g.startPoint = new Point(0, 0); g.endPoint = new Point(0, 1); w.backgroundGradient = g;
}
const F = (s, w) => (w === 'b' ? Font.semiboldSystemFont(s) : w === 'r' ? Font.boldRoundedSystemFont(s) : Font.systemFont(s));
function txt(st, s, size, color, w, lines) {
  const t = st.addText(s); t.font = F(size, w); t.textColor = color || C.text; if (lines) t.lineLimit = lines; return t;
}
function ago(at) {
  if (!at) return '';
  const m = Math.max(0, Math.round((Date.now() - new Date(at).getTime()) / 60000));
  return m < 1 ? '방금' : m < 60 ? m + '분 전' : m < 1440 ? Math.floor(m / 60) + '시간 전' : Math.floor(m / 1440) + '일 전';
}
function wxIcon(w) {
  const c = w.code, n = !w.day;
  const s = c === 0 ? (n ? 'moon.stars' : 'sun.max') : c <= 2 ? (n ? 'cloud.moon' : 'cloud.sun') : c === 3 ? 'cloud' : c <= 48 ? 'cloud.fog'
    : c <= 67 ? 'cloud.rain' : c <= 77 ? 'cloud.snow' : c <= 82 ? 'cloud.heavyrain' : c <= 86 ? 'cloud.snow' : 'cloud.bolt.rain';
  const sym = SFSymbol.named(s); sym.applyFont(Font.systemFont(12)); return sym.image;
}
function header(w, d, av, big) {
  const h = w.addStack(); h.centerAlignContent();
  if (av) { const i = h.addImage(av); i.imageSize = new Size(big ? 38 : 30, big ? 38 : 30); i.cornerRadius = big ? 19 : 15; h.addSpacer(9); }
  const col = h.addStack(); col.layoutVertically();
  txt(col, d.name || '', big ? 15 : 13, C.text, 'b', 1);
  if (d.status) txt(col, d.status, 11, C.sub, '', 1);
  h.addSpacer();
  if (d.dday > 0) {
    const chip = h.addStack(); chip.backgroundColor = C.chip; chip.cornerRadius = 9; chip.setPadding(3, 8, 3, 8);
    txt(chip, 'D+' + d.dday, 11, C.acc, 'r');
  }
}
function josa(name, a, b) { const c = (name || '').charCodeAt(name.length - 1) - 0xac00; return name + (c >= 0 && c < 11172 && c % 28 ? a : b); }
function hearts(st, v) {                 // 보고 싶은 정도 (하트 5칸)
  const n = Math.round((v || 0) / 20);
  for (let i = 0; i < 5; i++) {
    const s = SFSymbol.named(i < n ? 'heart.fill' : 'heart'); s.applyFont(Font.systemFont(9));
    const im = st.addImage(s.image); im.imageSize = new Size(10, 10); im.tintColor = i < n ? C.acc : C.heart;
    if (i < 4) st.addSpacer(2);
  }
}
// 지금 {이름}은(는): 하는 일 · 있는 곳 · 기분 · 속마음 (캐릭터가 2~4시간마다 정함)
function nowCard(w, d, big) {
  const n = d.now || {};
  const box = w.addStack(); box.layoutVertically(); box.backgroundColor = C.bub; box.cornerRadius = 16; box.borderColor = C.line; box.borderWidth = 1; box.setPadding(big ? 10 : 8, 12, big ? 10 : 8, 12);
  const top = box.addStack(); top.centerAlignContent();
  txt(top, '지금 ' + josa(d.first || d.name || '', '은', '는'), 10.5, C.acc, 'b'); top.addSpacer();
  if (n.at) txt(top, ago(n.at), 9.5, C.sub);
  box.addSpacer(3);
  if (!n.doing) { txt(box, '아직 몰라요 (몇 시간 안에 알려 줘요)', 12, C.sub); return; }
  const r = box.addStack(); r.centerAlignContent();
  txt(r, n.doing, big ? 15 : 13.5, C.text, 'b', 1);
  if (n.place) { r.addSpacer(5); txt(r, n.place, 10.5, C.sub, '', 1); }
  r.addSpacer();
  if (n.think) { box.addSpacer(big ? 5 : 3); txt(box, '“' + n.think + '”', big ? 12.5 : 11.5, C.text, '', 2); }
  if (n.mood || n.miss != null) {
    box.addSpacer(big ? 6 : 4);
    const f = box.addStack(); f.centerAlignContent();
    if (n.mood) { const chip = f.addStack(); chip.backgroundColor = C.soft; chip.cornerRadius = 7; chip.setPadding(2, 6, 2, 6); txt(chip, n.mood, 9.5, C.sub); f.addSpacer(8); }
    if (n.miss != null) { txt(f, '보고 싶음', 9.5, C.sub); f.addSpacer(4); hearts(f, n.miss); }
    f.addSpacer();
  }
}
// 오늘의 노래 (캐릭터가 아침마다 한 곡. 누르면 스포티파이)
async function art(url) {
  if (!url) return null;
  const f = fm.joinPath(CACHE, 'art_' + url.replace(/\W/g, '').slice(-40) + '.jpg');
  if (fm.fileExists(f)) return fm.readImage(f);
  try {
    const img = await new Request(url).loadImage();
    fm.listContents(CACHE).filter((x) => x.indexOf('art_') === 0).forEach((x) => fm.remove(fm.joinPath(CACHE, x)));
    fm.writeImage(f, img); return img;
  } catch (e) { return null; }
}
function songCard(w, d, cover, size) {      // size: 's' 한 줄 · 'm' 보통 · 'l' 크게
  const g = d.song; if (!g) return;
  const box = w.addStack(); box.centerAlignContent(); if (g.url) box.url = g.url;
  if (size !== 's') { box.backgroundColor = C.soft; box.borderColor = C.line; box.borderWidth = 1; box.cornerRadius = 16; box.setPadding(8, 8, 8, 12); }
  const sz = size === 'l' ? 64 : size === 'm' ? 44 : 30;
  if (cover) { const i = box.addImage(cover); i.imageSize = new Size(sz, sz); i.cornerRadius = sz / 6; }
  else { const s = SFSymbol.named('music.note'); s.applyFont(Font.systemFont(sz / 2)); const i = box.addImage(s.image); i.imageSize = new Size(sz, sz); i.tintColor = C.acc; }
  box.addSpacer(10);
  const col = box.addStack(); col.layoutVertically();
  txt(col, '오늘의 노래', 9.5, C.acc, 'b');
  txt(col, g.title, size === 'l' ? 14.5 : 13, C.text, 'b', 1);
  txt(col, g.artist, 10.5, C.sub, '', 1);
  if (g.say && size !== 's') { col.addSpacer(2); txt(col, '“' + g.say + '”', size === 'l' ? 11.5 : 10.5, C.text, '', size === 'l' ? 2 : 1); }
  box.addSpacer();
  const sp = SFSymbol.named('play.circle.fill'); sp.applyFont(Font.systemFont(20)); const pi = box.addImage(sp.image);
  pi.imageSize = new Size(size === 'l' ? 26 : 20, size === 'l' ? 26 : 20); pi.tintColor = C.acc;
}
function footer(w, d) {        // 날씨 · 거리 · 마지막 연락
  const r = w.addStack(); r.centerAlignContent();
  weather(r, d);
  if (d.km) { if (Object.keys(d.weather || {}).length) r.addSpacer(8); txt(r, d.km >= 10 ? '↔ ' + d.km + 'km' : '가까이 있음', 10.5, C.acc, 'b', 1); }
  r.addSpacer();
  if (d.talk_at) txt(r, '연락 ' + ago(d.talk_at), 10, C.sub, '', 1);
}
function todos(w, d, n) {
  const h = w.addStack(); h.centerAlignContent();
  txt(h, '우리 할 일', 11, C.acc, 'b'); h.addSpacer();
  txt(h, d.todo_left ? d.todo_left + '개 남음' : '다 했어요', 10, C.sub);
  w.addSpacer(5);
  const items = (d.todo || []).slice(0, n);
  if (!items.length) txt(w, '아직 없어요', 12, C.sub);
  items.forEach((x, i) => {
    if (i) w.addSpacer(4);
    const r = w.addStack(); r.centerAlignContent();
    const s = SFSymbol.named(x.done ? 'checkmark.circle.fill' : 'circle'); s.applyFont(Font.systemFont(13));
    const ic = r.addImage(s.image); ic.imageSize = new Size(14, 14); ic.tintColor = x.done ? C.acc : C.sub;
    r.addSpacer(7);
    const t = txt(r, x.t, 12.5, x.done ? C.sub : C.text, '', 1);
    if (x.by === 'ai' && !x.done) { r.addSpacer(5); txt(r, d.name, 9.5, C.acc); }
    r.addSpacer();
  });
}
function weather(w, d) {
  const ws = Object.entries(d.weather || {}); if (!ws.length) return;
  const r = w.addStack(); r.centerAlignContent();
  ws.forEach(([k, x], i) => {
    if (i) r.addSpacer(8);
    const ic = r.addImage(wxIcon(x)); ic.imageSize = new Size(13, 13); ic.tintColor = C.sub; r.addSpacer(4);
    txt(r, (x.place || (k === 'ai' ? d.name : d.user)) + ' ' + x.temp + '°' + (ws.length > 1 ? '' : ' ' + x.now), 10.5, C.sub, '', 1);
  });
}

async function build() {
  const w = new ListWidget(); w.backgroundColor = C.bg; paint(w); w.url = SITE;
  w.refreshAfterDate = new Date(Date.now() + 5 * 60000);
  const fam = config.widgetFamily || 'large';
  const k = await key();
  if (!k) { txt(w, 'Scriptable 앱에서 이 스크립트를 한 번 실행해 열쇠를 넣어 주세요', 12, C.sub); return w; }
  let d;
  try { d = await loadData(k); } catch (e) { txt(w, '불러오지 못했어요\n' + String(e.message || e).slice(0, 60), 12, C.sub); return w; }
  useColors(d.colors); w.backgroundColor = C.bg; paint(w);
  const n = d.now || {}, nowLine = n.doing ? n.doing + (n.place ? ' · ' + n.place : '') : '';
  if (fam === 'accessoryInline') { txt(w, (d.name || '') + ' 지금: ' + (nowLine || '…'), 12); return w; }
  if (fam === 'accessoryCircular') { w.addSpacer(); const t = txt(w, 'D+' + (d.dday || 0), 13, Color.white(), 'r'); t.centerAlignText(); txt(w, d.name || '', 9, Color.white()).centerAlignText(); w.addSpacer(); return w; }
  if (fam === 'accessoryRectangular') { txt(w, '지금 ' + josa(d.first || d.name || '', '은', '는') + ' ' + (n.doing || '…'), 12, Color.white(), 'b', 1); txt(w, n.think ? '“' + n.think + '”' : (n.place || ''), 11.5, Color.white(), '', 2); return w; }
  const av = await avatar(d, k);
  const cover = await art(d.song && d.song.art);
  if (/노래|song/i.test(args.widgetParameter || '') && d.song && !fam.startsWith('accessory')) {   // 위젯 편집 → Parameter 에 '노래'
    w.setPadding(14, 14, 14, 14); if (d.song.url) w.url = d.song.url;
    if (fam === 'small') {
      if (cover) { const i = w.addImage(cover); i.imageSize = new Size(70, 70); i.cornerRadius = 12; }
      w.addSpacer(6); txt(w, d.song.title, 12.5, C.text, 'b', 1); txt(w, d.song.artist, 10, C.sub, '', 1);
      w.addSpacer(); txt(w, (d.first || d.name || '') + '의 추천', 9.5, C.acc, 'b'); return w;
    }
    header(w, d, av, false); w.addSpacer(); songCard(w, d, cover, 'l'); w.addSpacer(); return w;
  }
  if (fam === 'small') {
    w.setPadding(14, 14, 14, 14);
    header(w, d, av, false); w.addSpacer(8);
    txt(w, '지금 ' + josa(d.first || d.name || '', '은', '는'), 10, C.acc, 'b');
    txt(w, n.doing || '…', 13.5, C.text, 'b', 1);
    if (n.think) { w.addSpacer(2); txt(w, '“' + n.think + '”', 11, C.sub, '', 2); }
    w.addSpacer();
    const b = w.addStack(); b.centerAlignContent();
    if (n.miss != null) hearts(b, n.miss); b.addSpacer();
    if (d.todo_left) txt(b, '할 일 ' + d.todo_left, 9.5, C.sub);
    return w;
  }
  if (fam === 'medium') {
    w.setPadding(13, 14, 12, 14);
    header(w, d, av, false); w.addSpacer(7);
    nowCard(w, d, false); w.addSpacer();
    footer(w, d);
    return w;
  }
  w.setPadding(16, 16, 14, 16);                       // large · extraLarge
  header(w, d, av, true); w.addSpacer(10);
  nowCard(w, d, true); w.addSpacer(8);
  if (d.song) { songCard(w, d, cover, 'm'); w.addSpacer(10); } else w.addSpacer(4);
  todos(w, d, fam === 'extraLarge' ? 8 : d.song ? 3 : 4); w.addSpacer();
  footer(w, d);
  return w;
}

// 스스로 업데이트: 사이트에 새 위젯 스크립트가 있으면 이 파일을 바꿔 둠 (다음 실행부터 적용). 하루 한 번만 확인
async function selfUpdate() {
  try {
    const stamp = fm.joinPath(CACHE, 'upd.txt'), today = new Date().toDateString();
    if (config.runsInWidget && fm.fileExists(stamp) && fm.readString(stamp) === today) return;
    fm.writeString(stamp, today);
    const base = SITE.replace(/#.*$/, '').replace(/[^/]*$/, '');
    const r = new Request(base + 'widget.js?t=' + Date.now()); r.timeoutInterval = 10;
    let src = await r.loadString();
    if (src.indexOf('async function build()') < 0) return;
    src = src.replace("'__REPO__'", JSON.stringify(REPO)).replace("'__SITE__'", JSON.stringify(SITE)).replace("const ACCENT = '#6f97bf';", 'const ACCENT = ' + JSON.stringify(ACCENT === '#e58fa6' ? '#6f97bf' : ACCENT) + ';');
    const me = module.filename, files = me && me.indexOf('iCloud') >= 0 || FileManager.iCloud().fileExists(me) ? FileManager.iCloud() : FileManager.local();
    if (me && files.readString(me) !== src) files.writeString(me, src);
  } catch (e) {}
}

const widget = await build();
await selfUpdate();
if (config.runsInWidget) Script.setWidget(widget);
else await widget.presentLarge();
Script.complete();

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
async function askKey(why) {
  const a = new Alert();
  a.title = why ? '열쇠가 맞지 않아요' : '열쇠 넣기';
  a.message = (why ? why + '\n\n' : '') + '이 스크립트는 ' + REPO + ' 용이에요. 그 사이트 → 설정 → 위젯 → "열쇠 복사"를 누른 뒤 여기에 붙여 넣어 주세요. 이 아이폰 키체인에만 저장돼요.';
  const p = (Pasteboard.paste() || '').trim();
  a.addSecureTextField('열쇠', /^[A-Za-z0-9+/=]{43,44}$/.test(p) ? p : '');
  a.addAction('저장'); a.addCancelAction('취소');
  if ((await a.present()) === -1) return null;
  const k = a.textFieldValue(0).replace(/\s+/g, '');
  if (k) keySave(k);
  return k || null;
}
// 열쇠는 키체인 + 이 아이폰 Scriptable 안 숨은 파일 두 곳에 둠 (위젯이 키체인을 못 읽는 때가 있어서)
const KF = (() => { const l = FileManager.local(); return l.joinPath(l.documentsDirectory(), '.' + KC.replace(/\W/g, '_')); })();
function keySave(k) {
  try { Keychain.set(KC, k); } catch (x) {}
  try { FileManager.local().writeString(KF, k); } catch (x) {}
}
function keyDrop() {
  try { Keychain.remove(KC); } catch (x) {}
  try { if (FileManager.local().fileExists(KF)) FileManager.local().remove(KF); } catch (x) {}
}
async function key() {
  try { if (Keychain.contains(KC)) { const k = Keychain.get(KC); if (k) return k; } } catch (x) {}
  try { const l = FileManager.local(); if (l.fileExists(KF)) { const k = l.readString(KF).trim(); if (k) return k; } } catch (x) {}
  return config.runsInWidget ? null : askKey();
}
async function fetchText(p) {
  const r = new Request(RAW + p + '?t=' + Date.now()); r.timeoutInterval = 15;
  return r.loadString();
}
let REPO_KID = '';
function kidOf(k) {                    // 열쇠 확인값 (사이트 설정 → 위젯에 나오는 값과 같아야 함)
  try { const key = unb64(k); if (key.length !== 32) return '?'; const o = new Uint32Array(4); encBlock(expand(key), 0, 0, 0, 0, o); return (o[0] >>> 0).toString(16).padStart(8, '0'); } catch (e) { return '?'; }
}
async function fetchData(k) {          // raw → 안 되면 GitHub API 로 한 번 더 (중간에 잘려 오면 다시)
  let last = null;
  const urls = [RAW + 'data/widget.json?t=' + Date.now(), 'https://api.github.com/repos/' + REPO + '/contents/data/widget.json?ref=main&t=' + Date.now()];
  for (const u of urls) {
    try {
      const r = new Request(u); r.timeoutInterval = 20;
      if (u.indexOf('api.github.com') >= 0) r.headers = { Accept: 'application/vnd.github.raw' };
      const t = String(await r.loadString() || '').trim();
      if (t.indexOf('ENC1.') !== 0) throw new Error('파일을 못 받았어요' + (r.response && r.response.statusCode ? ' (' + r.response.statusCode + ')' : ''));
      if ((t.length - 5) % 4) throw new Error('파일이 중간에 잘려 왔어요');
      const u8 = unseal(t, k);
      if (u8[0] !== 123) { try { REPO_KID = String(await fetchText('data/widget.kid') || '').trim().slice(0, 8); } catch (x) {} throw new Error('열쇠가 이 저장소 것이 아니에요'); }
      return JSON.parse(utf8(u8));
    } catch (e) {
      if (String(e.message || e).indexOf('열쇠') >= 0) throw e;
      last = e;
    }
  }
  throw last;
}
async function loadData(k) {
  const f = fm.joinPath(CACHE, 'data.json'), tmp = f + '.tmp';
  try {
    const d = await fetchData(k);
    try { fm.writeString(tmp, JSON.stringify(d)); if (fm.fileExists(f)) fm.remove(f); fm.move(tmp, f); } catch (e) {}
    return d;
  } catch (e) {
    if (String(e.message || e).indexOf('열쇠') >= 0) throw e;
    if (fm.fileExists(f)) {                // 인터넷이 없으면 지난 것 (깨졌으면 버림)
      try { return Object.assign(JSON.parse(fm.readString(f)), { offline: true }); } catch (x) { try { fm.remove(f); } catch (y) {} }
    }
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

// ---------------------------------------------------------------- 위젯 CSS (사이트 설정 → 위젯 → 위젯 CSS)
// 진짜 CSS 가 아니라 비슷하게 읽어서 Scriptable 위젯에 입혀요. .클래스 { 속성: 값; } · .small/.medium/.large 를 앞에 붙이면 그 크기만
const RULES = {};
let FAM = '';
function parseCSS(src) {
  String(src || '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/([^{}]+)\{([^{}]*)\}/g, (_, sel, body) => {
    const decl = {};
    body.split(';').forEach((x) => { const i = x.indexOf(':'); if (i > 0) decl[x.slice(0, i).trim().toLowerCase()] = x.slice(i + 1).replace(/!important/i, '').trim(); });
    sel.split(',').forEach((s) => { s = s.trim().replace(/\s+/g, ' '); if (s) RULES[s] = Object.assign(RULES[s] || {}, decl); });
    return '';
  });
}
function S(cls) {                 // 'now-label' → 합친 속성
  const o = {};
  (cls || '').split(' ').filter(Boolean).forEach((c) => Object.assign(o, RULES['.' + c] || {}, RULES['.' + FAM + ' .' + c] || {}));
  return o;
}
const NAMED = { white: '#ffffff', black: '#000000', red: '#ff3b30', pink: '#ff8fb1', blue: '#0a84ff', gray: '#8e8e93', grey: '#8e8e93' };
function col(v) {
  v = String(v || '').trim().toLowerCase(); if (!v) return null;
  if (v === 'transparent' || v === 'none') return new Color('#000000', 0);
  if (NAMED[v]) v = NAMED[v];
  let m = v.match(/^#([0-9a-f]{3,8})$/);
  if (m) {
    let h = m[1]; if (h.length === 3 || h.length === 4) h = h.replace(/./g, '$&$&');
    return h.length === 8 ? new Color('#' + h.slice(0, 6), parseInt(h.slice(6), 16) / 255) : new Color('#' + h.slice(0, 6));
  }
  m = v.match(/^rgba?\(([^)]+)\)$/);
  if (m) {
    const p = m[1].split(/[\s,/]+/).filter(Boolean).map(parseFloat);
    const hx = '#' + p.slice(0, 3).map((n) => Math.max(0, Math.min(255, Math.round(n || 0))).toString(16).padStart(2, '0')).join('');
    return new Color(hx, p.length > 3 ? (p[3] > 1 ? p[3] / 100 : p[3]) : 1);
  }
  return null;
}
function grad(v) {                // linear-gradient(to right, #a, #b, …)
  const m = String(v || '').match(/linear-gradient\((.*)\)/i); if (!m) return null;
  const parts = m[1].split(/,(?![^(]*\))/).map((x) => x.trim());
  let dir = 'bottom';
  if (/^to |deg$/.test(parts[0])) { const d = parts.shift(); dir = /right|90deg/.test(d) ? 'right' : /left|270deg/.test(d) ? 'left' : /top|^0deg/.test(d) ? 'top' : 'bottom'; }
  const cs = parts.map(col).filter(Boolean); if (cs.length < 2) return null;
  const g = new LinearGradient(); g.colors = cs; g.locations = cs.map((_, i) => i / (cs.length - 1));
  const P = { bottom: [0, 0, 0, 1], top: [0, 1, 0, 0], right: [0, 0, 1, 0], left: [1, 0, 0, 0] }[dir];
  g.startPoint = new Point(P[0], P[1]); g.endPoint = new Point(P[2], P[3]);
  return g;
}
const num = (v) => { const n = parseFloat(v); return isNaN(n) ? null : n; };
function pads(v) { const a = String(v || '').match(/-?[\d.]+/g); if (!a) return null; const n = a.map(Number); return n.length === 1 ? [n[0], n[0], n[0], n[0]] : n.length === 2 ? [n[0], n[1], n[0], n[1]] : n.length === 3 ? [n[0], n[1], n[2], n[1]] : n; }
const hidden = (cls) => { const d = S(cls).display; return d === 'none' || S(cls).visibility === 'hidden'; };
// 상자(스택 · 위젯)에 입히기
function box(st, cls, def) {
  def = def || {};
  if (def.bg) st.backgroundColor = def.bg;
  if (def.border) { st.borderColor = def.border; st.borderWidth = 1; }
  if (def.radius != null) st.cornerRadius = def.radius;
  if (def.pad) st.setPadding(...def.pad);
  const s = S(cls);
  const bgv = s.background || s['background-color'];
  if (bgv) { const g = grad(bgv); if (g) st.backgroundGradient = g; else { const c = col(bgv); if (c) { st.backgroundColor = c; if (st.backgroundGradient && st === WROOT) st.backgroundGradient = null; } } }
  if (s.border) { const c = col((s.border.match(/(#[0-9a-f]+|rgba?\([^)]*\)|[a-z]+)\s*$/i) || [])[1]); const w = num(s.border); if (c) st.borderColor = c; if (w != null) st.borderWidth = w; if (/^none$/i.test(s.border)) st.borderWidth = 0; }
  if (s['border-color']) { const c = col(s['border-color']); if (c) st.borderColor = c; }
  if (s['border-width'] != null && num(s['border-width']) != null) st.borderWidth = num(s['border-width']);
  if (s['border-radius'] != null && num(s['border-radius']) != null) st.cornerRadius = num(s['border-radius']);
  if (s.padding) { const p = pads(s.padding); if (p) st.setPadding(p[0], p[3], p[2], p[1]); }
  return st;
}
let WROOT = null;
const F = (s, w) => (w === 'b' ? Font.semiboldSystemFont(s) : w === 'r' ? Font.boldRoundedSystemFont(s) : Font.systemFont(s));
const DUMMY = { centerAlignText() {}, rightAlignText() {}, leftAlignText() {} };
function txt(st, s, size, color, w, lines, cls) {
  if (cls && hidden(cls)) return DUMMY;
  const c = S(cls);
  const t = st.addText(s);
  size = num(c['font-size']) || size;
  const fw = String(c['font-weight'] || '');
  if (/bold|[6-9]00/.test(fw)) w = /[89]00|bolder/.test(fw) ? 'B' : 'b'; else if (/normal|[1-4]00/.test(fw)) w = '';
  if (/round/i.test(c['font-family'] || '')) w = 'r';
  t.font = c['font-family'] && !/round|system/i.test(c['font-family']) ? new Font(c['font-family'].replace(/["']/g, '').split(',')[0].trim(), size)
    : w === 'B' ? Font.boldSystemFont(size) : F(size, w);
  t.textColor = col(c.color) || color || C.text;
  if (c.opacity != null && num(c.opacity) != null) t.textOpacity = num(c.opacity);
  const ml = num(c['max-lines'] || c['-webkit-line-clamp']); if (ml != null) t.lineLimit = ml; else if (lines) t.lineLimit = lines;
  if (/^(doing|think|place|name|song-title|song-artist|song-say)$/.test(cls || '')) t.minimumScaleFactor = 0.6;   // 자르기 전에 글씨를 줄임
  if (c['text-align'] === 'center') t.centerAlignText(); else if (c['text-align'] === 'right') t.rightAlignText();
  return t;
}
function icon(st, img, sz, tint, cls) {
  if (cls && hidden(cls)) return null;
  const c = S(cls), i = st.addImage(img), s = num(c.width || c.size) || sz;
  i.imageSize = new Size(s, s);
  const t = col(c.color) || tint; if (t) i.tintColor = t;
  if (c['border-radius'] != null && num(c['border-radius']) != null) i.cornerRadius = num(c['border-radius']);
  if (c.opacity != null && num(c.opacity) != null) i.imageOpacity = num(c.opacity);
  return i;
}
function paint(w) {             // 위에서 아래로 아주 옅은 하늘색
  const g = new LinearGradient(); g.colors = [C.bg, C.bg2]; g.locations = [0, 1];
  g.startPoint = new Point(0, 0); g.endPoint = new Point(0, 1); w.backgroundGradient = g;
}
async function bgImage(w) {       // .widget { background-image: url(https://…) }
  const m = String(S('widget')['background-image'] || '').match(/url\(\s*['"]?([^'")]+)/); if (!m) return;
  const f = fm.joinPath(CACHE, 'bgi_' + m[1].replace(/\W/g, '').slice(-40) + '.img');
  try {
    let img = fm.fileExists(f) ? fm.readImage(f) : null;
    if (!img) { img = await new Request(m[1]).loadImage(); fm.listContents(CACHE).filter((x) => x.indexOf('bgi_') === 0).forEach((x) => fm.remove(fm.joinPath(CACHE, x))); fm.writeImage(f, img); }
    w.backgroundImage = img;
  } catch (e) {}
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
  if (hidden('header')) return;
  const h = box(w.addStack(), 'header'); h.centerAlignContent();
  if (av && !hidden('avatar')) { const s = big ? 38 : 30; const i = icon(h, av, s, null, 'avatar'); if (i && S('avatar')['border-radius'] == null) i.cornerRadius = (num(S('avatar').width || S('avatar').size) || s) / 2; h.addSpacer(9); }
  const col2 = h.addStack(); col2.layoutVertically();
  txt(col2, d.name || '', big ? 15 : 13, C.text, 'b', 1, 'name');
  if (d.status) txt(col2, d.status, 11, C.sub, '', 1, 'status');
  h.addSpacer();
  if (d.dday > 0 && !hidden('dday')) {
    const chip = box(h.addStack(), 'dday', { bg: C.chip, radius: 9, pad: [3, 8, 3, 8] });
    txt(chip, 'D+' + d.dday, 11, C.acc, 'r', 0, 'dday');
  }
}
function josa(name, a, b) { const c = (name || '').charCodeAt(name.length - 1) - 0xac00; return name + (c >= 0 && c < 11172 && c % 28 ? a : b); }
function hearts(st, v) {                 // 보고 싶은 정도 (하트 5칸)
  if (hidden('hearts')) return;
  const n = Math.round((v || 0) / 20);
  for (let i = 0; i < 5; i++) {
    const s = SFSymbol.named(i < n ? 'heart.fill' : 'heart'); s.applyFont(Font.systemFont(9));
    icon(st, s.image, 10, i < n ? C.acc : C.heart, i < n ? 'heart' : 'heart-empty');
    if (i < 4) st.addSpacer(2);
  }
}
// 지금 {이름}은(는): 하는 일 · 있는 곳 · 기분 · 속마음 (캐릭터가 2~4시간마다 정함)
function nowCard(w, d, big) {
  if (hidden('now')) return;
  const n = d.now || {};
  const bx = box(w.addStack(), 'now', { bg: C.bub, border: C.line, radius: 16, pad: [big ? 10 : 8, 12, big ? 10 : 8, 12] }); bx.layoutVertically();
  const top = bx.addStack(); top.centerAlignContent();
  txt(top, '지금 ' + josa(d.first || d.name || '', '은', '는'), 10.5, C.acc, 'b', 0, 'now-label'); top.addSpacer();
  if (n.at) txt(top, ago(n.at), 9.5, C.sub, '', 0, 'now-time');
  bx.addSpacer(3);
  if (!n.doing) { txt(bx, '아직 몰라요 (몇 시간 안에 알려 줘요)', 12, C.sub, '', 0, 'doing'); return; }
  txt(bx, n.doing, big ? 15 : 13.5, C.text, 'b', big ? 0 : 2, 'doing');            // 안 자르기: 크게는 줄 제한 없음
  if (n.place) { bx.addSpacer(2); txt(bx, '📍 ' + n.place, 10.5, C.sub, '', big ? 0 : 1, 'place'); }
  if (n.think && !hidden('think')) { bx.addSpacer(big ? 5 : 3); txt(bx, '“' + n.think + '”', big ? 12.5 : 11.5, C.text, '', big ? 0 : 3, 'think'); }
  if (n.mood || n.miss != null) {
    bx.addSpacer(big ? 6 : 4);
    const f = bx.addStack(); f.centerAlignContent();
    if (n.mood && !hidden('mood')) { const chip = box(f.addStack(), 'mood', { bg: C.soft, radius: 7, pad: [2, 6, 2, 6] }); txt(chip, n.mood, 9.5, C.sub, '', 0, 'mood'); f.addSpacer(8); }
    if (n.miss != null && !hidden('hearts')) { txt(f, '보고 싶음', 9.5, C.sub, '', 0, 'miss'); f.addSpacer(4); hearts(f, n.miss); }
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
function spot(g) {                         // 노래 칸을 누르면 스포티파이 앱으로 (곡 링크 → 그 곡, 없으면 제목 · 가수로 검색)
  const u = String((g && g.url) || ''), m = /open\.spotify\.com\/(?:intl-[\w-]+\/)?(track|album|artist|playlist)\/([A-Za-z0-9]+)/.exec(u);
  if (m) return 'spotify:' + m[1] + ':' + m[2];
  const q = /open\.spotify\.com\/search\/([^?#]+)/.exec(u);
  return 'spotify:search:' + (q ? q[1] : encodeURIComponent(((g && g.title) || '') + ' ' + ((g && g.artist) || '')).trim());
}
function songCard(w, d, cover, size) {      // size: 's' 한 줄 · 'm' 보통 · 'l' 크게
  const g = d.song; if (!g || hidden('song')) return;
  const bx = w.addStack(); bx.centerAlignContent(); bx.url = spot(g);
  if (size !== 's') box(bx, 'song', { bg: C.soft, border: C.line, radius: 16, pad: [8, 8, 8, 12] });
  const sz = size === 'l' ? 64 : size === 'm' ? 44 : 30;
  if (cover) { const i = icon(bx, cover, sz, null, 'song-cover'); if (i && S('song-cover')['border-radius'] == null) i.cornerRadius = sz / 6; }
  else { const s = SFSymbol.named('music.note'); s.applyFont(Font.systemFont(sz / 2)); icon(bx, s.image, sz, C.acc, 'song-cover'); }
  bx.addSpacer(10);
  const c2 = bx.addStack(); c2.layoutVertically();
  txt(c2, '오늘의 노래', 9.5, C.acc, 'b', 0, 'song-label');
  txt(c2, g.title, size === 'l' ? 14.5 : 13, C.text, 'b', 1, 'song-title');
  txt(c2, g.artist, 10.5, C.sub, '', 1, 'song-artist');
  if (g.say && size !== 's' && !hidden('song-say')) { c2.addSpacer(2); txt(c2, '“' + g.say + '”', size === 'l' ? 11.5 : 10.5, C.text, '', size === 'l' ? 2 : 1, 'song-say'); }
  bx.addSpacer();
  const sp = SFSymbol.named('play.circle.fill'); sp.applyFont(Font.systemFont(20));
  icon(bx, sp.image, size === 'l' ? 26 : 20, C.acc, 'song-play');
}
function footer(w, d) {        // 날씨 · 거리 · 마지막 연락
  if (hidden('footer')) return;
  const r = box(w.addStack(), 'footer'); r.centerAlignContent();
  weather(r, d);
  if (d.km) { if (Object.keys(d.weather || {}).length) r.addSpacer(8); txt(r, d.km >= 10 ? '↔ ' + d.km + 'km' : '가까이 있음', 10.5, C.acc, 'b', 1, 'distance'); }
  r.addSpacer();
  if (d.talk_at) txt(r, '연락 ' + ago(d.talk_at), 10, C.sub, '', 1, 'last-talk');
}
function todos(w, d, n, fam) {                  // 서로 할 일: 왼쪽 캐릭터 칸 · 오른쪽 내 칸
  if (hidden('todos')) return;
  let bx = w;                                   // .todos 를 꾸몄을 때만 상자로 감쌈 (안 그러면 줄이 꽉 안 참)
  if (Object.keys(S('todos')).length) { bx = box(w.addStack(), 'todos'); bx.layoutVertically(); }
  const h = bx.addStack(); h.centerAlignContent();
  txt(h, '서로 할 일', 11, C.acc, 'b', 0, 'todo-title'); h.addSpacer();
  txt(h, d.todo_left ? d.todo_left + '개 남음' : '다 했어요', 10, C.sub, '', 0, 'todo-left');
  bx.addSpacer(6);
  const all = d.todo || [], who = (x) => x.who || x.by || 'me';
  const cw = Math.floor(((fam === 'extraLarge' ? 690 : 338) - 32 - 14) / 2);
  const row = bx.addStack(); row.topAlignContent();
  [['ai', d.first || d.name || ''], ['me', d.user_first || d.user || '나']].forEach(([k, label], ci) => {
    if (ci) row.addSpacer(14);
    const col = row.addStack(); col.layoutVertically(); col.size = new Size(cw, 0);
    const items = all.filter((x) => who(x) === k);
    const left = items.filter((x) => !x.done).length;
    const ch = col.addStack(); ch.centerAlignContent();
    txt(ch, label, 11.5, k === 'ai' ? C.acc : C.text, 'b', 1, 'todo-who todo-who-' + k); ch.addSpacer(4);
    if (left) txt(ch, String(left), 10, C.sub, '', 0, 'todo-left');
    ch.addSpacer();
    col.addSpacer(4);
    if (!items.length) txt(col, '없어요', 11.5, C.sub, '', 1, 'todo');
    items.slice(0, n).forEach((x, i) => {
      if (i) col.addSpacer(3);
      const r = col.addStack(); r.centerAlignContent();
      const s = SFSymbol.named(x.done ? 'checkmark.circle.fill' : 'circle'); s.applyFont(Font.systemFont(12));
      icon(r, s.image, 13, x.done ? C.acc : C.sub, 'todo-icon');
      r.addSpacer(5);
      txt(r, x.t, 12, x.done ? C.sub : C.text, '', 1, x.done ? 'todo todo-done' : 'todo');
      r.addSpacer();
    });
    if (items.length > n) { col.addSpacer(2); txt(col, '+' + (items.length - n), 10, C.sub, '', 0, 'todo-more'); }
  });
}
function weather(w, d) {
  const ws = Object.entries(d.weather || {}); if (!ws.length || hidden('weather')) return;
  const r = w.addStack(); r.centerAlignContent();
  ws.forEach(([k, x], i) => {
    if (i) r.addSpacer(8);
    icon(r, wxIcon(x), 13, C.sub, 'weather-icon'); r.addSpacer(4);
    txt(r, (x.place || (k === 'ai' ? d.name : d.user)) + ' ' + x.temp + '°' + (ws.length > 1 ? '' : ' ' + x.now), 10.5, C.sub, '', 1, 'weather');
  });
}

async function build() {
  const w = new ListWidget(); WROOT = w; w.backgroundColor = C.bg; paint(w);   // 눌러도 사이트로 안 감
  w.refreshAfterDate = new Date(Date.now() + 5 * 60000);
  const fam = config.widgetFamily || 'large';
  FAM = fam === 'extraLarge' ? 'large' : fam;
  let k = await key();
  const ERRF = fm.joinPath(CACHE, 'keyerr.txt');
  if (!k) { let n = ''; try { if (fm.fileExists(ERRF)) n = fm.readString(ERRF); } catch (x) {}
    txt(w, (n ? n + '\n' : '') + 'Scriptable 앱에서 이 스크립트를 ▶︎ 실행해 열쇠를 넣어 주세요', 12, C.sub); return w; }
  let d;
  let m = '', tried = k;
  try { d = await loadData(k); } catch (e) {
    m = String(e.message || e);
    if (m.indexOf('열쇠') >= 0 && !config.runsInWidget) {   // 앱에서 ▶︎: 틀린 열쇠는 지우고 바로 다시 물어본 뒤 한 번 더
      keyDrop();
      for (let n = 0; n < 3 && !d; n++) {        // 맞을 때까지 (최대 3번) 다시 물어봄 · 확인값을 같이 보여 줌
        const why = m + '\n폰에 넣은 열쇠 확인값 ' + kidOf(tried) + '\n' + REPO + ' 저장소 확인값 ' + (REPO_KID || '?') + '\n(사이트 → 설정 → 위젯의 확인값과 같아야 해요)';
        const k2 = await askKey(why); if (!k2) break; tried = k2;
        try { d = await loadData(k2); k = k2; } catch (e2) { m = String(e2.message || e2); if (m.indexOf('열쇠') < 0) break; }
      }
      if (!d) { keyDrop(); }
    }
    if (!d && m.indexOf('열쇠') >= 0) { try { fm.writeString(fm.joinPath(CACHE, 'keyerr.txt'), '넣은 열쇠가 ' + REPO + ' 것이 아니에요 (확인값 ' + kidOf(tried) + ' · 저장소 ' + (REPO_KID || '?') + ')'); } catch (x) {} }
  }
  if (d && !config.runsInWidget) { try { keySave(k); const ok = new Alert(); ok.title = '위젯 준비 완료'; ok.message = REPO + ' 열쇠가 맞아요 (확인값 ' + kidOf(k) + '). 이제 홈 화면 위젯에도 보여요. 안 보이면 위젯을 꾹 눌러 → 위젯 편집 → Script 에서 이 스크립트를 골라 주세요.'; ok.addAction('확인'); await ok.present(); } catch (x) {} }
  if (d) { try { if (fm.fileExists(fm.joinPath(CACHE, 'keyerr.txt'))) fm.remove(fm.joinPath(CACHE, 'keyerr.txt')); } catch (x) {} }
  if (!d) {
    const kk = m.indexOf('이 저장소') >= 0 ? '\n저장소 ' + REPO + '\n폰 열쇠 확인값 ' + kidOf(tried) + ' · 저장소 ' + (REPO_KID || '?') : '';
    txt(w, '불러오지 못했어요\n' + m.slice(0, 60) + (m.indexOf('열쇠') >= 0 ? '\nScriptable에서 ▶︎ 눌러 열쇠를 다시 넣어 주세요' : '') + kk, 12, C.sub); return w;
  }
  useColors(d.colors); w.backgroundColor = C.bg; paint(w);
  try { parseCSS(d.css); } catch (e) {}
  const root = (pad) => { w.setPadding(...pad); box(w, 'widget'); };
  const n = d.now || {}, nowLine = n.doing ? n.doing + (n.place ? ' · ' + n.place : '') : '';
  if (fam === 'accessoryInline') { txt(w, (d.name || '') + ' 지금: ' + (nowLine || '…'), 12); return w; }
  if (fam === 'accessoryCircular') { w.addSpacer(); const t = txt(w, 'D+' + (d.dday || 0), 13, Color.white(), 'r'); t.centerAlignText(); txt(w, d.name || '', 9, Color.white()).centerAlignText(); w.addSpacer(); return w; }
  if (fam === 'accessoryRectangular') { txt(w, '지금 ' + josa(d.first || d.name || '', '은', '는') + ' ' + (n.doing || '…'), 12, Color.white(), 'b', 1); txt(w, n.think ? '“' + n.think + '”' : (n.place || ''), 11.5, Color.white(), '', 2); return w; }
  await bgImage(w);
  const av = await avatar(d, k);
  const cover = await art(d.song && d.song.art);
  if (/노래|song/i.test(args.widgetParameter || '') && d.song && !fam.startsWith('accessory')) {   // 위젯 편집 → Parameter 에 '노래'
    root([14, 14, 14, 14]); w.url = spot(d.song);
    if (fam === 'small') {
      if (cover) { const i = icon(w, cover, 70, null, 'song-cover'); if (i && S('song-cover')['border-radius'] == null) i.cornerRadius = 12; }
      w.addSpacer(6); txt(w, d.song.title, 12.5, C.text, 'b', 1, 'song-title'); txt(w, d.song.artist, 10, C.sub, '', 1, 'song-artist');
      w.addSpacer(); txt(w, (d.first || d.name || '') + '의 추천', 9.5, C.acc, 'b', 0, 'song-label'); return w;
    }
    header(w, d, av, false); w.addSpacer(); songCard(w, d, cover, 'l'); w.addSpacer(); return w;
  }
  if (/할\s*일|todo/i.test(args.widgetParameter || '') && fam !== 'small') {   // 위젯 편집 → Parameter 에 '할 일': 서로 할 일만 크게
    root([14, 16, 14, 16]);
    todos(w, d, fam === 'medium' ? 4 : fam === 'extraLarge' ? 14 : 11, fam); w.addSpacer(); return w;
  }
  if (fam === 'small') {
    root([14, 14, 14, 14]);
    header(w, d, av, false); w.addSpacer(8);
    txt(w, '지금 ' + josa(d.first || d.name || '', '은', '는'), 10, C.acc, 'b', 0, 'now-label');
    txt(w, n.doing || '…', 13.5, C.text, 'b', 2, 'doing');
    if (n.think) { w.addSpacer(2); txt(w, '“' + n.think + '”', 11, C.sub, '', 3, 'think'); }
    w.addSpacer();
    const b = w.addStack(); b.centerAlignContent();
    if (n.miss != null) hearts(b, n.miss); b.addSpacer();
    if (d.todo_left) txt(b, '할 일 ' + d.todo_left, 9.5, C.sub, '', 0, 'todo-left');
    return w;
  }
  if (fam === 'medium') {
    root([13, 14, 12, 14]);
    header(w, d, av, false); w.addSpacer(7);
    nowCard(w, d, false); w.addSpacer();
    footer(w, d);
    return w;
  }
  root([16, 16, 14, 16]);                       // large · extraLarge
  header(w, d, av, true); w.addSpacer(10);
  nowCard(w, d, true); w.addSpacer(8);
  if (d.song && !hidden('song')) { songCard(w, d, cover, 'm'); w.addSpacer(10); } else w.addSpacer(4);
  if (d.todo) { todos(w, d, fam === 'extraLarge' ? 8 : d.song ? 3 : 4, fam); }
  w.addSpacer();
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

"""AI 캐릭터 메시지 · 편지 · 답글 · 기억 만들기 (GitHub Actions에서 실행)

  python ai.py chat   --out p.json                 # 내가 보낸 메시지에 답장
  python ai.py letter [--date D] [--force] --out p.json   # 오늘의 편지 (하루 한 통)
  python ai.py reply  --date D --out p.json        # 편지에 단 내 답장에 답글
  python ai.py memory --out p.json                 # 기억 지금 바로 다시 정리
  python ai.py apply  p.json                       # 만든 결과를 최신 data/chat.json 에 덧붙임 (두 번 해도 같음)

필요한 Secret: GEMINI_API_KEY (서브 키 GEMINI_API_KEY_2 ~ _4 는 있으면 한도 찰 때 차례로), VAULT_KEY
공개 저장소의 Actions 기록은 누구나 볼 수 있으니 대화 내용은 절대 print 하지 않음.
"""
import argparse
import base64
import hashlib
import json
import os
import random
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

from cryptography.hazmat.primitives.ciphers.aead import AESGCM

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
STORE = 'data/chat.json'
CONFIG = 'data/config.json'
ARCHIVE = 'data/archive/'
KEEP_DAYS = 90
TXT = 'ENC1.'


def log(msg):
    """공개 저장소의 Actions 기록은 누구나 봄 → 평소엔 아무것도 안 찍음 (AI_DEBUG=1 일 때만)"""
    if os.environ.get('AI_DEBUG'):
        print(msg)

# ---------------------------------------------------------------- 암호화 (core.js 와 같은 방식)
#   파일 내용 = "ENC1." + base64( iv 12바이트 + AES-256-GCM 암호문 )


def _aes():
    k = ''.join((os.environ.get('VAULT_KEY') or '').split())
    if not k:
        sys.exit('VAULT_KEY 가 없어요. 저장소 Settings → Secrets and variables → Actions 에 넣어 주세요.')
    raw = base64.b64decode(k + '=' * (-len(k) % 4))
    if len(raw) != 32:
        sys.exit('VAULT_KEY 모양이 틀려요 (설정 화면에서 만든 열쇠를 그대로 넣어 주세요).')
    return AESGCM(raw)


def seal(data: bytes) -> str:
    iv = os.urandom(12)
    return TXT + base64.b64encode(iv + _aes().encrypt(iv, data, None)).decode()


def unseal(text: str) -> bytes:
    text = text.strip()
    if not text.startswith(TXT):
        return text.encode()          # 아직 안 잠긴 파일 (처음 한 번)
    raw = base64.b64decode(text[len(TXT):])
    return _aes().decrypt(raw[:12], raw[12:], None)


def path(p):
    return os.path.join(ROOT, p)


def load(p, fallback):
    try:
        with open(path(p), encoding='utf-8') as f:
            return json.loads(unseal(f.read()).decode('utf-8'))
    except FileNotFoundError:
        return fallback


def write(p, data):
    os.makedirs(os.path.dirname(path(p)), exist_ok=True)
    with open(path(p), 'w', encoding='utf-8') as f:
        f.write(seal(json.dumps(data, ensure_ascii=False, indent=1).encode('utf-8')))


def write_plain(p, data):        # 패치 파일 (러너 임시 폴더, 저장소에 안 올라감)
    with open(p, 'w', encoding='utf-8') as f:
        json.dump(data, f, ensure_ascii=False)


# ---------------------------------------------------------------- 시간
TZ = ZoneInfo('Asia/Seoul')
WEEK = '월화수목금토일'


def now():
    return datetime.now(TZ)


def at_ts(v):
    """시각 글자 → 숫자 (친구 사이트는 시간대 표기가 달라서 글자끼리 비교하면 순서가 틀림)"""
    try:
        d = datetime.fromisoformat(str(v or '').replace('Z', '+00:00'))
        return (d if d.tzinfo else d.replace(tzinfo=TZ)).timestamp()
    except ValueError:
        return 0


def stamp(t=None):
    return (t or now()).isoformat(timespec='seconds')


def new_id(prefix):
    return prefix + format(int(time.time() * 1000), 'x') + os.urandom(2).hex()


def letter_day(t=None):
    """새벽 5시 전은 아직 '어제' 밤"""
    return ((t or now()) - timedelta(hours=5)).strftime('%Y-%m-%d')


# ---------------------------------------------------------------- 실제 날씨 (Open-Meteo: 키 없이 쓰는 공개 날씨 API)
# 공개 저장소의 Actions 기록은 누구나 보므로 지역 이름·날씨는 절대 찍지 않음
WMO = {0: '맑음', 1: '대체로 맑음', 2: '구름 조금', 3: '흐림', 45: '안개', 48: '안개', 51: '약한 이슬비', 53: '이슬비', 55: '굵은 이슬비',
       56: '얼어붙는 이슬비', 57: '얼어붙는 이슬비', 61: '약한 비', 63: '비', 65: '강한 비', 66: '얼어붙는 비', 67: '얼어붙는 비',
       71: '약한 눈', 73: '눈', 75: '함박눈', 77: '싸락눈', 80: '약한 소나기', 81: '소나기', 82: '세찬 소나기', 85: '눈발', 86: '많은 눈발',
       95: '뇌우', 96: '우박 섞인 뇌우', 99: '우박 섞인 뇌우'}
_WX = {}
_WXS = {}      # 위젯용 짧은 글 (예: 흐림 3°)


def _get_json(url, timeout=8):
    with urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'weather-client'}), timeout=timeout) as r:
        return json.load(r)


def _place(q):
    """'서울' · '부산 해운대' · 'Tokyo' · '37.56,126.97' → (위도, 경도)"""
    m = re.fullmatch(r'\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*', q)
    if m:
        return float(m.group(1)), float(m.group(2))
    words = [w for w in re.split(r'[\s,·]+', q) if w]
    cands = [q] + words[::-1]                            # '서울 마포구 합정동' → 전체, 합정동, 마포구, 서울
    cands += [re.sub(r'(특별시|광역시|특별자치시|특별자치도|시|군|구|동|읍|면|도)$', '', w) for w in words[::-1]]   # '마포구' → '마포'
    for name in dict.fromkeys(c for c in cands if len(c) >= 2):
        for lang in ('ko', 'en'):
            d = _get_json('https://geocoding-api.open-meteo.com/v1/search?count=1&language=' + lang + '&name=' + urllib.parse.quote(name))
            if d.get('results'):
                x = d['results'][0]
                return x['latitude'], x['longitude']
    raise LookupError('place not found')


def weather_at(q):
    q = (q or '').strip()
    if not q:
        return ''
    if q in _WX:
        return _WX[q]
    _WX[q] = ''
    try:
        lat, lon = _place(q)
        d = _get_json('https://api.open-meteo.com/v1/forecast?latitude=%s&longitude=%s&timezone=auto&forecast_days=2&wind_speed_unit=ms'
                      '&current=temperature_2m,apparent_temperature,weather_code,precipitation,wind_speed_10m,relative_humidity_2m,is_day'
                      '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max' % (lat, lon))
        c, dl = d['current'], d['daily']
        r = lambda v: int(round(v))
        cur = (f"지금 {WMO.get(c['weather_code'], '알 수 없음')}{'' if c.get('is_day', 1) else ' (밤)'}, {r(c['temperature_2m'])}°C"
               f" (체감 {r(c['apparent_temperature'])}°C), 습도 {r(c['relative_humidity_2m'])}%, 바람 {r(c['wind_speed_10m'])}m/s"
               + (f", 강수 {c['precipitation']}mm" if c.get('precipitation') else ''))
        day = lambda i, label: (f"{label} {WMO.get(dl['weather_code'][i], '?')} {r(dl['temperature_2m_min'][i])}~{r(dl['temperature_2m_max'][i])}°C"
                                + (f", 비·눈 올 확률 {dl['precipitation_probability_max'][i]}%" if dl['precipitation_probability_max'][i] is not None else ''))
        _WX[q] = f"{cur} · {day(0, '오늘')} · {day(1, '내일')}"
        _WXS[q] = {'lat': lat, 'lon': lon, 'now': WMO.get(c['weather_code'], ''), 'temp': r(c['temperature_2m']), 'min': r(dl['temperature_2m_min'][0]),
                   'max': r(dl['temperature_2m_max'][0]), 'rain': dl['precipitation_probability_max'][0], 'code': c['weather_code'], 'day': c.get('is_day', 1)}
    except Exception as e:
        print(f'[날씨 못 가져옴] ' + ('지역을 못 찾음 — 설정의 지역 이름을 시·구 이름(예: 서울, 마포구)이나 위도,경도로' if isinstance(e, LookupError) else type(e).__name__))     # 지역 이름은 안 찍음
    return _WX[q]


def use_gps(cfg, store):
    """설정에서 'GPS로' 켰으면: 사이트가 올려 둔 내 휴대폰 위치(이틀 안)를 내가 있는 곳으로 (설정 파일은 안 바꿈)"""
    g = store.get('loc_user') or {}
    try:
        fresh = g.get('lat') is not None and now() - datetime.fromisoformat(g['at']) < timedelta(days=2)
    except (KeyError, ValueError):
        fresh = False
    if C(cfg, 'loc_auto') and fresh:
        cfg['weather_user'] = f"{g['lat']},{g['lon']}"


def weather_lines(cfg):
    """캐릭터 · 나 사는 곳 날씨 (설정 안 했으면 빈 글)"""
    a, u = str(C(cfg, 'weather_ai')).strip(), str(C(cfg, 'weather_user')).strip()
    if not a and not u:
        return ''
    if a and (a == u or not u):
        w = weather_at(a)
        return fix_josa(f"- {C(cfg, 'ai_name')}{'와(과) ' + C(cfg, 'user_name') if a == u else ''} 있는 곳 ({a}): {w}") if w else ''
    out = []
    if a and weather_at(a):
        out.append(f"- {C(cfg, 'ai_name')} 있는 곳 ({a}): {weather_at(a)}")
    if u and weather_at(u):
        out.append(f"- {C(cfg, 'user_name')} 있는 곳 ({'휴대폰 GPS 위치' if re.match(r'^-?[0-9.]+,', u) else u}): {weather_at(u)}")
    return fix_josa('\n'.join(out))


def weather_block(cfg, hint='말할 거리가 없을 때 억지로 꺼내지 말고, 흐름에 맞을 때만 자연스럽게 (비 오면 우산, 추우면 옷 같은 식으로). 지금 날씨와 안 맞는 말은 하지 마.'):
    w = weather_lines(cfg)
    return f"# 실제 날씨 (지금)\n{w}\n- {hint}\n\n" if w else ''


# ---------------------------------------------------------------- 커플 할 일 (사이트 · 위젯 · 캐릭터가 같이 씀)
TODO_ADD_RE = re.compile(r'^\[\s*(내|네|니)?\s*할\s*일\s*[:：]\s*(.+?)\s*\]$')
TODO_DONE_RE = re.compile(r'^\[\s*완료\s*[:：]\s*(.+?)\s*\]$')
TODO_RULE = ('- 할 일 목록은 {ai}의 칸과 {user}의 칸으로 나뉘어 있어. 각자 자기 할 일을 적지만, 서로 상대 칸에도 적어 줄 수 있어.\n'
             '- 대화에서 네가 할 일 · 약속이 생기면 말풍선 하나를 통째로 [내 할 일: 내용], {user}이(가) 챙겨야 할 일을 적어 주고 싶으면 [네 할 일: 내용] 으로 써 '
             '(내용은 15자 안팎으로 짧게). 정말 그럴 만할 때만, 한 번에 하나. 이미 목록에 있는 건 또 넣지 마.\n'
             '- 네 칸에 있는 일을 실제로 끝냈으면 말풍선 하나를 [완료: 목록의 내용 그대로] 로 써서 체크해. {user}의 칸은 {user}이(가) 직접 체크하니까 네가 체크하지 마.\n'
             '- {user}이(가) 자기 할 일을 끝냈거나 네 칸에 뭘 적어 줬으면 알아채고 자연스럽게 반응해도 돼 (매번은 말고).')



def couple_block(store, cfg):
    """홈 화면 위젯 = 둘이 같이 쓰는 커플 앱. 캐릭터는 위젯 내용을 자기가 직접 올린 상태로 알고 있음"""
    n, s = store.get('now') or {}, store.get('song') or {}
    if not (n.get('doing') or s.get('title') or C(cfg, 'now_auto') or C(cfg, 'song_auto')):
        return ''
    since = str(C(cfg, 'anniv')).strip() or (store['chat'][0]['at'][:10] if store['chat'] else '')
    try:
        dday = (now().date() - datetime.strptime(since, '%Y-%m-%d').date()).days + 1
    except ValueError:
        dday = 0
    lines = []
    if n.get('doing'):
        lines.append('- 지금 상태: ' + n['doing'] + (f" · {n['place']}" if n.get('place') else '') + (f" · 기분 {n['mood']}" if n.get('mood') else ''))
    if n.get('think'):
        lines.append(f"- 한마디: “{n['think']}”")
    if n.get('miss') is not None:
        lines.append(f"- 보고 싶은 정도: {n['miss']}/100 (하트로 보임)")
    if s.get('title'):
        lines.append(f"- 오늘의 노래: {s['title']} — {s.get('artist', '')}" + (f" (“{s['say']}”)" if s.get('say') else ''))
    if dday > 0:
        lines.append(f'- 만난 지 D+{dday}')
    head = ('# 커플 앱\n{ai}와(과) {user}은(는) 커플 앱을 같이 써. {user}의 휴대폰 홈 화면 위젯에 {ai}이(가) 올린 지금 상태 · 한마디 · 보고 싶은 정도 · 오늘의 노래, '
            '만난 날(D+), 둘의 날씨와 거리가 떠. 위젯 내용은 {ai}이(가) 커플 앱에 직접 올린 거라고 알고 있어. '
            '대화와 어긋나지 않게 하고, 어울릴 때만 가끔 자연스럽게 꺼내 (예: 위젯 봤어? · 노래 바꿔놨는데 들어봤어?). 매번 말하지는 마.')
    return names(cfg, head) + ('\n지금 위젯에 보이는 것:\n' + '\n'.join(lines) if lines else '') + '\n\n'

def todo_who(x):
    """그 할 일이 누구 칸인지 (예전 항목은 넣은 사람 칸)"""
    return x.get('who') or x.get('by') or 'me'


def todo_block(store, cfg):
    items = store.get('todo') or []
    cut = (now() - timedelta(days=3)).isoformat()
    a, u = C(cfg, 'ai_name'), C(cfg, 'user_name')
    nm = lambda k: a if k == 'ai' else u
    out = []
    for col in ('ai', 'me'):
        mine = [x for x in items if todo_who(x) == col]
        open_ = [x for x in mine if not x.get('done')][-15:]
        done = [x for x in mine if x.get('done') and (x.get('done_at') or '') >= cut][-6:]
        lines = [f"- [ ] {x['text']}" + (f" ({nm(x.get('by'))}이(가) 적어 줌)" if x.get('by', col) != col else '') for x in open_]
        lines += [f"- [x] {x['text']} ({date_label(x['done_at'][:10])} {x['done_at'][11:16]}에 끝냄)" for x in done]
        out.append(f"## {nm(col)}의 칸" + (' (네 할 일)' if col == 'ai' else '') + '\n' + ('\n'.join(lines) or '(비어 있음)'))
    return fix_josa("# 우리 할 일 (커플 앱 · 각자 칸이 있음)\n" + '\n'.join(out) + f"\n{names(cfg, TODO_RULE)}\n\n")


def todo_patch(rows):
    """캐릭터 말풍선 중 [할 일: …] · [완료: …] → 할 일 목록 변경"""
    add, done = [], []
    for r in rows:
        t = (r.get('text') or '').strip()
        m = TODO_ADD_RE.match(t)
        if m:
            add.append({'id': new_id('t'), 'text': m.group(2)[:60], 'by': 'ai', 'who': 'me' if m.group(1) in ('네', '니') else 'ai', 'at': r['at'], 'done': False})
        m = TODO_DONE_RE.match(t)
        if m:
            done.append(m.group(1)[:60])
    return ({'todo_add': add} if add else {}) | ({'todo_done': done} if done else {})


def date_label(day):
    d = datetime.strptime(day, '%Y-%m-%d')
    return f'{d.year}년 {d.month}월 {d.day}일 {WEEK[d.weekday()]}요일'


def clip(s, n):
    s = (s or '').strip()
    return s if len(s) <= n else s[:n] + '…'


# ---------------------------------------------------------------- 설정 (data/config.json — 설정 화면에서 고침)
DEFAULTS = {
    'ai_name': 'AI', 'user_name': '나', 'timezone': 'Asia/Seoul',
    'prompt': {},
    'models': {'main': [], 'light': []},
    'think': {'chat': 'high', 'letter': 'high'},
    'temperature': 0.95,
    'max_bubbles': 4,
    'one_sentence': False,
    'max_chat_replies_per_day': 60,
    'max_letter_replies': 5,
    'memory_every': 40,
    'memory_chars': 600,
    'history': 30,
    'history_days': 3,
    'top_p': 0.95,
    'top_k': 0,
    'max_tokens_chat': 4096,
    'max_tokens_letter': 8192,
    'lore_scan': 8,
    'lore_budget': 4000,
    'short_style': 'some',
    'short_every': 10,
    'short_count': 12,
    'short_chars': 150,
    'web_search': False,
    'nudge': False,
    'feed_auto': True,
    'feed_img': False, 'feed_lang': '', 'feed_tr': True,
    'feed_img_models': '', 'feed_look': '', 'feed_rel': '', 'feed_refs': [], 'chat_img': False, 'img_note': '', 'user_look': '', 'img_nsfw': False,
    'nudge_hours': 6,
    'nudge_quiet': '0-8',
    'nudge_max': 2,
    'nudge_mode': 'gap',
    'call_model': 'gemini-3.8-live',
    'call_voice': 'Charon',
    'call_ai': 'some',
    'call_provider': 'auto',
    'call_location': 'us-central1',
    'eleven_agent': '',
    'call_face': 'same',
    'nudge_per_day': 3,
    'youtube': True,
    'youtube_minutes': 10,
    'provider': 'vertex',
    'vertex_location': 'global',
    'status_auto': True,
    'weather_ai': '',
    'ai_real_name': '', 'wg_name': '',
    'now_auto': True,
    'loc_auto': False,
    'song_auto': True,
    'anniv': '',
    'weather_user': '',
}


def C(cfg, k):
    v = cfg.get(k)
    return DEFAULTS[k] if v in (None, '', []) else v


def P(cfg, k, d=''):
    return str((cfg.get('prompt') or {}).get(k) or d).strip()


def P_plus(cfg, k, base):
    """설정에 쓴 내용은 기본 규칙(답하는 형식 포함)을 덮지 않고 뒤에 덧붙임"""
    extra = str((cfg.get('prompt') or {}).get(k) or '').strip()
    return base + (f'\n- 추가로 지킬 것 (위의 JSON 형식은 그대로): {extra}' if extra else '')


def models(cfg, kind):
    m = (cfg.get('models') or {})
    out = [x.strip() for x in (m.get(kind) or []) + ((m.get('light') if kind == 'main' else m.get('main')) or []) if x and x.strip()]
    out = list(dict.fromkeys(out))
    if not out:
        sys.exit('설정 → AI 에 모델 이름을 한 줄 이상 넣어 주세요.')
    return out


def think(cfg, kind):
    v = str((cfg.get('think') or {}).get(kind) or 'high').lower()
    return v if v in ('off', 'low', 'medium', 'high') else 'high'


OOC = []
OOC_RE = re.compile(r'\*\s*OOC\s*[:：]\s*([\s\S]*?)\s*\*', re.I)

PROMPT_PARTS = [('main', ''), ('character', '{ai} 캐릭터'), ('scenario', '상황·세계관'), ('user', '{user}에 대해 (페르소나)'),
                ('style', '문체'), ('examples', '말투 예시'), ('rules', '절대 규칙')]
FORMAT_RULE = ('- 지금은 {ai}이(가) {user}와(과) 휴대폰 메신저로 대화하는 상황이야.\n'
               '- 행동 묘사(*…*, (웃음) 같은 괄호)는 쓰지 말고, 실제로 보낼 말만 써.')


JOSA = [('이(가)', '이', '가'), ('은(는)', '은', '는'), ('을(를)', '을', '를'), ('와(과)', '과', '와'), ('아(야)', '아', '야')]


def fix_josa(s):
    """하루이(가) → 하루가, 지민이(가) → 지민이 (받침 따라)"""
    for pat, yes, no in JOSA:
        s = re.sub(r'([가-힣])' + re.escape(pat),
                   lambda m: m.group(1) + (yes if (ord(m.group(1)) - 0xAC00) % 28 else no), s)
    return s


def names(cfg, s):
    return fix_josa(s.replace('{ai}', C(cfg, 'ai_name')).replace('{user}', C(cfg, 'user_name')))


def lore_handles(e):
    """로어북 항목의 '인스타 아이디' 칸 (쉼표로 여러 개, @ 없어도 됨)"""
    if not e.get('char'):                  # 로어북 구분에서 '캐릭터'를 켠 항목만
        return []
    v = e.get('insta') or ''
    v = v if isinstance(v, list) else re.split(r'[,\s]+', str(v))
    return [x.strip().lstrip('@').lower() for x in v if x.strip().lstrip('@')]


def bond_of(cfg, handle):
    """인스타 관계에서 이 아이디의 친분도 (줄은 있는데 % 가 없으면 50, 줄이 없으면 None)"""
    h = str(handle or '').strip().lstrip('@').lower().rstrip('.')
    for ln in str(C(cfg, 'feed_rel') or '').splitlines():
        m = re.match(r'\s*@?([A-Za-z0-9._가-힣]+)', ln)
        if h and m and m.group(1).rstrip('.').lower() == h:
            b = re.search(r'친분\s*(\d{1,3})\s*%', ln)
            return min(100, int(b.group(1))) if b else 50
    return None


def bond_hint(txt):
    """관계 글 안의 '친분 80%' → 거리감 설명 (없으면 빈칸)"""
    m = re.search(r'친분\s*(\d{1,3})\s*%', str(txt or ''))
    if not m:
        return ''
    p = min(100, int(m.group(1)))
    w = '거의 모름' if p < 15 else '아는 사이' if p < 35 else '친한 편' if p < 60 else '친함' if p < 85 else '아주 가까움'
    return f" 친분도 {p}% ({w}): 이 거리감에 맞는 말투 · 태도로."


def lore_insta(cfg, handle):
    """인스타 아이디가 같은 로어북 항목 (팔로우한 친구 계정을 로어북 속 인물로 알아봄)"""
    h = str(handle or '').strip().lstrip('@').lower()
    if not h:
        return None
    e = next((e for e in cfg.get('lorebook') or [] if isinstance(e, dict) and e.get('enabled', True) and h in lore_handles(e)), None)
    if e:
        return e
    for ln in str(C(cfg, 'feed_rel') or '').splitlines():    # 설정 → 인스타 관계 (@아이디 : 관계)
        m = re.match(r'\s*@?([A-Za-z0-9._가-힣]+)\s*[:：\-–—]\s*(.+)', ln)
        if m and m.group(1).rstrip('.').lower() == h.rstrip('.'):
            return {'name': '', 'content': m.group(2).strip()[:600], 'rel': 1}
    return None


def lorebook(cfg, scan):
    """로어북: 항상 켜진 항목 + 최근 대화에 키워드가 나온 항목 (보조 키워드가 있으면 그것도 하나 이상 나와야 함)"""
    low = (scan or '').lower()
    hit = lambda keys: any(k.strip() and k.strip().lower() in low for k in keys or [])
    out, used = [], 0
    rows = [e for e in cfg.get('lorebook') or [] if isinstance(e, dict) and e.get('enabled', True) and str(e.get('content') or '').strip()]
    for i, e in sorted(enumerate(rows), key=lambda x: (float(x[1].get('order') or 0), x[0])):
        if not e.get('always'):
            if not hit(list(e.get('keys') or []) + ['@' + h for h in lore_handles(e)]):
                continue
            if [k for k in e.get('secondary') or [] if k.strip()] and not hit(e.get('secondary')):
                continue
        text = names(cfg, str(e['content']).strip())
        if used + len(text) > int(C(cfg, 'lore_budget')) and out:
            continue
        used += len(text)
        out.append((f"[{e['name']}]\n" if e.get('name') else '') + text)
    return '\n\n'.join(out)


class SysPrompt(str):
    """시스템 프롬프트. 앞부분(stable: 캐릭터·세계관·문체·규칙 — 매번 같음)과 뒷부분(rest: 로어북·OOC — 그때그때 바뀜).
    Gemini 에는 그냥 한 덩어리 글로, Claude 에는 앞부분 끝에 캐시 표시를 달아서 보냄 (같은 앞부분은 싸게 다시 읽음)"""

    def __new__(cls, stable, rest):
        o = super().__new__(cls, stable + ('\n\n' + rest if rest else ''))
        o.stable, o.rest = stable, rest
        return o


def given(n):
    """성+이름(3글자 한글)이면 이름만 (설지수 → 지수)"""
    n = str(n or '').strip()
    return n[1:] if len(n) == 3 and all('가' <= ch <= '힣' for ch in n) else n


def first_name(cfg):
    """위젯에 부를 이름: 실제 이름(없으면 카톡 이름)이 성+이름이면 이름만 (성유진 → 유진)"""
    return given(str(C(cfg, 'ai_real_name')).strip() or C(cfg, 'ai_name'))


def real_name(cfg):
    """캐릭터의 실제 이름 (기억 · 기록용). 비우면 카톡 이름"""
    return str(C(cfg, 'ai_real_name')).strip() or C(cfg, 'ai_name')


def name_note(cfg):
    r, a = real_name(cfg), C(cfg, 'ai_name')
    return fix_josa(f"이름\n- 너의 실제 이름: {r}\n- {C(cfg, 'user_name')}의 카톡에 저장된 네 이름: {a}\n- 기억 · 기록에 나오는 {r}은(는) 바로 너야.") if r != a else ''


LANGS = {'ko': '한국어', 'en': '영어(English)', 'ja': '일본어(日本語)', 'zh': '중국어(简体中文)', 'es': '스페인어(Español)',
         'fr': '프랑스어(Français)', 'de': '독일어(Deutsch)'}


def lang_rule(cfg):
    """캐릭터 기본 언어: 한국어가 아니면 모든 출력을 그 언어로"""
    lang = str(cfg.get('lang') or 'ko')
    if lang == 'ko' or lang not in LANGS:
        return ''
    n = LANGS[lang]
    return fix_josa(names(cfg, f"언어 (가장 중요)\n- {{ai}}은(는) 메시지 · 편지 · 답글 · 장면을 전부 {n}로만 써. {{user}}이(가) 한국어로 말해도 {n}로 답해.\n"
                      f"- 이 지시문이나 예시가 한국어여도 출력은 {n}. 한국어 단답 예시(응 / ㅇㅇ / ㅋㅋ 같은 것)는 {n}의 자연스러운 채팅 표현으로 바꿔 써.\n"
                      f"- 사진 표시 (사진: …) 와 [보이스톡] 같은 형식 표시는 그대로 두고, 그 안의 설명만 {n}로 써도 돼.\n"
                      f"- 한국어 번역은 앱이 말풍선 밑에 따로 붙여 줘. 그러니 번역을 직접 쓰지 마. 같은 말을 {n}와 한국어로 두 번 쓰거나, 한 줄에 섞지 마."))


def system_prompt(cfg, scan=''):
    sp = _system_prompt0(cfg, scan)
    wb = world_block(cfg, 'ai')
    if not wb:
        return sp
    if hasattr(sp, 'stable'):                       # SysPrompt 모양 그대로 (세계관은 매번 같은 앞부분에)
        return SysPrompt(sp.stable + '\n\n' + wb, getattr(sp, 'rest', ''))
    return sp + '\n\n' + wb


def _system_prompt0(cfg, scan=''):
    parts = []
    for k, title in PROMPT_PARTS:
        v = P(cfg, k)
        if v:
            parts.append((names(cfg, title) + '\n' if title else '') + names(cfg, v))
    if name_note(cfg):
        parts.append(name_note(cfg))
    parts.append(names(cfg, '형식 규칙\n' + P(cfg, 'format', FORMAT_RULE) +
                       '\n- 아래 [대화] 안의 [시각] 표시는 참고용이야. 답에는 시각을 붙이지 마.'))
    if lang_rule(cfg):
        parts.append(lang_rule(cfg))
    rest = []
    lore = lorebook(cfg, scan)
    if lore:
        rest.append('로어북 (참고 설정)\n' + lore)
    if OOC:
        rest.append(names(cfg, '{user}의 지시 (OOC · 대화 밖에서 남긴 지시. 여기에 대답하거나 언급하지 말고, 모든 답에 그대로 따를 것. 서로 겹치면 나중 것 우선)\n')
                    + '\n'.join(f'- {t}' for t in OOC))
    return SysPrompt('\n\n'.join(parts), '\n\n'.join(rest))


def note(cfg):
    v = P(cfg, 'note')
    return f"\n\n# 작가 노트 (이번 답에 꼭 반영)\n{names(cfg, v)}" if v else ''


def scan_text(store, cfg, extra=''):
    rows = store['view'][-int(C(cfg, 'lore_scan')):]
    return '\n'.join(r.get('text') or '' for r in rows) + '\n' + extra


MEMO_ECHO = re.compile(r'[ \t]*\(\s*←[^)\n]*\)')


def regex(cfg, text):
    """설정 → 정규식: AI 답을 저장하기 전에 찾아 바꾸기 (JS 식 $1 도 됨)"""
    text = MEMO_ECHO.sub('', text or '') if isinstance(text, str) else text      # 대화 기록 메모 '(← 상대가 … 반응)' 를 따라 쓴 것 지우기
    for r in cfg.get('regex') or []:
        if not isinstance(r, dict) or not r.get('enabled', True) or not r.get('find'):
            continue
        fl = 0
        for ch in str(r.get('flags') or ''):
            fl |= {'i': re.I, 's': re.S, 'm': re.M}.get(ch, 0)
        rp = re.sub(r'\$(\d+)', r'\\g<\1>', str(r.get('replace') or '').replace('\\', '\\\\'))
        try:
            text = re.sub(r['find'], rp, text, flags=fl)
        except re.error:
            log('[정규식 오류 건너뜀]')
    return text


def gen(cfg, kind):
    return {'temperature': float(C(cfg, 'temperature')), 'top_p': float(C(cfg, 'top_p')), 'top_k': int(C(cfg, 'top_k')),
            'max_tokens': int(C(cfg, 'max_tokens_letter' if kind == 'letter' else 'max_tokens_chat'))}


# ---------------------------------------------------------------- Gemini 호출 (모델 차례로 · 키 차례로)
KEY_NAMES = ['GEMINI_API_KEY', 'GEMINI_API_KEY_2', 'GEMINI_API_KEY_3', 'GEMINI_API_KEY_4']
# Gemini 안전 필터 (구글이 공식으로 조절하게 해 주는 설정). 설정 → AI 옵션 '안전 필터' (기본: 끄기)
SAFETY_LEVEL = {'off': 'OFF', 'high': 'BLOCK_ONLY_HIGH', 'medium': 'BLOCK_MEDIUM_AND_ABOVE'}
SAFETY = [{'category': c, 'threshold': 'OFF'} for c in (
    'HARM_CATEGORY_HARASSMENT', 'HARM_CATEGORY_HATE_SPEECH', 'HARM_CATEGORY_DANGEROUS_CONTENT', 'HARM_CATEGORY_SEXUALLY_EXPLICIT')]
SPENT = set()
LAST_ERR = {}      # 앞선 호출에서 막힌 이유 (같은 실행 안에서 다시 안 쓰는 키·모델)
NO_THINK = set()


VERTEX = {'first': True, 'location': 'global'}       # main() 에서 설정값으로 바꿈


def vertex_token():
    """Secret VERTEX_JSON (서비스 계정 JSON 키) → 1시간짜리 접속 토큰. 없거나 실패하면 None"""
    raw = (os.environ.get('VERTEX_JSON') or '').strip()
    if not raw:
        return None
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import padding
    try:
        sa = json.loads(raw)
        b64 = lambda b: base64.urlsafe_b64encode(b).rstrip(b'=')
        t = int(time.time())
        aud = sa.get('token_uri') or 'https://oauth2.googleapis.com/token'
        head = b64(json.dumps({'alg': 'RS256', 'typ': 'JWT', 'kid': sa.get('private_key_id', '')}).encode())
        claim = b64(json.dumps({'iss': sa['client_email'], 'scope': 'https://www.googleapis.com/auth/cloud-platform',
                                'aud': aud, 'iat': t, 'exp': t + 3600}).encode())
        pk = serialization.load_pem_private_key(sa['private_key'].encode(), password=None)
        sig = b64(pk.sign(head + b'.' + claim, padding.PKCS1v15(), hashes.SHA256()))
        req = urllib.request.Request(aud, method='POST', headers={'Content-Type': 'application/x-www-form-urlencoded'},
                                     data=urllib.parse.urlencode({'grant_type': 'urn:ietf:params:oauth:grant-type:jwt-bearer',
                                                                  'assertion': (head + b'.' + claim + b'.' + sig).decode()}).encode())
        with urllib.request.urlopen(req, timeout=30) as r:
            return sa['project_id'], json.load(r)['access_token']
    except Exception as e:
        print(f'[버텍스] JSON 키로 접속하지 못했어요 ({type(e).__name__}). 키 내용·권한(Vertex AI User)을 확인해 주세요.')
        return None


def api_keys():
    """[(이름, 종류, 값)] — 종류 'studio' = AI Studio 키, 'vertex' = (프로젝트, 토큰)"""
    out = []
    for n in KEY_NAMES:
        k = os.environ.get(n, '').strip()
        if k and k not in [x for _, _, x in out]:
            out.append((n, 'studio', k))
    v = vertex_token()
    if v:
        locs = [x.strip() for x in str(VERTEX['location'] or 'global').replace('，', ',').split(',') if x.strip()] or ['global']
        vs = [(f'VERTEX@{loc}', 'vertex', (v[0], v[1], loc)) for loc in dict.fromkeys(locs)]
        out = vs if VERTEX.get('only') else vs + out if VERTEX['first'] else out + vs   # 버텍스만: 실패해도 AI Studio 키로 안 넘어감
    if not out:
        sys.exit('GEMINI_API_KEY 나 VERTEX_JSON 이 없어요. 저장소 Settings → Secrets and variables → Actions 에 넣어 주세요.')
    return out


def endpoint(kind, cred, model):
    if kind == 'vertex':
        loc = cred[2] if len(cred) > 2 else 'global'
        host = 'aiplatform.googleapis.com' if loc == 'global' else f'{loc}-aiplatform.googleapis.com'
        return (f'https://{host}/v1/projects/{cred[0]}/locations/{loc}/publishers/google/models/{model}:generateContent',
                {'Authorization': f'Bearer {cred[1]}'})
    return f'https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent', {'x-goog-api-key': cred}


EFFORT = {'off': 'low', 'low': 'low', 'medium': 'medium', 'high': 'high'}


def claude(cred, model, system, prompt, images, max_tokens, think_level, turns=None):
    """버텍스의 Claude (모델 이름이 claude- 로 시작할 때). 샘플링(temperature 등)은 최신 Claude가 안 받아서 보내지 않음"""
    from anthropic import AnthropicVertex, BetaFallbackState, BetaRefusalFallbackMiddleware
    # Opus 5.5 가 안전 이유로 거절하면 Opus 5 로 자동 재시도 (버텍스에서는 SDK 미들웨어로)
    mw = [BetaRefusalFallbackMiddleware([{'model': 'claude-opus-5'}])] if model == 'claude-opus-5-5' else []
    client = AnthropicVertex(region=cred[2] if len(cred) > 2 else 'global', project_id=cred[0], access_token=cred[1],
                             middleware=mw, timeout=300, max_retries=4)        # 한도(429)면 SDK가 기다렸다 다시
    content = [{'type': 'image', 'source': {'type': 'base64', 'media_type': m, 'data': d}} for m, d in images or []]
    if isinstance(system, SysPrompt):   # 매번 같은 앞부분 끝에 캐시 표시 (5분 유지, 읽을 때마다 연장)
        system = [{'type': 'text', 'text': system.stable, 'cache_control': {'type': 'ephemeral'}}] + \
                 ([{'type': 'text', 'text': system.rest}] if system.rest else [])
    if turns:
        msgs = [{'role': 'assistant' if r == 'model' else 'user', 'content': t} for r, t in turns]
        msgs[-1]['content'] = content + [{'type': 'text', 'text': msgs[-1]['content']}]
    else:
        msgs = [{'role': 'user', 'content': content + [{'type': 'text', 'text': prompt}]}]
    with BetaFallbackState():       # 요청 한 번 = 대화 한 번
        r = client.beta.messages.create(
            model=model, max_tokens=max(int(max_tokens), 16000),      # 생각도 이 안에서 쓰므로 넉넉히
            system=system, messages=msgs,
            output_config={'effort': EFFORT.get(think_level, 'medium')})
    u = r.usage
    use_note(model, i=(u.input_tokens or 0) + (getattr(u, 'cache_read_input_tokens', 0) or 0) + (getattr(u, 'cache_creation_input_tokens', 0) or 0),
             o=u.output_tokens or 0, c=getattr(u, 'cache_read_input_tokens', 0) or 0)
    log(f'[캐시] 읽음 {getattr(u, "cache_read_input_tokens", 0)} · 저장 {getattr(u, "cache_creation_input_tokens", 0)} · 입력 {u.input_tokens}')
    if r.stop_reason == 'refusal':
        return None, 'refusal'
    return ''.join(b.text for b in r.content if b.type == 'text').strip(), r.stop_reason


# ---------------------------------------------------------------- 사용량 기록 (설정 → 사용량 · 비용). 이번 실행에서 부른 모델 · 토큰만 (내용은 안 남김)
USAGE = []
USAGEF = 'data/usage.json'


def use_note(model, um=None, img=0, **kw):
    um = um or {}
    USAGE.append({'model': str(model)[:60], 'in': int(kw.get('i', um.get('promptTokenCount')) or 0),
                  'out': int(kw.get('o', um.get('candidatesTokenCount')) or 0), 'think': int(um.get('thoughtsTokenCount') or 0),
                  'cache': int(kw.get('c', um.get('cachedContentTokenCount')) or 0), 'img': int(img)})


def use_fail(model_list, errors):
    """성공하기 전에 실패한 모델들: 모델 이름 + 오류 종류만 (내용 없음)"""
    for e in errors:
        m = re.match(r'모델(\d+) · ([^:]+): (.*)', e)
        if m and 0 < int(m.group(1)) <= len(model_list):
            USAGE.append({'model': str(model_list[int(m.group(1)) - 1])[:60], 'fail': (m.group(2) + ' · ' + m.group(3))[:60]})


def usage_add(u):
    """저장 단계: 이번 실행의 사용량을 data/usage.json 에 더함 (달마다 모델별 합계 + 최근 300번)"""
    calls = [c for c in (u or {}).get('calls') or [] if isinstance(c, dict)]
    if not calls:
        return
    d = load(USAGEF, None) or {}
    mon = d.setdefault('months', {}).setdefault(str(u.get('at') or stamp())[:7], {})
    for c in calls:
        if c.get('fail'):            # 실패 기록은 합계에서 빼고 최근 기록에만
            continue
        m = mon.setdefault(c.get('model') or '?', {'n': 0, 'in': 0, 'out': 0, 'think': 0, 'cache': 0, 'img': 0})
        m['n'] += 1
        for k in ('in', 'out', 'think', 'cache', 'img'):
            m[k] = m.get(k, 0) + int(c.get(k) or 0)
    log_ = d.setdefault('log', [])
    log_.extend(dict(c, at=u.get('at'), mode=u.get('mode'), **({'c': u['c']} if u.get('c') else {})) for c in calls)
    d['log'] = log_[-300:]
    d['updated_at'] = stamp()
    write(USAGEF, d)


def gemini(model_list, system, prompt, max_tokens=4096, temperature=0.95, think_level='high', images=None, top_p=None, top_k=0, extra=None, turns=None, web=False):
    """위 모델부터 써 봄. 한도(429)면 다음 키, 모델 이름이 틀렸거나(404) 막히면 다음 모델"""
    if os.environ.get('AI_MOCK'):       # 테스트용: 실제 호출 없이
        return os.environ['AI_MOCK'], 'mock'
    keys = api_keys()
    body = {
        'systemInstruction': {'parts': [{'text': system}]},
        'contents': ([{'role': r, 'parts': [{'text': t}]} for r, t in turns] if turns else [{'role': 'user', 'parts': [{'text': prompt}]}]),
        'generationConfig': {'temperature': temperature, 'maxOutputTokens': max_tokens},
        'safetySettings': SAFETY,
    }
    body['contents'][-1]['parts'] += [{'inlineData': {'mimeType': m, 'data': d}} for m, d in images or []] + list(extra or [])
    if top_p is not None:
        body['generationConfig']['topP'] = top_p
    if top_k:
        body['generationConfig']['topK'] = top_k
    if web:
        body['tools'] = [{'googleSearch': {}}]        # 웹 검색 (Gemini만. Claude는 무시)
    if any('fileData' in x for x in extra or []):
        body['generationConfig']['mediaResolution'] = 'MEDIA_RESOLUTION_LOW'    # 영상은 낮은 화질로 (한도·비용 아낌)
    errors = []
    label = lambda m, n: f'모델{model_list.index(m) + 1} · ' + (f'버텍스({n[7:]})' if n.startswith('VERTEX') else f'키{KEY_NAMES.index(n) + 1}')
    for model in model_list:
        skip = False
        body['generationConfig'].pop('thinkingConfig', None)
        if think_level != 'off' and model not in NO_THINK:
            body['generationConfig']['thinkingConfig'] = {'thinkingLevel': think_level}
        for name, kind, key in keys:
            if skip:
                break
            if (name, model) in SPENT:
                continue
            if model.startswith('claude'):
                if kind != 'vertex':
                    continue
                import anthropic
                try:
                    text, why = claude(key, model, system, prompt, images, max_tokens, think_level, turns)
                    if text:
                        log(f'[모델] {model} · {name}')
                        use_fail(model_list, errors)
                        return text, model
                    errors.append(f'{label(model, name)}: 빈 응답 ({why})')
                except (anthropic.NotFoundError, anthropic.RateLimitError, anthropic.AuthenticationError,
                        anthropic.PermissionDeniedError) as e:
                    errors.append(f'{label(model, name)}: HTTP {e.status_code}')
                    SPENT.add((name, model))
                except anthropic.APIStatusError as e:
                    errors.append(f'{label(model, name)}: HTTP {e.status_code}')
                except anthropic.APIConnectionError as e:
                    errors.append(f'{label(model, name)}: {type(e).__name__}')
                continue
            for attempt in range(4):
                url, auth = endpoint(kind, key, model)
                req = urllib.request.Request(url, data=json.dumps(body).encode(), method='POST',
                                             headers=dict({'Content-Type': 'application/json'}, **auth))
                try:
                    with urllib.request.urlopen(req, timeout=180) as r:
                        data = json.load(r)
                    use_note(model, data.get('usageMetadata'))
                    cand = (data.get('candidates') or [{}])[0]
                    text = ''.join(p.get('text', '') for p in (cand.get('content') or {}).get('parts') or [] if not p.get('thought')).strip()
                    if text:
                        log(f'[모델] {model} · {name}')
                        use_fail(model_list, errors)
                        return text, model
                    why = cand.get("finishReason") or (data.get("promptFeedback") or {}).get("blockReason") or "?"
                    if why in ('SAFETY', 'PROHIBITED_CONTENT', 'BLOCKLIST', 'SPII', 'OTHER'):
                        why += ' — 모델 안전 정책에 막힘'
                    errors.append(f'{label(model, name)}: 빈 응답 ({why})')
                    skip = True
                    break
                except urllib.error.HTTPError as e:
                    msg = e.read().decode(errors='replace')[:300]
                    try:
                        short = json.loads(msg)['error'].get('status', '')
                    except Exception:
                        short = ''
                    errors.append(f'{label(model, name)}: HTTP {e.code} {short}'.rstrip())
                    if e.code == 400 and 'thinkingConfig' in body['generationConfig'] and 'think' in msg.lower():
                        del body['generationConfig']['thinkingConfig']      # 이 모델은 thinkingLevel 을 모름 → 빼고 다시
                        NO_THINK.add(model)
                        continue
                    if e.code == 400 and 'threshold' in msg.lower() and body['safetySettings'][0]['threshold'] == 'OFF':
                        for x in body['safetySettings']:        # 'OFF' 를 모르는 곳 → 같은 뜻의 BLOCK_NONE 으로 다시
                            x['threshold'] = 'BLOCK_NONE'
                        continue
                    if e.code == 400 and 'api key' in msg.lower():
                        SPENT.add((name, model))
                        break
                    if e.code == 404:
                        SPENT.add((name, model))
                        break
                    if e.code == 400:
                        skip = True
                        break
                    if e.code == 429:
                        if attempt < 2 and 'per day' not in msg.lower() and 'PerDay' not in msg:
                            time.sleep(15 * (attempt + 1) + random.random() * 5)   # 분당 한도 → 15초, 30초 쉬고 다시
                            continue
                        SPENT.add((name, model))
                        log(f'[한도] {name} · {model} → 다음 키')
                        break
                    if e.code in (500, 503) and attempt == 0:
                        time.sleep(8)
                        continue
                    if e.code in (500, 503):
                        skip = True
                        break
                    if e.code in (401, 402, 403):          # 402 = AI Studio 선불 크레딧 바닥
                        SPENT.add((name, model))
                    break
                except Exception as e:
                    errors.append(f'{label(model, name)}: {type(e).__name__}')
                    break
    for e in errors:
        LAST_ERR[e.split(':')[0]] = e
    for n, m in sorted(SPENT):                       # 이번 호출에선 건너뛴 것 (앞선 호출에서 이미 막힘)도 이유와 함께
        if m in model_list:
            lb = label(m, n)
            if not any(e.startswith(lb) for e in errors):
                errors.append(LAST_ERR.get(lb, lb + ': 앞에서 막혀서 건너뜀') + ' (앞선 호출)')
    sys.exit('AI 호출 실패 (모델N = 설정의 N번째 줄 모델, 키N = GEMINI_API_KEY_N, 버텍스 = VERTEX_JSON)\n' + '\n'.join(errors) +
             '\nHTTP 404 → 모델 이름 확인 · 429 → 한도(잠시 뒤 · 다른 지역) · 402 → AI Studio 크레딧 바닥 · 400/403 → 키 확인')


# ---------------------------------------------------------------- 저장소 읽기
def load_store():
    s = load(STORE, {}) or {}
    s.setdefault('chat', [])
    s.setdefault('letters', {})
    s.setdefault('memory', {'summary': '', 'upto': ''})
    s.setdefault('rp', [])
    OOC[:] = [m.strip() for r in s['chat'] if r.get('from') == 'me'
              for m in OOC_RE.findall(str(r.get('text') or '')) if m.strip()]
    view = []                       # AI 에게 보여 줄 땐 OOC 를 뺀 대화 (지시만 있던 메시지는 없는 걸로)
    for r in s['chat']:
        t = re.sub(r'[ \t]{2,}', ' ', OOC_RE.sub(' ', str(r.get('text') or ''))).strip()
        if r.get('call'):
            t = call_text(r)
        elif CALL.fullmatch(t) and r.get('call_state'):
            t += {'answered': ' (받아서 통화함)', 'declined': ' (상대가 거절함)', 'missed': ' (상대가 안 받음)'}.get(r['call_state'], '')
        if r.get('react') and t:
            rx = r['react']
            if rx.get('me') and r.get('from') == 'ai':
                t += f" (← 상대가 이 말에 '{REACT_NAME.get(rx['me'], rx['me'])}' 반응 · 기록용 메모라 답장에 따라 쓰지 마)"
            if rx.get('ai') and r.get('from') == 'me':
                t += f" (← 네가 이 말에 '{REACT_NAME.get(rx['ai'], rx['ai'])}' 반응함)"
        if GIFT.fullmatch(t) and r.get('from') == 'ai':
            t += ' (상대가 받음)' if r.get('gift_state') == 'recv' else ' (상대가 아직 안 받음)'
        if PAY.fullmatch(t) and r.get('from') == 'ai':
            t += {'recv': ' (상대가 받음)', 'back': ' (상대가 안 받고 돌려보냄)'}.get(r.get('pay_state'), ' (상대가 아직 안 받음)')
        elif PAY.fullmatch(t) and r.get('pay_state') == 'back':
            t += ' (돌려보냄)'
        if r.get('from') == 'me' and not t and not r.get('img') and not r.get('audio') and not r.get('video'):
            continue
        view.append(dict(r, text=t))
    s['view'] = view
    return s


def who(cfg, r):
    return C(cfg, 'ai_name') if r['from'] == 'ai' else C(cfg, 'user_name')


def history(store, cfg, n=None, days=None):
    n = n or int(C(cfg, 'history'))
    days = days if days is not None else float(C(cfg, 'history_days'))
    cut = (now() - timedelta(days=days)).isoformat()
    rows = [r for r in store['view'] if r['at'] >= cut][-n:]
    if not rows:                    # 며칠 쉬었다 와도 마지막 몇 마디는 보이게
        rows = store['view'][-6:]

    def line(r):
        t = f"[{r['at'][5:16].replace('T', ' ')}] {who(cfg, r)}: "
        if r.get('img'):
            return t + f"(사진을 보냄{' — 아래 첨부' if r.get('_new') else ''}) {r.get('text') or ''}".rstrip()
        if r.get('audio'):
            return t + f"(음성 메시지 {int(r.get('dur') or 0)}초{' — 아래 첨부' if r.get('_new') else ''}) {r.get('text') or ''}".rstrip()
        if r.get('video'):
            return t + f"(직접 찍은 영상 {int(r.get('dur') or 0)}초를 보냄{' — 아래 첨부' if r.get('_new') else ''}) {r.get('text') or ''}".rstrip()
        return t + r['text']
    return '\n'.join(line(r) for r in rows)


def memory(store):
    """장기 기억 + 단기 기억(최근 구간 요약들)"""
    long = (store['memory'].get('summary') or '').strip()
    short = store.get('short') or []
    if not long and not short:
        return '(아직 없음)'
    out = f"## 장기 기억\n{long or '(아직 없음)'}"
    if short:
        out += '\n\n## 최근에 있었던 일 (단기 기억, 오래된 순)\n' + '\n'.join(
            f"- [{b.get('from', '')[5:10]}~{b.get('upto', '')[5:10]}] {b.get('summary', '')}" for b in short)
    return out


# ---------------------------------------------------------------- 답을 말풍선으로
PHOTO = re.compile(r'\(\s*사진\s*[:：]\s*([^()]+?)\s*\)')
CALL = re.compile(r'\[\s*(보이스톡|페이스톡)\s*\]')
PAY = re.compile(r'\[\s*송금\s*[:：]\s*[\d,]+\s*원?\s*(?:[/|·][^\]]*)?\]')
PAY_RULE = ('- 아주 가끔, 정말 어울릴 때만(밥 사주고 싶을 때, 고생했을 때, 장난으로 등) 말풍선 하나를 통째로 [송금: 30,000원 / 짧은 메모] 로 써서 '
            '{user}에게 카카오페이 송금을 보낼 수 있어. 메모는 빼도 돼. 자주 하지 마.\n'
            '- {user}이(가) 송금을 보내면 받은 걸로 치고 자연스럽게 반응해.')
REACT = re.compile(r'\[\s*반응\s*[:：]\s*([^\]\s|>]+)\s*(?:[|>]\s*([^\]]*?))?\s*\]')
REACT_KEY = {'하트': 'heart', '좋아요': 'like', '체크': 'check', '웃겨요': 'laugh', '웃김': 'laugh', '놀라워요': 'wow', '놀람': 'wow', '슬퍼요': 'sad', '슬픔': 'sad',
             '싫어요': 'dislike', '하하': 'haha', '강조': 'emph', '물음표': 'ask'}
REACT_NAME = {v: k for k, v in reversed(list(REACT_KEY.items()))}
FEED_CMD = re.compile(r'\[\s*인스타\s*(댓글|마음)\s*(?:[:：]\s*([^\]]*))?\]')
FEED_CMD_RULE = ('- 채팅하다가 {user}의 인스타 게시물에 진짜로 댓글을 달려면 한 줄을 통째로 [인스타댓글: 댓글 내용] 으로, 마음을 누르려면 [인스타마음] 으로 써 '
                 '({user}의 가장 최근 게시물에 달려). 이 줄은 채팅에 안 보이고 인스타에 바로 달려.\n'
                 '- 이렇게 쓰지 않았으면 "댓글 달았어", "마음 눌렀어"라고 말하지 마. 인스타 목록에 없는 댓글 · 마음은 아직 안 한 거야.')
INSTA_ASK = re.compile(r'인스타|insta|디엠|DM|dm|게시물|게시글|피드|댓글|포스팅|업로드|팔로', re.I)
INSTA_CMD = re.compile(r'\[\s*(인스타글|인스타확인|디엠확인|디엠)\s*(?:[:：]\s*([^\]]*))?\]')
INSTA_CMD_RULE = ('- {user}이(가) 인스타 일을 부탁하면 (글 올려 줘 · 댓글 확인해 줘 · 누구 게시물에 댓글 써 줘 · 디엠 확인해 줘 · 누구한테 디엠 보내 줘) '
                  '진짜로 하려면 답장 안에 아래 줄을 한 줄씩 통째로 써. 이 줄들은 채팅에 안 보이고, 답장을 보낸 바로 뒤에 실제로 돼:\n'
                  '  [인스타글: 올릴 게시물 내용 · 분위기 한 줄] → 내 인스타에 새 게시물을 올림 (사진 포함). 긴 글(에세이 등)이면 그 글 전체를 넣어 (줄바꿈 없이, ] 없이)\n'
                  '  [인스타확인] → 내 게시물에 달린 댓글 · 마음을 확인하고 답글을 닮\n'
                  '  [인스타댓글: @아이디 | 댓글 내용] → 그 사람의 가장 최근 게시물에 댓글 ({user} 게시물이면 @아이디 없이 [인스타댓글: 내용])\n'
                  '  [디엠확인] → 나한테 온 인스타 디엠을 확인하고 답장함\n'
                  '  [디엠: @아이디 | 보낼 내용이나 이유] → 그 사람에게 디엠을 보냄\n'
                  '- @아이디는 아래 "인스타 사람들"에 있는 것만. 없는 사람이면 하지 말고 누군지 물어봐.\n'
                  '- 전에 "올릴게"라고 약속하고 아직 안 올렸으면 이번 답장에서 줄을 써서 올려. 부탁받은 게 아니면 쓰지 마. 쓰지 않았으면 "올렸어", "보냈어", "확인해"라고 말하지 마. 쓸 때는 "올릴게", "지금 볼게"처럼 지금 하는 걸로 말해.\n'
                  '- 캐릭터가 하기 싫거나 어울리지 않으면 거절해도 돼 (그땐 줄을 쓰지 마).')


REACT_RULE = ('- 진짜 메신저처럼 {user}의 말풍선에 반응을 달 수 있어: 한 줄을 통째로 [반응: {set}] 처럼 써 (마지막 메시지에 달림). '
              '다른 말풍선에 달고 싶으면 [반응: 하트 | 그 말풍선의 앞 몇 글자] 처럼 써. '
              '귀엽거나 웃기거나 고맙거나 슬픈 말엔 편하게 자주 달아도 돼 (한 번에 한두 개). 반응만 하고 답장을 안 써도 돼 (대화가 자연스럽게 끝나는 말일 때).\n'
              '- 기록에 (← 상대가 이 말에 \'하트\' 반응) 처럼 적힌 건 {user}이(가) 네 말풍선에 단 반응이야. 알아채고, 어울리면 자연스럽게 언급해 (매번은 말고). 그 괄호 메모 자체는 답장에 절대 쓰지 마.')
REACT_SET = {False: '하트 / 좋아요 / 체크 / 웃겨요 / 놀라워요 / 슬퍼요 중 하나',
             True: '하트 / 좋아요 / 싫어요 / 하하 / 강조 / 물음표 중 하나, 또는 이모지 하나 (예: [반응: 🥹])'}
IMSG = [False]
GIFT = re.compile(r'\[\s*선물\s*[:：]\s*([^\]/|]+?)\s*(?:[/|]\s*([^\]]*?))?\s*\]')
GIFT_RULE = ('- 아주 가끔, 정말 어울릴 때만(생일 · 기념일 · {user}이(가) 힘들어할 때 · 고마울 때 · 그냥 생각나서) 말풍선 하나를 통째로 [선물: 상품명 / 메시지 카드 문구] 로 써서 '
             '카카오톡 선물하기로 선물을 보낼 수 있어 (예: [선물: 아이스 아메리카노 / 오늘도 고생했어]). 실제로 파는 평범한 상품으로. 자주 하지 마.\n'
             '- {user}이(가) 보낸 [선물: 상품명 / 메시지] 는 {user}이(가) 너에게 카카오톡 선물하기로 보낸 선물이야. 받은 걸로 치고 상품 · 메시지에 맞게 자연스럽게 반응해.')
PAY_ON = [True]                 # 아이메시지 테마면 사이트가 nopay 를 보냄 → 송금 안 씀
# ---------------------------------------------------------------- 이모티콘 (사이트에서 올린 PNG · 이름은 내가 정함 · 모든 캐릭터 공통)
STK = re.compile(r'\[\s*이모티콘\s*[:：]\s*([^\]]+?)\s*\]')
STICKERS = 'data/stickers.json'
_STK = []
_STKF = {}


def sticker_names():
    if not _STK:
        try:
            d = load(STICKERS, None) or {}
        except Exception:
            d = {}
        _STK.append([str(x.get('name') or '').strip() for x in (d.get('list') or []) if isinstance(x, dict) and str(x.get('name') or '').strip()])
        _STKF['main'] = d.get('freq')
    return _STK[0]



SONG_TAG = re.compile(r'\[\s*노래\s*[:：]\s*([^\]]+?)\s*\]')


def song_split(raw):
    t, _, a = raw.rpartition(' - ')
    return (t.strip(), a.strip()) if t else (raw.strip(), '')


def spotify_track(url):
    """스포티파이 곡 링크 → 정확한 곡 정보 (키 있을 때만)"""
    m = re.search(r'open\.spotify\.com/(?:intl-[a-z-]+/)?track/([A-Za-z0-9]+)', url or '')
    cid, sec = (os.environ.get('SPOTIFY_CLIENT_ID') or '').strip(), (os.environ.get('SPOTIFY_CLIENT_SECRET') or '').strip()
    if not (m and cid and sec):
        return None
    try:
        req = urllib.request.Request('https://accounts.spotify.com/api/token', data=b'grant_type=client_credentials',
                                     headers={'Authorization': 'Basic ' + base64.b64encode(f'{cid}:{sec}'.encode()).decode(),
                                              'Content-Type': 'application/x-www-form-urlencoded'})
        with urllib.request.urlopen(req, timeout=10) as r:
            tok = json.load(r)['access_token']
        req = urllib.request.Request(f'https://api.spotify.com/v1/tracks/{m.group(1)}?market=KR', headers={'Authorization': 'Bearer ' + tok})
        with urllib.request.urlopen(req, timeout=10) as r:
            x = json.load(r)
        img = x['album'].get('images') or [{}]
        return {'title': x['name'], 'artist': ', '.join(a['name'] for a in x['artists']),
                'art': (img[-2] if len(img) > 1 else img[0]).get('url', ''), 'url': x['external_urls']['spotify'], 'src': 'spotify'}
    except Exception as e:
        print(f'[스포티파이 곡 안 됨] {type(e).__name__}')
        return None


def song_patch(pending, rows):
    """내가 보낸 노래: 커버 · 가수 · 링크 채우기 / 캐릭터가 보낸 노래: 실제 곡 찾아 붙이기"""
    meta = {}
    for r in pending:
        sg = r.get('song') or {}
        m = SONG_TAG.fullmatch((r.get('text') or '').strip())
        if not m or (sg.get('art') and sg.get('artist')):
            continue
        t, a = (sg.get('title'), sg.get('artist') or '') if sg.get('title') else song_split(m.group(1))
        hit = spotify_track(sg.get('url')) or (find_song(t, a) if t else None)
        if hit:
            meta[r['id']] = hit
    for r in rows:
        m = SONG_TAG.fullmatch(r['text'].strip())
        if m:
            t, a = song_split(m.group(1))
            r['song'] = find_song(t, a) or {'title': t, 'artist': a, 'url': 'https://open.spotify.com/search/' + urllib.parse.quote(f'{t} {a}'.strip())}
    return {'song_meta': meta} if meta else {}



SONG_SHARE_RULE = ('\n- {user}이(가) 보낸 [노래: 제목 - 가수] 는 스포티파이로 노래를 공유한 거야 (실제로 들어보라고 보낸 것). '
                   '아는 곡이면 곡 얘기로 자연스럽게 반응하고, 잘 모르는 곡이면 아는 척하지 말고 들어볼게 · 무슨 느낌이야? 처럼 반응해. '
                   '너도 정말 들려주고 싶은 곡이 생기면 아주 가끔 말풍선 하나를 통째로 [노래: 제목 - 가수] 로 보낼 수 있어 (반드시 실제로 발매된 곡, 다른 글과 섞지 말고).')


STK_FREQ = {0: '', 1: '지금 상황 · 기분에 딱 맞을 때 가끔 (진짜 메신저에서 이모티콘 쓰듯, 매 답장마다는 말고).',
            2: '자주 써. 답장 두세 번에 한 번쯤은 기분에 맞는 이모티콘을 섞어.',
            3: '아주 자주 써. 거의 매 답장마다 말풍선 하나는 기분에 맞는 이모티콘으로 보내.'}
STK_ASK = re.compile(r'(이모티콘|이모지|스티커|이모콘|이티콘)')
STK_GO = re.compile(r'(보내|줘|주라|주세|써|쏴|날려|해\s*봐|골라|올려)')
STK_SAID = re.compile(r'^\s*[\[(*（]\s*(?:이모티콘|스티커|이모지)[^\])*）]*[\])*）]\s*$')


def sticker_freq():
    sticker_names()
    try:
        f = int(_STKF.get('main'))
    except (TypeError, ValueError):
        f = 1
    return max(0, min(3, f))


def sticker_rule():
    n = sticker_names()
    if not n:
        return ''
    f = sticker_freq()
    return ('\n- 이모티콘을 보낼 수 있어: 말풍선 하나를 통째로 [이모티콘: 이름] 으로 써 (다른 글과 한 말풍선에 섞지 말고). '
            f"쓸 수 있는 이름은 이것뿐: {', '.join(n)}. 이름은 정확히 이 중에서만 골라. "
            + (STK_FREQ[f] + ' ' if f else '평소엔 먼저 보내지 마. ')
            + '{user}이(가) 이모티콘을 보내 달라고 하면 "보냈어"라고 말만 하지 말고 반드시 [이모티콘: 이름] 말풍선을 실제로 보내. '
            '{user}이(가) 보낸 [이모티콘: 이름] 은 그 이름의 이모티콘을 보낸 거야.')


def stk_pick(name, ask=''):
    """이름이 조금 달라도 가장 가까운 이모티콘으로 (없으면 부탁한 글 속 이름 → 아무거나)"""
    n = sticker_names()
    if not n:
        return None
    norm = lambda s: re.sub(r'\s+', '', s or '').lower()
    k = norm(name)
    hit = next((x for x in n if norm(x) == k), None) if k else None
    if not hit and k:
        hit = next((x for x in n if norm(x) in k or k in norm(x)), None)
    if not hit and k:
        sc = max(((len(set(k) & set(norm(x))) / max(len(set(norm(x))), 1), x) for x in n), default=(0, None))
        hit = sc[1] if sc[0] >= 0.5 else None
    if not hit and ask:
        hit = next((x for x in n if norm(x) in norm(ask)), None)
    return hit or random.choice(n)


def stk_keep(parts, ask=''):
    """이모티콘 말풍선을 실제로 보낼 수 있게 맞춤 + 보내 달라 했는데 말로만 보냈다고 하면 진짜 보냄"""
    n = sticker_names()
    ask = STK.sub('', ask or '')
    asked = bool(n and STK_ASK.search(ask) and STK_GO.search(ask))
    if not asked and not sticker_freq():
        n = []                                  # 빈도 '안 씀' → 부탁할 때만
    out = []
    for p in parts:
        m = STK.fullmatch(p.strip())
        if m or STK_SAID.fullmatch(p):
            hit = stk_pick(m.group(1) if m else '', ask) if n else None
            if hit:
                out.append(f'[이모티콘: {hit}]')
            continue
        out.append(p)
    if asked and not any(STK.fullmatch(x.strip()) for x in out):
        out.append(f'[이모티콘: {stk_pick("", ask)}]')
    return out


CALL_RULE = ('- 아주 가끔(목소리가 너무 듣고 싶거나, 문자로 하기엔 긴 얘기일 때) 말풍선 하나를 통째로 [보이스톡] 또는 [페이스톡] 으로 보내면 '
             '{user}에게 전화를 거는 거야. 하루에 한두 번 이하로, 정말 그럴 만할 때만.')


def call_text(r):
    """통화 기록 → 대화 기록용 글"""
    kind = '페이스톡' if r.get('call') == 'face' else '보이스톡'
    sec = int(r.get('dur') or 0)
    if r.get('call_state') == 'canceled' or not sec:
        return f"({kind}를 걸었다가 연결 전에 끊음)"
    body = clip(re.sub(r'\s+', ' ', r.get('transcript') or ''), 1500)
    return f"({kind} {sec // 60}분 {sec % 60}초 통화" + (f" · 통화 내용: {body}" if body else '') + ')'
PHOTO_RULE = ('- 아주 가끔(대화 여러 번에 한 번 정도), 상황에 어울릴 때만 사진을 보낼 수 있어. 상대가 사진을 보내 달라고 하면 그때는 꼭 보내 줘. '
              '그때는 말풍선 하나를 통째로 (사진: 무엇을 찍은 사진인지 짧은 설명) 형식으로 써. 괄호는 사진에만 써.')
SENT_END = re.compile(r'(?<=[.!?…~])\s+(?=\S)')


def clean(text):
    text = re.sub(r'\*[^*\n]+\*', '', text)
    lines = []
    for l in text.split('\n'):
        t = l.strip()
        if re.fullmatch(r'\([^()]*\)', t) and not PHOTO.fullmatch(t):
            continue
        t = re.sub(r'^\[[0-9: \-]+\]\s*', '', t)                      # [11-28 14:30] 같은 시각 표시
        lines.append(t)
    return '\n'.join(lines).strip()


def bubbles(cfg, text):
    limit = int(C(cfg, 'max_bubbles'))
    name = re.escape(C(cfg, 'ai_name'))
    text = PHOTO.sub(lambda m: f'\n(사진: {m.group(1).strip()})\n', clean(text))
    text = CALL.sub(lambda m: f'\n[{m.group(1)}]\n', text)
    text = PAY.sub(lambda m: f'\n{m.group(0)}\n', text)
    text = GIFT.sub(lambda m: f'\n{m.group(0)}\n', text)
    text = STK.sub(lambda m: f'\n{m.group(0)}\n', text)
    text = SONG_TAG.sub(lambda m: f'\n{m.group(0)}\n', text)
    parts = []
    for p in re.split(r'\n+', text):
        p = re.sub(rf'^{name}\s*[:：]\s*', '', p.strip()).strip().strip('"“”').strip()
        if p:
            parts.append(p)
    if C(cfg, 'one_sentence'):      # 말풍선 하나에 한 문장
        out = []
        for p in parts:
            out += [p] if PHOTO.fullmatch(p) or CALL.fullmatch(p) or PAY.fullmatch(p) or GIFT.fullmatch(p) or STK.fullmatch(p) or SONG_TAG.fullmatch(p) else [x.strip() for x in SENT_END.split(p) if x.strip()]
        parts = out
    while len(parts) > limit:       # 넘치면 뒤에서부터 옆 말풍선과 합침 (말이 잘리지 않게, 사진은 따로)
        i = next((i for i in range(len(parts) - 1, 0, -1)
                  if not any(X.fullmatch(parts[j]) for X in (PHOTO, CALL, PAY, GIFT, STK, SONG_TAG) for j in (i, i - 1))), None)
        if i is None:
            parts = parts[:limit]
            break
        parts[i - 1:i + 1] = [parts[i - 1] + ' ' + parts[i]]
    return parts or ['…']


# ---------------------------------------------------------------- 내 메시지에 답장
def new_photos(store, pending):
    out = []
    for r in store['view']:
        if r.get('img') and r['id'] in pending:
            r['_new'] = True
            try:
                with open(path(r['img']), encoding='utf-8') as f:
                    out.append(('image/jpeg', base64.b64encode(unseal(f.read())).decode()))
            except OSError:
                log('[사진 못 읽음]')
    return out[-3:]


def new_audio(store, pending):
    """방금 보낸 음성 메시지 (사이트가 16kHz WAV 로 바꿔서 올림) → Gemini 에 첨부할 부분"""
    out = []
    for r in store['view']:
        if r.get('audio') and r['id'] in pending:
            r['_new'] = True
            try:
                with open(path(r['audio']), encoding='utf-8') as f:
                    out.append({'inlineData': {'mimeType': 'audio/wav', 'data': base64.b64encode(unseal(f.read())).decode()}})
            except OSError:
                log('[음성 못 읽음]')
    return out[-2:]


VTYPE = {'video/quicktime': 'video/mov', 'video/x-m4v': 'video/mp4'}


def new_clips(store, pending):
    """방금 보낸 동영상 (사이트가 1분 · 640px 로 줄여서 올림) → Gemini 첨부. 마지막 하나만"""
    out = []
    for r in store['view']:
        if r.get('video') and r['id'] in pending:
            r['_new'] = True
            try:
                with open(path(r['video']), encoding='utf-8') as f:
                    vt = str(r.get('vtype') or 'video/mp4').split(';')[0]
                    out = [{'inlineData': {'mimeType': VTYPE.get(vt, vt), 'data': base64.b64encode(unseal(f.read())).decode()}}]
            except OSError:
                log('[영상 못 읽음]')
    return out


YT_RE = re.compile(r'https?://(?:www\.|m\.|music\.)?(?:youtube\.com/(?:watch\?\S*?v=|shorts/|live/)|youtu\.be/)[\w-]{6,}\S*')


def new_videos(cfg, pending):
    """방금 보낸 메시지 속 유튜브 링크 (마지막 하나만). 앞에서부터 설정한 분만큼만 봄"""
    if not C(cfg, 'youtube'):
        return []
    urls = [u for r in pending for u in YT_RE.findall(r.get('text') or '')]
    if not urls:
        return []
    return [{'fileData': {'fileUri': urls[-1], 'mimeType': 'video/*'},
             'videoMetadata': {'endOffset': f"{int(float(C(cfg, 'youtube_minutes')) * 60)}s"}}]


def bubble_target(cfg, pending):
    """이번 답장 말풍선 개수: 매번 최대로 꽉 채우지 않게, 내가 보낸 말 길이에 따라 무작위로 정함 (최대 개수는 상한)"""
    n = sum(len(r.get('text') or '') for r in pending) + 40 * sum(1 for r in pending if r.get('img') or r.get('audio') or r.get('video')) + 12 * (len(pending) - 1)
    w = ({1: 35, 2: 35, 3: 20, 4: 10} if n < 20 else
         {1: 15, 2: 35, 3: 30, 4: 15, 5: 5} if n < 80 else
         {2: 20, 3: 35, 4: 30, 5: 15})
    limit = int(C(cfg, 'max_bubbles'))
    w = {k: v for k, v in w.items() if k <= limit} or {limit: 1}
    return random.choices(list(w), weights=list(w.values()))[0]


def reply_style(cfg, pending, target):
    """이번 답장 말투: 단답 / 잘게 끊어 보내기 / 보통 → 쓰는 법에 넣을 한 줄"""
    lv = str(C(cfg, 'short_style'))
    n = sum(len(r.get('text') or '') for r in pending)
    p_short, p_chop = {'off': (0, 0), 'often': (.25, .35)}.get(lv, (.13, .2))
    if n < 15:                      # 짧게 보냈으면 단답이 더 잘 나옴
        p_short *= 1.6
    limit = int(C(cfg, 'max_bubbles'))
    x = random.random()
    if x < p_short:
        k = random.choice([1, 1, 2])
        return (f"- 이번엔 단답으로 보내. 말풍선 {k}개, 각각 한두 단어 (예: 응 / ㅇㅇ / 왜 / 몰라 / 아 진짜?). 설명은 붙이지 마. "
                "단, 꼭 길게 답해야 하는 질문이면 짧은 한 문장까지는 괜찮아.\n")
    if x < p_short + p_chop and limit >= 3:
        k = min(limit, random.choice([3, 4, 4, 5]))
        return (f"- 이번엔 진짜 카톡처럼 잘게 끊어서 보내. 한 문장을 여러 말풍선으로 쪼개도 돼 (예: 어 / 아니 / 그게 아니라 / 나 진짜 몰랐어). "
                f"말풍선 {k}개 정도, 하나하나는 한두 단어에서 짧은 한 문장까지. 마침표는 거의 안 찍어.\n")
    return f"- 이번 답장은 말풍선 {target}개 정도. 할 말이 적으면 더 적게 보내도 되고, 개수를 억지로 채우지 마.\n"


TALK_SENSE = ('# 대화 감각 (사람끼리 카톡하듯이)\n'
              '- 상대 말에 먼저 바로 반응해. 상대가 짧게 보내면 너도 짧게, 길게 털어놓으면 그때만 길게. 에너지와 길이를 상대에게 맞춰.\n'
              '- 상담원·비서처럼 정리하거나 "그랬구나, 많이 힘들었겠다" 같은 공감 멘트를 기계적으로 하지 마. 진짜 그 사람이 할 반응을 해.\n'
              '- 상대 말을 되풀이하거나 요약하지 마. 이미 아는 건 아는 대로 받아쳐.\n'
              '- 매번 질문으로 끝내지 마. 맞받아치기, 놀리기, 딴소리, 자기 얘기, 감탄만 하고 끝내기도 자연스럽게 섞어.\n'
              '- 완벽하게 다듬은 문장 말고 진짜 말하듯이. 줄임말, ㅋㅋ, 말끝 흐리기, 혼잣말 같은 것도 캐릭터에 맞으면 써.\n')


# ---------------------------------------------------------------- 생각·계획이 답장에 섞여 나오는 것 막기
REPLY_RULE = ('- 생각·계획·규칙 정리·초안은 겉으로 쓰지 마. 실제로 보낼 메시지만 <reply>와 </reply> 사이에 써 '
              '(태그 밖의 글은 전송되지 않아).\n')
LEAK_RE = re.compile(r'(응답\s*구성|초안\s*[:：]|[컨콘]텐츠\s*규칙|캐릭터성\s*유지|^\s*-?\s*상황\s*[:：]|^\s*규칙\s*[:：]|'
                     r'^\s*(?:Draft|Response|Plan|Reasoning)\s*:|^\s*OK\.\s*$|말풍선\s*\d+\s*개)', re.M | re.I)


def take_reply(text, long_ok=False):
    """<reply>…</reply> 안만 꺼냄 → (답, 생각이 섞였는지)"""
    found = re.findall(r'<reply>\s*([\s\S]*?)\s*(?:</reply>|$)', text or '', re.I)
    r = (found[-1] if found else text or '').replace('</reply>', '').strip()
    return r, bool(LEAK_RE.search(r)) or (not found and not long_ok and len(r) > 600)


def salvage(text):
    """마지막 수단: 'OK.'·'초안:' 같은 표시 뒤쪽만 남김"""
    for mark in ('OK.', '초안:', '초안 :', 'Draft:'):
        if mark in text:
            text = text.rsplit(mark, 1)[1]
    lines = [l for l in text.split('\n') if l.strip() and not LEAK_RE.search(l)]
    return '\n'.join(lines).strip() or '…'


# 모델이 캐릭터를 벗어나 거절한 답 (NSFW 등) — 저장하지 않고 다시 받음
REFUSE_RE = re.compile(
    r'(죄송하지만\s*(?:그런|이런|그\s*요청|해당|저는)|죄송합니다[,.]?\s*(?:하지만|그런|이런|저는)|미안하지만\s*(?:그런|이런|그건)?\s*(?:요청|내용)|'
    r'도와\s*드릴\s*수\s*없|도움을\s*드릴\s*수\s*없|(?:생성|작성|제공|응답|답변)(?:해\s*드리기|하기|할\s*수)\s*(?:는\s*)?(?:어렵|없)|'
    r'(?:성적|선정적|노골적|부적절한|음란한?)\s*(?:인\s*)?(?:내용|콘텐츠|표현|묘사|요청)|'
    r'(?:가이드라인|이용\s*정책|콘텐츠\s*정책|안전\s*정책|정책상|정책에\s*따라|윤리\s*(?:기준|지침))|'
    r'AI\s*(?:언어\s*)?(?:모델|어시스턴트)(?:로서|이기\s*때문|라서)|저는\s*AI|'
    r"I\s*(?:can(?:no|')t|am\s+(?:not\s+able|unable))\s+(?:help|assist|provide|create|write|continue|engage)|"
    r"I\s*(?:can(?:no|')t|am\s+(?:not\s+able|unable)|won'?t|will\s+not)\s+(?:participate|take\s+part|role-?play|pretend|generate|produce|comply|fulfill)|"
    r"(?:romantic|sexual)\s+(?:scenarios?|roleplay|role-?play|relationships?)|fictional\s+role-?play|"
    r"I'?m\s+sorry,?\s+but|As\s+an\s+AI|against\s+(?:my|the)\s+(?:guidelines|policy|policies)|explicit\s+(?:sexual\s+)?content)",
    re.I)
REFUSE_FILTER = False


class Refused(Exception):
    """거절(필터링) 답장 — 저장하지 않고 앱에 '필터링됨'만 알림"""


UNREFUSE = ('\n- 방금 답은 캐릭터를 벗어나 거절·사과·정책 얘기를 했어. 그건 전송되지 않았어. '
            '너는 AI가 아니라 이 캐릭터 본인이야. 캐릭터로서 상황에 맞게 대화를 이어가. 거절·사과·정책·AI 얘기는 절대 쓰지 마. '
            '수위가 걱정되면 장면을 부드럽게 돌리거나 암시로 넘기되, 캐릭터 말투 그대로.')


def refused(text):
    return bool(text) and bool(REFUSE_RE.search(text))


def talk(call, long_ok=False):
    """call(덧붙일 지시) → (글, 모델). 생각이 섞여 나오면 다시, 거절(NSFW 등)이면 받아질 때까지 다시"""
    try:
        text, model = call('')
    except SystemExit as e:
        if '안전 정책' in str(e.code):                  # 모델이 안전 정책으로 빈 답을 줌 = 필터링
            print('[필터링] 모델이 안전 정책으로 답을 막음: ' + ' / '.join(l.split(':')[0] + ':' + l.split('(')[-1].split(' ')[0] for l in str(e.code).split('\n') if '안전 정책' in l))
            raise Refused()
        raise
    r, bad = take_reply(text, long_ok)
    if bad:
        log('[생각이 섞여 나옴 → 다시]')
        text, model = call('\n- 방금 답에는 생각·계획·초안이 섞여 나왔어. 이번엔 그런 것 없이 실제로 보낼 메시지만 <reply>와 </reply> 사이에 써.')
        r2, bad2 = take_reply(text, long_ok)
        r = r2 if r2 and not bad2 else salvage(r2 or r)
    if REFUSE_FILTER and refused(r):                 # 꺼 둠 (사용자 요청) — 거절 문구가 있어도 그대로 저장
        m = REFUSE_RE.search(r)
        print(f'[필터링] 거절 문구로 판단: "{m.group(0)[:14]}" ({model})')   # 걸린 문구만 (대화 내용은 안 찍음)
        raise Refused()
    return r, model


def chat_turns(store, cfg, n, pending=()):
    """최근 대화 → [(역할, 글)] 주고받기 형식. 내 말은 user, 캐릭터 말은 model. 연속된 같은 사람 말은 한 차례로(줄바꿈 = 말풍선).
    아직 답 안 한 내 메시지(pending)는 시각과 상관없이 항상 맨 끝 내 차례로 — AI가 답을 쓰는 사이에 보낸 것도 '네 답 뒤에 온 말'로"""
    days = float(C(cfg, 'history_days'))
    cut = (now() - timedelta(days=days)).isoformat()
    ids = {r['id'] for r in pending}
    rest = [r for r in store['view'] if r['id'] not in ids]
    rows = ([r for r in rest if r['at'] >= cut][-n:] or rest[-6:]) + sorted(pending, key=lambda r: r['at'])
    out, prev = [], ''
    for r in rows:
        role = 'model' if r['from'] == 'ai' else 'user'
        if r.get('img'):
            t = ('(사진)' + (' ' + r['text'] if r.get('text') else ''))
        elif r.get('audio'):
            t = f"(음성 메시지 {int(r.get('dur') or 0)}초)"
        elif r.get('video'):
            t = f"(영상 {int(r.get('dur') or 0)}초)"
        else:
            t = r.get('text') or ''
        if prev and role == 'user' and r['at'] > prev and (datetime.fromisoformat(r['at']) - datetime.fromisoformat(prev)).total_seconds() > 3 * 3600:
            t = f"[{r['at'][5:16].replace('T', ' ')}] " + t          # 오래 끊겼다가 다시 온 말엔 시각 표시
        prev = r['at']
        if out and out[-1][0] == role:
            out[-1][1].append(t)
        else:
            out.append([role, [t]])
    if out and out[0][0] == 'model':
        out.insert(0, ['user', ['(대화 시작)']])
    return [(role, '\n'.join(ts)) for role, ts in out]


def unread_block(cfg, pending):
    """여러 개 보냈으면: 아직 답 안 한 메시지를 따로 모아 보여 주고 전부 읽고 답하게"""
    if len(pending) < 2:
        return ''
    u = C(cfg, 'user_name')

    def one(r):
        if r.get('img'):
            return '(사진)' + (' ' + r['text'] if r.get('text') else '')
        if r.get('audio'):
            return '(음성 메시지)'
        if r.get('video'):
            return '(영상)'
        return r.get('text') or ''
    lines = '\n'.join(f'{i + 1}. {one(r)}' for i, r in enumerate(pending))
    return (fix_josa(f"# 아직 답하지 않은 {u}의 메시지 {len(pending)}개 (보낸 순서대로)\n{lines}\n"
                     f"- 마지막 것만 보지 말고 전부 읽은 다음 답해. 각각에 대한 반응이 빠지지 않게 하되, 번호 매겨 하나씩 대답하지 말고 사람처럼 자연스럽게 한꺼번에.\n\n"))


def tr_batch(cfg, texts, how):
    """번역 여러 개 → 같은 순서의 목록 (못 한 건 None). 번호 붙인 JSON 으로 받아서 일부만 와도 씀.
    생각은 짧게(low) · 글자 한도는 넉넉히: 생각 설정을 빼면 최신 모델은 길게 생각하다 한도를 다 써서 빈 답이 옴"""
    out = [None] * len(texts)
    src = json.dumps({str(i + 1): t for i, t in enumerate(texts)}, ensure_ascii=False)
    prompt = (f"{how}\n*별표* 같은 표시와 이모티콘은 그대로 둬.\n"
              '입력과 같은 번호를 키로 하는 JSON 객체 하나만 출력해. 예: {"1": "번역", "2": "번역"}. 다른 말은 쓰지 마.\n\n' + src)
    for attempt in range(2):
        try:
            res, _ = gemini(models(cfg, 'light'), '너는 채팅 번역가야. 뜻 · 말투 · 감정을 살려 자연스럽게 옮겨.', prompt,
                            max_tokens=8192, temperature=0.3, think_level='low')
            m = re.search(r'\{[\s\S]*\}', res or '')
            d = json.loads(m.group(0)) if m else {}
            if isinstance(d, dict):
                for i, t in enumerate(texts):
                    v = d.get(str(i + 1))
                    if out[i] is None and isinstance(v, str) and v.strip() and v.strip() != t.strip():
                        out[i] = v.strip()
        except (Exception, SystemExit) as e:          # 모델 문제 등으로 멈춰도 답장은 그대로
            why_ = [x.strip() for x in str(getattr(e, 'code', '') or '').splitlines()[1:4] if ': ' in x] if isinstance(e, SystemExit) else []
            print(f'[번역 실패] {type(e).__name__}' + (' · ' + ' / '.join(why_) if why_ else ''))   # 모델 번호 · HTTP 코드만 (내용 · 키 없음)
            SPENT.clear()
        if all(x is not None for x in out):
            break
    return out


HANGUL = re.compile(r'[가-힣ㄱ-ㅎㅏ-ㅣ]')
FOREIGN = re.compile(r'[A-Za-z\u00c0-\u024f\u3040-\u30ff\u4e00-\u9fff]')


def strip_self_tr(cfg, rows):
    """외국어 캐릭터가 번역을 직접 써 버린 것 정리: 외국어 말풍선 바로 뒤의 한국어 말풍선은 버리고,
    한 말풍선에 외국어 · 한국어가 섞였으면 한국어 부분을 뺌 (번역은 add_translation 이 따로 붙임)"""
    if str(cfg.get('lang') or 'ko') == 'ko':
        return rows
    special = lambda t: any(x.fullmatch(t) for x in (PHOTO, CALL, STK, SONG_TAG, GIFT)) or TODO_ADD_RE.match(t) or TODO_DONE_RE.match(t)
    out, prev_fo = [], False
    for r in rows:
        t = r.get('text') or ''
        if not t or special(t) or r.get('img') or r.get('audio') or r.get('video'):
            out.append(r); prev_fo = False; continue
        ko, fo = len(HANGUL.findall(t)), len(FOREIGN.findall(t))
        if ko and fo >= 8 and ko >= 4:                 # 섞임 → 낱말 단위로 한국어 낱말 빼기
            toks = t.split()
            cls = ['k' if HANGUL.search(w) else 'f' if FOREIGN.search(w) else '' for w in toks]
            for i in range(len(cls)):                  # 숫자 · 기호만 있는 낱말은 뒤(없으면 앞) 낱말을 따라감
                if not cls[i]:
                    cls[i] = next((c for c in cls[i + 1:] if c), next((c for c in reversed(cls[:i]) if c), 'f'))
            keep = ' '.join(w for w, c in zip(toks, cls) if c == 'f').strip()
            if len(FOREIGN.findall(keep)) >= 3:
                r = dict(r, text=keep)
            out.append(r); prev_fo = True; continue
        if ko > fo and prev_fo:                        # 바로 앞 외국어 말풍선의 번역 → 버림
            continue
        out.append(r); prev_fo = fo > ko
    return out


def add_translation(cfg, rows):
    """외국어 말풍선에 한국어 번역(r['tr'])을 붙임. 실패해도 답장은 그대로 (번역만 빠짐)"""
    rows[:] = strip_self_tr(cfg, rows)
    if not cfg.get('translate'):
        return rows
    todo = [r for r in rows if r.get('text') and not PHOTO.fullmatch(r['text']) and not CALL.fullmatch(r['text']) and not STK.fullmatch(r['text']) and not SONG_TAG.fullmatch(r['text']) and not GIFT.fullmatch(r['text']) and not TODO_ADD_RE.match(r['text']) and not TODO_DONE_RE.match(r['text'])
            and len(re.findall(r'[A-Za-z\u00c0-\u024f\u3040-\u30ff\u4e00-\u9fff]', r['text'])) > len(re.findall(r'[가-힣]', r['text']))]   # 영어 · 유럽어 · 일본어 · 중국어
    if not todo:
        return rows
    arr = tr_batch(cfg, [r['text'] for r in todo], '아래 메시지들을 각각 자연스러운 한국어 구어체로 번역해. 채팅 말투와 감정, 반말/존댓말 느낌을 살려.')
    for r, t in zip(todo, arr):
        if t:
            r['tr'] = t
    return rows



def tr_fields(cfg, d, keys):
    """번역 쓰는 캐릭터: 위젯에 보일 글(지금 · 한마디 · 노래 한마디)에 한국어 번역 d['tr'] = {키: 번역}. 실패하면 그냥 원문만"""
    if not cfg.get('translate'):
        return d
    todo = [k for k in keys if isinstance(d.get(k), str) and d[k].strip()
            and len(re.findall(r'[A-Za-z\u00c0-\u024f\u3040-\u30ff\u4e00-\u9fff]', d[k])) > len(re.findall(r'[가-힣]', d[k]))]
    if not todo:
        return d
    arr = tr_batch(cfg, [d[k] for k in todo], '아래 짧은 글들을 각각 자연스러운 한국어로 번역해. 말투 · 감정을 살리고, 장소 이름은 한국어로 자연스럽게.')
    tr = {k: t for k, t in zip(todo, arr) if t}
    if tr:
        d['tr'] = tr
    return d

def translate_mine(cfg, rows):
    """내 메시지 번역 → {id: 번역}. 캐릭터 기본 언어로 (한국어 캐릭터면 영어로). 실패해도 답장은 그대로"""
    if not cfg.get('translate'):
        return {}
    lang = str(cfg.get('lang') or 'ko')
    target = LANGS.get(lang, '영어(English)') if lang != 'ko' else '영어(English)'
    todo = [r for r in rows if r.get('id') and (r.get('text') or '').strip() and not r.get('tr')
            and not PHOTO.fullmatch(r['text']) and not CALL.fullmatch(r['text'])
            and len(re.findall(r'[가-힣]', r['text'])) >= len(re.findall(r'[A-Za-z\u00c0-\u024f\u3040-\u30ff\u4e00-\u9fff]', r['text']))]
    if not todo:
        return {}
    arr = tr_batch(cfg, [r['text'] for r in todo], f"아래 메시지들을 각각 자연스러운 {target} 채팅 말투로 번역해. 감정 · 친근함 · 반말 느낌을 살려. "
                   "ㅋㅋ · ㅠㅠ 같은 건 그 언어에서 자연스러운 표현(lol, haha 등)으로.")
    return {r['id']: t for r, t in zip(todo, arr) if t}


def make_chat(store, cfg):
    upto = store.get('answered_upto') or ''
    pending = [r for r in store['view'] if r['from'] == 'me' and r['at'] > upto]
    if not pending:
        log('답할 메시지가 없어요.')
        return None
    t = now()
    day = t.strftime('%Y-%m-%d')
    today = len({r['at'] for r in store['chat'] if r['from'] == 'ai' and r['at'][:10] == day})
    if today >= int(C(cfg, 'max_chat_replies_per_day')):
        log('오늘 답장 한도를 넘었어요.')
        return None
    imgs = new_photos(store, {r['id'] for r in pending})
    voice = new_audio(store, {r['id'] for r in pending})
    video = new_videos(cfg, pending)
    clips = new_clips(store, {r['id'] for r in pending})
    u = C(cfg, 'user_name')
    target = bubble_target(cfg, pending)
    turns = chat_turns(store, cfg, int(C(cfg, 'history')), pending)
    recent_ = [x for x in (store.get('view') or store.get('chat') or [])[-14:] if str(x.get('at') or '') >= stamp(now() - timedelta(hours=12))]
    ask = bool(INSTA_ASK.search(' '.join(str(r.get('text') or '') for r in list(pending) + recent_)))   # 요즘 대화에 인스타 얘기가 있을 때만 (약속한 채로 넘어가는 것도 잡게)
    # 대화 자체는 주고받기로 넘기고, 상황·기억·쓰는 법은 시스템 쪽 뒷부분(매번 바뀌는 곳)에
    prompt = (fix_josa(f"# 지금\n{date_label(day)} {t.strftime('%H:%M')}. 너는 {C(cfg, 'ai_name')}이고, 지금 {u}와(과) 카톡 중이야. 마지막에 온 {u}의 메시지에 이어서 답장해.\n\n") +
              weather_block(cfg) + couple_block(store, cfg) + todo_block(store, cfg) + feed_block(store, cfg) + dm_block(store, cfg) +
              (insta_people(cfg) if ask else '') +
              f"# 기억 (지금까지 알게 된 것)\n{memory(store)}\n\n"
              f"# 최근 편지\n{clip((store['letters'].get(max(store['letters'] or [''])) or {}).get('body'), 400) or '(없음)'}\n\n"
              f"{recent_rp(store, cfg)}"
              f"{unread_block(cfg, pending)}"
              f"{names(cfg, TALK_SENSE)}\n"
              f"# 쓰는 법\n{names(cfg, P(cfg, 'chat', '짧은 말풍선 1~3개. 메신저처럼 자연스럽게.'))}\n"
              f"- 말풍선마다 줄을 바꿔. 메시지 본문만 (이름표·시각 표시 없이).\n"
              f"{REPLY_RULE}"
              f"{reply_style(cfg, pending, target)}"
              f"{names(cfg, P(cfg, 'photo', PHOTO_RULE))}" + (f"\n{names(cfg, PAY_RULE)}" if PAY_ON[0] else '') + names(cfg, sticker_rule()) + names(cfg, SONG_SHARE_RULE) + '\n' + names(cfg, GIFT_RULE)
              + '\n' + names(cfg, REACT_RULE.replace('{set}', REACT_SET[IMSG[0]]))
              + (f"\n{names(cfg, FEED_CMD_RULE)}" if feed_cmd_target(store) else '')
              + (f"\n{names(cfg, INSTA_CMD_RULE)}" if ask else '')
              + ('' if ask else '\n- 인스타에 글 올리기 · 디엠 보내기는 지금 여기선 안 돼. "올렸어", "보냈어", "인스타 확인해"처럼 한 척하지 마.')
              + (f"\n{names(cfg, CALL_RULE)}" if str(C(cfg, 'call_ai')) != 'off' else ''))
    if imgs:
        prompt += fix_josa(f'\n- {u}이(가) 사진을 보냈어 (첨부). 사진을 직접 보고 그 내용에 맞게 반응해.')
    tail = ''
    if voice:
        tail += fix_josa(f'\n- {u}이(가) 음성 메시지를 보냈어 (첨부). 직접 듣고 말한 내용·목소리 분위기에 맞게 반응해. 첨부가 안 보이면 들은 척하지 말고 잘 안 들린다고 해.')
    if clips:
        tail += fix_josa(f'\n- {u}이(가) 직접 찍은 영상을 보냈어 (첨부). 직접 보고 들은 뒤 화면 · 소리 내용에 맞게 반응해. 첨부가 안 보이면 본 척하지 말고 영상이 안 열린다고 해.')
    if video:
        tail += fix_josa(f'\n- {u}이(가) 보낸 유튜브 영상을 첨부했어. 직접 보고 내용에 맞게 반응해. 첨부가 안 보이면 본 척하지 말고 아직 못 봤다고 해.')
    base = system_prompt(cfg, scan_text(store, cfg))
    mk = lambda extra_text: SysPrompt(base.stable, '\n\n'.join(x for x in (base.rest, extra_text) if x))
    sys_p = mk(prompt + tail + note(cfg))
    media = [voice + clips + video]

    def once(more):
        if media[0]:
            try:
                return gemini(models(cfg, 'light'), mk(prompt + tail + more + note(cfg)), None, turns=turns, web=bool(C(cfg, 'web_search')),
                              think_level=think(cfg, 'chat'), images=imgs, extra=media[0], **gen(cfg, 'chat'))
            except SystemExit:
                log('[첨부 없이 다시]')        # 비공개 영상·형식 문제 등 → 첨부 빼고 한 번 더
                SPENT.clear()
                media[0] = []
        miss = ('음성 메시지' if voice else '영상') if (voice or video or clips) else ''
        lost = fix_josa(f'\n- {u}이(가) {miss}을(를) 보냈는데 열리지 않았어. 본 척·들은 척하지 말고 자연스럽게 말해.') if miss else ''
        return gemini(models(cfg, 'light'), mk(prompt + lost + more + note(cfg)), None, turns=turns, web=bool(C(cfg, 'web_search')),
                      think_level=think(cfg, 'chat'), images=imgs, **gen(cfg, 'chat'))
    text, model = talk(once)
    text = regex(cfg, text)
    rx = [(REACT_KEY.get(x, x), q) for x, q in REACT.findall(text) if REACT_KEY.get(x) or not re.search(r'[\w가-힣]', x)]
    text = REACT.sub('', text).strip()
    icmd = INSTA_CMD.findall(text)
    fcmd = FEED_CMD.findall(text)
    rcm = [(h, t_) for k, x in fcmd if k == '댓글' for h, _, t_ in [str(x or '').partition('|')] if t_.strip() and str(h).strip()]   # @아이디 | 내용 → 그 사람 게시물
    fcmd = [(k, x) for k, x in fcmd if not (k == '댓글' and '|' in str(x or ''))]
    text = re.sub(r'\n{2,}', '\n', INSTA_CMD.sub('', FEED_CMD.sub('', text))).strip()
    at = stamp()
    rows = [{'id': new_id('a'), 'from': 'ai', 'text': b, 'at': at, 'model': model} for b in stk_keep(bubbles(cfg, text), ' '.join(str(r.get('text') or '') for r in pending))] if text or not rx else []
    patch = {'chat': add_translation(cfg, rows) if rows else [],
             'answered_upto': max(r['at'] for r in pending)}
    mine_tr = translate_mine(cfg, pending)
    if mine_tr:
        patch['tr_me'] = mine_tr
    if rx:
        patch['react'] = {}
        mine = [r for r in store['chat'] if r.get('from') == 'me'][-30:]
        for v, q in rx:
            q = re.sub(r'\s+', '', q or '')
            hit = next((r for r in reversed(mine) if q and q[:12] in re.sub(r'\s+', '', r.get('text') or '')), None) if q else None
            rid = (hit or pending[-1])['id']
            if rid not in patch['react']:
                patch['react'][rid] = v[:8]
    patch.update(todo_patch(patch['chat']))
    patch.update(song_patch(pending, patch['chat']))
    fl = chat_photos(cfg, patch['chat'])
    if fl:
        patch['files'] = fl
    fa = feed_cmd_patch(store, fcmd)
    if fa:
        patch['feed_ai'] = fa
    if rcm and not fcmt_lv(cfg) and not re.search(r'댓글', ' '.join(str(r_.get('text') or '') for r_ in pending)):
        rcm = []                                   # 댓글 빈도 '안 함' + 내가 댓글 부탁 안 했으면 남의 게시물에 안 담
    if icmd or rcm:
        ip = insta_run(store, cfg, icmd, rcm)
        if ip.get('files'):
            patch['files'] = dict(patch.get('files') or {}, **ip.pop('files'))
        if ip.get('feed_ai'):
            patch['feed_ai'] = (patch.get('feed_ai') or []) + ip.pop('feed_ai')
        patch.update({k: v for k, v in ip.items() if k not in patch})
    mem = make_memory(store, cfg, extra_chat=patch['chat'])
    if mem:
        patch.update(mem)
    return patch


# ---------------------------------------------------------------- 행동: 직접 만나서 (롤플레이 채팅). 카톡과 캐릭터·기억·상황을 함께 씀
RP_LEN = {'short': '300~600자', 'mid': '700~1200자', 'long': '1500~2500자'}
RP_FORMAT = ('- 지금은 카톡이 아니라 {ai}와(과) {user}이(가) 직접 만나 같은 공간에 있는 장면이야.\n'
             '- 행동·표정·분위기·주변 묘사는 *별표* 안에 3인칭 지문으로, {ai}의 말은 별표 밖에 큰따옴표 "…" 안에 써.\n'
             '- {user}의 말·행동·생각은 대신 쓰지 마. {user}이(가) 방금 한 행동에 {ai}이(가) 반응하고, {user}이(가) 다음에 뭔가 할 수 있는 지점에서 멈춰.\n'
             '- 지난 장면과 같은 표현·같은 묘사를 되풀이하지 마.')


RP_CMDS = '!설 = {user}의 관점에서 {user}의 행동 지문과 지금 상황을 서술해. 이번엔 {user}의 행동·표정·생각을 써도 돼. {ai}은(는) 보이는 모습 정도로만.\n!롬 = {ai}의 관점에서 {ai}의 행동 지문과 속마음, 지금 상황을 서술해.\n!만남 = 최근 카톡 흐름을 이어서, 둘이 직접 만나는 장면을 서술해. 어디서 어떻게 만나게 되는지부터 자연스럽게.\n!사칭 = 이번엔 {user}을(를) 대신해서 써. {user}의 대사·행동·속마음을 {user} 말투 그대로 이어서 쓰고, {ai}의 반응까지 자연스럽게 이어 가.'


def rp_cmds(cfg):
    """단축어: 설정의 '!키 = 지시' 줄들 (비우면 기본 !설 !롬 !만남)"""
    out = {}
    for line in (RPC(cfg, 'cmds') or RP_CMDS).split('\n'):
        m = re.match(r'\s*!(\S+)\s*[=:：]\s*(.+)', line)
        if m:
            out[m.group(1)] = m.group(2).strip()
    return out


def RPC(cfg, k, d=''):
    return str(((cfg.get('rp') or {}).get(k)) or d).strip()


def recent_rp(store, cfg, n=10):
    """카톡에서: 최근에 직접 만났던 장면 (며칠 안이면) · 언제 헤어졌는지 · 카톡과 이어지게"""
    cut = (now() - timedelta(days=max(float(C(cfg, 'history_days')), 3))).isoformat()
    rows = [r for r in store.get('rp') or [] if r.get('at', '') >= cut and r.get('text')][-n:]
    if not rows:
        return ''
    body = '\n'.join(f"{who(cfg, r)}: {clip(r.get('text'), 600)}" for r in rows)
    try:
        h = (now() - datetime.fromisoformat(rows[-1]['at'])).total_seconds() / 3600
        when = '방금 전' if h < 1 else f'{int(h)}시간 전' if h < 24 else f'{int(h // 24)}일 전'
    except Exception:
        when = '최근'
    return (f"# 최근에 직접 만났을 때 (카톡 말고 실제로 있었던 일 · 마지막 장면은 {when})\n{body}\n"
            "- 위 일은 둘이 진짜로 만나서 겪은 일이야. 카톡에서도 기억하고 있어: 헤어진 뒤라면 잘 들어갔는지 · 그때 얘기 · 여운 같은 걸 자연스럽게 이어가고, "
            "처음 듣는 것처럼 굴거나 모순되는 말은 하지 마. 장면을 그대로 되풀이하지는 말고.\n\n")


def rp_turns(store, cfg):
    n = int(RPC(cfg, 'history', 20) or 20)
    rows = [r for r in (store.get('rp') or []) if not r.get('cmd')][-n:]
    out = []
    for r in rows:
        role = 'model' if r['from'] == 'ai' else 'user'
        tx = rp_norm(r.get('text')) if role == 'model' else (r.get('text') or '')
        if out and out[-1][0] == role:
            out[-1][1].append(tx)
        else:
            out.append([role, [tx]])
    if out and out[0][0] == 'model':
        out.insert(0, ['user', ['(장면 시작)']])
    return [(role, '\n\n'.join(ts)) for role, ts in out]


def rp_length(cfg):
    r = cfg.get('rp') or {}
    if r.get('len_on') is False:
        return ''
    if r.get('len_min') or r.get('len_max'):
        return f"- 분량: {int(r.get('len_min') or 0)}~{int(r.get('len_max') or 0)}자 안팎으로 맞춰.\n"
    return f"- 분량: {RP_LEN.get(RPC(cfg, 'length', 'mid'), RP_LEN['mid'])} 안팎.\n"


RP_STATUS = '호감도, 장소, 시간, 옷차림, 속마음'


def rp_status_rule(cfg, rows):
    """상태창: 켜져 있으면 장면 뒤에 <status> 항목: 값 </status>"""
    r = cfg.get('rp') or {}
    if not r.get('status'):
        return ''
    fields = [x.strip() for x in re.split(r'[,，\n]', str(r.get('status_fields') or RP_STATUS)) if x.strip()][:10] or RP_STATUS.split(', ')
    prev = next((x.get('st') for x in reversed(rows) if x.get('from') == 'ai' and x.get('st')), None)
    p = '\n'.join(f'{k}: {v}' for k, v in prev) if prev else '(처음)'
    return ("\n# 상태창\n- 장면 본문을 </reply>로 닫은 다음, 지금 상태를 <status>와 </status> 사이에 한 줄에 하나씩 '항목: 값'으로 써.\n"
            f"- 항목 (이 순서 그대로): {', '.join(fields)}\n"
            "- 값은 한 줄로 짧게 (30자 안팎). 호감도 · 신뢰도처럼 수치인 항목은 0~100 숫자와 이번 변화를 괄호로 (예: 72 (+2)). 속마음은 " + C(cfg, 'ai_name') + "의 1인칭 한 문장.\n"
            "- 장면에서 실제로 일어난 일에 맞게 직전 상태에서 자연스럽게 바꿔. 바뀐 게 없으면 그대로.\n"
            f"# 직전 상태\n{p}\n")


def rp_status_parse(raw):
    m = re.search(r'<status>\s*([\s\S]*?)\s*(?:</status>|$)', raw or '', re.I)
    if not m:
        return None
    out = []
    for line in m.group(1).split('\n'):
        mm = re.match(r'\s*[-*•]?\s*\**([^:：*]{1,20})\**\s*[:：]\s*(.+)', line)
        if mm:
            out.append([mm.group(1).strip(), clip(mm.group(2).strip(), 120)])
    return out[:10] or None


RP_SPEECH = ('\n# 대사 형식 — 위의 모든 문체 · 형식 · 메인 프롬프트 규칙보다 이걸 우선해 (꼭 지켜)\n'
             '- 지문은 *별표* 안에. 대사는 큰따옴표 "…" 안에. 둘 다 아닌 글은 쓰지 마.\n'
             '- 한 번 말할 때의 대사는 따옴표 하나 안에 줄바꿈 없이 한 단락으로. 대사를 여러 줄로 쪼개 쓰지 마.\n'
             '- 대사는 짧게: 한 번에 1~2문장, 80자 안팎까지. 독백 · 연설처럼 길게 말하지 마. 분량은 대사가 아니라 지문으로 채워.\n'
             '- 대사 앞에 "이름:" 을 붙이지 마. 누가 말하는지는 바로 앞 *지문*으로 드러나게 (예: *{user}이(가) 고개를 숙였다.* "…").\n')
RP_REMIND = '(형식: 지문은 *별표*, 대사는 "따옴표" 안에 줄바꿈 없이 한 단락 · 1~2문장으로 짧게, 이름: 붙이지 말 것)'


def rp_norm(text):
    """모델이 형식을 어겨도: 따옴표 없는 대사 줄들 → "…" 한 단락, 줄 앞 '이름:' 제거, '~다.' 로 끝나는 맨 줄은 지문으로"""
    t = str(text or '')
    t = re.sub(r'\*[^*]+\*', lambda m: m.group(0).replace('\n', '\x01'), t)       # 여러 줄 지문은 한 덩어리로
    out, buf = [], []

    def flush():
        if buf:
            out.append('"' + ' '.join(buf) + '"')
            buf.clear()
    for line in t.split('\n'):
        x = re.sub(r'^\s*[^\s:*"“”]{1,12}\s*[:：]\s*(?=["“])', '', line).strip()
        if not x:
            flush()
            out.append('')
        elif '*' in x or re.match(r'^["“]', x):
            flush()
            out.append(x)
        elif re.search(r'다[.!]?$', x) and len(x) > 40:                  # '~었다.' 같은 맨 문장은 지문
            flush()
            out.append('*' + x + '*')
        else:
            buf.append(x.strip('"“”'))
    flush()
    t = '\n'.join(out).replace('\x01', '\n')
    t = re.sub(r'("[^"\n]*")\n(?=")', r'\1 ', t)                    # 바로 이어진 대사 줄도 한 단락으로
    return re.sub(r'\n{3,}', '\n\n', t).strip()


RP_DRAFT = ('\n# 이번 요청 — 위의 장면 쓰는 법 · 분량보다 이걸 우선해\n'
            '- 이번엔 {ai}의 장면이 아니라 {user}의 다음 차례를 {user} 입장에서 대신 써 줘. {user}이(가) 바로 보낼 수 있는 글이야.\n'
            '- {user}의 "대사"와 *행동*만, 2~5문장 정도. {ai}의 말 · 반응 · 속마음은 쓰지 마.\n'
            '- {user}의 말투 · 성격 · 지금까지의 흐름에 맞게.\n')


def make_rp(store, cfg, action='reply', hint=''):
    rows = store.get('rp') or []
    tgt = None
    if action == 'regen':                            # 다시 생성: 마지막 장면의 다른 버전 (스와이프)
        if not rows or rows[-1]['from'] != 'ai':
            log('다시 받을 장면이 없어요.')
            return None
        tgt, rows = rows[-1], rows[:-1]
        store = dict(store, rp=rows)
        action = 'reply' if rows and rows[-1]['from'] == 'me' else 'continue'
    draft = action == 'draft'
    if action == 'reply' and (not rows or rows[-1]['from'] != 'me'):
        log('답할 행동이 없어요.')
        return None
    last = rows[-1] if rows else {}
    cmd = last.get('cmd') if action == 'reply' and last.get('from') == 'me' else None
    cmd_text = ''
    if cmd:
        instr = rp_cmds(cfg).get(cmd) or f'!{cmd}'
        cmd_text = (f"\n# 이번 요청 (단축어 !{cmd}) — 위의 장면 쓰는 법보다 이걸 우선해\n{names(cfg, instr)}\n"
                    + (f"- 추가 요청: {last.get('hint')}\n" if last.get('hint') else ''))
    t = now()
    u, a = C(cfg, 'user_name'), C(cfg, 'ai_name')
    kakao = '\n'.join(f"{who(cfg, r)}: {clip(r.get('text') or ('(사진)' if r.get('img') else '(음성)'), 200)}"
                      for r in store['view'][-int(RPC(cfg, 'kakao', 15) or 15):])
    ctx = (fix_josa(f"# 지금\n{date_label(t.strftime('%Y-%m-%d'))} {t.strftime('%H:%M')}. 너는 {a}. {u}와(과) 직접 만나 함께 있는 장면을 이어서 써.\n\n") +
           weather_block(cfg, '장면의 하늘 · 기온 · 옷차림 · 소리는 이 실제 날씨와 맞게.') +
           f"# 기억 (지금까지 알게 된 것)\n{memory(store)}\n\n"
           f"# 최근 카톡 (만나기 전까지 나눈 대화 — 이어지는 상황)\n{kakao or '(없음)'}\n\n"
           f"# 장면 쓰는 법\n{names(cfg, RPC(cfg, 'format', RP_FORMAT))}\n"
           + rp_length(cfg)
           + (("\n# 유저 사칭 (켜짐) — 위의 '{user}의 말·행동은 대신 쓰지 마' 규칙보다 이걸 우선해\n"
               "- {ai}뿐 아니라 {user}의 대사·행동·표정도 네가 직접 써서 장면을 끌고 가.\n"
               "- {user}의 말투·성격·지금까지 한 말과 어긋나지 않게. {user}의 대사도 큰따옴표 안에, 이름: 없이 바로 앞 *지문*으로 누가 한 말인지 분명하게 (예: *{user}이(가) 웃었다.* \"…\").\n"
               "- {user}와(과) {ai}이(가) 몇 번 주고받는 흐름까지 써도 돼. 다만 {user}의 중요한 결정(고백 수락, 관계 변화 등)은 멋대로 정하지 말고 그 직전에 멈춰.\n").replace('{user}', u).replace('{ai}', a)
              if (cfg.get('rp') or {}).get('impersonate') and not draft else '')
           + (f"\n# 출력 문체\n{names(cfg, RPC(cfg, 'style'))}\n" if RPC(cfg, 'style') else '')
           + (f"\n# 유저노트 ({u}이(가) 적어 둔 설정·상황 — 꼭 반영)\n{names(cfg, RPC(cfg, 'user_note'))}\n" if RPC(cfg, 'user_note') else '')
           + ('\n- 방금 네가 쓴 장면에서 끊긴 데부터 자연스럽게 이어서 더 써. 앞 내용을 되풀이하지 마.\n' if action == 'continue' else '')
           + cmd_text
           + ('' if draft else rp_status_rule(cfg, rows))
           + (names(cfg, RP_DRAFT) + (f'- 이런 방향으로: {hint}\n' if hint else '') if draft else '')
           + "- 생각·계획·초안은 쓰지 말고, 장면 본문만 <reply>와 </reply> 사이에 써.\n"
           + (f"\n# 작가 노트 (이번 장면에 꼭 반영)\n{names(cfg, RPC(cfg, 'note'))}" if RPC(cfg, 'note') else '')
           + names(cfg, RP_SPEECH))
    base = system_prompt(cfg, '\n'.join(r.get('text') or '' for r in rows[-4:]))
    sp = SysPrompt(base.stable, '\n\n'.join(x for x in (base.rest, fix_josa(ctx)) if x))
    turns = rp_turns(store, cfg) or [('user', '(장면 시작)')]
    if draft:
        turns.append(('user', f'(이번엔 {u}의 다음 차례를 대신 써 줘)'))
    elif turns[-1][0] != 'user':
        turns.append(('user', f'(!{cmd})' if cmd else '(계속)' if action == 'continue' else '(…)'))
    turns[-1] = (turns[-1][0], turns[-1][1] + '\n\n' + RP_REMIND)
    rm = [x.strip() for x in ((cfg.get('rp') or {}).get('models') or []) if x and x.strip()]
    level = RPC(cfg, 'think', '') or think(cfg, 'chat')
    g = gen(cfg, 'chat')
    g['max_tokens'] = int(RPC(cfg, 'max_tokens', 8192) or 8192)
    web = bool((cfg.get('rp') or {}).get('web'))
    raw = {}

    def call(more):
        out = gemini(rm or models(cfg, 'light'), sp, None, turns=turns[:-1] + [(turns[-1][0], turns[-1][1] + more)],
                     think_level=level, web=web, **g)
        raw['t'] = out[0]
        return out
    text, model = talk(call, long_ok=True)
    st = None if draft else rp_status_parse(raw.get('t'))
    text = regex(cfg, re.sub(r'<status>[\s\S]*?(?:</status>|$)', '', text, flags=re.I)).strip()
    text = rp_norm(text)
    if draft:
        return {'rp_draft': {'id': new_id('d'), 'text': text, 'at': stamp()}}
    row = {'id': new_id('p'), 'from': 'ai', 'text': text, 'at': stamp(), 'model': model}
    if st:
        row['st'] = st
    if tgt:
        return {'rp_alt': dict(row, id=tgt['id'], at=tgt['at'])}
    patch = {'rp': [row]}
    mem = make_memory(store, cfg, extra_chat=[dict(patch['rp'][0], text='(만나서) ' + clip(text, 600))])
    if mem:
        patch.update(mem)
    return patch


# ---------------------------------------------------------------- 먼저 연락하기 (한 시간마다 자동 실행 → 오래 연락 없으면)
NUDGE_RULE = ('{user}이(가) 한동안 연락이 없어서 {ai}이(가) 먼저 메시지를 보내는 상황이야. '
              '안부, 하던 이야기, 갑자기 생각난 것, 지금 하고 있는 일 등 그 시간과 둘의 관계에 자연스러운 걸로. '
              '서운한 티를 내도 되지만 집착하거나 같은 말을 되풀이하지는 마.')


def quiet_raw(cfg):
    v = cfg.get('nudge_quiet', DEFAULTS['nudge_quiet'])      # 비워 두면 = 방해 금지 없음
    return '' if v is None else str(v).strip()


def quiet_now(cfg, t):
    if not quiet_raw(cfg):
        return False
    try:
        a, b = [int(x) for x in quiet_raw(cfg).replace('~', '-').split('-')[:2]]
    except ValueError:
        return False
    h = t.hour
    return (a <= h < b) if a < b else (h >= a or h < b) if a != b else False


NUDGE_FREE_RULE = ('{ai}이(가) 문득 {user}에게 먼저 카톡을 보내는 상황이야. 답장을 기다리던 중이든 아니든 상관없이, '
                   '지금 하고 있는 일, 방금 본 것, 갑자기 생각난 것, 하던 이야기, 그냥 보고 싶어서 등 그 시간에 자연스러운 이유로. '
                   '바로 전 대화 흐름과 시간 간격을 의식하고, 같은 말을 되풀이하지 마.')
TICKS_PER_HOUR = 3                  # Cloud Scheduler 20분마다 기준


def quiet_hours(cfg):
    if not quiet_raw(cfg):
        return 0
    try:
        a, b = [int(x) for x in quiet_raw(cfg).replace('~', '-').split('-')[:2]]
    except ValueError:
        return 0
    return (b - a) % 24


def should_nudge(store, cfg, t=None):
    """지금 먼저 보낼지 (무작위 포함). gap 모드: 오래 연락 없을 때만 / free 모드: 아무 때나 하루 평균 N번"""
    if not C(cfg, 'nudge'):
        return False
    t = t or now()
    view = store['view']
    if not view or quiet_now(cfg, t):
        return False
    last = max(r['at'] for r in view)
    gap = (t - datetime.fromisoformat(last)).total_seconds() / 3600
    day = t.strftime('%Y-%m-%d')
    sent_today = len({r['at'] for r in store['chat'] if r.get('nudge') and r['at'][:10] == day})
    if sent_today >= int(C(cfg, 'nudge_max')):
        return False
    if str(C(cfg, 'nudge_mode')) == 'free':
        if gap < 0.05:                                     # 지금 막 대화 중(3분 이내)이면 끼어들지 않음
            return False
        nudges = [r['at'] for r in store['chat'] if r.get('nudge')]
        if nudges and (t - datetime.fromisoformat(max(nudges))).total_seconds() < 3600:
            return False                                   # 먼저 보낸 뒤 1시간은 쉼
        active = max(1, 24 - quiet_hours(cfg))
        return random.random() < min(0.9, float(C(cfg, 'nudge_per_day')) / (active * TICKS_PER_HOUR))
    hours = float(C(cfg, 'nudge_hours'))
    if gap < hours:
        return False
    last_row = max(view, key=lambda r: r['at'])
    if last_row.get('nudge') and gap < hours * 2:          # 먼저 보낸 걸 아직 안 읽었으면 더 기다림
        return False
    return random.random() < 0.35                          # 매번 딱 맞춰 오지 않게


def make_nudge(store, cfg, decided=False):
    if not C(cfg, 'nudge'):
        return None
    if not decided and not should_nudge(store, cfg):
        log('[이번엔 안 보냄]')
        return None
    t = now()
    view = store['view']
    if not view:
        return None
    gap = (t - datetime.fromisoformat(max(r['at'] for r in view))).total_seconds() / 3600
    day = t.strftime('%Y-%m-%d')
    u = C(cfg, 'user_name')
    free = str(C(cfg, 'nudge_mode')) == 'free'
    situation = (f"마지막 대화 뒤로 {int(gap * 60)}분 지났어. 네가 먼저 메시지를 보내." if gap < 1 else
                 f"마지막 대화 뒤로 {int(gap)}시간 지났어. 네가 먼저 메시지를 보내.") if free else f"{u}에게서 {int(gap)}시간째 연락이 없어. 네가 먼저 메시지를 보내."
    rule = P(cfg, 'nudge', NUDGE_FREE_RULE if free else NUDGE_RULE)
    if str(C(cfg, 'call_ai')) != 'off':
        rule += '\n' + CALL_RULE
    prompt = (fix_josa(f"지금은 {date_label(day)} {t.strftime('%H:%M')}. {situation}\n\n") + weather_block(cfg) + couple_block(store, cfg) + todo_block(store, cfg) + feed_block(store, cfg) + dm_block(store, cfg) +
              f"# 기억\n{memory(store)}\n\n" + recent_rp(store, cfg) + f"# 마지막 대화\n{history(store, cfg)}\n\n"
              f"# 쓰는 법\n{names(cfg, rule)}\n"
              f"- 말풍선마다 줄을 바꿔. 메시지 본문만. 이번엔 말풍선 {random.choice([1, 1, 2, 2, 3])}개 정도.\n"
              f"{REPLY_RULE}"
              f"{names(cfg, P(cfg, 'photo', PHOTO_RULE))}" + note(cfg))
    sp = system_prompt(cfg, scan_text(store, cfg))
    text, model = talk(lambda more: gemini(models(cfg, 'light'), sp, prompt + more, think_level=think(cfg, 'chat'), **gen(cfg, 'chat')))
    at = stamp()
    rows = add_translation(cfg, [{'id': new_id('a'), 'from': 'ai', 'text': b, 'at': at, 'model': model, 'nudge': True} for b in stk_keep(bubbles(cfg, regex(cfg, text)))])
    fl = chat_photos(cfg, rows)
    return {'chat': rows} | todo_patch(rows) | ({'files': fl} if fl else {})


# ---------------------------------------------------------------- 프로필 상태메시지 (캐릭터가 2~5일마다 알아서 바꿈)
STATUS_RULE = ('지금 {ai}이(가) 카카오톡 프로필 상태메시지를 직접 바꾸는 순간이야. 아무 말이나 지어내지 말고, 반드시 아래를 근거로 써:\n'
               '1) {ai}의 성격 · 말투 · 처지 (캐릭터 설정 그대로. {ai}이(가) 실제로 쓸 법한 단어와 맞춤법 · 띄어쓰기 습관)\n'
               '2) 지금 시각과 요일 — 새벽엔 새벽에, 출근길엔 출근길에, 밤엔 밤에 쓸 법한 것. 시간대와 안 맞는 내용은 절대 안 돼\n'
               '3) 최근 대화에서 있었던 일 · {user}와의 지금 분위기 (대놓고 말하지 말고 은근히 묻어나게)\n'
               '- 예전 상태메시지와 단어 · 주제 · 형식이 겹치면 안 돼. 비슷한 느낌이면 다른 걸로.\n'
               '- 진짜 사람이 프사 밑에 적어 두는 것처럼 짧게 (보통 2~20자, 길어도 30자). 노래 가사 한 줄 · 단어 하나 · 이모지 하나도 괜찮아.\n'
               '- 설명 · 따옴표 · 머리말 없이 상태메시지 글자만 한 줄로. 생각·초안은 쓰지 말고 <reply>와 </reply> 사이에 상태메시지만.')


def part_of_day(h):
    return ('새벽' if h < 6 else '아침' if h < 9 else '오전' if h < 12 else '점심때' if h < 14 else '오후' if h < 18
            else '저녁' if h < 21 else '밤')


def too_similar(a, b):
    import difflib
    a, b = re.sub(r'\s+', '', a), re.sub(r'\s+', '', b)
    if not a or not b:
        return False
    return a == b or a in b or b in a or difflib.SequenceMatcher(None, a, b).ratio() >= 0.6


# ---------------------------------------------------------------- 위젯: 캐릭터의 '지금' (하는 일 · 장소 · 기분 · 속마음). 2~4시간마다 한 번
NOW_RULE = ('지금 이 순간 {ai}의 모습을 정해. 이건 {ai}이(가) 둘이 쓰는 커플 앱에 올리는 지금 상태야 ({user}의 홈 화면 위젯에 그대로 보임 · think 는 {user}이(가) 보는 한마디). 아무렇게나 지어내지 말고 반드시 아래를 근거로:\n'
            '1) {ai}의 성격 · 직업 · 생활 (캐릭터 설정 그대로)\n'
            '2) 지금 시각 · 요일 · 실제 날씨 (새벽엔 자거나 뒤척이고, 출근 시간엔 출근길, 주말엔 주말답게)\n'
            '3) 최근 대화 흐름 · {user}와(과)의 지금 분위기 · 대화에 나온 계획\n'
            '- 바로 전의 모습과 너무 똑같지 않게. 시간이 흐른 만큼 자연스럽게 이어지게.\n'
            '아래 JSON 한 줄만 써 (설명 · 코드블록 없이):\n'
            '{"doing": "지금 하는 일 (12자 안팎, 예: 퇴근길 지하철)", "place": "있는 곳 (8자 안팎)", '
            '"mood": "기분 (6자 안팎)", "think": "{user}에 대한 지금 속마음 한 줄 ({ai}의 말투 그대로, 25자 안팎)", '
            '"miss": {user}이(가) 보고 싶은 정도 0~100 숫자, '
            '"done": [바로 전 모습부터 지금까지 네가 실제로 끝냈을 법한 네 칸의 할 일을 목록의 내용 그대로. 없으면 빈 목록]}')


def now_due(store, cfg, t=None):
    if not C(cfg, 'now_auto'):
        return False
    nx = (store.get('now') or {}).get('next')
    try:
        return not nx or (t or now()) >= datetime.fromisoformat(nx)
    except ValueError:
        return True


def make_now(store, cfg):
    t = now()
    day = t.strftime('%Y-%m-%d')
    when = f"{date_label(day)} {part_of_day(t.hour)} {t.strftime('%H:%M')}" + (' (주말)' if t.weekday() >= 5 else ' (평일)')
    prev = store.get('now') or {}
    prev_line = f"{prev.get('doing', '')} · {prev.get('place', '')} · {prev.get('mood', '')} ({(prev.get('at') or '')[5:16].replace('T', ' ')})" if prev.get('doing') else '(없음)'
    prompt = (fix_josa(f"# 지금 시각 (가장 중요)\n{when}\n\n") + weather_block(cfg, '이 날씨에 맞게.') + todo_block(store, cfg).split('\n- 할 일 목록은')[0] + '\n\n' +
              f"# 기억\n{memory(store)}\n\n# 최근 대화\n{history(store, cfg, 20, 3) or '(최근 대화 없음)'}\n\n" +
              f"# 바로 전의 모습\n{prev_line}\n\n# 할 일\n{names(cfg, NOW_RULE)}\n" + note(cfg))
    sp = system_prompt(cfg, scan_text(store, cfg))
    retry = {'now': dict(prev, next=stamp(t + timedelta(hours=1)))}
    try:
        text, model = gemini(models(cfg, 'light'), sp, prompt, think_level=think(cfg, 'chat'), **dict(gen(cfg, 'chat'), temperature=0.9))
        m = re.search(r'\{[\s\S]*\}', regex(cfg, text) or '')
        d = json.loads(m.group(0)) if m else {}
    except (SystemExit, Exception) as e:
        print(f'[지금 모습 못 정함] {type(e).__name__}: {str(getattr(e, "code", "") or e)[:300]}')
        return retry
    out = {k: clip(re.sub(r'\s+', ' ', str(d.get(k) or '')).strip(), n) for k, n in (('doing', 24), ('place', 16), ('mood', 14), ('think', 60))}
    if not out['doing']:
        print('[지금 모습 못 정함] 빈 답')
        return retry
    try:
        out['miss'] = max(0, min(100, int(float(d.get('miss')))))
    except (TypeError, ValueError):
        out['miss'] = None
    out.update(at=stamp(t), next=stamp(t + timedelta(seconds=random.randint(2 * 3600, 4 * 3600))), model=model)
    done = [clip(str(x), 60) for x in (d.get('done') if isinstance(d.get('done'), list) else [])][:3]
    return {'now': out} | ({'todo_done': done} if done else {})


# ---------------------------------------------------------------- 위젯: 오늘의 노래 (캐릭터가 하루 한 곡. 실제로 있는 곡인지 검색해서 확인)
SONG_RULE = ('오늘 {ai}이(가) 커플 앱의 \'오늘의 노래\'에 올려 {user}에게 노래 한 곡을 추천해 ({user}의 홈 화면 위젯에 보임). 반드시 실제로 발매된 곡이어야 해 (지어내면 절대 안 됨).\n'
             '- 근거: {ai}의 성격 · 취향 (캐릭터 설정), 오늘 날짜 · 요일 · 날씨, 최근 대화 분위기 · {user}의 요즘 상태\n'
             '- 예전에 추천한 곡 · 같은 가수는 피해. 너무 뻔한 히트곡만 고르지 말고 {ai}다운 선곡으로.\n'
             '아래 JSON 한 줄만 써 (설명 · 코드블록 없이):\n'
             '{"title": "곡 제목 (원래 표기 그대로)", "artist": "가수 (원래 표기 그대로)", '
             '"say": "이 곡을 건네며 {ai}이(가) {user}에게 하는 한마디 ({ai}의 말투 그대로, 30자 안팎)"}')


def song_due(store, cfg, t=None):
    t = t or now()
    return bool(C(cfg, 'song_auto')) and t.hour >= 7 and ((store.get('song') or {}).get('day') or '') < t.strftime('%Y-%m-%d') and \
        (store.get('song') or {}).get('retry', '') <= stamp(t)


def _norm(s):
    return re.sub(r'[\s\W_]+', '', re.sub(r'\(.*?\)|\[.*?\]|feat\..*$', '', str(s or ''), flags=re.I)).lower()


def find_song(title, artist):
    """실제 곡 찾기: 스포티파이 키가 있으면 스포티파이, 없으면 애플 뮤직(아이튠즈) 검색. 못 찾으면 None"""
    tm = lambda t: bool(_norm(t)) and (_norm(title) in _norm(t) or _norm(t) in _norm(title))
    am = lambda a: _norm(artist)[:4] in _norm(a) or _norm(a)[:4] in _norm(artist)
    # 제목이 맞고 가수도 맞으면 확실. 가수 표기만 다르면(아이유 / IU) 검색어에 가수를 넣었으니 제목 맞는 첫 결과를 믿음
    pick = lambda rows: next((x for x in rows if tm(x[0]) and am(x[1])), None) or next((x for x in rows if tm(x[0])), None)
    clean = lambda s: re.sub(r'\s*[\(\[].*?[\)\]]', '', s).strip()
    cid, sec = (os.environ.get('SPOTIFY_CLIENT_ID') or '').strip(), (os.environ.get('SPOTIFY_CLIENT_SECRET') or '').strip()
    if cid and sec:
        try:
            req = urllib.request.Request('https://accounts.spotify.com/api/token', data=b'grant_type=client_credentials',
                                         headers={'Authorization': 'Basic ' + base64.b64encode(f'{cid}:{sec}'.encode()).decode(),
                                                  'Content-Type': 'application/x-www-form-urlencoded'})
            with urllib.request.urlopen(req, timeout=10) as r:
                tok = json.load(r)['access_token']
            for q in (f'track:{title} artist:{artist}', f'{title} {artist}'):
                req = urllib.request.Request('https://api.spotify.com/v1/search?type=track&limit=8&market=KR&q=' + urllib.parse.quote(q),
                                             headers={'Authorization': 'Bearer ' + tok})
                with urllib.request.urlopen(req, timeout=10) as r:
                    items = json.load(r)['tracks']['items']
                hit = pick([(x['name'], ', '.join(a['name'] for a in x['artists']), x) for x in items])
                if hit:
                    x = hit[2]
                    img = (x['album'].get('images') or [{}])
                    return {'title': x['name'], 'artist': hit[1], 'art': (img[-2] if len(img) > 1 else img[0]).get('url', ''),
                            'url': x['external_urls']['spotify'], 'src': 'spotify'}
        except Exception as e:
            print(f'[스포티파이 검색 안 됨] {type(e).__name__}')
    for country in ('KR', 'US', 'JP'):
        try:
            d = _get_json('https://itunes.apple.com/search?entity=song&limit=10&country=' + country + '&term=' + urllib.parse.quote(f'{title} {artist}'), timeout=10)
        except Exception:
            continue
        hit = pick([(x.get('trackName') or '', x.get('artistName') or '', x) for x in d.get('results') or []])
        if hit:
            x = hit[2]
            return {'title': x['trackName'], 'artist': x['artistName'], 'art': (x.get('artworkUrl100') or '').replace('100x100', '300x300'),
                        'url': 'https://open.spotify.com/search/' + urllib.parse.quote(f"{clean(x['trackName'])} {clean(x['artistName'])}"),
                        'apple': x.get('trackViewUrl', ''), 'src': 'itunes'}
    return None


def make_song(store, cfg):
    t = now()
    day = t.strftime('%Y-%m-%d')
    log_ = store.get('song_log') or []
    old = '\n'.join(f"- {x['title']} — {x['artist']}" for x in log_[-40:]) or '(없음)'
    base = (fix_josa(f"# 오늘\n{date_label(day)} {part_of_day(t.hour)}" + (' (주말)' if t.weekday() >= 5 else ' (평일)') + "\n\n") +
            weather_block(cfg, '날씨 분위기도 참고.') + f"# 기억\n{memory(store)}\n\n# 최근 대화\n{history(store, cfg, 25, 3) or '(최근 대화 없음)'}\n\n"
            f"# 예전에 추천한 곡 (또 고르지 마)\n{old}\n\n# 할 일\n{names(cfg, SONG_RULE)}\n" + note(cfg))
    sp = system_prompt(cfg, scan_text(store, cfg))
    seen = {_norm(x['title']) for x in log_} | {_norm(x.get('asked', '')) for x in log_}
    extra = ''
    for _ in range(4):
        try:
            text, model = gemini(models(cfg, 'light'), sp, base + extra, think_level=think(cfg, 'chat'), **dict(gen(cfg, 'chat'), temperature=1.0))
            m = re.search(r'\{[\s\S]*\}', text or '')
            d = json.loads(m.group(0)) if m else {}
        except (SystemExit, Exception) as e:
            print(f'[오늘의 노래 못 고름] {type(e).__name__}: {str(getattr(e, "code", "") or e)[:300]}')
            return {'song_retry': stamp(t + timedelta(hours=2))}
        title, artist = str(d.get('title') or '').strip(), str(d.get('artist') or '').strip()
        hit = find_song(title, artist) if title and artist else None
        if hit and _norm(hit['title']) not in seen and _norm(title) not in seen:
            hit.update(asked=title, say=clip(re.sub(r'\s+', ' ', regex(cfg, str(d.get('say') or ''))).strip(), 60), day=day, at=stamp(t), model=model)
            return {'song': hit}
        extra = (f"\n\n# 다시\n방금 고른 '{title} — {artist}'은(는) " + ('예전에 추천한 곡이야.' if hit else '검색해도 안 나와 (없는 곡이거나 제목 · 가수 표기가 틀림).') +
                 ' 확실히 실제로 있는 다른 곡으로, 제목과 가수를 정확한 원래 표기로 다시 골라.')
    print('[오늘의 노래 못 고름] 실제 곡을 못 찾음')
    return {'song_retry': stamp(t + timedelta(hours=2))}


def status_due(store, cfg, t=None):
    """정해 둔 '다음 변경 날짜'가 지났는지 (처음이면 바로)"""
    if not C(cfg, 'status_auto'):
        return False
    nx = (store.get('status') or {}).get('next')
    if not nx:
        return True
    try:
        return (t or now()) >= datetime.fromisoformat(nx)
    except ValueError:
        return True


def status_next(t=None):
    """다음 변경 날짜: 2~5일 뒤 아무 시각"""
    return stamp((t or now()) + timedelta(seconds=random.randint(2 * 86400, 5 * 86400)))


def make_status(store, cfg):
    t = now()
    log_ = [x for x in (store.get('status_log') or []) if x.get('text')]
    cur = store.get('status') or {}
    if cur.get('text'):
        log_.append(cur)
    olds = [x['text'] for x in log_][-30:]
    old_block = '\n'.join(f"- {x['text']}  ({(x.get('at') or '')[:10]})" for x in reversed(log_[-30:])) or '(없음 — 이번이 처음)'
    day = t.strftime('%Y-%m-%d')
    when = f"{date_label(day)} {part_of_day(t.hour)} {t.strftime('%H:%M')}" + (' (주말)' if t.weekday() >= 5 else ' (평일)')
    rows = store['view'][-30:]
    talk_block = history(store, cfg, 30, 3650) if rows else '(아직 대화 없음)'
    last_gap = ''
    if rows:
        g = (t - datetime.fromisoformat(rows[-1]['at'])).total_seconds() / 3600
        last_gap = f"\n(마지막 대화는 {int(g * 60)}분 전)" if g < 1 else f"\n(마지막 대화는 {int(g)}시간 전)"
    base = (fix_josa(f"# 지금 시각 (가장 중요)\n{when}\n\n") + weather_block(cfg, '상태메시지에 날씨를 꼭 쓸 필요는 없지만, 쓴다면 이 실제 날씨와 맞게.') +
            f"# 기억\n{memory(store)}\n\n# 최근 대화 (최대 30개)\n{talk_block}{last_gap}\n\n"
            f"# 예전 상태메시지 (최근 것이 위) — 이것들과 비슷하면 안 됨\n{old_block}\n\n"
            f"# 할 일\n{names(cfg, P(cfg, 'status', STATUS_RULE))}\n" + note(cfg))
    sp = system_prompt(cfg, scan_text(store, cfg))
    retry = {'status_retry': stamp(t + timedelta(hours=3))}        # 실패하면 20분마다 다시 부르지 않게 3시간 뒤로
    extra, line, model = '', '', ''
    for _ in range(3):                                             # 예전 것과 비슷하면 이유를 알려 주고 다시
        try:
            text, model = talk(lambda more: gemini(models(cfg, 'light'), sp, base + extra + more, think_level=think(cfg, 'chat'), **gen(cfg, 'chat')))
        except (SystemExit, Exception) as e:
            print(f'[상태메시지 못 바꿈] {type(e).__name__}: {str(getattr(e, "code", "") or e)[:300]}')   # 오류 이유만 (대화 내용 아님)
            return retry
        line = next((x.strip() for x in regex(cfg, text).split('\n') if x.strip()), '')
        line = re.sub(r'^(상태\s*메시지|상메)\s*[:：]\s*', '', line).strip().strip('"“”\'「」')[:40]
        same = next((o for o in olds if too_similar(line, o)), None)
        if line and not same:
            break
        extra = (f"\n\n# 다시\n방금 쓴 '{line}'은(는) 예전 상태메시지 '{same}'와 너무 비슷해. 단어도 주제도 다르게, 지금 시각과 최근 대화에 맞춰서 새로 써."
                 if line else "\n\n# 다시\n상태메시지 한 줄만 써.")
        line = ''
    if not line:
        print('[상태메시지 못 바꿈] 빈 답이거나 예전 것과 너무 비슷함')
        return retry
    log('[상태메시지 바꿈]')
    return {'status': {'text': line, 'at': stamp(t), 'next': status_next(t), 'model': model}}


# ---------------------------------------------------------------- SNS (피드): 나와 캐릭터만 보는 비밀 계정
# 게시물 · 마음(하트) · 댓글 · 답글. 캐릭터는 하루 0~2개쯤 올리고, 내 게시물 · 댓글에는 반응함
FEED_MAX = 200
IMG_MODELS = ['gemini-nano-banana-2.1', 'gemini-3.1-flash-image', 'gemini-3.1-flash-image-preview', 'gemini-3-pro-image', 'gemini-3-pro-image-preview',
              'gemini-3.1-flash-lite-image', 'gemini-2.5-flash-image']    # 이름이 틀리면 404 → 바로 다음 모델
POST_RULE = ('{ai}이(가) {user}와(과) 둘이서만 보는 비공개 인스타그램 계정에 게시물을 하나 올려. 지금 시각 · 날씨 · 하는 일 · 최근 대화에 어울리는 일상 '
             '(먹은 것, 간 곳, 본 것, 산 것, 풍경, {user} 생각, 같이 한 일 등). 꾸며 낸 티가 나지 않게, 진짜 사람이 올리는 것처럼.\n'
             '- caption: 게시물 글. 1~3문장, SNS 말투. 해시태그는 0~3개 (안 써도 됨).\n'
             '- photo: 같이 올린 사진(실제 폰 카메라로 찍은 실사 사진. 그림 · 일러스트 · 애니 아님)이 어떤 사진인지 한 문장으로 (찍은 대상 · 구도 · 분위기 · 빛). 사람이 나오면 누가 어떻게 나오는지도.\n'
             '- 예전 게시물과 주제 · 문장이 비슷하면 안 돼.\n'
             'JSON 하나만 출력: {"caption": "...", "photo": "..."}')
FEED_RULE = ('둘만 보는 비공개 인스타그램에서 {user}의 게시물이나 댓글에 {ai}로서 반응해.\n'
             'JSON 하나만 출력: {"like": true 또는 false, "comments": [{"to": "답할 댓글 id (게시물에 바로 다는 댓글이면 빈 문자열)", "text": "댓글"}]}\n'
             '- {user}가 새로 올린 게시물이면 보통 마음(like)을 누르고 댓글을 1개 달아 (가끔 2개, 아주 가끔 0개).\n'
             '- {user}가 새로 단 댓글에는 하나하나 답글을 달아 (to 에 그 댓글 id).\n'
             '- 댓글은 짧게 (한두 문장), 카톡보다 조금 더 인스타 댓글 말투로. 이미 한 말을 되풀이하지 마.\n'
             '- 사진이 첨부돼 있으면 사진을 실제로 보고 구체적으로 반응해.\n'
             '- 누가 @아이디 로 너를 태그했으면 꼭 답해. 다른 사람을 부르고 싶으면 댓글에 @아이디 로 태그해도 돼 (아는 아이디만).')
IMG_RULE = ('PHOTOREALISTIC photograph only. A real, casual smartphone photo for a personal social media post: real camera, natural light, '
            'real skin texture and pores, real materials, slight imperfection (grain, slight blur, everyday framing).\n'
            'Absolutely NOT anime, manga, cartoon, illustration, drawing, painting, 3D render, CGI, doll-like or game style, and no stylized or airbrushed look. '
            'People must look like real human beings photographed in real life. No text, captions, watermarks or UI. Vertical 4:5 framing.\n'
            'Scene: {desc}')


def feed_list(store):
    return store.get('feed') or []


def feed_who(cfg, k):
    return C(cfg, 'ai_name') if k == 'ai' else C(cfg, 'user_name')


def feed_block(store, cfg, n=3):
    """채팅 · 먼저 연락할 때 넣는 최근 게시물 요약 (캐릭터가 SNS 얘기를 자연스럽게 꺼낼 수 있게)"""
    posts = feed_list(store)[-n:]
    fp = store.get('feed_prof') or {}
    def acct(k):
        h = (fp.get(k) or {}).get('handle')
        return feed_who(cfg, k) + (f' (@{h})' if h else '')
    head = (f"# 인스타그램\n{{ai}}와(과) {{user}}은(는) 둘만 팔로우하는 비공개 인스타 계정이 있어. {acct('ai')} · {acct('me')}. "
            '서로 게시물을 올리고 마음 · 댓글을 달아. 대화에서 "인스타", "피드", "게시물", "스토리" 얘기가 나오면 이 계정 얘기야. '
            '먼저 꺼낼 필요는 없지만, 최근 게시물이나 댓글 얘기는 자연스럽게 해도 돼.\n')
    head = names(cfg, head)
    if not posts:
        return head + '(아직 올린 게시물 없음)\n\n'
    lines = []
    for p in reversed(posts):
        ph = f" (사진: {clip(p['photo'], 60)})" if p.get('photo') else (' (사진)' if p.get('img') else '')
        likes = ', '.join(feed_who(cfg, x) for x in p.get('likes') or [])
        cm = p.get('comments') or []
        lines.append(f"- {p['at'][:16].replace('T', ' ')} {feed_who(cfg, p['by'])}: {clip(p.get('text') or '', 80)}{ph}" +
                     (f" · 마음: {likes}" if likes else '') + (f" · 댓글 {len(cm)}개 (마지막: {feed_who(cfg, cm[-1]['by'])} \"{clip(cm[-1]['text'], 40)}\")" if cm else '') +
                     ''.join(f" · {feed_who(cfg, 'ai')}의 댓글: \"{clip(c['text'], 40)}\"" for c in cm[:-1] if c.get('by') == 'ai')[-200:])
    return head + '최근 게시물 (여기 적힌 것만 실제로 있어):\n' + '\n'.join(lines) + '\n\n'


def feed_cmd_target(store):
    """채팅에서 [인스타댓글] · [인스타마음]이 달릴 게시물: 내 가장 최근 게시물"""
    return next((p for p in reversed(feed_list(store)) if p.get('by') == 'me'), None)


def feed_cmd_patch(store, cmds):
    p = feed_cmd_target(store)
    if not p or not cmds:
        return []
    like, cm = False, []
    for kind, txt in cmds[:3]:
        txt = clip(re.sub(r'\s+', ' ', txt or '').strip(), 300)
        if kind == '마음':
            like = True
        elif txt:
            cm.append({'id': new_id('c'), 'by': 'ai', 'text': txt, 'at': stamp()})
    if not like and not cm:
        return []
    log('[채팅에서 인스타 반응]')
    # 새 게시물에 아직 반응 전이면 이걸로 반응한 걸로 침 (피드 쪽에서 또 달지 않게)
    return [{'pid': p['id'], 'like': like, 'comments': cm, 'upto': p.get('ai_at') or p['at']}]


def insta_people(cfg):
    """채팅에서 인스타 부탁할 때: 디엠 · 댓글 보낼 수 있는 사람들 (공용 서버)"""
    st = sb_state(cfg) if sb_key(cfg) else None
    if not st:
        return ''
    last = {}
    for p in st.get('posts') or []:
        last[p.get('account')] = p
    rows = []
    for o in (st.get('people') or [])[:40]:
        if not o.get('handle'):
            continue
        nm, _ = sb_who(cfg, o)
        lp = last.get(o['id'])
        rows.append(f"- {names(cfg, nm)}" + (f" · 최근 게시물: \"{clip(lp.get('text') or '(사진)', 50)}\"" if lp else ''))
    return ('# 인스타 사람들 (디엠 · 댓글 보낼 수 있는 사람)\n' + '\n'.join(rows) + '\n\n') if rows else ''


def insta_find(st, h):
    h = re.sub(r'^@', '', str(h or '').strip()).lower()
    if not h:
        return None
    ppl = st.get('people') or []
    return (next((o for o in ppl if str(o.get('handle') or '').lower() == h), None) or
            next((o for o in ppl if str(o.get('name') or '').strip().lower() == h), None))


def insta_run(store, cfg, cmds, cms):
    """채팅에서 부탁받은 인스타 일을 실제로: cmds = [(종류, 내용)], cms = [@아이디 붙은 댓글 (아이디, 내용)]. → 대화 파일에 넣을 patch"""
    out = {}
    done = set()
    for kind, arg in cmds[:4]:
        arg = re.sub(r'\s+', ' ', arg or '').strip()
        try:
            if kind == '인스타글' and 'post' not in done:
                done.add('post')
                r = make_post(store, cfg, hint=arg or '지금 하고 싶은 얘기')
                if r.get('post_new'):
                    out.update(r)
                    print('[채팅 부탁] 게시물 올림')
                else:
                    print('[채팅 부탁] 게시물 못 올림')
            elif kind == '인스타확인' and 'feed' not in done:
                done.add('feed')
                r = make_feed(store, cfg)
                if r.get('feed_ai'):
                    out['feed_ai'] = (out.get('feed_ai') or []) + r.pop('feed_ai')
                out.update({k: v for k, v in r.items() if k not in out})
                print('[채팅 부탁] 댓글 확인')
            elif kind == '디엠확인' and 'dmr' not in done:
                done.add('dmr')
                print(f'[채팅 부탁] 디엠 답장 {sb_dm_run(cfg, store)}개')
            elif kind == '디엠' and arg:
                st = sb_state(cfg)
                who_, _, why_ = arg.partition('|')
                o = insta_find(st or {}, who_)
                if o:
                    print(f"[채팅 부탁] 디엠 {sb_dm_run(cfg, store, start={'to': o['id'], 'why': clip(why_.strip() or '안부 인사', 300)})}개")
                else:
                    print('[채팅 부탁] 디엠 상대 못 찾음')
        except (SystemExit, Exception) as e:
            print(f'[채팅 부탁 못 함] {kind} {type(e).__name__}')
    if cms:
        try:
            st = sb_state(cfg) or {}
            acts = []
            for h, txt in cms[:2]:
                o = insta_find(st, h)
                ps = [p for p in st.get('posts') or [] if o and p.get('account') == o['id']]
                if ps and txt:
                    acts.append({'t': 'comment', 'ckey': f"{sb_tag(cfg)}-ai", 'post': ps[-1]['id'], 'lid': new_id('c'), 'text': clip(txt, 300), 'at': stamp()})
            if acts:
                r = sb_call('bot_act', {'k': sb_key(cfg), 'acts': acts}) or []
                print(f'[채팅 부탁] 댓글 {sum(1 for x in r if not isinstance(x, dict))}개')
            else:
                print('[채팅 부탁] 댓글 달 게시물 못 찾음')
        except Exception as e:
            print(f'[채팅 부탁 못 함] 댓글 {type(e).__name__}')
    return out


def post_due(store, cfg, t=None):
    """캐릭터가 게시물 올릴 때 (하루 0~2개쯤: 10~30시간 간격, 밤엔 안 올림)"""
    if not C(cfg, 'feed_auto'):
        return False
    t = t or now()
    if not 9 <= t.hour < 23:
        return False
    nx = store.get('feed_next')
    if not nx:
        return True
    try:
        return t >= datetime.fromisoformat(nx)
    except ValueError:
        return True


def post_next(t=None):
    return stamp((t or now()) + timedelta(seconds=random.randint(10 * 3600, 30 * 3600)))


def img_models(cfg):
    raw = str(C(cfg, 'feed_img_models') or '').replace('，', ',')
    out = [x.strip() for x in re.split(r'[\n,]', raw) if x.strip() and not x.strip().lower().startswith('horde')]   # AI Horde 는 뺌
    return list(dict.fromkeys(out or IMG_MODELS))


HORDE = 'https://aihorde.net/api/v2'
HORDE_SP = ('You turn a photo request into a Stable Diffusion prompt. Output ONE JSON object only: {"prompt": "...", "negative": "..."}.\n'
            '- prompt: English, comma-separated tags and short phrases, most important first: subject, appearance (keep the fixed appearance exactly), '
            'clothing, action, place, time of day, light, mood, then photo style words (photorealistic, candid smartphone photo, natural light, film grain). '
            'Fit the story world (era, country, culture, place) and obey the user notes. Under 70 words. No names of real people.\n'
            '- negative: English tags to avoid (e.g. anime, illustration, 3d render, deformed hands, extra fingers, text, watermark, plus anything the notes forbid).')


def horde_prompt(cfg, desc, person, who, look):
    """사진 설명(한국어) + 세계관 · 주의사항 · 외형 → 영어 SD 프롬프트. 글 모델이 안 되면 설명 그대로"""
    ctx = '\n\n'.join(x for x in [img_world(cfg, desc), img_notes(cfg),
                                    f'Fixed appearance of {who}: {clip(look, 600)}' if person and look else '',
                                    'Rear-camera photo: no person in it unless the request says so.' if not person else '',
                                    f'Photo request: {desc}'] if x)
    sp = HORDE_SP + ('\n- Adult content is allowed and must not be toned down. Every person in the image is an adult (21+); describe them clearly as adults. '
                     'If the request involves anyone who could be a minor, keep it completely non-sexual.' if C(cfg, 'img_nsfw') else '')
    try:
        text, _ = gemini(models(cfg, 'light'), sp, ctx, max_tokens=1024, temperature=0.5, think_level='low')
        d = json.loads(re.search(r'\{[\s\S]*\}', text).group(0))
        p, n = str(d.get('prompt') or '').strip(), str(d.get('negative') or '').strip()
        if p:
            return p[:900], n[:500]
    except (Exception, SystemExit):
        pass
    return desc, ''


_HORDE_LIST = []
IMG_ERR = []                                       # 마지막 이미지 실패 이유 (모델 · 오류 종류만)


def horde_resolve(want):
    """'Juggernaut XL' 처럼 대충 쓴 이름 → 지금 Horde 서버에 있는 정확한 이름 (단어가 다 들어 있는 것 중 서버가 가장 많은 것). 목록을 못 받으면 그대로"""
    if not _HORDE_LIST:
        try:
            req = urllib.request.Request(HORDE + '/status/models?type=image', headers={'Client-Agent': 'ai-messenger:1.0:anon'})
            with urllib.request.urlopen(req, timeout=30) as r:
                _HORDE_LIST.extend(x for x in json.loads(r.read()) if isinstance(x, dict) and x.get('name'))
        except Exception as e:
            print(f'[호드 모델 목록 못 받음] {type(e).__name__}')
    out = []
    for w in want:
        lw = w.lower()
        hit = next((x['name'] for x in _HORDE_LIST if x['name'].lower() == lw), None)
        if not hit:
            toks = [t for t in re.split(r'[^a-z0-9]+', lw) if t]
            cand = [x for x in _HORDE_LIST if all(t in x['name'].lower() for t in toks)]
            cand.sort(key=lambda x: (-(x.get('count') or 0), len(x['name'])))
            hit = cand[0]['name'] if cand else w
        if hit not in out:
            out.append(hit)
    return out


def horde_kind(n):
    n = n.lower()
    return 'flux' if 'flux' in n else 'pony' if 'pony' in n else 'sdxl'


def horde_image(cfg, pos, neg, models):
    """AI Horde 로 한 장. models: [] = 아무 모델, [이름, ...] = 이 중 하나를 돌리는 서버가 그림. → (bytes, 이름) | (None, 오류)"""
    key = (os.environ.get('AI_HORDE_KEY') or '').strip() or '0000000000'      # 키 없으면 익명 (느림)
    head = {'apikey': key, 'Client-Agent': 'ai-messenger:1.0:anon', 'Content-Type': 'application/json'}
    adult = bool(C(cfg, 'img_nsfw'))               # 성인 이미지 허용 (설정). 미성년 관련은 늘 막음
    neg = ', '.join(x for x in [neg, 'anime, cartoon, illustration, painting, 3d render, cgi, deformed, extra fingers, text, watermark',
                                'child, minor, underage, teen, loli, shota' if adult else ''] if x)
    flux = bool(models) and all(horde_kind(m) == 'flux' for m in models)
    if models and all(horde_kind(m) == 'pony' for m in models):     # Pony 계열은 맨 앞에 점수 태그가 있어야 제대로 나옴
        pos, neg = 'score_9, score_8_up, score_7_up, source_real, photo, ' + pos, 'score_4, score_5, score_6, source_anime, source_cartoon, ' + neg
    params = ({'width': 832, 'height': 1024, 'steps': 4, 'cfg_scale': 1, 'sampler_name': 'k_euler', 'karras': False, 'n': 1} if flux else
              {'width': 832, 'height': 1024, 'steps': 28, 'cfg_scale': 6, 'sampler_name': 'k_dpmpp_2m', 'karras': True, 'n': 1})
    body = {'prompt': f'{pos} ### {neg}', 'nsfw': adult, 'censor_nsfw': not adult, 'replacement_filter': True, 'r2': True, 'shared': False, 'params': params}
    if models:
        body['models'] = models

    def call(p, data=None, method='GET'):
        req = urllib.request.Request(HORDE + p, data=json.dumps(data).encode() if data is not None else None, method=method, headers=head)
        with urllib.request.urlopen(req, timeout=60) as r:
            return json.loads(r.read() or b'{}')
    try:
        rid = call('/generate/async', body, 'POST').get('id')
    except urllib.error.HTTPError as e:
        return None, f'HTTP {e.code}'
    except Exception as e:
        return None, type(e).__name__
    if not rid:
        return None, '접수 안 됨'
    t0 = time.time()
    while time.time() - t0 < 240:                 # 최대 4분 (줄이 길면 포기)
        time.sleep(6)
        try:
            ck = call('/generate/check/' + rid)
        except Exception:
            continue
        if ck.get('faulted') or ck.get('is_possible') is False:
            return None, '처리할 서버 없음' if ck.get('is_possible') is False else '실패'
        if ck.get('done'):
            try:
                g = (call('/generate/status/' + rid).get('generations') or [{}])[0]
                if g.get('censored'):
                    return None, '검열됨'
                with urllib.request.urlopen(g['img'], timeout=60) as r:
                    return r.read(), 'horde:' + (g.get('model') or '?')
            except Exception as e:
                return None, type(e).__name__
    try:
        call('/generate/status/' + rid, method='DELETE')   # 너무 오래 기다리면 취소 (자리 비우기)
    except Exception:
        pass
    return None, '시간 초과 (줄이 김)'


def horde_run(cfg, desc, person, who, look, hs):
    """목록의 호드 줄들을 묶어서: 이름 맞추기 → Flux 끼리 / 나머지 끼리 한 번씩 (각 묶음 안에서는 비어 있는 서버가 아무 모델로) → 'horde' 만 있으면 아무 모델"""
    names = [m.split(':', 1)[1].strip() for m in hs if ':' in m and m.split(':', 1)[1].strip()]
    names = horde_resolve(names) if names else []
    kinds = []                                     # 설정이 다른 종류끼리 따로 묶음 (목록에 먼저 나온 종류부터): flux · pony · 나머지 SDXL
    for n in names:
        if horde_kind(n) not in kinds:
            kinds.append(horde_kind(n))
    groups = [[n for n in names if horde_kind(n) == k] for k in kinds]
    if any(':' not in m or not m.split(':', 1)[1].strip() for m in hs):
        groups.append([])                          # 그냥 'horde' 줄 = 아무 모델
    pos, neg = horde_prompt(cfg, desc, person, who, look)
    errs = []
    for g in groups:
        img, why = horde_image(cfg, pos, neg, g)
        if img:
            return img, why, errs
        errs.append(f"horde[{', '.join(g) or '아무 모델'}]: {why}")
    return None, '', errs


def img_world(cfg, desc):
    """사진도 메인 프롬프트 · 캐릭터 · 세계관 · (사진 설명에 나온) 로어북에 맞게. 앞부분만 짧게"""
    pr, out = cfg.get('prompt') or {}, []
    for k, lb in (('main', 'Main prompt'), ('character', 'Character'), ('scenario', 'World / situation')):
        v = names(cfg, str(pr.get(k) or '').strip())
        if v:
            out.append(f'[{lb}]\n{clip(v, 900)}')
    try:
        lb = lorebook(cfg, desc)
    except Exception:
        lb = ''
    if lb:
        out.append('[Lorebook]\n' + clip(lb, 1200))
    if not out:
        return ''
    return ('STORY CONTEXT (for consistency only, do not draw this text): the photo happens inside this story world. '
            'Era, country, place, culture, jobs, clothing, props and mood must fit it. Never put people in a photoshoot set, dressing room, '
            'backstage, makeup room, studio, stage or costume unless the scene itself says so; show ordinary real life in this world.\n' + '\n\n'.join(out))


def img_notes(cfg):
    v = names(cfg, str(C(cfg, 'img_note') or '').strip())
    return f'MUST FOLLOW these notes from the user (they override anything above): {clip(v, 800)}' if v else ''


def gemini_image(cfg, desc, ref=None, person=True, who=None, look=None):
    """나노바나나 등 Gemini 이미지 모델로 사진 한 장 → (bytes, 모델) | (None, '')
    ref: 캐릭터 프로필 사진 (사진에 캐릭터가 나올 때 같은 사람으로 보이게)"""
    if os.environ.get('AI_MOCK'):
        return (base64.b64decode(os.environ['AI_MOCK_IMG']), 'mock') if os.environ.get('AI_MOCK_IMG') else (None, '')
    name = who or C(cfg, 'ai_name')
    look = str(C(cfg, 'feed_look') if look is None else look or '').strip()
    look_txt = look if person else ''
    parts = [{'text': IMG_RULE.replace('{desc}', desc)}] + [{'text': x} for x in [img_notes(cfg)] if x]
    if not person:                  # 후면 카메라 사진: 찍는 사람은 안 나옴, 외형 · 참고 사진도 안 씀
        parts = [{'text': 'Shot with the phone\'s REAR camera by the person posting. The photographer does not appear in the photo (at most a hand). '
                          'Do not add any person unless the scene explicitly describes one.'}] + parts
        look = ''
    if look:
        parts = [{'text': f"Fixed appearance of {name} (always keep exactly this when {name} appears in the photo): {look[:800]}"}] + parts
    refs = ref if isinstance(ref, list) else ([ref] if ref else [])
    if refs:
        parts = [{'inlineData': {'mimeType': 'image/jpeg', 'data': x}} for x in refs] + \
                [{'text': f"The person in {'these reference images' if len(refs) > 1 else 'this reference image'} is {name}. If {name} appears in the photo, keep the same face and look. "
                          "If a reference is a drawing, anime or illustration, do NOT copy its art style: show them as a real human in a real photo with the same hair, features and vibe. "
                          "If the scene does not show them, ignore the references."}] + parts
    wd = img_world(cfg, desc)
    if wd:
        parts = [{'text': wd}] + parts
    body = {'contents': [{'role': 'user', 'parts': parts}],
            'generationConfig': {'responseModalities': ['TEXT', 'IMAGE'], 'imageConfig': {'aspectRatio': '4:5'}},
            'safetySettings': SAFETY}
    errors, hdone, ml = [], False, img_models(cfg)
    for model in ml:
        if model.lower().startswith('horde'):          # AI Horde: 참고 사진은 못 씀 (글로만). 호드 줄은 처음 나올 때 다 묶어서 한 번에
            if hdone:
                continue
            hdone = True
            img, why, errs = horde_run(cfg, desc, person, who or C(cfg, 'ai_name'), look_txt, [m for m in ml if m.lower().startswith('horde')])
            errors += errs
            if img:
                use_note(why, {}, img=1)
                return img, why
            continue
        for name, kind, cred in api_keys():
            url, head = endpoint(kind, cred, model)
            req = urllib.request.Request(url, data=json.dumps(body).encode(), method='POST', headers={'Content-Type': 'application/json', **head})
            try:
                with urllib.request.urlopen(req, timeout=180) as r:
                    data = json.loads(r.read())
                got = any((p.get('inlineData') or p.get('inline_data') or {}).get('data') for p in ((data.get('candidates') or [{}])[0].get('content') or {}).get('parts') or [])
                use_note(model, data.get('usageMetadata'), img=1 if got else 0)
                for p in ((data.get('candidates') or [{}])[0].get('content') or {}).get('parts') or []:
                    d = p.get('inlineData') or p.get('inline_data')
                    if d and d.get('data'):
                        return base64.b64decode(d['data']), model
                errors.append(f'{model} {name}: 그림 없음')
                break                                 # 거절이면 다른 키로 해도 같음 → 다음 모델
            except urllib.error.HTTPError as e:
                errors.append(f'{model} {name}: HTTP {e.code}')
                if e.code in (400, 403, 404):
                    break
            except Exception as e:
                errors.append(f'{model} {name}: {type(e).__name__}')
    v = vertex_token() if not os.environ.get('AI_MOCK') else None
    if v and any('VERTEX' in e and 'HTTP 403' in e for e in errors):   # 버텍스 global 이 결제 · 지역 문제로 막히면 us-central1 의 2.5 이미지로 한 번 더
        fm = 'gemini-2.5-flash-image'
        url, head = endpoint('vertex', (v[0], v[1], 'us-central1'), fm)
        try:
            req = urllib.request.Request(url, data=json.dumps(body).encode(), method='POST', headers={'Content-Type': 'application/json', **head})
            with urllib.request.urlopen(req, timeout=180) as r:
                data = json.loads(r.read())
            use_note(fm, data.get('usageMetadata'), img=1)
            for p in ((data.get('candidates') or [{}])[0].get('content') or {}).get('parts') or []:
                d = p.get('inlineData') or p.get('inline_data')
                if d and d.get('data'):
                    return base64.b64decode(d['data']), fm
            errors.append(f'{fm} VERTEX@us-central1: 그림 없음')
        except urllib.error.HTTPError as e:
            errors.append(f'{fm} VERTEX@us-central1: HTTP {e.code}')
        except Exception as e:
            errors.append(f'{fm} VERTEX@us-central1: {type(e).__name__}')
    print('[이미지 못 만듦] ' + ' / '.join(errors[-6:]))      # 오류 종류만 (내용 아님)
    for e in errors[-8:]:                                       # 사용량 화면의 빨간 줄로도 (모델 · 오류 종류만)
        m, _, why = e.partition(': ')
        if m.startswith('horde['):
            USAGE.append({'model': m[6:-1][:60] or 'AI Horde', 'fail': ('Horde · ' + why)[:60]})
        else:
            mn, _, key = m.partition(' ')
            USAGE.append({'model': mn[:60], 'fail': ('사진 · ' + (key.replace('VERTEX@', '버텍스(') + ')' if key.startswith('VERTEX@') else key) + ' · ' + why)[:60]})
    IMG_ERR[:] = errors[-3:]
    return None, ''


def make_myimg(cfg, desc, action, rid):
    """내가 카톡으로 보낼 사진 · 게시물에 올릴 사진을 나노바나나로 (설정의 내 외형 · 사진 주의사항 · 세계관).
    결과는 store['img_mine'] 에 {id, path} — 사이트가 찾아서 미리 보여 주고, 쓰면 그 경로를 그대로 씀"""
    desc, rid = clip(str(desc or '').strip(), 600), re.sub(r'[^A-Za-z0-9_-]', '', str(rid or ''))[:40]
    if not desc or not rid:
        sys.exit('어떤 사진인지 적어 주세요.')
    me = action == 'me'
    rec = {'id': rid, 'at': stamp()}
    img, im = gemini_image(cfg, desc, None, person=me, who=C(cfg, 'user_name'), look=str(C(cfg, 'user_look') or '') if me else '')
    if not img:
        rec['fail'] = 1
        rec['why'] = ' / '.join(IMG_ERR)[:240]
        return {'img_mine': rec}
    p = 'data/images/feed/' + os.urandom(10).hex() + '.enc'
    rec.update(path=p, model=im)
    log('[내 사진 만듦]')
    return {'img_mine': rec, 'files': {p: seal(img)}}


def profile_ref(cfg):
    """사진 참고용: 설정의 외형 참고 사진 (최대 3장), 없으면 프사"""
    ps = [p for p in (cfg.get('feed_refs') or []) if isinstance(p, str) and p.startswith('data/images/') and '..' not in p][:3] or \
         ([cfg['ai_photo']] if cfg.get('ai_photo') else [])
    out = []
    for p in ps:
        try:
            with open(path(p), encoding='utf-8') as f:
                out.append(base64.b64encode(unseal(f.read())).decode())
        except Exception:
            pass
    return out


# 게시물 사진 종류: 셀카만 계속 올리지 않게 골고루 (최근 2개와 같은 종류는 피함). (키, 설명, 비중, 캐릭터가 나오는지)
SHOTS = [
    ('scene', '후면 카메라로 찍은 풍경 · 하늘 · 거리 · 노을 · 창밖 사진. 사람은 안 나오고 찍는 {ai}도 안 나와', 3, False),
    ('food', '후면 카메라로 찍은 음식 · 음료 · 디저트 사진 (위에서 또는 비스듬히. 손 정도만 살짝 나와도 됨)', 3, False),
    ('thing', '후면 카메라로 찍은 물건 사진: 책상 위 · 산 것 · 책 · 소품 · 꽃다발 등 (사람 안 나옴)', 2, False),
    ('place', '후면 카메라로 찍은 장소 사진: 카페 · 가게 · 방 · 전시 · 공연 · 운동하는 곳 등 (얼굴 안 나옴)', 2, False),
    ('nature', '후면 카메라로 찍은 동물 · 꽃 · 나무 · 바다 같은 자연 사진', 1, False),
    ('selfie', '{ai}의 셀카나 거울 셀카 (얼굴이 나옴)', 1.5, True),
    ('other', '다른 사람이 찍어 준 {ai}의 사진 (전신 · 옆모습 · 뒷모습 등)', 1, True),
]


def pick_shot(olds):
    recent = [p.get('shot') for p in olds[-2:]]
    pool = [x for x in SHOTS if x[0] not in recent] or SHOTS
    return random.choices(pool, weights=[x[2] for x in pool])[0]


PERSON_RE = re.compile(r'셀카|셀피|selfie|거울|내\s*얼굴|내\s*모습|찍어\s*준|찍어줬|나\s*(?:사진|모습)|전신|옷\s*입은|코디|오늘\s*의\s*나', re.I)


def chat_photos(cfg, rows):
    """카톡에서 캐릭터가 보낸 (사진: 설명) 말풍선을 나노바나나로 진짜 사진으로 (설정에서 켰을 때, 한 번에 1장).
    → 저장할 파일 {경로: 잠근 내용}. 실패하면 예전처럼 사진 카드로 남음"""
    if not C(cfg, 'chat_img'):
        return {}
    out = {}
    for row in rows:
        m = PHOTO.fullmatch((row.get('text') or '').strip())
        if not m or row.get('img'):
            continue
        desc = m.group(1).strip()
        person = bool(PERSON_RE.search(desc)) or C(cfg, 'ai_name') in desc
        img, im = gemini_image(cfg, desc, profile_ref(cfg) if person else None, person=person)
        if img:
            p = 'data/images/feed/' + os.urandom(10).hex() + '.enc'
            row.update(img=p, img_model=im)
            out[p] = seal(img)
            log('[카톡 사진 만듦]')
        break
    return out


def make_post(store, cfg, hint=''):
    t = now()
    day = t.strftime('%Y-%m-%d')
    retry = {'feed_next': stamp(t + timedelta(hours=3))}
    olds = [p for p in feed_list(store) if p.get('by') == 'ai']
    old_block = '\n'.join(f"- {p['at'][:10]} {clip(p.get('text') or '', 60)} (사진: {clip(p.get('photo') or '', 40)})" for p in reversed(olds[-15:])) or '(없음 — 이번이 처음)'
    shot = pick_shot(olds)
    nw = store.get('now') or {}
    now_line = ' · '.join(x for x in (nw.get('doing'), nw.get('place'), nw.get('mood')) if x)
    when = f"{date_label(day)} {part_of_day(t.hour)} {t.strftime('%H:%M')}" + (' (주말)' if t.weekday() >= 5 else ' (평일)')
    prompt = (fix_josa(f"# 지금 시각 (가장 중요)\n{when}\n\n") + weather_block(cfg, '사진 · 글이 이 실제 날씨와 맞게.') +
              (f"# 지금 {C(cfg, 'ai_name')}의 모습\n{now_line}\n\n" if now_line else '') +
              f"# 기억\n{memory(store)}\n\n# 최근 대화\n{history(store, cfg, 20, 3) or '(최근 대화 없음)'}\n\n" +
              (f"# {C(cfg, 'ai_name')}의 고정 외형 (사진에 {C(cfg, 'ai_name')}이(가) 나오면 이 모습 그대로)\n{clip(str(C(cfg, 'feed_look')), 800)}\n\n" if str(C(cfg, 'feed_look') or '').strip() else '') +
              f"# 이번 사진 종류 (꼭 이렇게)\n{names(cfg, shot[1])}. 지금 상황 · 하는 일에 어울리는 구체적인 장면으로. photo 설명도 이 종류에 맞게.\n\n" +
              (f"# {C(cfg, 'user_name')}이(가) 채팅으로 부탁한 게시물 (꼭 이 내용으로, 캐릭터답게. 사진 종류보다 이게 먼저. 긴 글 · 에세이를 부탁받았으면 caption에 그 글 전체를 다 써 (2000자까지). 최근 대화에 이미 쓴 글이 있으면 그대로 옮겨)\n{clip(hint, 2000)}\n\n" if hint else '') +
              f"# 예전에 올린 게시물 (최근 것이 위) — 이것들과 비슷하면 안 됨\n{old_block}\n\n"
              f"# 할 일\n{names(cfg, P_plus(cfg, 'post', POST_RULE))}{feed_lang_rule(cfg)}\n" + note(cfg))
    sp = system_prompt(cfg, scan_text(store, cfg))
    d, model = {}, ''
    for _ in range(2):
        try:
            text, model = gemini(models(cfg, 'light'), sp, prompt, think_level=think(cfg, 'chat'), **gen(cfg, 'chat'))
            m = re.search(r'\{[\s\S]*\}', regex(cfg, text) or '')
            d = json.loads(m.group(0)) if m else {}
        except (SystemExit, Exception) as e:
            print(f'[게시물 못 올림] {type(e).__name__}: {str(getattr(e, "code", "") or e)[:300]}')
            return retry
        cap = str(d.get('caption') or '').strip()
        if cap and not any(too_similar(cap, p.get('text') or '') for p in olds[-30:]):
            break
        d = {}
    cap, desc = clip(str(d.get('caption') or '').strip(), 2200 if hint else 500), clip(str(d.get('photo') or '').strip(), 300)
    if not cap and not desc:
        print('[게시물 못 올림] 빈 답이거나 예전 것과 너무 비슷함')
        return retry
    post = {'id': new_id('p'), 'by': 'ai', 'at': stamp(t), 'text': cap, 'photo': desc, 'likes': [], 'comments': [], 'model': model, 'shot': shot[0]}
    tr = feed_tr(cfg, [cap])[0] if cap else None
    if tr:
        post['tr'] = tr
    out = {'post_new': post, 'feed_next': post_next(t)}
    if C(cfg, 'feed_img') and desc:
        img, im = gemini_image(cfg, desc, profile_ref(cfg) if shot[3] else None, person=shot[3])
        if img:
            p = 'data/images/feed/' + os.urandom(10).hex() + '.enc'
            post.update(img=p, img_model=im)
            out['files'] = {p: seal(img)}             # 저장할 때 같이 씀 (실행 사이 최신본으로 바꿔도 안 사라지게)
    log('[게시물 올림]')
    return out


PROF_RULE = ('{ai}이(가) {user}와(과) 둘만 보는 비공개 인스타그램 계정의 자기 프로필을 꾸며. 성격 · 요즘 관심사 · 둘의 관계가 은근히 드러나게.\n'
             '- name: 프로필에 보이는 이름 (본명이나 별명, 이모지 0~1개)\n'
             '- handle: 사용자 이름. 영어 소문자 · 숫자 · 마침표(.) · 밑줄(_)만, 4~20자\n'
             '- bio: 소개 1~3줄 (줄바꿈은 \\n). 이모지 써도 됨. 150자 이내\n'
             'JSON 하나만 출력: {"name": "...", "handle": "...", "bio": "..."}')


def make_feedprof(store, cfg):
    cur = (store.get('feed_prof') or {}).get('ai') or {}
    prompt = (f"# 기억\n{memory(store)}\n\n# 최근 대화\n{history(store, cfg, 20, 7) or '(최근 대화 없음)'}\n\n" + feed_block(store, cfg, 5) +
              f"# 지금 프로필\n이름: {cur.get('name') or '(없음)'} / 사용자 이름: {cur.get('handle') or '(없음)'} / 소개: {cur.get('bio') or '(없음)'}\n\n"
              f"# 할 일\n{names(cfg, PROF_RULE)}{feed_lang_rule(cfg)}\n" + note(cfg))
    try:
        text, model = gemini(models(cfg, 'light'), system_prompt(cfg, scan_text(store, cfg)), prompt, think_level=think(cfg, 'chat'), **gen(cfg, 'chat'))
        m = re.search(r'\{[\s\S]*\}', regex(cfg, text) or '')
        d = json.loads(m.group(0)) if m else {}
    except (SystemExit, Exception) as e:
        print(f'[프로필 못 꾸밈] {type(e).__name__}: {str(getattr(e, "code", "") or e)[:300]}')
        return {}
    out = {'name': clip(str(d.get('name') or '').strip(), 30), 'handle': re.sub(r'[^a-z0-9._]', '', str(d.get('handle') or '').lower())[:30],
           'bio': str(d.get('bio') or '').replace('\\n', '\n').strip()[:150]}
    out = {k: v for k, v in out.items() if v}
    if not out:
        print('[프로필 못 꾸밈] 빈 답')
        return {}
    log('[프로필 꾸밈]')
    return {'feed_prof': {'ai': out}}


def sb_zposts(store, cfg):
    """zzunsta 에서 이 사이트 계정(유저 · 캐릭터)으로 올린 게시물 중 아직 내 피드에 없는 것 → 내 피드 모양으로"""
    if not sb_key(cfg):
        return []
    st = sb_state(cfg)
    if not st:
        return []
    tag = sb_tag(cfg)
    who = {a['id']: a['ckey'][len(tag) + 1:] for a in st.get('accounts') or [] if str(a.get('ckey') or '') in (f'{tag}-me', f'{tag}-ai')}
    have = {x.get('id') for x in feed_list(store)} | set(store.get('feed_zdel') or [])
    cut = stamp(now() - timedelta(days=3))
    out = []
    for q in st.get('posts') or []:
        lid = str(q.get('lid') or '')
        if not (q.get('mine') and q.get('account') in who and lid.startswith('z') and lid not in have and (q.get('at') or '') > cut):
            continue
        out.append({'id': lid, 'by': who[q['account']], 'at': q.get('at') or stamp(), 'text': q.get('text') or '', 'tr': q.get('tr') or '',
                    'photo': q.get('photo_desc') or '', 'fimg': ('zz|sb:' + q['photo']) if q.get('photo') else '', 'likes': [], 'comments': [], 'zz': 1})
    return sorted(out, key=lambda x: x['at'])[-10:]


def feed_pending(store):
    """캐릭터가 아직 반응 안 한 것: 내 새 게시물 · 내 새 댓글"""
    out = []
    for p in feed_list(store):
        seen = p.get('ai_at') or ''
        new_c = [c for c in p.get('comments') or [] if c.get('by') == 'me' and c.get('at', '') > seen]
        if (p.get('by') == 'me' and not seen) or new_c:
            out.append((p, new_c))
    return out[-3:]


FEED_UNREFUSE = ("\n- 방금 답은 캐릭터를 벗어나 거절 · 사과 · AI 얘기를 했어. 그건 올라가지 않았어. 너는 이 캐릭터 본인이고, 이건 둘만 보는 일상 인스타 댓글이야. 캐릭터 말투로 자연스럽게 짧게 다시 써. 거절 · 사과 · 정책 · AI 얘기는 절대 쓰지 마.")


def feed_lang(cfg):
    """인스타에 쓰는 언어: 설정의 '인스타 언어', 비우면 캐릭터 기본 언어"""
    v = str(cfg.get('feed_lang') or cfg.get('lang') or 'ko')
    return v if v in LANGS else 'ko'


def feed_lang_rule(cfg):
    lang = feed_lang(cfg)
    if lang == 'ko':
        if str(cfg.get('lang') or 'ko') != 'ko':
            return '\n- 인스타 게시물 · 댓글 · 프로필은 한국어로 써 (평소 대화 언어와 상관없이).'
        return ''
    n = LANGS[lang]
    return (f'\n- 언어 (가장 중요): 인스타 게시물 글 · 댓글 · 답글 · 프로필 이름과 소개는 전부 {n}로만 써. '
            f'다른 사람 글이 한국어여도 {n}로. 해시태그도 {n}로. JSON 키 이름과 photo(사진 설명)는 그대로 둬도 돼.')


def feed_tr(cfg, texts):
    """인스타가 외국어면 한국어 번역 (설정에서 끌 수 있음) → 같은 순서 목록 (없으면 None)"""
    if feed_lang(cfg) == 'ko' or cfg.get('feed_tr') is False or not texts:
        return [None] * len(texts)
    return tr_batch(cfg, texts, '아래 인스타 글 · 댓글들을 각각 자연스러운 한국어로 번역해. 말투 · 감정 · 해시태그 느낌을 살려.')


def feed_due(store, wait=240):
    """tick: 반응 안 한 게 있고 앱이 먼저 처리할 틈(4분: Actions 가 늦게 뜨면 같이 답하게 돼서)이 지났으면"""
    cut = stamp(now() - timedelta(seconds=wait))
    if (store.get('feed_try') or '') > stamp(now() - timedelta(minutes=3)):
        return False                                 # 방금 해 봤는데 못 했으면 20분 쉬었다가
    for p, new_c in feed_pending(store):
        last = max([p['at']] + [c['at'] for c in new_c])
        if last <= cut:
            return True
    return False


def make_feed(store, cfg):
    """내 게시물 · 댓글 반응 + 친구가 내 캐릭터에게 단 댓글에 답글"""
    out = {}
    try:                                            # zzunsta 에서 올린 내 글 → 내 피드로 가져와서 캐릭터가 바로 반응
        imp = sb_zposts(store, cfg)
    except Exception as e:
        imp = []
        print(f'[zzunsta 글 못 가져옴] {type(e).__name__}')
    if imp:
        store['feed'] = sorted(feed_list(store) + imp, key=lambda x: x.get('at') or '')
        out['feed_imp'] = imp
    try:
        out.update(make_feed_friends(store, cfg))
    except Exception as e:
        print(f'[친구 답글 못 함] {type(e).__name__}')
    if feed_pending(store) or not out:
        mine = make_feed_own(store, cfg)
        if out.get('feed_fr'):
            mine.pop('feed_try', None)
        out.update(mine)
    return out


def make_feed_own(store, cfg):
    todo = feed_pending(store)
    if not todo:
        log('[피드] 반응할 게 없어요')
        return {}
    sp = system_prompt(cfg, scan_text(store, cfg))
    t = now()
    res = []
    for p, new_c in todo:
        imgs = []
        if p.get('img'):
            try:
                with open(path(p['img']), encoding='utf-8') as f:
                    imgs = [('image/jpeg', base64.b64encode(unseal(f.read())).decode())]
            except OSError:
                log('[사진 못 읽음]')
        ph = '(첨부한 사진)' if imgs else (f"(사진: {p['photo']})" if p.get('photo') else '(사진 없음)')
        likes = ', '.join(feed_who(cfg, x) for x in p.get('likes') or []) or '(아직 없음)'
        cms = '\n'.join(f"[{c['id']}] {feed_who(cfg, c['by'])}" + (f" (↳ {c['to']}에 답글)" if c.get('to') else '') + f": {c['text']}"
                        for c in p.get('comments') or []) or '(아직 없음)'
        news = (['- ' + feed_who(cfg, 'me') + '이(가) 이 게시물을 새로 올렸어'] if p.get('by') == 'me' and not p.get('ai_at') else []) + \
               [f"- 새 댓글 [{c['id']}] {c['text']}" for c in new_c]
        prompt = (fix_josa(f"# 지금\n{date_label(t.strftime('%Y-%m-%d'))} {t.strftime('%H:%M')}\n\n") +
                  f"# 기억\n{memory(store)}\n\n# 최근 대화\n{history(store, cfg, 12, 2) or '(최근 대화 없음)'}\n\n"
                  f"# 게시물 (올린 사람: {feed_who(cfg, p['by'])}, {p['at'][:16].replace('T', ' ')})\n글: {p.get('text') or '(글 없음)'}\n사진: {ph}\n마음: {likes}\n\n"
                  f"# 댓글 (오래된 것부터, [id] 이름: 내용)\n{cms}\n\n# 새로 온 것 (여기에 반응)\n" + fix_josa('\n'.join(news)) + '\n\n'
                  f"# 할 일\n{names(cfg, P_plus(cfg, 'feed', FEED_RULE))}{feed_lang_rule(cfg)}\n" + note(cfg))
        d = None
        for _ in range(3):                            # JSON 이 깨져 오거나 거절하면 다시
            text = ''
            try:
                text, model = gemini(models(cfg, 'light'), sp, prompt, think_level=think(cfg, 'chat'), images=imgs, **gen(cfg, 'chat'))
                m = re.search(r'\{[\s\S]*\}', regex(cfg, text) or '')
                d = json.loads(m.group(0)) if m else None
            except (SystemExit, Exception) as e:
                print(f'[피드 반응 못 함] {type(e).__name__}')
                SPENT.clear()
            if refused(text):                         # 거절 · 사과 문구는 댓글로 안 씀
                print('[피드 반응 못 함] 거절')
                d, text = None, ''
                if FEED_UNREFUSE not in prompt:
                    prompt += FEED_UNREFUSE
                continue
            if isinstance(d, dict):
                break
            raw = re.sub(r'```\w*|```', '', regex(cfg, text or '') if text else '').strip()
            if raw and not raw.startswith('{'):      # JSON 대신 댓글 글만 왔으면 그걸 댓글로
                d = {'like': True, 'comments': [{'to': new_c[-1]['id'] if new_c else '', 'text': raw}]}
                break
        if not isinstance(d, dict):
            print('[피드 반응 못 함] 형식')
            continue
        ids = {c['id'] for c in p.get('comments') or []}
        cm = []
        for c in (d.get('comments') if isinstance(d.get('comments'), list) else [])[:4]:
            txt = clip(re.sub(r'(@[\w.가-힣]+)(\s+\1)+(?![\w.가-힣])', r'\1', re.sub(r'\s+', ' ', str((c or {}).get('text') or ''))).strip(), 300) if isinstance(c, dict) else ''
            if txt:
                to = str(c.get('to') or '').strip().strip('[]')
                cm.append({'id': new_id('c'), 'by': 'ai', 'text': txt, 'at': stamp(), **({'to': to} if to in ids else {'to': new_c[-1]['id']} if new_c and not (p.get('by') == 'me' and not p.get('ai_at')) else {})})
        for c, tr in zip(cm, feed_tr(cfg, [c['text'] for c in cm])):
            if tr:
                c['tr'] = tr
        upto = max([p['at']] + [c['at'] for c in new_c])
        res.append({'pid': p['id'], 'like': bool(d.get('like')) and p.get('by') != 'ai', 'comments': cm, 'upto': upto})
    return {'feed_ai': res} if res else {'feed_try': stamp()}


# ---------------------------------------------------------------- 피드 친구: 친구가 내 캐릭터에게 단 댓글에 캐릭터가 답글
#   친구 공유 파일(공개 저장소 data/share/feed.enc, 친구 코드의 열쇠로 잠김)을 읽어서
#   ① 내 캐릭터 게시물에 친구가 단 댓글 · ② 내 캐릭터 댓글에 친구가 단 답글을 찾아 답글을 닮
#   답글은 내 게시물이면 그 게시물 댓글에, 친구 게시물이면 feed_acts 에 → 공유 파일도 바로 새로 씀(앱을 안 열어도 친구에게 보임)
SHARE = 'data/share/feed.enc'
FRIEND_RULE = ('인스타그램에서 {user}의 친구 {friend}이(가) {ai}에게 댓글을 달았어. {ai}로서 답글을 달아.\n'
               'JSON 하나만 출력: {"comments": [{"to": "답할 댓글 id", "text": "답글"}]}\n'
               '- 새로 온 댓글마다 하나씩 답글 (to 에 그 댓글 id).\n'
               '- {friend}은(는) {user}의 친구야. 캐릭터 성격대로 (로어북에 둘의 관계가 있으면 그 관계대로, 없으면 {user}에게보다는 조금 거리를 둔 말투로). 짧게 (한두 문장), 인스타 댓글 말투로.\n'
               '- 이미 한 말을 되풀이하지 마.')
SELF_RULE = ('인스타그램에서 {user}이(가) (다른 계정으로) {ai}의 게시물이나 댓글에 댓글을 달았어. {ai}로서 답글을 달아.\n'
             'JSON 하나만 출력: {"comments": [{"to": "답할 댓글 id", "text": "답글"}]}\n'
             '- 새로 온 댓글마다 하나씩 답글 (to 에 그 댓글 id).\n'
             '- {user} 본인이야. 평소 {user}를 대하는 그대로, 캐릭터 말투로. 짧게 (한두 문장), 인스타 댓글 말투로.\n'
             '- 이미 한 말을 되풀이하지 마.')
FRIEND_POST_RULE = ('인스타그램에서 {user}의 친구 {friend}이(가) 새 게시물을 올렸어. {ai}가 보고 반응해.\n'
                    'JSON 하나만 출력: {"like": true, "comments": [{"text": "댓글"}]}\n'
                    '- 댓글은 0~1개. 친분도가 낮거나 할 말이 없으면 comments 를 빈 목록으로 (마음만), 마음도 누르기 싫으면 like 를 false 로.\n'
                    '- 둘의 관계 · 친분도대로 거리감을 맞춰. 짧게 (한두 문장), 인스타 댓글 말투로. 사진이 있으면 사진 얘기도.')
SELF_POST_RULE = ('인스타그램에서 {user}이(가) (다른 계정으로) 새 게시물을 올렸어. {ai}가 보고 반응해.\n'
                  'JSON 하나만 출력: {"like": true, "comments": [{"text": "댓글"}]}\n'
                  '- 댓글은 보통 1개 (정말 할 말이 많을 때만 2개). 굳이 안 달아도 될 것 같으면 comments 를 빈 목록으로 (마음만).\n'
                  '- {user} 본인 게시물이야. 평소 {user}를 대하는 그대로, 캐릭터 말투로. 짧게 (한두 문장), 인스타 댓글 말투로. 사진이 있으면 사진 얘기도.\n'
                  '- 다른 사람 댓글이 이미 있으면 그것도 보고, 같은 말은 되풀이하지 마.')
FRIEND_PC_RULE = ('인스타그램에서 {user}의 게시물에 {user}의 친구 {friend}이(가) 댓글을 달았어. {ai}도 이 게시물을 보고 있어.\n'
                  'JSON 하나만 출력: {"comments": [{"to": "답할 댓글 id", "text": "답글"}]}\n'
                  '- {ai}가 끼어들 만한 댓글에만 답글 (to 에 그 댓글 id): {ai}를 부르거나 {ai} 얘기를 하거나, {user}를 놀리거나 챙기거나, {ai}도 한마디 할 만한 것.\n'
                  '- 굳이 끼어들 필요 없으면 {"comments": []} (전부 답할 필요 없음).\n'
                  '- 친구마다 캐릭터 성격대로 (로어북에 둘의 관계가 있으면 그 관계대로, 없으면 {user}에게보다는 조금 거리를 둔 말투로). 짧게 (한두 문장), 인스타 댓글 말투로.\n'
                  '- 이미 한 말을 되풀이하지 마.')


TAG_RULE = ('인스타그램에서 {friend}이(가) 댓글로 {ai}를 @태그했어 (불렀어). {ai}로서 답글을 달아.\n'
            'JSON 하나만 출력: {"comments": [{"to": "답할 댓글 id", "text": "답글"}]}\n'
            '- 새로 온 댓글마다 하나씩 답글 (to 에 그 댓글 id).\n'
            '- 누가 왜 불렀는지 게시물 · 댓글 흐름을 보고 알맞게. 캐릭터 성격대로 (로어북에 관계가 있으면 그 관계대로, {user} 본인이면 평소대로, 모르는 사람이면 조금 거리를 둔 말투로). 짧게 (한두 문장), 인스타 댓글 말투로.\n'
            '- 이미 한 말을 되풀이하지 마.')
TAG_POST_RULE = ('인스타그램에서 {friend}이(가) 게시물 글에 {ai}를 @태그했어. {ai}가 보고 그 게시물에 댓글을 달아.\n'
                 'JSON 하나만 출력: {"comments": [{"text": "댓글"}]}\n'
                 '- 댓글은 1개. 왜 태그됐는지 글 · 사진을 보고 알맞게.\n'
                 '- 캐릭터 성격대로 (로어북에 관계가 있으면 그 관계대로, {user} 본인이면 평소대로, 모르는 사람이면 조금 거리를 둔 말투로). 짧게 (한두 문장), 인스타 댓글 말투로.\n'
                 '- 다른 사람 댓글이 이미 있으면 그것도 보고, 같은 말은 되풀이하지 마.')


FRIEND_PC_ALL = ('인스타그램에서 {user}의 게시물에 {user}의 친구 {friend}이(가) 댓글을 달았어. {ai}도 이 게시물을 보고 있어 ({user}의 게시물이니 {user} 편에서).\n'
                 'JSON 하나만 출력: {"comments": [{"to": "답할 댓글 id", "text": "답글"}]}\n'
                 '- 새로 온 댓글마다 답글을 하나씩 달아 (to 에 그 댓글 id). 친구 본인이 쓴 댓글이든 친구의 캐릭터가 쓴 댓글이든 똑같이.\n'
                 '- 이모지 하나뿐인 댓글처럼 정말 답할 거리가 없는 것만 빼도 돼.\n'
                 '- 필요하면 @아이디 로 그 사람을 불러.\n'
                 '- 친구마다 캐릭터 성격대로 (로어북에 둘의 관계가 있으면 그 관계대로, 없으면 {user}에게보다는 조금 거리를 둔 말투로). 짧게 (한두 문장), 인스타 댓글 말투로.\n'
                 '- 이미 한 말을 되풀이하지 마.')


def _key(k):
    raw = base64.b64decode(k + '=' * (-len(k) % 4))
    if len(raw) != 32:
        raise ValueError('key')
    return AESGCM(raw)


def seal_with(k, data: bytes) -> str:
    iv = os.urandom(12)
    return TXT + base64.b64encode(iv + _key(k).encrypt(iv, data, None)).decode()


def unseal_with(k, text: str) -> bytes:
    raw = base64.b64decode(text.strip()[len(TXT):])
    return _key(k).decrypt(raw[:12], raw[12:], None)


def fcmt_lv(cfg):
    """남의 게시물에 댓글 다는 빈도 (설정 · 기본 보통)"""
    try:
        return max(0, min(3, int(share_cfg(cfg).get('fc', 2))))
    except (TypeError, ValueError):
        return 2


def share_cfg(cfg):
    x = cfg.get('feed_share')
    return x if isinstance(x, dict) else {}


def friends_fetch(cfg):
    """팔로우한 친구들 공유 파일 (공개 저장소 raw). {친구 id: 내용}"""
    out = {}
    my = share_cfg(cfg).get('id')
    t0 = time.time()
    for fr in (cfg.get('feed_friends') or [])[:30]:
        if time.time() - t0 > 60:                 # 5분 안에 끝나야 하는 확인 작업이라 1분 넘으면 그만
            break
        try:
            if not re.fullmatch(r'[\w.-]+/[\w.-]+', str(fr.get('r') or '')):
                continue
            url = f"https://raw.githubusercontent.com/{fr['r']}/{urllib.parse.quote(str(fr.get('b') or 'main'))}/{SHARE}?t={int(time.time())}"
            with urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'feed-client'}), timeout=10) as res:
                d = json.loads(unseal_with(fr['k'], res.read().decode()).decode())
            if isinstance(d, dict) and re.fullmatch(r'[a-z0-9]+', str(d.get('id') or ''), re.I) and d['id'] != my and not d.get('off'):
                out[d['id']] = d
        except Exception as e:
            print(f'[친구 피드 못 읽음] {type(e).__name__}')
    try:
        out.update(sb_fdata(cfg))                  # 공용 서버 친구
    except Exception as e:
        print(f'[피드 서버 못 읽음] {type(e).__name__}')
    return out


# ---------------------------------------------------------------- 공용 피드 서버 (Supabase): 캐릭터는 로그인 대신 '캐릭터 키'로 bot_* 함수만 씀
#   키는 앱이 로그인할 때 만들어서 내 설정(잠김)의 feed_sb.bot 에 넣어 둠 (서버엔 키의 해시만). GitHub Secret FEED_BOT_KEY 가 있으면 그걸 먼저
#   서버 친구 게시물 · 댓글을 친구 공유 파일과 같은 모양(fdata)으로 바꿔서 기존 친구 답글 코드를 그대로 씀
SB_URL = os.environ.get('SB_URL') or 'https://deduzyzoumbinwynwejz.supabase.co'
SB_KEY = 'sb_publishable_TqVe7LddWfTfW8lZ4BJq4A_aMZkMkgj'
_SB = {}
DM_RULE = ('인스타그램 디엠(DM)이야. {ai}로서 {other}에게 디엠 답장을 써.\n'
           '- 진짜 디엠처럼 짧게: 한두 문장짜리 메시지 1~3개. 메시지마다 줄을 바꿔 (빈 줄 없이).\n'
           '- 캐릭터 성격 · 말투 그대로. {other_how}\n'
           '- 이미 한 말을 되풀이하지 마. 이름표(이름:)나 따옴표 없이 메시지 내용만.')
DM_START = ('인스타그램 디엠(DM)이야. {ai}가 {other}에게 먼저 디엠을 보내. {why}\n'
            '- 진짜 디엠처럼 짧게: 한두 문장짜리 메시지 1~2개. 메시지마다 줄을 바꿔 (빈 줄 없이).\n'
            '- 캐릭터 성격 · 말투 그대로. {other_how}\n'
            '- 이름표(이름:)나 따옴표 없이 메시지 내용만.')


def sb_cfg(cfg):
    x = (cfg or {}).get('feed_sb')
    return x if isinstance(x, dict) else {}


def sb_key(cfg):
    return (os.environ.get('FEED_BOT_KEY') or '').strip() or str(sb_cfg(cfg).get('bot') or '')


def sb_tag(cfg):
    t = str(sb_cfg(cfg).get('tag') or '') or re.sub(r'[^a-z0-9]', '', (os.environ.get('GITHUB_REPOSITORY') or 'x/site').split('/')[-1].lower())[:12]
    return t or 'site'


def sb_why(e):
    """서버 오류 → 짧은 원인 코드만 (내용은 안 찍음)"""
    try:
        d = json.loads(e.read().decode() or '{}')
        return str(d.get('code') or '')[:12] + (' bad-key' if 'bad key' in str(d.get('message') or '') else '')
    except Exception:
        return ''


def sb_call(fn, body):
    req = urllib.request.Request(SB_URL + '/rest/v1/rpc/' + fn, data=json.dumps(body).encode(), method='POST',
                                 headers={'apikey': SB_KEY, 'Content-Type': 'application/json', 'User-Agent': 'feed-bot'})
    with urllib.request.urlopen(req, timeout=20) as res:
        t = res.read().decode()
    return json.loads(t) if t else None


# ---------------------------------------------------------------- 공용 세계관 (zzunsta 관리자가 만든 것 중 이 캐릭터가 고른 것)
def sb_worlds(cfg):
    """서버에서 내 계정들이 고른 세계관 {ckey: {name, text, rels, profs, handle}} — 한 번 실행에 한 번만"""
    if 'worlds' not in _SB:
        _SB['worlds'] = {}
        try:
            k = sb_key(cfg)
            if k:
                _SB['worlds'] = sb_call('bot_worlds', {'k': k}) or {}
                _SB['wtag'] = sb_tag(cfg)
        except Exception as e:
            print(f'[세계관 못 읽음] {type(e).__name__}')
    return _SB['worlds']


def sb_mates(cfg):
    """같은 공용 세계관에 있는 다른 계정 id 들 (내 캐릭터 · 내 계정 중 하나라도 같은 세계관) — 한 번 실행에 한 번만"""
    if 'mates' not in _SB:
        _SB['mates'] = set()
        try:
            k = sb_key(cfg)
            if k:
                for v in (sb_call('bot_world_mates', {'k': k}) or {}).values():
                    _SB['mates'].update(x for x in v or [] if x)
        except Exception as e:
            print(f'[세계관 사람 못 읽음] {type(e).__name__}')
    return _SB['mates']


def world_prof_block(handle, profs):
    h = str(handle or '').lower().lstrip('@')
    rows, me_, called, orgs, my_org = [], None, [], {}, ''
    for x in (profs or [])[:40]:
        if not isinstance(x, dict):
            continue
        xh = str(x.get('h') or '').strip().lower().lstrip('@')
        if not xh:
            continue
        head = '@' + xh + ''.join(f' / {k} {str(x.get(f)).strip()[:40]}' for k, f in (('이름', 'name'), ('나이', 'age'), ('소속', 'org')) if str(x.get(f) or '').strip())
        og = str(x.get('org') or '').strip()[:40]
        if og:
            orgs.setdefault(og, []).append('@' + xh)
        body = str(x.get('prof') or '').strip()[:8000]                      # 내 소개는 길어도 다
        calls = str(x.get('calls') or '').strip()[:800]
        rows.append(head + (('\n  ' + (body if xh == h else body[:1500]).replace('\n', '\n  ')) if body else '') + (('\n  호칭(이 사람이 남을 부르는 말): ' + calls.replace('\n', ' / ')) if calls else ''))
        if xh == h:
            me_ = (head, body, calls)
            my_org = str(x.get('org') or '').strip()[:40]
        else:
            for ln in calls.splitlines():
                if h and re.search(r'@' + re.escape(h) + r'(?![a-z0-9._])', ln, re.I):
                    called.append(f'@{xh} 는 너를 ' + re.sub(r'^.*?@' + re.escape(h) + r'\s*[:：→\-]*\s*', '', ln, flags=re.I).strip()[:60] + ' 라고 불러')
    if not rows:
        return ''
    out = '\n# 이 세계 사람들의 프로필 (인스타 디엠 · 댓글에서 이 아이디를 만나면 이 사람인 줄 알고 나이 · 성격 · 호칭에 맞게)\n' + '\n'.join(rows)[:8000]
    if me_:
        out += '\n# 인스타에서 너의 프로필\n' + me_[0] + ('\n' + me_[1] if me_[1] else '') + ('\n# 네가 남을 부르는 호칭 (이 호칭으로 불러. 쉼표로 여러 개면 그때그때 분위기에 맞게 골라 써)\n' + me_[2] if me_[2] else '')
    if orgs:                                        # 소속: 같은 소속끼리는 서로 같은 소속인 걸 앎
        out += '\n# 소속별 사람들\n' + '\n'.join(f'{k}: ' + ', '.join(v) for k, v in orgs.items())[:1500]
        mates = [m for m in orgs.get(my_org, []) if m != '@' + h]
        if my_org:
            out += (f'\n# 너의 소속: {my_org}' + (f" (같은 소속: {', '.join(mates)}. 서로 같은 소속인 걸 알아. 디엠 · 댓글에서 만나면 같은 소속 동료로 대해)" if mates else ' (아직 같은 소속인 사람이 없어)'))
    if called:
        out += '\n# 남들이 너를 부르는 호칭 (쉼표로 여러 개면 그중 아무거나)\n' + '\n'.join(called)[:1000]
    return out


def world_block(cfg, ak):
    """이 캐릭터(ak)가 고른 공용 세계관 → 시스템 프롬프트에 붙일 글 (없으면 빈칸)"""
    try:
        ws = sb_worlds(cfg)
        if not ws:
            return ''
        w = ws.get(f'{sb_tag(cfg)}-{ak}') or ws.get(f"{_SB.get('wtag')}-{ak}")
        if not isinstance(w, dict):
            return ''
        out = f"# 공용 세계관: {w.get('name') or ''} (너는 이 세계 안에서 사는 사람이야. 대화 · 인스타 모두)\n{str(w.get('text') or '')[:6000]}"
        rels = str(w.get('rels') or '').strip()
        h = '@' + str(w.get('handle') or '').lower()
        if rels:
            mine_ = [l for l in rels.splitlines() if h != '@' and h in l.lower()]
            out += ('\n# 이 세계 사람들의 관계 · 러브라인 (누가 누구랑 어떤 사이인지 알고 행동해)\n' + rels[:4000] +
                    ('\n# 그중 너(' + h + ')의 관계 (가장 중요)\n' + '\n'.join(mine_)[:1500] if mine_ else ''))
        out += world_prof_block(w.get('handle'), w.get('profs'))
        if h != '@':
            out += f'\n# 인스타 아이디: 너는 {h}'
        return out
    except Exception as e:
        print(f'[세계관] {type(e).__name__}')
        return ''


def sb_state(cfg, force=False):
    """서버에서 내가(주인이) 볼 수 있는 것. 한 번 실행에 한 번만 받음 (실패하면 None)"""
    if not sb_key(cfg):
        return None
    if force or 'st' not in _SB:
        try:
            _SB['st'] = sb_call('bot_state', {'k': sb_key(cfg), 'since': stamp(now() - timedelta(days=4))})
        except Exception as e:
            print(f'[피드 서버 못 읽음] {type(e).__name__} {getattr(e, "code", "")} {sb_why(e)}')
            _SB['st'] = None
    return _SB['st']


def sb_lk(cfg, ck):
    p = sb_tag(cfg) + '-'
    return ck[len(p):] if str(ck).startswith(p) else None


def sb_alias(st):
    by, alias = {}, {}
    for p in st.get('people') or []:
        by.setdefault(p['fid'], []).append(p)
    for g, l in by.items():
        used = set()
        for p in sorted(l, key=lambda x: x['ckey']):
            s = re.sub(r'[^a-z0-9_-]', '-', re.sub(r'^[a-z0-9]+-', '', str(p['ckey'])).lower()) or 'x'
            alias[p['id']] = re.sub(r'[^a-z0-9_-]', '-', str(p['ckey']).lower()) if s in used else s
            used.add(s)
    return by, alias


def sb_fdata(cfg, st=None):
    """서버 → 친구 공유 파일 모양 {친구 id: {accounts, posts, acts}} (앱 sbBuild 와 같은 규칙)"""
    st = st or sb_state(cfg)
    if not st:
        return {}
    my = share_cfg(cfg).get('id')
    by, alias = sb_alias(st)
    cmap = {}
    for p in st.get('posts') or []:
        for c in p.get('comments') or []:
            cmap[c['id']] = c.get('lid') or c['id']
    nd = {}

    def D(g):
        if g not in nd:
            nd[g] = {'sb': 1, 'accounts': {alias[p['id']]: {'name': p.get('name') or '', 'handle': p.get('handle') or '', 'aid': p['id'],
                                       'bot': not re.match(r'me(_|$)', re.sub(r'^[^-]+-', '', str(p.get('ckey') or '')))} for p in by.get(g, [])},
                     'posts': [], 'acts': []}
        return nd[g]

    def cm(c):
        return {'id': cmap[c['id']], 'by': alias[c['account']], 'text': c.get('text') or '', 'at': c.get('at') or '',
                'to': (cmap.get(c['reply_to']) or c['reply_to']) if c.get('reply_to') else ''}

    def act(g, f, pid):
        d = D(g)
        x = next((y for y in d['acts'] if y['f'] == f and y['pid'] == pid), None)
        if not x:
            x = {'f': f, 'pid': pid, 'likes': [], 'comments': []}
            d['acts'].append(x)
        return x
    for g in by:
        D(g)
    # 내 다른 계정(zzunsta 등)으로 내 게시물에 단 댓글도 캐릭터가 보고 답하게: 'self' 묶음으로.
    # 이 사이트 계정이 쓴 건 zzunsta 에서 쓴 것(lid 가 z 로 시작)만 — 앱 · 캐릭터가 쓴 건 이미 내 피드에 있음
    tag, SELF = sb_tag(cfg), 'self'
    selfa = {}
    for a in st.get('accounts') or []:
        ck_ = str(a.get('ckey') or '')
        k = 'self-' + (re.sub(r'[^a-z0-9_-]', '-', ck_.lower()) or 'x')
        selfa[a['id']] = (k, ck_.startswith(tag + '-'), bool(re.match(r'me(_|$)', re.sub(r'^[^-]+-', '', ck_))))   # (별명, 이 사이트 계정, 유저 본인 계정)
        alias.setdefault(a['id'], k)
    def self_grp():
        if SELF not in nd:
            nd[SELF] = {'sb': 1, 'self': 1, 'posts': [], 'acts': [],
                        'accounts': {selfa[a['id']][0]: {'name': a.get('name') or '', 'handle': a.get('handle') or '', 'aid': a['id'], 'me': selfa[a['id']][2], 'bot': not selfa[a['id']][2]}
                                     for a in st.get('accounts') or []}}
        return nd[SELF]
    for p in st.get('posts') or []:
        sa_ = selfa.get(p.get('account'))
        if p.get('mine') and sa_ and not sa_[1]:      # 내 다른 사이트 계정 게시물 (zzunsta 등): 친구 게시물처럼 (캐릭터가 마음 · 댓글)
            q = {'id': p['id'], 'by': sa_[0], 'at': p.get('at') or '', 'text': p.get('text') or '', 'photo': p.get('photo_desc') or '',
                 'img': ('sb:' + p['photo']) if p.get('photo') else '', 'likes': [], 'comments': []}
            for c in p.get('comments') or []:
                ca = selfa.get(c['account'])
                if ca and ca[1]:
                    continue                          # 이 사이트 계정(캐릭터)이 단 건 feed_acts 에 이미 있음
                if c['account'] in alias:
                    q['comments'].append(cm(c))
            self_grp()['posts'].append(q)
            continue
        if p.get('mine'):
            pid = p.get('lid') or p['id']
            for c in p.get('comments') or []:
                if not c.get('mine') and c['account'] in alias:
                    act(c['fid'], my, pid)['comments'].append(cm(c))
                elif c.get('mine') and c['account'] in selfa and (not selfa[c['account']][1] or (str(c.get('lid') or '').startswith('z') and selfa[c['account']][2])):
                    self_grp()
                    act(SELF, my, pid)['comments'].append(cm(c))
            continue
        if p['account'] not in alias:
            continue
        q = {'id': p['id'], 'by': alias[p['account']], 'at': p.get('at') or '', 'text': p.get('text') or '', 'photo': p.get('photo_desc') or '',
             'img': ('sb:' + p['photo']) if p.get('photo') else '', 'likes': [], 'comments': []}
        for c in p.get('comments') or []:
            if c.get('mine'):                         # 내 다른 계정(zzunsta 등)으로 친구 게시물에 단 댓글 → 캐릭터가 보고 답하게 (태그 등)
                ca = selfa.get(c['account'])
                if ca and (not ca[1] or (str(c.get('lid') or '').startswith('z') and ca[2])):
                    self_grp()
                    act(SELF, p['fid'], p['id'])['comments'].append(cm(c))
                continue
            if c['account'] not in alias:
                continue
            if c['fid'] == p['fid']:
                q['comments'].append(cm(c))
            else:
                act(c['fid'], p['fid'], p['id'])['comments'].append(cm(c))
        D(p['fid'])['posts'].append(q)
    return nd


def sb_jpeg(raw):
    """서버 사진 한도(약 1MB)에 맞게: 크면 JPEG 로 줄임 (AI 사진은 PNG 라 2MB 가까이 됨)"""
    if len(raw) <= 1000000 and raw[:3] == b'\xff\xd8\xff':
        return raw
    try:
        from PIL import Image
        import io
        im = Image.open(io.BytesIO(raw)).convert('RGB')
        im.thumbnail((1440, 1440))
        for q in (86, 78, 68, 58, 48):
            b = io.BytesIO()
            im.save(b, 'JPEG', quality=q, optimize=True)
            if b.tell() <= 1000000:
                return b.getvalue()
    except Exception as e:
        print(f'[사진 줄이기 실패] {type(e).__name__}')
    return raw if len(raw) <= 1100000 else b''


def sticker_b64(name):
    """이모티콘 이름 → 서버에 올릴 투명 PNG base64 (작게)"""
    try:
        f = stickers_path() if 'stickers_path' in globals() else STICKERS
        d = load(f, None) or {}
        x = next((x for x in d.get('list') or [] if isinstance(x, dict) and str(x.get('name') or '').strip() == name and x.get('path')), None)
        if not x:
            return ''
        with open(path(x['path']), encoding='utf-8') as fh:
            raw = unseal(fh.read())
        from PIL import Image
        import io
        im = Image.open(io.BytesIO(raw)).convert('RGBA')
        im.thumbnail((240, 240))
        b = io.BytesIO()
        im.save(b, 'PNG', optimize=True)
        return base64.b64encode(b.getvalue()).decode()
    except Exception as e:
        print(f'[이모티콘 못 읽음] {type(e).__name__}')
        return ''


def sb_post_img(p):
    try:
        with open(path(p['img']), encoding='utf-8') as f:
            raw = sb_jpeg(unseal(f.read()))
        return base64.b64encode(raw).decode() if raw else ''
    except Exception:
        return ''


def sb_push(posts, acts, keys, cfg, ck=None):
    """내 저장소의 게시물 · 댓글 · 마음 중 서버에 아직 없는 것 올리기 (캐릭터 키로. 계정은 앱이 만듦)"""
    st = sb_state(cfg, force=True)
    if not st:
        return 0
    ck = ck or (lambda k: k)
    tag = sb_tag(cfg)
    have = {a['ckey'] for a in st.get('accounts') or []}
    C_ = lambda k: f'{tag}-{ck(k)}'
    my = st.get('my') or {}
    P, Cm, NP = set(my.get('posts') or []), set(my.get('comments') or []), set(my.get('nophoto') or [])
    L = {f'{x[0]}|{x[1]}' for x in my.get('likes') or []}
    ack = {a['id']: str(a.get('ckey') or '') for a in st.get('accounts') or []}
    sb_ids = {p['id'] for p in st.get('posts') or [] if not p.get('mine') or not ack.get(p.get('account'), tag + '-').startswith(tag + '-')}
    out, new_posts, fix = [], [], []
    for p in (posts or [])[-60:]:
        if p.get('by') not in keys or C_(p['by']) not in have:
            continue
        if p['id'] not in P:
            new_posts.append(p)
        elif p['id'] in NP and p.get('img'):            # 예전에 사진이 빠진 채 올라간 것 → 사진만 붙임
            fix.append(p)
        for c in p.get('comments') or []:
            if c.get('by') in keys and c['id'] not in Cm and str(c.get('text') or '').strip() and C_(c['by']) in have:
                out.append({'t': 'comment', 'ckey': C_(c['by']), 'post_lid': p['id'], 'lid': c['id'], 'reply_to': c.get('to') or '', 'text': c['text'], 'tr': c.get('tr') or '', 'at': c.get('at') or ''})
        for k in p.get('likes') or []:
            if k in keys and f"{p['id']}|{C_(k)}" not in L and C_(k) in have:
                out.append({'t': 'like', 'ckey': C_(k), 'post_lid': p['id']})
    for a in acts or []:
        if a.get('pid') not in sb_ids:
            continue
        for c in a.get('comments') or []:
            if c.get('by') in keys and c['id'] not in Cm and str(c.get('text') or '').strip() and C_(c['by']) in have:
                out.append({'t': 'comment', 'ckey': C_(c['by']), 'post': a['pid'], 'lid': c['id'], 'reply_to': c.get('to') or '', 'text': c['text'], 'tr': c.get('tr') or '', 'at': c.get('at') or ''})
        for k in a.get('likes') or []:
            if k in keys and f"{a['pid']}|{C_(k)}" not in L and C_(k) in have:
                out.append({'t': 'like', 'ckey': C_(k), 'post': a['pid']})
    n = 0
    for p in new_posts:
        x = {'t': 'post', 'ckey': C_(p['by']), 'lid': p['id'], 'text': p.get('text') or '', 'tr': p.get('tr') or '', 'photo_desc': p.get('photo') or '', 'at': p.get('at') or ''}
        if p.get('img'):
            b = sb_post_img(p)
            if b:
                x['image'] = b
        try:
            r = sb_call('bot_act', {'k': sb_key(cfg), 'acts': [x]})
            n += 0 if (r and isinstance(r[0], dict)) else 1
        except Exception as e:
            print(f'[피드 서버에 못 올림] {type(e).__name__}')
    for p in fix[:10]:                         # 사진은 하나씩 (요청이 너무 커지지 않게)
        b = sb_post_img(p)
        if not b:
            continue
        try:
            r = sb_call('bot_act', {'k': sb_key(cfg), 'acts': [{'t': 'post_img', 'lid': p['id'], 'ckey': C_(p['by']), 'image': b}]})
            n += 0 if (r and isinstance(r[0], dict)) else 1
        except Exception as e:
            print(f'[피드 서버에 사진 못 올림] {type(e).__name__}')
    for i in range(0, len(out), 100):
        try:
            r = sb_call('bot_act', {'k': sb_key(cfg), 'acts': out[i:i + 100]}) or []
            n += sum(1 for x in r if not isinstance(x, dict))
        except Exception as e:
            print(f'[피드 서버에 못 올림] {type(e).__name__}')
    if n:
        log(f'[피드 서버] {n}개 올림')
    return n


def sb_dm_todo(cfg, aks, st=None, limit=4):
    """답할 디엠: 내 캐릭터 계정으로 온 것 중 아직 답 안 한 것 [(캐릭터, 내 계정 id, 상대 계정, 대화)]"""
    st = st or sb_state(cfg)
    if not st:
        return []
    mine = {a['id']: sb_lk(cfg, a['ckey']) for a in st.get('accounts') or []}
    own = {a['id']: dict(a, own=True) for a in st.get('accounts') or []}
    ppl = {p['id']: p for p in st.get('people') or []}
    is_user = lambda x: bool(re.search(r'(^|-)me(_[a-z0-9]+)?$', str(x.get('ckey') or '')))
    th = {}
    for d in st.get('dms') or []:
        if d.get('grp'):
            continue                                # 단체방은 아래에서 따로
        a, b = d['from_acc'], d['to_acc']
        if a in mine and b in mine:              # 내 계정 ↔ 내 캐릭터 (zzunsta · 다른 사이트 내 계정 포함). 캐릭터끼리는 안 함
            ua, ub = is_user(own[a]), is_user(own[b])
            if ua == ub:
                continue
            ms, ot = (b, a) if ua else (a, b)
        else:
            ms, ot = (b, a) if b in mine else (a, b)
        th.setdefault((ms, ot), []).append(d)
    out = []
    cut = stamp(now() - timedelta(days=2))
    for (ms, ot), l in th.items():
        other = ppl.get(ot) or own.get(ot)
        if mine.get(ms) not in aks or not other:
            continue
        last = l[-1]
        if last['from_acc'] == ms or at_ts(last.get('created_at')) < at_ts(cut):
            continue
        tail = 0
        for d in reversed(l):                       # 캐릭터끼리 끝없이 주고받지 않게: 캐릭터 메시지가 연달아 8개면 쉼
            if not d.get('bot'):
                break
            tail += 1
        if tail >= 8:
            continue
        out.append((mine[ms], ms, other, l))
    # 단체 디엠방: 내 캐릭터가 있는 방에 새 말이 오면 바로 답함 (캐릭터끼리도. 사람 말 없이 GRP_BOT_MAX 번 넘게 주고받으면 쉼)
    for g in st.get('groups') or []:
        gl = sorted([d for d in st.get('dms') or [] if d.get('grp') == g.get('id')], key=lambda d: str(d.get('created_at') or ''))
        if not gl or at_ts(gl[-1].get('created_at')) < at_ts(cut):
            continue
        mem = g.get('members') or []
        chars = [x for x in mem if x not in own or not is_user(own[x])]
        for ms in mem:
            if mine.get(ms) not in aks or is_user(own[ms]):
                continue
            k = max([i for i, d in enumerate(gl) if d.get('from_acc') == ms] or [-1])
            new = gl[k + 1:]
            tail = 0
            for d in reversed(gl):
                if not d.get('bot'):
                    break
                tail += 1
            if not new or tail >= GRP_BOT_MAX:
                continue
            out.append((mine[ms], ms, {'grp': g, 'own': own, 'ppl': ppl}, gl))
    out.sort(key=lambda x: at_ts(x[3][-1].get('created_at')))
    return out[-limit:]


def sb_who(cfg, p):
    """디엠 상대 설명: 로어북에 있으면 그 인물, 캐릭터 계정이면 '친구의 캐릭터'"""
    if p.get('own'):                             # 나(주인)의 다른 계정에서 온 디엠
        return '{user}' + f" (@{p.get('handle')})", '{user} 본인이야. 인스타 디엠으로 말을 걸었어. 평소 {user}를 대하는 그대로.'
    e = lore_insta(cfg, p.get('handle'))
    nm = str(p.get('name') or p.get('handle') or '친구')[:30]
    is_char = not re.search(r'(^|-)me(_[a-z0-9]+)?$', str(p.get('ckey') or ''))
    if e and e.get('rel'):
        return f"{nm} (@{p.get('handle')})", fix_josa(f"{C(cfg, 'ai_name')}와(과)의 관계: {clip(names(cfg, str(e.get('content') or '')), 600)}. 이 관계대로 대해." + bond_hint(e.get('content')))
    if e:
        return f"{e.get('name') or nm} (@{p.get('handle')})", f"로어북에 있는 그 인물이야: {clip(names(cfg, str(e.get('content') or '')), 600)}"
    return f"{nm} (@{p.get('handle')})", ("{user}의 친구가 만든 캐릭터야. 처음 보는 사이처럼, 캐릭터 성격대로 대해." if is_char else
                                           "{user}의 친구야. {user}에게보다는 조금 거리를 둔 말투로.")


SFW_RX = re.compile(r'nsfw|19\s*금|18\s*금|성인|수위|야한|야하게|음란|성적|성행위|섹스|섹시|스킨십|신음|노출|explicit|sexual|smut|lewd|erotic|r-?18', re.I)


def sfw(text):
    """단체방용: 설정 글에서 수위(NSFW) 지침이 든 줄은 뺌"""
    return '\n'.join(x for x in str(text or '').split('\n') if not SFW_RX.search(x))


def sfw_sp(sp):
    if hasattr(sp, 'stable'):
        return SysPrompt(sfw(sp.stable), sfw(getattr(sp, 'rest', '')))
    return sfw(sp)


def grp_dup(a, olds, cut=0.6):
    """새 말이 예전 말과 거의 같으면 True (공백 · 문장부호 빼고 비교)"""
    import difflib
    n = lambda x: re.sub(r'[\s.,!?~…·ㅋㅎㅠㅜ]+', '', str(x or ''))
    a = n(a)
    if len(a) < 4:
        return False
    return any(o and (a == o or a in o or difflib.SequenceMatcher(None, a, o).ratio() >= cut) for o in (n(x) for x in olds))


GRP_BOT_MAX = 8      # 단체방: 사람 말 없이 캐릭터끼리 이만큼 주고받으면 쉼 (사람이 말하면 다시)
GRP_RULE = ('인스타그램 단체 디엠방이야. {ai}로서 여러 명이 있는 방에 끼어들어 말해.\n'
            '- 진짜 단체방처럼 짧은 메시지로. 메시지마다 줄을 바꿔 (빈 줄 없이).\n'
            '- 캐릭터 성격 · 말투 그대로. 사람마다 관계에 맞게 대해. 특정한 사람에게 하는 말이면 이름으로 불러.\n'
            '- nsfw 단어 사용은 최소화 하며, nsfw 관련 상황이 오면 노골적으로 얘기하지 않는다. 간접 서술로 한다.\n'
            '- 단체방 안에서 다 같이 활발하게 이어가. "갠톡으로 와", "따로 얘기하자", "이 방 그만하자", "이 방은 뭐야" 처럼 방을 벗어나자거나 단체방을 귀찮아하는 말은 절대 하지 마.\n'
            '- 똑같은 말 · 비슷한 말 반복 금지: 너나 다른 사람이 이 방에서 이미 한 말, 같은 표현 · 같은 말버릇 · 같은 농담 · 같은 내용을 다시 쓰지 마. 매번 새로운 내용 · 다른 표현으로.\n'
            '- 다른 캐릭터가 한 말에도 성격대로 받아쳐. 이름표(이름:)나 따옴표 없이 메시지 내용만.')


def sb_grp_write(cfg, store, ms, info, thread):
    """단체방에 말 하나 쓰기 → 메시지 목록"""
    g, own, ppl = info['grp'], info['own'], info['ppl']
    def nm_of(x):
        a = own.get(x) or ppl.get(x) or {}
        return names(cfg, sb_who(cfg, a)[0]) if a else '누군가'
    mem = [x for x in g.get('members') or [] if x != ms]
    who = '\n'.join(f"- {nm_of(x)}: {names(cfg, sb_who(cfg, own.get(x) or ppl.get(x) or {})[1])}" for x in mem[:12])
    lines = '\n'.join((C(cfg, 'ai_name') + '(너)' if d.get('from_acc') == ms else nm_of(d.get('from_acc'))) + ': ' +
                      clip(str(d.get('text') or '') or ('(이모티콘 · 그림 이모티콘, 실제 사진 아님)' if str(d.get('lid') or '').startswith('stk') else '(사진)'), 300) for d in thread[-24:])
    mine_said = [str(d.get('text') or '') for d in thread if d.get('from_acc') == ms and d.get('text')]
    said = [str(d.get('text') or '') for d in thread[-40:] if d.get('text')]
    n_msg = random.choices(range(1, 9), weights=[24, 26, 18, 12, 8, 6, 4, 2])[0]      # 이번에 보낼 메시지 개수 (매번 다르게, 적은 쪽이 더 자주)
    t = now()
    prompt = (sfw(fix_josa(f"# 지금\n{date_label(t.strftime('%Y-%m-%d'))} {t.strftime('%H:%M')}\n\n") + f"# 기억\n{memory(store)}\n\n" +
              f"# 단체방 '{g.get('name') or '이름 없음'}' (너 포함 {len(mem) + 1}명)\n{who}\n\n" +
              f"# 지금까지 대화 (오래된 것부터)\n{lines}\n\n") + (
              "# 네가 최근에 한 말 (이거랑 같거나 비슷한 말 · 표현은 절대 다시 쓰지 마)\n" + '\n'.join('- ' + clip(x, 200) for x in mine_said[-12:]) + '\n\n' if mine_said else '') +
              f"# 할 일\n{fix_josa(names(cfg, GRP_RULE))}\n- 이번에는 메시지를 딱 {n_msg}개만 보내.{fix_josa(names(cfg, sticker_rule()))}" +
              ('\n- 사진을 보낼 수 있어: 말풍선 하나를 통째로 (사진: 무엇이 찍힌 사진인지 구체적으로) 로 쓰면 진짜 사진으로 만들어져 올라가. 누가 사진을 보내 달라고 하거나 보여 주고 싶은 게 있을 때 (한 번에 1장만, 자주는 말고).' if C(cfg, 'chat_img') else '') + "\n" + sfw(note(cfg)))
    sp = sfw_sp(system_prompt(cfg, scan_text(store, cfg)))      # 단체방엔 수위 지침 안 넣음
    for _ in range(2):
        try:
            text, _m = gemini(models(cfg, 'light'), sp, prompt, think_level=think(cfg, 'chat'), **gen(cfg, 'chat'))
        except (SystemExit, Exception) as e:
            print(f'[단체방 못 씀] {type(e).__name__}')
            SPENT.clear()
            continue
        text = regex(cfg, text or '')
        if refused(text):
            continue
        msgs = [x.strip() if STK.fullmatch(x.strip()) or PHOTO.fullmatch(x.strip()) else re.sub(r'^\s*[^:：\n]{1,20}[:：]\s*', '', x).strip().strip('"') for x in re.sub(r'```\w*|```', '', text).split('\n')]
        msgs = stk_keep([clip(x, 400) for x in msgs if x])
        msgs = [x for x in msgs if STK.fullmatch(x.strip()) or PHOTO.fullmatch(x.strip()) or not grp_dup(x, said)][:n_msg]      # 이미 나온 말과 비슷하면 버림
        if msgs:
            return msgs
    return []


def sb_dm_write(cfg, store, ak, other, thread, start_why=''):
    """디엠 하나 쓰기 → 메시지 목록"""
    nm, how = sb_who(cfg, other)
    nm = names(cfg, nm)
    pics, pid = [], {}                           # 상대가 내 마지막 답 뒤로 보낸 사진: 직접 보여 줌 (최근 3장)
    k = len(thread)
    while k and thread[k - 1].get('from_acc') == other.get('id'):
        k -= 1
    want = [d['image'] for d in thread[k:] if d.get('image')][-3:]
    if want and sb_key(cfg):
        try:
            m_ = sb_call('bot_img', {'k': sb_key(cfg), 'ids': want}) or {}
            for x in want:
                v = str(m_.get(x) or '')
                if v:
                    b_ = v.split(',', 1)[1] if v.startswith('data:') else v
                    pics.append(('image/png' if b_.startswith('iVBOR') else 'image/jpeg', b_))
                    pid[x] = len(pics)
        except Exception as e:
            print(f'[디엠 사진 못 받음] {type(e).__name__}')
    ptxt = lambda d: ('(이모티콘 · 그림 이모티콘, 실제 사진 아님)' if str(d.get('lid') or '').startswith('stk') else f"(사진 {pid[d['image']]}번 · 첨부)" if d.get('image') in pid else '(사진)') if d.get('image') else ''
    lines = '\n'.join((C(cfg, 'ai_name') + '(너)' if d.get('from_acc') != other.get('id') else nm) + ': ' +
                      clip(' '.join(x for x in (ptxt(d), str(d.get('text') or '')) if x) or '(사진)', 300) for d in thread[-20:])
    rule = (DM_START.replace('{why}', start_why or '') if start_why else DM_RULE).replace('{other}', nm).replace('{other_how}', how)
    t = now()
    prompt = (fix_josa(f"# 지금\n{date_label(t.strftime('%Y-%m-%d'))} {t.strftime('%H:%M')}\n\n") + f"# 기억\n{memory(store)}\n\n" +
              (f"# 지금까지 디엠 (오래된 것부터)\n{lines}\n\n" if lines else '') +
              (fix_josa(f"# 사진\n{nm}이(가) 디엠으로 보낸 사진 {len(pics)}장을 첨부했어 (순서대로 1번부터). 직접 보고 무엇이 찍혔는지 알아본 뒤 그 내용에 맞게 반응해. 안 보이는 걸 지어내지는 마.\n\n") if pics else '') +
              f"# 할 일\n{fix_josa(names(cfg, rule))}\n" +
              ('- 사진을 보낼 수 있어: 메시지 한 줄을 통째로 (사진: 무엇이 찍힌 사진인지 구체적으로) 로 쓰면 진짜 사진으로 만들어져 보내져. 상대가 사진을 보내 달라고 하면 꼭 보내 주고, 그 밖엔 보여 주고 싶은 게 있을 때만 (한 번에 1장).\n' if C(cfg, 'chat_img') else '') + note(cfg))
    sp = system_prompt(cfg, scan_text(store, cfg))
    for _ in range(2):
        try:
            text, _m = gemini(models(cfg, 'light'), sp, prompt, think_level=think(cfg, 'chat'), images=pics or None, **gen(cfg, 'chat'))
        except (SystemExit, Exception) as e:
            print(f'[디엠 못 씀] {type(e).__name__}')
            SPENT.clear()
            continue
        text = regex(cfg, text or '')
        if refused(text):
            continue
        msgs = [x.strip() if PHOTO.fullmatch(x.strip()) else re.sub(r'^\s*[^:：\n]{1,20}[:：]\s*', '', x).strip().strip('"') for x in re.sub(r'```\w*|```', '', text).split('\n')]
        msgs = [clip(x, 400) for x in msgs if x][:3]
        if msgs:
            return msgs
    return []


def dm_sb(cfg):
    """이 캐릭터의 공용 서버 설정과 계정 키 (디엠 읽을 때)"""
    return (cfg, f"{sb_tag(cfg)}-ai") if sb_key(cfg) else (None, None)
def dm_lines(cfg, after='', days=14):
    """이 캐릭터가 주고받은 인스타 디엠 (서버에만 있어서 따로 읽음) → [{at, from, who, text}] 오래된 순"""
    try:
        sbc, ck = dm_sb(cfg)
        st = sb_state(sbc) if sbc is not None else None
    except Exception as e:
        print(f'[디엠 못 읽음] {type(e).__name__}')
        return []
    if not st:
        return []
    accs = {a['id']: a for a in st.get('accounts') or []}
    me = next((i for i, a in accs.items() if a.get('ckey') == ck), None)
    if not me:
        return []
    ppl = {p['id']: p for p in st.get('people') or []}
    is_user = lambda x: bool(re.search(r'(^|-)me(_[a-z0-9]+)?$', str(x.get('ckey') or '')))
    lo = max(at_ts(after) if after else 0, time.time() - days * 86400)
    u, a = C(cfg, 'user_name'), real_name(cfg)
    out = []
    for d in st.get('dms') or []:
        if d.get('grp') or me not in (d.get('from_acc'), d.get('to_acc')) or at_ts(d.get('created_at')) <= lo:
            continue
        oid = d['to_acc'] if d['from_acc'] == me else d['from_acc']
        o = ppl.get(oid) or accs.get(oid)
        if not o:
            continue
        if oid in accs and is_user(o):
            nm = u                                   # 유저 본인의 다른 계정
        else:
            nm = names(cfg, sb_who(cfg, o)[0])
        mine = d['from_acc'] == me
        try:
            at = datetime.fromisoformat(str(d['created_at']).replace('Z', '+00:00')).astimezone(TZ).isoformat(timespec='seconds')
        except ValueError:
            continue
        out.append({'at': at, 'from': 'ai' if mine else 'dm', 'dm': True, 'with': nm,
                    'who': (f'{a} → {nm}' if mine else f'{nm} → {a}') + ' (인스타 디엠)',
                    'text': clip(str(d.get('text') or '(사진)'), 400)})
    out.sort(key=lambda r: r['at'])
    return out


def dm_block(store, cfg, n=14):
    """카톡 · 먼저 연락할 때: 아직 기억으로 정리 안 된 최근 인스타 디엠 (디엠에서 한 얘기를 카톡에서도 알게)"""
    m = store.get('memory') or {}
    upto = max([m.get('upto') or ''] + [b.get('upto') or '' for b in store.get('short') or []])
    rows = dm_lines(cfg, upto, days=3)[-n:]
    if not rows:
        return ''
    return ('# 최근 인스타 디엠 (네가 인스타에서 직접 주고받은 것. 기억처럼 알고 있어. 먼저 꺼낼 필요는 없지만 이어지는 얘기면 자연스럽게)\n' +
            '\n'.join(f"[{r['at'][5:16].replace('T', ' ')}] {r['who']}: {r['text']}" for r in rows) + '\n\n')


def dm_pic(cfg, desc):
    """디엠 · 단체방에 보낼 사진: 설명대로 그려서 JPEG base64 (못 그리면 None)"""
    person = bool(PERSON_RE.search(desc)) or C(cfg, 'ai_name') in desc
    try:
        img, _im = gemini_image(cfg, desc, profile_ref(cfg) if person else None, person=person)
    except (SystemExit, Exception) as e:
        print(f'[디엠 사진 못 그림] {type(e).__name__}')
        return None
    raw = sb_jpeg(img) if img else b''
    if not raw:
        return None
    log('[디엠 사진 만듦]')
    return base64.b64encode(raw).decode()


def sb_dm_run(cfg, store, aks=('ai',), as_char=None, ck=None, start=None):
    """캐릭터 디엠: 먼저 보내기(start = {to, why, c}) · 온 디엠에 답장. 서버에 바로 올림 (내 저장소엔 안 남김)"""
    st = sb_state(cfg)
    if not st:
        return 0
    ck = ck or (lambda k: k)
    tag, n = sb_tag(cfg), 0
    jobs = []
    if start and start.get('to'):
        ak = start.get('c') or aks[0]
        ms = next((a['id'] for a in st.get('accounts') or [] if a['ckey'] == f'{tag}-{ck(ak)}'), None)
        other = next((p for p in st.get('people') or [] if p['id'] == start['to']), None)
        if ms and other:
            th = [d for d in st.get('dms') or [] if {d['from_acc'], d['to_acc']} == {ms, other['id']}]
            jobs.append((ak, ms, other, th, str(start.get('why') or '')[:300] or '인사하고 싶어서.'))
    jobs += [(a, ms, o, l, '') for a, ms, o, l in sb_dm_todo(cfg, aks, st)]
    jobs = jobs[:5]
    rounds, done_g, pic_left = 0, {}, 1
    while jobs:
        for ak, ms, other, th, why in jobs:
            s2, c2 = as_char(ak) if as_char else (store, cfg)
            if other.get('grp'):                      # 단체방
                gid = other['grp']['id']
                th = th + done_g.get(gid, [])           # 이번 실행에서 다른 캐릭터가 방금 한 말도 보고
                msgs = sb_grp_write(c2, s2, ms, other, th)
                done_g.setdefault(gid, []).extend({'id': new_id('d'), 'from_acc': ms, 'grp': gid, 'text': m, 'bot': True, 'created_at': stamp()} for m in msgs)
                acts = []
                for m in msgs:
                    a = {'t': 'gdm', 'ckey': f'{tag}-{ck(ak)}', 'grp': other['grp']['id'], 'text': m, 'lid': new_id('d'), 'at': stamp()}
                    pm = PHOTO.fullmatch(m.strip())
                    if pm:                          # 사진 → 나노바나나로 그려서 (설정에서 카톡 사진을 켰을 때, 한 번 실행에 1장)
                        if pic_left <= 0 or not C(c2, 'chat_img'):
                            continue
                        pic_left -= 1
                        b = dm_pic(c2, pm.group(1).strip())
                        if not b:
                            continue
                        a.update(text='', image=b)
                    sm = STK.fullmatch(m.strip())
                    if sm:                          # 이모티콘 → 사진으로 (친구 앱에서도 보이게)
                        b = sticker_b64(sm.group(1))
                        if not b:
                            continue
                        a.update(text='', image=b, lid='stk' + new_id('d'))      # stk 로 시작 → 앱에서 이모티콘 크기로
                    acts.append(a)
            else:
                msgs = sb_dm_write(c2, s2, ak, other, th, why)
                acts = []
                for m in msgs:
                    a = {'t': 'dm', 'ckey': f'{tag}-{ck(ak)}', 'to': other['id'], 'text': m, 'lid': new_id('d'), 'at': stamp()}
                    pm = PHOTO.fullmatch(m.strip())
                    if pm:                          # 1:1 디엠도 사진 → 진짜 사진 (카톡 사진을 켰을 때, 한 번 실행에 1장)
                        if pic_left <= 0 or not C(c2, 'chat_img'):
                            continue
                        pic_left -= 1
                        b = dm_pic(c2, pm.group(1).strip())
                        if not b:
                            continue
                        a.update(text='', image=b)
                    acts.append(a)
            if not acts:
                continue
            try:
                r = sb_call('bot_act', {'k': sb_key(cfg), 'acts': acts}) or []
                n += sum(1 for x in r if not isinstance(x, dict))
            except Exception as e:
                print(f'[디엠 못 보냄] {type(e).__name__}')

        rounds += 1                                 # 단체방: 내 캐릭터가 둘 이상이면 서로 받아치게 한두 바퀴 더 (바로바로)
        if rounds >= 3 or not done_g:
            break
        st = sb_state(cfg, force=True) or {}
        jobs = [(a, ms, o, l, '') for a, ms, o, l in sb_dm_todo(cfg, aks, st) if o.get('grp')][:4]
        done_g = {}
    if n:
        log(f'[디엠] {n}개 보냄')
    return n


_KNOWN = {}


def fr_name(cfg, d, k):
    a = (d.get('accounts') or {}).get(k) or {}
    if d.get('self') and a.get('me'):              # 유저 본인이 다른 계정(zzunsta 등)으로 쓴 것
        return f"{C(cfg, 'user_name')} (유저 본인" + (f", @{a['handle']} 계정으로" if a.get('handle') else '') + ')'
    e = lore_insta(cfg, a.get('handle'))
    if e and e.get('rel'):
        nm = str(a.get('name') or a.get('handle'))[:30]
        _KNOWN[f"{nm} (@{a['handle']})"] = names(cfg, f"{{ai}}와(과)의 관계: {e['content']}" + bond_hint(e['content']))
        return f"{nm} (@{a['handle']}, 아는 사람)"
    if e:
        nm = str(e.get('name') or a.get('name') or a.get('handle'))[:30]
        _KNOWN[nm] = names(cfg, str(e.get('content') or '').strip())
        return f"{nm} (@{a['handle']}, 로어북에 있는 {nm} 본인)"
    return str(a.get('name') or a.get('handle') or '친구')[:30] + (f" (@{a['handle']})" if a.get('handle') else '')


def friend_pending(store, cfg, fdata, rec=None, aks=('ai',)):
    """[(종류, 친구 id, 게시물, 새 댓글들, 답할 내 캐릭터)] 아직 답 안 한 친구 댓글"""
    rec = rec if rec is not None else store
    my = share_cfg(cfg).get('id')
    if not my or not (share_cfg(cfg).get('on') or sb_key(cfg)) or share_cfg(cfg).get('ai') is False:
        return []
    done = set(rec.get('feed_fdone') or [])
    BOTS = {k for d_ in fdata.values() for k, a_ in (d_.get('accounts') or {}).items() if isinstance(a_, dict) and a_.get('bot')}
    is_bot = lambda k: k in BOTS                   # 친구의 캐릭터 (사람 계정 아님)
    HND = {k: a_.get('handle') for d_ in fdata.values() for k, a_ in (d_.get('accounts') or {}).items() if isinstance(a_, dict) and a_.get('handle')}
    AID = {k: a_.get('aid') for d_ in fdata.values() for k, a_ in (d_.get('accounts') or {}).items() if isinstance(a_, dict) and a_.get('aid')}
    MATES = sb_mates(cfg) if sb_key(cfg) else set()
    same_w = lambda k: bool(MATES) and AID.get(k) in MATES   # 같은 공용 세계관 사람 · 캐릭터 (유저 포함)
    cut = rec.get('feed_fstart') or stamp(now() - timedelta(days=1))   # 처음 켰을 때 예전 댓글까지 한꺼번에 답하지 않게
    if at_ts(cut) < at_ts(stamp(now() - timedelta(days=2))):
        cut = stamp(now() - timedelta(days=2))     # 이틀 지난 댓글엔 답 안 함 (답한 기록이 밀려 사라져도 예전 댓글에 다시 몰려가지 않게)
    ok = lambda c: isinstance(c, dict) and re.fullmatch(r'[a-z0-9_-]+', str(c.get('by') or ''), re.I) and c.get('id') not in done and at_ts(c.get('at')) > at_ts(cut)
    out = {}
    for p in feed_list(store):                    # ① 내 게시물: 캐릭터 게시물에 단 댓글 · 캐릭터 댓글에 단 답글 · 유저 게시물에 단 댓글
        ai_by = {c['id']: c['by'] for c in p.get('comments') or [] if c.get('by') in aks}
        did = {c.get('to') for c in p.get('comments') or [] if c.get('by') in aks and c.get('to')}   # 이미 답글 단 댓글
        pc = p.get('by') not in aks and aks                # 유저(PC) 게시물 → 이 게시물에 댓글 단 캐릭터(없으면 첫 캐릭터)가 끼어들지 판단
        pc_ak = pc and next((c['by'] for c in reversed(p.get('comments') or []) if c.get('by') in aks), aks[0])
        for fid, d in fdata.items():
            for a in d.get('acts') or []:
                if a.get('f') != my or a.get('pid') != p['id']:
                    continue
                for c in a.get('comments') or []:
                    if not ok(c) or c.get('id') in did:
                        continue
                    ak = ai_by.get(c.get('to')) or (p['by'] if p.get('by') in aks else None)   # 캐릭터 게시물이면 누구 댓글에 단 답글이든 그 캐릭터가
                    if ak:
                        out.setdefault(('mine', fid, p['id'], ak), (p, []))[1].append(c)
                    elif pc_ak:
                        out.setdefault(('pc', fid, p['id'], pc_ak), (p, []))[1].append(c)
    acts = rec.get('feed_acts') or []
    for fid, d in fdata.items():                   # ② 친구 게시물에 단 내 캐릭터 댓글에 친구가 답글
        for q in d.get('posts') or []:
            a = next((x for x in acts if x.get('f') == fid and x.get('pid') == q.get('id')), None)
            ai_by = {c['id']: c['by'] for c in (a or {}).get('comments') or [] if c.get('by') in aks}
            did = {c.get('to') for c in (a or {}).get('comments') or [] if isinstance(c, dict) and c.get('by') in aks and c.get('to')}
            for c in q.get('comments') or []:
                ak = ok(c) and c.get('id') not in did and ai_by.get(c.get('to'))
                if ak:
                    out.setdefault(('theirs', fid, q['id'], ak), (q, []))[1].append(c)
    for fid, d in fdata.items():                   # ③ 유저 본인이 다른 계정(zzunsta)으로 올린 새 게시물 → 캐릭터가 마음 · 댓글
        if not d.get('self'):
            continue
        for q in d.get('posts') or []:
            if ('post:' + q['id']) in done or at_ts(q.get('at')) <= at_ts(cut) or not ((d.get('accounts') or {}).get(q.get('by')) or {}).get('me'):
                continue
            a = next((x for x in acts if x.get('f') == fid and x.get('pid') == q['id']), None)
            if a and any(c.get('by') in aks for c in a.get('comments') or []):
                continue
            out.setdefault(('post', fid, q['id'], aks[0]), (q, [{'id': 'post:' + q['id'], 'by': q.get('by'), 'text': '', 'at': q.get('at')}]))
    # ④ 친구 게시물 · 댓글에서 내 캐릭터를 @태그 → 그 캐릭터가 댓글 달러 감
    st_ = sb_state(cfg) if sb_key(cfg) else None
    hs = {}
    for a_ in (st_ or {}).get('accounts') or []:
        k_ = sb_lk(cfg, a_.get('ckey') or '')
        if k_ in aks and a_.get('handle'):
            hs[k_] = re.compile(r'(?<![a-z0-9._])@' + re.escape(a_['handle']) + r'(?![a-z0-9._])', re.I)
    for fid, d in (fdata.items() if hs else ()):
        for q in d.get('posts') or []:
            a = next((x for x in acts if x.get('f') == fid and x.get('pid') == q.get('id')), None)
            mine_c = [c for c in (a or {}).get('comments') or [] if isinstance(c, dict) and c.get('by') in aks]
            for k_, rx in hs.items():
                if (not d.get('self') and ('tag:' + q['id']) not in done and at_ts(q.get('at')) > at_ts(cut)
                        and rx.search(str(q.get('text') or '')) and not is_bot(q.get('by')) and not any(c.get('by') == k_ for c in mine_c)):
                    out.setdefault(('tagp', fid, q['id'], k_), (q, [{'id': 'tag:' + q['id'], 'by': q.get('by'), 'text': '', 'at': q.get('at')}]))
                if len(mine_c) >= 6:
                    continue
                others = [c for dd in fdata.values() for x in dd.get('acts') or [] if x.get('f') == fid and x.get('pid') == q.get('id') for c in x.get('comments') or []]
                for c in (q.get('comments') or []) + others:
                    if ok(c) and c.get('by') not in aks and not is_bot(c.get('by')) and rx.search(str(c.get('text') or '')):
                        out.setdefault(('tag', fid, q['id'], k_), (q, []))[1].append(c)
    nf = 0
    lv = fcmt_lv(cfg)                              # 남의 게시물 댓글 빈도 (0 안 함 · 1 가끔 · 2 보통 · 3 자주)
    for fid, d in (fdata.items() if lv else ()):   # ⑤ 친분도가 있는 친구 · 캐릭터의 새 게시물 → 먼저 마음 · 가끔 댓글 (친분도 ↑ → 자주)
        if d.get('self'):
            continue
        for q in (d.get('posts') or [])[-20:]:
            sw = same_w(q.get('by'))
            if nf >= ({1: 2, 2: 4, 3: 6}[lv] if sw else {1: 1, 2: 2, 3: 4}[lv]) or ('fpost:' + str(q.get('id'))) in done or at_ts(q.get('at')) <= max(at_ts(cut), at_ts(stamp(now() - timedelta(days=1)))):
                continue
            bp = bond_of(cfg, ((d.get('accounts') or {}).get(q.get('by')) or {}).get('handle'))
            if sw:
                bp = max(bp or 0, 70)                # 같은 세계관이면 친분도가 없어도 자주 마음 · 댓글
            if lv >= 3 and (bp is None or bp < 25):
                bp = 25                              # 자주: 친분도가 없어도 가끔 들름
            if bp is None or bp < 10:
                continue
            a = next((x for x in acts if x.get('f') == fid and x.get('pid') == q.get('id')), None)
            if a and (a.get('likes') or any(c.get('by') in aks for c in a.get('comments') or [] if isinstance(c, dict))):
                continue
            if int(hashlib.md5(str(q.get('id')).encode()).hexdigest(), 16) % 100 >= {1: 8 + 0.35 * bp, 2: 20 + 0.7 * bp, 3: 45 + 0.6 * bp}[lv]:
                continue                           # 이번 글은 그냥 지나감 (친분도가 높을수록 덜 지나침)
            nf += 1
            out.setdefault(('fpost', fid, q['id'], aks[0]), (q, [{'id': 'fpost:' + q['id'], 'by': q.get('by'), 'text': '', 'at': q.get('at'), 'sw': sw}]))
    seen, res = set(), []
    def my_n(kind, fid, p):                        # 이 게시물에 내 캐릭터가 단 댓글 수
        if kind in ('mine', 'pc'):
            return sum(1 for c in p.get('comments') or [] if c.get('by') in aks)
        a = next((x for x in acts if x.get('f') == fid and x.get('pid') == p.get('id')), None)
        return sum(1 for c in (a or {}).get('comments') or [] if isinstance(c, dict) and c.get('by') in aks)
    for k, (p, new) in out.items():
        new = [c for c in new if c.get('id') not in seen and not seen.add(c.get('id'))]
        bps = [bond_of(cfg, HND.get(c.get('by'))) for c in new]
        cap = max([2 if b is None else (0 if b < 10 else 1 + b // 30) for b in bps] or [2])
        if new and all(same_w(c.get('by')) for c in new):
            cap = max(cap, 4)                      # 같은 세계관끼리는 한 게시물에서 4번까지 주고받음
        if k[0] != 'fpost' and new and all(is_bot(c.get('by')) for c in new) and my_n(k[0], k[1], p) >= cap:
            continue                               # 캐릭터끼리는 한 게시물에서 2번까지만 (끝없이 싸우지 않게). 사람이 말하면 다시
        if not lv and k[0] in ('theirs', 'tag', 'tagp', 'fpost'):
            continue                               # 댓글 빈도 '안 함': 남의 게시물엔 아무 댓글도 안 담
        if new:
            res.append((k[0], k[1], p, new, k[3]))
    return res[-4:]


def make_feed_friends(store, cfg, fdata=None, rec=None, aks=('ai',), as_char=None):
    fdata = friends_fetch(cfg) if fdata is None else fdata
    todo = friend_pending(store, cfg, fdata, rec, aks)
    if not todo:
        return {}
    rec = rec if rec is not None else store
    t = now()
    res, done = [], []
    store0, cfg0 = store, cfg
    for kind, fid, p, new, ak in todo:
        d = fdata[fid]
        store, cfg = as_char(ak) if as_char else (store0, cfg0)
        sp = system_prompt(cfg, scan_text(store, cfg))
        if kind in ('mine', 'pc'):
            who = lambda k: feed_who(cfg, k)
            cms = [(c, who(c['by'])) for c in p.get('comments') or []]
            for g, dd in fdata.items():
                for a in dd.get('acts') or []:
                    if a.get('f') == share_cfg(cfg0).get('id') and a.get('pid') == p['id']:
                        cms += [(c, fr_name(cfg, dd, c.get('by'))) for c in a.get('comments') or [] if isinstance(c, dict)]
            owner = feed_who(cfg, p['by'])
        else:
            cms = [(c, fr_name(cfg, d, c.get('by'))) for c in p.get('comments') or [] if isinstance(c, dict)]
            for g, dd in fdata.items():                    # 다른 친구 · 내 다른 계정이 이 게시물에 단 댓글
                for x in dd.get('acts') or []:
                    if x.get('f') == fid and x.get('pid') == p.get('id'):
                        cms += [(c, fr_name(cfg, dd, c.get('by'))) for c in x.get('comments') or [] if isinstance(c, dict)]
            a = next((x for x in rec.get('feed_acts') or [] if x.get('f') == fid and x.get('pid') == p.get('id')), {}) or {}
            cms += [(c, feed_who(cfg, c['by'])) for c in a.get('comments') or []]
            owner = fr_name(cfg, d, p.get('by'))
        cms.sort(key=lambda x: at_ts(x[0].get('at')))
        nm_of = {c['id']: next((nm for x, nm in cms if x.get('id') == c['id']), None) or fr_name(cfg, d, c.get('by')) for c in new}
        friend = ', '.join(dict.fromkeys(nm_of.values()))
        known = ''.join(f"[{k}]\n{v}\n\n" for k, v in _KNOWN.items() if v)
        _KNOWN.clear()
        lines = '\n'.join(f"[{c.get('id')}] {nm}" + (f" (↳ {c['to']}에 답글)" if c.get('to') else '') + f": {clip(str(c.get('text') or ''), 300)}" for c, nm in cms[-30:])
        ph = f"(사진: {p['photo']})" if p.get('photo') else ('(사진)' if p.get('img') else '(사진 없음)')
        pc_rule = FRIEND_PC_ALL if share_cfg(cfg0).get('pc') is not False else FRIEND_PC_RULE   # 기본: 전부 답글 · 끄면 끼어들 만할 때만
        rule = names(cfg, TAG_POST_RULE if kind == 'tagp' else TAG_RULE if kind == 'tag' else SELF_POST_RULE if kind == 'post' else FRIEND_POST_RULE if kind == 'fpost' else SELF_RULE if d.get('self') and kind != 'pc' else pc_rule if kind == 'pc' else FRIEND_RULE).replace('{friend}', friend)
        if kind == 'fpost':
            rule += {1: '\n- 댓글은 정말 하고 싶은 말이 있을 때만. 대부분은 마음만 눌러.', 3: '\n- 웬만하면 댓글을 1개 남겨 (관계에 맞는 거리감으로).'}.get(fcmt_lv(cfg0), '')
        if kind == 'fpost' and any(c.get('sw') for c in new):
            rule += '\n- 이 사람은 너와 같은 세계관에 사는 사람이야. 마음을 누르고, 세계관 · 관계에 맞는 댓글을 1개 꼭 남겨.'
        prompt = (fix_josa(f"# 지금\n{date_label(t.strftime('%Y-%m-%d'))} {t.strftime('%H:%M')}\n\n") +
                  f"# 기억\n{memory(store)}\n\n" +
                  (f"# 아는 사람 (로어북: 이 인스타 계정이 바로 이 인물이야. 설정대로 알아보고 대해)\n{known}" if known else '') +
                  f"# 게시물 (올린 사람: {owner}, {str(p.get('at') or '')[:16].replace('T', ' ')})\n글: {clip(str(p.get('text') or '(글 없음)'), 600)}\n사진: {ph}\n\n"
                  f"# 댓글 (오래된 것부터, [id] 이름: 내용)\n{lines or '(없음)'}\n\n# 새로 온 것 (여기에 답글)\n" +
                  (fix_josa(f"- {owner}이(가) 이 게시물을 새로 올렸어") if kind in ('post', 'fpost') else
                   fix_josa(f"- {owner}이(가) 게시물 글에 {C(cfg, 'ai_name')}을(를) 태그했어") if kind == 'tagp' else
                   '\n'.join(f"- [{c['id']}] {nm_of[c['id']]}" + (f" (↳ {c['to']}에 답글)" if c.get('to') else '') + f": {clip(str(c.get('text') or ''), 300)}" for c in new)) + '\n\n'
                  f"# 할 일\n{fix_josa(rule)}\n" + note(cfg))
        out = None
        for _ in range(3):
            text = ''
            try:
                text, model = gemini(models(cfg, 'light'), sp, prompt, think_level=think(cfg, 'chat'), **gen(cfg, 'chat'))
                text = text or ''
                m = re.search(r'\{[\s\S]*\}', regex(cfg, text) or '')
                out = json.loads(m.group(0)) if m else None
            except (SystemExit, Exception) as e:
                print(f'[친구 답글 못 함] {type(e).__name__}')
                SPENT.clear()
            if refused(text):
                print('[친구 답글 못 함] 거절')
                out = None
                if FEED_UNREFUSE not in prompt:
                    prompt += FEED_UNREFUSE
                continue
            if isinstance(out, dict):
                break
            raw = re.sub(r'```\w*|```', '', regex(cfg, text or '') if text else '').strip()
            if raw and not raw.startswith('{'):
                out = {'comments': [{'to': new[-1]['id'], 'text': raw}]}
                break
        if not isinstance(out, dict):
            continue
        ids = {c['id'] for c in new}
        cm = []
        for c in (out.get('comments') if isinstance(out.get('comments'), list) else [])[:4]:
            txt = clip(re.sub(r'(@[\w.가-힣]+)(\s+\1)+(?![\w.가-힣])', r'\1', re.sub(r'\s+', ' ', str((c or {}).get('text') or ''))).strip(), 300) if isinstance(c, dict) else ''
            if txt:
                to = str(c.get('to') or '').strip().strip('[]')
                cm.append({'id': new_id('c'), 'by': ak, 'text': txt, 'at': stamp(), 'to': '' if kind in ('post', 'tagp', 'fpost') else to if to in ids else new[-1]['id']})
        for c, tr in zip(cm, feed_tr(cfg, [c['text'] for c in cm])):
            if tr:
                c['tr'] = tr
        if kind in ('post', 'tagp'):
            cm = cm[:2]
        if kind == 'fpost':
            cm = cm[:1]
        if cm or kind in ('post', 'fpost'):
            res.append({'kind': 'mine' if kind == 'pc' else 'theirs' if kind in ('post', 'tagp', 'tag', 'fpost') else kind, 'f': fid, 'pid': p['id'], 'comments': cm, 'ak': ak,
                        **({'like': ak} if kind in ('post', 'fpost') and out.get('like', True) is not False else {})})
            done += [c['id'] for c in new]
        elif kind in ('pc', 'tagp'):                         # 끼어들 필요 없다고 판단 → 다시 묻지 않게
            done += [c['id'] for c in new]
    if not res:
        return {'feed_ftry': stamp(), 'feed_fdone': done} if done else {'feed_ftry': stamp()}
    return {'feed_fr': res, 'feed_fdone': done}


def feed_dup(have, c):
    """같은 계정이 같은 곳에 거의 같은 말을 이미 했으면 (앱이 부른 것 · 정기 점검이 같이 돌아서 똑같이 답한 경우) 버림.
    말이 다르면 같은 댓글에 두 번 답해도 둘 다 남김 (알림은 두 개 왔는데 게시물엔 하나만 있던 것)"""
    to = c.get('to') or ''
    near = lambda x: abs(at_ts(x.get('at') or '') - at_ts(c.get('at') or '')) < 1800 if x.get('at') and c.get('at') else True
    return any(isinstance(x, dict) and x.get('by') == c.get('by') and x.get('id') != c.get('id') and (x.get('to') or '') == to and near(x)
               and too_similar(str(x.get('text') or ''), str(c.get('text') or '')) for x in have or [])


def apply_feed_friends(store, patch, rec=None):
    rec = rec if rec is not None else store
    if 'feed_fstart' not in rec:
        rec['feed_fstart'] = stamp()
    for x in patch.get('feed_fr') or []:
        if x.get('kind') == 'mine':
            p = next((y for y in feed_list(store) if y['id'] == x['pid']), None)
            if p:
                ids = {c['id'] for c in p.get('comments') or []}
                p.setdefault('comments', []).extend([c for c in x['comments'] if c['id'] not in ids and not feed_dup(p.get('comments'), c)])   # 이미 있던 것과만 비교 (같이 온 댓글끼리는 안 버림)
        else:
            acts = rec.setdefault('feed_acts', [])
            a = next((y for y in acts if y.get('f') == x['f'] and y.get('pid') == x['pid']), None)
            if not a:
                a = {'f': x['f'], 'pid': x['pid'], 'likes': [], 'comments': []}
                acts.append(a)
            ids = {c['id'] for c in a.get('comments') or []}
            a.setdefault('comments', []).extend([c for c in x['comments'] if c['id'] not in ids and not feed_dup(a.get('comments'), c)])   # 이미 있던 것과만 비교 (같이 온 댓글끼리는 안 버림)
            if x.get('like') and x['like'] not in (a.get('likes') or []):
                a.setdefault('likes', []).append(x['like'])
            rec['feed_acts'] = acts[-500:]
    if patch.get('feed_ftry'):
        rec['feed_ftry'] = patch['feed_ftry']
    if patch.get('feed_fdone'):
        rec['feed_fdone'] = ((rec.get('feed_fdone') or []) + patch['feed_fdone'])[-3000:]


def friend_due(store, cfg, rec=None, aks=('ai',)):
    """tick: 팔로우한 친구가 있고 공유가 켜져 있으면 친구 공유 파일을 읽어서 답할 게 있는지"""
    rec = rec if rec is not None else store
    if not ((cfg.get('feed_friends') and share_cfg(cfg).get('on')) or sb_key(cfg)):
        return False
    if (rec.get('feed_ftry') or '') > stamp(now() - timedelta(minutes=3)):
        return False
    return bool(friend_pending(store, cfg, friends_fetch(cfg), rec, aks))


def share_refresh(store, cfg, rec=None, keys=None, extra=None):
    """저장 단계: 내 공유 파일의 게시물 · 댓글 · 친구 게시물 반응을 지금 것으로 (앱 shareSync 와 같은 모양)"""
    rec = rec if rec is not None else store
    s = share_cfg(cfg)
    if not s.get('on') or not s.get('key') or not os.path.exists(path(SHARE)):
        return
    with open(path(SHARE), encoding='utf-8') as f:
        old = json.loads(unseal_with(s['key'], f.read()).decode())
    if old.get('off') or old.get('id') != s.get('id'):
        return
    keys = keys or (['me'] if s.get('ai') is False else ['me', 'ai'])
    oldimg = {p.get('id'): p.get('img') for p in old.get('posts') or []}

    def img(p):
        if not p:
            return ''
        name = f"{s.get('n') or 0}-{p.split('/')[-1]}"
        sp_ = 'data/share/img/' + name
        if not os.path.exists(path(sp_)):
            try:
                with open(path(p), encoding='utf-8') as f:
                    raw = unseal(f.read())
            except OSError:
                return ''
            os.makedirs(os.path.dirname(path(sp_)), exist_ok=True)
            with open(path(sp_), 'w', encoding='utf-8') as f:
                f.write(seal_with(s['key'], raw))
        return sp_

    cm = lambda c: {'id': c['id'], 'by': c['by'], 'text': c['text'], 'at': c['at'], 'to': c.get('to') or ''}
    posts = []
    for p in [p for p in feed_list(store) if p.get('by') in keys][-40:]:
        posts.append({'id': p['id'], 'by': p['by'], 'at': p['at'], 'text': p.get('text') or '', 'photo': p.get('photo') or '',
                      'img': oldimg.get(p['id']) or img(p.get('img')), 'likes': [x for x in p.get('likes') or [] if x in keys],
                      'comments': [cm(c) for c in p.get('comments') or [] if c.get('by') in keys], **(extra or {})})
    acts = []
    for a in (rec.get('feed_acts') or [])[-300:]:
        x = {'f': a.get('f'), 'pid': a.get('pid'), 'likes': [k for k in a.get('likes') or [] if k in keys],
             'comments': [cm(c) for c in a.get('comments') or [] if c.get('by') in keys]}
        if x['likes'] or x['comments']:
            acts.append(x)
    new = dict(old, posts=posts, acts=acts)
    new.pop('at', None)
    o2 = dict(old)
    o2.pop('at', None)
    if new == o2:
        return
    new['at'] = stamp()
    with open(path(SHARE), 'w', encoding='utf-8') as f:
        f.write(seal_with(s['key'], json.dumps(new, ensure_ascii=False).encode()))


def apply_feed(store, patch):
    apply_feed_friends(store, patch)
    feed = store.setdefault('feed', [])
    if patch.get('post_new') and not any(p['id'] == patch['post_new']['id'] for p in feed):
        feed.append(patch['post_new'])
    if patch.get('feed_imp'):                       # zzunsta 에서 올린 내 글
        ids = {x['id'] for x in feed}
        feed.extend(x for x in patch['feed_imp'] if x['id'] not in ids)
        feed.sort(key=lambda x: x.get('at') or '')
    for f in patch.get('feed_ai') or []:
        p = next((x for x in feed if x['id'] == f['pid']), None)
        if not p:
            continue
        if f.get('like') and 'ai' not in (p.get('likes') or []):
            p.setdefault('likes', []).append('ai')
        ids = {c['id'] for c in p.get('comments') or []}
        p.setdefault('comments', []).extend([c for c in f.get('comments') or [] if c['id'] not in ids and not feed_dup(p.get('comments'), c)])   # 이미 있던 것과만 비교 (같이 온 댓글끼리는 안 버림)
        p['ai_at'] = max(p.get('ai_at') or '', f.get('upto') or '')
    if patch.get('feed_next'):
        store['feed_next'] = patch['feed_next']
    if patch.get('feed_try'):
        store['feed_try'] = patch['feed_try']
    for k, v in (patch.get('feed_prof') or {}).items():
        store.setdefault('feed_prof', {}).setdefault(k, {}).update(v)
    for p, txt in (patch.get('files') or {}).items():
        if p.startswith('data/images/feed/') and p.endswith('.enc') and '..' not in p:
            os.makedirs(os.path.dirname(path(p)), exist_ok=True)
            with open(path(p), 'w', encoding='utf-8') as f:
                f.write(txt)
    store['feed'] = feed[-FEED_MAX:]


# ---------------------------------------------------------------- 알림 (웹 푸시: 저장이 끝난 뒤 등록된 기기로)
PUSH = 'data/push.json'


def notify(patch):
    data = load(PUSH, None) or {}
    subs, v = data.get('subs') or [], data.get('vapid') or {}
    if not subs or not v.get('d'):
        return
    cfg = load(CONFIG, None) or {}
    if patch.get('ping'):
        body, tag = '🔔 알림이 잘 와요', 'ping'
    elif patch.get('chat'):
        # 말풍선마다 알림 하나씩 (카톡처럼)
        body = ['사진' if PHOTO.fullmatch(r['text']) else '이모티콘' if STK.fullmatch(r['text']) else ('🎁 선물 ' + GIFT.fullmatch(r['text']).group(1)) if GIFT.fullmatch(r['text']) else ('🎵 ' + song_split(SONG_TAG.fullmatch(r['text']).group(1))[0]) if SONG_TAG.fullmatch(r['text']) else ('📞 ' + r['text'].strip('[] ') + '이 왔어요') if CALL.fullmatch(r['text']) else r['text']
                for r in patch['chat']]
        tag = 'chat'
    elif patch.get('letter'):
        body, tag = '✉ 오늘의 편지가 도착했어요', 'letter'
    elif patch.get('reply'):
        body, tag = '✉ 편지에 답글이 왔어요', 'letter'
    elif patch.get('rp'):
        body, tag = clip(re.sub(r'\*[^*]*\*', '', patch['rp'][0]['text']).strip() or '…', 80), 'rp'
    elif patch.get('post_new'):
        body, tag = fix_josa(f"📷 {C(cfg, 'ai_name')}이(가) 새 게시물을 올렸어요"), 'feed'
    elif any(f.get('comments') for f in patch.get('feed_ai') or []):
        body, tag = fix_josa(f"💬 {C(cfg, 'ai_name')}: " + clip(next(f['comments'][-1]['text'] for f in patch['feed_ai'] if f.get('comments')), 80)), 'feed'
    elif any(f.get('like') for f in patch.get('feed_ai') or []):
        body, tag = fix_josa(f"♥ {C(cfg, 'ai_name')}이(가) 게시물에 마음을 눌렀어요"), 'feed'
    else:
        return
    from cryptography.hazmat.primitives import serialization
    from cryptography.hazmat.primitives.asymmetric import ec
    from py_vapid import Vapid
    from pywebpush import webpush
    d = base64.urlsafe_b64decode(v['d'] + '=' * (-len(v['d']) % 4))
    pem = ec.derive_private_key(int.from_bytes(d, 'big'), ec.SECP256R1()).private_bytes(
        serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption())
    vapid = Vapid.from_pem(pem)
    owner = (os.environ.get('GITHUB_REPOSITORY') or '').split('/')[0]
    bodies = body if isinstance(body, list) else [body]
    base = f'{tag}-{int(time.time())}'
    for i, one in enumerate(bodies):
        if i:
            time.sleep(1.2)                                  # 순서대로 도착하게
        for sub in subs:
            msg = one if sub.get('preview', True) else '새 메시지가 왔어요'
            t = f'{base}-{i}' if len(bodies) > 1 or tag == 'chat' else tag
            payload = json.dumps({'title': C(cfg, 'ai_name'), 'body': clip(msg, 180), 'tag': t, 'url': './#feed' if tag == 'feed' else './', 'badge': i + 1}, ensure_ascii=False)
            try:
                webpush({'endpoint': sub['endpoint'], 'keys': sub['keys']}, payload, vapid_private_key=vapid,
                        vapid_claims={'sub': f'https://{owner}.github.io' if owner else 'https://github.com'}, ttl=86400, timeout=20)
            except Exception as e:
                print(f'[알림 실패] {type(e).__name__}')   # 내용·주소는 찍지 않음


# ---------------------------------------------------------------- 편지 · 답글
def make_letter(store, cfg, day, force):
    if day in store['letters'] and not force:
        log('오늘 편지는 이미 있어요.')
        return None
    u = C(cfg, 'user_name')
    prev = sorted(k for k in store['letters'] if k < day)[-1:]
    prompt = (f"오늘은 {date_label(day)}. 하루를 마무리하며 {u}에게 오늘의 편지를 써 줘.\n\n" + weather_block(cfg, '오늘 날씨를 쓴다면 이 실제 날씨와 맞게.') +
              f"# 기억\n{memory(store)}\n\n"
              f"# 지난 편지 (같은 말 되풀이하지 않기)\n{''.join(clip(store['letters'][k]['body'], 500) for k in prev) or '(없음)'}\n\n"
              f"# 오늘 주고받은 메시지\n{history(store, cfg, n=40, days=1) or '(없음)'}\n\n"
              f"# 쓰는 법\n{names(cfg, P(cfg, 'letter', '손편지. 500~900자. 오늘 나눈 이야기를 떠올리며.'))}\n- 편지 본문만 출력."
              + note(cfg))
    body, model = gemini(models(cfg, 'main'), system_prompt(cfg, scan_text(store, cfg)), prompt,
                         think_level=think(cfg, 'letter'), **gen(cfg, 'letter'))
    body = regex(cfg, re.sub(r'\*[^*\n]+\*', '', body)).strip()
    patch = {'letter': {'date': day, 'body': body, 'at': stamp(), 'model': model, 'replies': []}, 'force': force}
    mem = make_memory(store, cfg, letter=(day, body))
    if mem:
        patch.update(mem)
    return patch


def make_reply(store, cfg, day):
    lt = store['letters'].get(day)
    if not lt:
        sys.exit('그 날 편지가 없어요.')
    reps = lt.get('replies') or []
    if not reps or reps[-1]['from'] != 'me':
        log('답할 답장이 없어요.')
        return None
    if sum(1 for r in reps if r['from'] == 'ai') >= int(C(cfg, 'max_letter_replies')):
        log('이 편지에는 답글을 더 달지 않아요.')
        return None
    thread = '\n'.join(f"{who(cfg, r)}: {r['text']}" for r in reps)
    prompt = (fix_josa(f"{date_label(day)}에 네가 쓴 편지와, {C(cfg, 'user_name')}이(가) 거기에 단 답장이야. 마지막 답장에 답글을 써.\n\n") +
              f"# 네 편지\n{lt['body']}\n\n# 답장\n{thread}\n\n"
              f"# 쓰는 법\n{names(cfg, P(cfg, 'reply', '짧은 추신. 2~5문장.'))}\n- 본문만.\n{REPLY_RULE}" + note(cfg))
    sp = system_prompt(cfg, lt['body'] + '\n' + thread)
    text, model = talk(lambda more: gemini(models(cfg, 'main'), sp, prompt + more, think_level=think(cfg, 'letter'), **gen(cfg, 'chat')))
    text = regex(cfg, re.sub(r'\*[^*\n]+\*', '', text)).strip()
    return {'reply': {'date': day, 'item': {'id': new_id('r'), 'from': 'ai', 'text': text, 'at': stamp(), 'model': model}}}


# ---------------------------------------------------------------- 기억 (메시지 N개마다 · 편지 쓸 때 · 버튼)
def make_memory(store, cfg, extra_chat=(), letter=None, force=False):
    """단기 기억: N턴마다 그 구간을 (턴당 글자 수 × 턴) 정도로 요약해 하나 추가.
    단기 기억이 활성화 개수를 넘으면 오래된 것들을 장기 기억에 합침. 반환: {'short': 새 목록, 'memory': 새 장기 기억(있으면)}"""
    m = store['memory']
    short = list(store.get('short') or [])
    upto = max([m.get('upto') or ''] + [b.get('upto') or '' for b in short])
    rows = [r for r in store['view'] if r['at'] > upto] + list(extra_chat)
    rows += [dict(r, text='(만나서) ' + clip(r.get('text'), 600)) for r in store.get('rp') or [] if r['at'] > upto and not r.get('cmd')]
    rows.sort(key=lambda r: r['at'])
    turns = len({r['at'] for r in rows if r['from'] == 'ai'})
    if not force and not letter and turns < int(C(cfg, 'short_every')):
        return None
    out = {}
    u, a = C(cfg, 'user_name'), real_name(cfg)          # 기억엔 카톡 이름(예: 오빠) 말고 실제 이름으로
    rows = sorted(rows + dm_lines(cfg, upto), key=lambda r: r['at'])     # 인스타 디엠도 같이 (서버에만 있어서 여기서 읽음)
    nick = C(cfg, 'ai_name')
    mdl = models(cfg, 'light')
    call = f"- 캐릭터 이름: {a} (카톡 이름 '{nick}' 대신 꼭 이 이름으로 적기. 대화 속에서 누가 '{nick}'라고 부른 말은 인용해도 됨)\n" if a != nick else ''
    if rows or letter:
        convo = '\n'.join(f"[{r['at'][5:16].replace('T', ' ')}] {r.get('who') or (a if r['from'] == 'ai' else u)}: {r.get('text') or ('(음성)' if r.get('audio') else '(영상)' if r.get('video') else '(사진)')}" for r in rows[-300:])
        lt = f"\n\n# 이 날 쓴 편지\n{letter[1]}" if letter else ''
        size = min(3000, max(150, int(C(cfg, 'short_chars')) * max(turns, 1)))
        prompt = (fix_josa(f"아래는 {a}와(과) {u}이(가) 나눈 대화의 한 구간이야. 이 구간에 있었던 일을 {size}자 안쪽으로 요약해 줘.\n") +
                  f"- 무슨 일이 있었는지, {u}에 대해 새로 알게 된 것, 약속·앞으로 있을 일(날짜 포함), 감정·관계의 변화 위주.\n"
                  "- 짧은 문장 목록으로, 대화에 실제로 나온 것만. 지어내지 마.\n" +
                  (f"- '(인스타 디엠)' 줄은 인스타그램 디엠이야. 다른 사람과 주고받은 디엠이면 그 사람이 누군지, 어떤 사이인지, 무슨 얘기를 했는지도 적어.\n" if any(r.get('dm') for r in rows) else '') + call + "\n"
                  f"# 대화\n{convo or '(없음)'}{lt}")
        try:
            summary, _ = gemini(mdl, '너는 대화 기록을 간결하게 정리하는 비서야.', prompt, temperature=0.3, think_level='low')
        except SystemExit:
            log('[기억 정리 건너뜀]')
            return None
        short.append({'id': new_id('s'), 'summary': summary.strip(), 'from': rows[0]['at'] if rows else stamp(),
                      'upto': max([r['at'] for r in rows] or [upto or stamp()]), 'at': stamp()})
    keep = max(1, int(C(cfg, 'short_count')))
    over = short[:-keep] if len(short) > keep else []
    if over or (force and not rows and short):
        over = over or short[:]                      # '지금 다시 정리'인데 새 대화가 없으면: 단기 기억을 전부 장기 기억으로
        merged = '\n'.join(f"- [{b['from'][5:10]}~{b['upto'][5:10]}] {b['summary']}" for b in over)
        prompt = (fix_josa(f"{a}이(가) {u}와(과) 대화할 때 참고할 장기 기억을 {C(cfg, 'memory_chars')}자 안쪽으로 다시 정리해 줘.\n") +
                  f"- 기존 장기 기억에 아래 지난 일들을 합쳐. {u}에 대한 사실, 관계, 약속, 중요한 사건 위주로. 인스타 디엠으로 알게 된 다른 사람들과의 사이도 짧게 남겨.\n"
                  "- 오래되고 덜 중요한 건 과감히 빼. 기존 기억에 사람이 직접 고친 내용은 존중해. 지어내지 마.\n" + call +
                  (f"- 기존 기억에서 캐릭터를 가리키는 '{nick}' → '{a}' 로 바꿔 적기\n" if a != nick else '') + "\n"
                  f"# 기존 장기 기억\n{m.get('summary') or '(없음)'}\n\n# 합칠 지난 일들\n{merged}")
        try:
            summary, _ = gemini(mdl, '너는 대화 기록을 간결하게 정리하는 비서야.', prompt, temperature=0.3, think_level='low')
            out['memory'] = {'summary': summary.strip(), 'upto': over[-1]['upto'], 'at': stamp()}
            ids = {b['id'] for b in over}
            short = [b for b in short if b['id'] not in ids]
        except SystemExit:
            log('[장기 기억 합치기 건너뜀]')
    out['short'] = short
    return out


# ---------------------------------------------------------------- 보이스톡 · 페이스톡: 통화용 임시 키 (한 번만 쓰고 몇 분 뒤 만료)
CALL_FILE = 'data/call.json'
WIDGET = 'data/widget.json'


def widget_colors(cfg):
    c = cfg.get('wcolor') if isinstance(cfg.get('wcolor'), dict) else {}
    return {k: str(v).lower() for k, v in c.items() if k in ('bg', 'bg2', 'card', 'line', 'acc', 'text', 'sub') and re.fullmatch(r'#[0-9a-fA-F]{6}', str(v))}


def widget_data(store, cfg):
    t = now()
    ai = [r for r in store['chat'] if r['from'] == 'ai']
    since = str(C(cfg, 'anniv')).strip() or (store['chat'][0]['at'][:10] if store['chat'] else '')
    try:
        dday = (t.date() - datetime.strptime(since, '%Y-%m-%d').date()).days + 1
    except ValueError:
        dday = 0
    todo = store.get('todo') or []
    today = t.strftime('%Y-%m-%d')
    items = [x for x in todo if not x.get('done')] + [x for x in todo if x.get('done') and (x.get('done_at') or '')[:10] == today]
    wx = {}
    for k in ('weather_ai', 'weather_user'):
        q = str(C(cfg, k)).strip()
        if q and weather_at(q) and q in _WXS:
            wx[k[8:]] = dict(_WXS[q], place=q.split(',')[0] if not re.match(r'^-?\d', q) else '')
    km = None
    if len(wx) == 2 and all('lat' in x for x in wx.values()):
        import math
        (a1, o1), (a2, o2) = [(math.radians(x['lat']), math.radians(x['lon'])) for x in (wx['ai'], wx['user'])]
        h = math.sin((a2 - a1) / 2) ** 2 + math.cos(a1) * math.cos(a2) * math.sin((o2 - o1) / 2) ** 2
        km = round(2 * 6371 * math.asin(math.sqrt(h)))
    for x in wx.values():
        x.pop('lat', None), x.pop('lon', None)
    lt = max(store['letters']) if store['letters'] else ''
    first = next((x.strip() for x in ((store['letters'].get(lt) or {}).get('body') or '').split('\n') if x.strip()), '')
    return {
        'name': str(C(cfg, 'wg_name')).strip() or C(cfg, 'ai_name'), 'first': str(C(cfg, 'wg_name')).strip() or first_name(cfg), 'user': C(cfg, 'user_name'), 'user_first': given(C(cfg, 'user_name')), 'av': cfg.get('ai_photo') or '',
        'status': ((store.get('status') or {}).get('text') or ''),
        'dday': dday, 'since': since,
        'now': {k: v for k, v in (store.get('now') or {}).items() if k in ('doing', 'place', 'mood', 'think', 'miss', 'at')},
        'last': [], 'last_at': ai[-1]['at'] if ai else '',      # last: 예전 위젯 스크립트가 안 멈추게
        'talk_at': store['chat'][-1]['at'] if store['chat'] else '',
        'km': km,
        'song': {k: v for k, v in (store.get('song') or {}).items() if k in ('title', 'artist', 'art', 'url', 'say', 'day')} if (store.get('song') or {}).get('title') else None,
        'todo': [{'id': x['id'], 't': x['text'], 'done': bool(x.get('done')), 'by': x.get('by', 'me'), 'who': todo_who(x)} for x in items if todo_who(x) == 'ai'][:8] +
                [{'id': x['id'], 't': x['text'], 'done': bool(x.get('done')), 'by': x.get('by', 'me'), 'who': todo_who(x)} for x in items if todo_who(x) == 'me'][:8],
        'todo_left_ai': sum(1 for x in todo if not x.get('done') and todo_who(x) == 'ai'),
        'todo_left': sum(1 for x in todo if not x.get('done')),
        'weather': wx,
        'letter': {'date': lt, 'line': clip(first, 80)} if lt else None,
        'colors': widget_colors(cfg),
        'css': str(cfg.get('wcss') or '')[:8000],
    }


WIDGET_KID = 'data/widget.kid'


def key_id():
    """열쇠 확인값: 열쇠로 0 블록을 잠근 앞 4바이트 (16진수 8자). 위젯 · 사이트와 같은 열쇠인지 비교만 하는 용도"""
    from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes
    k = ''.join((os.environ.get('VAULT_KEY') or '').split())
    raw = base64.b64decode(k + '=' * (-len(k) % 4))
    e = Cipher(algorithms.AES(raw), modes.ECB()).encryptor()
    return (e.update(bytes(16)) + e.finalize())[:4].hex()


def write_key_id():
    try:
        kid, p = key_id(), path(WIDGET_KID)
        old = open(p, encoding='utf-8').read().strip() if os.path.exists(p) else ''
        if old != kid:
            os.makedirs(os.path.dirname(p), exist_ok=True)
            with open(p, 'w', encoding='utf-8') as f:
                f.write(kid + '\n')
    except Exception as e:
        print(f'[열쇠 확인값 못 씀] {type(e).__name__}')


def write_widget(store, cfg):
    """바뀐 게 있을 때만 새로 씀 (안 그러면 20분마다 쓸데없는 기록이 쌓임)"""
    write_key_id()
    try:
        d = widget_data(store, cfg)
    except Exception as e:
        print(f'[위젯 못 만듦] {type(e).__name__}')
        return False
    old = load(WIDGET, None) or {}
    if {k: v for k, v in old.items() if k != 'at'} == d:
        return False
    d['at'] = stamp()
    write(WIDGET, d)
    return True
RETIRED_LIVE = {'gemini-2.5-flash-native-audio-preview-09-2025', 'gemini-2.5-flash-native-audio-preview-12-2025',
                'gemini-3.1-flash-live-preview', 'gemini-live-2.5-flash-preview', 'gemini-2.0-flash-live-001'}


def make_call(cfg, kind='voice'):
    """브라우저가 Gemini Live(실시간 음성)에 직접 붙을 수 있게, AI Studio 키로 1회용 임시 키를 만들어 암호화해 둠. 진짜 키는 브라우저에 안 감"""
    t = datetime.now(timezone.utc)
    model = str(C(cfg, 'call_model')).strip()
    if model in RETIRED_LIVE or 'preview' in model and 'native-audio' in model:
        model = DEFAULTS['call_model']                     # 종료된 미리보기 모델 → 현재 모델로
    info = {'model': model, 'voice': str(C(cfg, 'call_voice')), 'at': stamp(), 'exp': (t + timedelta(minutes=10)).isoformat(), 'weather': weather_lines(cfg)}
    prov = str(C(cfg, 'call_provider'))
    if kind == 'face' and str(C(cfg, 'call_face')) == 'google':
        prov = 'vertex' if (os.environ.get('VERTEX_JSON') or '').strip() else 'studio'   # 페이스톡은 화면을 볼 수 있는 구글로
    eleven_key = (os.environ.get('ELEVENLABS_API_KEY') or '').strip()
    if prov == 'eleven' or (prov == 'auto' and eleven_key and str(C(cfg, 'eleven_agent')).strip()):
        # ElevenLabs: 에이전트의 15분짜리 1회용 연결 주소 (API 키는 브라우저로 안 감)
        agent = str(C(cfg, 'eleven_agent')).strip()
        if not agent:
            sys.exit('설정 → 보이스톡에 ElevenLabs 에이전트 ID를 넣어 주세요.')
        if os.environ.get('AI_MOCK'):
            return {'call_token': dict(info, provider='eleven', signed_url='wss://mock.elevenlabs/convai?agent_id=' + agent)}
        if not eleven_key:
            sys.exit('ElevenLabs로 통화하려면 Secret ELEVENLABS_API_KEY 가 필요해요.')
        req = urllib.request.Request('https://api.elevenlabs.io/v1/convai/conversation/get-signed-url?agent_id=' + urllib.parse.quote(agent),
                                     headers={'xi-api-key': eleven_key})
        try:
            with urllib.request.urlopen(req, timeout=30) as r:
                url = json.load(r)['signed_url']
        except urllib.error.HTTPError as e:
            try:
                d = json.loads(e.read().decode('utf-8', 'replace')).get('detail')
                why = (d.get('status') or d.get('message')) if isinstance(d, dict) else str(d or '')
            except Exception:
                why = ''
            sys.exit(f'ElevenLabs 연결 주소를 못 받았어요: HTTP {e.code} {str(why)[:120]} (키 권한 · 에이전트 ID 확인)')
        return {'call_token': dict(info, provider='eleven', signed_url=url)}
    if prov == 'vertex' or (prov == 'auto' and (os.environ.get('VERTEX_JSON') or '').strip()):
        # 버텍스(구글 클라우드 크레딧): 서비스 계정으로 1시간짜리 접속 토큰을 만들어 넘김
        v = ('mock-project', 'mock-vertex-token') if os.environ.get('AI_MOCK') else vertex_token()
        if not v:
            sys.exit('버텍스로 통화하려면 Secret VERTEX_JSON 이 필요해요.')
        return {'call_token': dict(info, provider='vertex', token=v[1], project=v[0], location=str(C(cfg, 'call_location')).strip() or 'us-central1')}
    if os.environ.get('AI_MOCK'):
        return {'call_token': dict(info, token='mock-token')}
    key = next((os.environ.get(n, '').strip() for n in KEY_NAMES if os.environ.get(n, '').strip()), '')
    if not key:
        sys.exit('보이스톡·페이스톡은 AI Studio 키(GEMINI_API_KEY)가 필요해요. aistudio.google.com 에서 받아 Secret 에 넣어 주세요.')
    import warnings
    warnings.filterwarnings('ignore')
    from google import genai
    client = genai.Client(api_key=key, http_options={'api_version': 'v1alpha'})
    tok = client.auth_tokens.create(config={
        'uses': 1,
        'expire_time': t + timedelta(minutes=40),
        'new_session_expire_time': t + timedelta(minutes=10),
        'http_options': {'api_version': 'v1alpha'},
    })
    return {'call_token': dict(info, token=tok.name)}


# ---------------------------------------------------------------- 결과 덧붙이기
def archive(chat):
    month = now().strftime('%Y-%m')
    by = {}
    for r in chat:
        if r['at'][:7] < month:
            by.setdefault(r['at'][:7], []).append(r)
    for mth, rows in by.items():
        f = f'{ARCHIVE}chat-{mth}.json'
        old = load(f, None) or {'month': mth, 'chat': []}
        have = {x.get('id'): x for x in old['chat']}
        changed = not os.path.exists(path(f))
        for r in rows:
            if have.get(r['id']) != r:
                have[r['id']] = r
                changed = True
        if changed:
            write(f, {'month': mth, 'chat': sorted(have.values(), key=lambda x: x.get('at', ''))})


def write_files(patch):
    for p, txt in (patch.get('files') or {}).items():
        if p.startswith('data/images/feed/') and p.endswith('.enc') and '..' not in p:
            os.makedirs(os.path.dirname(path(p)), exist_ok=True)
            with open(path(p), 'w', encoding='utf-8') as f:
                f.write(txt)


def apply(store, patch):
    write_files(patch)
    store.pop('view', None)
    ids = {r.get('id') for r in store['chat']}
    for r in patch.get('chat') or []:
        if r['id'] not in ids:
            store['chat'].append(r)
    for rid, v in (patch.get('song_meta') or {}).items():      # 내가 보낸 노래: 커버 · 링크 (내가 붙인 링크는 그대로)
        for r in store['chat']:
            if r.get('id') == rid:
                r['song'] = dict(v, **{k: x for k, x in (r.get('song') or {}).items() if k == 'url' and x})
    for r in store['chat']:                       # 내 메시지 번역
        if r.get('id') in (patch.get('tr_me') or {}):
            r['tr'] = patch['tr_me'][r['id']]
    for rid, v in (patch.get('react') or {}).items():
        for r in store['chat']:
            if r.get('id') == rid:
                r.setdefault('react', {})['ai'] = v
    if patch.get('answered_upto') and patch['answered_upto'] > (store.get('answered_upto') or ''):
        store['answered_upto'] = patch['answered_upto']
    lt = patch.get('letter')
    if lt and (lt['date'] not in store['letters'] or patch.get('force')):
        store['letters'][lt['date']] = lt
    have = {x.get('id') for x in store.setdefault('rp', [])}
    for r in patch.get('rp') or []:
        if r['id'] not in have:
            store['rp'].append(r)
    store['rp'] = store['rp'][-1000:]
    alt = patch.get('rp_alt')                       # 다시 생성 → 같은 장면의 다른 버전 (스와이프)
    for r in store['rp'] if alt else []:
        if r.get('id') == alt['id']:
            alts = r.get('alts') or [{k: r.get(k) for k in ('text', 'st', 'model')}]
            alts = (alts + [{k: alt.get(k) for k in ('text', 'st', 'model')}])[-10:]
            r.update(alts=alts, sel=len(alts) - 1, text=alt['text'], st=alt.get('st'), model=alt.get('model'))
    if patch.get('rp_draft'):
        store['rp_draft'] = patch['rp_draft']
    rp = patch.get('reply')
    if rp and rp['date'] in store['letters']:
        reps = store['letters'][rp['date']].setdefault('replies', [])
        if rp['item']['id'] not in {x.get('id') for x in reps}:
            reps.append(rp['item'])
    if patch.get('memory'):
        old = store.get('memory') or {}
        if old.get('summary'):
            log = store.setdefault('memory_log', [])
            if not any(x.get('summary') == old['summary'] for x in log):
                log.append(old)
            store['memory_log'] = log[-40:]
        store['memory'] = patch['memory']
    if 'short' in patch:
        store['short'] = patch['short']
    if patch.get('filtered'):
        store['filtered'] = patch['filtered']
    if patch.get('status'):
        old = store.get('status') or {}
        if old.get('text'):
            store['status_log'] = (store.get('status_log') or []) + [old]
            store['status_log'] = store['status_log'][-30:]
        store['status'] = patch['status']
    if patch.get('status_retry'):
        store.setdefault('status', {})['next'] = patch['status_retry']
    if patch.get('now'):
        store['now'] = patch['now']
    if patch.get('song'):
        store['song'] = patch['song']
        store['song_log'] = ((store.get('song_log') or []) + [{k: patch['song'].get(k, '') for k in ('title', 'artist', 'day', 'asked')}])[-60:]
    if patch.get('song_retry'):
        store.setdefault('song', {})['retry'] = patch['song_retry']
    todo = store.setdefault('todo', [])
    for x in patch.get('todo_add') or []:
        if not any(not y.get('done') and todo_who(y) == todo_who(x) and too_similar(y['text'], x['text']) for y in todo):
            todo.append(x)
    for d in patch.get('todo_done') or []:
        mine = [y for y in todo if not y.get('done') and todo_who(y) == 'ai']     # 캐릭터는 자기 칸만 체크
        y = next((y for y in mine if y['text'].strip() == d.strip()), None) or next((y for y in mine if too_similar(y['text'], d)), None)
        if y:
            y.update(done=True, done_at=stamp(), done_by='ai')
    apply_feed(store, patch)
    if patch.get('img_mine'):                    # 내 사진 (AI로 만든 것): 사이트가 id 로 찾아감. 최근 10개만
        store['img_mine'] = [x for x in store.get('img_mine') or [] if x.get('id') != patch['img_mine'].get('id')][-9:] + [patch['img_mine']]
    archive(store['chat'])                       # 지난달까지 대화는 월별 기록으로 (지워지기 전에)
    cut = (now() - timedelta(days=KEEP_DAYS)).strftime('%Y-%m-%d')
    store['chat'] = sorted((r for r in store['chat'] if r['at'][:10] >= cut), key=lambda r: r['at'])
    if patch.get('call_token'):
        write(CALL_FILE, patch['call_token'])
    store['updated_at'] = stamp()
    return store


def main():
    global TZ
    ap = argparse.ArgumentParser()
    ap.add_argument('mode', choices=['run', 'chat', 'letter', 'reply', 'memory', 'nudge', 'ping', 'rp', 'call', 'tick', 'apply', 'notify', 'status', 'widget', 'now', 'song', 'feed', 'post', 'feedprof', 'img', 'dm'])
    ap.add_argument('--action', default='reply')
    ap.add_argument('patch', nargs='?')
    ap.add_argument('--date', default='')
    ap.add_argument('--force', action='store_true')
    ap.add_argument('--out')
    a = ap.parse_args()
    decided = False
    if a.mode == 'run' and not (os.environ.get('Q') or '').strip():
        a.mode = 'nudge'            # tick 이 보내기로 정했거나(K=nudge), 요청 없는 실행 → 먼저 연락
        decided = os.environ.get('K') == 'nudge'
        if os.environ.get('K') in ('status', 'now', 'song', 'post', 'feed', 'dm'):
            a.mode = os.environ['K']    # tick: 상태메시지 / 위젯의 '지금' 바꿀 때가 됨
    if a.mode == 'run':             # 사이트가 보낸 요청 (암호화돼 있어서 기록엔 무슨 요청인지 안 보임)
        try:
            q = json.loads(unseal(os.environ.get('Q') or ''))
        except Exception:
            sys.exit('요청을 풀지 못했어요. 사이트의 열쇠와 Secret VAULT_KEY 가 같은지 확인해 주세요.')
        a.mode = q.get('mode') if q.get('mode') in ('chat', 'letter', 'reply', 'memory', 'ping', 'rp', 'call', 'status', 'now', 'song', 'feed', 'post', 'feedprof', 'img', 'dm') else 'chat'
        a.action = str(q.get('action') or 'reply')
        a.hint = str(q.get('hint') or '')[:600 if a.mode == 'img' else 400]
        a.rid = str(q.get('rid') or '')
        a.imgm = str(q.get('model') or '').strip()[:80]
        a.dmstart = {'to': str(q.get('to') or ''), 'why': str(q.get('hint') or '')[:300]} if q.get('to') else None
        a.date = str(q.get('date') or '')
        a.force = str(q.get('force')).lower() == 'true'
        PAY_ON[0] = not q.get('nopay')
        IMSG[0] = bool(q.get('imsg'))
    cfg = load(CONFIG, None) or {}
    try:
        TZ = ZoneInfo(C(cfg, 'timezone'))
        lvl = SAFETY_LEVEL.get(str(cfg.get('safety') or 'off'), 'OFF')
        for x in SAFETY:
            x['threshold'] = lvl
    except Exception:
        pass
    VERTEX['first'] = C(cfg, 'provider') != 'studio'
    VERTEX['only'] = C(cfg, 'provider') == 'vertex_only'
    VERTEX['location'] = str(C(cfg, 'vertex_location')).strip()
    if a.mode in ('apply', 'notify'):
        try:
            with open(a.patch, encoding='utf-8') as f:
                patch = json.load(f)
        except (OSError, TypeError):
            log('덧붙일 결과가 없어요.')
            return
        if a.mode == 'notify':
            notify(patch)
            return
        if patch.get('ping'):
            return
        if patch.get('usage'):
            try:
                usage_add(patch['usage'])
            except Exception as e:
                print(f'[사용량 기록 못 함] {type(e).__name__}')
            if not any(k not in ('usage', 'char') for k in patch):
                return                                  # 사용량만 있으면 대화 파일은 안 건드림
        st = apply(load_store(), patch)
        write(STORE, st)
        if any(k in patch for k in ('feed_ai', 'feed_fr', 'post_new', 'feed_prof', 'feed_imp')):
            try:
                share_refresh(st, cfg)                  # 친구에게도 바로 보이게 공유 파일 새로
            except Exception as e:
                print(f'[공유 파일 못 고침] {type(e).__name__}')
            if sb_key(cfg):
                try:                                    # 공용 서버에도 (몇 번 올려도 한 번만 들어감)
                    sb_push(st.get('feed'), st.get('feed_acts'), ['me'] if share_cfg(cfg).get('ai') is False else ['me', 'ai'], cfg)
                except Exception as e:
                    print(f'[피드 서버에 못 올림] {type(e).__name__}')
        st = load_store()
        use_gps(cfg, st)
        write_widget(st, cfg)
        log('저장했어요.')
        return
    if not cfg:
        sys.exit(f'{CONFIG} 를 읽지 못했어요. 사이트 설정에서 먼저 저장해 주세요.')
    store = load_store()
    use_gps(cfg, store)
    if a.mode == 'widget':                       # tick: 사이트에서 바꾼 할 일 · 날씨를 위젯 파일에
        if write_widget(store, cfg) and a.out:
            with open(a.out, 'a', encoding='utf-8') as f:
                f.write('widget=1\n')
        return
    try:
        patch = run_mode(a, store, cfg, decided)
    except Refused:
        patch = {'filtered': {'at': stamp(), 'mode': a.mode}}
    if patch == 'tick':
        return
    if USAGE:
        patch = patch if isinstance(patch, dict) else {}
        patch['usage'] = {'at': stamp(), 'mode': a.mode, 'calls': USAGE}
    if patch and a.out:
        write_plain(a.out, patch)
        log('만들었어요.')


def run_mode(a, store, cfg, decided):
    if a.mode == 'chat':
        patch = make_chat(store, cfg)
    elif a.mode == 'letter':
        patch = make_letter(store, cfg, a.date or letter_day(), a.force)
    elif a.mode == 'reply':
        patch = make_reply(store, cfg, a.date or letter_day())
    elif a.mode == 'nudge':
        patch = make_nudge(store, cfg, decided)
    elif a.mode == 'tick':
        go = should_nudge(store, cfg)
        st = not go and status_due(store, cfg)       # 먼저 연락이랑 겹치면 상태메시지는 다음 확인 때
        nw = not go and not st and now_due(store, cfg)
        sg = not go and not st and not nw and song_due(store, cfg)
        ps = not go and not st and not nw and not sg and post_due(store, cfg)
        fr = feed_due(store)                         # 내 게시물 · 댓글에 아직 반응 안 했으면 (앱을 바로 닫아도) 알아서 반응
        if not fr:
            try:
                fr = bool(sb_zposts(store, cfg))         # zzunsta 에서 올린 내 글이 있으면 가져와서 반응
            except Exception as e:
                print(f'[zzunsta 글 확인 못 함] {type(e).__name__}')
        if not fr:
            try:
                fr = friend_due(store, cfg)              # 친구가 내 캐릭터 게시물 · 댓글에 댓글을 달았으면
            except Exception as e:
                print(f'[친구 확인 못 함] {type(e).__name__}')
        dm = False
        try:
            dm = bool(sb_key(cfg) and sb_dm_todo(cfg, ('ai',)))      # 공용 서버: 캐릭터에게 온 디엠
        except Exception as e:
            print(f'[디엠 확인 못 함] {type(e).__name__}')
        if a.out:
            with open(a.out, 'a', encoding='utf-8') as f:
                f.write(f"go={'1' if go else '0'}\nstatus={'1' if st else '0'}\nnow={'1' if nw else '0'}\nsong={'1' if sg else '0'}\npost={'1' if ps else '0'}\nfeed={'1' if fr else '0'}\ndm={'1' if dm else '0'}\n")
        return 'tick'
    elif a.mode == 'ping':
        patch = {'ping': True}
    elif a.mode == 'status':
        patch = make_status(store, cfg)
    elif a.mode == 'now':
        patch = make_now(store, cfg)
    elif a.mode == 'song':
        patch = make_song(store, cfg)
    elif a.mode == 'feed':
        patch = make_feed(store, cfg)
    elif a.mode == 'dm':
        sb_dm_run(cfg, store, start=getattr(a, 'dmstart', None))
        patch = {}
    elif a.mode == 'post':
        patch = make_post(store, cfg)
    elif a.mode == 'feedprof':
        patch = make_feedprof(store, cfg)
    elif a.mode == 'img':
        patch = make_myimg(dict(cfg, feed_img_models=a.imgm) if getattr(a, 'imgm', '') else cfg, getattr(a, 'hint', ''), a.action, getattr(a, 'rid', ''))   # 사진 만들기에서 고른 모델만
    elif a.mode == 'rp':
        patch = make_rp(store, cfg, a.action, getattr(a, 'hint', ''))
    elif a.mode == 'call':
        patch = make_call(cfg, a.action)
    else:
        patch = make_memory(store, cfg, force=True)
    return patch


if __name__ == '__main__':
    main()

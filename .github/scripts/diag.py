# 점검: 태그 댓글을 왜 못 잡는지 (개수만 찍음. 글 · 아이디 · 키는 안 찍음)
import sys, re
sys.path.insert(0, '.github/scripts')
import ai


def safe(name, f):
    try:
        f()
    except Exception as e:
        print(name, 'error', type(e).__name__)


cfg = ai.load(ai.CONFIG, None) or {}
store = ai.load_store()
sc = ai.share_cfg(cfg)
print('sb_key', bool(ai.sb_key(cfg)), 'share_id', bool(sc.get('id')), 'share_on', bool(sc.get('on')), 'ai_off', sc.get('ai') is False)
print('ftry_recent', (store.get('feed_ftry') or '') > ai.stamp(ai.now() - ai.timedelta(minutes=3)), 'has_cut', bool(store.get('feed_fstart')), 'done', len(store.get('feed_fdone') or []))
st = ai.sb_state(cfg) or {}
accs = st.get('accounts') or []
h = next((a.get('handle') for a in accs if ai.sb_lk(cfg, a.get('ckey') or '') == 'ai'), None)
print('accounts', len(accs), 'ai_acc', bool(h), 'people', len(st.get('people') or []), 'server_posts', len(st.get('posts') or []))
rx = re.compile(r'(?<![a-z0-9._])@' + re.escape(h or '\0') + r'(?![a-z0-9._])', re.I)
m = 0
for p in st.get('posts') or []:
    for c in p.get('comments') or []:
        m += bool(rx.search(str(c.get('text') or '')))
print('server comments tagging ai', m)
fd = {}


def f1():
    global fd
    fd = ai.friends_fetch(cfg)
safe('fetch', f1)
done = set(store.get('feed_fdone') or [])
cut = store.get('feed_fstart') or ai.stamp(ai.now() - ai.timedelta(days=1))
n = nd = nc = nb = 0
for d in fd.values():
    for q in d.get('posts') or []:
        for c in q.get('comments') or []:
            if isinstance(c, dict) and rx.search(str(c.get('text') or '')):
                n += 1
                nd += c.get('id') in done
                nc += ai.at_ts(c.get('at')) <= ai.at_ts(cut)
                nb += not re.fullmatch(r'[a-z0-9_-]+', str(c.get('by') or ''), re.I)
print('fids', len(fd), 'self_fids', sum(1 for d in fd.values() if d.get('self')), 'posts', sum(len(d.get('posts') or []) for d in fd.values()))
print('fdata comments tagging ai', n, 'already_done', nd, 'before_cut', nc, 'bad_by', nb)
safe('pending', lambda: print('pending kinds', [k[0] for k in ai.friend_pending(store, cfg, fd, None, ('ai',))]))
safe('due', lambda: print('friend_due', ai.friend_due(store, cfg)))
# 답글이 내 저장소엔 있는데 서버엔 없는지
tag = ai.sb_tag(cfg)
ackey = {a['id']: str(a.get('ckey') or '') for a in accs}
sb_ids = {p['id'] for p in st.get('posts') or [] if not p.get('mine') or not ackey.get(p.get('account'), tag + '-').startswith(tag + '-')}
my = st.get('my') or {}
Cm = set(my.get('comments') or [])
tagged_ids = {c.get('id') for d in fd.values() for q in d.get('posts') or [] for c in q.get('comments') or [] if isinstance(c, dict) and rx.search(str(c.get('text') or ''))}
tagged_pids = {q.get('id') for d in fd.values() for q in d.get('posts') or [] for c in q.get('comments') or [] if isinstance(c, dict) and rx.search(str(c.get('text') or ''))}
acts = store.get('feed_acts') or []
r = [(a, c) for a in acts for c in a.get('comments') or [] if isinstance(c, dict) and c.get('by') == 'ai' and c.get('to') in tagged_ids]
print('feed_acts', len(acts), 'ai replies to tagged', len(r), 'pid_in_sb_ids', sum(a.get('pid') in sb_ids for a, c in r), 'pushed', sum(c.get('id') in Cm for a, c in r))
print('tagged posts', len(tagged_pids), 'tagged pid in sb_ids', len(tagged_pids & sb_ids), 'acts on tagged posts', sum(1 for a in acts if a.get('pid') in tagged_pids))
srv_ids = {p['id'] for p in st.get('posts') or []}
print('tagged pid on server', len(tagged_pids & srv_ids), 'mine flag on those', sum(1 for p in st.get('posts') or [] if p['id'] in tagged_pids and p.get('mine')))
print('my keys', sorted(my.keys()))
# 서버 게시물 기준: 태그된 게시물에 ai 계정 댓글이 있는지, reply_to 가 맞는지
aid = next((a['id'] for a in accs if ai.sb_lk(cfg, a.get('ckey') or '') == 'ai'), None)
for p in st.get('posts') or []:
    cs = p.get('comments') or []
    tg = [c for c in cs if rx.search(str(c.get('text') or ''))]
    if not tg:
        continue
    ids_ = {c.get('id') for c in cs}
    mine_ = [c for c in cs if c.get('account') == aid]
    print('srv post: comments', len(cs), 'tagged', len(tg), 'ai comments', len(mine_), 'ai reply_to ok', sum(1 for c in mine_ if c.get('reply_to') in ids_), 'ai reply_to bad', sum(1 for c in mine_ if c.get('reply_to') and c.get('reply_to') not in ids_),
          'tagged answered', sum(1 for t_ in tg if any(c.get('reply_to') == t_.get('id') for c in mine_)), 'tagged in fdata', sum(1 for t_ in tg if t_.get('id') in tagged_ids), 'keys', sorted((cs[0] or {}).keys()) if cs else [])
fdp = {q.get('id'): q for d in fd.values() for q in d.get('posts') or []}
for a, c in r:
    q = fdp.get(a.get('pid')) or {}
    print('reply act: pid in fdata', bool(q), 'pid on server', a.get('pid') in srv_ids, 'pid looks', 'uuid' if re.fullmatch(r'[0-9a-f-]{36}', str(a.get('pid'))) else 'other', 'f is self', bool((fd.get(a.get('f')) or {}).get('self')))

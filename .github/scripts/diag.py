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

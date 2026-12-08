# 점검: 세계관이 캐릭터 프롬프트에 들어가는지 (길이 · 개수만 찍음)
import sys
sys.path.insert(0, '.github/scripts')
import ai
cfg = ai.load(ai.CONFIG, None) or {}
print('sb_key', bool(ai.sb_key(cfg)), 'tag', ai.sb_tag(cfg) == 't')
try:
    ws = ai.sb_worlds(cfg)
    print('accounts with world', len(ws), 'keys look', sorted(k.split('-')[0] + '-' + ('me' if k.split('-', 1)[1].startswith('me') else 'char') for k in ws))
    w = ws.get(f"{ai.sb_tag(cfg)}-ai") or {}
    print('char ai world', bool(w), 'text len', len(str(w.get('text') or '')), 'rels lines', len(str(w.get('rels') or '').splitlines()), 'profs', len(w.get('profs') or []), 'shared profs', sum(1 for x in w.get('profs') or [] if isinstance(x, dict) and x.get('shared')))
except Exception as e:
    print('worlds error', type(e).__name__)
b = ai.world_block(cfg, 'ai')
sp = ai.system_prompt(cfg, '')
print('world block len', len(b), 'in system prompt', bool(b) and b in sp, 'has my profile', '너의 프로필' in b, 'has calls', '부르는 호칭' in b)

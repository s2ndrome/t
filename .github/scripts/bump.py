"""사이트 파일이 바뀌면 index.html 의 빌드 표시와 ?v= 를 새로 매김 (커밋 전에 실행).
사이트는 이 표시가 바뀐 걸 보면 스스로 새로고침해요 → GitHub Pages 캐시(10분) 때문에 늦게 반영되던 것 해결."""
import hashlib, re, pathlib
root = pathlib.Path(__file__).resolve().parents[2]
files = ['style.css', 'core.js', 'theme.js', 'deco.js', 'stk.js', 'app.js']
idx = root / 'index.html'
html = idx.read_text(encoding='utf-8')
base = re.sub(r'<meta name="build" content="[^"]*">\n?|\?v=[0-9a-f]+', '', html)
h = hashlib.sha1((base + ''.join((root / f).read_text(encoding='utf-8') for f in files)).encode()).hexdigest()[:10]
for f in files:
    html = re.sub(r'(["\'])' + re.escape(f) + r'(\?v=[0-9a-f]+)?\1', lambda m: f'{m.group(1)}{f}?v={h}{m.group(1)}', html)
if '<meta name="build"' in html:
    html = re.sub(r'<meta name="build" content="[^"]*">', f'<meta name="build" content="{h}">', html)
else:
    html = html.replace('<meta charset="utf-8">', f'<meta charset="utf-8">\n<meta name="build" content="{h}">', 1)
idx.write_text(html, encoding='utf-8')
print(h)

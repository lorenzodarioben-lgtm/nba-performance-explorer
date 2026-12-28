"""Run from the approved project root. Never use the checkout as Docker context."""
from pathlib import Path
from shutil import copy2,copytree,ignore_patterns
import sys,hashlib,json
out=Path(sys.argv[1]).resolve()
out.mkdir()
def copy(p):
    p=Path(p)
    (out/p.parent).mkdir(exist_ok=True,parents=True)
    copy2(p,out/p)
for p in 'package.json package-lock.json frontend/index.html frontend/vite.config.ts'.split():
    copy(p)
for name in ['backend','frontend','packages/contracts']:
    for p in ['tsconfig.json','package.json']: copy(Path(name)/p)
    copytree(name+'/src',out/name/'src',ignore=ignore_patterns('.env*','*.log','*.tmp','__pycache__'))
copytree('frontend/public',out/'frontend/public')
for p in 'b_checks b_data b_publish b_scenario b_score b_sim core d_local d_models d_runtime models rotation scenario'.split():
    copy('ml/'+p+'.py')
for p in 'd_config.json evidence.ts tip.ts requirements.txt'.split():copy('ml/'+p)
for p in Path('ml').glob('*.schema.json'):copy(p)
for p in Path('portable').iterdir():
    if p.is_file() and p.name!='stage.py':copy(p)
archive=out/'backend/src/features/event-archive/data'
idx=json.loads((archive/'index.json').read_bytes())
def check(name,meta):
    raw=(archive/name).read_bytes()
    if len(raw)!=meta['bytes'] or hashlib.sha256(raw).hexdigest()!=meta['sha256']:
        raise ValueError(name)
check('players.index',idx['players'])
for s in idx['seasons']:
    for k in ['shots','plays','stints']:
        if s.get(k):check(s['season']+'.'+k,s[k])
print('Verified',len(idx['seasons']),'seasons',sum(p.stat().st_size for p in archive.iterdir()),'bytes')
for p in out.rglob('*'):
    if p.is_file() and (p.name.startswith('.env') or p.suffix in ['.joblib','.pem','.key']):raise ValueError(p)

records={}
for p in sorted(out.rglob('*')):
    if p.is_file():
        raw=p.read_bytes()
        records[p.relative_to(out).as_posix()]=[len(raw),hashlib.sha256(raw).hexdigest()]
(out/'source.json').write_text(json.dumps(records,indent=1),encoding='utf8')
print(len(records),'source files')

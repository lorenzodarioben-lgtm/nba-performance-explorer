"""Directory backups. Trust the release and backup source, never arbitrary pickle files."""
import hashlib, json, os, re, shutil, sys
from pathlib import Path
from importlib.metadata import version
HERE = Path(__file__).resolve().parent
ML = HERE.parent/'ml'
FIXED = """2026.joblib manifest.json state.json snapshot.json rotation2026.json pred2025.json
audit.json study.json lock.json 5b/opening-2026.json 5b/score-2026.json 5b/checks.json
5d/prior.json 5d/fit2026.joblib 5d/impact2026.json 5d/comparison.json
5d/availability.json 5d/scorecheck.json""".split()

def read(p):
    return json.loads(p.read_bytes())

def sha(p):
    return hashlib.sha256(p.read_bytes()).hexdigest()

def check(ok, msg):
    if not ok:
        raise ValueError('Release verification failed: '+str(msg))

def fixed(w):
    meta=read(w/'manifest.json')
    check(sha(w/'2026.joblib')==meta['models']['2026']['sha'],'5A model')
    for name,h in meta['hashes'].items():
        check(sha(w/name)==h,name)
    for name,h in read(ML/'d_config.json')['artifacts'].items():
        check(sha(w/'5d'/name)==h,name)
    return {n:sha(w/n) for n in FIXED}

def verify(w):
    check(fixed(w)==read(HERE/'pins.json'),'wrong model or frozen evidence')
    source=w/'5d/source'
    live=w/'5d/live'
    state=read(source/'current/state.json')
    check(not state.get('replay') and state['feeds']['schedule']['checkedAt'],'schedule or replay')
    for n in ['players.json','reports.jsonl','roster.jsonl','schedule-2026-27.jsonl']:
        check((source/'current'/n).stat().st_size,n)
    slots=read(source/'active.json')
    check(slots,'season slots')
    for slot in slots:
        check(re.fullmatch(r'season-[\w-]+',slot),'slot')
        folder=source/slot
        entry=read(folder/'index.json')['seasons'][-1]
        players=folder/(entry['season']+'.'+entry['gamesSha256']+'.players')
        offsets=read(Path(str(players)+'.json'))
        check(offsets and max(start+n for start,n,_ in offsets.values())==players.stat().st_size,'player slice index')
        for k in ['games','summary']:
            check(sha(folder/(entry['season']+'.'+k+'.json.gz'))==entry[k+'Sha256'],slot+' '+k)
        for item in read(folder/'extras-index.json')['rosters']:
            check(sha(folder/(item['season']+'.rosters.json.gz'))==item['sha256'],'rosters')
        events=folder/'events'
        idx=read(events/'index.json')
        check(sha(events/'players.index')==idx['players']['sha256'],'event players')
        for row in idx['seasons']:
            for k in ['shots','plays','stints']:
                if row.get(k):
                    check(sha(events/(row['season']+'.'+k))==row[k]['sha256'],k)
    ptr=read(live/'latest.json')
    history=ptr['history']
    check(history[-1]==ptr['snapshot'] and ptr['coherent'] in history and len(set(history))==len(history),'history')
    for rev in history:
        check(re.fullmatch('[a-f0-9]{20}',rev),'revision')
        folder=live/rev
        hashes=read(folder/'hashes.json')
        check(hashes['bundle.json']==ptr['hashes'][rev],rev)
        check({'input.json','bundle.json','path.json','issues.json','grades.json'}<=hashes.keys(),rev)
        for name,h in hashes.items():
            check(re.fullmatch(r'[a-z-]+\.json',name) and sha(folder/name)==h,rev+'/'+name)
        b=read(folder/'bundle.json')
        check(b['snapshot']==rev and b['mode']=='prospective',rev)
        if rev==ptr['coherent']:check(b['paths']==10000,'season paths')
        if rev==ptr['snapshot']:check(b['model']==read(ML/'d_config.json')['model'],'promoted model')
    check(any((w/'issued').glob('*.json')),'missing initial ledger')
    for p in (w/'issued').glob('*.json'):check(read(p)['mode']=='issued',p.name)
    return ptr['snapshot']

def inventory(w):
    files=[w/n for n in FIXED]+list((w/'issued').glob('*.json'))
    source=w/'5d/source'
    live=w/'5d/live'
    files.extend([source/'active.json',live/'latest.json'])
    for k in ['failure.json','play.json']:
        if (live/k).exists():files.append(live/k)
    for rev in read(live/'latest.json')['history']:
        check(re.fullmatch('[a-f0-9]{20}',rev),'revision')
        files.extend((live/rev).glob('*.json'))
    for slot in ['current',*read(source/'active.json')]:
        check(re.fullmatch(r'current|season-[\w-]+',slot),'invalid slot')
        files.extend(p for p in (source/slot).rglob('*') if p.is_file() and p.suffix in
            {'.json','.jsonl','.png','.gz','.players','.index','.plays','.shots','.stints'})
    return {p.relative_to(w).as_posix():[p.stat().st_size,sha(p)] for p in files}

def transfer(w,out,restore):
    check(not out.exists() and not out.is_relative_to(w),'choose a new, separate destination')
    before=inventory(w)
    if restore:check(read(w/'inventory.json')==dict(format=1,files=before),'backup checksum')
    tmp=out.with_name(out.name+'.partial')
    tmp.mkdir(mode=0o700,parents=True)
    for name in before:
        dst=tmp/name
        dst.parent.mkdir(parents=True,exist_ok=True)
        shutil.copy2(w/name,dst)
    check(before==inventory(tmp)==inventory(w),'store moved during copy, retry to new destination')
    rev=verify(tmp)
    if not restore:(tmp/'inventory.json').write_text(json.dumps(dict(format=1,files=before),indent=1))
    tmp.rename(out)
    print(rev,len(before),'files',sum(v[0] for v in before.values()),'bytes')

def runtime():
    check(sys.version_info[:2]==(3,12),'requires Python 3.12')
    for line in (ML/'requirements.txt').read_text().splitlines():
        n,v=line.split('==')
        check(version(n)==v,line)

if __name__=='__main__':
    cmd=sys.argv[1]
    w=Path(sys.argv[2]).resolve()
    if cmd=='verify':print(verify(w))
    elif cmd in ('backup','restore'):transfer(w,Path(sys.argv[3]).resolve(),cmd=='restore')
    else:raise SystemExit('verify WORK | backup WORK NEW | restore BACKUP NEW')



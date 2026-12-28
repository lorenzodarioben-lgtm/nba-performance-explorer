"""Materialize small summary and artifact provenance, independent of the current pointer."""
from d_models import D, ROOT, W, read, load, write, digest, joblib, Strength, np, REG
from d_title import METHODS
from d_runtime import verify
from statistics import mean
import sys,sklearn,scipy
from collections import Counter

def summarize():
    _,strength=joblib.load(D/'open2026.joblib')
    prior=dict(league=strength.league,team={str(i):v.tolist() for i,v in strength.team.items()})
    if not (D/'prior.json').exists(): write(D/'prior.json',prior)
    assert prior==load(D/'prior.json')
    verify()
    source={p.name:digest(p) for p in sorted(ROOT.glob('d_*')) if p.is_file()}
    source.update({p.name:digest(p) for p in sorted(ROOT.glob('b_*.py'))})
    hashes={p.name:digest(p) for p in D.iterdir() if p.is_file() and p.suffix in ('.raw','.joblib','.gz','.json') and p.name not in ('summary.json','owner.json')}
    history=read('audit')
    result=dict(hashes=hashes,code=source,protocol=digest(ROOT/'PASS_5D_PROTOCOL.md'),python=sys.version,sklearn=sklearn.__version__,numpy=np.__version__,scipy=scipy.__version__,
                annual={k:v for k,v in history.items() if k[:4]>='2021'},archive=sum(sum(v['counts'].values()) for v in history.values()),
                seed=52627,game=load(D/'comparison.json')[REG]['pooled'],title={},score={},series=load(D/'series.json')['summary'])
    for tag in ['mid','late','pre']:
        ds=[load(D/f'title-{y}-{tag}.json')['data'] for y in range(2021,2026)]
        result['title'][tag]={}
        for k in METHODS:
            r={field:mean(d[k][field] for d in ds) for field in ['titleBrier','winsMAE','rankMAE','coverage']}
            r.update(favouriteHits=sum(d[k]['hit'] for d in ds),betterYears=sum(d[k]['titleBrier']<d['decade']['titleBrier'] for d in ds),
                qualification={m:mean(d[k]['qualification'][m] for d in ds) for m in ['loss','brier','accuracy']},n=150,
                champions=[[d[k]['champion'],d[k]['mass'],d[k]['rank'],d[k]['favourite']] for d in ds])
            result['title'][tag][k]=r
            print(tag,k,*[round(n,4) for n in list(r.values())[:4]],*[round(n,4) for n in r['qualification'].values()])
    scores=load(D/'scorecheck.json')
    for k in ['decade','stack']:
        result['score'][k]={f:mean(scores[str(y)][k]['team'][f] for y in range(2021,2026)) for f in ['mae','coverage','width']}
    print(result['score'],result['archive'])
    result['active']=load(ROOT/'d_config.json')
    result['folds']=load(D/'folds.json')
    result['verification']=load(D/'verification.json')
    result['recovery']=load(D/'recovery.json')
    result['sourceHashes']={f['Path'].split(chr(92))[-1]:f['Hash'] for f in load(D/'original/hashes.json')}
    result['injury']=load(D/'availability.json')
    result['injuryInputs']={'transactions':digest(D/'moves.raw'),'pdfs':len(load(D/'reports.json')['reports'])}
    result['scenario']={k:{t:r[t] for t in ('DEN','LAL','n','coef','scale','request','noop') if t in r}
                        for k,r in load(D/'trace.json').items()}
    result['integrated']=load(D/'integrated-full-a809ee40bfea6512c5f3.json')['result']['results']
    result['liveCheck']={}
    for rev in ('560053f230b603893d14','429b8dac79399ad23c0d','a809ee40bfea6512c5f3','b90c971f9478d4064256'):
        b=load(D/'live'/rev/'bundle.json')
        result['liveCheck'][rev]=dict(issues=len(load(D/'live'/rev/'issues.json')),generated=b['generated'],
            checked=b['reconciliation']['schedule']['checkedAt'],model=b['model'],through=b['through'],paths=b['paths'],
            grades=b['shadow']['grades'],game=next(g for g in b['games'] if g['id']=='0022600012'))
    result['scope']='Retrospective. Regular pooled 2021-22 to 2025-26. Corrected boxes. Mid/late fixture lists approximate.'
    result['comparison']=load(D/'comparison.json')
    write(D/'summary.json',result)
    (ROOT/'PASS_5D_RESULTS.json').write_text(__import__('json').dumps(result,indent=2,allow_nan=False),encoding='utf8')
if __name__=='__main__':summarize()

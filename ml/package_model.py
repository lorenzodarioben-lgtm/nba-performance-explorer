from core import *
import sys
from importlib.metadata import version

def package():
    source=read('snapshot')
    lock=read('lock')
    audit=read('audit')
    artifacts={}
    for year in [2025,2026]:
        pred=read(f'pred{year}')
        assert digest(W/f'{year}.joblib')==pred['sha']
        assert pred['key']['code']==[digest(ROOT/k) for k in ('core.py','models.py','protocol.md','requirements.txt')]
        assert pred['key']['history']==[digest(W/(season(i)+'.json')) for i in range(1983,year+1)]
        artifacts[str(year)]=dict(version=f'5a-v1-{year}-'+pred['sha'][:12],sha=pred['sha'],
            through=pred['through'],calibration='none',window=[year-10,year-1],
            fitGames=sum(audit[season(i)]['counts'][REG] for i in range(year-10,year)))
    assert lock['choice']=='decade'
    state=read('state')
    assert state['order']==NAMES
    files=['state.json','snapshot.json','rotation2026.json','pred2025.json','study.json','lock.json']
    meta=dict(algorithm=lock['choice'],models=artifacts,featureOrder=NAMES,seed=51,
              inputs={k:source[k] for k in ('index','slot','postseason','fingerprints','at')},
              originalReports=[{k:r[k] for k in ('publishedAt','url','sha256','retrieved')} for r in source['reports']],
              python=sys.version,dependencies={l.split('==')[0]:version(l.split('==')[0]) for l in
                  (ROOT/'requirements.txt').read_text().splitlines()},
              through=state['through'],protocol=lock['protocol'],built=now(),
              hashes={k:digest(W/k) for k in files})
    if (W/'manifest.json').exists():
        previous=read('manifest')
        if previous['hashes']==meta['hashes'] and previous['models']==meta['models']:
            meta['built']=previous['built']
    save('manifest',meta)
if __name__=='__main__':
    package()

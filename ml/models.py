from core import W,REG,ROOT,NAMES,read,save,season,digest,opening,generate
import numpy as np
from scipy.special import logit, expit
from sklearn.linear_model import LogisticRegression
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.pipeline import make_pipeline
from sklearn.impute import SimpleImputer
from sklearn.preprocessing import StandardScaler
import joblib

RAW=['prior','elo','logistic','decade','boost']
def matrix(rows):
    return np.asarray([r['x'] for r in rows],dtype=float)
def labels(rows):
    return np.array([r['y'] for r in rows])
def losses(rows,key):
    p=np.array([r[key] for r in rows])
    return -np.log(np.where(labels(rows),p,1-p))
def score(rows,models):
    x=matrix(rows)
    for k,m in models.items():
        if k.endswith('_sig'):
            a,b=m
            probs=expit(a*logit([r[k[:-4]] for r in rows])+b)
        else:
            probs=m.predict_proba(x)[:,1]
        for r,p in zip(rows,probs):
            assert 0<p<1
            r[k]=float(p)
def fit(train,cal,y):
    assert all(r['year']<y and r['competition']==REG for r in train+cal)
    models={}
    for k in RAW[2:]:
        sub=train if k!='decade' else [r for r in train if r['year']>=y-10]
        est=(HistGradientBoostingClassifier(max_iter=70,max_leaf_nodes=7,learning_rate=.05,
             random_state=51,early_stopping=False) if k=='boost' else
             make_pipeline(SimpleImputer(strategy='median',keep_empty_features=True),
                           StandardScaler(),LogisticRegression(C=.1,max_iter=400)))
        models[k]=est.fit(matrix(sub),labels(sub))
    if cal:
        for k in RAW:
            m=LogisticRegression(C=100).fit(logit([[r[k]] for r in cal]),labels(cal))
            models[k+'_sig']=[float(m.coef_[0,0]),float(m.intercept_[0])]
    return models

def run(dry=False):
    train,cal,dev=[],[],[]
    state=None
    seen=set()
    audit={}
    meta=read('snapshot')
    code=[digest(ROOT/k) for k in ('core.py','models.py','protocol.md','requirements.txt')]
    history=[]
    for y in range(2017 if dry else 1983,2020 if dry else 2027):
        sn=season(y)
        data=read(sn)
        history.append(digest(W/(sn+'.json')))
        state=opening(state)
        rows=generate(state,data,y)
        for r in rows:
            assert r['id'] not in seen
            seen.add(r['id'])
        reg=[r for r in rows if r['competition']==REG]
        audit[sn]=dict(first=rows[0]['date'],last=rows[-1]['date'],excluded=data['excluded'],
                      neutral=sum(r['neutral'] for r in rows),held=len(data['held']),
                      missingBoxes=sum(not g['box'] for g in data['games']),
                      nulls={k:sum(b[k] is None for g in data['games'] for b in g['box'] or [])
                             for k in data['games'][0]['box'][0]},
                      counts={c:sum(r['competition']==c for r in rows) for c in (REG,'playoffs','play-in')})
        if dry and y==2019:
            score(rows,fit(train,[],y))
            print('Dry run',len(train),len(reg),np.mean(losses(reg,'elo')))
            return
        if y>=2021:
            key=dict(code=code,history=history[:])
            path=W/f'{y}.joblib'
            if y==2025:
                assert len(reg)==1230
                stats={k:float(losses(dev,k).mean()) for k in RAW+[n+'_sig' for n in RAW]}
                choice=min(stats,key=stats.get)
                lock=dict(selection=stats,choice=choice,devN=len(dev),protocol=code[2],test=history[-1])
                if (W/'lock.json').exists():
                    assert read('lock')==lock,'Frozen evaluation mismatch'
                else:
                    save('lock',lock)
                print('Locked',lock,flush=True)
            if (W/f'pred{y}.json').exists() and read(f'pred{y}')['key']==key:
                cached=read(f'pred{y}')
                assert digest(path)==cached['sha']
                rows=cached['rows']
            else:
                if y==2025 and (W/'pred2025.json').exists():
                    raise ValueError('Holdout already recorded')
                models=fit(train,cal,y)
                joblib.dump(models,path)
                score(rows,models)
                save(f'pred{y}',dict(key=key,sha=digest(path),trainN=len(train),
                     through=train[-1]['date'],calN=len(cal),rows=rows))
            print(y,len(train),len(rows),flush=True)
            reg=[r for r in rows if r['competition']==REG]
            cal.extend(reg)
            if 2022<=y<=2024:
                dev.extend(reg)
        train.extend(reg)
    save('state',dict(team=state,through=rows[-1]['date'],teams=data['teams'],order=NAMES))
    save('audit',audit)
if __name__=='__main__':
    import sys
    run('--dry' in sys.argv)

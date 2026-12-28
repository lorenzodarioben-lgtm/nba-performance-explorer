"""Exposure-normalized box ridge and sparse adjusted plus-minus with box prior."""
from d_models import D, read, season, REG, ROOT, np, load, write, digest
from rotation import exposures
from collections import Counter,defaultdict
from statistics import stdev
from sklearn.feature_extraction import DictVectorizer
from sklearn.linear_model import Ridge
import gzip,json
from functools import lru_cache
from scipy.sparse import csr_matrix

@lru_cache(3)
def games(y):
    sn=season(y)
    games=read(sn)['games']
    if y<2023:
        path=ROOT.parent/'backend/src/features/league/data'/(sn+'.games.json.gz')
        entry=next(r for r in read('snapshot')['index']['seasons'] if r['season']==sn)
        assert digest(path)==entry['gamesSha256']
        index=defaultdict(dict)
        for i,p,t,m,*_ in json.loads(gzip.decompress(path.read_bytes()))['scopes'][REG]['playerLines']:
            index[i,t][str(p)]=m
        for g in games:
            if g['minutes'] and g['competition']==REG:
                g['minutes']=[index[g['id'],g[k]] for k in ('h','a')]
    return {g['id']:g for g in games if g['competition']==REG}

def box_ridge(y):
    x=[];z=[]
    for year in (y-2,y-1):
        for g in games(year).values():
            m=exposures(g)
            if not m:continue
            x.append({p:(1-2*i)*v/48 for i,row in enumerate(m) for p,v in row.items()})
            z.append(g['hp']-g['ap'])
    v=DictVectorizer();X=v.fit_transform(x)
    model=Ridge(alpha=30,solver='lsqr',tol=1e-7).fit(X,z)
    return dict(n=len(x),coef=dict(zip(v.get_feature_names_out(),model.coef_)),scale=1.6/stdev(z-model.predict(X)))

def fit(y):
    box=box_ridge(y)
    rows=[];pts=[];wt=[];audit={}
    for year in (y-2,y-1):
        archive=json.loads(gzip.decompress((D/(season(year)+'.stints.gz')).read_bytes()))
        counts=Counter()
        for gid,g in games(year).items():
            k=archive['kept'].get(gid)
            if not k or k['meta'][-1]:
                counts['quarantined']+=1
                continue
            st=k['rows'];clock=0
            assert k['meta'][1:4]==[g['date'],g['h'],g['a']]
            assert [sum(s[j] for s in st) for j in (3,4)]==[g['hp'],g['ap']]
            prev=None
            for s in st:
                assert len(set(s[7:]))==10 and s[1]==clock
                if prev and s[0]==prev[0] and len(set(s[7:])-set(prev[7:]))>=2:counts['multiChange']+=1
                prev=s;clock+=s[2]
            assert clock>=28800 and (clock-28800)%3000==0
            a,b=[sum(s[j] for s in st) for j in (5,6)]
            if min(a,b)<65 or max(a,b)>165 or abs(a-b)>8:
                counts['possessionHold']+=1;continue
            counts['accepted']+=1;counts['possessionsBoth']+=a+b
            margin=0
            for period,start,duration,h,v,hp,vp,*ids in st:
                late=period==4 and start>=25200 and abs(margin)>=20
                margin+=h-v
                if not duration or not hp+vp:
                    counts['noTimeOrPoss']+=1;counts['droppedPoints']+=h+v;continue
                if late:counts['downweighted']+=1
                counts['keptStints']+=1
                # Offset asymmetric possession counts by the earlier league scoring prior.
                poss=(hp+vp)/2
                pts.append((h-v-1.1*(hp-vp))*100/poss)
                wt.append(poss*(.25 if late else 1)*(.7 if year==y-2 else 1))
                rows.append(ids)
        audit[year]=dict(sha=archive['sha'],**counts)
    ids,indices=np.unique(np.array(rows).reshape(-1),return_inverse=True)
    x=csr_matrix((np.tile([1.]*5+[-1.]*5,len(rows)),indices,np.arange(0,10*len(rows)+1,10)),shape=(len(rows),len(ids)))
    prior=np.array([box['coef'].get(str(p),0) for p in ids])
    m=Ridge(alpha=3500,solver='lsqr',tol=1e-7).fit(x,np.array(pts)-x@prior,sample_weight=wt)
    coef={**box['coef'],**dict(zip(map(str,ids),prior+m.coef_))}
    if y in [2025,2026]:
        assert max(abs(box['coef'][p]-v) for p,v in read('rotation'+str(y))['impact']['coef'].items())<1e-6
    print(y,audit,box['coef'].get('203999'),coef.get('203999'),flush=True)
    write(D/f'impact{y}.json',dict(box=box,rapm=dict(coef=coef,scale=box['scale']),audit=audit))
if __name__=='__main__':
    from d_local import lock
    with lock('compute'):
        for y in range(2023,2027): fit(y)

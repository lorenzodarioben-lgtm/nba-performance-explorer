"""Historical replay. Future regular fixtures are approximate. No future playoff rows."""
from d_models import D, REG, joblib, np, read, season, batches, load, write, Strength, predict, metric, generate, deepcopy
import b_score as score
from b_sim import TEAMS, simulate, Table, CONF, stream, SEED
from b_data import B
from core import matchup, update, opening, fmean
from scipy.special import expit,logit,ndtri
from collections import defaultdict, deque
from functools import lru_cache
import sys

METHODS=['decade','elo','dynamic','stack','hybrid','shock']

@lru_cache(None)
def annual(y):
    return joblib.load(D/f'fit{y}.joblib')
@lru_cache(None)
def start(y):
    return joblib.load(D/f'open{y}.joblib')

def make_layers():
    # Earlier layers use only expanding prior regular seasons, residuals genuinely out-of-year.
    X=[];Y=[];err=[];league=deque(maxlen=400)
    rows=joblib.load(D/'features.joblib')[1]
    for y in range(2018,2023):
        if X:m=score.fit(X,Y)
        if y>=2021:
            write(D/f'score-{y}.json',dict(model=m,league=list(league),errors=score.ordered(err).tolist()))
        state=opening(); x=[]; t=[]
        lookup={g['id']:g for g in rows if g['year']==y}
        for day,batch in batches(read(season(y))['games']):
            for g in batch:
                if g['competition']==REG:
                    x.append(score.feature(state,lookup[g['id']],fmean(league) if league else 224))
                    t.append([g['hp']+g['ap'],g['hp']-g['ap']])
            for g in batch:
                if g['competition']==REG:
                    league.append(g['hp']+g['ap'])
                    update(state,g,lookup[g['id']])
        if X:err.extend(t-score.predict(m,x))
        X.extend(x);Y.extend(t)

def layer(y):
    return load((D if y<2023 else B)/f'score-{y}.json')

def scorecheck():
    result={}
    rows=load(D/'games.json')
    for y in range(2021,2027):
        data=read(season(y))
        layer_y=layer(y);pool=np.array(layer_y['errors'])
        state=deepcopy(start(y)[0]); league=deque(layer_y['league'],maxlen=400)
        actual=[];features=[]; lookup={g['id']:g for g in rows if g['year']==y};probs=[]
        for day,batch in batches(data['games']):
            pending=[]
            for g in batch:
                if g['competition']!=REG:continue
                p=matchup(state,g['h'],g['a'],day,g['neutral'])
                features.append(score.feature(state,dict(**g,**p),fmean(league)))
                probs.append(lookup[g['id']])
                pending.append((g,p))
                h,a=g['hp'],g['ap']
                actual.append(dict(home=h,away=a,total=h+a,margin=h-a))
            for g,p in pending:
                update(state,g,p); league.append(g['hp']+g['ap'])
        means=score.predict(layer_y['model'],features)
        result[y]={k:score.metrics([score.distribution(mu,pool,g[k]) for mu,g in zip(means,probs)],actual) for k in ['decade','stack']}
        print(y,result[y]['stack']['team'],flush=True)
        write(D/'scorecheck.json',result)

def inputs(y,day):
    data=read(season(y)); past=[g for g in data['games'] if g['date']<day]
    future=sorted([{k:g[k] for k in ('h','a','date','competition','neutral','id')} for g in data['games'] if g['date']>=day and g['competition']==REG],key=lambda g:(g['date'],g['id']))
    state=deepcopy(start(y)[0])
    generate(state,dict(games=past,teams=data['teams']),y)
    return dict(season=season(y),teams=data['teams'],state=state,games=past,future=future,cutoff=day,reconciliation={'issues':[]})

def transform(s,fit,opening_strength):
    strength=deepcopy(opening_strength)
    strength.replay(s['games'])
    def apply(rows):
        for g in rows:g['z']=strength.features(g)
        predict(fit,rows)
    return apply

def versions(s):
    y=int(s['season'][:4])
    fit=annual(y)
    extras=[]
    def apply(rows):
        transform(s,fit,start(y)[1])(rows)
        extras.extend(g for g in rows if 'id' not in g)
    rows,_,pool=score.forecast(s,layer=layer(y),estimator=fit['decade'],transform=apply,intervals=False)
    for name in METHODS:
        k='stack' if name in ('hybrid','shock') else name
        post='decade' if name in ('hybrid','shock') else k
        yield name,([dict(g,decade=g[k]) for g in rows],{(g['h'],g['a']):g[post] for g in extras},pool)

def shocks(n):
    return .25*np.stack([ndtri(stream(SEED,'strength'+t,n).clip(1e-10,1-1e-10)) for t in TEAMS],axis=1)

def truth(y):
    # Validation only. Consume every actual playoff game and verify hosts and bracket.
    s=inputs(y,f'{y+1}-07-20')
    actual=simulate(s,([],{},None),2)
    return actual['teams'],actual['bracket']['champion']

def run(s,truths,n):
    results={}
    for name,prepared in versions(s):
        sims=simulate(s,prepared,n,shocks=shocks(n) if name=='shock' else None)
        teams=sims['teams']
        titles={t:r['title'] for t,r in teams.items()}
        out=dict(n=n,titles=titles,favourite=max(titles,key=titles.get),clubs={t:{k:r[k] for k in ('wins','playoffs','p10_50_90')} for t,r in teams.items()})
        if truths:
            actual,champ=truths
            wins=[];ranks=[];cover=[];p=[];a=[]
            for t,r in teams.items():
                b=actual[t]
                wins.append(abs(r['wins']-b['wins']))
                ranks.append(abs(np.dot(np.arange(1,16),np.subtract(r['ranks'],b['ranks']))))
                cover.append(r['p10_50_90'][0]<=b['wins']<=r['p10_50_90'][2])
                # Only 7-10 remain uncertain at pre-play-in cutoff.
                v=r['playoffs']
                p.append((n*v+.5)/(n+1) if s['future'] or r['playIn'] else v)
                a.append(b['playoffs'])
            out.update(champion=champ,mass=titles[champ],rank=1+sum(int(x>titles[champ]) for x in titles.values()),
                hit=out['favourite']==champ,titleBrier=sum((p0-int(t==champ))**2 for t,p0 in titles.items()),
                winsMAE=fmean(wins),rankMAE=fmean(ranks),coverage=fmean(cover),qualification=metric(a,p))
        results[name]=out
    return results

def series_prob(home,road):
    # exact best of seven recursion in 2-2-1-1-1 order
    @lru_cache(None)
    def f(a,b):
        if max(a,b)==4:return float(a==4)
        p=home if a+b in (0,1,4,6) else road
        return p*f(a+1,b)+(1-p)*f(a,b+1)
    return f(0,0)

def series(y):
    data=read(season(y))
    state,strength=deepcopy(start(y))
    pairs=defaultdict(list);results={}
    for day,batch in batches(data['games']):
        pending=[]
        for g in batch:
            h,a=g['h'],g['a']
            p=matchup(state,h,a,day,g['neutral'])
            pending.append((g,p))
            if g['competition']!='playoffs':continue
            key=tuple(sorted((h,a)))
            if key not in results:
                seq=[]
                for i,j in [(h,a),(a,h)]:
                    r=dict(h=i,a=j,**matchup(state,i,j,day,False))
                    r['x'][1:4]=[0]*3
                    r['z']=strength.features(r)
                    seq.append(r)
                predict(annual(y),seq)
                rec=dict(year=y,date=day,host=data['teams'][str(h)],other=data['teams'][str(a)])
                for name in METHODS:
                    k='decade' if name in ('hybrid','shock') else name
                    v,w=seq[0][k],1-seq[1][k]
                    # Integrate independent per-team Gaussian shocks using Hermite quadrature.
                    if name=='shock':
                        x,weights=np.polynomial.hermite.hermgauss(21)
                        rec[name]=sum(b*series_prob(expit(logit(v)+.5*z),expit(logit(w)+.5*z)) for z,b in zip(x,weights))/np.sqrt(np.pi)
                    else:rec[name]=series_prob(v,w)
                results[key]=rec
            pairs[key].append(data['teams'][str(h if g['hp']>g['ap'] else a)])
        for g,p in pending:
            update(state,g,p);strength.advance(g)
    assert len(results)==15
    for pair,r in results.items():
        r['y']=int(pairs[pair].count(r['host'])==4)
    return list(results.values())

def main():
    make_layers()
    allseries=[]
    for y in range(2021,2026):
        actual=truth(y)
        print(y,actual[1],flush=True)
        allseries.extend(series(y))
        for tag,day,n in [('mid',f'{y+1}-02-01',512),('late',f'{y+1}-03-15',512),('pre','',10000)]:
            s=inputs(y,day or min(g['date'] for g in read(season(y))['games'] if g['competition']=='play-in'))
            assert all(g['competition']==REG for g in s['games'])
            dest=D/f'title-{y}-{tag}.json'
            if not dest.exists():
                out=run(s,actual,n)
                write(dest,dict(cut=s['cutoff'],past=len(s['games']),approx=bool(s['future']),data=out))
                print(dest.name,[(k,round(r['mass'],3)) for k,r in out.items()],flush=True)
    write(D/'series.json',dict(rows=allseries,summary={k:metric([r['y'] for r in allseries],[r[k] for r in allseries]) for k in METHODS}))
    s=load(D/'live/bcfeaad654d3612d7213/input.json')
    if not (D/'title-current.json').exists():
        write(D/'title-current.json',dict(snapshot=s['snapshot'],data=run(s,None,10000)))

if __name__=='__main__':
    from d_local import lock
    with lock('compute'):
        if 'scores' in sys.argv:make_layers();scorecheck()
        else: main()


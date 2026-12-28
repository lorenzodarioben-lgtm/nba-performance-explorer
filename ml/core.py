"""Sequential date-batched team state. No label or lineup arguments to matchup()."""
import os
for key in ('OMP_NUM_THREADS','MKL_NUM_THREADS','OPENBLAS_NUM_THREADS','NUMEXPR_NUM_THREADS','BLIS_NUM_THREADS'):
    os.environ[key]='1'
import json, hashlib
from pathlib import Path
from datetime import date,datetime,timezone
from itertools import groupby
from statistics import fmean

ROOT=Path(__file__).resolve().parent
W=Path(os.environ.get('NBA_WORK_DIR', ROOT/'work'))
REG='regular-season'
def digest(p):
    return hashlib.sha256(p.read_bytes()).hexdigest()
def save(name,obj):
    p=W/(name+'.json')
    tmp=p.with_suffix('.tmp')
    tmp.write_text(json.dumps(obj,allow_nan=False,ensure_ascii=False),encoding='utf8')
    tmp.replace(p)
def read(name):
    return json.loads((W/(name+'.json')).read_bytes())
def season(y):
    return f'{y}-{(y+1)%100:02}'
def now():
    return datetime.now(timezone.utc).isoformat().replace('+00:00','Z')
def ordinal(d):
    return date.fromisoformat(d).toordinal()

def rates(b,o):
    if not b or any(x[k] is None for x in (b,o) for k in
            'fga fgm fg3m fta tov oreb dreb min pts'.split()):
        return [None]*7
    def poss(x):
        return x['fga']+.44*x['fta']-x['oreb']+x['tov']
    p=(poss(b)+poss(o))/2
    f=b['fga']
    if min(f,p,b['min'],b['oreb']+o['dreb'])<=0:
        return [None]*7
    return [240*p/b['min'],100*b['pts']/p,100*o['pts']/p,
            (b['fgm']+.5*b['fg3m'])/f,b['tov']/poss(b),
            b['oreb']/(b['oreb']+o['dreb']),b['fta']/f]

NAMES='elo rest b2b games7 margin10 margin40 opponent pace offense defense efg turnover orb ftr venue'.split()
def opening(prev=None):
    prev=prev or {}
    return dict(elo={t:1500+.7*(v-1500) for t,v in prev.get('elo',{}).items()},
                history={},wins=prev.get('wins',5),n=prev.get('n',10))
def profile(s,t,d):
    hist=s['history'].get(str(t),[])
    rest=min(5,d-hist[-1][0]-1) if hist else 5
    def mean(i,n):
        vals=[r[i] for r in hist[-n:] if r[i] is not None]
        return fmean(vals) if vals else None
    def shrink(n):
        return sum(r[1] for r in hist[-n:])/(5+min(n,len(hist)))
    return [s['elo'].get(str(t),1500),rest,int(rest==0),sum(d-r[0]<=7 for r in hist),
            shrink(10),shrink(40),mean(2,30),*[mean(i,30) for i in range(3,10)]]

def matchup(s,h,a,day,neutral):
    d=ordinal(day)
    left,right=[profile(s,t,d) for t in (h,a)]
    x=[u-v if None not in (u,v) else None for u,v in zip(left,right)]+[int(not neutral)]
    n=[len(s['history'].get(str(t),[])) for t in (h,a)]
    return dict(x=x,prior=.5 if neutral else s['wins']/s['n'],
                elo=1/(1+10**(-(x[0]+65*x[-1])/400)),short=min(n)<10,
                previous=[s['history'][str(t)][-1][-1] if k else None for t,k in zip((h,a),n)])
def update(s,g,p):
    win=int(g['hp']>g['ap'])
    if not g['neutral'] and g['competition']==REG:
        s['wins']+=win
        s['n']+=1
    teams=list(map(str,(g['h'],g['a'])))
    old=[s['elo'].get(t,1500) for t in teams]
    boxes=g['box'] or [None,None]
    for i,t in enumerate(teams):
        sign=1-2*i
        s['elo'][t]=old[i]+sign*20*(win-p['elo'])
        hist=s['history'].setdefault(t,[])
        hist.append([ordinal(g['date']),sign*(g['hp']-g['ap']),old[1-i],
                     *rates(boxes[i],boxes[1-i]),g['id']])
        del hist[:-40]

def batches(games):
    for day,items in groupby(sorted(games,key=lambda g:(g['date'],g['id'])),lambda g:g['date']):
        batch=list(items)
        assert len({t for g in batch for t in (g['h'],g['a'])})==2*len(batch)
        yield day,batch
def generate(s,data,y):
    rows=[]
    for day,batch in batches(data['games']):
        pending=[]
        for g in batch:
            assert g['hp']!=g['ap'] and g['id'][:3] in ('002','004','005')
            if y==2019 and day>='2020-07-30':
                g['neutral']=True
            p=matchup(s,g['h'],g['a'],day,g['neutral'])
            pending.append((g,p))
            rows.append(dict(**p,**{k:v for k,v in g.items() if k not in ('box','minutes')},
                             year=y,y=int(g['hp']>g['ap']),
                             label='@'.join(data['teams'][str(g[t])] for t in ('a','h'))))
        for g,p in pending:
            update(s,g,p)
    return rows

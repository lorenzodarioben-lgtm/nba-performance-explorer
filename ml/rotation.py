"""Prior box exposure proxy. No target box required at prediction."""
from core import read,save,season,REG,batches
import re,unicodedata
from collections import Counter,defaultdict
from statistics import mean,stdev
from sklearn.feature_extraction import DictVectorizer
from sklearn.linear_model import Ridge
from scipy.special import expit,logit

def exposures(g):
    if not g['minutes'] or not all(g['minutes']):
        return None
    sides=[]
    for b,m in zip(g['box'],g['minutes']):
        if None in m.values() or not b['min'] or abs(sum(m.values())-b['min'])>10:
            return None
        sides.append({p:v*240/sum(m.values()) for p,v in m.items() if v>0})
    return sides

def impacts(year):
    x,y=[],[]
    for start in (year-2,year-1):
        for g in read(season(start))['games']:
            m=exposures(g)
            if not m or g['competition']!=REG:
                continue
            x.append({p:(1-2*i)*v/48 for i,row in enumerate(m) for p,v in row.items()})
            y.append(g['hp']-g['ap'])
    vec=DictVectorizer()
    design=vec.fit_transform(x)
    model=Ridge(alpha=30,solver='lsqr',tol=1e-7).fit(design,y)
    return dict(n=len(x),coef=dict(zip(vec.get_feature_names_out(),model.coef_)),
                scale=1.6/stdev(y-model.predict(design)),years=[year-2,year-1])

def record(state,g):
    sides=exposures(g)
    if not sides:
        return
    for t,row in zip([g['h'],g['a']],sides):
        team=str(t)
        state['membership'].update(dict.fromkeys(row,team))
        hist=state['recent'].setdefault(team,[])
        hist.append(row)
        del hist[:-10]
        for p,v in row.items():
            role=state['roles'].setdefault(p,[])
            role.append(v)
            del role[:-10]

def allocate(weights):
    if len(weights)<8:
        raise ValueError('insufficient rotation')
    out={}
    pending=dict(weights)
    while pending:
        factor=(240-sum(out.values()))/sum(pending.values())
        caps=[p for p,v in pending.items() if v*factor>40]
        if not caps:
            out.update({p:v*factor for p,v in pending.items()})
            break
        for p in caps:
            out[p]=40
            del pending[p]
    return out

def rotation(state,team,outs,roster=None,force=None):
    recent=state['recent'][team]
    if len(recent)<8:
        raise ValueError('insufficient history')
    base=Counter()
    for box in recent:
        base.update({p:m/len(recent) for p,m in box.items()})
    if roster is None:
        roster={p for p,t in state['membership'].items() if t==team and p in base}
    weights={}
    for p in sorted(roster-outs):
        if p in state['roles']:
            role=mean(state['roles'][p])
            if p in base or state['membership'][p]!=team or p==force:
                weights[p]=role if p==force or p not in base else .7*base[p]+.3*role
    if force and force not in weights:
        raise ValueError('no eligible prior role')
    minutes=allocate(weights)
    coef=state['impact']['coef']
    delta=sum((minutes.get(p,0)-base[p])*coef.get(p,0)/48 for p in sorted(set(base)|set(minutes)))
    return dict(delta=delta,minutes=minutes,baseline=dict(base),
                unrated=[p for p in minutes if p not in coef])
def adjusted(prob,state,home,away):
    return float(expit(logit(prob)+state['impact']['scale']*(home['delta']-away['delta'])))

def key(name):
    parts=name.split(', ')
    s=unicodedata.normalize('NFD',' '.join(reversed(parts)).lower().replace('ć','c'))
    return re.sub('[^a-z]','',s)

def historical(g,report,state,names):
    sides=[]
    audit=[]
    for t in (g['h'],g['a']):
        team=str(t)
        lines=[l for l in report['teams'] if l['date']==g['date'] and
               l['teamId']==t and l['matchup']==g['label']]
        if len(lines)!=1 or not lines[0]['submitted']:
            raise ValueError('missing submission or matchup')
        group=defaultdict(list)
        for p,v in state['membership'].items():
            if v==team:
                group[key(names[p])].append(p)
        outs=set()
        for row in lines[0]['rows']:
            if row['status']=='out':
                ids=group[key(row['name'])]
                if len(ids)!=1:
                    raise ValueError('unresolved absence')
                outs.add(ids[0])
                audit.append([team,ids[0],row['name'],names[ids[0]]])
        sides.append(rotation(state,team,outs))
    return adjusted(g[read('lock')['choice']],state,*sides),audit,sides

"""Rolling-origin experiments and portable prediction functions. No training during refresh."""
from core import REG, W, ROOT, batches, season, read, generate, opening, digest, rates
from b_data import load, write
from collections import defaultdict
from copy import deepcopy
import joblib, numpy as np
from scipy.special import logit, expit
from scipy.optimize import minimize
from sklearn.linear_model import LogisticRegression
from sklearn.impute import SimpleImputer
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler
from sklearn.ensemble import HistGradientBoostingClassifier
D=W/'5d'
SEED=52627
BASE=['decade','dynamic','style','tree']
ALL=['elo']+BASE+['stack','calibrated']

class Strength:
    """Online two-speed residual updates, in points per 100 estimated possessions."""
    def __init__(self):
        self.league=105.
        self.team={}
    def new_year(self):
        for v in self.team.values():
            v[:4]*=.62
            v[4:]*=.5
    def get(self,t):
        return self.team.setdefault(t,np.zeros(10))
    def features(self,g):
        a,b=self.get(g['h']),self.get(g['a'])
        x=g['x']
        diff=a-b
        # offence positive, defence positive for stops
        net=[diff[0]+diff[1],diff[2]+diff[3]]
        core=[x[0],*x[1:4],x[-1],*net]
        return core+[diff[0]-diff[1],diff[2]-diff[3],*diff[4:],
            a[4]*b[5]-b[4]*a[5],a[6]*b[7]-b[6]*a[7],a[8]*b[9]-b[8]*a[9],
            (a[4]+b[4])*net[0],(self.league-110)*x[-1],*x[4:-1]]
    def advance(self,g):
        h,a=self.get(g['h']),self.get(g['a'])
        box=g['box']
        if not box or None in rates(*box):
            return
        pace,oh,oa,*_=rates(*box)
        venue=0 if g['neutral'] else 1.2
        for k,speed in [(0,.032),(2,.075)]:
            eh=np.clip(oh-self.league-h[k]+a[k+1]-venue,-23,23)
            ea=np.clip(oa-self.league-a[k]+h[k+1]+venue,-23,23)
            h[k:k+2]=.992*h[k:k+2]+speed*np.array([eh,-ea])
            a[k:k+2]=.992*a[k:k+2]+speed*np.array([ea,-eh])
        self.league+=.004*((oh+oa)/2-self.league)
        def style(x,y):
            return [(x['fg3a'] or 0)/x['fga']-.35,rates(x,y)[-3]-.13,rates(x,y)[-2]-.25]
        u,v=style(*box),style(*box[::-1])
        for team,own,opp in [(h,u,v),(a,v,u)]:
            team[4:]=.94*team[4:]+.06*np.array(list(zip(own,opp))).flatten()
    def replay(self,games):
        for _,batch in batches(games):
            for g in batch: self.advance(g)

def cache():
    dest=D/'features.joblib'
    fingerprint=[digest(ROOT/'core.py'),digest(ROOT/'d_models.py')]+[digest(W/(season(y)+'.json')) for y in range(1983,2027)]
    if dest.exists():
        key,rows=joblib.load(dest)
        if key==fingerprint:return rows
    rows=[]; state=None; strength=Strength()
    for y in range(1983,2027):
        state=opening(state); strength.new_year()
        if y>=2021: joblib.dump((state,strength),D/f'open{y}.joblib')
        data=read(season(y))
        generated=generate(state,data,y)
        if y<2005:continue
        lookup={r['id']:r for r in generated}
        for _,batch in batches(data['games']):
            for g in batch:
                r=lookup[g['id']]
                r['z']=strength.features(r)
                if y>=2008:rows.append(r)
            for g in batch: strength.advance(g)
    joblib.dump((fingerprint,rows),dest)
    return rows

def x_for(rows,k):
    return np.asarray([g['x'] if k=='decade' else g['z'][:7] if k=='dynamic' else g['z'] for g in rows],float)

def predict(fit,rows):
    for k in BASE:
        p=fit[k].predict_proba(x_for(rows,k))[:,1]
        for g,v in zip(rows,p):g[k]=float(v)
    for g in rows:
        g['stack']=float(np.dot(fit['weights'],[g[k] for k in BASE]))
        g['calibrated']=float(expit(fit['slope']*logit(g['stack'])+fit['bias']))

def train(rows):
    oof=[]; trace={}; out=[]
    for y in range(2018,2027):
        learn=[g for g in rows if y-10<=g['year']<y and g['competition']==REG]
        test=[g for g in rows if g['year']==y]
        fit={}
        for k in BASE:
            m=HistGradientBoostingClassifier(max_iter=95,learning_rate=.045,max_leaf_nodes=7,l2_regularization=6,min_samples_leaf=75,early_stopping=False,random_state=SEED) if k=='tree' else make_pipeline(
                SimpleImputer(strategy='median',keep_empty_features=True),StandardScaler(),LogisticRegression(C=.1 if k=='decade' else .035,max_iter=400))
            fit[k]=m.fit(x_for(learn,k),[g['y'] for g in learn])
        fit.update(weights=[1,0,0,0],slope=1.,bias=0.)
        if oof:
            P=np.array([[g[k] for k in BASE] for g in oof]); Y=np.array([g['y'] for g in oof])
            def objective(w):
                p=P@w
                return -np.log(np.where(Y,p,1-p)).sum()+1.5*np.sum((w-[1,0,0,0])**2)
            opt=minimize(objective,[1.,0.,0.,0.],bounds=[(0.,1.)]*4,constraints={'type':'eq','fun':lambda w:w.sum()-1},method='SLSQP')
            assert opt.success
            fit['weights']=opt.x.tolist()
            calib=LogisticRegression(C=.2).fit(logit([[g['stack']] for g in oof]),Y)
            fit.update(slope=float(calib.coef_[0,0]),bias=float(calib.intercept_[0]))
        predict(fit,test)
        trace[y]=dict(n=len(learn),last=learn[-1]['date'],calN=len(oof),**{k:fit[k] for k in ['weights','slope','bias']})
        oof.extend(g for g in test if g['competition']==REG)
        if y<2021:continue
        old={g['id']:g for g in read(f'pred{y}')['rows']}
        err=max(abs(g['decade']-old[g['id']]['decade']) for g in test)
        print(y,len(test),err,fit['weights'],flush=True)
        assert err<1e-9
        joblib.dump(fit,D/f'fit{y}.joblib')
        out.extend({k:g[k] for k in ['id','date','label','year','competition','y',*ALL]} for g in test)
    write(D/'folds.json',trace)
    write(D/'games.json',out)
    return out

def metric(y,p):
    y,p=np.asarray(y),np.asarray(p)
    bins=[];ece=0.
    for i in range(10):
        mask=np.minimum((p*10).astype(int),9)==i
        if mask.any():
            a,b=p[mask].mean(),y[mask].mean()
            bins.append([i,int(mask.sum()),a,b])
            ece+=mask.mean()*abs(a-b)
    return dict(n=len(p),loss=-np.log(np.where(y,p,1-p)).mean(),brier=np.mean((p-y)**2),accuracy=np.mean((p>=.5)==y),deciles=bins,ece=ece)

def comparison(rows,keys,reference='decade'):
    if not rows:return {}
    y=np.array([r['y'] for r in rows])
    days,ix=np.unique([r['date'] for r in rows],return_inverse=True)
    draws=np.random.default_rng(SEED).integers(0,len(days),(2000,len(days)))
    counts=np.bincount(ix)[draws].sum(1)
    def ci(diff):
        delta=np.bincount(ix,weights=diff)[draws].sum(1)/counts
        return np.quantile(delta,[.025,.975]).tolist()
    def vals(k):
        p=np.array([g[k] for g in rows])
        return p,-np.log(np.where(y,p,1-p)),((p>=.5)==y).astype(int)
    _,l0,w0=vals(reference)
    result={}
    for k in keys:
        p,l,w=vals(k)
        result[k]=dict(**metric(y,p),extra=int(sum(w-w0)),loss95=ci(l-l0),accuracy95=ci(w-w0),
            disagreement=int(sum(w!=w0)),won=int(sum(w>w0)),lost=int(sum(w<w0)),lossDelta=(l-l0).mean())
    return result

def summarize(rows):
    report={}
    for comp in (REG,'play-in','playoffs'):
        groups={}
        for y in [*range(2021,2027),'pooled']:
            subset=[r for r in rows if r['competition']==comp and (r['year']<2026 if y=='pooled' else r['year']==y)]
            if not subset:continue
            groups[y]=comparison(subset,ALL)
            if comp==REG:
                print(y,[(k,round(v['loss'],5),v['extra']) for k,v in groups[y].items()],flush=True)
        report[comp]=groups
    write(D/'comparison.json',report)

if __name__=='__main__':
    from d_local import lock
    with lock('compute'):
        summarize(train(cache()))


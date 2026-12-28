"""Only versioned in-memory inference. Use one model for regular games and their paths."""
from core import ROOT, REG, digest, W
from b_data import load, require, key
from d_models import D, Strength, np, joblib, predict
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo
from collections import defaultdict
from b_checks import metric

CONFIG=load(ROOT/'d_config.json')
MODEL=CONFIG['model']
EAST=ZoneInfo('America/New_York')
def verify():
    for filename,sha in CONFIG['artifacts'].items():
        require(digest(D/filename)==sha,'5D artifact mismatch')

def activate(s):
    verify()
    require(s['season']==CONFIG['season'],'unsupported annual refit')
    s['policy']=CONFIG
    s['rotation']['impact']=load(D/'impact2026.json')['rapm']

def transform(s):
    require(s['policy']==CONFIG,'different model generation')
    verify()
    prior=load(D/'prior.json')
    strength=Strength()
    strength.league=prior['league']
    strength.team={int(i):np.array(x) for i,x in prior['team'].items()}
    strength.replay(s['games'])
    fit=joblib.load(D/'fit2026.joblib')
    def apply(rows):
        regular=[g for g in rows if g.get('competition')==REG]
        if not regular:return
        for g in regular:
            g['z']=strength.features(g)
            g['incumbent']=g['decade']
        predict(fit,regular)
        for g in regular:
            require(abs(g['decade']-g['incumbent'])<1e-10,'incumbent drift')
            g['decade']=g[CONFIG['regular']]
    return apply

def shadow(g,rich,f,box):
    return dict(probabilities={MODEL:g['decade'],CONFIG['postseason']:g['incumbent'],
                  '5d-style-v1':g['style'],CONFIG['scenario']:rich if rich is not None else g['decade'],
                  '5d-box-v1':box if box is not None else g['decade']},
                matched=rich is not None, reportState=[t['report'] for t in f['teams']],
                unresolved=bool(f.get('unmatched')), features=g['z'])

def grade_all(s,ledger):
    # A revision carries a fresh grade set. Prior revisions and issue files remain immutable.
    graded=defaultdict(dict)
    for g in s['games']:
        if g['competition']!=REG:continue
        i=s['reconciliation'].get('aliases',{}).get(g['id'],g['id'])
        r=s['schedule'].get(i,{})
        if not r.get('tip') or r.get('st') in ('postponed','canceled','withdrawn'):continue
        tip=datetime.fromisoformat(r['tip'])
        last=min(tip,datetime.fromisoformat(r.get('firstPlay') or r['tip']))-timedelta(minutes=15)
        morning=tip.astimezone(EAST).replace(hour=11,minute=0,second=0,microsecond=0)
        for x in ledger[i]:
            when=datetime.fromisoformat(x['issued'])
            if not (x.get('challengers') and x['tip']==r['tip'] and (x['home'],x['away'])==(g['h'],g['a']) and
                    datetime.fromisoformat(x['cutoff'])<=when<=last): continue
            for horizon,end in [('morning',morning),('preTip',last)]:
                if when>end:continue
                graded[horizon][i]=dict(issued=x['issued'],score=[g['hp'],g['ap']],y=int(g['hp']>g['ap']),
                    probabilities=x['challengers']['probabilities'],matched=x['challengers']['matched'],version=x['version'])
    summary={}
    for horizon in ['morning','preTip']:
        vals=list(graded[horizon].values())
        summary[horizon]=dict(n=len(vals),matched=sum(x['matched'] for x in vals),
            models={k:metric([dict(p=x['probabilities'][k],y=x['y']) for x in vals if k in x['probabilities']],'p')
                    for k in sorted({k for x in vals for k in x['probabilities']})})
    return graded,summary

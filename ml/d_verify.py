"""Small integrity checks against local immutable records, no issue writes."""
from d_models import D, ROOT, read, load, write, digest, joblib, Strength, season, batches, predict, np, comparison
from core import matchup, generate, REG
from d_availability import Roster, evaluate, selected
from d_runtime import grade_all
from b_boundary_test import test_boundary
from b_publish import eligible, grade
from rotation import record
from datetime import datetime
from copy import deepcopy
from collections import defaultdict,Counter
from d_local import lock

def run():
    test_boundary()
    for f in load(D/'original/hashes.json'):
        from pathlib import Path
        assert digest(Path(f['Path']))==f['Hash'].lower()
    data=read('2025-26')
    target='0022500484'
    when=datetime.fromisoformat('2026-01-02T15:00:00Z')
    pdfs=load(D/'reports.json')['reports']
    fit=joblib.load(D/'fit2025.joblib')
    impact=load(D/'impact2025.json')
    def replay(change):
        games=deepcopy(data['games']); reports=deepcopy(pdfs)
        if change:
            for g in games:
                if g['id']==target:
                    g['hp'],g['ap']=g['ap'],g['hp']
                    g['minutes']=None; g['box']=None
            later=deepcopy(next(r for r in reports if r['publishedAt']== '2026-01-02T15:00:00.000Z'))
            later.update(publishedAt='2026-01-02T16:00:00.000Z',teams=[])
            reports.append(later)
        state,strength=joblib.load(D/'open2025.joblib')
        rot=dict(recent={},membership={},roles={},impact=impact['box'])
        roster=Roster(2025)
        for day,batch in batches(games):
            roster.before(day)
            for g in batch:
                if g['id']!=target:continue
                p=matchup(state,g['h'],g['a'],day,g['neutral'])
                r=dict(id=target,year=2025,date=day,label='OKC@GSW',h=g['h'],a=g['a'],**p)
                r['z']=strength.features(r)
                predict(fit,[r])
                return evaluate(r,selected(reports,r,when),rot,roster,impact)
            generate(state,dict(games=batch,teams=data['teams']),2025)
            for g in batch:record(rot,g);strength.advance(g)
            roster.close(day,batch,data['names'])
    original=replay(False)
    assert original==replay(True)
    rows=load(D/'availability-rows.json')
    old=next(r for r in rows if r['id']==target and r['original'])
    assert abs(original['rapm']-old['rapm'])<1e-10
    for year in range(2021,2027):
        old=read(f'pred{year}')
        assert digest(ROOT/'work'/f'{year}.joblib')==old['sha']
    live=D/'live';ptr=load(live/'latest.json')
    for rev in ptr['history']:
        assert digest(live/rev/'bundle.json')==ptr['hashes'][rev]
        for k,v in load(live/rev/'hashes.json').items():assert digest(live/rev/k)==v
    rev='560053f230b603893d14';i='0022600012'
    x=load(live/rev/'issues.json')[i]
    saved=load(live/'61da39c5fbb973edf163/bundle.json')
    p=next(g['homeWin'] for g in saved['games'] if g['id']==i)
    assert p==x['challengers']['probabilities']['5a-v1-2026-f00d3d92294a']
    # In-memory final and later correction. Never pass a simulated result to a writer.
    r=dict(tip=x['tip'],st='scheduled')
    g=dict(id=i,competition=REG,h=x['home'],a=x['away'],hp=120,ap=109)
    s=dict(schedule={i:r},games=[g],reconciliation={})
    ledger={i:[x,dict(x,issued='2026-12-25T21:59:00Z')]}
    graded,metrics=grade_all(s,ledger)
    assert all(m['n']==1 and len(m['models'])==5 for m in metrics.values())
    g.update(hp=101)
    corrected,_=grade_all(s,ledger)
    assert graded['preTip'][i]['y']==1 and corrected['preTip'][i]['y']==0
    r['firstPlay']=x['issued']
    assert grade_all(s,ledger)[1]['preTip']['n']==0
    # Descriptive, held separate from model selection. Prior 20+ MPG newly reported outs.
    history={};events=defaultdict(list)
    byid=defaultdict(list)
    for row in rows:byid[row['id']].append(row)
    for y in range(2023,2026):
        history={}
        for day,batch in batches(read(season(y))['games']):
            for game in batch:
                for row in byid[game['id']]:
                    if row['reason']!='strict':continue
                    if any(x['status']=='out' and history.get((x['team'],x['player']),0)>=20 for x in row['rows']):
                        events[row['horizon']].append(row)
            for g0 in batch:
                for t,v in zip((g0['h'],g0['a']),g0['minutes'] or []):
                    history={k:b for k,b in history.items() if k[0]!=str(t)}
                    history.update({(str(t),p):m for p,m in (v or {}).items() if m})
    summary={h:comparison(rs,['stack','box','rapm'],'stack') for h,rs in events.items()}
    result=dict(target=target,unchangedWithReversedResultAndLaterReport=True,team=original['stack'],rapm=original['rapm'],
       savedForecast=p,datedRevisions=ptr['history'],simulatedCorrectionAndPlayLock=True,prior20MinuteOut=summary,
       transitions=Counter(r['legacy']+' -> '+r['reason'] for r in rows if r['original']))
    write(D/'verification.json',result)
    print(target,result['team'],result['rapm'],p)
    for h,model in summary.items(): print(h,[(k,v['n'],v['loss'],v['extra']) for k,v in model.items()])

if __name__=='__main__':
    with lock('compute',10):run()

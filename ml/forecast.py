from core import *
from models import score
from scenario import assess,sensitivity
from zoneinfo import ZoneInfo
import argparse,subprocess,joblib,jsonschema,math,re

ET=ZoneInfo('America/New_York')
def utc(value):
    dt=datetime.fromisoformat(value)
    if not value.endswith('Z') or dt>datetime.now(timezone.utc):
        raise ValueError('UTC Z cutoff required, no future knowledge')
    return dt
def guard(model,day):
    if model['through']>=day:
        raise ValueError('training overlaps target')
def checked(meta,name):
    if digest(W/(name+'.json'))!=meta['hashes'][name+'.json']:
        raise ValueError('state mismatch')
    return read(name)
def base(g,meta,cut,actual,mode,version):
    model=meta['models'][str(g['year'])]
    guard(model,g['date'])
    p=g[meta['algorithm']]
    if not 0<p<1:
        raise ValueError('invalid probability')
    units={'elo':'rating points','rest':'days capped at 5','games7':'games',
           'margin10':'shrunk points per game','offense':'points per 100 estimated possessions'}
    return dict(version='nba.win.v1',gameId='nba:'+g['id'],season=season(g['year']),
        date=g['date'],competition=g['competition'],home='nba:'+str(g['h']),away='nba:'+str(g['a']),
        neutral=g['neutral'],tip=None,requested=cut,evidenceCutoff=actual,generated=now(),
        leadMinutes=None,mode=mode,model=model['version'],trainedThrough=model['through'],
        dataVersion=version,homeWin=p,awayWin=1-p,elo=g['elo'],
        drivers=[dict(feature=k,value=v,unit=units[k]) for k,v in zip(NAMES,g['x'])
                 if k in units and v is not None],
        method='Descriptive home minus away differences. Win includes overtime.',
        limitations=['Short history for at least one team'] if g['short'] else [],
        availability=dict(assumptions='Team-only default. Player evidence unknown.',
                          official=[],experimentalHome=None,scenario=None),
        audit=dict(matchup=g['label'],previousGames=g['previous'],features=dict(zip(NAMES,g['x']))))

def replay(meta,gid,cut):
    frozen=checked(meta,'pred2025')
    g=next((r for r in frozen['rows'] if r['id']==gid),None)
    if not g:
        raise ValueError('only 2025-26 frozen games supported')
    day=g['date']
    boundary=datetime.fromisoformat(day).replace(tzinfo=ET).astimezone(timezone.utc)
    if cut and utc(cut)!=boundary:
        sample=next((s for s in checked(meta,'study')['rows']
                     if s['id']==gid and utc(s['published'])==utc(cut)),None)
        if sample is None:
            raise ValueError('use Eastern midnight or a supported 10 AM report')
        pdf=next(p for p in checked(meta,'snapshot')['reports'] if p['url']==sample['url'])
        result=base(g,meta,cut,pdf['publishedAt'],'held-out',pdf['sha256'])
        result.update(quality='Original dated NBA report retrieved later, no independent revision log',
                      evidence='Reconstructed publication-time evidence plus prior-date boxes')
        result['availability'].update(
            assumptions='Experimental. Only confirmed outs removed. Unknown statuses retain ordinary roles.',
            official=[t for t in pdf['teams'] if t['matchup']==g['label'] and t['date']==day],
            experimentalHome=sample['player'])
        result['audit'].update(outcomeAfterPrediction=[g['hp'],g['ap']],source=pdf['url'],
                               retrieved=pdf['retrieved'],resolved=sample['outs'],
                               rotation=sample['sides'],teamData=frozen['key']['history'][-1])
        result['limitations']+=['Historical membership inferred from prior boxes, no verified UTC schedule ledger']
        return result
    actual=boundary.isoformat().replace('+00:00','Z')
    result=base(g,meta,cut or actual,actual,'held-out',frozen['key']['history'][-1])
    result.update(quality='Retrospective final boxes, subject to later corrections',
                  evidence='Reconstructed prior NBA dates only. Midnight is a logical boundary.')
    result['limitations']+=['No verified historical tip, schedule revisions or observed availability']
    result['audit'].update(outcomeAfterPrediction=[g['hp'],g['ap']],lastAllowedDateExclusive=day)
    return result

def live(meta,gid,cut,player):
    if cut:
        utc(cut)
    cmd=['node','node_modules/tsx/dist/cli.mjs','ml/capture.ts','--live',gid]
    snap=json.loads(subprocess.check_output(cmd+([cut] if cut else []),cwd=ROOT.parent))
    at=snap['at']
    dt=utc(at)
    if dt<utc(meta['inputs']['at']) or dt<utc(meta['built']):
        raise ValueError('cutoff predates packaged state')
    entry=meta['inputs']['index']['seasons'][-1]
    if entry!=snap['entry']:
        raise ValueError('accepted slot changed, refresh local inputs and state')
    if not snap['fixtures']:
        raise ValueError('no eligible scheduled fixture at cutoff')
    f=snap['fixtures'][0]
    sch=f['schedule']
    tip=datetime.fromisoformat(sch['startTimeUtc'])
    day=sch['date']
    state=checked(meta,'state')
    if tip<=datetime.now(timezone.utc) or day<=state['through'] or day<dt.astimezone(ET).date().isoformat():
        raise ValueError('started or incompatible date')
    if (datetime.now(timezone.utc)-utc(snap['feeds']['schedule']['checkedAt'])).total_seconds()>7200:
        raise ValueError('schedule stale')
    h,a=[int(sch[k+'TeamId'][4:]) for k in ('home','away')]
    comp={'002':REG,'004':'playoffs','005':'play-in'}[gid[:3]]
    g=dict(id=gid,date=day,h=h,a=a,year=2026,competition=comp,neutral=None,
           label=state['teams'][str(a)]+'@'+state['teams'][str(h)],
           **matchup(state['team'],h,a,day,False))
    m=meta['models']['2026']
    guard(m,day)
    path=W/'2026.joblib'
    if digest(path)!=m['sha'] or state['order']!=NAMES:
        raise ValueError('incompatible model')
    score([g],{'decade':joblib.load(path)['decade']})
    version=hashlib.sha256(json.dumps([entry,f],sort_keys=True).encode()).hexdigest()
    r=base(g,meta,cut or at,at,'observed-replay' if cut else 'issued',version)
    r.update(tip=sch['startTimeUtc'],leadMinutes=(tip-dt).total_seconds()/60,
             quality='Accepted team boxes plus observed schedule and journal',
             evidence='Observed by cutoff using Pass 4 knownAt')
    r['audit'].update(schedule=sch,teamThrough=state['through'],slot=snap['slot'],
                      latestReport=f['latestReport'],teamDigest=entry['gamesSha256'])
    r['limitations']+=['Neutral status unknown, assumes designated home advantage',
                       'No results projected for intervening fixtures']
    if any(t['starters'] is None for t in f['teams']):
        r['limitations'].append('Starting groups incomplete')
    av=r['availability']
    av.update(official=f['teams'],assumptions='Experimental only. Out excluded, uncertain at normal role, unrated at ridge prior. Default ignores reports.')
    rotation=checked(meta,'rotation2026')
    try:
        av['experimentalHome']=assess(rotation,g,f,dt,r['homeWin'])[0]
    except ValueError as e:
        r['limitations'].append(str(e))
    if player:
        av['scenario']=sensitivity(rotation,g,f,dt,r['homeWin'],player)
    if tip<=datetime.now(timezone.utc):
        raise ValueError('tip reached while generating forecast')
    return r

def validate(r):
    schema=json.loads((ROOT/'forecast.schema.json').read_bytes())
    jsonschema.validate(r,schema)
    for k in ['requested','generated','evidenceCutoff']:
        utc(r[k])
    if r['mode']!='unavailable' and not math.isclose(r['homeWin']+r['awayWin'],1,abs_tol=1e-14):
        raise ValueError('probabilities must sum to one')

def issue(mode,gid,cut=None,player=None):
    if not re.fullmatch('00[245][0-9]{7}',gid):
        raise ValueError('use a ten digit NBA competition ID')
    if mode=='replay' and player:
        raise ValueError('no observed historical roster')
    meta=read('manifest')
    r=replay(meta,gid,cut) if mode=='replay' else live(meta,gid,cut,player)
    validate(r)
    folder=W/r['mode']
    folder.mkdir(exist_ok=True)
    key=hashlib.sha256(json.dumps({k:v for k,v in r.items() if k!='generated'},sort_keys=True).encode()).hexdigest()
    path=folder/(gid+'-'+key+'.json')
    if not path.exists():
        with path.open('x',encoding='utf8') as out:
            json.dump(r,out,ensure_ascii=False,indent=2,allow_nan=False)
    return json.loads(path.read_bytes())

if __name__=='__main__':
    cli=argparse.ArgumentParser()
    cli.add_argument('mode',choices=['forecast','replay'])
    cli.add_argument('game')
    cli.add_argument('--as-of')
    cli.add_argument('--player')
    args=cli.parse_args()
    try:
        print(json.dumps(issue(args.mode,args.game.removeprefix('nba:'),args.as_of,args.player),indent=2))
    except (ValueError,KeyError) as e:
        cli.error(str(e))

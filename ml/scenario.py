from datetime import datetime
from rotation import adjusted,rotation

def eligible(rows,cut):
    return [l for l in rows if all(datetime.fromisoformat(l[k])<=cut
            for k in ('publishedAt','observedAt') if l.get(k))]

def assess(state,g,fixture,cut,p,override=None):
    sides=[]
    facts=[]
    for t in (g['h'],g['a']):
        team=str(t)
        entry=next(l for l in fixture['teams'] if l['teamId']=='nba:'+team)
        if entry['report']!='submitted':
            raise ValueError('both teams must have submitted')
        roster={r['playerId']:r['name'] for r in eligible(entry['roster'],cut)}
        statuses=eligible(entry['availability'],cut)
        outs={r['playerId'] for r in statuses if r['status']=='out'}
        if not roster or not outs<=roster.keys():
            raise ValueError('incomplete roster match')
        force=None
        if override and override[0] in roster:
            player,status=override
            if status=='available':
                outs.discard(player)
                force=player
            else:
                outs.add(player)
        sides.append(rotation(state,team,outs,set(roster),force))
        facts.append(roster)
    if override and sum(override[0] in r for r in facts)!=1:
        raise ValueError('player not on exactly one roster')
    return adjusted(p,state,*sides),sides,facts

def sensitivity(state,g,fixture,cut,p,player):
    a,left,rosters=assess(state,g,fixture,cut,p,(player,'available'))
    b,right,_=assess(state,g,fixture,cut,p,(player,'out'))
    i=next(i for i,r in enumerate(rosters) if player in r)
    roster=rosters[i]
    one,two=left[i]['minutes'],right[i]['minutes']
    return dict(kind='hypothetical',player=player,name=roster[player],
                team='nba:'+str([g['h'],g['a']][i]),impactPer48=state['impact']['coef'].get(player),
                availableHome=a,outHome=b,changePP=100*(b-a),
                minutes=[dict(id=k,name=roster[k],available=v,out=two.get(k,0))
                         for k,v in one.items()],baseline=left[i]['baseline'],
                availableDelta=left[i]['delta'],outDelta=right[i]['delta'],
                otherDelta=left[1-i]['delta'],scale=state['impact']['scale'])

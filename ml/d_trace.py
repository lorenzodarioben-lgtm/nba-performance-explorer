from d_models import D, load, write, np, REG, Strength
from b_scenario import prepare, forecast, simulate, TEAMS
from scipy.special import logit,expit
from d_local import lock
from statistics import mean

def run():
    s=load(D/'live/61da39c5fbb973edf163/input.json')
    prepared=forecast(s);rows=prepared[0]
    games={g['id']:g for g in rows}
    names={p['playerId']:p['name'] for f in s['facts'].values() for team in f['teams'] for p in team['roster']}
    teams={'DEN':1610612743,'LAL':1610612747}
    results=load(D/'trace.json') if (D/'trace.json').exists() else {}
    for kind,player,span,n,impact in [('move','203999',10,10000,'box'),('move','203999',52,10000,'box'),
            ('out','203999',10,512,'box'),('out','1643624',10,512,'box'),('out','1627884',10,512,'box'),('move','203999',10,10000,'rapm')]:
        key=f'{kind}-{player}-{span}-{impact}'
        if key in results:continue
        s['rotation']['impact']=load(D/'impact2026.json')[impact]
        coef=s['rotation']['impact']['coef'];scale=s['rotation']['impact']['scale']
        request=dict(snapshot=s['snapshot'],effective=s['cutoff'],kind=kind,player=player,games=span)
        if kind=='move':
            request['team']='LAL'
            if span>10:request['games']=sum(1 for g in rows if teams['LAL'] in (g['h'],g['a']))
        ref,alt,detail=prepare(s,rows,request)
        report=dict(request=request,scale=scale,coef=coef.get(player,0),n=n,detail=detail)
        for name,t in teams.items():
            affected=[g for i,g in games.items() if i in ref and t in (g['h'],g['a'])]
            if not affected:continue
            direct=sum((alt[g['id']]-ref[g['id']])*(1 if g['h']==t else -1) for g in affected)
            first=next((v for v in detail['games'] if name in v.get('referenceMinutes',{})),None)
            report[name]=dict(affected=len(affected),expected=direct)
            if not first:continue
            before,after=[first[k+'Minutes'][name] for k in ['reference','counterfactual']]
            if name=='DEN':assert player in before and player not in after
            if name=='LAL' and kind=='move':assert player in after and player not in before
            for z in (before,after):assert max(z.values())<=40.000001 and abs(sum(z.values())-240)<1e-7
            changes=sorted([(names[i],after.get(i,0)-before.get(i,0),coef.get(i,0)) for i in after.keys()|before.keys()],key=lambda z:-abs(z[1]))
            margin=sum(m*c/48 for _,m,c in changes)
            gid=first['id'];sign=1 if games[gid]['h']==t else -1
            assert abs(expit(logit(ref[gid])+sign*margin*scale)-alt[gid])<1e-9
            report[name].update(first=gid,label=games[gid]['label'],before=ref[gid],after=alt[gid],official=games[gid]['decade'],margin=margin,changes=changes)
        def run_paths(overrides,n):
            return simulate(s,prepared,n,overrides=overrides,detail=False)
        if not results:
            assert np.array_equal(run_paths(ref,512),run_paths(dict(ref),512))
            report['noop']='all 512 x 30 x 3 values equal'
        delta=run_paths(alt,n)-run_paths(ref,n)
        for name in teams:
            if name not in report:continue
            x=delta[:,TEAMS.index(name)]
            report[name].update(delta=x.mean(axis=0).tolist(),se=(x.std(axis=0,ddof=1)/np.sqrt(n)).tolist())
        print(key,[(k,round(report[k]['expected'],4),round(report[k]['delta'][0],4)) for k in teams if k in report],flush=True)
        results[key]=report
        write(D/'trace.json',results)
if __name__=='__main__':
    with lock('compute'):run()


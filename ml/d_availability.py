"""Prior identity resolution and matched risk sets. Targets only read after predictions."""
from d_models import D, read, season, REG, np, load, write, comparison, batches
from rotation import rotation, adjusted, historical, record, exposures
from collections import defaultdict, Counter
from statistics import mean
from datetime import datetime as dt
from copy import deepcopy
from zoneinfo import ZoneInfo
from scipy.special import logit,expit
import re,unicodedata

ET=ZoneInfo('America/New_York')
def canonical(name,short=False):
    s=unicodedata.normalize('NFKD',name.lower().replace('ø','o').replace('ł','l'))
    s=''.join(c for c in s if not unicodedata.combining(c))
    words=re.findall('[a-z]+',s)
    if short:words=[t for t in words if t not in ('jr','sr','ii','iii','iv')]
    return ''.join(words)

class Roster:
    def __init__(self,y):
        self.owner={};self.names=defaultdict(set);self.last={}
        self.events=defaultdict(list)
        for m in load(D/'moves.json'):
            if f'{y-1}-07-01'<=m['date']<f'{y+1}-07-01':
                self.events[m['date']].append(m)
        prev=read(season(y-1))
        from d_impact import games
        self.boxes=defaultdict(list)
        for g in games(y-1).values():self.boxes[g['date']].append(g)
        for day in sorted(set(self.events)|set(self.boxes)):
            if day<f'{y}-07-01': self.close(day,self.boxes[day],prev['names'])
        self.dates=iter(sorted(t for t in self.events if t>=f'{y}-07-01'))
        self.next=next(self.dates,None)
    def before(self,day):
        while self.next and self.next<day:
            self.close(self.next,[],{})
            self.next=next(self.dates,None)
    def close(self,day,batch,names):
        for m in self.events[day]:
            for p in m['players']:
                i=str(p['id'])
                self.owner[i]=str(p['to']);self.last[i]=m['id']
                self.names[i].add(p['name'])
        for g in batch:
            for side,t in zip(g['minutes'] or [],(g['h'],g['a'])):
                for i in side or {}:
                    self.owner[i]=str(t);self.last[i]=day+' '+g['id']
                    self.names[i].add(names[i])
    def lookup(self,team,name):
        options=[i for i,t in self.owner.items() if t==team]
        parts=name.split(', ')
        natural=' '.join(parts[::-1])
        for short in [False,True]:
            target=canonical(natural,short)
            matches=[i for i in options if any(canonical(n,short)==target for n in self.names[i])]
            if len(matches)>1:return None,'ambiguous'
            if matches:return matches[0],'suffix' if short else 'exact'
        if name=='Yang, Hansen' and '1642905' in options and 'Yang Hansen' in self.names['1642905']:
            return '1642905','name order'
        return None,'no prior team match'

def selected(reports,game,at):
    return max((r for r in reports if dt.fromisoformat(r['publishedAt'])<=at and
                dt.fromisoformat(r['publishedAt']).astimezone(ET).date().isoformat()==game['date']),
               key=lambda r:r['publishedAt'],default=None)

def evaluate(g,r,state,book,impacts):
    src=r['sha']; day=g['date']; label=g['label']
    at=dt.fromisoformat(r['publishedAt'])
    tip=r['tips'].get(day+label)
    lead=(dt.fromisoformat(tip)-at).total_seconds()/60 if tip else None
    out=dict(id=g['id'],date=day,year=g['year'],label=label,original=r['original'],sha=src,
             at=r['publishedAt'],lead=lead,horizon='morning' if at.astimezone(ET).hour<12 else 'evening',
             decade=g['decade'],stack=g['stack'],rows=[],missing=[],unknownMinutes=0)
    issues=[];rot=[];nfringe=0
    if lead is None:issues.append('missing pairing or time')
    elif lead<15:issues.append('past lead cutoff')
    for t in (g['h'],g['a']):
        team=str(t);lines=[l for l in r['teams'] if (l['teamId'],l['date'],l['matchup'])==(t,day,label)]
        if len(lines)!=1 or not lines[0]['submitted']:
            issues.append('missing team' if len(lines)!=1 else 'pending')
            out['missing'].append([team,issues[-1]])
            continue
        outs=set();seen=set()
        for row in lines[0]['rows']:
            i,basis=book.lookup(team,row['name'])
            out['rows'].append(dict(**row,team=team,player=i,basis=basis,source=book.last.get(i)))
            if i:
                if i in seen:issues.append('duplicate')
                seen.add(i)
            if row['status']!='out':continue
            if i:outs.add(i)
            elif basis!='ambiguous' and (row['reason'] or '').startswith('G League'):
                nfringe+=1
            else:issues.append('unresolved out')
        roster={i for i,v in book.owner.items() if v==team and state['membership'].get(i)==team}
        try:
            z=rotation(state,team,outs,roster)
            rot.append(z)
            out['unknownMinutes']+=sum(z['minutes'][i] for i in z['unrated'])
        except (ValueError,KeyError):issues.append('insufficient rotation')
    order=['missing pairing or time','past lead cutoff','missing team','pending','duplicate','unresolved out','insufficient rotation']
    reason=next((k for k in order if k in issues),None)
    out.update(reason=reason or ('unresolved fringe' if nfringe else 'strict'),fringe=nfringe)
    if not reason and nfringe<=2:
        out['minutes']=[z['minutes'] for z in rot]
        for key in ['box','rapm']:
            co=impacts[key]['coef']
            shifts=[sum((z['minutes'].get(p,0)-z['baseline'].get(p,0))*co.get(p,0)/48
                        for p in sorted(z['minutes'].keys()|z['baseline'].keys())) for z in rot]
            shift=impacts[key]['scale']*(shifts[0]-shifts[1])
            out[key]=float(expit(logit(g['stack'])+shift))
            out[key+'5a']=float(expit(logit(g['decade'])+shift))
            if nfringe:
                # Stress each unknown at 0 to 8 min and +/- 5 points/48 relative to replacement.
                out[key+'stress']=[float(expit(logit(out[key])+sign*impacts[key]['scale']*nfringe*8*5/48)) for sign in [-1,1]]
    return out

def main():
    docs=load(D/'reports.json')['reports']
    allrows=[]; minutes=defaultdict(list);status=defaultdict(list);bydate=defaultdict(list)
    for r in docs:bydate[r['publishedAt'][:10]].append(r)
    preds={r['id']:r for r in load(D/'games.json')}
    for year in range(2023,2026):
        data=read(season(year));book=Roster(year)
        impacts=load(D/f'impact{year}.json')
        state=dict(recent={},membership={},roles={},impact=impacts['box'])
        for day,batch in batches(data['games']):
            book.before(day)
            for pdf in bydate[day]:
                for game in batch:
                    if game['competition']!=REG:continue
                    g=dict(preds[game['id']],h=game['h'],a=game['a'])
                    r=selected(bydate[day],g,dt.fromisoformat(pdf['publishedAt']))
                    assert r==pdf
                    out=evaluate(g,r,state,book,impacts)
                    if pdf['original']:
                        fix=deepcopy(pdf)
                        for line in fix['teams']:
                            for row in line['rows']:
                                if row['name']=='Yang, Hansen' and state['membership'].get('1642905')==str(line['teamId']):row['name']='Yang Hansen'
                        try:
                            historical(g,fix,state,data['names']);out['legacy']='matched'
                        except ValueError as e:out['legacy']=str(e)
                    # Only now join outcomes and target box exposures.
                    out['y']=g['y'];allrows.append(out)
                    actual=exposures(game)
                    if not actual or (out['lead'] or 0)<15:continue
                    for idx,t in enumerate([game['h'],game['a']]):
                        lines={x['player']:x for x in out['rows'] if x['team']==str(t) and x['player']}
                        if 'minutes' in out:
                            expected=out['minutes'][idx]
                            for i in expected.keys()|actual[idx].keys()|lines.keys():
                                v=actual[idx].get(i,0)
                                error=abs(expected.get(i,0)-v)
                                minutes[out['horizon']].append(error)
                                if i in lines:lines[i]['expected']=expected.get(i,0)
                        for i,x in lines.items():
                            v=actual[idx].get(i,0)
                            # Listed in the completed player lines counts participation even if rounded to zero.
                            played=int(i in game['minutes'][idx])
                            x.update(minutes=v,played=played)
                            key=('15-60' if out['lead']<=60 else '61-240' if out['lead']<=240 else '241+')+' '+x['status']
                            status[key].append((played,v,x.get('expected')))
            for game in batch:record(state,game)
            book.close(day,batch,data['names'])
    write(D/'availability-rows.json',allrows)
    report={}
    for tag,rows in [('original',[r for r in allrows if r['original']])]+[(h,[r for r in allrows if r['horizon']==h]) for h in ['morning','evening']]+[('nearTip',[r for r in allrows if 15<=(r['lead'] or 0)<=60])]:
        eligible=[r for r in rows if (r['lead'] or 0)>=15]
        group=dict(n=len(rows),eligible=len(eligible),failure=Counter(r['reason'] for r in rows),legacy=Counter(r['legacy'] for r in rows if 'legacy' in r),
                   rowReasons=Counter(x['basis']+' '+x['status'] for r in rows for x in r['rows']))
        print(tag,group['failure'],group['legacy'],flush=True)
        for policy in ['strict','fringe']:
            matched=[r for r in eligible if 'box' in r and (policy=='fringe' or not r['fringe'])]
            full=[r if r in matched else dict(r,box=r['stack'],rapm=r['stack']) for r in eligible]
            detail=dict(matched=comparison(matched,['stack','box','rapm'],'stack'),
                        full=comparison(full,['stack','box','rapm'],'stack'),
                        incumbent=comparison(matched,['decade','box5a','rapm5a']),
                        bySeason={y:comparison([r for r in matched if r['year']==y],['stack','box','rapm'],'stack') for y in range(2023,2026)},
                        unrated=mean(r['unknownMinutes'] for r in matched) if matched else None)
            if policy=='fringe':
                stress=[r for r in matched if r['fringe']]
                if stress:detail.update(stressN=len(stress),meanWidth=mean(r['rapmstress'][1]-r['rapmstress'][0] for r in stress))
            group[policy]=detail
        report[tag]=group
    report['status']={k:dict(n=len(v),played=mean(x[0] for x in v),minutes=mean(x[1] for x in v),
        predictedN=sum(x[2] is not None for x in v),mae=mean(abs(x[1]-x[2]) for x in v if x[2] is not None) if any(x[2] is not None for x in v) else None) for k,v in status.items()}
    report['rotation']={k:dict(n=len(v),mae=mean(v)) for k,v in minutes.items()}
    report['documents']={k:dict(n=len(rs),teams=sum(len(r['teams']) for r in rs),submitted=sum(int(t['submitted']) for r in rs for t in r['teams']),
        rows=sum(len(t['rows']) for r in rs for t in r['teams']),games=len({g['id'] for g in allrows if g['sha'] in {r['sha'] for r in rs}})) for k,rs in [('all',docs),('original',[r for r in docs if r['original']])]}
    print(report['documents'])
    assert report['original']['legacy']=={'matched':14,'unresolved absence':122,'missing submission or matchup':38}
    write(D/'availability.json',report)
if __name__=='__main__':main()


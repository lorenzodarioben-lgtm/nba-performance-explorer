from core import *
from models import np,losses,labels,RAW
from scenario import assess
from collections import defaultdict
from zoneinfo import ZoneInfo
from html import escape
from forecast import issue,validate

def stats(rows,key):
    if not rows:
        return [0,'—','—','—']
    p=np.array([r[key] for r in rows])
    y=labels(rows)
    return [len(rows),f'{losses(rows,key).mean():.5f}',f'{np.mean((p-y)**2):.5f}',
            f'{np.mean((p>=.5)==y):.2%}']

def paired(rows,key,other='elo'):
    if not rows:
        return 'unavailable'
    days=defaultdict(list)
    for r,d in zip(rows,losses(rows,key)-losses(rows,other)):
        days[r['date']].append(d)
    totals=np.array([sum(v) for v in days.values()])
    sizes=np.array([len(v) for v in days.values()])
    draws=np.random.default_rng(51).integers(len(days),size=(2000,len(days)))
    lo,hi=np.quantile(totals[draws].sum(1)/sizes[draws].sum(1),[.025,.975])
    return f'{totals.sum()/len(rows):+.5f} [{lo:+.5f}, {hi:+.5f}]'

def calibration(rows,k):
    bins=[]
    svg=['<svg viewBox="0 0 340 335" width="340" role="img" aria-label="Home win reliability by decile">',
         '<path d="M30 10 V310 H330 M30 310 L330 10" fill="none" stroke="#94a8bb"/>',
         '<text x="4" y="15">1</text><text x="18" y="325">0</text><text x="320" y="325">1</text>']
    for i in range(10):
        b=[r for r in rows if int(r[k]*10)==i]
        if b:
            x=fmean(r[k] for r in b)
            y=fmean(r['y'] for r in b)
            svg.append(f'<circle cx="{30+300*x}" cy="{310-300*y}" r="{2+len(b)**.5/3}" fill="#087362"/>')
            bins.append([f'{i*10}–{(i+1)*10}%',len(b),f'{x:.2%}',f'{y:.2%}'])
    return '<div class="plot">' + ''.join(svg)+'</svg>'+table('Bin|N|Predicted|Observed',bins)+'</div>'

def table(keys,rows):
    return '<table><tr>'+''.join('<th>'+x+'</th>' for x in keys.split('|'))+'</tr>'+''.join(
        '<tr>'+''.join('<td>'+escape(str(x))+'</td>' for x in r)+'</tr>' for r in rows)+'</table>'

def coverage(snapshot,day=None):
    count=rich=0
    at=datetime.fromisoformat(snapshot['at'])
    state=read('rotation2026')
    for f in snapshot['fixtures']:
        s=f['schedule']
        if s['date']!=(day or at.astimezone(ZoneInfo('America/New_York')).date().isoformat()):
            continue
        count+=1
        try:
            assess(state,dict(h=int(s['homeTeamId'][4:]),a=int(s['awayTeamId'][4:])),f,at,.5)
            rich+=1
        except ValueError:
            pass
    return count,rich

def report():
    meta=read('manifest')
    audit=read('audit')
    snap=read('snapshot')
    k=meta['algorithm']
    test=read('pred2025')['rows']
    reg=[r for r in test if r['competition']==REG]
    study=read('study')
    matched=study['rows']
    cohorts={str(y):[r for r in read(f'pred{y}')['rows'] if r['competition']==REG] for y in range(2022,2027)}
    cohorts.update({c:[r for r in test if r['competition']==c] for c in ('playoffs','play-in')})
    cohorts['Short history']=[r for r in reg if r['short']]
    cohorts['Established']=[r for r in reg if not r['short']]
    metrics='N|Log loss|Brier|Accuracy'
    counts=coverage(snap)
    replay=issue('replay',reg[0]['id'])
    live=None
    for path in sorted((W/'issued').glob('0022600012*.json')):
        ex=json.loads(path.read_bytes())
        if ex['availability']['scenario']:
            validate(ex)
            live=ex
            break
    print('regular',stats(reg,k),stats(reg,'elo'),paired(reg,k))
    print('coverage',counts,'study',stats(matched,k),stats(matched,'player'),paired(matched,'player',k))
    for label,group in cohorts.items():
        print(label,stats(group,k),stats(group,'elo'))
    parts=['''<!doctype html><html lang="en"><meta charset="utf-8"><title>NBA • Pregame probability audit</title>
<style>body{font:16px/1.5 system-ui;color:#152f46;max-width:960px;padding:3%;margin:auto}
h1{font-size:38px;line-height:1.1}h2{border-top:2px solid #173b52;padding-top:16px;margin-top:36px}
table{font-variant-numeric:tabular-nums;width:100%;font-size:14px;border-collapse:collapse}
th,td{text-align:right;padding:6px;border-bottom:1px solid #dde5ef}th:first-child,td:first-child{text-align:left}
th{background:#eef4f5}strong{color:#076c60}.plot{display:flex;align-items:center;flex-wrap:wrap}.plot table{max-width:520px}
p{max-width:84ch}tr{break-inside:avoid}a{color:#075c83}</style>
<strong>NBA PERFORMANCE EXPLORER &nbsp; / &nbsp; 5A &nbsp; / &nbsp; LOCAL STUDY</strong>
<h1>How well did pregame probabilities hold up?</h1>''']
    add=parts.append
    add(f"""<p><strong>{stats(reg,k)[1]} vs {stats(reg,'elo')[1]} Elo</strong> · {len(reg)} regular games,
    {reg[0]['date']} to {reg[-1]['date']}. The ten-season logistic model had lower mean log loss.
    Paired difference with 95% interval <b>{paired(reg,k)}</b>. Lower favors logistic. Resampling 2,000 sets
    of whole NBA dates preserves within-day dependence. This interval conditions on the fitted models and season.
    It omits retraining uncertainty and dependence across dates.</p>
    <h2>Frozen test · 2025–26</h2><p>One home-win label per game including overtime. Same games for every row.
    Accuracy uses 0.5. Brier measures squared probability error. Log loss penalizes confident errors.</p>""")
    add(table('Model|'+metrics+'|Δ loss vs Elo [95%]',
        [[n,*stats(reg,n),paired(reg,n)] for n in RAW]))
    add('<h2>Reliability</h2><p>Predicted home chance on the horizontal axis, observed home wins vertically. The diagonal is perfect agreement. Small tail bins are noisy.</p>')
    add(calibration(reg,k))
    add('<h2>How the model was chosen</h2><p>2021–22 seeded calibration. Each sigmoid used only earlier out-of-time probabilities. Pooled regular validation over 2022–23 to 2024–25 selected the raw decade fit. Every origin trained on earlier seasons only. The final fit used 11,979 regular games. The full-history comparison still shares the same running Elo.</p>')
    add(table('Candidate|Validation N|Raw loss|Sigmoid loss',[[n,read('lock')['devN'],
        *[f"{read('lock')['selection'][j]:.5f}" for j in (n,n+'_sig')]] for n in RAW]))
    add('<h2>Later games and small samples</h2><p>Season labels use starting year. 2026 is a separate partial-season retrospective refit. Postseason and history slices are from 2025–26. Short means either team has fewer than ten games this season. Six play-ins cannot establish performance.</p>')
    add(table('Cohort|Model|'+metrics,[[label,n,*stats(group,n)] for label,group in cohorts.items() for n in (k,'elo')]))
    add('<h2>Three largest test errors</h2><p>Ordered by individual log loss. Descriptive pregame margins help explain the direction of confidence. These outcomes alone cannot diagnose injuries or a cause.</p>')
    add(table('Date|Away @ home|Home chance|Elo gap|Last 10 margin gap|Home–away final',
        [[r['date'],r['label'],f"{r[k]:.1%}",round(r['x'][0]),round(r['x'][4],1),f"{r['hp']}–{r['ap']}"]
        for r in sorted(reg,key=lambda r:abs(r[k]-r['y']),reverse=True)[:3]]))
    add(f"""<h2>Does knowing who is out help?</h2>
    <p>Experimental matched subset. Twelve busy slates from January through March 2026,
    reconstructed at 10 AM Eastern from dated original reports. Both variants share prior-date team state.
    Of {sum(study['counts'].values())} games, {len(matched)} passed. Exclusions by first failed check
    were {study['counts'].get('missing submission or matchup',0)} incomplete submissions or matchups and
    {study['counts'].get('unresolved absence',0)} unresolved absences. Selection is substantial.</p>""")
    add(table('Method|'+metrics,[[n,*stats(matched,n)] for n in ('elo',k,'player')]))
    add(f"""<p>Player minus team log loss <strong>{paired(matched,'player',k)}</strong>.
    Only {len(set(r['date'] for r in matched))} dates survived. This cannot validate an injury benefit.
    Confirmed outs only. Other statuses retain ordinary roles. Names must match a unique earlier team appearance.
    Prior appearances approximate membership and may miss moves. Report titles matched filenames in Eastern time.
    There is no independent revision log for the PDFs.</p>""")
    add(table('Game|Report UTC|Resolved outs|Team|Adjusted',[[r['label'],r['published'],len(r['outs']),
              f"{r[k]:.2%}",f"{r['player']:.2%}"] for r in matched]))
    add(f"""<h2>Replay · {reg[0]['label']} · {reg[0]['id']}</h2>
    <p>First regular game by date then ID. At {replay['requested']} (logical Eastern midnight),
    the new season had no prior boxes. Regressed Elo gap {reg[0]['x'][0]:.1f}, designated home court,
    equal rest, zero shrunk margins and training medians for absent rates.
    Trained through {replay['trainedThrough']}. Home {replay['homeWin']:.2%}, Elo {replay['elo']:.2%}.
    Final {reg[0]['hp']}–{reg[0]['ap']}. Retrospective, with no reliable tip or injury history.</p>""")
    if live:
        sc=live['availability']['scenario']
        add(f"""<h2>Issued separately · {live['audit']['matchup']}</h2>
        <p>{live['gameId']} at {live['requested']}, tip {live['tip']}. Team-only home {live['homeWin']:.2%},
        away {live['awayWin']:.2%}. Final boxes through {live['audit']['teamThrough']}.
        Starting groups incomplete, neutral status unknown. Hypothetical {sc['name']} available
        {sc['availableHome']:.2%} vs out {sc['outHome']:.2%}, {sc['changePP']:+.2f} percentage points.
        Ridge coefficient {sc['impactPer48']:.2f} points per 48. The model estimates association.</p>""")
        add(table('Expected regulation minutes|Available|Out',[[x['name'],round(x['available'],2),round(x['out'],2)]
             for x in sc['minutes']]))
    total=sum(sum(v['counts'].values()) for v in audit.values())
    nextday=min((f['schedule']['date'] for f in snap['fixtures']),default=snap['at'][:10])
    add(f"""<h2>Data ledger</h2><p>{total:,} unique games. NBA Stats league archive with credited Basketball Reference repairs,
    postseason supplement and accepted slot {snap['slot']}. The refresh replaced {snap['shippedOverlap']} overlapping IDs.
    No duplicates within the selected union. One unplayed listing quarantined (0021201214).
    Excluded other competition codes and duplicate legacy, recorded and event representations by construction.
    All historical dates have day precision. At {snap['at']} the current Eastern date had {counts[0]} remaining fixtures
    ({counts[1]} with usable rotations). The following slate is shown below.</p>""")
    slate=coverage(snap,nextday)
    add(table('Path|Eligible source|Training|Test regular|NBA date '+nextday,[
        ['Team',total,'11,979',len(reg),slate[0]],
        ['Rotation',sum(study['counts'].values()),read('rotation2025')['impact']['n'],len(matched),slate[1]]]))
    add("""<p>Team training uses regular games only. Rotation training uses the two preceding regular seasons.
    The 17 disputed minutes and plus-minus entries for 0022600432 are absent from player estimation.
    Its final team result remains. Play-ins carry scores without team rate inputs.
    Venue uses archive flags plus the Orlando restart, so some older off-site games may remain unidentified.
    Rates update after a date along with Elo and team histories. Later corrections may appear in historical inputs.
    <a href="audit.json">Field-level audit</a> · <a href="manifest.json">Source and model manifest</a> ·
    <a href="../protocol.md">Locked protocol</a></p>""")
    add(table('Season|Regular|Playoff|Play-in|Neutral|Missing boxes|Null fields|Held players',[
        [sn,*v['counts'].values(),v['neutral'],v['missingBoxes'],sum(v['nulls'].values()),v['held']]
        for sn,v in audit.items()]))
    add('</html>')
    (W/'report.html').write_text('\n'.join(parts),encoding='utf8')
    print('slate',slate)
if __name__=='__main__':
    report()



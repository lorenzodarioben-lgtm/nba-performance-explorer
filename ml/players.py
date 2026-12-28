from rotation import impacts,historical,record
from core import read,save,season,REG,batches
from collections import Counter

def build():
    reports={r['publishedAt'][:10]:r for r in read('snapshot')['reports']}
    matched=[]
    counts=Counter()
    for y in (2025,2026):
        state=dict(impact=impacts(y),membership={},recent={},roles={})
        data=read(season(y))
        pred={r['id']:r for r in read(f'pred{y}')['rows']}
        for day,batch in batches(data['games']):
            if day in reports:
                pdf=reports[day]
                for game in batch:
                    g=pred[game['id']]
                    if g['competition']!=REG:
                        continue
                    try:
                        p,outs,sides=historical(g,pdf,state,data['names'])
                    except ValueError as e:
                        counts[str(e)]+=1
                        continue
                    counts['matched']+=1
                    matched.append(dict(**g,player=p,outs=outs,sides=sides,url=pdf['url'],
                                        published=pdf['publishedAt'],retrieved=pdf['retrieved']))
            for game in batch:
                record(state,game)
        save(f'rotation{y}',state)
        print(y,state['impact']['n'],state['impact']['scale'])
    print(counts)
    save('study',dict(rows=matched,counts=counts))
    for r in matched[:3]:
        print(r['id'],r['label'],r['published'],r['outs'])
if __name__=='__main__':
    build()

"""Small invariants, plus consistency checks against the saved run."""
from core import *
from forecast import guard,issue,validate,utc
from rotation import exposures,record,rotation
from scenario import assess
from models import score
import unittest,joblib,copy,jsonschema

class Boundaries(unittest.TestCase):
    def test_same_day_and_target(self):
        def game(i):
            return dict(id=f'002000000{i}',date='2025-10-21',h=i,a=i+4,hp=105,ap=98,
                        competition=REG,neutral=False,box=None,minutes=[{'p':35},{}])
        data=dict(games=[game(1),game(2)],teams={str(i):str(i) for i in range(1,7)})
        def predict():
            rows=generate(opening(),data,2025)
            score(rows,{'decade':joblib.load(W/'2025.joblib')['decade']})
            return [(r['x'],r['elo'],r['prior'],r['decade']) for r in rows]
        expected=predict()
        data['games'][0].update(hp=70,minutes=None)
        data['games'][1]['ap']=117
        self.assertEqual(expected,predict())

    def test_venue_missing_dispute(self):
        p=matchup(opening(),1,2,'2026-01-01',True)
        self.assertEqual((p['elo'],p['prior'],p['x'][-1]),(.5,.5,0))
        self.assertIsNone(p['x'][7])
        data=read('2026-27')
        for d in data['held']:
            if 'min' in d['held']:
                for g in data['games']:
                    if g['id'] in d['conflicts']:
                        self.assertIsNone(exposures(g))
                        self.assertIn(g['id'],{r['id'] for r in read('pred2026')['rows']})

    def test_identity(self):
        state=dict(membership={},recent={},roles={})
        for team in (1,2):
            record(state,dict(h=team,a=3,minutes=[{'p':240},{'q':240}],box=[{'min':240}]*2))
        self.assertEqual(state['membership']['p'],'2')
        self.assertEqual(len(state['roles']['p']),2)

    def test_cutoff(self):
        cut=utc('2026-12-25T04:00:00Z')
        state=dict(impact={'coef':{'1629029':2},'scale':.12},membership={},recent={},roles={})
        f={'teams':[]}
        for t in ('1610612755','1610612747'):
            ids=[t+str(i) for i in range(10)]
            if t=='1610612747':
                ids[0]='1629029'
            state['recent'][t]=[dict.fromkeys(ids,24)]*10
            state['roles'].update(dict.fromkeys(ids,[24]))
            f['teams'].append(dict(teamId='nba:'+t,report='submitted',availability=[],
                roster=[dict(playerId=p,name=p,observedAt='2026-12-25T02:00:00Z') for p in ids]))
        f['teams'][1]['availability'].append(dict(playerId='1629029',status='out',
            observedAt='2026-12-25T03:50:00Z',publishedAt='2026-12-25T03:45:00Z'))
        def pred():
            return assess(state,dict(h=1610612747,a=1610612755),f,cut,.6)[0]
        old=pred()
        home=f['teams'][1]
        luka=next(x for x in home['availability'] if x['playerId']=='1629029')
        self.assertEqual(luka['status'],'out')
        luka['observedAt']='2026-12-25T04:05:00Z'
        before=pred()
        luka['status']='available'
        self.assertEqual(before,pred())
        luka.update(status='out',observedAt='2026-12-25T03:59:00Z',publishedAt='2026-12-25T04:01:00Z')
        self.assertEqual(before,pred())
        luka['publishedAt']='2026-12-25T03:45:00Z'
        self.assertEqual(old,pred())
        self.assertNotEqual(old,before)
        with self.assertRaises(ValueError):
            utc('2099-01-01T00:00:00Z')
        with self.assertRaises(ValueError):
            guard(read('manifest')['models']['2026'],'2025-10-21')

    def test_replay_reload(self):
        r=issue('replay','0022500001')
        self.assertEqual(r,issue('replay','0022500001'))
        with self.assertRaises(ValueError):
            issue('replay','0022500001','2025-10-21T03:00:00Z')
        for year in [2025,2026]:
            rows=read(f'pred{year}')['rows']
            expected=[g['decade'] for g in rows]
            score(rows,{'decade':joblib.load(W/f'{year}.joblib')['decade']})
            self.assertEqual(expected,[g['decade'] for g in rows])
        for file in (W/'issued').glob('*.json'):
            real=json.loads(file.read_bytes())
            validate(real)
            sc=real['availability']['scenario']
            if sc:
                for k in ('available','out'):
                    self.assertAlmostEqual(sum(x[k] for x in sc['minutes']),240)
                    self.assertLessEqual(max(x[k] for x in sc['minutes']),40)
        with self.assertRaises(jsonschema.ValidationError):
            validate(dict(r,homeWin=1.01))

if __name__=='__main__':
    unittest.main()

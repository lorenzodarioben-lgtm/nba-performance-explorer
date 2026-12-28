"""One owner per local volume. Run from the staged application root."""
import os, sys, signal, time, subprocess, json, socket, urllib.request
from contextlib import contextmanager
from pathlib import Path
from bundle import verify, runtime, check, ML
from datetime import datetime, timezone

root=ML.parent
os.chdir(root)
work=Path(os.environ['NBA_WORK_DIR']).resolve(strict=True)
d=work/'5d'
live=d/'live'
port=int(os.getenv('PORT','5320'))
base=f'http://127.0.0.1:{port}'
sys.path.insert(0,str(ML))
os.environ.update(NBA_WORK_DIR=str(work), NODE_ENV='production', PORT=str(port),
    NBA_LOOPBACK_ONLY='true', NBA_ALLOW_FIXTURE_IN_PRODUCTION='false', NBA_DATA_PROVIDER='nba-stats',
    FRONTEND_DIST=str(root/'frontend/dist'), NBA_AUTO_REFRESH='true', NBA_CURRENT_UPDATES='true',
    NBA_REFRESH_INTERVAL_MS='10800000', NBA_REFRESH_INITIAL_DELAY_MS='1200000',
    NBA_REFRESH_DIR=str(d/'source'), NBA_CURRENT_DIR=str(d/'source/current'),
    NBA_5B_SOURCE=str(d/'source'), NBA_5D='1', NBA_D_MODE='auto',
    NBA_FROZEN_DIR=str(work), NBA_PREDICTIONS_DIR=str(live), NBA_PREDICTIONS_PYTHON=sys.executable,
    NBA_SCENARIOS='true', NBA_SCENARIOS_FULL='true', TZ='UTC', PYTHONUTF8='1', PYTHONDONTWRITEBYTECODE='1')
from d_local import lock, managed, supervise_children, now

def query(endpoint):
    with urllib.request.urlopen(base+'/api/'+endpoint,timeout=4) as res:
        return json.load(res)

def ready():
    s=query('predictions/status')
    p=s.get('producer') or {}
    return (query('health/ready')['ready'] and s.get('available') and s.get('refresh',{}).get('mode')=='auto' and s['scenarios']
            and query('current/version')['games']!='off' and p.get('ok') and
            0 <= (datetime.now(timezone.utc)-datetime.fromisoformat(p['at'])).total_seconds()<300)

if sys.argv[1:]==['ready']:
    sys.exit(0 if ready() else 1)

stopping=False
def stop(*args):
    global stopping
    stopping=True
signal.signal(signal.SIGTERM,stop)
signal.signal(signal.SIGINT,stop)
def done():
    return stopping or (d/'stop-release').exists()

@contextmanager
def child(cmd):
    if os.name=='nt':
        with managed(cmd) as p:yield p
        return
    p=subprocess.Popen(cmd,start_new_session=True)
    try:yield p
    finally:
        try:
            os.killpg(p.pid,signal.SIGTERM)
            try:p.wait(6)
            except subprocess.TimeoutExpired:pass
            os.killpg(p.pid,signal.SIGKILL)
        except ProcessLookupError:pass
        p.wait()

def publish():
    state={'at':now(),'ok':False,'reason':'publisher failed'}
    try:
        with child([sys.executable,'ml/b_publish.py']) as p:
            end=time.monotonic()+150
            while p.poll() is None and not done() and time.monotonic()<end:time.sleep(.5)
            if done():return
            if p.returncode==0:state={'at':now(),'ok':True}
            elif p.returncode is None:state['reason']='publisher deadline exceeded'
    except OSError:state['reason']='publisher launch failed'
    tmp=live/'producer.tmp'
    tmp.write_text(json.dumps(state))
    tmp.replace(live/'producer.json')
    print(state,flush=True)

with lock('preview'):
    runtime()
    check((root/'frontend/dist/index.html').is_file(),'build frontend')
    check((root/'backend/dist/features/league/data/derived-research.json').is_file(),'build backend')
    version=subprocess.check_output(['node','-p','process.versions.node']).decode().split('.')
    check(version[0]=='22' and int(version[1])>=12,'Node >=22.12 <23')
    for name,(size,_) in json.loads((root/'assets.json').read_bytes()).items():
        check((root/name).stat().st_size==size,name)
    print('Verified',verify(work),flush=True)
    if os.name=='nt':supervise_children()
    with socket.socket() as sock:
        if os.name=='nt':sock.setsockopt(socket.SOL_SOCKET,socket.SO_EXCLUSIVEADDRUSE,1)
        sock.bind(('127.0.0.1',port))
    (d/'stop-release').unlink(missing_ok=True)
    (d/'release.pid').write_text(str(os.getpid()))
    (live/'producer.json').unlink(missing_ok=True)
    failures=0
    while not done():
        with child(['node','backend/dist/server.js']) as server:
            poll=bad=0
            while server.poll() is None and not done():
                if time.monotonic()>=poll:
                    try:
                        s=query('predictions/status')
                        check(s.get('available') and s['refresh']['mode']=='auto','listener')
                    except Exception:
                        bad+=1
                        if bad>=6:break
                        time.sleep(4)
                        continue
                    bad=failures=0
                    publish()
                    poll=time.monotonic()+60
                time.sleep(1)
        if not done():
            failures+=1
            print('Restarting listener',failures,flush=True)
            for _ in range(min(60,2**min(failures,6))):
                if done():break
                time.sleep(1)
    (d/'release.pid').unlink(missing_ok=True)


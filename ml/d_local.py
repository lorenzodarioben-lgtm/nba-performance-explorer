"""One loopback owner, no service. Run from project root with the ml/env interpreter."""
from core import ROOT, W, now, os, json, digest
import ctypes as ct
import shutil, socket, subprocess, sys, time, urllib.request, uuid
from contextlib import contextmanager

def claim(f):
    if os.name == "nt":
        import msvcrt
        msvcrt.locking(f.fileno(), msvcrt.LK_NBLCK, 1)
    else:
        import fcntl
        fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)

D = W / "5d"
PORT = 5319
URL = f"http://127.0.0.1:{PORT}/api/predictions/status"
D.mkdir(exist_ok=True)

@contextmanager
def lock(name, wait=0):
    with (D / (name+".lock")).open("a+b") as f:
        until = time.monotonic()+wait
        while True:
            f.seek(0)
            try:
                claim(f)
                break
            except OSError:
                if time.monotonic() >= until:
                    raise RuntimeError(name+" already running")
                time.sleep(.3)
        yield

def supervise_children(handle=-1):
    # Windows x64 JOBOBJECT_EXTENDED_LIMIT_INFORMATION, LimitFlags offset 16.
    k = ct.WinDLL("kernel32", use_last_error=True)
    k.CreateJobObjectW.restype = ct.c_void_p
    job = ct.c_void_p(k.CreateJobObjectW(None,None))
    info = (ct.c_uint32*36)()
    info[4] = 0x2000  # JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
    if not job or not k.SetInformationJobObject(job,9,ct.byref(info),144) or not k.AssignProcessToJobObject(job,ct.c_void_p(handle)):
        raise ct.WinError(ct.get_last_error())
    return job

@contextmanager
def managed(command):
    # Each child gets a nested job so a hung server or publisher can be
    # recycled independently, including its descendants and file locks.
    child = subprocess.Popen(command)
    job = None
    try:
        job = supervise_children(int(child._handle))
        yield child
    finally:
        if job:
            ct.windll.kernel32.CloseHandle(job)
        elif child.poll() is None:
            child.kill()
        child.wait(timeout=15)

def configure(mode):
    for src,dest in [(ROOT.parent/"test-results/preview-current",D/"source"),(W/"5b/live",D/"live")]:
        if not dest.exists():
            stage=D/uuid.uuid4().hex
            shutil.copytree(src,stage)
            stage.rename(dest)
    auto="false" if mode=="offline" else "true"
    os.environ.update(NODE_ENV="production",PORT=str(PORT),FRONTEND_DIST=str(D/"web"),
        NBA_LOOPBACK_ONLY="true",NBA_ALLOW_FIXTURE_IN_PRODUCTION="false",NBA_DATA_PROVIDER="nba-stats",
        NBA_AUTO_REFRESH=auto,NBA_CURRENT_UPDATES=auto,NBA_REFRESH_INTERVAL_MS="10800000",
        NBA_REFRESH_INITIAL_DELAY_MS="1200000",NBA_REFRESH_DIR=str(D/"source"),
        NBA_CURRENT_DIR=str(D/"source/current"),NBA_5B_SOURCE=str(D/"source"),NBA_5D="1",
        NBA_FROZEN_DIR=str(W),NBA_PREDICTIONS_DIR=str(D/"live"),NBA_PREDICTIONS_PYTHON=sys.executable,
        NBA_SCENARIOS="true",NBA_SCENARIOS_FULL="true",NBA_D_MODE=mode)

def status():
    with urllib.request.urlopen(URL,timeout=5) as response:
        data=json.load(response)
    return {k:data.get(k) for k in ("available","snapshot","through","scheduleChecked","stale","warnings","generated","model","paths","refresh","shadow")}

def main(mode):
    with lock("preview"):
        with socket.socket() as sock:
            sock.setsockopt(socket.SOL_SOCKET,socket.SO_EXCLUSIVEADDRUSE,1)
            sock.bind(("127.0.0.1",PORT))
        supervise_children()
        configure(mode)
        token=uuid.uuid4().hex
        owner=D/"owner.json"
        stop=D/"stop.txt"
        def stopping():
            return stop.exists() and stop.read_text().strip()==token
        owner.write_text(json.dumps(dict(pid=os.getpid(),token=token,mode=mode,started=now())))
        failures=0
        while not stopping():
            with managed(["node","backend/build-5d/server.js"]) as server:
                next_poll=time.monotonic()
                bad=0
                while server.poll() is None and not stopping():
                    if next_poll <= time.monotonic():
                        try:
                            ready=status()
                            if (ready.get("refresh") or {}).get("mode") != mode:
                                raise RuntimeError("unexpected listener")
                            bad=failures=0
                        except Exception as exc:
                            bad+=1
                            if bad>=6:
                                print(now(),"recycling stalled listener",str(exc),flush=True)
                                break
                            time.sleep(4)
                            continue
                        if mode!="offline":
                            try:
                                with managed([sys.executable,"ml/b_publish.py"]) as worker:
                                    code=worker.wait(timeout=150)
                                    if code: print(now(),"publisher exit",code,flush=True)
                            except subprocess.TimeoutExpired:
                                print(now(),"publisher timed out, retrying",flush=True)
                                from b_data import write
                                write(D/"live/failure.json",dict(at=now(),reason="Producer timed out. Retrying."))
                        next_poll=time.monotonic()+60
                    time.sleep(1)
            if stopping(): return
            failures+=1
            if failures>=3: raise RuntimeError("three consecutive failed server starts")
            time.sleep(5*failures)

if __name__=="__main__":
    os.chdir(ROOT.parent)
    command=sys.argv[1]
    if command=="stop":
        with (D/"owner.json").open() as f: owner=json.load(f)
        (D/"stop.txt").write_text(owner["token"])
        with lock("preview",165): print("Stopped")
    elif command=="status":
        try: print(json.dumps(status(),indent=2))
        except OSError as exc: sys.exit(f"Preview not responding on {PORT} ({exc})")
    elif command in ("start","offline","rollback"): main(command)
    else: raise ValueError(command)


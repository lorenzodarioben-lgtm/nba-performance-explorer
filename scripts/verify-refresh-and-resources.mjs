/**
 * End-to-end verification of:
 * 1. Real production server + NBA_AUTO_REFRESH=true + isolated NBA_REFRESH_DIR.
 * 2. Combined server + child worker RSS, CPU, and /api/health latency under concurrent browsing
 *    and expensive record queries against Render Free limits (512 MB RSS, 0.15 CPU, 5s health).
 * 3. Live promotion of a validated snapshot into NBA_REFRESH_DIR -> running server detects it
 *    and updates /api/league/status & /api/league/seasons without manual rebuild or restart.
 * 4. Cold restart recovery (retaining pinned slot) and empty refresh dir fallback.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { tmpdir } from 'node:os';

const PORT = 3098;
const BASE = `http://127.0.0.1:${PORT}`;
const refreshRoot = mkdtempSync(join(tmpdir(), 'nba-pass2-refresh-'));
const runLiveRefresh = process.argv.includes('--live-refresh');

async function waitForHealth(srv, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const t0 = performance.now();
      const r = await fetch(`${BASE}/api/health`);
      if (r.ok) return performance.now() - t0;
    } catch {
      // keep waiting
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  const exit = srv.proc.exitCode ?? srv.proc.signalCode ?? 'still running';
  await stopServer(srv.proc);
  throw new Error(
    `Server not healthy within ${timeoutMs} ms (process: ${exit})\n${srv.getLogs().slice(-3000)}`,
  );
}

/** One long-lived sampler reads the server and every child about once a second. */
function sampleTree(rootPid) {
  const script = `
    while ($true) {
      $all = Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" | Select-Object ProcessId, ParentProcessId;
      $ids = @(${rootPid});
      for ($d = 0; $d -lt 3; $d++) { $ids += @($all | Where-Object { $ids -contains $_.ParentProcessId } | ForEach-Object { $_.ProcessId }) }
      $procs = @(Get-Process -Id ($ids | Select-Object -Unique) -ErrorAction SilentlyContinue);
      if (-not $procs.Count) { break }
      $server = $procs | Where-Object { $_.Id -eq ${rootPid} };
      $rss = ($procs | Measure-Object WorkingSet64 -Sum).Sum;
      [pscustomobject]@{ count = $procs.Count; each = @($procs | ForEach-Object { [math]::Round($_.WorkingSet64 / 1MB) }); rssMb = [math]::Round($rss / 1MB, 1); serverMb = [math]::Round($server.WorkingSet64 / 1MB, 1); cpuSec = [math]::Round(($procs | Measure-Object CPU -Sum).Sum, 1) } | ConvertTo-Json -Compress;
      Start-Sleep -Milliseconds 700
    }`;
  const child = spawn('powershell.exe', ['-NoProfile', '-Command', script], {
    stdio: ['ignore', 'pipe', 'ignore'],
    windowsHide: true,
  });
  const samples = [];
  let rest = '';
  child.stdout.on('data', (d) => {
    const lines = (rest + d).split(/\r?\n/);
    rest = lines.pop();
    for (const line of lines) if (line.startsWith('{')) samples.push(JSON.parse(line));
  });
  return { samples, stop: () => child.kill() };
}

/** A server that does nothing: when it is slow too, the computer was busy, not the app. */
async function startControl() {
  const child = spawn(
    process.execPath,
    [
      '-e',
      "require('node:http').createServer((q,r)=>r.end('ok')).listen(0,'127.0.0.1',function(){console.log(this.address().port)})",
    ],
    { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true },
  );
  const port = await new Promise((r) =>
    child.stdout.once('data', (d) => r(String(d).trim())),
  );
  return { url: `http://127.0.0.1:${port}/`, stop: () => child.kill() };
}

/** Health checks every half second, as a host would make them, whatever else is running. */
function probeHealth(into, url = `${BASE}/api/health`) {
  let on = true;
  const done = (async () => {
    while (on) {
      const t0 = performance.now();
      const ok = await fetch(url)
        .then((r) => r.ok)
        .catch(() => false);
      if (!on) break;
      into.push(ok ? Number((performance.now() - t0).toFixed(1)) : Infinity);
      await new Promise((r) => setTimeout(r, 500));
    }
  })();
  return async () => {
    on = false;
    await done;
  };
}

function startServer(envOverrides = {}) {
  const proc = spawn(
    process.execPath,
    ['--max-old-space-size=220', 'backend/dist/server.js'],
    {
      env: {
        ...process.env,
        NODE_ENV: 'production',
        PORT: String(PORT),
        FRONTEND_DIST: resolve('frontend/dist'),
        NBA_DATA_PROVIDER: 'nba-stats',
        NBA_ALLOW_FIXTURE_IN_PRODUCTION: 'false',
        WIKI_ARCHIVE_MODE: 'bundled',
        NBA_REFRESH_DIR: refreshRoot,
        NBA_AUTO_REFRESH: runLiveRefresh ? 'true' : 'false',
        NBA_REFRESH_INITIAL_DELAY_MS: '2000',
        NBA_REFRESH_INTERVAL_MS: '3600000',
        ...envOverrides,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    },
  );
  let logs = '';
  proc.stdout.on('data', (d) => (logs += d.toString()));
  proc.stderr.on('data', (d) => (logs += d.toString()));
  return { proc, getLogs: () => logs };
}

async function stopServer(proc) {
  if (proc.exitCode !== null) return;
  proc.kill('SIGTERM');
  await new Promise((r) => {
    const t = setTimeout(() => {
      try {
        proc.kill('SIGKILL');
      } catch {
        // Process already exited.
      }
      r();
    }, 3000);
    proc.once('exit', () => {
      clearTimeout(t);
      r();
    });
  });
}

const report = {
  refreshRoot,
  runLiveRefresh,
  emptyDirBootOk: false,
  healthLatenciesMs: [],
  maxHealthMs: 0,
  p95HealthMs: 0,
  peakCombinedRssMb: 0,
  peakServerRssMb: 0,
  coldMs: {},
  livePromotionDetected: false,
  coldRestartPreservedSlot: false,
  activeSlot: null,
  statusNotes: [],
};

try {
  // 1. Cold start with EMPTY refresh dir
  let srv = startServer();
  const bootLatency = await waitForHealth(srv);
  report.emptyDirBootOk = true;
  report.healthLatenciesMs.push(Number(bootLatency.toFixed(1)));

  const initialStatus = await (await fetch(`${BASE}/api/league/status`)).json();
  const rw0 = initialStatus.sources.find((s) => s.id === 'refresh-worker');
  assert.ok(rw0, 'Expected refresh-worker entry in /api/league/status');

  // 2. Concurrent browsing + expensive record queries + resource sampling
  const urls = [
    '/api/league/records?scope=regular-season&kind=game&category=points&mode=totals',
    '/api/league/records?scope=playoffs&kind=season&category=points&mode=per-game',
    '/api/league/honours',
    '/api/league/standings-race?season=1997-98',
    '/api/league/bracket?season=1997-98',
    '/api/league/series/1997-98-r4-CHI-UTA',
    '/api/league/leaders?season=1983-84&metric=points',
    '/api/league/players/2544',
    '/api/league/team-season?team=nba:1610612741&season=1997-98',
    '/api/shots?season=2015-16&scope=regular-season',
    '/api/shots?season=2015-16&scope=regular-season&players=201939',
    '/api/shots?season=2009-10&scope=regular-season&players=2544&vs=2544:2012-13:regular-season',
    '/api/league/lineups?season=2000-01&team=nba:1610612747&scope=playoffs&minMinutes=10',
    '/api/league/lineups?season=1998-99&team=nba:1610612759&minMinutes=50',
    '/api/league/games/nba:0020500591/play-by-play',
  ];
  const sampler = sampleTree(srv.proc.pid);
  const stopHealth = probeHealth(report.healthLatenciesMs);
  const control = await startControl();
  const controlMs = [];
  const stopControl = probeHealth(controlMs, control.url);
  const slowest = Object.fromEntries(urls.map((u) => [u, 0]));

  // If live refresh is enabled, let it run while we concurrently browse and measure health latency + RSS
  const until = Date.now() + (runLiveRefresh ? 300_000 : 20_000);
  for (let i = 0; Date.now() < until; i++) {
    await Promise.all(
      urls.map(async (u) => {
        const t0 = performance.now();
        const r = await fetch(`${BASE}${u}`);
        await r.arrayBuffer();
        assert.equal(r.status, 200, `${u} returned ${r.status}`);
        // The first round is the cold one.
        const ms = Math.round(performance.now() - t0);
        if (i === 0) report.coldMs[u] = ms;
        else slowest[u] = Math.max(slowest[u], ms);
      }),
    );
    report.rounds = i + 1;

    if (runLiveRefresh) {
      const st = await (await fetch(`${BASE}/api/league/status`)).json();
      const arch = st.sources.find((s) => s.id === 'league-archive');
      if (arch?.name.includes('runtime refresh')) {
        report.livePromotionDetected = true;
        report.activeSlot = arch.name;
        break;
      }
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
  // Keep watching while the promoted season is loaded and first used.
  await new Promise((r) => setTimeout(r, 4000));
  await stopHealth();
  await stopControl();
  control.stop();
  report.controlMaxMs = Math.max(...controlMs);
  sampler.stop();
  report.warmMaxMs = slowest;
  report.peakCombinedRssMb = Math.max(...sampler.samples.map((x) => x.rssMb));
  report.peakBreakdownMb = sampler.samples.find(
    (x) => x.rssMb === report.peakCombinedRssMb,
  ).each;
  report.peakServerRssMb = Math.max(...sampler.samples.map((x) => x.serverMb));
  report.cpuSeconds = Math.max(...sampler.samples.map((x) => x.cpuSec));
  report.sampleCount = sampler.samples.length;
  report.refreshEvents = existsSync(join(refreshRoot, 'active.json'))
    ? readdirSync(refreshRoot)
        .filter((d) => d.startsWith('season-'))
        .map((d) => [d, existsSync(join(refreshRoot, d, 'events'))])
    : null;
  if (/Rejected|error/i.test(srv.getLogs()))
    report.serverLog = srv.getLogs().slice(-1500);

  // If not live-refresh (or if live refresh hasn't finished yet), also test promoting a valid slot
  if (!report.livePromotionDetected) {
    const { promote, buildPlayerSliceIndex } =
      await import('../backend/dist/features/league/league-refresh.js');
    const { LeagueArchive } =
      await import('../backend/dist/features/league/league-archive.js');
    const { LeagueExtras } =
      await import('../backend/dist/features/league/league-extras.js');
    const shipped = new LeagueArchive();
    const extras = new LeagueExtras().index;
    const season = shipped.seasons.at(-1);
    const slotDir = mkdtempSync(join(refreshRoot, 'season-'));
    const dataDir = resolve('backend/dist/features/league/data');
    for (const suffix of ['summary', 'games', 'rosters']) {
      copyFileSync(
        join(dataDir, `${season}.${suffix}.json.gz`),
        join(slotDir, `${season}.${suffix}.json.gz`),
      );
    }
    writeFileSync(
      join(slotDir, 'index.json'),
      JSON.stringify({ ...shipped.index, seasons: shipped.index.seasons.slice(-1) }),
    );
    writeFileSync(
      join(slotDir, 'extras-index.json'),
      JSON.stringify({
        ...extras,
        rosters: extras.rosters.filter((e) => e.season === season),
      }),
    );
    buildPlayerSliceIndex(slotDir, season);
    promote(refreshRoot, basename(slotDir));

    // Wait for server's 15s reload interval to pick up the new slot WITHOUT restarting!
    const deadline = Date.now() + 20_000;
    while (Date.now() < deadline) {
      const st = await (await fetch(`${BASE}/api/league/status`)).json();
      const arch = st.sources.find((s) => s.id === 'league-archive');
      if (arch?.name.includes(basename(slotDir))) {
        report.livePromotionDetected = true;
        report.activeSlot = basename(slotDir);
        break;
      }
      await new Promise((r) => setTimeout(r, 1000));
    }
    assert.ok(
      report.livePromotionDetected,
      'Server did not detect promoted slot without restart',
    );
  }

  console.error(JSON.stringify(report));
  // 3. Cold restart preserves active promoted slot
  await stopServer(srv.proc);
  srv = startServer({ NBA_AUTO_REFRESH: 'false' });
  const restartedAt = performance.now();
  await waitForHealth(srv);
  report.restartMs = Math.round(performance.now() - restartedAt);
  const restartedStatus = await (await fetch(`${BASE}/api/league/status`)).json();
  const archAfter = restartedStatus.sources.find((s) => s.id === 'league-archive');
  report.coldRestartPreservedSlot = Boolean(
    archAfter?.name.includes('runtime refresh'),
  );
  report.statusNotes = restartedStatus.sources
    .filter((s) => s.id === 'league-archive' || s.id === 'refresh-worker')
    .map((s) => ({ id: s.id, name: s.name, state: s.state, note: s.note }));
  assert.ok(report.coldRestartPreservedSlot, 'Cold restart did not reload pinned slot');

  const sortedH = [...report.healthLatenciesMs].sort((a, b) => a - b);
  report.maxHealthMs = sortedH.at(-1) ?? 0;
  report.p95HealthMs = sortedH[Math.floor(sortedH.length * 0.95)] ?? 0;
  await stopServer(srv.proc);
  report.healthChecks = report.healthLatenciesMs.length;
  delete report.healthLatenciesMs;
  console.log(JSON.stringify(report, null, 2));
  assert.ok(
    report.maxHealthMs < 5000,
    `Health latency ${report.maxHealthMs}ms exceeded 5000ms Render deadline`,
  );
  assert.ok(
    report.peakCombinedRssMb < 512,
    `Combined RSS ${report.peakCombinedRssMb}MB exceeded 512MB Render limit`,
  );
} finally {
  if (process.argv.includes('--keep')) console.error(`kept ${refreshRoot}`);
  else rmSync(refreshRoot, { recursive: true, force: true });
}

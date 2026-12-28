// The live app remains authoritative. Annotate only explicitly saved responses.
(() => {
  const mounted = () => !!document.getElementById('root')?.firstElementChild;
  function startupNotice() {
    if (mounted() || document.getElementById('startup-notice')) return;
    if (!document.body) {
      document.addEventListener('DOMContentLoaded', startupNotice, { once: true });
      return;
    }
    const notice = document.createElement('p');
    notice.id = 'startup-notice';
    notice.className = 'wrap route-fallback';
    notice.setAttribute('role', 'alert');
    notice.append('The page has not opened yet. ');
    const retry = document.createElement('button');
    retry.textContent = 'Reload page';
    retry.onclick = () => location.reload();
    notice.append(retry);
    document.body.append(notice);
    const observer = new MutationObserver(() => {
      if (mounted()) {
        observer.disconnect();
        notice.remove();
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });
  }
  setTimeout(startupNotice, 6000);
  window.addEventListener(
    'error',
    (event) => {
      const script = event.target;
      if (
        !(script instanceof HTMLScriptElement) ||
        script.type !== 'module' ||
        !script.src.startsWith(location.origin + '/assets/index-') ||
        mounted()
      )
        return;
      try {
        const key = 'preview:last-entry-retry';
        if (
          navigator.onLine &&
          Date.now() - Number(sessionStorage.getItem(key)) > 60000
        ) {
          sessionStorage.setItem(key, String(Date.now()));
          location.reload();
          return;
        }
      } catch {
        /* Storage can be unavailable in private browsing. */
      }
      startupNotice();
    },
    true,
  );

  const native = window.fetch.bind(window);
  const range = __DAY_RANGE__;
  const daySuffix = range?.v ? '?v=' + range.v : '';
  const latestSeason = range?.latestSeason || '2026-27';
  const currentMonth = () => {
    try {
      const now = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/New_York',
      }).format(new Date());
      return now.slice(0, 7);
    } catch {
      return range?.last?.slice(0, 7) || '2026-12';
    }
  };

  // Speculate only public GETs the active route already needs. Buffer the body
  // once resolved and clear the request timer so a later consumer never hits an
  // aborted stream even if it consumes the prefetched month 30 seconds later.
  const pending = new Map();
  function warm(path, holdMs = 15000) {
    if (!pending.has(path)) {
      const ctrl = new AbortController();
      const abortTimer = setTimeout(() => ctrl.abort(), 12000);
      const work = native(path, {
        headers: { Accept: 'application/json' },
        signal: ctrl.signal,
      })
        .then(async (r) => {
          const buf = await r.arrayBuffer();
          clearTimeout(abortTimer);
          if (!r.ok) {
            pending.delete(path);
            return null;
          }
          return {
            status: r.status,
            statusText: r.statusText,
            headers: [...r.headers.entries()],
            url: r.url || new URL(path, location.origin).href,
            buf,
          };
        })
        .catch(() => {
          clearTimeout(abortTimer);
          pending.delete(path);
          return null;
        });
      pending.set(path, work);
      setTimeout(() => {
        if (pending.get(path) === work) pending.delete(path);
      }, holdMs);
    }
    return pending.get(path);
  }
  function materialize(entry) {
    if (!entry) return null;
    const res = new Response(entry.buf.slice(0), {
      status: entry.status,
      statusText: entry.statusText,
      headers: entry.headers,
    });
    Object.defineProperty(res, 'url', { value: entry.url });
    return res;
  }
  function warmMonth(month) {
    const maxMonth = (range?.scheduleLast || range?.last || '').slice(0, 7);
    if (
      month &&
      range &&
      /^\d{4}-\d{2}$/.test(month) &&
      month >= range.first.slice(0, 7) &&
      month <= maxMonth
    ) {
      warm('/score-days/' + month + '.json' + daySuffix, 300000);
    }
  }
  function after(path, act) {
    warm(path)
      .then((entry) => {
        if (!entry) return null;
        return JSON.parse(new TextDecoder().decode(entry.buf));
      })
      .then((data) => {
        if (data) act(data);
      })
      .catch(() => {});
  }

  const base = '/api/predictions/';
  function forecast(url) {
    const rev = url.searchParams.get('snapshot');
    after(base + 'status', (status) => {
      if (!status.available) return;
      const id = rev || status.snapshot;
      if (!/^[a-f0-9]{20}$/.test(id)) return;
      const suffix = '?snapshot=' + id;
      if (rev && rev !== status.snapshot) warm(base + 'status' + suffix);
      warm(base + 'context' + suffix);
      if (!status.paths && !rev) return;
      after(base + 'season' + suffix, (data) => {
        if (data.snapshot !== id || url.pathname !== '/predictions') return;
        const selected = url.searchParams.get('team')?.toUpperCase();
        const team = Object.hasOwn(data.teams, selected)
          ? selected
          : Object.keys(data.teams).sort(
              (a, b) => data.teams[b].title - data.teams[a].title,
            )[0];
        if (!/^[A-Z]{3}$/.test(team)) return;
        warm(base + 'teams/' + team + suffix);
        const game = data.teams[team].swing?.game;
        if (/^\d{10}$/.test(game)) warm(base + 'games/' + game + suffix);
      });
    });
  }

  const pages = __ROUTE_FILES__;
  const seen = new Set();
  function filesFor(name) {
    if (pages[name]) return pages[name];
    if (/^\/teams\/[^/]+\/season$/.test(name)) return pages['/teams/:teamId/season'];
    if (/^\/teams\/[^/]+$/.test(name)) return pages['/teams'];
    if (/^\/games\/nba(?::|%3A)\d{10}$/.test(name)) return pages['/games/:gameId'];
    if (/^\/history\/\d{4}-\d{2}$/.test(name)) return pages['/history'];
    if (/^\/players\/\d+(?:\/|$)/.test(name))
      return pages[name.replace(/^\/players\/\d+/, '/players/:playerId')];
    return null;
  }
  function preload(url) {
    const files = filesFor(url.pathname);
    for (const file of files || []) {
      if (seen.has(file)) continue;
      seen.add(file);
      const link = document.createElement('link');
      link.rel = file.endsWith('.css') ? 'preload' : 'modulepreload';
      if (link.rel === 'preload') link.as = 'style';
      link.crossOrigin = 'anonymous';
      link.href = '/' + file;
      document.head.append(link);
    }
  }

  function start(url) {
    preload(url);
    const p = url.pathname;
    if (p === '/') {
      warm('/api/health');
      warm('/api/league/seasons');
      warm('/api/league/honours');
      warm('/api/league/standings?season=' + latestSeason);
      warm('/api/shots?players=201939&season=2015-16&scope=regular-season');
      warm(
        '/api/league/games/' +
          encodeURIComponent(range?.clincherId || 'nba:0042500405'),
      );
    } else if (/^\/players\/\d+\/records$/.test(p)) {
      warm('/api/league/players/' + p.split('/')[2]);
    } else if (p === '/teams') {
      warm('/api/league/standings/current');
    } else if (/^\/teams\/nba(?::|%3A)\d{10}$/.test(p)) {
      const id = decodeURIComponent(p.slice(7));
      const season = url.searchParams.get('season');
      const qs = season ? '?season=' + encodeURIComponent(season) : '';
      warm('/api/league/teams/' + encodeURIComponent(id) + qs);
      const ts = new URLSearchParams({ team: id });
      if (season) ts.set('season', season);
      warm('/api/league/team-season?' + ts.toString());
    } else if (/^\/teams\/nba(?::|%3A)\d{10}\/season$/.test(p)) {
      const id = decodeURIComponent(p.slice(7, -7));
      const ts = new URLSearchParams({ team: id });
      const season = url.searchParams.get('season');
      if (season) ts.set('season', season);
      warm('/api/league/team-season?' + ts.toString());
    } else if (/^\/games\/nba(?::|%3A)\d{10}$/.test(p)) {
      const id = decodeURIComponent(p.slice(7));
      warm('/api/league/games/' + encodeURIComponent(id));
    } else if (p === '/games') {
      const dateParam = url.searchParams.get('date');
      const teamParam = url.searchParams.get('team');
      const m =
        dateParam && /^\d{4}-\d{2}-\d{2}$/.test(dateParam)
          ? dateParam.slice(0, 7)
          : currentMonth();
      warmMonth(m);
      if (!range || m >= range.last.slice(0, 7)) {
        warm('/api/league/calendar?month=' + m);
      }
      if (!dateParam && !teamParam) {
        warm('/api/league/games');
      } else if (
        dateParam &&
        (teamParam || !range || dateParam < range.first || dateParam > range.last)
      ) {
        const api = new URLSearchParams();
        api.set('date', dateParam);
        if (teamParam) api.set('team', teamParam);
        warm('/api/league/games?' + api.toString());
      }
      warm('/api/league/snapshot');
      warm(base + 'status');
    } else if (p === '/standings') {
      const s = url.searchParams.get('season') || 'current';
      warm(
        s === 'current'
          ? '/api/league/standings/current'
          : '/api/league/standings?season=' + encodeURIComponent(s),
      );
      warm('/api/league/seasons');
    } else if (p === '/standings/race') {
      const s = url.searchParams.get('season');
      warm(
        '/api/league/standings-race' + (s ? '?season=' + encodeURIComponent(s) : ''),
      );
      warm('/api/league/seasons');
    } else if (p === '/games/bracket') {
      const s = url.searchParams.get('season');
      warm('/api/league/bracket' + (s ? '?season=' + encodeURIComponent(s) : ''));
      warm('/api/league/seasons');
    } else if (p === '/leaders') {
      warm('/api/league/seasons');
      if (!url.search) {
        warm('/api/league/leaders?season=' + latestSeason + '&mode=per-game');
        warm('/api/league/standings?season=' + latestSeason);
      }
    } else if (p === '/leaders/teams') {
      warm('/api/league/seasons');
      if (!url.search) {
        warm('/api/league/team-rankings?season=' + latestSeason);
      }
    } else if (p === '/history') {
      if (!url.search) warm('/api/history/seasons?');
    } else if (p === '/history/champions') {
      warm('/api/league/honours');
    } else if (p === '/history/eras') {
      warm('/api/league/eras');
    } else if (p === '/history/record-book') {
      warm('/api/league/records?' + url.searchParams.toString());
    } else if (/^\/predictions(\/|$)/.test(p)) {
      forecast(url);
    }

    if (['/games', '/', '/predictions', '/standings', '/leaders', '/teams'].includes(p))
      warm('/api/league/seasons');
  }

  const here = new URL(location.href);
  if (here.pathname === '/') {
    const link = document.createElement('link');
    link.rel = 'preload';
    link.as = 'image';
    link.fetchPriority = 'high';
    link.imageSrcset = [640, 960, 1199]
      .map((w) => '/images/players/action/wembanyama-' + w + '.webp ' + w + 'w')
      .join(', ');
    link.imageSizes = '(max-width: 760px) 100vw, min(64vw, 1120px)';
    document.head.append(link);
  }
  start(here);

  after('/api/current/version', (version) => {
    if (version.games && version.games !== 'off') {
      warm('/api/current/photos');
      if (here.pathname === '/' || here.pathname === '/games')
        warm('/api/current/overview');
    }
  });

  // Only the landing page speculates about the next section. A deep link
  // already has a destination and can use the intent handlers below.
  if (here.pathname === '/' && !navigator.connection?.saveData) {
    const warmIdle = () => {
      if (location.pathname !== '/') return;
      for (const route of ['/teams', '/games']) {
        if (route !== location.pathname) preload(new URL(route, location.origin));
      }
      warmMonth(currentMonth());
    };
    const scheduleIdle = () => {
      if (typeof requestIdleCallback === 'function')
        requestIdleCallback(warmIdle, { timeout: 1500 });
      else setTimeout(warmIdle, 700);
    };
    if (document.readyState === 'complete') scheduleIdle();
    else window.addEventListener('load', scheduleIdle, { once: true });
  }

  let intention;
  for (const event of ['pointerover', 'focusin', 'pointerdown', 'click']) {
    document.addEventListener(
      event,
      (e) => {
        const a = e.target.closest?.('a[href]');
        if (
          !a ||
          a.target ||
          a.download ||
          e.metaKey ||
          e.ctrlKey ||
          e.altKey ||
          e.shiftKey
        )
          return;
        const url = new URL(a.href, location.href);
        if (url.origin !== location.origin || url.href === location.href) return;
        clearTimeout(intention);
        if ((event === 'click' || event === 'pointerdown') && e.button === 0) {
          start(url);
        } else if (!navigator.connection?.saveData) {
          preload(url);
          intention = setTimeout(() => {
            if (a.matches(':hover,:focus') && location.pathname !== url.pathname)
              start(url);
          }, 75);
        }
      },
      { capture: true, passive: true },
    );
  }

  const retries = new Map();
  function refresh(key) {
    const now = Date.now();
    if (now - (retries.get(key) || 0) < 30000) return;
    retries.set(key, now);
    const route = location.pathname;
    setTimeout(() => {
      pending.delete(key);
      if (location.pathname === route)
        window.dispatchEvent(new CustomEvent('nba:refresh', { detail: key }));
    }, 2300);
  }

  async function request(input, opts) {
    if (
      input instanceof Request ||
      (opts?.method && opts.method !== 'GET') ||
      (opts?.headers && new Headers(opts.headers).has('authorization'))
    )
      return native(input, opts);
    const url = new URL(input, location.href);
    const key = url.pathname + url.search;
    if (
      url.origin === location.origin &&
      !pending.has(key) &&
      (key === '/api/current/photos' || key === '/api/current/overview') &&
      performance.now() < 1500
    )
      warm(key);
    if (url.origin !== location.origin || !pending.has(key)) return native(input, opts);
    const signal = opts?.signal;
    signal?.throwIfAborted();
    let cancel;
    try {
      const work = pending.get(key);
      const entry = await (signal
        ? Promise.race([
            work,
            new Promise((_, reject) => {
              cancel = () => reject(signal.reason);
              signal.addEventListener('abort', cancel, { once: true });
            }),
          ])
        : work);
      const res = materialize(entry);
      if (res) return res;
      pending.delete(key);
      return native(input, opts);
    } finally {
      if (cancel) signal.removeEventListener('abort', cancel);
    }
  }

  // A route can remount with React Query data without another HTTP request.
  // Retain its freshness label until a successful refresh of the same key.
  const savedViews = new Map();
  const view = () => location.pathname + location.search;
  function noticesFor(route) {
    if (!savedViews.has(route)) {
      if (savedViews.size >= 32) savedViews.delete(savedViews.keys().next().value);
      savedViews.set(route, new Map());
    }
    return savedViews.get(route);
  }
  let note;
  const draw = () => {
    const notices = noticesFor(view());
    if (!note && notices.size) {
      note = document.createElement('aside');
      note.setAttribute('role', 'status');
      note.style.cssText =
        'position:fixed;bottom:8px;left:50%;transform:translateX(-50%);max-width:94%;width:max-content;box-sizing:border-box;background:#171719;color:#fff;border-left:3px solid #fb5451;padding:8px 12px;font:14px/1.4 system-ui;z-index:1000;pointer-events:none';
      document.body.append(note);
    }
    if (note) {
      note.hidden = !notices.size;
      if (notices.size) {
        const rows = [...notices.values()];
        note.textContent =
          'Saved ' +
          [...new Set(rows.map((x) => x.item))].join(' and ') +
          ' · ' +
          new Date(Math.min(...rows.map((x) => x.at))).toLocaleString() +
          ' · Live update delayed';
      }
    }
  };
  window.fetch = async (input, opts) => {
    const route = view();
    const r = await request(input, opts);
    const url = new URL(r.url || location.href);
    if (
      url.origin === location.origin &&
      url.pathname.startsWith('/api/') &&
      route === view()
    ) {
      const key = url.pathname + url.search;
      if (r.headers.get('x-nba-refresh')) refresh(key);
      if (r.headers.get('x-nba-saved') === '1') {
        const item = url.pathname.startsWith('/api/predictions/')
          ? 'forecast'
          : url.pathname === '/api/league/games'
            ? 'scoreboard'
            : 'archive';
        noticesFor(route).set(key, {
          item,
          at: Date.parse(r.headers.get('x-nba-asof')),
        });
      } else if (r.ok) {
        for (const notices of savedViews.values()) notices.delete(key);
      }
      draw();
    }
    return r;
  };
  let previous = view();
  const observer = new MutationObserver(() => {
    if (previous !== view()) {
      previous = view();
      draw();
    }
  });
  observer.observe(document.documentElement, { subtree: true, childList: true });

  // Opt-in local timing for an isolated browser check. No analytics or transmission.
  if (location.hash === '#verify-load') {
    const selector =
      location.pathname === '/games'
        ? '.games-day'
        : location.pathname === '/predictions'
          ? '.pr-actions'
          : '.home-status.is-ok';
    const check = () => {
      const target = document.querySelector(selector);
      if (target && target.getBoundingClientRect().height > 0) {
        requestAnimationFrame(() => {
          const mark = document.createElement('output');
          mark.style.cssText =
            'position:fixed;right:0;bottom:0;background:black;color:white;font:14px monospace;z-index:2000';
          mark.textContent = 'Ready ' + Math.round(performance.now()) + ' ms';
          document.body.append(mark);
        });
      } else if (performance.now() < 90000) requestAnimationFrame(check);
    };
    requestAnimationFrame(check);
  }
})();

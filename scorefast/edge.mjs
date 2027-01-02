// Cloudflare Worker, no public file access to the state store.
const hex = /^[0-9a-f]{64}$/;
const digest = async (bytes) =>
  Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (x) =>
    x.toString(16).padStart(2, '0'),
  ).join('');
const reply = (body, status = 200) =>
  new Response(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
async function store(req, env, key) {
  const write = req.method === 'PUT';
  const token = write ? env.STATE_WRITE : env.STATE_READ;
  if (
    !token ||
    token.length < 32 ||
    req.headers.get('authorization') !== 'Bearer ' + token
  )
    return reply('', 403);
  if (!['PUT', 'GET'].includes(req.method)) return reply('', 405);
  if (key === 'producer') {
    if (!write)
      return reply(
        (
          await env.DB.prepare('SELECT body FROM objects WHERE id=?')
            .bind('producer')
            .first()
        )?.body ?? '{}',
      );
    const data = await req.arrayBuffer();
    if (data.byteLength > 4096) return reply('', 413);
    const r = await env.DB.prepare(
      'INSERT OR REPLACE INTO objects SELECT ?,? FROM state WHERE id=1 AND head=?',
    )
      .bind('producer', data, req.headers.get('if-match'))
      .run();
    return reply('', r.meta.changes ? 200 : 409);
  }
  if (key === 'head') {
    if (!write)
      return reply(
        (await env.DB.prepare('SELECT head FROM state WHERE id=1').first()).head,
      );
    const prev = req.headers.get('if-match'),
      next = await req.text();
    if (!hex.test(next) || !(prev === 'empty' || hex.test(prev))) return reply('', 400);
    const r = await env.DB.prepare(
      'UPDATE state SET head=? WHERE id=1 AND head=? AND EXISTS (SELECT 1 FROM objects WHERE id=?)',
    )
      .bind(next, prev, next)
      .run();
    return reply('', r.meta.changes ? 200 : 409);
  }
  if (!hex.test(key)) return reply('', 400);
  if (!write) {
    const row = await env.DB.prepare('SELECT body FROM objects WHERE id=?')
      .bind(key)
      .first();
    return row ? reply(row.body) : reply('', 404);
  }
  if (Number(req.headers.get('content-length') ?? Infinity) > 524288)
    return reply('', 413);
  const bytes = await req.arrayBuffer();
  if (bytes.byteLength > 524288 || (await digest(bytes)) !== key) return reply('', 400);
  await env.DB.prepare('INSERT OR IGNORE INTO objects(id,body) VALUES(?,?)')
    .bind(key, bytes)
    .run();
  return reply('');
}
export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname.startsWith('/_state/'))
      return env.DB ? store(req, env, url.pathname.slice(8)) : reply('', 404);
    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
      // The public site holds no key. It asks the Worker that does, over a private binding.
      if (!env.ORIGIN_KEY && env.ORIGIN) return env.ORIGIN.fetch(req);
      if (
        !env.ORIGIN_KEY ||
        env.ORIGIN_KEY.length < 32 ||
        !env.API?.startsWith('https://')
      )
        return reply('', 503);
      if (!['GET', 'HEAD', 'POST'].includes(req.method)) return reply('', 405);
      if (req.method === 'POST' && req.headers.get('Origin') !== url.origin)
        return reply('', 403);
      const target = new URL(env.API);
      target.pathname = url.pathname;
      target.search = url.search;
      const headers = new Headers();
      for (const k of [
        'accept',
        'content-type',
        'origin',
        'if-none-match',
        'if-modified-since',
        'range',
      ]) {
        if (req.headers.has(k)) headers.set(k, req.headers.get(k));
      }
      headers.set('x-origin-key', env.ORIGIN_KEY);
      headers.set('x-nba-client', req.headers.get('cf-connecting-ip') || 'unknown');
      const response = await fetch(target, {
        method: req.method,
        headers,
        body: req.body,
        redirect: 'manual',
        cache: 'no-store',
      });
      const out = new Response(response.body, response);
      // Keep immutable caching only for a portrait version the origin verified.
      if (
        !(
          req.method === 'GET' &&
          /^\/api\/current\/photos\/\d+(?:\/large)?$/.test(url.pathname) &&
          /^\?v=[a-f0-9]{12}$/.test(url.search) &&
          response.status === 200 &&
          response.headers.get('content-type') === 'image/png' &&
          response.headers.get('cache-control')?.includes('immutable')
        )
      ) {
        out.headers.set('Cache-Control', 'private, no-store');
      }
      return out;
    }
    return env.ASSETS.fetch(req);
  },
};

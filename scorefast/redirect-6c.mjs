// Permanent 301 redirect from legacy nba-explorer-6c.lorenzodarioben.workers.dev
// to nba-explorer.lorenzodarioben.workers.dev while preserving PUT /api/_snapshot/*
// so the existing forecast publisher continues updating the shared KV namespace.
const TARGET_ORIGIN = 'https://nba-explorer.lorenzodarioben.workers.dev';
const allowed =
  /^(?:league\/(?:seasons|games)|predictions\/(?:status|(?:context|season|postseason|snapshots|slate)\/[a-f0-9]{20}))$/;

const reply = (status) =>
  new Response(null, { status, headers: { 'cache-control': 'no-store' } });

async function publish(req, env, key) {
  if (
    req.method !== 'PUT' ||
    !env.ORIGIN_KEY ||
    req.headers.get('x-origin-key') !== env.ORIGIN_KEY ||
    !allowed.test(key)
  )
    return reply(404);
  const bytes = await req.arrayBuffer();
  if (!bytes.byteLength || bytes.byteLength > 3000000) return reply(413);
  const data = JSON.parse(new TextDecoder().decode(bytes));
  const rev = key.split('/')[2];
  if (rev && data.snapshot !== rev) return reply(400);
  if (
    key === 'predictions/status' &&
    (!data.available || !/^[a-f0-9]{20}$/.test(data.snapshot))
  )
    return reply(400);
  if (
    (key === 'league/games' && !Array.isArray(data.games)) ||
    (key === 'league/seasons' && !data.seasons?.length)
  )
    return reply(400);
  await env.PUBLIC.put(key, bytes, {
    metadata: { at: Date.now(), rev: data.snapshot ?? null },
    ...(rev ? { expirationTtl: 1209600 } : {}),
  });
  return reply(204);
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname.startsWith('/api/_snapshot/')) {
      return publish(req, env, url.pathname.slice('/api/_snapshot/'.length));
    }
    const dest = TARGET_ORIGIN + url.pathname + url.search;
    return Response.redirect(dest, 301);
  },
};

// The public address still redirects and accepts forecast updates, as before. `Origin` is
// reachable only through a service binding from another Worker on this account, never by URL.
import { WorkerEntrypoint } from 'cloudflare:workers';
import upstream from './edge.mjs';

export { default } from './redirect-6c.mjs';

export class Origin extends WorkerEntrypoint {
  fetch(req) {
    if (!new URL(req.url).pathname.startsWith('/api/'))
      return new Response(null, { status: 404 });
    return upstream.fetch(req, this.env);
  }
}

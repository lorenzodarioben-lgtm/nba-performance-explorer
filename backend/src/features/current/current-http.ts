// Requests for current information. Only fixed addresses on the league's own hosts are allowed;
// each answer is limited in size, checked for its type and asked for conditionally, so an
// unchanged file is not sent again.
export class SourceError extends Error {
  constructor(
    message: string,
    /** The source answered that there is nothing here (yet), which is not a fault. */
    readonly absent = false,
  ) {
    super(message);
    this.name = 'SourceError';
  }
}
const ALLOWED: readonly [string, RegExp][] = [
  ['www.nba.com', /^\/players\/injury-report$/],
  ['ak-static.cms.nba.com', /^\/referee\/injury\/Injury-Report_[\w-]+\.pdf$/],
  ['stats.nba.com', /^\/js\/data\/playermovement\/NBA_Player_Movement\.json$/],
  ['stats.nba.com', /^\/js\/data\/leaders\/00_daily_lineups_\d{8}\.json$/],
  ['stats.nba.com', /^\/stats\/(playerindex|commonteamroster)$/],
  ['cdn.nba.com', /^\/headshots\/nba\/latest\/(260x190|1040x760)\/\d{1,10}\.png$/],
];
const HEADERS: Readonly<Record<string, string>> = {
  'User-Agent':
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/145.0.0.0 Safari/537.36',
  Accept: 'application/json, text/plain, */*',
  'Accept-Language': 'en-US,en;q=0.5',
  Referer: 'https://www.nba.com/',
  Origin: 'https://www.nba.com',
};

export interface SourceAnswer {
  /** Null when the source says nothing changed. */
  body: Buffer | null;
  etag: string | null;
  lastModified: string | null;
}
export interface SourceRequest {
  types: RegExp;
  maxBytes: number;
  etag?: string | null | undefined;
  timeoutMs?: number;
  /** Return false to stop reading: what has arrived so far is the answer. */
  more?: (soFar: string) => boolean;
}
export type SourceFetch = (
  url: string,
  request: SourceRequest,
) => Promise<SourceAnswer>;

export function createSourceFetch(
  fetchImpl: typeof fetch = globalThis.fetch,
): SourceFetch {
  const once = async (url: URL, q: SourceRequest): Promise<SourceAnswer> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), q.timeoutMs ?? 20_000);
    try {
      const response = await fetchImpl(url, {
        headers: { ...HEADERS, ...(q.etag ? { 'If-None-Match': q.etag } : {}) },
        redirect: 'manual',
        signal: controller.signal,
      });
      const etag = response.headers.get('etag');
      const modified = Date.parse(response.headers.get('last-modified') ?? '');
      const lastModified = Number.isFinite(modified)
        ? new Date(modified).toISOString()
        : null;
      if (response.status === 304)
        return { body: null, etag: q.etag ?? etag, lastModified };
      if (response.status === 404 || (response.status >= 300 && response.status < 400))
        throw new SourceError('Not published.', true);
      if (!response.ok)
        throw new SourceError(`Answered with status ${response.status}.`);
      if (!q.types.test(response.headers.get('content-type') ?? ''))
        throw new SourceError('Answered with an unexpected type of file.');
      const chunks: Buffer[] = [];
      let size = 0;
      let text = '';
      const reader = response.body?.getReader();
      if (!reader) throw new SourceError('Answered with nothing.');
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > q.maxBytes) {
          await reader.cancel().catch(() => undefined);
          throw new SourceError('Answered with more than expected.');
        }
        chunks.push(Buffer.from(value));
        if (q.more) {
          text += Buffer.from(value).toString('latin1');
          if (!q.more(text)) {
            await reader.cancel().catch(() => undefined);
            break;
          }
        }
      }
      return { body: Buffer.concat(chunks), etag, lastModified };
    } catch (error) {
      if (error instanceof SourceError) throw error;
      throw new SourceError(
        controller.signal.aborted ? 'Did not answer in time.' : 'Could not be reached.',
      );
    } finally {
      clearTimeout(timer);
    }
  };
  return async (address, q) => {
    const url = new URL(address);
    if (
      url.protocol !== 'https:' ||
      !ALLOWED.some(([host, path]) => url.host === host && path.test(url.pathname))
    )
      throw new SourceError('Blocked a request outside the allowed sources.');
    try {
      return await once(url, q);
    } catch (error) {
      if (error instanceof SourceError && error.absent) throw error;
      // One more try after a short, uneven pause; longer waits are the scheduler's.
      await new Promise((r) => setTimeout(r, 400 + Math.random() * 900));
      return once(url, q);
    }
  };
}

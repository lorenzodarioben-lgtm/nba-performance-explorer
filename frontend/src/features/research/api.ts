import { createApiUrl } from '../../shared/api/createApiUrl';

/** A refused research request, with its status so a page can tell "no such thing" from "try later". */
export class ResearchRequestError extends Error {
  constructor(readonly status: number) {
    super('Research request unavailable.');
    this.name = 'ResearchRequestError';
  }
}

// Parser injected from a shared contract keeps this helper independent of raw source shapes.
export async function fetchResearch<T>(
  path: string,
  signal: AbortSignal,
  parse: (value: unknown) => T,
): Promise<T> {
  const response = await fetch(createApiUrl(path), {
    signal,
    headers: { Accept: 'application/json' },
  });
  if (!response.ok) throw new ResearchRequestError(response.status);
  return parse((await response.json()) as unknown);
}

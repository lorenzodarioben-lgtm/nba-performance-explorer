import { readFile } from 'node:fs/promises';
import {
  DraftResponseSchema,
  DraftSelectionSchema,
  HistoricalAwardsResponseSchema,
} from '@nba-performance-explorer/contracts';
import { z } from 'zod';
import type { HistoricalAwardsProvider } from './history-awards-provider.js';
import type { DraftProvider } from './history-draft-provider.js';
import type { WikiPage } from '../wiki-archive/wiki-client.js';

// Same reviewed files as the Worker. src and dist have identical relative paths.
async function load(name: 'history-awards' | 'history-draft-all'): Promise<unknown> {
  const url = new URL(
    '../../../../scorefast/snapshots/' + name + '.json',
    import.meta.url,
  );
  return JSON.parse(await readFile(url, 'utf8'));
}
function source(data: {
  attribution: { title: string; revision: number };
  provenance: { retrievedAt: string | null };
}): WikiPage {
  if (!data.provenance.retrievedAt) throw Error('Missing archive timestamp');
  return {
    title: data.attribution.title,
    revision: data.attribution.revision,
    retrievedAt: data.provenance.retrievedAt,
    html: '',
    bundled: true,
  };
}
export const bundledAwards: HistoricalAwardsProvider = {
  source: 'wikipedia',
  async getAwards() {
    const data = HistoricalAwardsResponseSchema.parse(await load('history-awards'));
    return { page: source(data), awards: data.awards };
  },
};
// The complete archive precedes pagination. The HTTP response still caps pages at 30.
const fullDraft = DraftResponseSchema.extend({
  selections: z.array(DraftSelectionSchema).length(58),
});
export const bundledDraft: DraftProvider = {
  source: 'wikipedia',
  async getDraft() {
    const data = fullDraft.parse(await load('history-draft-all'));
    const { selections, forfeitures, identityStatus, identityRetrievedAt } = data;
    if (selections.some((row, i) => row.pick !== i + 1))
      throw Error('Draft picks out of order');
    return {
      page: source(data),
      selections,
      forfeitures,
      identityStatus,
      identityRetrievedAt,
    };
  },
};

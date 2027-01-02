import { expect, it } from 'vitest';
import { bundledAwards, bundledDraft } from './bundled-history.js';

it('serves complete, attributed historical data without a network call', async () => {
  const draft = await bundledDraft.getDraft();
  expect(draft.selections.map((p) => p.pick)).toEqual(
    Array.from({ length: 58 }, (_, i) => i + 1),
  );
  expect(draft.forfeitures).toHaveLength(2);
  expect(draft.page).toMatchObject({ revision: 1393072387, bundled: true });
  const awards = await bundledAwards.getAwards();
  expect(
    awards.awards.find((a) => a.category === 'Most Valuable Player')?.recipients[0]
      ?.name,
  ).toBe('Nikola Jokić');
  expect(awards.page).toMatchObject({ revision: 1390855816, bundled: true });
});

import { renderHook } from '@testing-library/react';
import { expect, it } from 'vitest';

import indexHtml from '../../index.html?raw';
import { usePageTitle } from './usePageTitle';

it('names the tab after the page and restores the site title on the home page', () => {
  const { rerender } = renderHook(({ title }) => usePageTitle(title), {
    initialProps: { title: 'Standings' as string | undefined },
  });
  expect(document.title).toBe('Standings · NBA Performance Explorer');
  rerender({ title: undefined });
  expect(indexHtml).toContain(`<title>${document.title}</title>`);
});

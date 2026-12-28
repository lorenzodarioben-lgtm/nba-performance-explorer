import { act, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';

import { applyChange, useSearchParams } from './useSearchParams';

const p = (s: string) => new URLSearchParams(s);

describe('useSearchParams', () => {
  it('keeps both of two changes made before the page redraws', () => {
    let set!: ReturnType<typeof useSearchParams>[1];
    let shown!: URLSearchParams;
    function Page() {
      [shown, set] = useSearchParams();
      return <output>{shown.toString()}</output>;
    }
    render(
      <MemoryRouter initialEntries={['/lab?type=3PT&result=missed&page=2']}>
        <Page />
      </MemoryRouter>,
    );
    act(() => {
      // Two controls, each working from the address that was last drawn.
      const first = new URLSearchParams(shown);
      first.delete('result');
      first.delete('page');
      const second = new URLSearchParams(shown);
      second.set('game', '1');
      second.delete('page');
      set(first);
      set(second);
    });
    expect(screen.getByRole('status')).toHaveTextContent('type=3PT&game=1');
  });

  it('applies only what changed, repeated keys included', () => {
    expect(applyChange(p('a=1'), p('b=2'), p('a=1')).toString()).toBe('b=2');
    expect(applyChange(p('a=1&b=1'), p('a=2&b=1'), p('a=1&b=5&c=3')).toString()).toBe(
      'b=5&c=3&a=2',
    );
    expect(applyChange(p('m=x'), p('m=x&m=y'), p('m=x&z=1')).toString()).toBe(
      'z=1&m=x&m=y',
    );
  });
});

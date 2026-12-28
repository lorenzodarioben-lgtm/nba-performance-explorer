import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MotionPreferenceProvider } from '../../motion/MotionPreference';
import { LiquidVersus } from './LiquidVersus';

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.removeItem('npe.motion-preference.v1');
});

describe('liquid fallback', () => {
  it('keeps the decorative VS label and static surface on a coarse pointer', () => {
    const context = vi.spyOn(HTMLCanvasElement.prototype, 'getContext');
    const { container } = render(<LiquidVersus />);
    expect(screen.getByText('VS').closest('[aria-hidden]')).toHaveAttribute(
      'aria-hidden',
      'true',
    );
    expect(context).not.toHaveBeenCalled();
    expect(container.querySelector('[data-liquid="ready"]')).toBeNull();
  });
  it('does not initialize a canvas with the in-app reduced-motion setting', () => {
    localStorage.setItem('npe.motion-preference.v1', 'reduced');
    const context = vi.spyOn(HTMLCanvasElement.prototype, 'getContext');
    render(
      <MotionPreferenceProvider>
        <LiquidVersus />
      </MotionPreferenceProvider>,
    );
    expect(context).not.toHaveBeenCalled();
    expect(screen.getByText('VS')).toBeInTheDocument();
  });
  it('retains the circle when canvas is unavailable or throws', () => {
    const media = window.matchMedia('(pointer: fine)');
    vi.spyOn(window, 'matchMedia').mockReturnValue({ ...media, matches: true });
    const context = vi
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockReturnValue(null);
    const { container, unmount } = render(<LiquidVersus />);
    expect(context).toHaveBeenCalled();
    expect(container.querySelector('[data-liquid="ready"]')).toBeNull();
    unmount();
    context.mockImplementation(() => {
      throw new Error('No canvas');
    });
    expect(() => render(<LiquidVersus />)).not.toThrow();
  });
});

describe('liquid timing', () => {
  it('settles in real time when a busy device draws only three frames a second', () => {
    const media = window.matchMedia('(pointer: fine)');
    vi.spyOn(window, 'matchMedia').mockReturnValue({ ...media, matches: true });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
      new Proxy({}, { get: () => () => undefined, set: () => true }) as never,
    );
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(100, 100, 88, 88),
    );
    let seen: IntersectionObserverCallback = () => undefined;
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(callback: IntersectionObserverCallback) {
          seen = callback;
        }
        observe() {}
        disconnect() {}
      },
    );
    let next: FrameRequestCallback | null = null;
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      next = callback;
      return 1;
    });
    const { container } = render(<LiquidVersus />);
    const ball = container.querySelector<HTMLElement>('.homecmp__vs')!;
    seen([{ isIntersecting: true } as IntersectionObserverEntry], {} as never);
    for (let i = 0; i <= 8; i++) {
      const move = new MouseEvent('pointermove', {
        clientX: 49 + i * 24,
        clientY: 144,
      });
      Object.defineProperty(move, 'timeStamp', { value: 1000 + i * 16 });
      window.dispatchEvent(move);
    }
    expect(ball.dataset.active).toBe('true');
    let time = 2000;
    while (ball.dataset.active === 'true' && time < 32_000) {
      const frame = next!;
      time += 333;
      frame(time);
    }
    // Measured at 60 frames a second, the same stroke settles in under two seconds.
    expect(time - 2000).toBeLessThan(3000);
    vi.unstubAllGlobals();
  });
});

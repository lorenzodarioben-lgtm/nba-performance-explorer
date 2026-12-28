import { useCallback, useContext, useLayoutEffect, useRef } from 'react';
import {
  createSearchParams,
  UNSAFE_NavigationContext as NavigationContext,
  useLocation,
  useNavigate,
  useSearchParams as useRouterSearchParams,
  type NavigateOptions,
  type URLSearchParamsInit,
} from 'react-router';

const same = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((v, i) => v === b[i]);

/** What `next` changed relative to `shown`, applied to the address as it is now. */
export function applyChange(
  shown: URLSearchParams,
  next: URLSearchParams,
  now: URLSearchParams,
) {
  if (shown.toString() === now.toString()) return next;
  const out = new URLSearchParams(now);
  for (const key of new Set([...shown.keys(), ...next.keys()])) {
    const values = next.getAll(key);
    if (same(shown.getAll(key), values)) continue;
    out.delete(key);
    for (const v of values) out.append(key, v);
  }
  return out;
}

type Next = URLSearchParamsInit | ((shown: URLSearchParams) => URLSearchParamsInit);

/**
 * The router's useSearchParams, safe for quick changes. A control builds its new address from the
 * one last drawn; when two are changed before the page redraws, the second would silently undo
 * the first. Here only what each control changed is applied, on top of the current address.
 */
export function useSearchParams(): [
  URLSearchParams,
  (next: Next, options?: NavigateOptions) => void,
] {
  const [params] = useRouterSearchParams();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  // The history object itself: its location is already the new one before React redraws.
  const { navigator } = useContext(NavigationContext) as unknown as {
    navigator: { location?: { pathname: string; search: string } };
  };
  const drawn = useRef({ params, pathname });
  useLayoutEffect(() => {
    drawn.current = { params, pathname };
  }, [params, pathname]);
  const set = useCallback(
    (next: Next, options?: NavigateOptions) => {
      const shown = drawn.current;
      const now = navigator.location;
      const wanted = createSearchParams(
        typeof next === 'function' ? next(new URLSearchParams(shown.params)) : next,
      );
      const result =
        now && now.pathname === shown.pathname
          ? applyChange(shown.params, wanted, new URLSearchParams(now.search))
          : wanted;
      navigate(`?${result}`, options);
    },
    [navigate, navigator],
  );
  return [params, set];
}

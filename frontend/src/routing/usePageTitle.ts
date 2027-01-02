import { useEffect } from 'react';

const SITE = 'NBA Performance Explorer';
const HOME = `${SITE}: player research, archives and shot charts`;

/** Names the browser tab after the page, so tabs, history and bookmarks can be told apart. */
export function usePageTitle(title?: string) {
  useEffect(() => {
    document.title = title ? `${title} · ${SITE}` : HOME;
  }, [title]);
}

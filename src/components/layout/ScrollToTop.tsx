import { useLayoutEffect, useRef } from 'react';
import { useLocation, useNavigationType } from 'react-router-dom';

/**
 * Each new page starts at its top. Without this the browser keeps the scroll position of the page
 * before, so a form could open half way down.
 *
 *  - Links with a #section (e.g. /#claims) are left to the page, which scrolls to the section.
 *  - Back and Forward (POP) are left alone, so the browser can put people back where they were.
 *  - Changing only the query string (?tab=...) on the same page does not jump.
 */
export function ScrollToTop() {
  const { pathname, hash } = useLocation();
  const navigationType = useNavigationType();
  const first = useRef(true);

  useLayoutEffect(() => {
    if (first.current) { first.current = false; return; }
    if (hash) return;
    if (navigationType === 'POP') return;
    window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
  }, [pathname, hash, navigationType]);

  return null;
}

export default ScrollToTop;

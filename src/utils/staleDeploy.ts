/**
 * After a new release, a browser still showing the previous page asks for code files that the
 * release replaced, and the screen fails with "Failed to fetch dynamically imported module".
 * Reloading picks up the new release. We reload once per page address; if it still fails the
 * normal error screen shows, so a real fault never turns into a reload loop.
 */
const STALE_PATTERNS = [
  /Failed to fetch dynamically imported module/i,
  /Importing a module script failed/i,
  /error loading dynamically imported module/i,
  /Unable to preload CSS/i,
  /ChunkLoadError/i,
];

export const isStaleDeployError = (error: unknown): boolean => {
  const message = error instanceof Error ? `${error.name} ${error.message}` : String(error ?? '');
  return STALE_PATTERNS.some(p => p.test(message));
};

const KEY = 'nem-stale-deploy-reload';

/** Reloads the page once for this address. Returns false if it already did, so the caller shows the error. */
export function reloadForNewRelease(): boolean {
  try {
    const here = window.location.pathname + window.location.search;
    if (window.sessionStorage.getItem(KEY) === here) return false;
    window.sessionStorage.setItem(KEY, here);
  } catch {
    // Storage blocked: still reload once; the browser's own cache rules then fetch the new page.
  }
  window.location.reload();
  return true;
}

/** Call once at start-up: Vite reports a failed code-file load as 'vite:preloadError'. */
export function watchForNewRelease(): void {
  window.addEventListener('vite:preloadError', (event) => {
    if (reloadForNewRelease()) event.preventDefault();
  });
  // A page that loaded fine clears the marker, so a later release can reload again.
  window.setTimeout(() => {
    try { window.sessionStorage.removeItem(KEY); } catch { /* ignore */ }
  }, 10000);
}

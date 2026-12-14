import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { isStaleDeployError, reloadForNewRelease } from '@/utils/staleDeploy';

describe('after a new release, an old page reloads instead of breaking', () => {
  afterEach(() => { sessionStorage.clear(); vi.restoreAllMocks(); });

  it('recognises the browser errors for missing code files', () => {
    expect(isStaleDeployError(new TypeError('Failed to fetch dynamically imported module: https://nemforms.com/assets/FormCmsList-abc.js'))).toBe(true);
    expect(isStaleDeployError(new TypeError('Importing a module script failed.'))).toBe(true);
    expect(isStaleDeployError(new TypeError("Cannot read properties of undefined (reading 'map')"))).toBe(false);
  });

  it('reloads once per page, then lets the error screen show', () => {
    const reload = vi.fn();
    vi.spyOn(window, 'location', 'get').mockReturnValue({ ...window.location, pathname: '/admin', search: '', reload } as Location);
    expect(reloadForNewRelease()).toBe(true);
    expect(reloadForNewRelease()).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('pages are re-checked on every visit; hashed code files are cached for good', () => {
    const hosting = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../firebase.json'), 'utf8')).hosting;
    const rule = (src: string) => hosting.headers.find((h: { source: string }) => h.source === src)?.headers[0].value;
    expect(rule('/assets/**')).toBe('public, max-age=31536000, immutable');
    expect(rule('**/!(*.@(js|css|map|png|jpg|jpeg|webp|avif|gif|svg|ico|woff|woff2|ttf|pdf|txt))')).toBe('no-cache');
  });
});

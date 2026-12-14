import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { BRAND, BRAND_VARS } from '@/theme/brand';

const root = path.resolve(__dirname, '..');
const css = fs.readFileSync(path.join(root, 'index.css'), 'utf8').split('.dark {')[0];

/** The same rounding src/index.css was written with: "H S% L%". */
function toHsl(hex: string): string {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
  let h = 0, s = 0;
  if (d) {
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    h = max === r ? ((g - b) / d + (g < b ? 6 : 0)) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h /= 6;
  }
  return `${Math.round(h * 360) % 360} ${Math.round(s * 100)}% ${Math.round(l * 100)}%`;
}

function walk(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === '__tests__' ? [] : walk(p);
    return /\.(tsx?|css)$/.test(e.name) ? [p] : [];
  });
}

describe('one brand palette for the whole app', () => {
  it('src/index.css and src/theme/brand.ts list the same colours', () => {
    for (const [name, cssVar] of Object.entries(BRAND_VARS)) {
      const m = css.match(new RegExp(`\\n\\s*${cssVar}:\\s*([^;]+);`));
      expect(m, `${cssVar} is missing from src/index.css`).not.toBeNull();
      expect(m![1].trim(), `${cssVar} (${name})`).toBe(toHsl(BRAND[name as keyof typeof BRAND]));
    }
    expect(BRAND.primary).toBe('#822627');
  });

  it('no screen types a colour code directly; they use the named colours', () => {
    const allowed = new Set([path.join(root, 'index.css'), path.join(root, 'theme', 'brand.ts')]);
    const offenders: string[] = [];
    for (const file of walk(root)) {
      if (allowed.has(file)) continue;
      fs.readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
        const code = line.trim();
        if (code.startsWith('//') || code.startsWith('*') || code.startsWith('/*')) return;
        if (/#[0-9a-fA-F]{6}(?![0-9a-zA-Z])|#[0-9a-fA-F]{3}(?![0-9a-zA-Z])/.test(line.replace(/&#\d+;|#(?![0-9a-fA-F]{6}(?![\w-])|[0-9a-fA-F]{3}(?![\w-]))[a-zA-Z][\w-]*/g, ''))) {
          offenders.push(`${path.relative(root, file)}:${i + 1}`);
        }
      });
    }
    expect(offenders).toEqual([]);
  });

  it('no screen uses Tailwind or MUI stock colours (red-600, gray-500, grey.300 ...) instead of the palette', () => {
    const stock = /\b(?:bg|text|border|ring|from|to|via|fill|stroke|divide|outline|accent|decoration|placeholder)-(?:red|rose|pink|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|slate|gray|zinc|neutral|stone)-\d{2,3}\b|'grey\.\d+'/;
    const offenders = walk(root).filter(f => /\.tsx?$/.test(f)).flatMap(file =>
      fs.readFileSync(file, 'utf8').split('\n').flatMap((line, i) => (stock.test(line) ? [`${path.relative(root, file)}:${i + 1}`] : [])));
    expect(offenders).toEqual([]);
  });

  it('the emails the server sends use the same colours', () => {
    const layout = fs.readFileSync(path.resolve(root, '../apps/backend/server-utils/emailLayout.cjs'), 'utf8');
    const value = (key: string) => layout.match(new RegExp(`\\b${key}: '(#[0-9a-f]{6})'`))?.[1];
    expect(value('ink')).toBe(BRAND.foreground);
    expect(value('body')).toBe(BRAND.inkSoft);
    expect(value('muted')).toBe(BRAND.mutedForeground);
    expect(value('page')).toBe(BRAND.background);
    expect(value('card')).toBe(BRAND.white);
    expect(value('rule')).toBe(BRAND.border);
    expect(value('accent')).toBe(BRAND.primary);
    expect(value('warn')).toBe(BRAND.brandYellow);
  });
});

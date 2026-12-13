import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import fs from 'node:fs';
import path from 'node:path';
import { FieldControl } from '../react';
import type { FormRevision } from '..';

const dir = path.resolve(__dirname, '../seed');
const seeds = fs.readdirSync(dir).filter(f => f.endsWith('.json') && f !== 'index.json')
  .map(f => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) as FormRevision);

describe('every migrated field renders', () => {
  it('has all 37 seeds', () => expect(seeds).toHaveLength(37));
  for (const rev of seeds) {
    it(rev.formId, () => {
      for (const s of rev.schema.sections) for (const f of s.fields) {
        const sample = f.type === 'repeater' || f.type === 'table' ? [{}] : undefined;
        const { unmount, container } = render(<FieldControl field={f} value={sample} onChange={() => {}} answers={{}} />);
        expect(container.querySelector(`[data-field="${f.key}"]`), `${rev.formId}/${f.key}`).not.toBeNull();
        unmount();
      }
    });
  }
});

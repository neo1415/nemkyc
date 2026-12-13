import { describe, expect, it } from 'vitest';
import { hasEnginePage, parseEngineForms, publishReach } from '@/config/formEngineForms';
import { REACH_COPY } from '../publishReachCopy';

describe('what publishing in the Form CMS does for customers', () => {
  it('the five Smart claims go live; other forms are not on the engine', () => {
    const all = parseEngineForms(undefined);
    expect(publishReach('smart-students-protection-claim', all)).toBe('live');
    expect(publishReach('motor-claim', all)).toBe('not-on-engine');
    expect(publishReach('individual-kyc', parseEngineForms('individual-kyc'))).toBe('not-on-engine');
    expect(publishReach('smart-students-protection-claim', parseEngineForms(''))).toBe('switched-off');
    expect(hasEnginePage('smart-artisan-protection-claim')).toBe(true);
  });

  it('the editor says plainly when publishing won’t change the customer page', () => {
    expect(REACH_COPY['not-on-engine'].banner).toBe('This form isn’t on the form engine yet, so publishing won’t change the customer page.');
    expect(REACH_COPY['not-on-engine'].publishLabel).toMatch(/customers won’t see it/);
    expect(REACH_COPY.live.published(4)).toMatch(/^Published as v4\. New visitors see it now/);
    for (const copy of Object.values(REACH_COPY)) expect(copy.logic).not.toMatch(/One schema drives/);
  });
});

import { describe, expect, it } from 'vitest';
import { pageFromParam, reportProblemPath, statusChangeText, ticketsSummary, validateReport, whenInSentence, whenText } from '../supportTickets';

describe('validateReport', () => {
  it('accepts a short description and a real email', () => {
    expect(validateReport({ description: 'The form would not send.', email: ' ada@example.com ' })).toEqual({});
  });

  it('asks for what went wrong and for an email we can reply to', () => {
    expect(validateReport({ description: '  help ', email: 'ada@' })).toEqual({
      description: 'Tell us what went wrong, in a sentence or two.',
      email: 'Enter an email address we can reply to.',
    });
    expect(validateReport({ description: 'x'.repeat(4001), email: 'ada@example.com' }).description).toBe('Please keep this under 4,000 characters.');
    expect(validateReport({ description: 'Long enough to send', email: 'a@b.com, c@d.com' }).email).toBeDefined();
  });
});

describe('the page a report is about', () => {
  it('keeps a path on this site', () => {
    expect(pageFromParam('/claims/motor')).toBe('/claims/motor');
    expect(reportProblemPath('/claims/motor?step=2')).toBe('/support?from=%2Fclaims%2Fmotor%3Fstep%3D2');
  });

  it('drops anything that is not a path on this site, and the report form itself', () => {
    for (const bad of ['https://evil.example/x', '//evil.example', 'javascript:alert(1)', '', null, undefined, '/support', '/support?from=/x']) {
      expect(pageFromParam(bad)).toBe('');
    }
    expect(reportProblemPath('https://evil.example')).toBe('/support');
    expect(reportProblemPath()).toBe('/support');
  });

  it('shortens a very long path', () => {
    expect(pageFromParam(`/${'x'.repeat(500)}`)).toHaveLength(200);
  });
});

describe('ticketsSummary', () => {
  it('counts what is waiting', () => {
    expect(ticketsSummary({ open: 2, in_progress: 1, resolved: 9 })).toBe('2 open · 1 in progress');
    expect(ticketsSummary({ open: 0, in_progress: 3 })).toBe('3 in progress');
  });

  it('says so when nothing is waiting, and nothing when there are no tickets', () => {
    expect(ticketsSummary({ open: 0, in_progress: 0, resolved: 4 })).toBe('Nothing is waiting. Every ticket is resolved.');
    expect(ticketsSummary({})).toBe('');
  });
});

describe('statusChangeText', () => {
  it('describes each change in plain words', () => {
    expect(statusChangeText('resolved')).toBe('Marked as resolved');
    expect(statusChangeText('in_progress')).toBe('Marked as in progress');
    expect(statusChangeText('open')).toBe('Reopened');
  });
});

describe('whenText', () => {
  const now = new Date(2026, 11, 8, 15, 0);
  const at = (y: number, m: number, d: number, h = 9, min = 5) => new Date(y, m, d, h, min).toISOString();

  it('uses today, yesterday, then the date', () => {
    expect(whenText(at(2026, 11, 8, 14, 5), now)).toBe('Today 14:05');
    expect(whenText(at(2026, 11, 7, 23, 59), now)).toBe('Yesterday 23:59');
    expect(whenText(at(2026, 11, 3), now)).toBe('3 Dec 09:05');
    expect(whenText(at(2025, 11, 3), now)).toBe('3 Dec 2025');
  });

  it('starts with a small letter in the middle of a sentence', () => {
    expect(whenInSentence(at(2026, 11, 8, 14, 5), now)).toBe('today 14:05');
    expect(whenInSentence(at(2026, 11, 7, 8, 0), now)).toBe('yesterday 08:00');
    expect(whenInSentence(at(2026, 11, 3), now)).toBe('3 Dec 09:05');
  });

  it('is empty for a missing or unreadable date', () => {
    expect(whenText(null, now)).toBe('');
    expect(whenText('not a date', now)).toBe('');
  });
});

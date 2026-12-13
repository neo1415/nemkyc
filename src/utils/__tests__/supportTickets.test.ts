import { describe, expect, it } from 'vitest';
import {
  EMPTY_FILTERS, filterTickets, historyText, loadSupportView, pageFromParam, pickAttachments, reportProblemPath, saveSupportView,
  statusChangeText, ticketsSummary, validateReport, whenInSentence, whenText,
  type TicketCategory, type TicketStatus,
} from '../supportTickets';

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
    expect(ticketsSummary({ open: 2, in_progress: 1, resolved: 9 })).toBe('2 new · 1 in progress');
    expect(ticketsSummary({ open: 1, waiting: 2 })).toBe('1 new · 2 waiting on customer');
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
    expect(statusChangeText('waiting')).toBe('Waiting for an answer from the customer');
    expect(statusChangeText('open')).toBe('Reopened');
  });
});

describe('validateReport and the category', () => {
  it('asks for a category when the form has one', () => {
    expect(validateReport({ description: 'The form would not send.', email: 'a@b.com', category: '' }).category).toBe('Choose what your message is about.');
    expect(validateReport({ description: 'The form would not send.', email: 'a@b.com', category: 'account' })).toEqual({});
  });
});

describe('historyText', () => {
  it('says who did what in plain words', () => {
    const base = { at: null, by: 'Ifeoma Chukwu', byRole: 'staff' as const };
    expect(historyText({ ...base, type: 'created', by: 'Kemi', byRole: 'guest', files: 2 })).toBe('Kemi reported the problem with 2 files (not signed in)');
    expect(historyText({ ...base, type: 'status', from: 'open', to: 'in_progress' })).toBe('Ifeoma Chukwu moved it from New to In progress');
    expect(historyText({ ...base, type: 'status', from: 'in_progress', to: 'waiting' })).toBe('Ifeoma Chukwu moved it from In progress to Waiting on customer');
    expect(historyText({ ...base, type: 'status', from: 'in_progress', to: 'resolved' })).toBe('Ifeoma Chukwu resolved it');
    expect(historyText({ ...base, type: 'status', to: 'open' })).toBe('Ifeoma Chukwu moved it to New');
    expect(historyText({ ...base, type: 'assigned', assignee: 'Tunde' })).toBe('Ifeoma Chukwu assigned it to Tunde');
    expect(historyText({ ...base, type: 'unassigned' })).toBe('Ifeoma Chukwu removed the assignment');
    expect(historyText({ ...base, type: 'staff_reply', files: 1 })).toBe('Ifeoma Chukwu replied to the customer with 1 file');
    expect(historyText({ ...base, type: 'customer_reply', by: 'Kemi', byRole: 'customer' })).toBe('Kemi replied');
  });
});

describe('pickAttachments', () => {
  const f = (name: string, type: string, size = 1000) => new File([new Uint8Array(size)], name, { type });
  it('keeps screenshots and PDFs up to five, and says why others were left out', () => {
    const picked = pickAttachments([], [f('a.png', 'image/png'), f('b.pdf', 'application/pdf'), f('c.exe', 'application/x-msdownload'), f('d.jpg', 'image/jpeg', 0)]);
    expect(picked.files.map((x) => x.name)).toEqual(['a.png', 'b.pdf']);
    expect(picked.error).toBe('c.exe is not a screenshot or PDF. d.jpg is empty.');
    const full = pickAttachments(picked.files, [f('1.png', 'image/png'), f('2.png', 'image/png'), f('3.png', 'image/png'), f('4.png', 'image/png')]);
    expect(full.files).toHaveLength(5);
    expect(full.error).toBe('You can attach up to 5 files.');
    expect(pickAttachments([], [f('big.png', 'image/png', 10 * 1024 * 1024 + 1)]).error).toBe('big.png is larger than 10 MB.');
  });
});

describe('filterTickets', () => {
  const t = (ref: string, status: TicketStatus, category: TicketCategory, createdAt: string, extra: Partial<{ name: string; email: string; summary: string; description: string }> = {}) => ({
    ref, status, category, createdAt, name: 'Ada Okafor', email: 'ada@example.com', summary: 'Form would not send', description: '', ...extra,
  });
  const list = [
    t('NEM-T-1001', 'open', 'technical', new Date(2026, 11, 1, 9).toISOString(), { description: 'The motor claim form froze on step 3' }),
    t('NEM-T-1002', 'resolved', 'account', new Date(2026, 11, 5, 23, 30).toISOString(), { name: 'Kemi Bankole', email: 'kemi@example.com', summary: 'Cannot sign in' }),
    t('NEM-T-1003', 'waiting', 'inquiry', new Date(2026, 11, 10, 8).toISOString()),
  ];
  const refs = (filters: Partial<typeof EMPTY_FILTERS>, options?: { ignoreStatus?: boolean }) => filterTickets(list, { ...EMPTY_FILTERS, ...filters }, options).map((x) => x.ref);

  it('filters by category, status and "not resolved"', () => {
    expect(refs({ category: 'account' })).toEqual(['NEM-T-1002']);
    expect(refs({ status: 'waiting' })).toEqual(['NEM-T-1003']);
    expect(refs({ status: 'unresolved' })).toEqual(['NEM-T-1001', 'NEM-T-1003']);
    expect(refs({ status: 'waiting' }, { ignoreStatus: true })).toHaveLength(3);
  });

  it('searches the reference, name, email and the full text, every word', () => {
    expect(refs({ search: '1003' })).toEqual(['NEM-T-1003']);
    expect(refs({ search: 'KEMI' })).toEqual(['NEM-T-1002']);
    expect(refs({ search: 'kemi@example' })).toEqual(['NEM-T-1002']);
    expect(refs({ search: 'froze step' })).toEqual(['NEM-T-1001']);
    expect(refs({ search: 'froze kemi' })).toEqual([]);
  });

  it('filters by the day sent, both ends included', () => {
    expect(refs({ from: '2026-12-05', to: '2026-12-05' })).toEqual(['NEM-T-1002']);
    expect(refs({ from: '2026-12-02' })).toEqual(['NEM-T-1002', 'NEM-T-1003']);
    expect(refs({ to: '2026-12-01' })).toEqual(['NEM-T-1001']);
  });
});

describe('the remembered view', () => {
  it('is kept per member of staff and starts as the list', () => {
    window.localStorage.clear();
    expect(loadSupportView('u1')).toBe('list');
    saveSupportView('u1', 'board');
    expect(loadSupportView('u1')).toBe('board');
    expect(loadSupportView('u2')).toBe('list');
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

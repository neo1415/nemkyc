'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const ev = require('../claimEvidence.cjs');

const pad = (head) => Buffer.concat([Buffer.from(head), Buffer.alloc(64)]);
const ftyp = (brand) => pad(Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftyp' + brand)]));

test('the first bytes decide the type of a photo or video', () => {
  assert.equal(ev.detectEvidenceType(pad([0xff, 0xd8, 0xff, 0xe0])), 'image/jpeg');
  assert.equal(ev.detectEvidenceType(pad([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), 'image/png');
  assert.equal(ev.detectEvidenceType(pad(Buffer.concat([Buffer.from('RIFF'), Buffer.from([1, 2, 3, 4]), Buffer.from('WEBPVP8 ')]))), 'image/webp');
  assert.equal(ev.detectEvidenceType(ftyp('heic')), 'image/heic');
  assert.equal(ev.detectEvidenceType(ftyp('mif1')), 'image/heic');
  assert.equal(ev.detectEvidenceType(ftyp('isom')), 'video/mp4');
  assert.equal(ev.detectEvidenceType(ftyp('qt  ')), 'video/quicktime');
  assert.equal(ev.detectEvidenceType(pad(Buffer.concat([Buffer.from([0, 0, 0, 8]), Buffer.from('wide')]))), 'video/quicktime');
  assert.equal(ev.detectEvidenceType(pad(Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x82, 0x84]), Buffer.from('webm')]))), 'video/webm');
});

test('anything else is refused: PDFs, scripts, Matroska, AVIF, GIF, tiny files', () => {
  assert.equal(ev.detectEvidenceType(pad('%PDF-1.7')), null);
  assert.equal(ev.detectEvidenceType(pad('<script>alert(1)</script>')), null);
  assert.equal(ev.detectEvidenceType(pad(Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.from('matroska')]))), null);
  assert.equal(ev.detectEvidenceType(ftyp('avif')), null);
  assert.equal(ev.detectEvidenceType(pad('GIF89a')), null);
  assert.equal(ev.detectEvidenceType(Buffer.from([0xff, 0xd8])), null);
});

test('the browser type must agree with the bytes, unless the browser did not know', () => {
  const jpeg = pad([0xff, 0xd8, 0xff, 0xe0]);
  assert.equal(ev.verifiedEvidenceType(jpeg, 'image/jpeg'), 'image/jpeg');
  assert.equal(ev.verifiedEvidenceType(jpeg, 'image/jpg'), 'image/jpeg');
  assert.equal(ev.verifiedEvidenceType(jpeg, 'video/mp4'), null);
  assert.equal(ev.verifiedEvidenceType(ftyp('heic'), ''), 'image/heic');
  assert.equal(ev.verifiedEvidenceType(ftyp('heic'), 'image/heif'), 'image/heic');
  assert.equal(ev.verifiedEvidenceType(ftyp('isom'), 'video/quicktime'), 'video/mp4');
  assert.equal(ev.verifiedEvidenceType(ftyp('qt  '), 'application/octet-stream'), 'video/quicktime');
  assert.equal(ev.verifiedEvidenceType(pad('%PDF-1.7'), 'image/png'), null);
  assert.equal(ev.declaredEvidenceTypeAllowed('application/pdf'), false);
  assert.equal(ev.declaredEvidenceTypeAllowed('text/html'), false);
  assert.equal(ev.declaredEvidenceTypeAllowed('video/quicktime'), true);
});

test('only our own evidence folder is accepted as a reference', () => {
  const ok = 'gs://bucket-a/claim-evidence/123e4567-e89b-12d3-a456-426614174000/1700_photo.jpg';
  assert.equal(ev.evidenceObjectName(ok, 'bucket-a'), 'claim-evidence/123e4567-e89b-12d3-a456-426614174000/1700_photo.jpg');
  assert.equal(ev.evidenceObjectName(ok, 'bucket-b'), null);
  assert.equal(ev.evidenceObjectName('gs://bucket-a/motor-claims/x/y.jpg', 'bucket-a'), null);
  assert.equal(ev.evidenceObjectName('gs://bucket-a/claim-evidence/123e4567-e89b-12d3-a456-426614174000/../../secret', 'bucket-a'), null);
  assert.equal(ev.evidenceObjectName('https://evil.example/x.jpg', 'bucket-a'), null);
  assert.equal(ev.safeEvidenceName('../../My photo (1).HEIC'), '.._.._My_photo_1_.HEIC');
});

const fakeBucket = (objects) => ({
  name: 'bucket-a',
  file: (name) => ({
    exists: async () => [Boolean(objects[name])],
    getMetadata: async () => [objects[name]],
  }),
});
const ref = (n) => ({ url: `gs://bucket-a/claim-evidence/123e4567-e89b-12d3-a456-42661417400${n}/1700_f${n}.jpg`, name: `f${n}.jpg` });
const obj = (n) => `claim-evidence/123e4567-e89b-12d3-a456-42661417400${n}/1700_f${n}.jpg`;

test('the stored list takes type and size from storage, not from the browser', async () => {
  const bucket = fakeBucket({ [obj(1)]: { contentType: 'image/jpeg', size: '2048' } });
  const [item] = await ev.resolveEvidenceList([{ ...ref(1), contentType: 'video/mp4', size: 1 }], { bucket, max: 10, addedBy: 'customer', now: new Date('2026-12-01T10:00:00Z') });
  assert.match(item.key, /^ev-[0-9a-f]{8}$/);
  assert.deepEqual({ ...item, key: 'k' }, { key: 'k', name: 'f1.jpg', contentType: 'image/jpeg', size: 2048, url: ref(1).url, addedAt: '2026-12-01T10:00:00.000Z', addedBy: 'customer' });
});

test('too many, missing, oversized or wrongly typed objects are refused with a plain message', async () => {
  const bucket = fakeBucket({
    [obj(1)]: { contentType: 'image/jpeg', size: '10' },
    [obj(2)]: { contentType: 'application/pdf', size: '10' },
    [obj(3)]: { contentType: 'video/mp4', size: String(51 * 1024 * 1024) },
  });
  const base = { bucket, addedBy: 'customer' };
  await assert.rejects(ev.resolveEvidenceList([ref(1), ref(1)], { ...base, max: 1 }), /room for 1 more photo or video/);
  await assert.rejects(ev.resolveEvidenceList([ref(2)], { ...base, max: 10 }), /not accepted/);
  await assert.rejects(ev.resolveEvidenceList([ref(3)], { ...base, max: 10 }), /not accepted/);
  await assert.rejects(ev.resolveEvidenceList([ref(4)], { ...base, max: 10 }), /could not be found/);
  await assert.rejects(ev.resolveEvidenceList('nope', { ...base, max: 10 }), /could not be read/);
  await assert.rejects(ev.resolveEvidenceList([{ url: 'gs://bucket-a/motor-claims/a/b.jpg' }], { ...base, max: 10 }), /not uploaded here/);
  assert.deepEqual(await ev.resolveEvidenceList(undefined, { ...base, max: 10 }), []);
  // The same file twice, or one already on the claim, is kept once.
  assert.equal((await ev.resolveEvidenceList([ref(1), ref(1)], { ...base, max: 10 })).length, 1);
  assert.equal((await ev.resolveEvidenceList([ref(1)], { ...base, max: 10, existingUrls: new Set([ref(1).url]) })).length, 0);
});

'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { detectFileType, verifiedFileType } = require('../fileSignature.cjs');

const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]);
const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
const pdf = Buffer.concat([Buffer.from('\n\n'), Buffer.from('%PDF-1.7\n')]);
const docx = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0]);
const doc = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
const html = Buffer.from('<html><script>alert(1)</script></html>');

test('recognises each allowed type by its first bytes', () => {
  assert.equal(detectFileType(jpeg), 'image/jpeg');
  assert.equal(detectFileType(png), 'image/png');
  assert.equal(detectFileType(Buffer.from('GIF89a....')), 'image/gif');
  assert.equal(detectFileType(pdf), 'application/pdf');
  assert.equal(detectFileType(doc), 'application/msword');
  assert.equal(detectFileType(docx), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
});

test('anything else is unknown', () => {
  assert.equal(detectFileType(html), null);
  assert.equal(detectFileType(Buffer.from('ab')), null);
  assert.equal(detectFileType('not a buffer'), null);
});

test('the declared type must match the bytes', () => {
  assert.equal(verifiedFileType(jpeg, 'image/jpeg'), 'image/jpeg');
  assert.equal(verifiedFileType(jpeg, 'image/jpg'), 'image/jpeg');
  assert.equal(verifiedFileType(jpeg, 'IMAGE/JPEG'), 'image/jpeg');
  assert.equal(verifiedFileType(html, 'image/png'), null);
  assert.equal(verifiedFileType(png, 'application/pdf'), null);
  assert.equal(verifiedFileType(pdf, undefined), null);
});

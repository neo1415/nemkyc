const test = require('node:test');
const assert = require('node:assert');
const { createIpLocator, isPrivateAddress } = require('../ipLocation.cjs');

test('looks each address up once a day (P-02)', async () => {
  let calls = 0;
  let t = 0;
  const locate = createIpLocator({ enabled: true, lookup: async () => { calls++; return 'Lagos, Nigeria'; }, now: () => t });
  assert.strictEqual(await locate('102.89.1.1'), 'Lagos, Nigeria');
  assert.strictEqual(await locate('102.89.1.1'), 'Lagos, Nigeria');
  assert.strictEqual(calls, 1);
  t += 25 * 60 * 60 * 1000;
  await locate('102.89.1.1');
  assert.strictEqual(calls, 2);
});

test('never sends private or local addresses out', async () => {
  let calls = 0;
  const locate = createIpLocator({ enabled: true, lookup: async () => { calls++; return 'X'; } });
  for (const ip of ['127.0.0.1', '10.1.2.3', '192.168.0.4', '172.20.1.1', '::1', 'fe80::1', '0.0.0.0', '', undefined]) {
    assert.strictEqual(await locate(ip), 'Local/Unknown');
  }
  assert.strictEqual(calls, 0);
  assert.strictEqual(isPrivateAddress('172.32.0.1'), false);
});

test('does nothing when turned off, and a failed lookup is Unknown', async () => {
  const off = createIpLocator({ enabled: false, lookup: async () => 'X' });
  assert.strictEqual(await off('102.89.1.1'), 'Local/Unknown');
  const failing = createIpLocator({ enabled: true, lookup: async () => { throw new Error('down'); } });
  const warn = console.warn; console.warn = () => {};
  assert.strictEqual(await failing('102.89.1.2'), 'Unknown');
  console.warn = warn;
});

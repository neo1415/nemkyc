'use strict';
// Audit S-25: a server error must not send the internal error text to the browser.
// Scans every 5xx JSON body in the route files for `err.message` / `.stack`.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
function files(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const p = path.join(dir, d.name);
    if (d.isDirectory()) return d.name === '__tests__' ? [] : files(p);
    return p.endsWith('.cjs') ? [p] : [];
  });
}

function fiveHundredBodies(source) {
  const bodies = [];
  const re = /status\((5\d\d)\)\.json\(\{/g;
  let m;
  while ((m = re.exec(source))) {
    let depth = 1;
    let i = re.lastIndex;
    while (depth && i < source.length) {
      if (source[i] === '{') depth++;
      else if (source[i] === '}') depth--;
      i++;
    }
    bodies.push({ line: source.slice(0, m.index).split('\n').length, body: source.slice(re.lastIndex, i - 1) });
  }
  return bodies;
}

test('no 5xx response body carries an internal error message or stack', () => {
  const targets = [...files(path.join(ROOT, 'src')), ...files(path.join(ROOT, 'server-utils')), path.join(ROOT, 'server.js')];
  const leaks = [];
  for (const file of targets) {
    for (const { line, body } of fiveHundredBodies(fs.readFileSync(file, 'utf8'))) {
      // A development-only detail is allowed.
      const lines = body.split('\n').filter((l) => !/NODE_ENV/.test(l));
      if (lines.some((l) => /\b(error|err|e)\.(message|stack)\b/.test(l))) leaks.push(`${path.relative(ROOT, file)}:${line}`);
    }
  }
  assert.deepStrictEqual(leaks, []);
});

test('the scanner finds a leak when there is one', () => {
  const found = fiveHundredBodies("res.status(500).json({ error: 'x', details: error.message });");
  assert.equal(found.length, 1);
  assert.match(found[0].body, /error\.message/);
});

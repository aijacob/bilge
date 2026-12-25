// Odd files, such as one with a hundred thousand blank lines, used to keep bilge busy for a minute or more.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../cli/bilge.js', import.meta.url));
const long = {
  'a file of blank lines': 'exec' + '\n'.repeat(120_000),
};

for (const [name, text] of Object.entries(long)) {
  test(`${name} is checked quickly`, () => {
    const dir = mkdtempSync(join(tmpdir(), 'bilge-slow-'));
    try {
      for (const file of ['a.js', 'a.ts', 'b.js']) writeFileSync(join(dir, file), text);
      writeFileSync(join(dir, 'package.json'), '{"name":"x","version":"1.0.0","dependencies":{"left-pad":"1.0.0"}}');
      writeFileSync(join(dir, 'bun.lock'), text);
      const r = spawnSync(process.execPath, [cli, 'report', '.'], { cwd: dir, encoding: 'utf8', timeout: 30_000 });
      assert.equal(r.error, undefined, `stopped after 30 seconds: ${name}`);
      assert.equal(r.signal, null);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
}

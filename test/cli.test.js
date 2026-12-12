import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { runCli, makeProject, pkg, stageFixture } from './helpers.js';

const clean = () =>
  makeProject({
    'package.json': pkg({ main: 'index.js' }),
    'index.js': "import { a } from './a.js';\nexport default a;\n",
    'a.js': 'export const a = 1;\n',
  });

test('--help and --version', () => {
  const dir = clean();
  const h = runCli(['--help'], dir);
  assert.equal(h.code, 0);
  assert.match(h.stdout, /bilge prune/);
  const v = runCli(['--version'], dir);
  assert.equal(v.code, 0);
  assert.match(v.stdout.trim(), /^\d+\.\d+\.\d+$/);
});

test('exit 0 when clean, 1 with findings, 2 on tool errors', () => {
  assert.equal(runCli([], clean()).code, 0);
  const dirty = makeProject({ 'package.json': pkg({ main: 'index.js', dependencies: { 'left-pad': '1.3.0' } }), 'index.js': 'export default 1;\n' });
  const r = runCli([], dirty);
  assert.equal(r.code, 1);
  assert.match(r.stdout, /left-pad/);
  assert.equal(runCli(['--fail-on', 'none'], dirty).code, 0);
  assert.equal(runCli(['--nope'], dirty).code, 2);
  assert.equal(runCli(['--fail-on', 'loud'], dirty).code, 2);
  assert.equal(runCli([], makeProject({ 'readme.md': 'x' })).code, 2, 'no package.json');
  assert.equal(runCli(['launch'], dirty).code, 2, 'unknown command');
  assert.equal(runCli(['--json', '--md'], dirty).code, 2, 'two formats');
});

test('--json, --md, --sarif and --output', () => {
  const dir = makeProject({ 'package.json': pkg({ main: 'index.js' }), 'index.js': 'export default 1;\n', 'dead.js': 'export const x = 1;\n' });
  const j = runCli(['--json'], dir);
  assert.equal(JSON.parse(j.stdout).findings[0].rule, 'unused-file');
  assert.match(runCli(['--md'], dir).stdout, /### bilge report/);
  const out = path.join(dir, 'out', 'bilge.sarif');
  const s = runCli(['--sarif', '--output', out], dir);
  assert.equal(s.stdout, '');
  assert.equal(JSON.parse(fs.readFileSync(out, 'utf8')).version, '2.1.0');
});

test('explain shows evidence for a file and a package', () => {
  const dir = stageFixture('node-app');
  const f = runCli(['explain', 'src/plugins/en.js'], dir);
  assert.equal(f.code, 0);
  assert.match(f.stdout, /confidence: risky/);
  assert.match(f.stdout, /template literal at src\/plugins\.js:3/);
  const p = runCli(['explain', 'tiny-unused'], dir);
  assert.match(p.stdout, /Declared in: dependencies/);
  const used = runCli(['explain', 'src/worker.js'], dir);
  assert.match(used.stdout, /app\.config\.json:2/);
  assert.equal(runCli(['explain'], dir).code, 2);
});

test('report mode writes nothing', () => {
  const dir = stageFixture('node-app');
  const before = fs.readdirSync(dir).sort();
  runCli([], dir);
  runCli(['--json'], dir);
  assert.deepEqual(fs.readdirSync(dir).sort(), before);
});

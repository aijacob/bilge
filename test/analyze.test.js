import test from 'node:test';
import assert from 'node:assert/strict';
import { analyze } from '../src/analyze.js';
import { loadConfig } from '../src/config.js';
import { RULES } from '../src/rules.js';
import { renderJson, renderMarkdown, renderSarif } from '../src/report/machine.js';
import { renderText } from '../src/report/text.js';
import { exitCodeFor } from '../src/report/common.js';
import { changesSince, filterIntroduced } from '../src/changed.js';
import { makeProject, pkg, git, stageFixture } from './helpers.js';

const lock = JSON.stringify({
  name: 'demo',
  lockfileVersion: 3,
  packages: {
    '': { name: 'demo' },
    'node_modules/debug': { version: '4.3.4' },
    'node_modules/x/node_modules/debug': { version: '2.6.9' },
  },
});

/** One project that triggers every rule. */
function kitchenSink() {
  return makeProject({
    'package.json': pkg({
      main: 'src/index.js',
      scripts: { format: 'prettier --write .', test: 'node --test test/a.test.js' },
      dependencies: { 'left-pad': '1.3.0', moment: '2.30.1', 'only-in-tests': '1.0.0' },
      devDependencies: { 'is-number': '7.0.0', 'runtime-helper': '1.0.0' },
    }),
    'package-lock.json': lock,
    'src/index.js': [
      "import moment from 'moment';",
      "import help from 'runtime-helper';",
      "import chalk from 'chalk';",
      "import { used } from './util.js';",
      "import './missing-file.js';",
      'export function main() { return [moment(), help(), chalk, used()]; }',
    ].join('\n'),
    'src/util.js': 'export function used() { return 1; }\nexport function unusedFn() { return 2; }\n',
    'src/types.ts': "import { used } from './util.js';\nexport type Unused = string;\nexport const value = used();\n",
    'src/side.js': "import { value } from './types.ts';\nconsole.log(value);\n",
    'src/dead.js': 'export const dead = true;\n',
    'test/a.test.js': "import t from 'node:test';\nimport x from 'only-in-tests';\nimport '../src/side.js';\nt('x', () => x);\n",
    'src/assets/hero.png': Buffer.alloc(600 * 1024, 7),
  });
}

/** @type {import('../src/analyze.js').Analysis} */
let sink;
test('kitchen sink: every rule fires', () => {
  const dir = kitchenSink();
  sink = analyze(dir, loadConfig(dir));
  const fired = new Set(sink.findings.map((f) => f.ruleId));
  for (const r of RULES) assert.ok(fired.has(r.id), `rule ${r.id} fired (got ${[...fired].join(', ')})`);
  const byRule = (/** @type {string} */ id) => sink.findings.filter((f) => f.ruleId === id).map((f) => f.name || f.file);
  assert.deepEqual(byRule('unused-file'), ['src/dead.js']);
  assert.deepEqual(byRule('unused-export'), ['unusedFn']);
  assert.deepEqual(byRule('unused-type'), ['Unused']);
  assert.deepEqual(byRule('unused-dependency'), ['left-pad']);
  assert.deepEqual(byRule('unused-devdependency'), ['is-number']);
  assert.deepEqual(byRule('unlisted-dependency'), ['chalk']);
  assert.deepEqual(byRule('unlisted-binary'), ['prettier']);
  assert.deepEqual(byRule('dev-dependency-at-runtime'), ['runtime-helper']);
  assert.deepEqual(byRule('dependency-only-in-dev'), ['only-in-tests']);
  assert.deepEqual(byRule('duplicate-package'), ['debug']);
  assert.ok(byRule('heavy-package').includes('moment'));
  assert.deepEqual(byRule('large-image'), ['src/assets/hero.png']);
  assert.equal(sink.findings.find((f) => f.ruleId === 'unused-file')?.confidence, 'likely');
});

test('rule severities can be changed or turned off in config', () => {
  const dir = kitchenSink();
  const a = analyze(dir, loadConfig(dir, { rules: { 'large-image': 'off', 'unused-export': 'error' }, ignore: ['src/dead.js'] }));
  assert.ok(!a.findings.some((f) => f.ruleId === 'large-image'));
  assert.equal(a.findings.find((f) => f.ruleId === 'unused-export')?.severity, 'error');
  assert.ok(!a.findings.some((f) => f.file === 'src/dead.js'));
});

test('a clean project has no findings and exits 0', () => {
  const dir = makeProject({
    'package.json': pkg({ main: 'index.js', dependencies: {} }),
    'index.js': "import { a } from './a.js';\nexport default a;\n",
    'a.js': 'export const a = 1;\n',
  });
  const a = analyze(dir, loadConfig(dir));
  assert.deepEqual(a.findings, []);
  assert.equal(exitCodeFor(a.findings, 'error'), 0);
  assert.match(renderText(a, { color: false, version: 't' }), /Clean/);
});

test('exit codes follow --fail-on', () => {
  const f = (/** @type {any} */ severity, /** @type {any} */ confidence = null) => ({ severity, confidence });
  assert.equal(exitCodeFor(/** @type {any} */ ([f('warning')]), 'error'), 0);
  assert.equal(exitCodeFor(/** @type {any} */ ([f('warning')]), 'warning'), 1);
  assert.equal(exitCodeFor(/** @type {any} */ ([f('info')]), 'info'), 1);
  assert.equal(exitCodeFor(/** @type {any} */ ([f('error')]), 'none'), 0);
  assert.equal(exitCodeFor(/** @type {any} */ ([f('error', 'kept')]), 'error'), 0, 'kept findings never fail the run');
});

test('json, markdown and sarif reports are well formed', () => {
  const json = JSON.parse(renderJson(sink, '9.9.9'));
  assert.equal(json.tool, 'bilge');
  assert.equal(json.findings.length, sink.findings.length);
  const md = renderMarkdown(sink, '9.9.9');
  assert.match(md, /\| Severity \| Rule \|/);
  assert.match(md, /`unused-file`/);
  const sarif = JSON.parse(renderSarif(sink, '9.9.9', 'packages/web'));
  assert.equal(sarif.version, '2.1.0');
  assert.equal(sarif.runs[0].tool.driver.rules.length, RULES.length);
  const r0 = sarif.runs[0].results[0];
  assert.ok(r0.locations[0].physicalLocation.artifactLocation.uri.startsWith('packages/web/'));
  assert.ok(r0.locations[0].physicalLocation.region.startLine >= 1);
  assert.ok(['error', 'warning', 'note'].includes(r0.level));
});

test('changed-since keeps only what the branch introduced', () => {
  const dir = makeProject({
    'package.json': pkg({ main: 'index.js', dependencies: { 'old-dep': '1.0.0' } }),
    'index.js': "import { a } from './a.js';\nexport default a;\n",
    'a.js': 'export const a = 1;\nexport const oldUnused = 2;\n',
    'old-dead.js': 'export const x = 1;\n',
  });
  git(dir, ['checkout', '-q', '-b', 'feature']);
  const p = JSON.parse(require_('package.json', dir));
  p.dependencies['new-dep'] = '1.0.0';
  write(dir, 'package.json', JSON.stringify(p, null, 2));
  write(dir, 'new-dead.js', 'export const y = 1;\n');
  write(dir, 'a.js', 'export const a = 1;\nexport const oldUnused = 2;\nexport const newUnused = 3;\n');
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-q', '-m', 'feature']);
  const a = analyze(dir, loadConfig(dir));
  const all = a.findings.map((f) => f.name || f.file).sort();
  assert.deepEqual(all, ['new-dead.js', 'new-dep', 'newUnused', 'old-dead.js', 'old-dep', 'oldUnused']);
  const intro = filterIntroduced(a.findings, changesSince(dir, 'main')).map((f) => f.name || f.file).sort();
  assert.deepEqual(intro, ['new-dead.js', 'new-dep', 'newUnused']);
});

test('fixtures: each planted problem is found and dynamic imports are risky, not likely', () => {
  const expectations = {
    'node-app': { dead: ['src/old-helper.js', 'src/dead/report.js', 'src/dead/table.js'], exp: ['formatLegacy'], dep: 'tiny-unused', missing: 'kleur', dyn: ['src/plugins/en.js'] },
    'vite-app': { dead: ['src/legacy-modal.js'], exp: ['resetCounter'], dep: 'tiny-unused', missing: 'semver', dyn: ['src/locales/en.js', 'src/locales/fr.js'] },
    'next-app': { dead: ['lib/old-slug.js', 'components/OldBanner.jsx'], exp: ['formatDate'], dep: 'tiny-unused', missing: 'dotenv', dyn: ['messages/en.js', 'messages/de.js'] },
  };
  for (const [name, e] of Object.entries(expectations)) {
    const dir = stageFixture(name);
    const a = analyze(dir, loadConfig(dir));
    const files = new Map(a.findings.filter((f) => f.ruleId === 'unused-file').map((f) => [f.file, f.confidence]));
    for (const d of e.dead) assert.equal(files.get(d), 'likely', `${name}: ${d} is a likely dead file`);
    for (const d of e.dyn) assert.equal(files.get(d), 'risky', `${name}: ${d} is risky because of a dynamic import`);
    const exps = a.findings.filter((f) => f.ruleId === 'unused-export').map((f) => f.name);
    for (const x of e.exp) assert.ok(exps.includes(x), `${name}: dead export ${x}`);
    assert.ok(a.findings.some((f) => f.ruleId === 'unused-dependency' && f.name === e.dep), `${name}: unused dependency`);
    assert.ok(a.findings.some((f) => f.ruleId === 'unlisted-dependency' && f.name === e.missing), `${name}: missing dependency ${e.missing}`);
    if (name === 'node-app') {
      assert.ok(!files.has('src/worker.js'), 'worker.js is referenced from app.config.json, so it is used');
      assert.ok(a.referenced.some((r) => r.file === 'src/worker.js'));
    }
  }
});

import fs from 'node:fs';
import path from 'node:path';
/**
 * @param {string} f
 * @param {string} dir
 */
function require_(f, dir) {
  return fs.readFileSync(path.join(dir, f), 'utf8');
}
/**
 * @param {string} dir
 * @param {string} f
 * @param {string} c
 */
function write(dir, f, c) {
  fs.writeFileSync(path.join(dir, f), c);
}

test('a dead file imported only by a risky dead file becomes risky too', () => {
  const dir = makeProject({
    'package.json': pkg({ main: 'index.js' }),
    'index.js': 'export const load = (n) => import(`./plugins/${n}.js`);\n',
    'plugins/db-plugin.js': "import { query } from '../db/query.js';\nexport default query;\n",
    'db/query.js': 'export const query = () => 1;\n',
  });
  const a = analyze(dir, loadConfig(dir));
  const q = a.findings.find((f) => f.file === 'db/query.js');
  assert.equal(q?.confidence, 'risky');
  assert.ok(q?.evidence.some((e) => e.includes('imported by plugins/db-plugin.js')));
});

test('findings inside node_modules and dev-only import sites are dropped', () => {
  const dir = makeProject({
    'package.json': pkg({ main: 'src/index.js', devDependencies: { tinybench: '1.0.0' } }),
    'src/index.js': 'export default 1;\n',
    'tests/bench.test.js': "import { Bench } from 'tinybench';\nexport const b = Bench;\n",
  });
  const a = analyze(dir, loadConfig(dir));
  assert.ok(!a.findings.some((f) => f.ruleId === 'dev-dependency-at-runtime'), 'tests/ is not runtime code');
  assert.ok(!a.findings.some((f) => f.file.includes('node_modules')));
});

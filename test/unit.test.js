import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { globToRegExp, matchGlob } from '../src/util/glob.js';
import { loadConfig, ConfigError, DEFAULTS } from '../src/config.js';
import { RULES } from '../src/rules.js';
import { detectPackageManager, verificationSteps, detectFrameworks, safeName, loadProject } from '../src/project.js';
import { keepReason, gitIgnored } from '../src/keep.js';
import { packageName, DEV_FILES } from '../src/analyze.js';
import { conventionGlobs } from '../src/frameworks.js';
import { firstErrorLines } from '../src/util/exec.js';
import { makeProject, pkg } from './helpers.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

test('glob: basics, globstar, braces and basename matching', () => {
  assert.ok(globToRegExp('src/**/*.js').test('src/a/b/c.js'));
  assert.ok(globToRegExp('src/**/*.js').test('src/c.js'));
  assert.ok(!globToRegExp('src/**/*.js').test('lib/c.js'));
  assert.ok(globToRegExp('*.md').test('docs/deep/readme.md'), 'slashless patterns match at any depth');
  assert.ok(globToRegExp('{a,b}/x.ts').test('b/x.ts'));
  assert.ok(globToRegExp('public').test('public/img/logo.png'), 'a directory pattern matches its contents');
  assert.ok(globToRegExp('.env.*').test('.env.local'));
  assert.ok(!globToRegExp('.env.*').test('env.js'));
  assert.equal(matchGlob('src/x.js', ['lib/**', 'src/**']), 'src/**');
  assert.equal(matchGlob('src/x.js', ['lib/**']), undefined);
});

test('glob: Next.js route conventions match routes but not colocated components', () => {
  const next = conventionGlobs(['next']);
  assert.ok(matchGlob('app/blog/[slug]/page.tsx', next));
  assert.ok(matchGlob('src/app/layout.js', next));
  assert.ok(matchGlob('app/api/hello/route.ts', next));
  assert.ok(matchGlob('pages/_app.tsx', next));
  assert.equal(matchGlob('app/components/OldCard.tsx', next), undefined);
});

test('config: defaults, file values and CLI overrides', () => {
  const dir = makeProject({
    'package.json': pkg({}),
    'bilge.config.json': JSON.stringify({ keep: ['legacy/**'], failOn: 'warning', commands: { lint: false } }),
  });
  const cfg = loadConfig(dir, { keep: ['extra/**'], failOn: 'info' });
  assert.deepEqual(cfg.keep, ['legacy/**', 'extra/**']);
  assert.equal(cfg.failOn, 'info');
  assert.equal(cfg.commands.lint, false);
  assert.deepEqual(cfg.accept, ['proven']);
  assert.equal(loadConfig(makeProject({ 'package.json': pkg({}) })).maxImageKB, DEFAULTS.maxImageKB);
});

test('config: invalid values raise ConfigError', () => {
  const bad = (/** @type {object} */ c) => makeProject({ 'package.json': pkg({}), 'bilge.config.json': JSON.stringify(c) });
  assert.throws(() => loadConfig(bad({ failOn: 'loud' })), ConfigError);
  assert.throws(() => loadConfig(bad({ accept: ['maybe'] })), ConfigError);
  assert.throws(() => loadConfig(bad({ rules: { 'no-such-rule': 'off' } })), ConfigError);
  assert.throws(() => loadConfig(bad({ keep: 'x' })), ConfigError);
  const broken = makeProject({ 'package.json': pkg({}), 'bilge.config.json': '{ nope' });
  assert.throws(() => loadConfig(broken), /Could not parse/);
});

test('config schema lists every rule and every config key', () => {
  const schema = JSON.parse(fs.readFileSync(path.join(root, 'schema', 'bilge.config.schema.json'), 'utf8'));
  assert.deepEqual([...schema.properties.rules.propertyNames.enum].sort(), RULES.map((r) => r.id).sort());
  for (const key of Object.keys(DEFAULTS)) assert.ok(schema.properties[key], `schema documents ${key}`);
});

test('rules: every rule has id, severity, message, why and fix, and is documented', () => {
  const doc = fs.readFileSync(path.join(root, 'docs', 'rules.md'), 'utf8');
  const ids = new Set();
  for (const r of RULES) {
    assert.match(r.id, /^[a-z]+(-[a-z]+)*$/);
    assert.ok(!ids.has(r.id), `unique id ${r.id}`);
    ids.add(r.id);
    assert.ok(['error', 'warning', 'info'].includes(r.severity));
    for (const k of /** @type {const} */ (['title', 'why', 'fix'])) assert.ok(r[k].length > 10, `${r.id}.${k}`);
    assert.ok(doc.includes(`## ${r.id}`), `docs/rules.md has a section for ${r.id}`);
  }
});

test('package manager detection from lockfiles and packageManager', () => {
  const mk = (/** @type {Record<string,string>} */ files) => makeProject({ 'package.json': pkg({}), ...files }, { commit: false });
  assert.equal(detectPackageManager(mk({ 'pnpm-lock.yaml': 'lockfileVersion: 9.0\n' }), {}).pm, 'pnpm');
  assert.equal(detectPackageManager(mk({ 'yarn.lock': '# yarn lockfile v1\n' }), {}).pm, 'yarn');
  assert.equal(detectPackageManager(mk({ 'yarn.lock': '__metadata:\n  version: 8\n' }), {}).pm, 'yarn-berry');
  assert.equal(detectPackageManager(mk({ 'bun.lock': '{}' }), {}).pm, 'bun');
  assert.equal(detectPackageManager(mk({ 'package-lock.json': '{}' }), {}).pm, 'npm');
  assert.equal(detectPackageManager(mk({}), { packageManager: 'pnpm@9.0.0' }).pm, 'pnpm');
  assert.equal(detectPackageManager(mk({}), {}).lockfile, null);
});

test('verification steps come from scripts, skip the npm placeholder and honour overrides', () => {
  const dir = makeProject({
    'package.json': pkg({ scripts: { typecheck: 'tsc', lint: 'eslint .', build: 'vite build', test: 'echo "Error: no test specified" && exit 1' } }),
    'package-lock.json': '{}',
  });
  const p = loadProject(dir);
  assert.deepEqual(verificationSteps(p).map((s) => s.step), ['install', 'typecheck', 'lint', 'build']);
  assert.equal(verificationSteps(p)[0].command, 'npm ci --no-audit --no-fund');
  const o = verificationSteps(p, { lint: false, test: 'node --test', install: false });
  assert.deepEqual(o.map((s) => `${s.step}=${s.command}`), ['typecheck=npm run typecheck', 'build=npm run build', 'test=node --test']);
});

test('framework detection', () => {
  assert.deepEqual(detectFrameworks({ next: '1', react: '1' }, []), ['next']);
  assert.deepEqual(detectFrameworks({ '@remix-run/node': '1', vite: '1' }, []), ['vite', 'remix']);
  assert.deepEqual(detectFrameworks({ electron: '1', '@capacitor/core': '1', express: '1' }, []), ['express', 'electron', 'capacitor']);
  assert.deepEqual(detectFrameworks({}, ['wp-content/themes/x']), ['wordpress']);
  assert.deepEqual(detectFrameworks({ lodash: '1' }, []), ['node']);
});

test('package names passed to the shell are validated', () => {
  assert.equal(safeName('@scope/pkg-name'), '@scope/pkg-name');
  assert.throws(() => safeName('left-pad; rm -rf /'));
  assert.throws(() => safeName('$(whoami)'));
});

test('hard keep rules and keep globs', () => {
  assert.match(String(keepReason('.env.production', [])), /built-in/);
  assert.match(String(keepReason('db/migrations/001_init.js', [])), /built-in/);
  assert.match(String(keepReason('public/sw.js', [])), /built-in/);
  assert.match(String(keepReason('LICENSE', [])), /built-in/);
  assert.match(String(keepReason('.github/scripts/release.js', [])), /built-in/);
  assert.match(String(keepReason('src/legacy/a.js', ['src/legacy/**'])), /keep glob/);
  assert.equal(keepReason('src/a.js', []), undefined);
});

test('git-ignored files are detected', () => {
  const dir = makeProject({ 'package.json': pkg({}), '.gitignore': 'generated/\n' });
  assert.deepEqual([...gitIgnored(dir, ['generated/x.js', 'src/y.js'])], ['generated/x.js']);
});

test('package names from import specifiers', () => {
  assert.equal(packageName('lodash/fp'), 'lodash');
  assert.equal(packageName('@scope/pkg/sub'), '@scope/pkg');
  assert.equal(packageName('./local'), undefined);
  assert.equal(packageName('node:fs'), undefined);
  assert.equal(packageName('#internal'), undefined);
  assert.ok(matchGlob('test/a.test.js', DEV_FILES));
  assert.ok(matchGlob('vite.config.ts', DEV_FILES));
  assert.ok(!matchGlob('src/server.js', DEV_FILES));
});

test('first error lines skip npm noise and prefer the error', () => {
  const lines = firstErrorLines({ code: 1, stdout: '', stderr: 'npm warn x\nok 1\nok 2\nok 3\nok 4\nok 5\nok 6\nok 7\nok 8\nError: boom\n  at x', timedOut: false, ms: 1 }, 2);
  assert.deepEqual(lines, ['Error: boom', '  at x']);
});

test('first error lines prefer a failing TAP line over test names that say error', () => {
  const tap = 'ok 5 - when argument not last then error\n  ---\nok 6 - another error case\nnot ok 7 - parses options\n  error: boom\n';
  assert.equal(firstErrorLines({ code: 1, stdout: tap, stderr: '', timedOut: false, ms: 1 }, 2)[0], 'not ok 7 - parses options');
});

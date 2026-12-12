import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { prune, PruneError, uniqueBranch } from '../src/prune.js';
import { loadConfig } from '../src/config.js';
import { stageFixture, git, makeProject, pkg } from './helpers.js';

/**
 * Run prune with TMPDIR, TEMP and TMP pointing at a folder whose path has a
 * space in it, and a fresh npm cache, so the worktree and install handling is
 * exercised the hard way on every OS (Windows included).
 * @param {string} dir
 * @param {Partial<import('../src/config.js').Config>} cfg
 * @param {Parameters<typeof prune>[2]} [opts]
 */
function pruneWithSpaces(dir, cfg = {}, opts = {}) {
  const spaced = fs.mkdtempSync(path.join(os.tmpdir(), 'bilge tmp '));
  const saved = { TMPDIR: process.env.TMPDIR, TEMP: process.env.TEMP, TMP: process.env.TMP, npm_config_cache: process.env.npm_config_cache };
  process.env.TMPDIR = process.env.TEMP = process.env.TMP = spaced;
  process.env.npm_config_cache = path.join(spaced, 'npm cache');
  try {
    return prune(dir, loadConfig(dir, cfg), opts);
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

test('prune on the Node fixture: proven removals become one commit each, the user tree is untouched', () => {
  const dir = stageFixture('node-app');
  const headBefore = git(dir, ['rev-parse', 'HEAD']);
  /** @type {string[]} */
  const log = [];
  const r = pruneWithSpaces(dir, {}, { log: (l) => log.push(l), now: new Date(2026, 11, 12) });

  assert.equal(r.branch, 'bilge/prune-2026-12-12');
  assert.ok(log.some((l) => l.includes('bilge tmp ')), 'worktree lived under a path with spaces');
  assert.deepEqual(
    r.commits.map((c) => c.subject),
    [
      'chore(bilge): remove unused file src/old-helper.js',
      'refactor(bilge): remove 2 unused exports from src/format.js',
      'chore(deps): remove unused dependency tiny-unused',
    ],
  );
  assert.ok(r.commits.every((c) => c.level === 'proven'));
  assert.deepEqual(r.rejected, []);
  assert.ok(r.skipped.some((s) => s.label === 'src/plugins/en.js' && s.level === 'risky'), 'dynamic import target not tried');
  assert.ok(r.skipped.some((s) => s.label === 'src/dead/report.js' && s.level === 'likely'));
  assert.ok(Number(r.sizeBefore) > Number(r.sizeAfter), 'node_modules shrank');

  // The user's working tree, branch and HEAD are exactly as before.
  assert.equal(git(dir, ['rev-parse', 'HEAD']), headBefore);
  assert.equal(git(dir, ['branch', '--show-current']), 'main');
  assert.equal(git(dir, ['status', '--porcelain']), '');
  assert.ok(fs.existsSync(path.join(dir, 'src', 'old-helper.js')));
  assert.ok(!fs.existsSync(path.join(dir, 'node_modules')), 'no install happened in the user tree');
  assert.equal(git(dir, ['worktree', 'list']).split('\n').length, 1, 'worktree removed');

  // On the branch: removals done, dynamic import target kept, commits use the repo identity.
  const files = git(dir, ['ls-tree', '-r', '--name-only', r.branch]).split('\n');
  assert.ok(!files.includes('src/old-helper.js'));
  assert.ok(files.includes('src/plugins/en.js'));
  assert.equal(git(dir, ['log', '-1', '--format=%an <%ae>', r.branch]), 'Fixture User <fixture@example.com>');
  assert.doesNotMatch(git(dir, ['log', '--format=%B', `main..${r.branch}`]), /Co.authored.by|Generated.with/i);
  const pj = JSON.parse(git(dir, ['show', `${r.branch}:package.json`]));
  assert.ok(!('tiny-unused' in pj.dependencies));
  assert.match(git(dir, ['show', `${r.branch}:src/format.js`]), /^const GREETING_PREFIX/m);
});

test('prune with --accept risky tries the dynamic import target and the tests reject it', () => {
  const dir = stageFixture('node-app');
  const r = pruneWithSpaces(dir, { accept: ['likely', 'risky'] }, { only: ['files'] });
  assert.ok(r.commits.some((c) => c.subject.includes('src/dead/report.js') && c.level === 'likely'), 'dead cluster removed together');
  const rej = r.rejected.find((x) => x.label === 'remove src/plugins/en.js');
  assert.ok(rej, 'en.js rejected');
  assert.equal(rej.step, 'test');
  assert.ok(rej.lines.length > 0);
  assert.ok(git(dir, ['ls-tree', '-r', '--name-only', r.branch]).split('\n').includes('src/plugins/en.js'));
});

for (const name of ['vite-app', 'next-app']) {
  test(`prune on the ${name} fixture removes the planted dead file and export`, () => {
    const dir = stageFixture(name);
    const r = pruneWithSpaces(dir, { commands: { install: false, build: false } }, { only: ['files', 'exports'] });
    const subjects = r.commits.map((c) => c.subject).join('\n');
    if (name === 'vite-app') {
      assert.match(subjects, /remove unused file src\/legacy-modal\.js/);
      assert.match(subjects, /remove unused export resetCounter from src\/counter\.js/);
    } else {
      assert.match(subjects, /remove unused file lib\/old-slug\.js/);
      assert.match(subjects, /remove unused export formatDate from lib\/format\.js/);
    }
    const files = git(dir, ['ls-tree', '-r', '--name-only', r.branch]).split('\n');
    const dyn = name === 'vite-app' ? 'src/locales/fr.js' : 'messages/de.js';
    assert.ok(files.includes(dyn), `${dyn} (dynamic import target) survives`);
  });
}

test('prune refuses to start when the baseline fails', () => {
  const dir = makeProject({
    'package.json': pkg({ main: 'index.js', scripts: { test: 'node -e "process.exit(3)"' } }),
    'index.js': 'export default 1;\n',
    'dead.js': 'export default 2;\n',
  });
  assert.throws(() => pruneWithSpaces(dir, { commands: { install: false } }), (e) => e instanceof PruneError && /Baseline failed/.test(e.message));
  assert.doesNotMatch(git(dir, ['branch', '--list']), /bilge\/prune/, 'no branch left behind');
});

test('prune without commits deletes its branch', () => {
  const dir = makeProject({
    'package.json': pkg({ main: 'index.js', scripts: { test: 'node index.js' } }),
    'index.js': 'console.log("ok");\n',
  });
  const r = pruneWithSpaces(dir, { commands: { install: false } });
  assert.equal(r.commits.length, 0);
  assert.equal(r.branchKept, false);
  assert.doesNotMatch(git(dir, ['branch', '--list']), /bilge\/prune/);
});

test('prune needs a git repository with a commit', () => {
  const dir = makeProject({ 'package.json': pkg({}) }, { commit: false });
  assert.throws(() => prune(dir, loadConfig(dir)), /no commits yet/);
});

test('branch names get a suffix when the date is taken', () => {
  const dir = makeProject({ 'package.json': pkg({}) });
  const d = new Date(2026, 0, 2);
  assert.equal(uniqueBranch(dir, d), 'bilge/prune-2026-01-02');
  git(dir, ['branch', 'bilge/prune-2026-01-02']);
  assert.equal(uniqueBranch(dir, d), 'bilge/prune-2026-01-02-2');
});

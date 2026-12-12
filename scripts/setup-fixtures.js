// Copy fixtures into a temporary folder as fresh git repositories, ready for
// `bilge` and `bilge prune`. Usage: node scripts/setup-fixtures.js [target-dir] [fixture...]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const here = path.dirname(fileURLToPath(import.meta.url));
export const FIXTURES = path.join(here, '..', 'fixtures');

/**
 * @param {string} cwd
 * @param {string[]} args
 */
function git(cwd, args) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout;
}

/**
 * @param {string} name fixture folder name
 * @param {string} [target] parent folder; a temp folder by default
 * @returns {string} absolute path of the staged fixture
 */
export function stageFixture(name, target) {
  const parent = target || fs.mkdtempSync(path.join(os.tmpdir(), 'bilge-fixture-'));
  fs.mkdirSync(parent, { recursive: true });
  const pkgs = path.join(parent, '_packages');
  if (!fs.existsSync(pkgs)) fs.cpSync(path.join(FIXTURES, '_packages'), pkgs, { recursive: true });
  const dir = path.join(parent, name);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.cpSync(path.join(FIXTURES, name), dir, {
    recursive: true,
    filter: (src) => !src.split(path.sep).includes('node_modules'),
  });
  // Point file: dependencies at the staged packages by absolute path, so the
  // prune worktree (which lives elsewhere) can install them too.
  const abs = pkgs.split(path.sep).join('/');
  for (const f of ['package.json', 'package-lock.json']) {
    const p = path.join(dir, f);
    if (fs.existsSync(p)) fs.writeFileSync(p, fs.readFileSync(p, 'utf8').split('file:../_packages/').join(`file:${abs}/`));
  }
  git(dir, ['init', '-q', '-b', 'main']);
  git(dir, ['config', 'user.name', 'Fixture User']);
  git(dir, ['config', 'user.email', 'fixture@example.com']);
  git(dir, ['config', 'commit.gpgsign', 'false']);
  git(dir, ['config', 'core.autocrlf', 'false']);
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-q', '-m', 'initial']);
  return dir;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [target, ...names] = process.argv.slice(2);
  const list = names.length ? names : ['node-app', 'vite-app', 'next-app'];
  for (const n of list) console.log(stageFixture(n, target ? path.resolve(target) : undefined));
}

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export { stageFixture } from '../scripts/setup-fixtures.js';

const here = path.dirname(fileURLToPath(import.meta.url));
export const BIN = path.join(here, '..', 'bin', 'bilge.js');

/**
 * @param {string} cwd
 * @param {string[]} args
 */
export function git(cwd, args) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
}

/**
 * Create a throwaway project from a map of relative path -> content, as a git
 * repository with one commit.
 * @param {Record<string, string | Buffer>} files
 * @param {{commit?: boolean}} [opts]
 */
export function makeProject(files, opts = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bilge-test-'));
  for (const [rel, content] of Object.entries(files)) {
    const p = path.join(dir, ...rel.split('/'));
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, content);
  }
  git(dir, ['init', '-q', '-b', 'main']);
  git(dir, ['config', 'user.name', 'Test User']);
  git(dir, ['config', 'user.email', 'test@example.com']);
  git(dir, ['config', 'commit.gpgsign', 'false']);
  if (opts.commit !== false) {
    git(dir, ['add', '-A']);
    git(dir, ['commit', '-q', '-m', 'initial']);
  }
  return dir;
}

/**
 * @param {string[]} args
 * @param {string} cwd
 * @param {NodeJS.ProcessEnv} [env]
 */
export function runCli(args, cwd, env = {}) {
  const r = spawnSync(process.execPath, [BIN, ...args], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0', ...env },
    timeout: 10 * 60 * 1000,
  });
  return { code: r.status, stdout: r.stdout, stderr: r.stderr };
}

/**
 * package.json content helper.
 * @param {object} extra
 */
export function pkg(extra) {
  return JSON.stringify({ name: 'demo', version: '1.0.0', private: true, type: 'module', ...extra }, null, 2);
}

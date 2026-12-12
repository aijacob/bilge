import path from 'node:path';
import { createRequire } from 'node:module';
import { runFile } from '../util/exec.js';

/**
 * bilge uses knip as its detection engine. See docs/design.md for why.
 * knip runs as a child process with the JSON reporter so its version can move
 * independently and its internals never leak into bilge.
 */

export class EngineError extends Error {}

/** @returns {string} */
function knipBin() {
  const require = createRequire(import.meta.url);
  const main = require.resolve('knip');
  // dist/index.js -> bin/knip.js
  return path.join(path.dirname(main), '..', 'bin', 'knip.js');
}

/**
 * @typedef {{name: string, line?: number, col?: number, pos?: number}} KnipItem
 * @typedef {{file: string} & Record<string, KnipItem[] | string>} KnipIssue
 */

/**
 * @param {string} cwd
 * @param {{production?: boolean, strict?: boolean, include?: string[], timeoutMs?: number}} [opts]
 * @returns {KnipIssue[]}
 */
export function runKnip(cwd, opts = {}) {
  const args = [knipBin(), '--reporter', 'json', '--no-exit-code', '--no-progress', '--no-config-hints'];
  if (opts.production) args.push('--production');
  if (opts.strict) args.push('--strict');
  if (opts.include?.length) args.push('--include', opts.include.join(','));
  const r = runFile(process.execPath, args, { cwd, timeoutMs: opts.timeoutMs ?? 10 * 60 * 1000, env: { NO_COLOR: '1' } });
  const out = r.stdout.trim();
  const start = out.indexOf('{"issues"');
  if (r.code !== 0 || start === -1) {
    // Older and newer knip versions differ in flags; retry with only the essentials.
    if (/unknown|invalid|unrecognized/i.test(r.stderr) && args.includes('--no-config-hints')) {
      const minimal = args.filter((a) => a !== '--no-config-hints' && a !== '--no-progress');
      const r2 = runFile(process.execPath, minimal, { cwd, timeoutMs: opts.timeoutMs ?? 10 * 60 * 1000, env: { NO_COLOR: '1' } });
      const o2 = r2.stdout.trim();
      const s2 = o2.indexOf('{"issues"');
      if (r2.code === 0 && s2 !== -1) return parse(o2.slice(s2));
    }
    const msg = (r.stderr || r.stdout).trim().split(/\r?\n/).slice(0, 12).join('\n');
    throw new EngineError(`knip failed (exit ${r.code}):\n${msg}`);
  }
  return parse(out.slice(start));
}

/**
 * @param {string} json
 * @returns {KnipIssue[]}
 */
function parse(json) {
  try {
    const data = JSON.parse(json);
    return Array.isArray(data.issues) ? data.issues : [];
  } catch (e) {
    throw new EngineError(`Could not parse knip JSON output: ${/** @type {Error} */ (e).message}`);
  }
}

/**
 * @returns {string}
 */
export function knipVersion() {
  try {
    const require = createRequire(import.meta.url);
    const main = require.resolve('knip');
    const pkg = require(path.join(path.dirname(main), '..', 'package.json'));
    return pkg.version;
  } catch {
    return 'unknown';
  }
}

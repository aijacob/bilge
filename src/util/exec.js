import { spawnSync } from 'node:child_process';

/**
 * @typedef {object} RunResult
 * @property {number} code
 * @property {string} stdout
 * @property {string} stderr
 * @property {boolean} timedOut
 * @property {number} ms
 */

/**
 * The environment for the project's own commands. Variables that a parent test
 * runner or coverage tool sets would change how the project's tests behave
 * (for example NODE_TEST_CONTEXT makes a nested `node --test` act as a child
 * reporter that does not fail on errors), so they are removed.
 * @returns {NodeJS.ProcessEnv}
 */
export function projectEnv() {
  const env = { ...process.env };
  for (const k of ['NODE_TEST_CONTEXT', 'NODE_V8_COVERAGE', 'NODE_UNIQUE_ID', 'VITEST', 'VITEST_WORKER_ID', 'JEST_WORKER_ID']) delete env[k];
  return env;
}

/**
 * Run a command string through the platform shell. Used for the project's own
 * scripts and package manager commands, which are `.cmd` shims on Windows.
 * @param {string} command
 * @param {{cwd: string, env?: NodeJS.ProcessEnv, timeoutMs?: number}} opts
 * @returns {RunResult}
 */
export function runShell(command, opts) {
  const start = Date.now();
  const r = spawnSync(command, {
    cwd: opts.cwd,
    env: { ...projectEnv(), ...opts.env },
    shell: true,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    timeout: opts.timeoutMs,
    windowsHide: true,
  });
  const timedOut = /** @type {any} */ (r.error)?.code === 'ETIMEDOUT';
  return {
    code: r.status ?? 1,
    stdout: r.stdout || '',
    stderr: (r.stderr || '') + (r.error && !timedOut ? String(r.error) : '') + (timedOut ? `\ntimed out after ${opts.timeoutMs} ms` : ''),
    timedOut,
    ms: Date.now() - start,
  };
}

/**
 * Run a program directly with arguments (no shell). Used for git and node.
 * @param {string} file
 * @param {string[]} args
 * @param {{cwd: string, env?: NodeJS.ProcessEnv, input?: string, timeoutMs?: number}} opts
 * @returns {RunResult}
 */
export function runFile(file, args, opts) {
  const start = Date.now();
  const r = spawnSync(file, args, {
    cwd: opts.cwd,
    env: { ...process.env, ...opts.env },
    encoding: 'utf8',
    input: opts.input,
    maxBuffer: 128 * 1024 * 1024,
    timeout: opts.timeoutMs,
    windowsHide: true,
  });
  return {
    code: r.status ?? 1,
    stdout: r.stdout || '',
    stderr: (r.stderr || '') + (r.error ? String(r.error) : ''),
    timedOut: r.signal === 'SIGTERM' && !!opts.timeoutMs,
    ms: Date.now() - start,
  };
}

/**
 * First meaningful lines of a failed command, for the prune report.
 * @param {RunResult} r
 * @param {number} n
 */
export function firstErrorLines(r, n = 8) {
  const text = r.stderr.trim() ? r.stderr : r.stdout;
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.replace(/\u001b\[[0-9;]*m/g, '').trimEnd())
    .filter((l) => l.trim() && !/^npm (warn|notice)/i.test(l.trim()))
    // TAP and YAML bookkeeping lines carry no information about the failure.
    .filter((l) => !/^\s*(---|\.\.\.|duration_ms:|type: '(test|suite)'|failureType:)/.test(l));
  // Prefer the first line that looks like a real failure, strongest signal first.
  const signals = [/^\s*not ok\b/, /\b(?:[A-Z]\w*)?Error\b:|\berror TS\d+|\bERR_[A-Z_]+/, /^\s*(FAIL|✖|×|✗)\s/, /\berror\b.*:/i];
  let from = 0;
  for (const re of signals) {
    const i = lines.findIndex((l) => re.test(l));
    if (i >= 0) {
      from = i;
      break;
    }
  }
  return lines.slice(from, from + n);
}

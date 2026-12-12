import { runFile } from './util/exec.js';
import { matchGlob } from './util/glob.js';

/**
 * Files bilge never removes, whatever any analysis says.
 */
export const HARD_KEEP = [
  '.env', '.env.*', '**/.env', '**/.env.*',
  '**/migrations/**', '**/migration/**', '**/*.migration.*', '**/db/migrate/**', '**/prisma/migrations/**',
  'public/**', 'static/**',
  'LICENSE*', 'LICENCE*', 'COPYING*', '**/LICENSE*', '**/LICENCE*', '**/COPYING*',
  '.github/**',
];

/**
 * @param {string} file relative posix path
 * @param {string[]} extra config.keep globs
 * @returns {string | undefined} why it is kept
 */
export function keepReason(file, extra) {
  const user = matchGlob(file, extra);
  if (user) return `matches keep glob "${user}" in bilge.config.json`;
  const hard = matchGlob(file, HARD_KEEP);
  if (hard) return `built-in keep rule "${hard}"`;
  return undefined;
}

/**
 * Which of the given files git ignores. Returns an empty set outside a git repo.
 * @param {string} root
 * @param {string[]} files
 * @returns {Set<string>}
 */
export function gitIgnored(root, files) {
  if (!files.length) return new Set();
  const r = runFile('git', ['check-ignore', '--no-index', '--stdin', '-z'], { cwd: root, input: files.join('\0') + '\0' });
  if (r.code > 1) {
    const r2 = runFile('git', ['check-ignore', '--stdin'], { cwd: root, input: files.join('\n') + '\n' });
    return new Set(r2.stdout.split(/\r?\n/).filter(Boolean).map((s) => s.replace(/\\/g, '/')));
  }
  return new Set(r.stdout.split('\0').filter(Boolean).map((s) => s.replace(/\\/g, '/')));
}

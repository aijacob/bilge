import { runFile } from './util/exec.js';

export class GitError extends Error {}

/**
 * @param {string} cwd
 * @param {string[]} args
 */
export function git(cwd, args) {
  const r = runFile('git', args, { cwd });
  if (r.code !== 0) throw new GitError(`git ${args.join(' ')} failed: ${r.stderr.trim().split(/\r?\n/)[0]}`);
  return r.stdout;
}

/**
 * What a branch introduced relative to `base`, in project-relative paths.
 * @param {string} root project root
 * @param {string} base git ref, for example origin/main
 */
export function changesSince(root, base) {
  const prefix = git(root, ['rev-parse', '--show-prefix']).trim();
  const mergeBase = git(root, ['merge-base', base, 'HEAD']).trim();
  const strip = (/** @type {string} */ p) => (prefix && p.startsWith(prefix) ? p.slice(prefix.length) : prefix ? null : p);

  /** @type {Set<string>} */
  const added = new Set();
  /** @type {Set<string>} */
  const touched = new Set();
  for (const line of git(root, ['diff', '--name-status', '--no-renames', mergeBase, 'HEAD', '--', '.']).split(/\r?\n/)) {
    const [status, file] = line.split('\t');
    if (!file) continue;
    const p = strip(file);
    if (!p) continue;
    touched.add(p);
    if (status.startsWith('A')) added.add(p);
  }

  /** @type {Map<string, [number, number][]>} */
  const addedLines = new Map();
  let current = '';
  for (const line of git(root, ['diff', '-U0', '--no-renames', mergeBase, 'HEAD', '--', '.']).split(/\r?\n/)) {
    if (line.startsWith('+++ ')) {
      const p = line.slice(4).replace(/^b\//, '');
      current = p === '/dev/null' ? '' : strip(p) || '';
    } else if (line.startsWith('@@') && current) {
      const m = line.match(/\+(\d+)(?:,(\d+))?/);
      if (m) {
        const start = Number(m[1]);
        const count = m[2] === undefined ? 1 : Number(m[2]);
        if (count > 0) addedLines.set(current, [...(addedLines.get(current) || []), [start, start + count - 1]]);
      }
    }
  }

  /** @type {Set<string>} */
  let baseDeps = new Set();
  const pkgPath = `${prefix}package.json`;
  const r = runFile('git', ['show', `${mergeBase}:${pkgPath}`], { cwd: root });
  if (r.code === 0) {
    try {
      const pkg = JSON.parse(r.stdout);
      baseDeps = new Set([...Object.keys(pkg.dependencies || {}), ...Object.keys(pkg.devDependencies || {})]);
    } catch {
      /* unreadable base package.json: treat every dependency as new */
    }
  }
  return { added, touched, addedLines, baseDeps, mergeBase };
}

/**
 * Keep only findings that the change itself introduced.
 * @param {import('./analyze.js').Finding[]} findings
 * @param {ReturnType<typeof changesSince>} ch
 */
export function filterIntroduced(findings, ch) {
  const lineAdded = (/** @type {string} */ file, /** @type {number | undefined} */ line) =>
    ch.added.has(file) || (line !== undefined && (ch.addedLines.get(file) || []).some(([a, b]) => line >= a && line <= b));
  return findings.filter((f) => {
    switch (f.ruleId) {
      case 'unused-file':
        return ch.added.has(f.file);
      case 'unused-export':
      case 'unused-type':
      case 'unresolved-import':
        return lineAdded(f.file, f.line);
      case 'unused-dependency':
      case 'unused-devdependency':
      case 'dependency-only-in-dev':
      case 'heavy-package':
        return !ch.baseDeps.has(/** @type {string} */ (f.name));
      case 'unlisted-dependency':
      case 'dev-dependency-at-runtime':
        return (f.locations || [{ file: f.file, line: f.line }]).some((l) => lineAdded(l.file, l.line));
      case 'unlisted-binary':
        return ch.touched.has(f.file);
      case 'large-image':
        return ch.touched.has(f.file);
      case 'duplicate-package':
        return false;
      default:
        return true;
    }
  });
}

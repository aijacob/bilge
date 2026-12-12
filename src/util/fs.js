import fs from 'node:fs';
import path from 'node:path';
import { runFile } from './exec.js';
import { rel } from './paths.js';

export const SKIP_DIRS = new Set([
  'node_modules', '.git', 'dist', 'build', 'out', '.next', '.nuxt', '.output', '.svelte-kit',
  '.astro', '.vercel', '.netlify', 'coverage', '.turbo', '.cache', '.parcel-cache', '.yarn', 'vendor',
]);

/**
 * Size of a directory in bytes. Symlinks are not followed, so pnpm's store
 * links are not double counted.
 * @param {string} dir
 * @returns {number}
 */
export function dirSize(dir) {
  let total = 0;
  /** @type {string[]} */
  const stack = [dir];
  while (stack.length) {
    const d = /** @type {string} */ (stack.pop());
    let entries;
    try {
      entries = fs.readdirSync(d, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      const p = path.join(d, e.name);
      if (e.isSymbolicLink()) continue;
      if (e.isDirectory()) stack.push(p);
      else {
        try {
          total += fs.lstatSync(p).size;
        } catch {
          /* file vanished */
        }
      }
    }
  }
  return total;
}

/**
 * List project files as relative posix paths. Uses git when available so
 * ignored files stay out, and falls back to a directory walk.
 * @param {string} root
 * @returns {string[]}
 */
export function listFiles(root) {
  const g = runFile('git', ['ls-files', '-co', '--exclude-standard', '-z'], { cwd: root });
  if (g.code === 0) {
    return g.stdout
      .split('\0')
      .filter(Boolean)
      .filter((f) => !f.split('/').some((s) => s === 'node_modules'))
      .filter((f) => fs.existsSync(path.join(root, f)));
  }
  /** @type {string[]} */
  const out = [];
  const walk = (/** @type {string} */ d) => {
    let entries;
    try {
      entries = fs.readdirSync(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name)) walk(path.join(d, e.name));
      } else if (e.isFile()) {
        out.push(rel(root, path.join(d, e.name)));
      }
    }
  };
  walk(root);
  return out;
}

/**
 * @param {string} file
 * @param {number} [max] skip files larger than this many bytes
 * @returns {string}
 */
export function readText(file, max = 2 * 1024 * 1024) {
  try {
    const st = fs.statSync(file);
    if (st.size > max) return '';
    return fs.readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}

/**
 * @param {string} file
 * @returns {any}
 */
export function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return undefined;
  }
}

/**
 * @param {number} bytes
 */
export function formatBytes(bytes) {
  if (!Number.isFinite(bytes)) return 'n/a';
  const units = ['B', 'KB', 'MB', 'GB'];
  let v = Math.abs(bytes);
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  const s = (i === 0 ? String(Math.round(v)) : v.toFixed(1)) + ' ' + units[i];
  return bytes < 0 ? '-' + s : s;
}

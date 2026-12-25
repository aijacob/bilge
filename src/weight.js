import fs from 'node:fs';
import path from 'node:path';
import { dirSize, readText } from './util/fs.js';
import { fromPosix } from './util/paths.js';
import { HEAVY_ALTERNATIVES } from './rules.js';
import { matchGlob } from './util/glob.js';

/**
 * Read every resolved `name -> versions` pair from a lockfile. Supports
 * package-lock.json (v1-v3), pnpm-lock.yaml, yarn.lock (classic and berry)
 * and bun.lock. bun.lockb is binary and is skipped.
 * @param {string} root
 * @param {string | null} lockfile
 * @returns {Map<string, Set<string>>}
 */
export function lockfileVersions(root, lockfile) {
  /** @type {Map<string, Set<string>>} */
  const out = new Map();
  if (!lockfile || lockfile === 'bun.lockb') return out;
  const text = readText(path.join(root, lockfile), 256 * 1024 * 1024);
  if (!text) return out;
  const add = (/** @type {string} */ name, /** @type {string} */ version) => {
    if (!name || !version || version.startsWith('link:') || version.startsWith('file:') || version.startsWith('workspace:')) return;
    const set = out.get(name) || new Set();
    set.add(version);
    out.set(name, set);
  };
  if (lockfile === 'package-lock.json' || lockfile === 'npm-shrinkwrap.json') {
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      return out;
    }
    if (data.packages) {
      for (const [key, v] of Object.entries(data.packages)) {
        if (!key || /** @type {any} */ (v).link) continue;
        const name = /** @type {any} */ (v).name || key.slice(key.lastIndexOf('node_modules/') + 'node_modules/'.length);
        add(name, /** @type {any} */ (v).version);
      }
    } else if (data.dependencies) {
      const walk = (/** @type {any} */ deps) => {
        for (const [name, v] of Object.entries(deps || {})) {
          add(name, /** @type {any} */ (v).version);
          walk(/** @type {any} */ (v).dependencies);
        }
      };
      walk(data.dependencies);
    }
  } else if (lockfile === 'pnpm-lock.yaml') {
    // keys look like `/name@1.2.3:` (v6), `name@1.2.3:` or `'@scope/name@1.2.3(peer@1)':` (v9)
    let inPackages = false;
    for (const line of text.split(/\r?\n/)) {
      if (/^\S/.test(line)) inPackages = /^(packages|snapshots):/.test(line);
      if (!inPackages) continue;
      const m = line.match(/^ {2}'?\/?((?:@[^@/\s']+\/)?[^@/\s']+)[@/]([^(:'\s]+)/);
      if (m) add(m[1], m[2]);
    }
  } else if (lockfile === 'yarn.lock') {
    let names = /** @type {string[]} */ ([]);
    for (const line of text.split(/\r?\n/)) {
      if (/^\S/.test(line) && !line.startsWith('#') && !line.startsWith('__metadata')) {
        names = line
          .replace(/:$/, '')
          .split(',')
          .map((s) => s.trim().replace(/^"|"$/g, ''))
          .map((s) => s.slice(0, s.indexOf('@', 1)))
          .filter(Boolean);
      } else {
        const m = line.match(/^ {2}version:? "?([^"\s]+)"?/);
        if (m) for (const n of new Set(names)) add(n, m[1]);
      }
    }
  } else if (lockfile === 'bun.lock') {
    // "name": ["name@1.2.3", ...]
    for (const m of text.matchAll(/^[^\S\r\n]*"([^"]+)":\s*\[\s*"((?:@[^@"/]+\/)?[^@"]+)@([^"]+)"/gm)) {
      add(m[2], m[3]);
    }
  }
  return out;
}

/**
 * @param {Map<string, Set<string>>} versions
 * @returns {{name: string, versions: string[]}[]}
 */
export function duplicates(versions) {
  return [...versions]
    .filter(([, v]) => v.size > 1)
    .map(([name, v]) => ({ name, versions: [...v].sort() }))
    .sort((a, b) => b.versions.length - a.versions.length || a.name.localeCompare(b.name));
}

/**
 * @param {Record<string,string>} declared
 * @returns {{name: string, alternative: string}[]}
 */
export function heavyPackages(declared) {
  return Object.keys(declared)
    .filter((n) => HEAVY_ALTERNATIVES[n])
    .map((n) => ({ name: n, alternative: HEAVY_ALTERNATIVES[n] }));
}

const IMAGE = /\.(png|jpe?g|gif|bmp|tiff?)$/i;
const NOT_SOURCE = ['dist/**', 'build/**', 'out/**', '.next/**', 'coverage/**', '**/node_modules/**', '**/vendor/**'];

/**
 * Large raster images in source folders. public/ is included: it ships as is,
 * so an oversized image there costs every visitor.
 * @param {string} root
 * @param {string[]} files
 * @param {number} maxKB
 */
export function largeImages(root, files, maxKB) {
  /** @type {{file: string, bytes: number}[]} */
  const out = [];
  for (const f of files) {
    if (!IMAGE.test(f) || matchGlob(f, NOT_SOURCE)) continue;
    try {
      const size = fs.statSync(fromPosix(root, f)).size;
      if (size > maxKB * 1024) out.push({ file: f, bytes: size });
    } catch {
      /* ignore */
    }
  }
  return out.sort((a, b) => b.bytes - a.bytes);
}

/**
 * Install size of node_modules, and the size of each named top-level package.
 * @param {string} root
 * @param {string[]} [names]
 */
export function installSize(root, names = []) {
  const nm = path.join(root, 'node_modules');
  if (!fs.existsSync(nm)) return { total: null, packages: /** @type {Record<string, number>} */ ({}) };
  /** @type {Record<string, number>} */
  const packages = {};
  for (const n of names) {
    const p = path.join(nm, ...n.split('/'));
    if (fs.existsSync(p)) packages[n] = dirSize(fs.realpathSync(p));
  }
  return { total: dirSize(nm), packages };
}

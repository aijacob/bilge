import path from 'node:path';

/**
 * Convert any path to forward slashes so findings, globs and reports look the
 * same on Windows, macOS and Linux.
 * @param {string} p
 * @returns {string}
 */
export function toPosix(p) {
  return p.split(path.sep).join('/').replace(/\\/g, '/');
}

/**
 * Path of `abs` relative to `root`, always with forward slashes.
 * @param {string} root
 * @param {string} abs
 * @returns {string}
 */
export function rel(root, abs) {
  return toPosix(path.relative(root, abs));
}

/**
 * Join a project root and a forward-slash relative path into a native path.
 * @param {string} root
 * @param {string} posixRel
 * @returns {string}
 */
export function fromPosix(root, posixRel) {
  return path.join(root, ...posixRel.split('/'));
}

/**
 * True when `child` (a relative posix path) sits inside the relative posix dir.
 * @param {string} child
 * @param {string} dir
 */
export function isInside(child, dir) {
  if (dir === '' || dir === '.') return true;
  const d = dir.endsWith('/') ? dir : dir + '/';
  return child.startsWith(d);
}

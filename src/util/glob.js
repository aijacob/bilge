/**
 * Small glob matcher (no dependency). Supports `**`, `*`, `?`, `{a,b}` and
 * character classes. Patterns without a slash match against the basename at
 * any depth, the same way .gitignore treats them.
 */

/** @type {Map<string, RegExp>} */
const cache = new Map();

/**
 * @param {string} glob
 * @returns {RegExp}
 */
export function globToRegExp(glob) {
  const hit = cache.get(glob);
  if (hit) return hit;
  let g = glob.replace(/\\/g, '/');
  if (g.startsWith('./')) g = g.slice(2);
  const anchored = g.includes('/') && !g.startsWith('**/');
  if (g.startsWith('/')) g = g.slice(1);
  let re = '';
  let inGroup = 0;
  for (let i = 0; i < g.length; i++) {
    const c = g[i];
    if (c === '*') {
      if (g[i + 1] === '*') {
        // `**/` matches zero or more directories, trailing `**` matches anything
        if (g[i + 2] === '/') {
          re += '(?:.*/)?';
          i += 2;
        } else {
          re += '.*';
          i += 1;
        }
      } else {
        re += '[^/]*';
      }
    } else if (c === '?') {
      re += '[^/]';
    } else if (c === '{') {
      inGroup++;
      re += '(?:';
    } else if (c === '}' && inGroup > 0) {
      inGroup--;
      re += ')';
    } else if (c === ',' && inGroup > 0) {
      re += '|';
    } else if (c === '[') {
      const end = g.indexOf(']', i);
      if (end === -1) {
        re += '\\[';
      } else {
        re += '[' + g.slice(i + 1, end).replace(/^!/, '^') + ']';
        i = end;
      }
    } else if ('.+^$()|\\'.includes(c)) {
      re += '\\' + c;
    } else {
      re += c;
    }
  }
  const prefix = anchored ? '^' : '^(?:.*/)?';
  // A pattern that names a directory also matches everything below it.
  const out = new RegExp(prefix + re + '(?:/.*)?$');
  cache.set(glob, out);
  return out;
}

/**
 * @param {string} file relative posix path
 * @param {string[]} globs
 * @returns {string | undefined} the first glob that matched
 */
export function matchGlob(file, globs) {
  for (const g of globs) {
    if (globToRegExp(g).test(file)) return g;
  }
  return undefined;
}

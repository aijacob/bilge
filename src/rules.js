/**
 * @typedef {'error' | 'warning' | 'info'} Severity
 *
 * @typedef {object} Rule
 * @property {string} id
 * @property {Severity} severity default severity
 * @property {string} title one-line message
 * @property {string} why why it matters
 * @property {string} fix how to fix it
 * @property {'file'|'export'|'dependency'|null} removable what `bilge prune` can remove, or null
 */

/** @type {Rule[]} */
export const RULES = [
  {
    id: 'unused-file',
    severity: 'error',
    title: 'File is not reachable from any entry point',
    why: 'Dead files still get read by people, linted, type-checked and sometimes bundled. Agents copy patterns from them.',
    fix: 'Delete the file, or add it as an entry in your knip config if something loads it at runtime.',
    removable: 'file',
  },
  {
    id: 'unused-export',
    severity: 'warning',
    title: 'Export is never imported',
    why: 'An unused export keeps code alive that nothing calls and hides real dead code from the compiler.',
    fix: 'Remove the export, or the whole declaration when nothing in the file uses it.',
    removable: 'export',
  },
  {
    id: 'unused-type',
    severity: 'info',
    title: 'Exported type is never imported',
    why: 'Unused exported types widen the public surface and drift out of date.',
    fix: 'Remove the type export, or the type itself when nothing in the file uses it.',
    removable: 'export',
  },
  {
    id: 'unused-dependency',
    severity: 'error',
    title: 'Dependency is declared but never imported',
    why: 'Every unused dependency is install time, disk space, audit noise and supply chain exposure for nothing.',
    fix: 'Remove it with your package manager (npm uninstall, pnpm remove, yarn remove, bun remove).',
    removable: 'dependency',
  },
  {
    id: 'unused-devdependency',
    severity: 'warning',
    title: 'devDependency is declared but never used',
    why: 'Unused dev tooling slows every CI install and adds packages to audit.',
    fix: 'Remove it with your package manager.',
    removable: 'dependency',
  },
  {
    id: 'unlisted-dependency',
    severity: 'error',
    title: 'Package is imported but not declared in package.json',
    why: 'It only works because another package pulled it in. A lockfile change or a clean install can break the build.',
    fix: 'Add the package to dependencies (or devDependencies if only tooling uses it).',
    removable: null,
  },
  {
    id: 'unlisted-binary',
    severity: 'warning',
    title: 'Script runs a binary from a package that is not declared',
    why: 'The script depends on a global install or a transitive package and will fail on a clean machine.',
    fix: 'Add the package that provides the binary to devDependencies.',
    removable: null,
  },
  {
    id: 'unresolved-import',
    severity: 'warning',
    title: 'Import cannot be resolved',
    why: 'An import that points nowhere is a broken path or a missing file, and it makes the dead code analysis less certain.',
    fix: 'Fix the import path, or remove the import.',
    removable: null,
  },
  {
    id: 'dev-dependency-at-runtime',
    severity: 'error',
    title: 'devDependency is imported by production code',
    why: 'Production installs (npm ci --omit=dev) skip devDependencies, so this import fails at runtime.',
    fix: 'Move the package from devDependencies to dependencies.',
    removable: null,
  },
  {
    id: 'dependency-only-in-dev',
    severity: 'warning',
    title: 'Dependency is only used by tests, config or scripts',
    why: 'It ships to production installs of your package and its users without being needed there.',
    fix: 'Move the package from dependencies to devDependencies.',
    removable: null,
  },
  {
    id: 'duplicate-package',
    severity: 'info',
    title: 'Lockfile contains more than one version of a package',
    why: 'Duplicate versions add install size and can split singletons such as React or a logger into two copies.',
    fix: 'Align the version ranges that pull in each copy, then run your package manager dedupe command.',
    removable: null,
  },
  {
    id: 'heavy-package',
    severity: 'info',
    title: 'Heavy package with a lighter, well-known alternative',
    why: 'Large packages cost install time and, in front-end code, bundle size.',
    fix: 'Consider the suggested alternative. This is a suggestion only and bilge never changes it for you.',
    removable: null,
  },
  {
    id: 'large-image',
    severity: 'warning',
    title: 'Large unoptimized image in a source folder',
    why: 'Big PNG, JPEG, GIF or BMP files bloat the repo and often the shipped bundle.',
    fix: 'Compress it, resize it, or convert it to WebP or AVIF.',
    removable: null,
  },
];

/** @type {Map<string, Rule>} */
export const RULE_MAP = new Map(RULES.map((r) => [r.id, r]));

/** @type {Record<Severity, number>} */
export const SEVERITY_RANK = { info: 1, warning: 2, error: 3 };

/**
 * Suggestions for heavy packages. Shown as suggestions only.
 * @type {Record<string, string>}
 */
export const HEAVY_ALTERNATIVES = {
  moment: 'dayjs, date-fns, or Intl.DateTimeFormat',
  'moment-timezone': 'Intl.DateTimeFormat with timeZone, or date-fns-tz',
  lodash: 'lodash-es with per-method imports, or native array and object methods',
  underscore: 'native array and object methods',
  request: 'the built-in fetch (Node 18+) or undici',
  'request-promise': 'the built-in fetch (Node 18+)',
  'node-fetch': 'the built-in fetch (Node 18+)',
  'cross-fetch': 'the built-in fetch (Node 18+ and all current browsers)',
  bluebird: 'native Promise',
  q: 'native Promise',
  uuid: 'crypto.randomUUID()',
  classnames: 'clsx',
  'core-js': 'a narrower browserslist target so fewer polyfills are needed',
  jquery: 'native DOM APIs',
  rimraf: 'fs.rm(path, { recursive: true, force: true })',
  mkdirp: 'fs.mkdir(path, { recursive: true })',
  'left-pad': 'String.prototype.padStart',
  'object-assign': 'Object.assign',
  'es6-promise': 'native Promise',
};

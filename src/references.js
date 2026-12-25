import path from 'node:path';
import { readText } from './util/fs.js';
import { fromPosix } from './util/paths.js';

/**
 * bilge's second look at the project, on top of knip. It reads the files knip
 * does not follow (PHP, HTML, CSS, JSON, YAML, TOML) and the string literals in
 * code, and turns what it finds into evidence: "used" (exact path reference
 * from a non-code file or a config file) or "risky" (dynamic imports,
 * string-built paths, name mentions).
 */

const CODE_EXT = /\.(m|c)?(j|t)sx?$|\.(vue|svelte|astro|mdx)$/i;
const REF_EXT = /\.(php|phtml|html?|twig|liquid|hbs|handlebars|ejs|njk|pug|css|scss|sass|less|styl|pcss|json|jsonc|json5|ya?ml|toml|xml|webmanifest)$/i;
const LOCKFILES = new Set(['package-lock.json', 'npm-shrinkwrap.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lock']);
const CONFIG_NAME = /(^|\/)(\.?[\w-]+\.config\.[cm]?[jt]s|\.[\w-]+rc(\.[cm]?js|\.json|\.ya?ml)?|tsconfig[\w.-]*\.json|jsconfig\.json|app\.json|manifest\.json|vercel\.json|netlify\.toml)$/i;
const GENERIC_STEMS = new Set([
  'index', 'utils', 'util', 'helpers', 'helper', 'types', 'type', 'config', 'main', 'constants', 'common',
  'shared', 'styles', 'style', 'test', 'tests', 'mock', 'mocks', 'data', 'api', 'app', 'base', 'core',
  'default', 'module', 'client', 'server', 'store', 'theme', 'layout', 'page', 'button', 'input', 'model', 'models',
]);
const RESOLVE_EXT = ['', '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.cts', '.vue', '.svelte', '.astro', '.json'];

/**
 * @typedef {{file: string, line: number}} Loc
 * @typedef {{file: string, kind: 'code'|'ref', config: boolean, text: string}} Indexed
 * @typedef {{dir: string, glob?: string, at: Loc, how: string}} DynamicTarget
 *
 * @typedef {object} SourceIndex
 * @property {Indexed[]} files
 * @property {Map<string, Loc[]>} strings every string literal and url() value, with where it appears
 * @property {DynamicTarget[]} dynamic directories that dynamic imports may load from
 * @property {Map<string, Set<string>>} imports relative import specifiers per code file
 * @property {Set<string>} allFiles
 */

/**
 * @param {string} text
 * @param {number} index
 */
function lineAt(text, index) {
  let n = 1;
  for (let i = 0; i < index && i < text.length; i++) if (text.charCodeAt(i) === 10) n++;
  return n;
}

/**
 * @param {string} root
 * @param {string[]} files relative posix paths
 * @returns {SourceIndex}
 */
export function buildIndex(root, files) {
  /** @type {Indexed[]} */
  const indexed = [];
  /** @type {Map<string, Loc[]>} */
  const strings = new Map();
  /** @type {DynamicTarget[]} */
  const dynamic = [];
  /** @type {Map<string, Set<string>>} */
  const imports = new Map();

  for (const file of files) {
    const base = file.split('/').pop() || '';
    if (LOCKFILES.has(base)) continue;
    let isCode = CODE_EXT.test(file);
    const isRef = REF_EXT.test(file) || /(^|\/)\.[\w-]+rc$/.test(file);
    const noExt = !/\.[^/]+$/.test(base);
    if (!isCode && !isRef && !noExt) continue;
    let text = readText(fromPosix(root, file), 1024 * 1024);
    if (!text) continue;
    // Extensionless scripts with a node shebang (bin files, test helpers) are code.
    if (noExt && !isRef) {
      if (!/^#!.*\bnode\b/.test(text.slice(0, 200))) continue;
      isCode = true;
    }
    if (base === 'package.json') text = stripDependencyFields(text);
    const entry = { file, kind: /** @type {'code'|'ref'} */ (isCode ? 'code' : 'ref'), config: CONFIG_NAME.test(file) || base === 'package.json', text };
    indexed.push(entry);
    collectStrings(entry, strings);
    if (isCode) {
      collectDynamic(entry, dynamic);
      imports.set(file, collectImports(text));
    }
  }
  return { files: indexed, strings, dynamic, imports, allFiles: new Set(files) };
}

/**
 * package.json naturally names every dependency, so drop those fields before
 * searching it for references.
 * @param {string} text
 */
function stripDependencyFields(text) {
  try {
    const pkg = JSON.parse(text);
    for (const k of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies', 'bundleDependencies', 'bundledDependencies', 'resolutions', 'overrides', 'pnpm', 'peerDependenciesMeta', 'name', 'version']) {
      delete pkg[k];
    }
    return JSON.stringify(pkg, null, 1);
  } catch {
    return text;
  }
}

const STRING_RE = /(['"`])((?:\\.|(?!\1)[^\\\n]){1,300})\1/g;
const URL_RE = /url\(\s*(['"]?)([^'")\s]{1,300})\1\s*\)/g;
const HTML_ATTR_RE = /\b(?:src|href|data-src|content)\s*=\s*([^\s'">]{1,300})/g;

/**
 * @param {Indexed} entry
 * @param {Map<string, Loc[]>} strings
 */
function collectStrings(entry, strings) {
  const { text, file } = entry;
  const add = (/** @type {string} */ s, /** @type {number} */ idx) => {
    const v = s.trim();
    if (!v) return;
    const list = strings.get(v);
    const loc = { file, line: -idx - 1 }; // line is resolved lazily from the index
    if (list) {
      if (list.length < 20) list.push(loc);
    } else strings.set(v, [loc]);
  };
  for (const m of text.matchAll(STRING_RE)) {
    if (m[1] === '`' && m[2].includes('${')) continue;
    add(m[2], m.index ?? 0);
  }
  for (const m of text.matchAll(URL_RE)) add(m[2], m.index ?? 0);
  if (/\.(html?|php|phtml|twig|liquid|hbs|ejs|njk)$/i.test(file)) {
    for (const m of text.matchAll(HTML_ATTR_RE)) add(m[1], m.index ?? 0);
  }
}

/**
 * Resolve a lazily stored location.
 * @param {SourceIndex} index
 * @param {Loc} loc
 * @returns {Loc}
 */
export function resolveLoc(index, loc) {
  if (loc.line > 0) return loc;
  const f = index.files.find((x) => x.file === loc.file);
  return { file: loc.file, line: f ? lineAt(f.text, -loc.line - 1) : 0 };
}

/**
 * @param {Indexed} entry
 * @param {DynamicTarget[]} out
 */
function collectDynamic(entry, out) {
  const { text, file } = entry;
  const dir = path.posix.dirname(file);
  const push = (/** @type {string} */ prefix, /** @type {number} */ idx, /** @type {string} */ how, /** @type {string | undefined} */ glob = undefined) => {
    if (!prefix.startsWith('.') && !prefix.startsWith('/')) return; // package import, not ours
    const target = prefix.startsWith('/') ? prefix.slice(1) : path.posix.normalize(path.posix.join(dir, prefix));
    const tdir = prefix.endsWith('/') ? target.replace(/\/$/, '') : path.posix.dirname(target);
    out.push({ dir: tdir === '.' ? '' : tdir, glob, at: { file, line: lineAt(text, idx) }, how });
  };
  // import(`./locales/${lang}.js`) and require(`./x/${y}`)
  for (const m of text.matchAll(/\b(import|require)\s*\(\s*`([^`]*?)\$\{/g)) push(m[2], m.index ?? 0, `${m[1]}() with a template literal`);
  // import('./x/' + name)
  for (const m of text.matchAll(/\b(import|require)\s*\(\s*(['"])([^'"]*)\2\s*\+/g)) push(m[3], m.index ?? 0, `${m[1]}() with string concatenation`);
  // import.meta.glob('./pages/*.tsx')
  for (const m of text.matchAll(/\bimport\.meta\.glob(?:Eager)?\s*(?:<[^>]*>)?\s*\(\s*\[?\s*(['"`])([^'"`]+)\1/g)) {
    const g = m[2];
    const star = g.search(/[*{[]/);
    push(star === -1 ? g : g.slice(0, star), m.index ?? 0, 'import.meta.glob()', g);
  }
  // require.context('./components', true, /\.vue$/)
  for (const m of text.matchAll(/\brequire\.context\s*\(\s*(['"])([^'"]+)\1/g)) {
    const p = m[2].endsWith('/') ? m[2] : m[2] + '/';
    push(p, m.index ?? 0, 'require.context()');
  }
  // import(variable): unknown target, assume the importing file's own folder
  let variableImport = false;
  // Anything that is not a string literal: require(file), import(path.join(dir, name)), ...
  for (const m of text.matchAll(/(?<![\w$.])(import|require)\s*\(\s*([A-Za-z_$][\w$.]*)(\s*[,)(])/g)) {
    if (/^(require|module|exports)$/.test(m[2])) continue;
    variableImport = true;
    const expr = m[3].trim() === '(' ? `${m[2]}(...)` : m[2];
    push('./', m.index ?? 0, `${m[1]}(${expr}) with a variable`);
  }
  // A loader that lists a folder and then requires each entry:
  //   fs.readdirSync(path.join(__dirname, '..', 'controllers')).forEach(...require(file))
  if (variableImport && /\breaddir(Sync)?\s*\(|\bglob(Sync)?\s*\(/.test(text)) {
    const joins = /\bpath\.(?:join|resolve)\s*\(\s*(?:__dirname|import\.meta\.dirname)\s*((?:,\s*(['"])[^'"]*\2\s*)+)\)/g;
    for (const m of text.matchAll(joins)) {
      const parts = [...m[1].matchAll(/(['"])([^'"]*)\1/g)].map((x) => x[2]);
      push('./' + parts.join('/') + '/', m.index ?? 0, 'a folder listed with readdir whose entries are required one by one');
    }
    for (const m of text.matchAll(/(?:__dirname|import\.meta\.dirname)\s*\+\s*(['"])(\/[^'"]*)\1/g)) {
      push('.' + m[2].replace(/\/?$/, '/'), m.index ?? 0, 'a folder listed with readdir whose entries are required one by one');
    }
  }
}

/**
 * Relative import specifiers in a code file (static, dynamic with literals,
 * require, export from).
 * @param {string} text
 * @returns {Set<string>}
 */
export function collectImports(text) {
  /** @type {Set<string>} */
  const out = new Set();
  const re = /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|^[^\S\r\n]*import\s+|\bexport\s*\*\s*from\s*)(['"])([^'"\n]+)\1/gm;
  for (const m of text.matchAll(re)) out.add(m[2]);
  return out;
}

/**
 * Resolve an import specifier from `fromFile` to a project file, if possible.
 * @param {string} fromFile
 * @param {string} spec
 * @param {Set<string>} allFiles
 */
export function resolveSpecifier(fromFile, spec, allFiles) {
  if (!spec.startsWith('.')) return undefined;
  const base = path.posix.normalize(path.posix.join(path.posix.dirname(fromFile), spec.split('?')[0]));
  const stripped = base.replace(/\.(m|c)?js$/, '');
  for (const b of [base, stripped]) {
    for (const ext of RESOLVE_EXT) if (allFiles.has(b + ext)) return b + ext;
    for (const ext of RESOLVE_EXT.slice(1)) if (allFiles.has(`${b}/index${ext}`)) return `${b}/index${ext}`;
  }
  return undefined;
}

/**
 * Candidate resolutions of a path-like string found in `fromFile`.
 * @param {string} s
 * @param {string} fromFile
 * @param {string[]} wpRoots
 * @returns {string[]}
 */
function resolutions(s, fromFile, wpRoots) {
  let v = s.replace(/[?#].*$/, '').replace(/\\/g, '/');
  if (/^[a-z][a-z0-9+.-]*:/i.test(v) || v.startsWith('//')) return [];
  if (!/[./]/.test(v)) return [];
  const out = new Set();
  const dir = path.posix.dirname(fromFile);
  const norm = (/** @type {string} */ p) => {
    const n = path.posix.normalize(p);
    if (!n.startsWith('..')) out.add(n.replace(/^\.\//, ''));
  };
  if (v.startsWith('/')) {
    norm(v.slice(1));
    for (const w of wpRoots) norm(path.posix.join(w, v));
  } else {
    norm(path.posix.join(dir, v));
    norm(v);
    for (const w of wpRoots) norm(path.posix.join(w, v));
  }
  return [...out];
}

/**
 * @typedef {object} FileEvidence
 * @property {{loc: Loc, text: string}[]} usedBy exact references from non-code or config files
 * @property {string[]} risky reasons this file may be loaded at runtime
 */

/**
 * Evidence for each candidate file.
 * @param {SourceIndex} index
 * @param {string[]} candidates
 * @param {string[]} wpRoots
 * @returns {Map<string, FileEvidence>}
 */
export function fileEvidence(index, candidates, wpRoots) {
  /** @type {Map<string, FileEvidence>} */
  const out = new Map(candidates.map((c) => [c, { usedBy: [], risky: [] }]));
  const cand = new Set(candidates);
  const withoutExt = new Map();
  for (const c of candidates) {
    const noExt = c.replace(/\.[^./]+$/, '');
    if (!withoutExt.has(noExt)) withoutExt.set(noExt, c);
  }
  const fileKind = new Map(index.files.map((f) => [f.file, f]));

  // A reference only counts when it comes from a file that is itself alive, and
  // static import specifiers were already followed by knip.
  const counts = (/** @type {Loc} */ l, /** @type {string} */ s) => !cand.has(l.file) && !index.imports.get(l.file)?.has(s);
  for (const [s, locs] of index.strings) {
    for (const rawLoc of locs) {
      const from = fileKind.get(rawLoc.file);
      if (!from || !counts(rawLoc, s)) continue;
      for (const r of resolutions(s, rawLoc.file, wpRoots)) {
        const hit = cand.has(r) ? r : withoutExt.get(r);
        if (!hit || hit === rawLoc.file) continue;
        const ev = /** @type {FileEvidence} */ (out.get(hit));
        const loc = resolveLoc(index, rawLoc);
        if (from.kind === 'ref' || from.config) {
          ev.usedBy.push({ loc, text: s });
        } else {
          ev.risky.push(`string "${s}" at ${loc.file}:${loc.line} looks like a path to this file`);
        }
      }
    }
  }

  // Name mentions: a string that is the file name, or ends with /name.
  /** @type {Map<string, string[]>} */
  const byName = new Map();
  for (const c of candidates) {
    const base = c.split('/').pop() || c;
    const stem = base.replace(/\.[^.]+$/, '');
    // Generic names (index.js, utils.ts) appear everywhere, so they only count
    // through a full path match above, never through a bare name mention.
    if (GENERIC_STEMS.has(stem.toLowerCase())) continue;
    const names = [base];
    if (stem.length >= 4) names.push(stem);
    for (const n of new Set(names)) {
      const list = byName.get(n) || [];
      list.push(c);
      byName.set(n, list);
    }
  }
  for (const [s, locs] of index.strings) {
    const last = s.replace(/[?#].*$/, '').split('/').pop() || '';
    const hits = byName.get(last);
    if (!hits) continue;
    for (const c of hits) {
      const ev = /** @type {FileEvidence} */ (out.get(c));
      const realLoc = locs.find((l) => l.file !== c && counts(l, s));
      if (!realLoc || ev.usedBy.length) continue;
      const loc = resolveLoc(index, realLoc);
      const msg = `name mentioned in string "${s}" at ${loc.file}:${loc.line}`;
      if (!ev.risky.some((r) => r.includes(`at ${loc.file}:${loc.line}`))) ev.risky.push(msg);
    }
  }

  // Git-style executable subcommands (commander and similar): `pm-install.js`
  // next to a `pm` script that declares the subcommand 'install'.
  /** @type {Map<string, Indexed>} */
  const byStem = new Map();
  for (const f of index.files) byStem.set(f.file.replace(/\.[^./]+$/, ''), f);
  for (const c of candidates) {
    const dir = path.posix.dirname(c);
    const stem = (c.split('/').pop() || '').replace(/\.[^.]+$/, '');
    for (let i = stem.indexOf('-'); i > 0; i = stem.indexOf('-', i + 1)) {
      const prefix = stem.slice(0, i);
      const sub = stem.slice(i + 1);
      const parent = byStem.get(dir === '.' ? prefix : `${dir}/${prefix}`);
      if (!parent || parent.file === c) continue;
      if (new RegExp(`['"\`]${sub.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(parent.text)) {
        out.get(c)?.risky.push(`looks like the executable subcommand "${sub}" of ${parent.file}, which declares it`);
        break;
      }
    }
  }

  for (const d of index.dynamic) {
    // A variable import has no visible target, so it only flags files in the
    // importing file's own folder. Template and glob imports flag the folder
    // and everything below it.
    const shallow = d.how.includes('with a variable');
    if (cand.has(d.at.file)) continue;
    for (const c of candidates) {
      const cdir = path.posix.dirname(c) === '.' ? '' : path.posix.dirname(c);
      const inside = shallow ? cdir === d.dir : d.dir === '' || c.startsWith(d.dir + '/');
      if (inside) {
        out.get(c)?.risky.push(`${d.how} at ${d.at.file}:${d.at.line} may load files from ${d.dir || '.'}/`);
      }
    }
  }
  return out;
}

/**
 * Evidence that a package reported as unused is referenced by name from config,
 * HTML, PHP or code strings.
 * @param {SourceIndex} index
 * @param {string} name
 * @returns {string[]}
 */
export function dependencyMentions(index, name) {
  /** @type {string[]} */
  const out = [];
  for (const [s, locs] of index.strings) {
    if (s === name || s.startsWith(name + '/') || s.includes(`node_modules/${name}/`)) {
      for (const l of locs.slice(0, 3)) {
        const loc = resolveLoc(index, l);
        out.push(`"${s}" at ${loc.file}:${loc.line}`);
      }
    }
  }
  return out;
}

/**
 * Every place a name appears as a string literal, excluding `exceptFile`.
 * @param {SourceIndex} index
 * @param {string} name
 * @param {string} exceptFile
 */
export function stringMentions(index, name, exceptFile) {
  const locs = (index.strings.get(name) || []).filter((l) => l.file !== exceptFile);
  return locs.slice(0, 3).map((l) => resolveLoc(index, l));
}

/**
 * Group candidate files into clusters that import each other, so a dead file
 * and the dead helper only it imports are removed (and verified) together.
 * @param {SourceIndex} index
 * @param {string[]} files
 * @returns {string[][]}
 */
export function clusterFiles(index, files) {
  const set = new Set(files);
  /** @type {Map<string, string>} */
  const parent = new Map(files.map((f) => [f, f]));
  const find = (/** @type {string} */ x) => {
    let r = x;
    while (parent.get(r) !== r) r = /** @type {string} */ (parent.get(r));
    parent.set(x, r);
    return r;
  };
  for (const f of files) {
    for (const spec of index.imports.get(f) || []) {
      const t = resolveSpecifier(f, spec, index.allFiles);
      if (t && set.has(t)) parent.set(find(f), find(t));
    }
  }
  /** @type {Map<string, string[]>} */
  const groups = new Map();
  for (const f of files) {
    const r = find(f);
    groups.set(r, [...(groups.get(r) || []), f]);
  }
  return [...groups.values()].map((g) => g.sort());
}

import { loadProject } from './project.js';
import { runKnip, knipVersion } from './engine/knip.js';
import { listFiles, formatBytes } from './util/fs.js';
import { buildIndex, fileEvidence, dependencyMentions, stringMentions, resolveSpecifier } from './references.js';
import { conventionGlobs, FRAMEWORK_EXPORT_NAMES } from './frameworks.js';
import { keepReason, gitIgnored } from './keep.js';
import { matchGlob } from './util/glob.js';
import { RULE_MAP } from './rules.js';
import { lockfileVersions, duplicates, heavyPackages, largeImages, installSize } from './weight.js';

/**
 * @typedef {'likely'|'risky'|'kept'|'proven'} Confidence
 *
 * @typedef {object} Finding
 * @property {string} key stable identifier
 * @property {string} ruleId
 * @property {import('./rules.js').Severity} severity
 * @property {string} message
 * @property {string} file relative posix path
 * @property {number} [line]
 * @property {number} [col]
 * @property {string} [name] export or package name
 * @property {'dependencies'|'devDependencies'} [depType]
 * @property {'file'|'export'|'dependency'|null} target what prune could remove
 * @property {Confidence | null} confidence null for findings prune never acts on
 * @property {string[]} evidence
 * @property {{file: string, line?: number}[]} [locations] extra locations (import sites)
 *
 * @typedef {object} Analysis
 * @property {import('./project.js').Project} project
 * @property {import('./config.js').Config} config
 * @property {Finding[]} findings
 * @property {{file: string, by: string}[]} referenced files knip flagged that bilge found referenced, so kept as used
 * @property {{nodeModules: number | null, reclaimable: number, unusedDependencies: number}} weight
 * @property {string} engine
 * @property {import('./references.js').SourceIndex} index
 * @property {string[]} warnings
 */

/**
 * Run the full analysis. Writes nothing.
 * @param {string} root
 * @param {import('./config.js').Config} config
 * @returns {Analysis}
 */
export function analyze(root, config) {
  const project = loadProject(root);
  const files = listFiles(root);
  const timeoutMs = config.timeoutSeconds * 1000;
  const main = runKnip(root, { timeoutMs });
  const prod = config.production
    ? runKnip(root, { production: true, strict: true, include: ['dependencies', 'unlisted'], timeoutMs })
    : [];

  /** @type {Finding[]} */
  const findings = [];
  const add = (/** @type {Omit<Finding, 'severity'|'key'|'evidence'|'confidence'> & Partial<Finding>} */ f) => {
    const rule = /** @type {import('./rules.js').Rule} */ (RULE_MAP.get(f.ruleId));
    const level = config.rules[f.ruleId];
    if (level === 'off') return;
    findings.push({
      key: [f.ruleId, f.file, f.name || ''].join(':'),
      severity: level || rule.severity,
      evidence: [],
      confidence: null,
      ...f,
    });
  };

  /** @type {Map<string, Finding>} */
  const unlisted = new Map();
  for (const issue of main) {
    const file = String(issue.file);
    for (const it of asItems(issue.files)) {
      add({ ruleId: 'unused-file', file: it.name || file, message: `${it.name || file} is not imported by anything reachable from an entry point`, target: 'file' });
    }
    for (const it of asItems(issue.exports)) {
      add({ ruleId: 'unused-export', file, name: it.name, line: it.line, col: it.col, message: `export ${it.name} is never imported`, target: 'export' });
    }
    for (const it of asItems(issue.types)) {
      add({ ruleId: 'unused-type', file, name: it.name, line: it.line, col: it.col, message: `exported type ${it.name} is never imported`, target: 'export' });
    }
    for (const it of asItems(issue.dependencies)) {
      if (config.ignoreDependencies.includes(it.name)) continue;
      add({ ruleId: 'unused-dependency', file, name: it.name, line: it.line, col: it.col, depType: 'dependencies', message: `dependency ${it.name} is never imported`, target: 'dependency' });
    }
    for (const it of asItems(issue.devDependencies)) {
      if (config.ignoreDependencies.includes(it.name)) continue;
      add({ ruleId: 'unused-devdependency', file, name: it.name, line: it.line, col: it.col, depType: 'devDependencies', message: `devDependency ${it.name} is never used`, target: 'dependency' });
    }
    for (const it of asItems(issue.unlisted)) {
      if (config.ignoreDependencies.includes(it.name)) continue;
      const existing = unlisted.get(it.name);
      if (existing) existing.locations?.push({ file, line: it.line });
      else {
        const before = findings.length;
        add({ ruleId: 'unlisted-dependency', file, name: it.name, line: it.line, col: it.col, message: `${it.name} is imported but not listed in package.json`, target: null, locations: [{ file, line: it.line }] });
        if (findings.length > before) unlisted.set(it.name, findings[findings.length - 1]);
      }
    }
    for (const it of asItems(issue.unresolved)) {
      add({ ruleId: 'unresolved-import', file, name: it.name, line: it.line, col: it.col, message: `cannot resolve import "${it.name}"`, target: null });
    }
    for (const it of asItems(issue.binaries)) {
      add({ ruleId: 'unlisted-binary', file, name: it.name, line: it.line, col: it.col, message: `binary "${it.name}" is used in scripts but no declared package provides it`, target: null });
    }
  }

  // Production pass: packages imported by runtime code, and dependencies only tooling uses.
  const mainUnusedDeps = new Set(findings.filter((f) => f.target === 'dependency').map((f) => f.name));
  /** @type {Map<string, Finding>} */
  const devAtRuntime = new Map();
  for (const issue of prod) {
    const file = String(issue.file);
    for (const it of asItems(issue.unlisted)) {
      if (!(it.name in project.devDependencies) || it.name in project.dependencies) continue;
      if (config.ignoreDependencies.includes(it.name)) continue;
      const ex = devAtRuntime.get(it.name);
      if (ex) ex.locations?.push({ file, line: it.line });
      else {
        const before = findings.length;
        add({ ruleId: 'dev-dependency-at-runtime', file, name: it.name, line: it.line, col: it.col, message: `${it.name} is a devDependency but production code imports it`, target: null, locations: [{ file, line: it.line }] });
        if (findings.length > before) devAtRuntime.set(it.name, findings[findings.length - 1]);
      }
    }
    for (const it of asItems(issue.dependencies)) {
      if (mainUnusedDeps.has(it.name) || !(it.name in project.dependencies)) continue;
      if (config.ignoreDependencies.includes(it.name)) continue;
      add({ ruleId: 'dependency-only-in-dev', file, name: it.name, line: it.line, col: it.col, message: `${it.name} is in dependencies but only tests, config or scripts use it`, target: null });
    }
  }

  // bilge's own evidence on top of knip.
  const index = buildIndex(root, files);
  const conventions = conventionGlobs(project.frameworks);
  const fileFindings = findings.filter((f) => f.ruleId === 'unused-file');
  const evidence = fileEvidence(index, fileFindings.map((f) => f.file), project.wpRoots);
  const ignored = gitIgnored(root, fileFindings.map((f) => f.file));
  /** @type {{file: string, by: string}[]} */
  const referenced = [];

  const importSites = packageImportSites(index);
  const bundled = project.frameworks.some((fw) => BUNDLED.has(fw));

  for (const f of [...findings]) {
    if (f.ruleId === 'dependency-only-in-dev') {
      // knip's production pass misses implicit usage (JSX runtime, framework
      // binaries), so only report when bilge sees explicit imports and every one
      // of them is in a test, config or script file.
      const sites = importSites.get(/** @type {string} */ (f.name)) || [];
      if (!sites.length || sites.some((s) => !matchGlob(s, DEV_FILES))) {
        findings.splice(findings.indexOf(f), 1);
        continue;
      }
      f.evidence.push(`imported only from: ${sites.slice(0, 5).join(', ')}${sites.length > 5 ? ` and ${sites.length - 5} more` : ''}`);
    } else if (f.ruleId === 'dev-dependency-at-runtime') {
      // Only count import sites that really are runtime code.
      const runtime = (f.locations || []).filter((l) => !matchGlob(l.file, DEV_FILES));
      if (!runtime.length) {
        findings.splice(findings.indexOf(f), 1);
        continue;
      }
      f.locations = runtime;
      f.file = runtime[0].file;
      f.line = runtime[0].line;
      f.evidence.push('knip production pass: imported by a production file');
      if (bundled) {
        if (!config.rules[f.ruleId]) f.severity = 'warning';
        f.evidence.push(`this is a bundled app (${project.frameworks.join(', ')}); if the import is only in bundled client code it ships inside the bundle and works, but server code still needs it in dependencies`);
      }
    } else if (f.ruleId === 'unused-file') {
      const ev = evidence.get(f.file);
      const keep = keepReason(f.file, config.keep) || (ignored.has(f.file) ? 'git-ignored' : undefined);
      if (keep) {
        f.confidence = 'kept';
        f.evidence.push(`kept: ${keep}`);
        continue;
      }
      if (ev && ev.usedBy.length) {
        const by = ev.usedBy[0];
        referenced.push({ file: f.file, by: `${by.loc.file}:${by.loc.line} ("${by.text}")` });
        findings.splice(findings.indexOf(f), 1);
        continue;
      }
      const risky = [...(ev?.risky || [])];
      const conv = matchGlob(f.file, conventions);
      if (conv) risky.push(`matches the framework convention "${conv}" (${project.frameworks.join(', ')})`);
      f.evidence.push('knip: not reachable from any entry point');
      f.evidence.push(...risky);
      f.confidence = risky.length ? 'risky' : 'likely';
    } else if (f.target === 'export') {
      const keep = keepReason(f.file, config.keep);
      if (keep) {
        f.confidence = 'kept';
        f.evidence.push(`kept: ${keep}`);
        continue;
      }
      const risky = [];
      const name = /** @type {string} */ (f.name);
      const conv = matchGlob(f.file, conventions);
      if (conv && FRAMEWORK_EXPORT_NAMES.has(name)) risky.push(`"${name}" is read by name by the framework (convention "${conv}")`);
      for (const loc of stringMentions(index, name, f.file)) risky.push(`name appears as the string "${name}" at ${loc.file}:${loc.line}`);
      for (const d of index.dynamic) {
        if (d.how.includes('with a variable')) continue;
        if (d.dir === '' || f.file.startsWith(d.dir + '/')) risky.push(`${d.how} at ${d.at.file}:${d.at.line} may load this module and read its exports`);
      }
      f.evidence.push('knip: no import of this export found');
      f.evidence.push(...risky);
      f.confidence = risky.length ? 'risky' : 'likely';
    } else if (f.target === 'dependency') {
      const mentions = dependencyMentions(index, /** @type {string} */ (f.name));
      f.evidence.push('knip: no import, config reference or script usage found');
      for (const m of mentions) f.evidence.push(`package name referenced as ${m}`);
      f.confidence = mentions.length ? 'risky' : 'likely';
    }
  }

  // A dead file that is only imported by a risky dead file is risky too: if the
  // importer turns out to be loaded at runtime, so is everything it imports.
  const fileConf = new Map(findings.filter((f) => f.ruleId === 'unused-file').map((f) => [f.file, f]));
  let changed = true;
  while (changed) {
    changed = false;
    for (const f of fileConf.values()) {
      if (f.confidence !== 'risky') continue;
      for (const spec of index.imports.get(f.file) || []) {
        const target = resolveSpecifier(f.file, spec, index.allFiles);
        const t = target ? fileConf.get(target) : undefined;
        if (t && t.confidence === 'likely') {
          t.confidence = 'risky';
          t.evidence.push(`imported by ${f.file}, which may be loaded at runtime`);
          changed = true;
        }
      }
    }
  }

  // Weight report.
  const versions = lockfileVersions(root, project.lockfile);
  for (const d of duplicates(versions)) {
    add({ ruleId: 'duplicate-package', file: project.lockfile || 'package.json', name: d.name, message: `${d.name} is installed in ${d.versions.length} versions: ${d.versions.join(', ')}`, target: null });
  }
  for (const h of heavyPackages({ ...project.dependencies, ...project.devDependencies })) {
    add({ ruleId: 'heavy-package', file: 'package.json', name: h.name, message: `${h.name} has a lighter alternative: ${h.alternative}`, target: null });
  }
  for (const img of largeImages(root, files, config.maxImageKB)) {
    add({ ruleId: 'large-image', file: img.file, message: `${img.file} is ${formatBytes(img.bytes)} (limit ${config.maxImageKB} KB)`, target: null });
  }

  const unusedDepNames = findings.filter((f) => f.target === 'dependency' && f.confidence !== 'kept').map((f) => /** @type {string} */ (f.name));
  const size = installSize(root, unusedDepNames);
  // Never report on installed packages, whatever the engine returns.
  const inDeps = (/** @type {string} */ p) => p.split('/').includes('node_modules');
  for (const f of findings) if (f.locations) f.locations = f.locations.filter((l) => !inDeps(l.file));
  const visible = findings.filter(
    (f) => !matchGlob(f.file, config.ignore) && !(inDeps(f.file) && !(f.locations && f.locations.length)),
  );
  for (const f of visible) {
    if (inDeps(f.file) && f.locations?.length) {
      f.file = f.locations[0].file;
      f.line = f.locations[0].line;
    }
  }
  /** @type {string[]} */
  const warnings = [];
  const declaredCount = Object.keys(project.dependencies).length + Object.keys(project.devDependencies).length;
  if (size.total === null && declaredCount > 0) {
    warnings.push('node_modules is not installed. knip needs it to tell which package provides each binary and to load framework configs, so dependency findings may be wrong. Install first for an accurate report. (bilge prune always installs before analyzing.)');
  }

  return {
    project,
    config,
    findings: sortFindings(visible),
    referenced,
    weight: {
      nodeModules: size.total,
      reclaimable: Object.values(size.packages).reduce((a, b) => a + b, 0),
      unusedDependencies: unusedDepNames.length,
    },
    engine: `knip ${knipVersion()}`,
    index,
    warnings,
  };
}

const BUNDLED = new Set(['vite', 'next', 'astro', 'remix', 'nuxt']);

/** Files that only run in development: tests, config and scripts. */
export const DEV_FILES = [
  '**/*.{test,spec}.*', '**/*-{test,spec}.*', '**/test/**', '**/tests/**', '**/__tests__/**', '**/__mocks__/**',
  '**/e2e/**', '**/cypress/**', '**/playwright/**', '**/.storybook/**', '**/*.stories.*', '**/fixtures/**',
  '**/*.config.*', '**/.*rc.*', 'scripts/**', 'tools/**', 'bin/dev*',
];

/**
 * Package name of a bare import specifier, or undefined for relative paths and builtins.
 * @param {string} spec
 */
export function packageName(spec) {
  if (/^[./]/.test(spec) || spec.startsWith('node:') || spec.startsWith('#') || /^[a-z]+:/i.test(spec)) return undefined;
  const parts = spec.split('/');
  return spec.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
}

/**
 * Which files import each package.
 * @param {import('./references.js').SourceIndex} index
 * @returns {Map<string, string[]>}
 */
function packageImportSites(index) {
  /** @type {Map<string, string[]>} */
  const out = new Map();
  for (const [file, specs] of index.imports) {
    for (const s of specs) {
      const p = packageName(s);
      if (!p) continue;
      const list = out.get(p) || [];
      if (!list.includes(file)) list.push(file);
      out.set(p, list);
    }
  }
  return out;
}

/**
 * @param {unknown} v
 * @returns {import('./engine/knip.js').KnipItem[]}
 */
function asItems(v) {
  if (!Array.isArray(v)) return [];
  return v.map((x) => (typeof x === 'string' ? { name: x } : x)).filter((x) => x && typeof x.name === 'string');
}

const RANK = { error: 0, warning: 1, info: 2 };

/**
 * @param {Finding[]} findings
 */
function sortFindings(findings) {
  return findings.sort(
    (a, b) => RANK[a.severity] - RANK[b.severity] || a.ruleId.localeCompare(b.ruleId) || a.file.localeCompare(b.file) || (a.line || 0) - (b.line || 0),
  );
}

import fs from 'node:fs';
import path from 'node:path';
import { RULE_MAP } from './rules.js';
import { location } from './report/common.js';
import { colors, useColor } from './report/text.js';
import { keepReason } from './keep.js';
import { resolveSpecifier, dependencyMentions } from './references.js';
import { installSize, lockfileVersions } from './weight.js';
import { formatBytes } from './util/fs.js';
import { toPosix } from './util/paths.js';

/**
 * Why something looks unused, with the evidence. Writes nothing.
 * @param {import('./analyze.js').Analysis} a
 * @param {string} target a path (relative or absolute) or a package name
 * @param {{color?: boolean}} [opts]
 * @returns {{text: string, found: boolean}}
 */
export function explain(a, target, opts = {}) {
  const c = colors(opts.color ?? useColor());
  const root = a.project.root;
  const asPath = toPosix(path.relative(root, path.resolve(root, target)));
  const isPath = fs.existsSync(path.resolve(root, target)) && !asPath.startsWith('..');
  const out = [];

  const matches = a.findings.filter((f) =>
    isPath ? f.file === asPath || (f.locations || []).some((l) => l.file === asPath) : f.name === target,
  );
  out.push(c.bold(`bilge explain ${isPath ? asPath : target}`));
  out.push('');

  if (!matches.length) {
    const ref = a.referenced.find((r) => r.file === asPath);
    if (ref) out.push(`knip reported ${asPath} as unused, but bilge found a reference from ${ref.by}, so it counts as used.`);
    else out.push(`${isPath ? asPath : target} is not reported as unused.`);
  }

  for (const f of matches) {
    const rule = /** @type {import('./rules.js').Rule} */ (RULE_MAP.get(f.ruleId));
    out.push(`${c.bold(f.ruleId)} (${f.severity})  ${location(f)}${f.name && isPath ? `  ${f.name}` : ''}`);
    out.push(`  ${f.message}`);
    if (f.confidence) out.push(`  confidence: ${f.confidence}${confidenceNote(f.confidence)}`);
    out.push(`  why it matters: ${rule.why}`);
    out.push(`  fix: ${rule.fix}`);
    if (f.evidence.length) {
      out.push('  evidence:');
      for (const e of f.evidence) out.push(`    - ${e}`);
    }
    if (f.locations && f.locations.length) {
      out.push('  imported at:');
      for (const l of f.locations.slice(0, 10)) out.push(`    - ${location(/** @type {any} */ (l))}`);
    }
    out.push('');
  }

  if (isPath) {
    const keep = keepReason(asPath, a.config.keep);
    if (keep) out.push(`Keep rule: ${keep}. bilge never removes this path.`);
    const importers = [];
    for (const [file, specs] of a.index.imports) {
      for (const s of specs) if (resolveSpecifier(file, s, a.index.allFiles) === asPath) importers.push(file);
    }
    out.push(importers.length ? `Imported by: ${importers.slice(0, 10).join(', ')}` : 'Imported by: no file in the project imports it with a relative path.');
  } else {
    const declared = target in a.project.dependencies ? 'dependencies' : target in a.project.devDependencies ? 'devDependencies' : null;
    out.push(`Declared in: ${declared || 'not declared in package.json'}`);
    const mentions = dependencyMentions(a.index, target);
    out.push(mentions.length ? `Mentioned as a string at: ${mentions.join(', ')}` : 'Mentioned as a string: nowhere outside package.json');
    const size = installSize(root, [target]).packages[target];
    if (size !== undefined) out.push(`Installed size (top-level folder): ${formatBytes(size)}`);
    const versions = lockfileVersions(root, a.project.lockfile).get(target);
    if (versions) out.push(`Lockfile versions: ${[...versions].join(', ')}`);
  }
  return { text: out.join('\n') + '\n', found: matches.length > 0 };
}

/**
 * @param {string} conf
 */
function confidenceNote(conf) {
  switch (conf) {
    case 'likely':
      return ' (no references found; bilge prune will try removing it and keep the change only if every check passes)';
    case 'risky':
      return ' (something may load it at runtime; prune skips it unless you pass --accept risky)';
    case 'kept':
      return ' (protected by a keep rule; never removed)';
    default:
      return '';
  }
}

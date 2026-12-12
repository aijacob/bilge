import { summarize, location, GROUPS } from './common.js';
import { formatBytes } from '../util/fs.js';

/**
 * @param {boolean} on
 */
export function colors(on) {
  const w = (/** @type {string} */ code) => (/** @type {string} */ s) => (on ? `\u001b[${code}m${s}\u001b[0m` : s);
  return { red: w('31'), yellow: w('33'), green: w('32'), cyan: w('36'), dim: w('2'), bold: w('1'), magenta: w('35'), blue: w('34') };
}

export function useColor() {
  if (process.env.NO_COLOR) return false;
  if (process.env.FORCE_COLOR && process.env.FORCE_COLOR !== '0') return true;
  return Boolean(process.stdout.isTTY);
}

/**
 * @param {import('../analyze.js').Analysis} a
 * @param {{color?: boolean, version: string, limit?: number}} opts
 */
export function renderText(a, opts) {
  const c = colors(opts.color ?? useColor());
  const sevColor = { error: c.red, warning: c.yellow, info: c.blue };
  const confColor = { likely: c.cyan, risky: c.magenta, kept: c.dim, proven: c.green };
  const lines = [];
  const name = a.project.pkg.name || 'project';
  lines.push(`${c.bold('bilge')} ${opts.version}  ${c.dim(`report for ${name}  (${a.engine}, ${a.project.pm}, ${a.project.frameworks.join(' + ')})`)}`);
  lines.push('');
  for (const w of a.warnings) lines.push(c.yellow(`note: ${w}`), '');
  const limit = opts.limit ?? 40;
  for (const g of GROUPS) {
    const items = a.findings.filter((f) => g.rules.includes(f.ruleId));
    if (!items.length) continue;
    lines.push(c.bold(g.title));
    const locW = Math.min(48, Math.max(...items.map((f) => label(f).length)));
    for (const f of items.slice(0, limit)) {
      const conf = f.confidence ? confColor[f.confidence](f.confidence) : '';
      lines.push(
        `  ${sevColor[f.severity](f.severity.padEnd(7))} ${c.dim(f.ruleId.padEnd(25))} ${label(f).padEnd(locW)}  ${conf}`.trimEnd(),
      );
    }
    if (items.length > limit) lines.push(c.dim(`  ... and ${items.length - limit} more (use --json or --md for the full list)`));
    lines.push('');
  }
  const s = summarize(a.findings);
  lines.push(c.bold('Install weight'));
  lines.push(`  node_modules        ${a.weight.nodeModules === null ? c.dim('not installed') : formatBytes(a.weight.nodeModules)}`);
  if (a.weight.unusedDependencies) {
    lines.push(
      `  reclaimable         ${a.weight.reclaimable ? '~' + formatBytes(a.weight.reclaimable) : c.dim('unknown')} ${c.dim(`from ${a.weight.unusedDependencies} unused package(s), top-level only; prune measures the real number`)}`,
    );
  }
  if (a.referenced.length) {
    lines.push('');
    lines.push(c.dim(`${a.referenced.length} file(s) knip flagged are referenced from PHP, HTML, CSS or config and were kept as used (see bilge explain <file>).`));
  }
  lines.push('');
  const verdict = s.total === 0 ? c.green('Clean. Nothing to pump out.') : `${s.total} finding(s): ${c.red(`${s.error} error`)}, ${c.yellow(`${s.warning} warning`)}, ${c.blue(`${s.info} info`)}`;
  lines.push(`${c.bold('Summary')}  ${verdict}`);
  const removable = s.confidence.likely + s.confidence.risky;
  if (removable) {
    lines.push(
      `${c.bold('Removable')}  ${c.cyan(`${s.confidence.likely} likely`)}, ${c.magenta(`${s.confidence.risky} risky`)}${s.confidence.kept ? c.dim(`, ${s.confidence.kept} protected by keep rules`) : ''}`,
    );
    lines.push(c.dim('Next: run `bilge prune` to verify each removal with your own install, typecheck, lint, build and tests on a separate branch.'));
  }
  return lines.join('\n') + '\n';
}

/**
 * @param {import('../analyze.js').Finding} f
 */
function label(f) {
  if (f.target === 'export' || f.ruleId === 'unresolved-import') return `${location(f)}  ${f.name}`;
  if (f.name) return f.name + (f.locations && f.locations.length ? `  (${location(f.locations[0])}${f.locations.length > 1 ? ` +${f.locations.length - 1}` : ''})` : '');
  return location(f);
}

import { RULES, RULE_MAP } from '../rules.js';
import { summarize, location, GROUPS } from './common.js';
import { formatBytes } from '../util/fs.js';

/**
 * @param {import('../analyze.js').Analysis} a
 * @param {string} version
 */
export function renderJson(a, version) {
  return (
    JSON.stringify(
      {
        tool: 'bilge',
        version,
        engine: a.engine,
        project: { name: a.project.pkg.name, packageManager: a.project.pm, lockfile: a.project.lockfile, frameworks: a.project.frameworks },
        summary: summarize(a.findings),
        weight: a.weight,
        warnings: a.warnings,
        findings: a.findings.map((f) => ({
          rule: f.ruleId,
          severity: f.severity,
          message: f.message,
          file: f.file,
          line: f.line,
          name: f.name,
          confidence: f.confidence,
          evidence: f.evidence,
          locations: f.locations,
        })),
        referenced: a.referenced,
      },
      null,
      2,
    ) + '\n'
  );
}

/**
 * Markdown report, also used for the pull request comment.
 * @param {import('../analyze.js').Analysis} a
 * @param {string} version
 * @param {{heading?: string}} [opts]
 */
export function renderMarkdown(a, version, opts = {}) {
  const s = summarize(a.findings);
  const out = [];
  out.push(`### ${opts.heading || 'bilge report'}`);
  out.push('');
  if (!s.total) {
    out.push('No dead files, exports or dependencies found.');
  } else {
    out.push(`${s.total} finding(s): ${s.error} error, ${s.warning} warning, ${s.info} info.`);
  }
  out.push('');
  for (const w of a.warnings) out.push(`> Note: ${w}`, '');
  for (const g of GROUPS) {
    const items = a.findings.filter((f) => g.rules.includes(f.ruleId));
    if (!items.length) continue;
    out.push(`**${g.title}**`);
    out.push('');
    out.push('| Severity | Rule | Where | Name | Confidence |');
    out.push('| --- | --- | --- | --- | --- |');
    for (const f of items.slice(0, 100)) {
      out.push(`| ${f.severity} | \`${f.ruleId}\` | \`${location(f)}\` | ${f.name ? '`' + f.name + '`' : ''} | ${f.confidence || ''} |`);
    }
    if (items.length > 100) out.push(`| | | ${items.length - 100} more not shown | | |`);
    out.push('');
  }
  if (a.weight.nodeModules !== null) {
    out.push(`node_modules: ${formatBytes(a.weight.nodeModules)}${a.weight.reclaimable ? `, about ${formatBytes(a.weight.reclaimable)} in unused top-level packages` : ''}.`);
    out.push('');
  }
  out.push(`<sub>bilge ${version} with ${a.engine}. Run \`npx @aijacob/bilge explain <path or package>\` to see the evidence for any line.</sub>`);
  return out.join('\n') + '\n';
}

const SARIF_LEVEL = { error: 'error', warning: 'warning', info: 'note' };

/**
 * SARIF 2.1.0 for GitHub code scanning.
 * @param {import('../analyze.js').Analysis} a
 * @param {string} version
 * @param {string} [pathPrefix] project path inside the repository, for monorepos
 */
export function renderSarif(a, version, pathPrefix = '') {
  const prefix = pathPrefix && !pathPrefix.endsWith('/') ? pathPrefix + '/' : pathPrefix;
  const sarif = {
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    version: '2.1.0',
    runs: [
      {
        tool: {
          driver: {
            name: 'bilge',
            version,
            informationUri: 'https://github.com/aijacob/bilge',
            rules: RULES.map((r) => ({
              id: r.id,
              name: r.id.replace(/(^|-)(\w)/g, (_, __, ch) => ch.toUpperCase()),
              shortDescription: { text: r.title },
              fullDescription: { text: r.why },
              help: { text: `${r.why}\nFix: ${r.fix}`, markdown: `${r.why}\n\n**Fix:** ${r.fix}` },
              helpUri: `https://github.com/aijacob/bilge/blob/main/docs/rules.md#${r.id}`,
              defaultConfiguration: { level: SARIF_LEVEL[r.severity] },
            })),
          },
        },
        results: a.findings
          .filter((f) => f.confidence !== 'kept')
          .map((f) => ({
            ruleId: f.ruleId,
            ruleIndex: RULES.indexOf(/** @type {any} */ (RULE_MAP.get(f.ruleId))),
            level: SARIF_LEVEL[f.severity],
            message: { text: f.message + (f.confidence ? ` (confidence: ${f.confidence})` : '') },
            locations: [
              {
                physicalLocation: {
                  artifactLocation: { uri: prefix + f.file },
                  region: { startLine: f.line || 1, startColumn: f.col || 1 },
                },
              },
            ],
            partialFingerprints: { bilgeKey: f.key },
          })),
      },
    ],
  };
  return JSON.stringify(sarif, null, 2) + '\n';
}

import { SEVERITY_RANK } from '../rules.js';

/**
 * @param {import('../analyze.js').Finding[]} findings
 */
export function summarize(findings) {
  const by = { error: 0, warning: 0, info: 0 };
  const conf = { likely: 0, risky: 0, kept: 0, proven: 0 };
  for (const f of findings) {
    by[f.severity]++;
    if (f.confidence) conf[f.confidence]++;
  }
  return { total: findings.length, ...by, confidence: conf };
}

/**
 * Exit code for a list of findings and a fail-on threshold.
 * @param {import('../analyze.js').Finding[]} findings
 * @param {'error'|'warning'|'info'|'none'} failOn
 */
export function exitCodeFor(findings, failOn) {
  if (failOn === 'none') return 0;
  const min = SEVERITY_RANK[failOn];
  return findings.some((f) => f.confidence !== 'kept' && SEVERITY_RANK[f.severity] >= min) ? 1 : 0;
}

/**
 * @param {import('../analyze.js').Finding} f
 */
export function location(f) {
  return f.line ? `${f.file}:${f.line}` : f.file;
}

export const GROUPS = [
  { title: 'Unused code', rules: ['unused-file', 'unused-export', 'unused-type'] },
  { title: 'Dependencies', rules: ['unused-dependency', 'unused-devdependency', 'unlisted-dependency', 'unlisted-binary', 'dev-dependency-at-runtime', 'dependency-only-in-dev', 'unresolved-import'] },
  { title: 'Weight', rules: ['duplicate-package', 'heavy-package', 'large-image'] },
];

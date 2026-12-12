// Writes docs/rules.md from src/rules.js so the docs never drift from the code.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { RULES } from '../src/rules.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const removableText = {
  file: 'Yes. `bilge prune` deletes the file (together with any dead files only it imports) and keeps the change only if every check passes.',
  export: 'Yes. `bilge prune` deletes the declaration when nothing else in the file uses it, otherwise it removes only the `export` keyword. Default exports and multi-name statements are left for a human.',
  dependency: 'Yes. `bilge prune` removes it with your package manager, so the lockfile is updated too, then runs every check.',
};

const out = [
  '# Rules',
  '',
  'Every finding comes from one of these rules. Change a severity or turn a rule off in `bilge.config.json`:',
  '',
  '```json',
  '{ "rules": { "unused-type": "off", "unused-export": "error" } }',
  '```',
  '',
  'Severities: `error`, `warning`, `info`. The CLI exits with code 1 when any finding reaches `--fail-on` (default `error`).',
  '',
  '| Rule | Default | Prune can remove it |',
  '| --- | --- | --- |',
  ...RULES.map((r) => `| [\`${r.id}\`](#${r.id}) | ${r.severity} | ${r.removable ? 'yes' : 'no, report only'} |`),
  '',
];
for (const r of RULES) {
  out.push(`## ${r.id}`, '');
  out.push(`**${r.title}.** Default severity: \`${r.severity}\`.`, '');
  out.push(`Why it matters: ${r.why}`, '');
  out.push(`Fix: ${r.fix}`, '');
  out.push(`Removed by prune: ${r.removable ? removableText[r.removable] : 'No. This rule reports only.'}`, '');
}
out.push('## Confidence levels', '');
out.push('Findings that prune could remove also carry a confidence level:', '');
out.push('- `proven`: prune removed it and your install, typecheck, lint, build and test commands all still passed, and the test run loaded code next to it (same folder for files, the same file for exports). Only proven removals are committed by default.');
out.push('- `likely`: no references found, but no test touches that area, so a passing run proves little. Commit these with `--accept likely`.');
out.push('- `risky`: something may load it at runtime: a dynamic import with a template literal, concatenation, a variable, `import.meta.glob` or `require.context`, a `readdir` loader that requires each entry, a string that looks like its path, its name used as a string, a framework file convention, an import from another risky dead file, or (for packages) its name in a config file. Try these with `--accept risky`; checks still have to pass.');
out.push('- `kept`: protected by a keep rule. Never removed.', '');
out.push('Files that knip reports as unused but that bilge finds referenced from PHP, HTML, CSS `url()` or a config file are treated as used and are not reported at all. `bilge explain <file>` shows the reference.', '');
fs.writeFileSync(path.join(root, 'docs', 'rules.md'), out.join('\n'));

// The same table, shorter, between markers in the README.
const readmePath = path.join(root, 'README.md');
const readme = fs.readFileSync(readmePath, 'utf8');
const table = [
  '| Rule | Default | What it finds | Prune removes it |',
  '| --- | --- | --- | --- |',
  ...RULES.map((r) => `| [\`${r.id}\`](docs/rules.md#${r.id}) | ${r.severity} | ${r.title} | ${r.removable ? 'yes' : 'no'} |`),
].join('\n');
const next = readme.replace(/<!-- rules:start -->[\s\S]*<!-- rules:end -->/, `<!-- rules:start -->\n${table}\n<!-- rules:end -->`);
fs.writeFileSync(readmePath, next);
console.log('wrote docs/rules.md and the README rules table');

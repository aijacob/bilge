// House style checks for every tracked text file: no em dashes, no attribution
// trailers, and no hype words in docs. Run with `npm run lint`.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const TEXT = /\.(js|mjs|cjs|ts|jsx|tsx|json|md|yml|yaml|svg|html|css|txt)$|(^|\/)(LICENSE|\.gitignore)$/;
const HYPE = /\b(blazing(ly)?|revolutionary|seamless(ly)?|effortless(ly)?|game[- ]chang\w*|cutting[- ]edge|supercharg\w*|unleash\w*|magical|lightning[- ]fast|next[- ]level|world[- ]class|best[- ]in[- ]class)\b/i;
const ATTRIBUTION = /co-authored-by|generated (with|by) (claude|ai|chatgpt|copilot)/i;

const listed = spawnSync('git', ['ls-files', '-co', '--exclude-standard'], { cwd: root, encoding: 'utf8' });
const files = listed.stdout.split(/\r?\n/).filter((f) => f && TEXT.test(f) && !f.includes('node_modules/') && !f.endsWith('package-lock.json'));
/** @type {string[]} */
const problems = [];
for (const f of files) {
  if (f === 'scripts/check-text.js') continue;
  let text;
  try {
    text = fs.readFileSync(path.join(root, f), 'utf8');
  } catch {
    continue;
  }
  text.split(/\r?\n/).forEach((line, i) => {
    if (line.includes('—')) problems.push(`${f}:${i + 1}: em dash`);
    if (ATTRIBUTION.test(line)) problems.push(`${f}:${i + 1}: attribution line`);
    if (f.endsWith('.md') && HYPE.test(line)) problems.push(`${f}:${i + 1}: hype word "${line.match(HYPE)?.[0]}"`);
  });
}
if (problems.length) {
  console.error(problems.join('\n'));
  console.error(`\n${problems.length} problem(s)`);
  process.exit(1);
}
console.log(`text checks ok (${files.length} files)`);

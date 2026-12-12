// GitHub Action runner: one analysis, three outputs (log text, SARIF, Markdown
// for the pull request comment). Inputs arrive as BILGE_* environment variables.
import fs from 'node:fs';
import path from 'node:path';
import { analyze } from '../src/analyze.js';
import { loadConfig } from '../src/config.js';
import { renderText } from '../src/report/text.js';
import { renderMarkdown, renderSarif } from '../src/report/machine.js';
import { exitCodeFor } from '../src/report/common.js';
import { changesSince, filterIntroduced } from '../src/changed.js';
import { runFile } from '../src/util/exec.js';
import { VERSION } from '../src/cli.js';

const env = process.env;
const list = (/** @type {string | undefined} */ v) => (v || '').split(/[\n,]/).map((s) => s.trim()).filter(Boolean);
const output = (/** @type {string} */ k, /** @type {string | number} */ v) => {
  if (env.GITHUB_OUTPUT) fs.appendFileSync(env.GITHUB_OUTPUT, `${k}=${v}\n`);
};

let code = 2;
try {
  const root = path.resolve(env.BILGE_WORKING_DIRECTORY || '.');
  const config = loadConfig(root, {
    config: env.BILGE_CONFIG || undefined,
    failOn: /** @type {any} */ (env.BILGE_FAIL_ON || undefined),
    keep: list(env.BILGE_KEEP),
    ignore: list(env.BILGE_IGNORE),
    maxImageKB: env.BILGE_MAX_IMAGE_KB ? Number(env.BILGE_MAX_IMAGE_KB) : undefined,
    production: env.BILGE_PRODUCTION === 'false' ? false : undefined,
  });
  const a = analyze(root, config);

  const changedOnly = env.BILGE_CHANGED_ONLY === 'true' || (env.BILGE_CHANGED_ONLY === 'auto' && Boolean(env.BILGE_BASE_REF));
  let heading = 'bilge report';
  if (changedOnly) {
    if (!env.BILGE_BASE_REF) throw new Error('changed-only is true but no base-ref is set (and this is not a pull_request event).');
    const base = `origin/${env.BILGE_BASE_REF.replace(/^origin\//, '')}`;
    runFile('git', ['fetch', '--no-tags', '--quiet', 'origin', env.BILGE_BASE_REF.replace(/^origin\//, '')], { cwd: root });
    try {
      a.findings = filterIntroduced(a.findings, changesSince(root, base));
    } catch (e) {
      throw new Error(`${/** @type {Error} */ (e).message}\nbilge needs the branch history to compare against ${base}. Use actions/checkout with fetch-depth: 0.`);
    }
    heading = 'bilge: dead weight added in this pull request';
  }

  process.stdout.write(renderText(a, { color: true, version: VERSION }));
  const md = renderMarkdown(a, VERSION, { heading });
  fs.writeFileSync(env.BILGE_MD_FILE || 'bilge.md', md);
  if (env.BILGE_SARIF_FILE) {
    const pre = runFile('git', ['rev-parse', '--show-prefix'], { cwd: root });
    fs.writeFileSync(env.BILGE_SARIF_FILE, renderSarif(a, VERSION, pre.code === 0 ? pre.stdout.trim() : ''));
  }
  if (env.GITHUB_STEP_SUMMARY) fs.appendFileSync(env.GITHUB_STEP_SUMMARY, md);
  code = exitCodeFor(a.findings, config.failOn);
  output('findings', a.findings.length);
  output('errors', a.findings.filter((f) => f.severity === 'error').length);
} catch (e) {
  process.stderr.write(`bilge: ${/** @type {Error} */ (e).message}\n`);
  code = 2;
}
output('exit-code', code);
// Always exit 0 here; the action's last step applies the code after the SARIF
// upload and the comment have run.

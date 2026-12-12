import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { createRequire } from 'node:module';
import { loadConfig, ConfigError } from './config.js';
import { analyze } from './analyze.js';
import { ProjectError } from './project.js';
import { EngineError } from './engine/knip.js';
import { renderText, colors, useColor } from './report/text.js';
import { renderJson, renderMarkdown, renderSarif } from './report/machine.js';
import { exitCodeFor } from './report/common.js';
import { renderPruneText, renderPruneMarkdown } from './report/prune.js';
import { prune, PruneError } from './prune.js';
import { explain } from './explain.js';
import { changesSince, filterIntroduced, GitError } from './changed.js';
import { runFile } from './util/exec.js';

const require = createRequire(import.meta.url);
export const VERSION = require('../package.json').version;

const HELP = `bilge ${VERSION}
Pump out what your repo doesn't need.

Usage
  bilge [options]                   report dead files, exports and dependencies (writes nothing)
  bilge prune [options]             remove what your own checks prove is safe, on a new local branch
  bilge explain <path|package>      show why something looks unused, with the evidence

Report options
  --json | --md | --sarif           output format (default: readable text)
  --output <file>                   write the report to a file instead of stdout
  --fail-on <level>                 error, warning, info or none (default: error)
  --changed-since <ref>             only findings introduced since <ref> (for pull requests)

Prune options
  --accept <levels>                 confidence levels to commit: proven (default), likely, risky
  --skip <steps>                    verification steps to skip, for example lint,build
  --limit <n>                       try at most n removals
  --only <kinds>                    only try files, exports or deps (comma separated)
  --keep-worktree                   leave the temporary worktree on disk for inspection

Shared options
  --cwd <dir>                       project directory (default: current directory)
  --config <file>                   config file (default: bilge.config.json)
  --keep <glob>                     never touch matching paths (repeatable)
  --ignore <glob>                   hide findings for matching paths (repeatable)
  --max-image-kb <n>                large-image threshold (default: 500)
  --timeout <seconds>               limit per verification command (default: 600)
  --no-production                   skip the production pass
  --no-color                        plain output
  -h, --help                        show this help
  -v, --version                     show the version

Exit codes: 0 clean, 1 findings at or above --fail-on, 2 tool error.
Docs: https://github.com/aijacob/bilge`;

/**
 * @param {string[]} argv
 * @returns {Promise<number>}
 */
export async function main(argv) {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        json: { type: 'boolean' },
        md: { type: 'boolean' },
        sarif: { type: 'boolean' },
        output: { type: 'string' },
        'fail-on': { type: 'string' },
        'changed-since': { type: 'string' },
        accept: { type: 'string' },
        skip: { type: 'string' },
        limit: { type: 'string' },
        only: { type: 'string' },
        'keep-worktree': { type: 'boolean' },
        cwd: { type: 'string' },
        config: { type: 'string' },
        keep: { type: 'string', multiple: true },
        ignore: { type: 'string', multiple: true },
        'max-image-kb': { type: 'string' },
        timeout: { type: 'string' },
        'no-production': { type: 'boolean' },
        'no-color': { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
        version: { type: 'boolean', short: 'v' },
      },
    });
  } catch (e) {
    process.stderr.write(`bilge: ${/** @type {Error} */ (e).message}\nRun bilge --help for usage.\n`);
    return 2;
  }
  const v = parsed.values;
  if (v.help) {
    process.stdout.write(HELP + '\n');
    return 0;
  }
  if (v.version) {
    process.stdout.write(VERSION + '\n');
    return 0;
  }
  const [command = 'report', ...rest] = parsed.positionals;
  const color = v['no-color'] ? false : useColor();
  const c = colors(color);
  const root = path.resolve(v.cwd || process.cwd());

  try {
    if (!['report', 'prune', 'explain'].includes(command)) {
      throw new ConfigError(`Unknown command "${command}". Use report, prune or explain.`);
    }
    const formats = [v.json && 'json', v.md && 'md', v.sarif && 'sarif'].filter(Boolean);
    if (formats.length > 1) throw new ConfigError('Pick one of --json, --md or --sarif.');
    const config = loadConfig(root, {
      config: v.config,
      failOn: /** @type {any} */ (v['fail-on']),
      accept: v.accept ? /** @type {any} */ (v.accept.split(',').map((s) => s.trim()).filter(Boolean)) : undefined,
      keep: v.keep,
      ignore: v.ignore,
      maxImageKB: v['max-image-kb'] ? Number(v['max-image-kb']) : undefined,
      timeoutSeconds: v.timeout ? Number(v.timeout) : undefined,
      production: v['no-production'] ? false : undefined,
    });
    if (config.accept.includes('risky') && !config.accept.includes('likely')) config.accept.push('likely');

    if (command === 'explain') {
      const target = rest[0];
      if (!target) throw new ConfigError('Usage: bilge explain <path or package>');
      const a = analyze(root, config);
      process.stdout.write(explain(a, target, { color }).text);
      return 0;
    }

    if (command === 'prune') {
      const status = { proven: c.green, likely: c.cyan, risky: c.magenta, rejected: c.red, split: c.yellow };
      const log = (/** @type {string} */ line) => {
        const m = line.match(/^(\s+)(proven|likely|risky|rejected|split)(\s+)(.*)$/);
        const key = /** @type {keyof typeof status} */ (m?.[2]);
        process.stderr.write((m ? `${m[1]}${status[key](m[2])}${m[3]}${m[4]}` : c.dim(line)) + '\n');
      };
      process.stderr.write(`${c.bold('bilge prune')} ${c.dim(VERSION)}\n`);
      const r = prune(root, config, {
        log,
        keepWorktree: v['keep-worktree'],
        limit: v.limit ? Number(v.limit) : undefined,
        skipSteps: v.skip ? v.skip.split(',').map((s) => s.trim()) : undefined,
        only: v.only ? parseOnly(v.only) : undefined,
      });
      const text = v.json ? JSON.stringify(r, null, 2) + '\n' : v.md ? renderPruneMarkdown(r) : renderPruneText(r, { color });
      emit(text, v.output);
      return 0;
    }

    const a = analyze(root, config);
    if (v['changed-since']) {
      a.findings = filterIntroduced(a.findings, changesSince(root, v['changed-since']));
    }
    let text;
    if (v.json) text = renderJson(a, VERSION);
    else if (v.md) text = renderMarkdown(a, VERSION, { heading: v['changed-since'] ? 'bilge: dead weight added in this pull request' : undefined });
    else if (v.sarif) {
      const pre = runFile('git', ['rev-parse', '--show-prefix'], { cwd: root });
      text = renderSarif(a, VERSION, pre.code === 0 ? pre.stdout.trim() : '');
    } else text = renderText(a, { color: v.output ? false : color, version: VERSION });
    emit(text, v.output);
    return exitCodeFor(a.findings, config.failOn);
  } catch (e) {
    if (e instanceof ConfigError || e instanceof ProjectError || e instanceof EngineError || e instanceof GitError || e instanceof PruneError) {
      process.stderr.write(`${c.red('bilge:')} ${e.message}\n`);
      if (e instanceof PruneError) for (const l of e.details) process.stderr.write(c.dim(`  | ${l}\n`));
      return 2;
    }
    process.stderr.write(`${c.red('bilge: unexpected error')}\n${/** @type {Error} */ (e).stack}\n`);
    return 2;
  }
}

/**
 * @param {string} value
 */
function parseOnly(value) {
  const kinds = value.split(',').map((s) => s.trim()).filter(Boolean);
  for (const k of kinds) if (!['files', 'exports', 'deps'].includes(k)) throw new ConfigError(`--only accepts files, exports and deps, not "${k}"`);
  return kinds;
}

/**
 * @param {string} text
 * @param {string | undefined} output
 */
function emit(text, output) {
  if (output) {
    fs.mkdirSync(path.dirname(path.resolve(output)), { recursive: true });
    fs.writeFileSync(output, text);
  } else {
    process.stdout.write(text);
  }
}

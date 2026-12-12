import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyze } from './analyze.js';
import { loadProject, pmCommands, verificationSteps } from './project.js';
import { runShell, runFile, firstErrorLines } from './util/exec.js';
import { installSize } from './weight.js';
import { clusterFiles } from './references.js';
import { removeExports } from './edit.js';
import { fromPosix, toPosix } from './util/paths.js';
import { GitError } from './changed.js';

/**
 * @typedef {'proven'|'likely'|'risky'} Level
 *
 * @typedef {object} Batch
 * @property {'file'|'export'|'dependency'} kind
 * @property {import('./analyze.js').Finding[]} findings
 * @property {Level} level confidence the batch earns if every check passes
 *
 * @typedef {object} PruneResult
 * @property {string} branch
 * @property {string} base short sha the branch starts from
 * @property {{sha: string, subject: string, level: Level}[]} commits
 * @property {{label: string, step: string, command: string, lines: string[]}[]} rejected
 * @property {{label: string, level: string, reason: string}[]} skipped
 * @property {{label: string, reason: string}[]} manual
 * @property {{step: string, command: string}[]} steps
 * @property {number | null} sizeBefore node_modules bytes after the baseline install
 * @property {number | null} sizeAfter node_modules bytes at the end of the branch
 * @property {string[]} warnings
 * @property {string | null} worktree path when --keep-worktree was used
 * @property {boolean} branchKept
 * @property {number} attempted removals actually tried
 */

export class PruneError extends Error {
  /**
   * @param {string} message
   * @param {string[]} [details]
   */
  constructor(message, details = []) {
    super(message);
    this.details = details;
  }
}

/**
 * @param {string} cwd
 * @param {string[]} args
 */
function git(cwd, args) {
  const r = runFile('git', args, { cwd });
  if (r.code !== 0) throw new GitError(`git ${args.join(' ')} failed: ${(r.stderr || r.stdout).trim().split(/\r?\n/)[0]}`);
  return r.stdout.trim();
}

/**
 * Verify-and-prune. Works in a throwaway git worktree on a new local branch,
 * never in the user's working tree, and never pushes.
 * @param {string} root project root (may be a subfolder of the repository)
 * @param {import('./config.js').Config} config
 * @param {{log?: (line: string) => void, keepWorktree?: boolean, limit?: number, skipSteps?: string[], only?: string[], now?: Date}} [opts]
 * @returns {PruneResult}
 */
export function prune(root, config, opts = {}) {
  const log = opts.log || (() => {});
  const inside = runFile('git', ['rev-parse', '--is-inside-work-tree'], { cwd: root });
  if (inside.code !== 0 || inside.stdout.trim() !== 'true') throw new PruneError('bilge prune needs a git repository. Run `git init` and commit first.');
  if (runFile('git', ['rev-parse', '--verify', '--quiet', 'HEAD'], { cwd: root }).code !== 0) {
    throw new PruneError('The repository has no commits yet. Commit your work first; prune branches from HEAD.');
  }
  const repoRoot = git(root, ['rev-parse', '--show-toplevel']);
  const prefix = git(root, ['rev-parse', '--show-prefix']);
  const base = git(root, ['rev-parse', '--short', 'HEAD']);
  /** @type {string[]} */
  const warnings = [];
  if (git(root, ['status', '--porcelain', '--untracked-files=no'])) {
    warnings.push('You have uncommitted changes. Prune works from the last commit (HEAD), so they are not included.');
  }

  const branch = uniqueBranch(repoRoot, opts.now || new Date());
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bilge-'));
  const wt = path.join(tmp, 'worktree');
  git(repoRoot, ['worktree', 'add', '--quiet', '-b', branch, wt, 'HEAD']);
  const projectDir = prefix ? path.join(wt, ...prefix.replace(/\/$/, '').split('/')) : wt;
  log(`worktree  ${toPosix(wt)}`);
  log(`branch    ${branch} (from ${base})`);

  /** @type {PruneResult} */
  const result = {
    branch,
    base,
    commits: [],
    rejected: [],
    skipped: [],
    manual: [],
    steps: [],
    sizeBefore: null,
    sizeAfter: null,
    warnings,
    worktree: null,
    branchKept: false,
    attempted: 0,
  };

  try {
    const project = loadProject(projectDir);
    const skip = new Set(opts.skipSteps || []);
    const steps = verificationSteps(project, config.commands).filter((s) => !skip.has(s.step));
    result.steps = steps;
    const timeoutMs = config.timeoutSeconds * 1000;
    if (!steps.some((s) => s.step !== 'install')) {
      warnings.push('No typecheck, lint, build or test script was found, so nothing can prove a removal is safe. Every candidate stays at "likely" at best.');
    }

    // Baseline: the project must pass its own checks before anything is removed.
    const covDir = path.join(tmp, 'coverage');
    log('baseline  running ' + (steps.map((s) => s.step).join(', ') || 'no checks'));
    for (const s of steps) {
      const env = s.step === 'test' ? { NODE_V8_COVERAGE: covDir } : undefined;
      const r = runShell(s.command, { cwd: projectDir, env, timeoutMs });
      if (r.code !== 0) {
        throw new PruneError(
          `Baseline failed: \`${s.command}\` does not pass on ${base} before any change. bilge only removes code when every check passes, so fix that first, or skip the step with commands.${s.step}: false in bilge.config.json (or --skip ${s.step}).`,
          firstErrorLines(r, 12),
        );
      }
      log(`          ${s.step} ok (${(r.ms / 1000).toFixed(1)}s)`);
    }
    result.sizeBefore = installSize(projectDir).total;

    const analysis = analyze(projectDir, config);
    const testsRan = steps.some((s) => s.step === 'test');
    const loaded = testsRan ? coveredFiles(covDir, projectDir) : new Set();
    const loadedDirs = new Set([...loaded].map((f) => path.posix.dirname(f)));

    /** @type {(f: import('./analyze.js').Finding) => Level} */
    const levelOf = (f) => {
      if (f.confidence === 'risky') return 'risky';
      if (!testsRan || !loaded.size) return 'likely';
      if (f.target === 'file') return loadedDirs.has(path.posix.dirname(f.file)) ? 'proven' : 'likely';
      if (f.target === 'export') return loaded.has(f.file) ? 'proven' : 'likely';
      return 'proven';
    };
    const accepted = (/** @type {Level} */ l) => l === 'proven' || config.accept.includes(l);

    const kindName = { file: 'files', export: 'exports', dependency: 'deps' };
    const removable = analysis.findings.filter(
      (f) => f.target && f.confidence && f.confidence !== 'kept' && (!opts.only || opts.only.includes(kindName[f.target])),
    );
    /** @type {Batch[]} */
    const queue = [];

    // Files: cluster dead files that import each other so they go together.
    const files = removable.filter((f) => f.target === 'file');
    const fileByPath = new Map(files.map((f) => [f.file, f]));
    const tryFiles = [];
    for (const f of files) {
      const l = levelOf(f);
      if (accepted(l)) tryFiles.push(f.file);
      else result.skipped.push({ label: f.file, level: l, reason: skipReason(l, f) });
    }
    for (const group of clusterFiles(analysis.index, tryFiles)) {
      const fs_ = group.map((g) => /** @type {import('./analyze.js').Finding} */ (fileByPath.get(g)));
      queue.push({ kind: 'file', findings: fs_, level: worst(fs_.map(levelOf)) });
    }

    // Exports: one batch per file, split up again if the batch fails.
    /** @type {Map<string, import('./analyze.js').Finding[]>} */
    const exportsByFile = new Map();
    for (const f of removable.filter((x) => x.target === 'export')) {
      const l = levelOf(f);
      if (!accepted(l)) {
        result.skipped.push({ label: `${f.file} ${f.name}`, level: l, reason: skipReason(l, f) });
        continue;
      }
      exportsByFile.set(f.file, [...(exportsByFile.get(f.file) || []), f]);
    }
    for (const list of exportsByFile.values()) queue.push({ kind: 'export', findings: list, level: worst(list.map(levelOf)) });

    // Dependencies: one at a time, through the package manager.
    for (const f of removable.filter((x) => x.target === 'dependency')) {
      const l = levelOf(f);
      if (f.file !== 'package.json') {
        result.manual.push({ label: /** @type {string} */ (f.name), reason: `declared in ${f.file} (a workspace package); remove it with your workspace tooling` });
      } else if (!accepted(l)) {
        result.skipped.push({ label: /** @type {string} */ (f.name), level: l, reason: skipReason(l, f) });
      } else queue.push({ kind: 'dependency', findings: [f], level: l });
    }

    const verify = steps.filter((s) => s.step !== 'install');
    const install = steps.find((s) => s.step === 'install');
    const pm = pmCommands(project);
    let attempts = 0;
    const removedFiles = new Set();

    while (queue.length) {
      const batch = /** @type {Batch} */ (queue.shift());
      if (opts.limit && attempts >= opts.limit) {
        result.skipped.push({ label: describe(batch), level: batch.level, reason: `--limit ${opts.limit} reached` });
        continue;
      }
      if (batch.kind === 'export' && removedFiles.has(batch.findings[0].file)) continue;
      attempts++;
      const label = describe(batch);
      const t0 = Date.now();

      // Apply.
      let applied = true;
      /** @type {{step: string, command: string, lines: string[]} | null} */
      let failure = null;
      if (batch.kind === 'file') {
        for (const f of batch.findings) fs.rmSync(fromPosix(projectDir, f.file), { force: true });
      } else if (batch.kind === 'export') {
        const abs = fromPosix(projectDir, batch.findings[0].file);
        const er = removeExports(abs, batch.findings.map((f) => /** @type {string} */ (f.name)));
        for (const s of er.skipped) result.manual.push({ label: `${batch.findings[0].file} ${s.name}`, reason: s.reason });
        if (!er.changed) applied = false;
        else batch.findings = batch.findings.filter((f) => er.removed.includes(/** @type {string} */ (f.name)));
      } else {
        const name = /** @type {string} */ (batch.findings[0].name);
        const cmd = pm.remove(name);
        const r = runShell(cmd, { cwd: projectDir, timeoutMs });
        if (r.code !== 0) failure = { step: 'install', command: cmd, lines: firstErrorLines(r) };
      }
      if (!applied) continue;

      // Verify with the project's own checks.
      if (!failure) {
        for (const s of verify) {
          const r = runShell(s.command, { cwd: projectDir, timeoutMs });
          if (r.code !== 0) {
            failure = { step: s.step, command: s.command, lines: firstErrorLines(r) };
            break;
          }
        }
      }
      const secs = ((Date.now() - t0) / 1000).toFixed(1);

      if (failure) {
        git(projectDir, ['reset', '--quiet', '--hard', 'HEAD']);
        git(projectDir, ['clean', '-fdq', '--', '.']);
        if (batch.kind === 'dependency' && install) runShell(install.command, { cwd: projectDir, timeoutMs });
        if (batch.kind === 'export' && batch.findings.length > 1) {
          // One bad export should not sink the others: retry them one by one.
          log(`  split     ${label} failed ${failure.step}; retrying each export alone`);
          for (const f of [...batch.findings].reverse()) queue.unshift({ kind: 'export', findings: [f], level: levelOf(f) });
          continue;
        }
        result.rejected.push({ label, ...failure });
        log(`  rejected  ${label}  (${failure.step} failed, ${secs}s)`);
        continue;
      }

      // Keep: one commit per verified removal, with the user's own git identity.
      git(projectDir, ['add', '-A', '--', '.']);
      if (!git(projectDir, ['status', '--porcelain', '--', '.'])) continue;
      const msg = commitMessage(batch, verify);
      const c = runFile('git', ['commit', '--no-verify', '--quiet', '-m', msg.subject, '-m', msg.body], { cwd: projectDir });
      if (c.code !== 0) {
        throw new PruneError('git commit failed in the prune worktree. Check that git user.name and user.email are set for this repository.', firstErrorLines(c));
      }
      const sha = git(projectDir, ['rev-parse', '--short', 'HEAD']);
      result.commits.push({ sha, subject: msg.subject, level: batch.level });
      if (batch.kind === 'file') for (const f of batch.findings) removedFiles.add(f.file);
      log(`  ${batch.level.padEnd(8)}  ${label}  (${secs}s, ${sha})`);
    }

    result.attempted = attempts;
    result.sizeAfter = installSize(projectDir).total;
  } finally {
    result.branchKept = result.commits.length > 0;
    if (opts.keepWorktree) {
      result.worktree = toPosix(wt);
    } else {
      cleanupWorktree(repoRoot, wt, tmp);
      if (!result.branchKept) runFile('git', ['branch', '-D', branch], { cwd: repoRoot });
    }
  }
  return result;
}

/**
 * @param {string} repoRoot
 * @param {string} wt
 * @param {string} tmp
 */
function cleanupWorktree(repoRoot, wt, tmp) {
  const r = runFile('git', ['worktree', 'remove', '--force', wt], { cwd: repoRoot });
  if (r.code !== 0) {
    // Windows can hold file locks briefly after child processes exit.
    try {
      fs.rmSync(wt, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
    } catch {
      /* left for git worktree prune */
    }
    runFile('git', ['worktree', 'prune'], { cwd: repoRoot });
  }
  try {
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  } catch {
    /* temp dir cleanup is best effort */
  }
}

/**
 * @param {string} repoRoot
 * @param {Date} now
 */
export function uniqueBranch(repoRoot, now) {
  const pad = (/** @type {number} */ n) => String(n).padStart(2, '0');
  const date = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  let name = `bilge/prune-${date}`;
  for (let i = 2; runFile('git', ['rev-parse', '--verify', '--quiet', `refs/heads/${name}`], { cwd: repoRoot }).code === 0; i++) {
    name = `bilge/prune-${date}-${i}`;
  }
  return name;
}

/**
 * Files the test run loaded, from V8 coverage output.
 * @param {string} covDir
 * @param {string} projectDir
 * @returns {Set<string>}
 */
export function coveredFiles(covDir, projectDir) {
  /** @type {Set<string>} */
  const out = new Set();
  let entries = [];
  try {
    entries = fs.readdirSync(covDir).filter((f) => f.endsWith('.json'));
  } catch {
    return out;
  }
  const real = fs.realpathSync(projectDir);
  const bases = [...new Set([projectDir, real])];
  for (const e of entries) {
    let data;
    try {
      data = JSON.parse(fs.readFileSync(path.join(covDir, e), 'utf8'));
    } catch {
      continue;
    }
    for (const r of data.result || []) {
      if (typeof r.url !== 'string' || !r.url.startsWith('file:')) continue;
      let p;
      try {
        p = fileURLToPath(r.url.split('?')[0]);
      } catch {
        continue;
      }
      for (const b of bases) {
        const rel = toPosix(path.relative(b, p));
        if (!rel.startsWith('..') && !path.isAbsolute(rel) && !rel.includes('node_modules/')) {
          out.add(rel);
          break;
        }
      }
    }
  }
  return out;
}

/**
 * @param {Level[]} levels
 * @returns {Level}
 */
function worst(levels) {
  if (levels.includes('risky')) return 'risky';
  if (levels.includes('likely')) return 'likely';
  return 'proven';
}

/**
 * @param {Level} l
 * @param {import('./analyze.js').Finding} f
 */
function skipReason(l, f) {
  if (l === 'risky') return (f.evidence.find((e) => !e.startsWith('knip:')) || 'may be loaded at runtime') + ' (pass --accept risky to try it)';
  return 'no test loads this area, so a passing run would not prove much (pass --accept likely to try it)';
}

/**
 * @param {Batch} b
 */
function describe(b) {
  if (b.kind === 'file') {
    return b.findings.length === 1 ? `remove ${b.findings[0].file}` : `remove ${b.findings[0].file} (+${b.findings.length - 1} it imports)`;
  }
  if (b.kind === 'export') return `${b.findings[0].file}: drop ${b.findings.map((f) => f.name).join(', ')}`;
  return `${b.findings[0].depType === 'devDependencies' ? 'devDependency' : 'dependency'} ${b.findings[0].name}`;
}

/**
 * @param {Batch} b
 * @param {{step: string, command: string}[]} verify
 */
function commitMessage(b, verify) {
  const checks = verify.length ? verify.map((s) => s.command).join(', ') : 'no checks configured';
  const lines = [];
  let subject;
  if (b.kind === 'file') {
    const files = b.findings.map((f) => f.file);
    subject = files.length === 1 ? `chore(bilge): remove unused file ${files[0]}` : `chore(bilge): remove ${files.length} unused files starting at ${files[0]}`;
    lines.push('Removed files:', ...files.map((f) => `- ${f}`));
  } else if (b.kind === 'export') {
    const names = b.findings.map((f) => f.name);
    const file = b.findings[0].file;
    subject = names.length === 1 ? `refactor(bilge): remove unused export ${names[0]} from ${file}` : `refactor(bilge): remove ${names.length} unused exports from ${file}`;
    lines.push(`Removed exports from ${file}:`, ...names.map((n) => `- ${n}`));
  } else {
    const f = b.findings[0];
    const kind = f.depType === 'devDependencies' ? 'devDependency' : 'dependency';
    subject = `chore(deps): remove unused ${kind} ${f.name}`;
    lines.push(`Removed ${kind} ${f.name} from package.json and the lockfile.`);
  }
  lines.push('', `Verified with: ${checks}`, `Confidence: ${b.level}`);
  return { subject, body: lines.join('\n') };
}

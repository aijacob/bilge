import { colors, useColor } from './text.js';
import { formatBytes } from '../util/fs.js';

/**
 * @param {import('../prune.js').PruneResult} r
 * @param {{color?: boolean}} [opts]
 */
export function renderPruneText(r, opts = {}) {
  const c = colors(opts.color ?? useColor());
  const out = [];
  out.push('');
  for (const w of r.warnings) out.push(c.yellow(`note: ${w}`));
  if (r.warnings.length) out.push('');

  out.push(c.bold(r.branchKept ? `Kept ${r.commits.length} removal(s) on ${r.branch}` : 'Kept 0 removals'));
  for (const k of r.commits) out.push(`  ${c.green(k.sha)}  ${k.subject}  ${c.dim(k.level)}`);
  if (!r.commits.length) out.push(c.dim('  none'));
  out.push('');

  if (r.rejected.length) {
    out.push(c.bold(`Rejected ${r.rejected.length} (a check failed, so the change was rolled back)`));
    for (const x of r.rejected) {
      out.push(`  ${c.red('x')} ${x.label}`);
      out.push(c.dim(`      ${x.step}: ${x.command}`));
      for (const l of x.lines) out.push(c.dim(`      | ${l}`));
    }
    out.push('');
  }
  if (r.skipped.length) {
    out.push(c.bold(`Not tried ${r.skipped.length}`));
    for (const s of r.skipped.slice(0, 30)) out.push(`  ${c.magenta(s.level.padEnd(6))} ${s.label}  ${c.dim(s.reason)}`);
    if (r.skipped.length > 30) out.push(c.dim(`  ... and ${r.skipped.length - 30} more`));
    out.push('');
  }
  if (r.manual.length) {
    out.push(c.bold(`Left for a human ${r.manual.length}`));
    for (const m of r.manual.slice(0, 30)) out.push(`  ${m.label}  ${c.dim(m.reason)}`);
    out.push('');
  }

  out.push(c.bold('Size'));
  if (r.sizeBefore !== null && r.sizeAfter !== null) {
    const saved = r.sizeBefore - r.sizeAfter;
    out.push(`  node_modules  ${formatBytes(r.sizeBefore)} -> ${formatBytes(r.sizeAfter)}  (${saved > 0 ? c.green('saved ' + formatBytes(saved)) : 'no change'})`);
  } else {
    out.push(c.dim('  node_modules not installed'));
  }
  out.push('');
  out.push(c.dim(`Checks: ${r.steps.map((s) => s.command).join(", ") || "none found"}`));
  if (r.branchKept) {
    out.push('');
    out.push('Review it:');
    out.push(`  git log --stat ${r.base}..${r.branch}`);
    out.push(`  git diff ${r.base}...${r.branch}`);
    out.push('Undo one removal: git revert <sha> on that branch. Merge when you are happy; bilge never pushes.');
  } else {
    out.push(
      c.dim(
        r.attempted
          ? 'No removal passed every check, so no branch was kept.'
          : 'Nothing was safe to try at the accepted confidence levels, so no branch was kept. See "Not tried" above.',
      ),
    );
  }
  if (r.worktree) out.push(c.dim(`Worktree kept at ${r.worktree} (remove it with: git worktree remove "${r.worktree}")`));
  return out.join('\n') + '\n';
}

/**
 * @param {import('../prune.js').PruneResult} r
 */
export function renderPruneMarkdown(r) {
  const out = [`### bilge prune: ${r.branch}`, ''];
  out.push(`Kept ${r.commits.length}, rejected ${r.rejected.length}, not tried ${r.skipped.length}.`, '');
  if (r.commits.length) {
    out.push('| Commit | Change | Confidence |', '| --- | --- | --- |');
    for (const k of r.commits) out.push(`| \`${k.sha}\` | ${k.subject} | ${k.level} |`);
    out.push('');
  }
  if (r.rejected.length) {
    out.push('**Rejected**', '');
    for (const x of r.rejected) out.push(`- ${x.label}: \`${x.command}\` failed`, '  ```', ...x.lines.map((l) => '  ' + l), '  ```');
    out.push('');
  }
  if (r.sizeBefore !== null && r.sizeAfter !== null) out.push(`node_modules: ${formatBytes(r.sizeBefore)} to ${formatBytes(r.sizeAfter)}.`);
  return out.join('\n') + '\n';
}

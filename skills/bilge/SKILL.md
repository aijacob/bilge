---
name: bilge
description: Find and safely remove dead files, unused exports and unused dependencies in a JavaScript or TypeScript project. Use when asked to clean up dead code or bloat.
---

# bilge: remove dead weight, with proof

bilge reports dead files, unused exports and unused dependencies, then removes only what the project's own install, typecheck, lint, build and test commands prove is safe. Every kept removal is one commit on a local branch named `bilge/prune-<date>`. It never touches the working tree or the current branch, and never pushes.

## How to run it

Use the first command that works:

1. `node "${CLAUDE_PLUGIN_ROOT}/cli/bilge.js"` (the copy bundled with this plugin)
2. `npx --no-install bilge` (a copy installed in the project)
3. `npx @aijacob/bilge@latest`

Run every command from the project root (the folder with `package.json`). Add `--cwd <dir>` for a package inside a monorepo.

## Steps

1. **Make sure dependencies are installed.** If `node_modules` is missing, run the project's install command first (`npm ci`, `pnpm install`, `yarn install` or `bun install`). Without it the dependency findings can be wrong, and bilge says so in a note.

2. **Report.** Run `bilge` (report only, writes nothing). Summarise the findings for the user in a few lines, grouped as: dead files, unused exports, dependency problems, and weight. Mention how many are `likely` and how many are `risky`. Do not delete anything yourself based on the report.

3. **Explain anything the user asks about.** `bilge explain <path or package>` prints the evidence for one item: why it looks unused, what references were found, and any keep rule.

4. **Commit or stash first.** Prune branches from the last commit (HEAD). If `git status` shows uncommitted work, tell the user it will not be included and ask whether to commit first.

5. **Prune.** With the user's go-ahead, run `bilge prune`. It creates a temporary git worktree, runs the project's checks once as a baseline, then tries each removal and keeps it only if every check still passes. By default only `proven` removals are committed. If the user wants more, offer `--accept likely`; offer `--accept risky` only when they understand those files may be loaded at runtime (checks still have to pass). Useful flags: `--only files,exports,deps`, `--skip lint`, `--limit <n>`.

   If the baseline fails, prune stops before changing anything. Show the user the failing command and its output. Do not work around it by editing their code; suggest fixing the failure or skipping that step with `--skip <step>`.

6. **Review the branch with the user.** Show `git log --stat <base>..<branch>` (prune prints both) and walk through each commit: what was removed and which checks verified it. Point out anything rejected and why (prune prints the failing command and its first error lines), and anything left for a human. To undo a single removal, `git revert <sha>` on the prune branch.

7. **Let the user decide.** Merging the branch, pushing it or opening a pull request is the user's call. Do not do any of these unless they ask.

## Rules

- Never delete files, exports or dependencies outside the prune branch. All removals go through `bilge prune`.
- Never edit the user's code to make a removal pass its checks.
- Never use `--accept risky` without the user asking for it.
- Files under `.github/`, migrations, `.env` files, public assets, licenses, git-ignored files and anything in the config `keep` list are never removed.

## Configuration

`bilge.config.json` at the project root (schema: `https://raw.githubusercontent.com/aijacob/bilge/main/schema/bilge.config.schema.json`):

```json
{
  "keep": ["src/legacy/**"],
  "ignoreDependencies": ["@types/node"],
  "commands": { "lint": false, "test": "npm run test:unit" },
  "accept": ["proven"]
}
```

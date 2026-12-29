<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/logo-dark.svg">
    <img src="assets/logo.svg" alt="bilge" width="340">
  </picture>
</p>

<p align="center"><strong>Pump out what your repo doesn't need.</strong></p>

<p align="center">
  <a href="https://github.com/aijacob/bilge/actions/workflows/ci.yml"><img src="https://github.com/aijacob/bilge/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://www.npmjs.com/package/@aijacob/bilge"><img src="https://img.shields.io/npm/v/@aijacob/bilge.svg" alt="npm"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache_2.0-blue.svg" alt="Apache 2.0 license"></a>
</p>

bilge finds dead files, unused exports and unused dependencies in JavaScript and TypeScript projects, then removes only what your own install, typecheck, lint, build and tests prove is safe. Each kept removal is its own commit on a local branch, so you can review it and revert any one of them. It never touches your working tree or current branch, and it never pushes.

It is built for projects that pile up dead weight, which is most of them, and especially AI-assisted ones: agents add packages and helper files and rarely clean up.

![bilge prune on the bundled node-app fixture](assets/hero.png)

<sub>A real `bilge prune --accept likely,risky` run on the bundled `node-app` fixture: three proven removals, one likely, and a plugin loaded by a template-literal `import()` that the fixture's own test caught and rolled back.</sub>

## Quick start

```sh
npx @aijacob/bilge            # report: dead files, exports, dependencies, install weight (writes nothing)
npx @aijacob/bilge prune      # verify each removal with your checks, keep the ones that pass, on a new branch
npx @aijacob/bilge explain src/utils/old.ts   # why does this look unused?
```

Run it from the folder with `package.json`, after installing dependencies. Then review:

```sh
git log --stat main..bilge/prune-2026-12-12
```

Merge the branch, cherry-pick from it, or delete it. Undo one removal with `git revert <sha>` on that branch.

## How prune works

1. Creates `bilge/prune-<date>` in a temporary git worktree, starting from your last commit.
2. Runs your checks once as a baseline: the frozen install for your package manager, then the `typecheck`, `lint`, `build` and `test` scripts from `package.json`. If the baseline fails, prune stops before changing anything.
3. Tries each removal: dead files (files that only import each other are removed together), unused exports (the whole declaration when nothing else in the file uses it, otherwise just the `export` keyword), and unused dependencies (through your package manager, so the lockfile is updated).
4. Reruns the checks. If they pass, the removal is committed on the branch with your git identity. If anything fails, it is rolled back and listed with the failing command and its first error lines.
5. Reports what was kept, rejected and skipped, and the node_modules size before and after.

### Confidence levels

| Level | Meaning | Committed by default |
| --- | --- | --- |
| `proven` | Removed, every check still passed, and the baseline test run loaded code next to it (same folder for files, the same file for exports). | yes |
| `likely` | No references found, but no test touches that area, so a passing run proves little. | no, use `--accept likely` |
| `risky` | Something may load it at runtime: a dynamic import, a string that looks like its path, a framework file convention, a `readdir` loader, or (for a package) its name in a config file. | no, use `--accept risky` |
| `kept` | Protected by a keep rule. | never |

Checks still have to pass at every level. `--accept` only decides what is tried.

## Install

### CLI

```sh
npx @aijacob/bilge         # no install
npm install --save-dev @aijacob/bilge
pnpm add -D @aijacob/bilge
yarn add -D @aijacob/bilge
bun add -d @aijacob/bilge
```

The package is `@aijacob/bilge` on npm; it installs a command named `bilge`, so after a local install `npx bilge` works too. Node 20.19 or later (or 22.12 and later). Works on Windows, macOS and Linux. npm, pnpm, yarn (classic and berry) and bun projects are supported.

### Agent skill

The skill tells an agent to run the report, then prune, then review the branch with you, and never to delete anything outside the prune branch. Copy `skills/bilge` into your agent's skills folder. For Claude Code:

```sh
git clone --depth 1 https://github.com/aijacob/bilge.git
mkdir -p ~/.claude/skills && cp -r bilge/skills/bilge ~/.claude/skills/
```

PowerShell:

```powershell
git clone --depth 1 https://github.com/aijacob/bilge.git
New-Item -ItemType Directory -Force "$HOME\.claude\skills" | Out-Null
Copy-Item -Recurse bilge\skills\bilge "$HOME\.claude\skills\"
```

Put it in `.claude/skills/` inside a repository instead to share it with everyone who works on that repository.

### Claude Code plugin

```text
/plugin marketplace add aijacob/bilge
/plugin install bilge@bilge
```

This adds `/bilge:bilge` (report, then offer to prune and review) and `/bilge:bilge-prune` (prune and walk through the branch). Arguments after the command are passed to prune, for example `/bilge:bilge-prune --accept likely`.

### GitHub Action

On pull requests the action reports only what the pull request introduced (new dead files, new unused exports, newly added unused dependencies), not the whole backlog, so it stays useful on large repositories. It can upload SARIF to code scanning and keep one pull request comment up to date instead of adding a new one on every push.

```yaml
name: bilge
on: pull_request

permissions:
  contents: read
  pull-requests: write    # for comment: true
  security-events: write  # for sarif: true

jobs:
  bilge:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0      # needed to compare against the base branch
      - uses: actions/setup-node@v4
        with:
          node-version: 22
      - run: npm ci
      - uses: aijacob/bilge@v0.1.0
        with:
          comment: true
          sarif: true
```

| Input | Default | Description |
| --- | --- | --- |
| `working-directory` | `.` | Project folder. |
| `fail-on` | `error` | `error`, `warning`, `info` or `none`. |
| `changed-only` | `auto` | Only findings the pull request introduced. `auto` is on for `pull_request` events. |
| `base-ref` | PR base branch | Branch to compare against. |
| `config` | | Path to a config file. |
| `keep`, `ignore` | | Extra globs, one per line or comma separated. |
| `max-image-kb` | `500` | Threshold for `large-image`. |
| `production` | `true` | Run the production pass. |
| `sarif` | `false` | Upload results to code scanning. |
| `sarif-file` | `bilge.sarif` | Where the SARIF file is written. |
| `comment` | `false` | Post or update one pull request comment. |
| `github-token` | `github.token` | Token for the comment. |

Outputs: `findings`, `errors`, `exit-code`. The action never runs prune: removing code stays a local, reviewed step.

## Commands and flags

| Command | What it does |
| --- | --- |
| `bilge` | Report. Writes nothing. |
| `bilge prune` | Verify and remove on a new local branch. |
| `bilge explain <path or package>` | Why it looks unused, with the evidence and any keep rule. |

| Flag | Applies to | Description |
| --- | --- | --- |
| `--json`, `--md`, `--sarif` | report, prune (`--json`, `--md`) | Output format. Default is readable text. |
| `--output <file>` | all | Write the output to a file. |
| `--fail-on <level>` | report | `error` (default), `warning`, `info` or `none`. |
| `--changed-since <ref>` | report | Only findings introduced since `<ref>`. |
| `--accept <levels>` | prune | `proven` (always), `likely`, `risky`. |
| `--only <kinds>` | prune | `files`, `exports`, `deps`. |
| `--skip <steps>` | prune | Skip verification steps, for example `lint,build`. |
| `--limit <n>` | prune | Try at most `n` removals. |
| `--keep-worktree` | prune | Leave the temporary worktree for inspection. |
| `--cwd <dir>` | all | Project folder, for example a package in a monorepo. |
| `--config <file>` | all | Config file (default `bilge.config.json`). |
| `--keep <glob>`, `--ignore <glob>` | all | Repeatable. |
| `--max-image-kb <n>` | report | Threshold for `large-image`. |
| `--timeout <seconds>` | prune | Limit per verification command (default 600). |
| `--no-production` | all | Skip the production pass. |
| `--no-color` | all | Plain output. `NO_COLOR` is respected too. |

Exit codes: `0` clean, `1` findings at or above `--fail-on`, `2` tool error. Prune exits `0` when it completes, whatever it kept.

## Rules

<!-- rules:start -->
| Rule | Default | What it finds | Prune removes it |
| --- | --- | --- | --- |
| [`unused-file`](docs/rules.md#unused-file) | error | File is not reachable from any entry point | yes |
| [`unused-export`](docs/rules.md#unused-export) | warning | Export is never imported | yes |
| [`unused-type`](docs/rules.md#unused-type) | info | Exported type is never imported | yes |
| [`unused-dependency`](docs/rules.md#unused-dependency) | error | Dependency is declared but never imported | yes |
| [`unused-devdependency`](docs/rules.md#unused-devdependency) | warning | devDependency is declared but never used | yes |
| [`unlisted-dependency`](docs/rules.md#unlisted-dependency) | error | Package is imported but not declared in package.json | no |
| [`unlisted-binary`](docs/rules.md#unlisted-binary) | warning | Script runs a binary from a package that is not declared | no |
| [`unresolved-import`](docs/rules.md#unresolved-import) | warning | Import cannot be resolved | no |
| [`dev-dependency-at-runtime`](docs/rules.md#dev-dependency-at-runtime) | error | devDependency is imported by production code | no |
| [`dependency-only-in-dev`](docs/rules.md#dependency-only-in-dev) | warning | Dependency is only used by tests, config or scripts | no |
| [`duplicate-package`](docs/rules.md#duplicate-package) | info | Lockfile contains more than one version of a package | no |
| [`heavy-package`](docs/rules.md#heavy-package) | info | Heavy package with a lighter, well-known alternative | no |
| [`large-image`](docs/rules.md#large-image) | warning | Large unoptimized image in a source folder | no |
<!-- rules:end -->

Details, with why each matters and how to fix it: [docs/rules.md](docs/rules.md).

## Configuration

`bilge.config.json` at the project root. CLI flags override it. Schema: [schema/bilge.config.schema.json](schema/bilge.config.schema.json).

```json
{
  "$schema": "https://raw.githubusercontent.com/aijacob/bilge/main/schema/bilge.config.schema.json",
  "keep": ["examples/**", "src/legacy/**"],
  "ignore": ["scripts/one-off/**"],
  "ignoreDependencies": ["@types/node"],
  "commands": {
    "lint": false,
    "test": "npm run test:unit"
  },
  "failOn": "error",
  "accept": ["proven"],
  "maxImageKB": 500,
  "rules": { "unused-type": "off", "duplicate-package": "off" },
  "timeoutSeconds": 600,
  "production": true
}
```

| Key | Default | Description |
| --- | --- | --- |
| `keep` | `[]` | Globs prune never removes, on top of the built-in keep rules. |
| `ignore` | `[]` | Globs whose findings are hidden. |
| `ignoreDependencies` | `[]` | Package names never reported. |
| `commands` | detected | `install`, `typecheck`, `lint`, `build`, `test`: a command string, or `false` to skip. |
| `failOn` | `error` | Lowest severity that exits with code 1. |
| `accept` | `["proven"]` | Confidence levels prune commits. |
| `maxImageKB` | `500` | Threshold for `large-image`. |
| `rules` | `{}` | Per rule: `error`, `warning`, `info` or `off`. |
| `timeoutSeconds` | `600` | Limit per verification command. |
| `production` | `true` | Run the production pass for the dev/runtime dependency rules. |

knip's own configuration (`knip.json`, `knip.config.ts` or `"knip"` in `package.json`) is respected as is, so entry points, ignores and workspaces you set there apply to bilge too.

### Built-in keep rules

Never removed, whatever any analysis says: `.env` files, migrations (`migrations/`, `prisma/migrations/`, `db/migrate/`), `public/` and `static/` assets, license files, anything under `.github/`, git-ignored files, and anything matched by `keep`.

## Framework awareness

knip's plugins find entry points for most frameworks. bilge adds a second, conservative layer:

- **Conventions** for Next.js (route files, `pages/`, middleware), Vite (`index.html`, config), Astro, Remix and React Router, Nuxt (auto-imported folders), Express (`views/`, `routes/`), Electron (main and preload) and Capacitor. A file knip still reports but that matches one of these is `risky`, not removed.
- **WordPress** themes (`style.css` with `Theme Name:`) and plugins (`Plugin Name:` header). JavaScript enqueued from PHP counts as used.
- **References from non-code files**: a path in PHP, HTML (`src`, `href`), CSS `url()`, JSON, YAML, TOML or a `*.config.*` file makes the file used, and it is not reported. `bilge explain` shows where.
- **Runtime loading**: `import()` and `require()` with template literals, concatenation or variables, `import.meta.glob`, `require.context`, and `readdir` loaders that require each entry make the target folder `risky`. So does any dead file imported by a risky one.

## How it compares

- **[knip](https://knip.dev)** is the best detector available, with plugins for over a hundred tools, so bilge uses it as its engine instead of rebuilding it. Its `--fix` edits your working tree directly and trusts the analysis: it does not run your build or tests, does not commit removals separately, and reports the targets of template-literal dynamic imports as unused.
- **[depcheck](https://github.com/depcheck/depcheck)** covers dependencies only: no dead files or exports. In a side-by-side test it did not flag a devDependency imported by runtime code or a dependency only tests use. It reports and never removes.
- **[ts-prune](https://github.com/nadeesha/ts-prune)** finds unused exports in TypeScript only and is deprecated in favour of knip.
- **bilge** adds what none of them do: proof by your own install, typecheck, lint, build and tests before anything is removed; one commit per removal on a separate branch so any single one can be reverted; a guard for code that is loaded at runtime; pull request scoping in CI; and an agent skill that runs the whole loop and reviews the result with you.

The engine decision and its evidence are in [docs/design.md](docs/design.md).

## Real-world runs

Runs on clones of real projects and on the bundled fixtures, with bilge 0.1.0 and knip 6.55.0 on Linux, 12 December 2026. Each project was installed first and verified with its own scripts.

| Project | Report | Default `bilge prune` | With `--accept likely` |
| --- | --- | --- | --- |
| [expressjs/express](https://github.com/expressjs/express) 5.3.0 (`43fca52`), eslint + mocha | 18 dead files and 13 unused exports, almost all in `examples/`; 2 devDependencies only the examples use. 16 risky: a `readdir` loader in `examples/mvc`, files that loader's modules import, string paths. | Tried 1: the `load` export in `examples/route-separation/user.js`, which knip misses being used as `user.load`. mocha failed, so it was rolled back. Nothing kept. | 10 runnable example files nothing imports, kept as `likely` commits (625 lines). `load` rejected again. |
| [tj/commander.js](https://github.com/tj/commander.js) (`1000d99`), node:test + tsd | 51 dead files: 35 examples (`likely`), 16 test fixtures (`risky`: spawned as git-style subcommands, or by path from extensionless `#!/usr/bin/env node` scripts). | Nothing safe to try, no branch. | Not run. |
| [koajs/koa](https://github.com/koajs/koa) (`b217a69`) | No dead code. 30 lockfile duplicates (info). | Nothing to do. | |
| `fixtures/node-app` (lint, build, node:test) | 4 dead files, 2 dead exports, 1 unused and 1 missing dependency, 1 dynamic import target. | 3 proven commits, node_modules 336.2 KB to 1.0 KB. | Dead pair removed together as `likely`; the dynamic import target is rejected by the test when tried with `--accept risky`. |
| `fixtures/vite-app` with real `vite build` | 1 dead file, 1 dead export, 1 unused and 1 missing dependency, 2 dynamic import targets. | 3 proven commits, 335.2 KB saved. | |
| `fixtures/next-app` with real `next build` | 2 dead files, 1 dead export, 1 unused and 1 missing dependency, 2 dynamic import targets. | 3 proven commits, 335.2 KB saved. | |

What these runs taught bilge: an earlier build tried 10 commander.js fixtures, and the test suite rejected 8, but 2 passed only because the tests check for a non-zero exit code, which a missing file also produces. Those files were not dead. That is why bilge now indexes extensionless node scripts and treats git-style subcommand files as risky, and why `proven` never means more than "your checks passed and your tests touched this area".

## Limitations

- knip needs `node_modules` to map binaries to packages and load framework configs. The report warns when it is missing. Prune installs in its worktree first.
- "Proven" means your checks passed and your tests loaded nearby code. It is only as strong as your tests. Test runners that run in a browser (for example Karma) do not report V8 coverage, so their projects get `likely` at best.
- Default exports, `export const a = 1, b = 2` statements, `module.exports = { ... }` objects and CommonJS exports still used inside their own file are left for a human and listed as such.
- Dependencies declared in a workspace package's own `package.json` are reported but not removed by prune; remove them with your workspace tooling.
- Prune works from the last commit, so uncommitted changes are not included. It warns when there are any.

## Privacy

No telemetry. bilge makes no network calls of its own; the only network traffic is your package manager installing and removing packages in the prune worktree. The GitHub Action contacts the GitHub API only when `comment: true` is set.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Security issues: [SECURITY.md](SECURITY.md).

## License

Apache 2.0, Copyright (c) 2026 Athul Iyju Jacob. See [LICENSE](LICENSE).

**Using bilge in your own project?** If you share it or something built on it, keep the [NOTICE](https://github.com/aijacob/bilge/blob/main/NOTICE) file with it, as the license asks. A visible credit is optional and always welcome:

```md
[![Made with bilge](https://img.shields.io/badge/made_with-bilge-blue)](https://github.com/aijacob/bilge)
```

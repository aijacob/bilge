# Design

## Engine decision: knip does detection, bilge does proof

bilge uses [knip](https://knip.dev) as its detection engine, as a regular dependency, and does not reimplement it.

### What was evaluated

knip 6.55 and depcheck 1.4.7 were run on the same small project: a dead file pair, two dead exports, an unused dependency, an imported but undeclared package, a devDependency imported by runtime code, a dependency used only by tests, and a dynamic `import()` with a template literal.

| Planted problem | knip | depcheck |
| --- | --- | --- |
| Dead files | found | not in scope |
| Dead exports | found, with line and column | not in scope |
| Unused dependency | found | found |
| Imported but undeclared package | found | found |
| devDependency imported by runtime code | found only with `--production --strict` | not found |
| Dependency used only by tests | found only by comparing a `--production` run with a normal run | not found |
| Target of a template-literal `import()` | reported as unused (a false positive) | not in scope |

knip also understands far more of the ecosystem (100+ plugins for frameworks, test runners, linters and bundlers), resolves TypeScript paths, and has a stable JSON reporter. depcheck only covers the dependency half, misses the dev/runtime cases above, and has seen little development. Rebuilding knip's module graph and plugin system inside bilge would produce a weaker knip. So:

- **knip is the detector.** bilge runs it as a child process with `--reporter json`, once normally and once with `--production --strict`, and maps its issues to bilge rules. Running it as a process keeps knip's internals and version out of bilge's code.
- **depcheck is not used.** It adds nothing knip does not already report.

### What bilge adds on top

knip answers "what looks unused". bilge answers "what can be removed without breaking anything", which needs things knip does not do:

1. **Proof by the project's own checks.** `bilge prune` applies each removal in a throwaway git worktree and keeps it only if install, typecheck, lint, build and test all still pass. knip's `--fix` edits the working tree directly and trusts the analysis.
2. **One commit per removal** on a local `bilge/prune-<date>` branch, so any single removal can be reverted.
3. **A second look for runtime loading** that static import graphs miss: template literal and concatenated `import()` and `require()`, `import.meta.glob`, `require.context`, `readdir` loaders that require each entry, string paths in code, references from PHP, HTML, CSS `url()` and config files, framework file conventions, and risk that flows from a risky dead file to the dead files it imports. These turn a knip finding into `risky` (not tried by default) or into "used" (not reported).
4. **Confidence levels** (`proven`, `likely`, `risky`, `kept`) based on whether a test run actually loaded code next to the candidate, measured with V8 coverage (`NODE_V8_COVERAGE`) during the baseline test run.
5. **Hard keep rules** that hold whatever any analysis says.
6. **A weight report**: install size, lockfile duplicates for npm, pnpm, yarn and bun, heavy packages with lighter alternatives, and large images.
7. **Pull request scoping**: only findings the branch introduced.

### Consequences

- knip needs `node_modules` to map binaries to packages and to load framework configs. bilge warns when it is missing. `bilge prune` always installs in its worktree before analyzing, so prune is not affected.
- Some knip findings are wrong in ways bilge cannot see (for example a CommonJS member access such as `user.load` on a required module). That is the reason prune verifies every removal instead of trusting the report.
- knip's own configuration (`knip.json`, `knip.config.ts`, or `"knip"` in package.json) is respected as is. Entry points, ignores and workspaces configured there apply to bilge too.

## The prune loop

1. Check for a git repository with at least one commit. Warn about uncommitted changes, which are not included because the branch starts at HEAD.
2. Create `bilge/prune-<date>` (with a numeric suffix if taken) in a new worktree under the system temp folder.
3. Detect the steps: the frozen install for the package manager, then the `typecheck` (or `type-check`, `check-types`, `tsc`, `types`), `lint`, `build` and `test` scripts. Config can override or skip each one.
4. Baseline: run every step. If any fails, stop before changing anything. The test step runs with `NODE_V8_COVERAGE` to record which files the tests loaded.
5. Analyze the worktree and classify each candidate.
6. Build batches: dead files that import each other are one batch (removing one alone would break the other), exports are batched per file and split one by one if the batch fails, dependencies go one at a time through the package manager so the lockfile is updated.
7. For each batch: apply it, run the checks, then either commit it (with the repository's own git identity, `--no-verify`, since the checks already ran) or roll it back with `git reset --hard` and `git clean`, reinstalling after a failed dependency removal.
8. Measure node_modules again, remove the worktree, and delete the branch if nothing was kept.

The user's working tree, index and current branch are never touched, and nothing is pushed.

## Environment hygiene

Commands run through the platform shell (so `.cmd` shims work on Windows) with `NODE_TEST_CONTEXT`, `NODE_V8_COVERAGE` and test-worker variables removed, so that bilge running inside another test runner or coverage tool does not change how the project's own tests behave.

## No network, no telemetry

bilge makes no network calls of its own. The only network traffic comes from the project's package manager during install and dependency removal in the prune worktree. The GitHub Action's optional pull request comment uses the GitHub API with the workflow token, and only when `comment: true` is set.

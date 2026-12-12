# Contributing

Thanks for helping. Bug reports with a small reproduction are the most useful contribution of all.

## Set up

```sh
git clone https://github.com/aijacob/bilge.git
cd bilge
npm ci
npm test
```

Node 20.19 or later. Everything must work on Windows, macOS and Linux, so:

- write scripts in Node, not bash
- build paths with `path.join`, and convert to forward slashes only for display and matching (`src/util/paths.js`)
- run shell commands through `runShell` in `src/util/exec.js`, which handles `.cmd` shims on Windows

## Checks

| Command | What it checks |
| --- | --- |
| `npm test` | The `node:test` suite, including full prune runs on the fixtures |
| `npm run typecheck` | JSDoc types with `tsc` |
| `npm run lint` | House style: no em dashes, no attribution trailers, no hype words in docs |
| `npm run docs:rules` | Regenerates `docs/rules.md` and the README rules table from `src/rules.js` |

## Layout

| Path | What lives there |
| --- | --- |
| `src/analyze.js` | Runs knip, maps its issues to rules, adds bilge's own evidence |
| `src/references.js` | Index of strings, dynamic imports and references from non-code files |
| `src/prune.js` | The worktree, baseline, batching, verify and commit loop |
| `src/edit.js` | Export removal on the AST (oxc-parser) |
| `src/weight.js` | Lockfile duplicates, install size, heavy packages, large images |
| `src/rules.js` | Every rule: id, severity, message, why it matters, fix |
| `fixtures/` | Vite, Next.js and plain Node projects with planted dead code |
| `action/` | GitHub Action runner and pull request comment |
| `skills/`, `commands/`, `.claude-plugin/` | Agent skill and Claude Code plugin |

## Adding a rule

1. Add it to `src/rules.js` with an id, severity, title, why and fix.
2. Produce findings for it in `src/analyze.js`.
3. Add the id to `schema/bilge.config.schema.json` (a test checks this).
4. Make the kitchen-sink test in `test/analyze.test.js` trigger it.
5. Run `npm run docs:rules`.

## Pull requests

- Use [Conventional Commits](https://www.conventionalcommits.org/) for commit messages.
- Add or update tests for any behaviour change.
- Keep docs plain and specific.

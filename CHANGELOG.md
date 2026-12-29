# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Changed

- The license is now Apache 2.0 instead of MIT, with a NOTICE file that credits Athul Iyju Jacob. Versions already released stay under MIT.
- Published on npm as `@aijacob/bilge`. npm refused the unscoped name `bilge` as too similar to existing packages. The command is still `bilge`.

## [0.1.0] - 2026-12-12

### Added

- `bilge` report: dead files, unused exports and types, unused and unlisted dependencies, unlisted binaries, unresolved imports, devDependencies imported by runtime code, dependencies only tooling uses, lockfile duplicates (npm, pnpm, yarn, bun), heavy packages with lighter alternatives, and large images.
- `bilge prune`: verify-and-prune loop in a throwaway git worktree on a `bilge/prune-<date>` branch, one commit per kept removal, with the project's own install, typecheck, lint, build and test commands as proof.
- Confidence levels (`proven`, `likely`, `risky`, `kept`) using V8 coverage from the baseline test run.
- Runtime loading guard: template-literal, concatenated and variable `import()`/`require()`, `import.meta.glob`, `require.context`, `readdir` loaders, string paths, framework conventions, and risk inherited through dead imports.
- References from PHP, HTML, CSS `url()` and config files count as used, including WordPress themes and plugins.
- Export removal for ES modules and CommonJS (`exports.name = ...`).
- `bilge explain <path or package>`.
- Output as text, JSON, Markdown and SARIF 2.1.0; `--changed-since` for pull requests.
- `bilge.config.json` with a JSON schema.
- Agent skill, Claude Code plugin (`/bilge:bilge`, `/bilge:bilge-prune`) and GitHub Action with SARIF upload and an in-place pull request comment.

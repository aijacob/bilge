# Rules

Every finding comes from one of these rules. Change a severity or turn a rule off in `bilge.config.json`:

```json
{ "rules": { "unused-type": "off", "unused-export": "error" } }
```

Severities: `error`, `warning`, `info`. The CLI exits with code 1 when any finding reaches `--fail-on` (default `error`).

| Rule | Default | Prune can remove it |
| --- | --- | --- |
| [`unused-file`](#unused-file) | error | yes |
| [`unused-export`](#unused-export) | warning | yes |
| [`unused-type`](#unused-type) | info | yes |
| [`unused-dependency`](#unused-dependency) | error | yes |
| [`unused-devdependency`](#unused-devdependency) | warning | yes |
| [`unlisted-dependency`](#unlisted-dependency) | error | no, report only |
| [`unlisted-binary`](#unlisted-binary) | warning | no, report only |
| [`unresolved-import`](#unresolved-import) | warning | no, report only |
| [`dev-dependency-at-runtime`](#dev-dependency-at-runtime) | error | no, report only |
| [`dependency-only-in-dev`](#dependency-only-in-dev) | warning | no, report only |
| [`duplicate-package`](#duplicate-package) | info | no, report only |
| [`heavy-package`](#heavy-package) | info | no, report only |
| [`large-image`](#large-image) | warning | no, report only |

## unused-file

**File is not reachable from any entry point.** Default severity: `error`.

Why it matters: Dead files still get read by people, linted, type-checked and sometimes bundled. Agents copy patterns from them.

Fix: Delete the file, or add it as an entry in your knip config if something loads it at runtime.

Removed by prune: Yes. `bilge prune` deletes the file (together with any dead files only it imports) and keeps the change only if every check passes.

## unused-export

**Export is never imported.** Default severity: `warning`.

Why it matters: An unused export keeps code alive that nothing calls and hides real dead code from the compiler.

Fix: Remove the export, or the whole declaration when nothing in the file uses it.

Removed by prune: Yes. `bilge prune` deletes the declaration when nothing else in the file uses it, otherwise it removes only the `export` keyword. Default exports and multi-name statements are left for a human.

## unused-type

**Exported type is never imported.** Default severity: `info`.

Why it matters: Unused exported types widen the public surface and drift out of date.

Fix: Remove the type export, or the type itself when nothing in the file uses it.

Removed by prune: Yes. `bilge prune` deletes the declaration when nothing else in the file uses it, otherwise it removes only the `export` keyword. Default exports and multi-name statements are left for a human.

## unused-dependency

**Dependency is declared but never imported.** Default severity: `error`.

Why it matters: Every unused dependency is install time, disk space, audit noise and supply chain exposure for nothing.

Fix: Remove it with your package manager (npm uninstall, pnpm remove, yarn remove, bun remove).

Removed by prune: Yes. `bilge prune` removes it with your package manager, so the lockfile is updated too, then runs every check.

## unused-devdependency

**devDependency is declared but never used.** Default severity: `warning`.

Why it matters: Unused dev tooling slows every CI install and adds packages to audit.

Fix: Remove it with your package manager.

Removed by prune: Yes. `bilge prune` removes it with your package manager, so the lockfile is updated too, then runs every check.

## unlisted-dependency

**Package is imported but not declared in package.json.** Default severity: `error`.

Why it matters: It only works because another package pulled it in. A lockfile change or a clean install can break the build.

Fix: Add the package to dependencies (or devDependencies if only tooling uses it).

Removed by prune: No. This rule reports only.

## unlisted-binary

**Script runs a binary from a package that is not declared.** Default severity: `warning`.

Why it matters: The script depends on a global install or a transitive package and will fail on a clean machine.

Fix: Add the package that provides the binary to devDependencies.

Removed by prune: No. This rule reports only.

## unresolved-import

**Import cannot be resolved.** Default severity: `warning`.

Why it matters: An import that points nowhere is a broken path or a missing file, and it makes the dead code analysis less certain.

Fix: Fix the import path, or remove the import.

Removed by prune: No. This rule reports only.

## dev-dependency-at-runtime

**devDependency is imported by production code.** Default severity: `error`.

Why it matters: Production installs (npm ci --omit=dev) skip devDependencies, so this import fails at runtime.

Fix: Move the package from devDependencies to dependencies.

Removed by prune: No. This rule reports only.

## dependency-only-in-dev

**Dependency is only used by tests, config or scripts.** Default severity: `warning`.

Why it matters: It ships to production installs of your package and its users without being needed there.

Fix: Move the package from dependencies to devDependencies.

Removed by prune: No. This rule reports only.

## duplicate-package

**Lockfile contains more than one version of a package.** Default severity: `info`.

Why it matters: Duplicate versions add install size and can split singletons such as React or a logger into two copies.

Fix: Align the version ranges that pull in each copy, then run your package manager dedupe command.

Removed by prune: No. This rule reports only.

## heavy-package

**Heavy package with a lighter, well-known alternative.** Default severity: `info`.

Why it matters: Large packages cost install time and, in front-end code, bundle size.

Fix: Consider the suggested alternative. This is a suggestion only and bilge never changes it for you.

Removed by prune: No. This rule reports only.

## large-image

**Large unoptimized image in a source folder.** Default severity: `warning`.

Why it matters: Big PNG, JPEG, GIF or BMP files bloat the repo and often the shipped bundle.

Fix: Compress it, resize it, or convert it to WebP or AVIF.

Removed by prune: No. This rule reports only.

## Confidence levels

Findings that prune could remove also carry a confidence level:

- `proven`: prune removed it and your install, typecheck, lint, build and test commands all still passed, and the test run loaded code next to it (same folder for files, the same file for exports). Only proven removals are committed by default.
- `likely`: no references found, but no test touches that area, so a passing run proves little. Commit these with `--accept likely`.
- `risky`: something may load it at runtime: a dynamic import with a template literal, concatenation, a variable, `import.meta.glob` or `require.context`, a `readdir` loader that requires each entry, a string that looks like its path, its name used as a string, a framework file convention, an import from another risky dead file, or (for packages) its name in a config file. Try these with `--accept risky`; checks still have to pass.
- `kept`: protected by a keep rule. Never removed.

Files that knip reports as unused but that bilge finds referenced from PHP, HTML, CSS `url()` or a config file are treated as used and are not reported at all. `bilge explain <file>` shows the reference.

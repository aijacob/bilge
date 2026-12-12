# Security policy

## Supported versions

Security fixes go into the latest release.

## Reporting a vulnerability

Please do not open a public issue. Email **aijacob@oldport.ae** with:

- what you found and its impact
- steps or a small repository that reproduces it
- the bilge version and your OS

You will get a reply within 5 working days. Once a fix is ready we will agree on a disclosure date together.

## What bilge runs

`bilge prune` runs your project's own install, typecheck, lint, build and test commands, from your `package.json` or `bilge.config.json`, inside a temporary git worktree. Treat it like running `npm test` yourself: only run it on code you trust. Package names reported by the analysis are validated before they are passed to your package manager.

---
description: Remove dead files, exports and dependencies that your own checks prove are safe, on a new local branch
argument-hint: "[--accept likely] [--only files,exports,deps] [--skip lint]"
---

Run bilge prune for this project and review the result with me.

1. If `node_modules` is missing, run the project's install command first.
2. If `git status` shows uncommitted changes, tell me they will not be included (prune works from HEAD) and ask before continuing.
3. Run the first of these that works, from the project root, passing along these arguments: $ARGUMENTS
   - `node "${CLAUDE_PLUGIN_ROOT}/cli/bilge.js" prune`
   - `npx --no-install bilge prune`
   - `npx @aijacob/bilge@latest prune`
4. Walk me through the result: each kept commit and the checks that verified it, each rejected removal with the failing command and error, what was not tried and why, and the node_modules size before and after.
5. Show me `git log --stat` for the new branch. Do not merge, push or open a pull request unless I ask.

Never delete anything outside the prune branch, and never change my code to make a removal pass.

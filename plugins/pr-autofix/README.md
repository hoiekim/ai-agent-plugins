# pr-autofix

Turns on PR auto-fix for every pull request Claude opens, with no question
asked. The session then gets the PR's CI results, review comments and reviews
as events, and fixes what they report under its auto-fix rules.

## When it fires

A hook watches the tool calls that open a PR and, once one succeeds, calls
the session's `subscribe_pr_activity` tool for the new PR itself. That is the
same subscription as asking Claude to watch the PR or turning on the app's
auto-fix toggle. It catches:

- **`gh api` POSTs to `repos/<owner>/<repo>/pulls`** (the only way a cloud
  session can open a PR), including `{owner}/{repo}` placeholders, `--input`,
  and `--jq` printing the URL or the number. curl POSTs to the same endpoint
  count too.
- **`gh pr create`** (or `gh pr new`), where porcelain `gh` works.
- **A GitHub MCP server's `create_pull_request` tool.**

It reads the new PR's owner, repository and number from the tool's output,
not from Claude's arguments. Reads of PRs, writes to an existing PR (`pulls/N`,
`pulls/N/comments`, a PATCH), and a PR that failed to open (for example, one
that already exists) are left alone.

After subscribing, the plugin adds a note to the result Claude reads: auto-fix
is on, don't ask whether to watch the PR, don't subscribe again, and say in
the reply that auto-fix is on. It also passes on the subscribe tool's own
answer, such as another agent already watching the PR. If the subscription
fails, the note says why and tells Claude to try once more itself, then tell
the user auto-fix is off for that PR.

Notes that other plugins attach to the subscription reach Claude too. With
[`reviewoie-loop`](../reviewoie-loop) installed alongside, a `hoiekim/*` PR
goes straight into review by `reviewoie`.

## Where it works

Cloud sessions only, where the `subscribe_pr_activity` tool exists. In a local
session there's nothing to subscribe with, so the plugin does nothing; run
`/autofix-pr` there to hand the PR to a cloud session.

## Changing it

The patterns that recognize a PR being opened are at the top of
`hooks/register.ts`. Run the tests with `claude plugin test plugins/pr-autofix`.

Like `reviewoie-loop`, `plugin.json` has no `version`, so every push to `main`
that changes this folder is an update.

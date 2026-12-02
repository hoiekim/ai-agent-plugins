# pr-autofix

Turns on PR auto-fix for every pull request Claude opens, with no question
asked. In a cloud session, that session then gets the PR's CI results, review
comments and reviews as events, and fixes what they report under its auto-fix
rules. In a local session, the plugin runs `/autofix-pr`, which hands the PR to
a new cloud session.

## When it fires

A hook watches the tool calls that open a PR and, once one succeeds, calls
the session's `subscribe_pr_activity` tool for the new PR itself (or, in a
local session, runs `/autofix-pr`: see below). That is the same subscription
as asking Claude to watch the PR or turning on the app's auto-fix toggle. It
catches:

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

## In a local session

A local session has no `subscribe_pr_activity` tool. There the plugin runs
`/autofix-pr` for you instead, which starts a cloud session that watches the
PR and fixes what its CI and reviewers report. It runs once Claude's turn ends,
because a plugin can only run a slash command while the session is idle.

`/autofix-pr` acts on the PR of the branch checked out in the session's
folder, so the plugin first runs `gh pr view` there. If that PR isn't the one
just opened (for example, Claude opened it for another branch or repository),
or the session has no `/autofix-pr` (it needs a claude.ai login, and an
organization can turn remote sessions off), the plugin doesn't run it. Claude
is told to say auto-fix is off for that PR. `/autofix-pr` runs at most once
per PR per session.

Install the plugin in the cloud session's repository too (see the root README)
if you want other plugins, such as `reviewoie-loop`, to act in the session
`/autofix-pr` starts.

## Changing it

The patterns that recognize a PR being opened are at the top of
`hooks/register.ts`. Run the tests with `claude plugin test plugins/pr-autofix`.

Like `reviewoie-loop`, `plugin.json` has no `version`, so every push to `main`
that changes this folder is an update.

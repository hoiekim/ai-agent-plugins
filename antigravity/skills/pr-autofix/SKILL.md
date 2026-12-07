---
name: pr-autofix
description: Turns on automatic PR monitoring and auto-fix for every pull request you open, without asking, across both cloud and local Antigravity environments. Uses a bounded background watcher by default (no trigger permission prompts). Use immediately after opening any GitHub pull request (via gh pr create, gh api POST to pulls, or equivalent), or whenever the user asks to watch or auto-fix a PR. Also hands off hoiekim/* PRs to the reviewoie-loop skill.
---
# PR Auto-Fix

Automatically monitors and fixes CI failures and review comments for every pull
request you open, without asking the user whether to watch it. Works in both
cloud (remote agent) and local (desktop) Antigravity environments.

## When to run

- **Immediately after you open a PR** (via `gh pr create`, `gh api -X POST repos/<owner>/<repo>/pulls`, or any equivalent command that creates a PR).
- **When the user asks** you to watch, monitor, or auto-fix an existing PR.
- **Do not run** on PR reads, edits/comments on an existing PR, or a PR creation command that failed.
- Enable auto-fix **at most once per PR per conversation** — never run duplicate watchers for the same PR.

## GitHub CLI setup (cloud and local)

Look up and follow the `github` skill for invoking `gh`:
- **Cloud (remote agent):** `gh` is directly on `PATH` (`/opt/antigravity/bin/gh`).
- **Local (desktop):** Use the `github` skill's launcher script (`<path/to/github-skill>/scripts/gh` or `gh.cmd` on Windows) when available, and keep plain `git` commands separate from `gh` commands (never `gh ... && git ...`).

## Activation steps

1. **Extract `<owner>/<repo>#<N>`** from the PR creation output (URL or JSON response).
2. **If `<owner>` is `hoiekim` (case-insensitive, any repository):** also look up and follow the `reviewoie-loop` skill immediately. Coordinate both workflows under **one** shared background watcher rather than starting two watchers.
3. **Start monitoring using a bounded background watcher (default):**

   > **Do not call `create_trigger` by default.** Creating a scheduled trigger prompts the user for permission. Only use `create_trigger` if the user explicitly asks for scheduled cron monitoring.

   - Check `manage_task` (`Action: "list"`) first; if a background watcher is already running for `<owner>/<repo>#<N>`, do not start another.
   - Capture the current baselines (after completing any initial `reviewoie` request or replies):
     - `HEAD_SHA`: current `headRefOid`
     - `BASE_REV`: highest review ID in `repos/<owner>/<repo>/pulls/<N>/reviews` (`0` if none)
     - `BASE_CMT`: highest inline comment ID in `repos/<owner>/<repo>/pulls/<N>/comments` (`0` if none)
     - `BASE_ICMT`: highest PR comment ID in `repos/<owner>/<repo>/issues/<N>/comments` (`0` if none)
     - `BASE_CI_FAIL`: current count of failing checks on `HEAD_SHA` (`0` normally; only non-zero if a pre-existing failure is already accounted for)
   - Launch **one** bounded background watcher via `run_command` with **`WaitMsBeforeAsync: 500`** and **`IsDaemon: false`** (omitted), polling every 2 minutes for up to 90 minutes and exiting immediately on any event (set `GH_CMD` to the `github` skill's launcher path on local desktop if `gh` is not on `PATH`):
     ```bash
     OWNER="<owner>" REPO="<repo>" PR="<N>" HEAD_SHA="<headRefOid>" BASE_REV="<base_rev>" BASE_CMT="<base_cmt>" BASE_ICMT="<base_icmt>" BASE_CI_FAIL="<base_ci_fail>"
     GH="${GH_CMD:-gh}"
     errs=0
     for i in $(seq 1 46); do
       info=$("$GH" pr view "$PR" -R "$OWNER/$REPO" --json state,headRefOid,statusCheckRollup \
         --jq '[.state, .headRefOid, ([.statusCheckRollup[]? | select((.conclusion // .state) | IN("FAILURE","TIMED_OUT","CANCELLED","ACTION_REQUIRED","STARTUP_FAILURE","STALE","ERROR"))] | length)] | @tsv' 2>/dev/null)
       if [ -z "$info" ]; then
         errs=$((errs + 1))
         [ "$errs" -ge 3 ] && echo "EVENT: gh_error" && exit 0
         [ "$i" -lt 46 ] && sleep 120
         continue
       fi
       errs=0
       IFS=$'\t' read -r state head ci_fail <<< "$info"
       rev=$("$GH" api "repos/$OWNER/$REPO/pulls/$PR/reviews" --paginate --jq '.[].id' 2>/dev/null | sort -n | tail -n1); rev=${rev:-0}
       cmt=$("$GH" api "repos/$OWNER/$REPO/pulls/$PR/comments" --paginate --jq '.[].id' 2>/dev/null | sort -n | tail -n1); cmt=${cmt:-0}
       icmt=$("$GH" api "repos/$OWNER/$REPO/issues/$PR/comments" --paginate --jq '.[].id' 2>/dev/null | sort -n | tail -n1); icmt=${icmt:-0}
       [ "$state" != "OPEN" ] && echo "EVENT: state=$state" && exit 0
       [ "$head" != "$HEAD_SHA" ] && echo "EVENT: head_changed=$head" && exit 0
       [ "${ci_fail:-0}" -gt "$BASE_CI_FAIL" ] && echo "EVENT: ci_failed=$ci_fail" && exit 0
       [ "$rev" -gt "$BASE_REV" ] && echo "EVENT: new_review=$rev" && exit 0
       [ "$cmt" -gt "$BASE_CMT" ] && echo "EVENT: new_review_comment=$cmt" && exit 0
       [ "$icmt" -gt "$BASE_ICMT" ] && echo "EVENT: new_pr_comment=$icmt" && exit 0
       [ "$i" -lt 46 ] && sleep 120
     done
     echo "EVENT: timeout"
     ```
   - **Do NOT poll `manage_task` (`status`).** Once `run_command` sends the watcher to the background, stop calling tools and end your turn — Antigravity's reactive wakeup will automatically resume you when the watcher exits.
   - If the watcher cannot be started, retry once; if it still fails, tell the user auto-fix is off for `<owner>/<repo>#<N>` and explain why.

   ### Opt-in only: Scheduled cron trigger (`create_trigger`)

   Only if the user explicitly asks to use a scheduled trigger / cron check-in (e.g., for multi-hour unattended monitoring across VM hibernation):
   - Call `list_triggers` first; if an active trigger in `current` conversation is already monitoring `<owner>/<repo>#<N>`, reuse it.
   - Otherwise call `create_trigger` with `schedule_type: "cron"`, `cron_expression: "*/15 * * * *"`, `resume_current_conversation: true`, `skip_if_still_running: true`, `end_time` 24 hours out, and a self-contained check-in prompt.

4. **Tell the user in your reply:**
   - Do **not** ask whether they want you to watch the PR.
   - Explicitly state that PR auto-fix is on for `<owner>/<repo>#<N>` via a background watcher (and that `reviewoie-loop` is active if the owner is `hoiekim`), then end your turn to wait for wakeup.

## When the watcher wakes you up

1. **Inspect current PR state:**
   ```bash
   gh pr view <N> -R <owner>/<repo> --json state,headRefOid,headRefName,author,statusCheckRollup,reviews,reviewRequests,comments
   gh pr checks <N> -R <owner>/<repo>
   gh api repos/<owner>/<repo>/pulls/<N>/comments --paginate \
     --jq '.[] | {id, path, line, in_reply_to_id, user: .user.login, body, created_at}'
   ```
2. **If the PR is `MERGED` or `CLOSED`:** stop any lingering watcher (`manage_task` `list` → `kill`) and delete any opt-in trigger (`list_triggers` → `delete_trigger`) if one was created, inform the user, and stop.
3. **If CI failed on the current head:**
   - Find the failing run (`gh run list -R <owner>/<repo> --branch <headRefName> --limit 5 --json databaseId,workflowName,status,conclusion,headSha`) and inspect failed logs (`gh run view <run-id> -R <owner>/<repo> --log-failed | tail -200`).
   - Fix the root cause, verify locally when possible, commit, and push to the PR branch.
4. **If new reviews or review comments arrived:**
   - For `reviewoie` on `hoiekim/*` PRs, follow the `reviewoie-loop` skill.
   - For comments from other reviewers, address valid findings, commit, and push fixes to the PR branch.
5. **If the watcher exited with `EVENT: timeout` or `EVENT: gh_error`:**
   - For `hoiekim/*` PRs under `reviewoie-loop`, follow `reviewoie-loop`'s 90-minute fallback rules.
   - For other PRs: if CI is still pending, launch one more bounded watcher; if CI is green and there is no pending activity (or `gh` errors persist), report the current PR status to the user and stop.
6. **Continue waiting or clean up:**
   - If monitoring should continue (e.g., after pushing a fix or waiting for `reviewoie`), capture fresh baselines and launch a new bounded background watcher, then end your turn.
   - Whenever stopping monitoring (merged, closed, `reviewoie-loop` approved with green CI and no pending comments, or handing back to the user), kill any lingering watcher for this PR (`manage_task` `list` → `kill`) and delete any opt-in trigger if one was created.

## Hard safety rules (always win)

- **Never push** to a PR that you did not open unless the user explicitly asks you to.
- **Never approve** a PR.
- **Never merge** a PR.
- **Never push directly** to `main` or `master`.

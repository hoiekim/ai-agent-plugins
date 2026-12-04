---
name: pr-autofix
description: Turns on automatic PR monitoring and auto-fix for every pull request you open, without asking, across both cloud and local Antigravity environments. Use immediately after opening any GitHub pull request (via gh pr create, gh api POST to pulls, or equivalent), or whenever the user asks to watch or auto-fix a PR. Also hands off hoiekim/* PRs to the reviewoie-loop skill.
---
# PR Auto-Fix

Automatically monitors and fixes CI failures and review comments for every pull
request you open, without asking the user whether to watch it. Works in both
cloud (remote agent) and local (desktop) Antigravity environments.

## When to run

- **Immediately after you open a PR** (via `gh pr create`, `gh api -X POST repos/<owner>/<repo>/pulls`, or any equivalent command that creates a PR).
- **When the user asks** you to watch, monitor, or auto-fix an existing PR.
- **Do not run** on PR reads, edits/comments on an existing PR, or a PR creation command that failed.
- Enable auto-fix **at most once per PR per conversation** — never create duplicate monitoring triggers for the same PR.

## GitHub CLI setup (cloud and local)

Look up and follow the `github` skill for invoking `gh`:
- **Cloud (remote agent):** `gh` is directly on `PATH` (`/opt/antigravity/bin/gh`).
- **Local (desktop):** Use the `github` skill's launcher script (`<path/to/github-skill>/scripts/gh` or `gh.cmd` on Windows) when available, and keep plain `git` commands separate from `gh` commands (never `gh ... && git ...`).

## Activation steps

1. **Extract `<owner>/<repo>#<N>`** from the PR creation output (URL or JSON response).
2. **If `<owner>` is `hoiekim` (case-insensitive, any repository):** also look up and follow the `reviewoie-loop` skill immediately. Coordinate both workflows under **one** shared monitoring trigger rather than creating two triggers.
3. **Start monitoring (choose the first supported method):**

   ### Preferred: Scheduled check-in trigger (`create_trigger` available — cloud & local)

   - Call `list_triggers` first; if an active trigger in `current` conversation is already monitoring `<owner>/<repo>#<N>`, do not create another.
   - Call `create_trigger` with:
     - `schedule_type`: `"cron"`
     - `cron_expression`: `"*/15 * * * *"` (15-minute check-ins, the finest supported cron interval)
     - `resume_current_conversation`: `true`
     - `skip_if_still_running`: `true`
     - `end_time`: 24 hours from now (RFC 3339 with explicit UTC offset) as a safety cap
     - `prompt`: A self-contained check-in note stating:
       - This is a scheduled `pr-autofix` check-in for `<owner>/<repo>#<N>` (and whether you opened this PR, plus whether `reviewoie-loop` is active for it).
       - Inspect PR state, CI checks, reviews, and inline comments via `gh`.
       - Fix CI failures and valid review feedback per `pr-autofix` (and follow `reviewoie-loop` for `reviewoie` reviews on `hoiekim/*` PRs).
       - When finished (PR merged/closed, `reviewoie` approved with green CI and no unaddressed comments, or handing back to the user), call `list_triggers` to find this conversation's trigger and call `delete_trigger` on it.
   - If `create_trigger` fails, retry once. If it still fails, tell the user auto-fix is off for `<owner>/<repo>#<N>` and explain why.

   ### Fallback: Local environment without `create_trigger`

   - Watch CI for the current head commit using `gh pr checks <N> -R <owner>/<repo> --watch` (via `run_command` in the background) and fix any failures that appear.
   - For ongoing review/comment monitoring while the local session stays open, you may run a single bounded background watcher command (polling `gh` every 3–5 minutes for up to 90 minutes, exiting as soon as the PR closes/merges, CI fails, or a new review/comment arrives on the current head).
   - If unattended background monitoring is not possible or times out, tell the user clearly that scheduled triggers are unavailable in this local session, report the current PR status, and let them know they can ask for a check-in or use a cloud session for unattended monitoring.

4. **Tell the user in your reply:**
   - Do **not** ask whether they want you to watch the PR.
   - Explicitly state that PR auto-fix is on for `<owner>/<repo>#<N>` (and that `reviewoie-loop` is active if the owner is `hoiekim`), then end your turn to wait for check-ins.

## On each check-in

1. **Inspect current PR state:**
   ```bash
   gh pr view <N> -R <owner>/<repo> --json state,headRefOid,headRefName,author,statusCheckRollup,reviews,reviewRequests,comments
   gh pr checks <N> -R <owner>/<repo>
   gh api repos/<owner>/<repo>/pulls/<N>/comments --paginate \
     --jq '.[] | {id, path, line, in_reply_to_id, user: .user.login, body, created_at}'
   ```
2. **If the PR is `MERGED` or `CLOSED`:** delete this conversation's trigger (`list_triggers` → `delete_trigger`), inform the user, and stop.
3. **If CI failed on the current head:**
   - Find the failing run (`gh run list -R <owner>/<repo> --branch <headRefName> --limit 5 --json databaseId,workflowName,status,conclusion,headSha`) and inspect failed logs (`gh run view <run-id> -R <owner>/<repo> --log-failed | tail -200`).
   - Fix the root cause, verify locally when possible, commit, and push to the PR branch.
4. **If new reviews or review comments arrived:**
   - For `reviewoie` on `hoiekim/*` PRs, follow the `reviewoie-loop` skill.
   - For comments from other reviewers, address valid findings, commit, and push fixes to the PR branch.
5. **If nothing new needs action:** leave the trigger active and end your turn briefly without repeating work.
6. **Clean up when done:** Whenever stopping monitoring (merged, closed, `reviewoie-loop` approved with green CI and no pending comments, or handing back to the user), always call `list_triggers` and `delete_trigger` so the cron job stops firing.

## Hard safety rules (always win)

- **Never push** to a PR that you did not open unless the user explicitly asks you to.
- **Never approve** a PR.
- **Never merge** a PR.
- **Never push directly** to `main` or `master`.

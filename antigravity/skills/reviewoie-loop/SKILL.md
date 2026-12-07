---
name: reviewoie-loop
description: Drives a hoiekim/* pull request through automated code review by GitHub user reviewoie until approved (check status, request review, wait via bounded background watcher without trigger prompts, address findings in one round, reply only on declined findings, wait for CI, re-request up to 6 rounds). Use whenever PR auto-fix or monitoring is turned on for any hoiekim/* PR, or when asked to run a reviewoie review loop.
---
# Reviewoie Review Loop

Drives a `hoiekim/*` pull request through automated code review by GitHub user
`reviewoie` until `reviewoie` approves the current head commit. Works in both
cloud (remote agent) and local (desktop) Antigravity environments.

## Scope and constants

- **Owner:** `hoiekim` (case-insensitive, any repository). Do nothing for PRs under other owners.
- **Reviewer:** `reviewoie` (automated code reviewer).
- **Max rounds:** `6` reviews from `reviewoie` without an approval.
- **Repeat-finding limit:** Stop if a finding returns after you have addressed it **twice**.
- **Missing-review fallback:** Re-request once if no review arrives after **~90 minutes**.

This skill authorizes requesting `reviewoie` reviews, running the bounded
background watcher via `run_command`, and replying on declined findings for
`hoiekim/*` PRs under auto-fix, without asking the user each round.

## GitHub CLI setup (cloud and local)

Look up and follow the `github` skill for invoking `gh` (on cloud VMs `gh` is on
`PATH`; on local desktop use the `github` skill's launcher script when available
and keep `git` separate from `gh`).

## Loop steps

### 1. Check where review stands first

Always inspect the current PR state before acting so re-runs are idempotent:

```bash
gh pr view <N> -R hoiekim/<repo> --json state,headRefOid,headRefName,reviewRequests
gh api repos/hoiekim/<repo>/pulls/<N>/reviews --paginate \
  --jq '[.[] | select(.user.login == "reviewoie")] | {count: length, latest: (last | {id, state, commit_id, submitted_at, body})}'
```

- **PR is `MERGED` or `CLOSED`:** Stop any active watcher (`manage_task` `list` → `kill`) and delete any opt-in trigger (`list_triggers` → `delete_trigger`) if one was created, then stop.
- **`reviewoie`'s latest review is `APPROVED` and `commit_id` equals `headRefOid`:** The loop is done; do nothing more. Stop any active watcher (and delete any opt-in trigger) if CI is green and no other comments remain, and inform the user.
- **`reviewoie` is already in `reviewRequests`:** A review is already on its way; go to step 2.
- **Otherwise:** Request a review from `reviewoie`:
  ```bash
  gh pr edit <N> --repo hoiekim/<repo> --add-reviewer reviewoie
  ```
  *(API equivalent: `gh api -X POST repos/hoiekim/<repo>/pulls/<N>/requested_reviewers -f "reviewers[]=reviewoie"`. Requesting again after `reviewoie` has already reviewed re-requests it.)*

### 2. Wait for the review (bounded background watcher, no `create_trigger`)

`reviewoie` typically takes **10 to 60 minutes** to post a review.

> **Do not call `create_trigger` by default.** Creating a scheduled trigger prompts the user for permission. Only use `create_trigger` if the user explicitly asks for scheduled cron monitoring.

- **Default: Bounded background watcher (`run_command` + reactive wakeup):**
  - Check `manage_task` (`Action: "list"`) first so at most **one** shared watcher (from `pr-autofix` / `reviewoie-loop`) runs for this PR.
  - If no watcher is running for this PR, capture the current baselines (`HEAD_SHA`, max review ID, max inline comment ID, max issue comment ID, failing CI count) and launch the 90-minute bounded background watcher from `pr-autofix` via `run_command` with **`WaitMsBeforeAsync: 500`** and **`IsDaemon: false`** (omitted).
  - **Do NOT poll `manage_task` (`status`) or sleep synchronously.** End your turn immediately after the watcher is sent to the background — Antigravity's reactive wakeup will automatically resume you as soon as a new review/comment/CI failure arrives, the PR closes, or the 90-minute timeout elapses.
  - **90-minute fallback (`EVENT: timeout`):** If the watcher finishes 90 minutes with still no `reviewoie` review on the current `headRefOid`, re-request `reviewoie` **once** for that head and launch one more 90-minute background watcher. If a second 90-minute watcher also times out with still no review on that head, stop and tell the user.
- **Opt-in only (`create_trigger`):**
  - Only if the user explicitly asked for scheduled cron check-ins: reuse the active `pr-autofix` check-in trigger (`*/15 * * * *`, `resume_current_conversation: true`, `skip_if_still_running: true`) if one exists, and track the request timestamp for the same 90-minute fallback.

### 3. When `reviewoie` posts a review on the current head

Fetch both the review body and all inline review comments from `reviewoie`:

```bash
gh api repos/hoiekim/<repo>/pulls/<N>/reviews --paginate \
  --jq '[.[] | select(.user.login == "reviewoie")] | last'
gh api repos/hoiekim/<repo>/pulls/<N>/comments --paginate \
  --jq '[.[] | select(.user.login == "reviewoie")] | map({id, pull_request_review_id, path, line, body, created_at})'
```

Handle the review by state:

- **`APPROVED`:**
  - The loop is done. Push nothing more and do not request `reviewoie` again.
  - Stop any active watcher (`manage_task` `list` → `kill`) and delete any opt-in trigger (`list_triggers` → `delete_trigger`) if one was created.
  - Tell the user `hoiekim/<repo>#<N>` is approved, and **list any findings the approving review still carries without fixing them** unless the user asks.
- **Blocked or could not run:**
  - If the review says it was blocked or could not run, do **not** re-request.
  - Stop any active watcher (and delete any opt-in trigger if created) and tell the user what it said.
- **Any other state (`CHANGES_REQUESTED`, `COMMENTED`):**
  1. Check step 4 stop conditions before pushing or re-requesting.
  2. Address every finding from the review body and its inline comments in **one round of commits**:
     - Fix what is right.
     - Where you **decline** a finding, explain why on the PR so the next review round sees your reasoning:
       - Inline comment:
         ```bash
         gh api -X POST repos/hoiekim/<repo>/pulls/<N>/comments/<comment_id>/replies -f body="<explanation>"
         ```
       - Review-body findings: post one PR comment (`gh pr comment <N> -R hoiekim/<repo> --body "<explanation>"`).
     - **Say nothing on the PR about findings you fixed.**
  3. Push the commit(s) to the PR branch.
  4. Wait for CI on the new head (`gh pr checks <N> -R hoiekim/<repo> --watch`, run via `run_command` in the background with `WaitMsBeforeAsync: 500` if checks are pending) and fix anything CI breaks before re-requesting `reviewoie`. (If the repo has no CI checks configured, proceed immediately.)
  5. Once CI is green on the new head, re-request `reviewoie` (`gh pr edit <N> --repo hoiekim/<repo> --add-reviewer reviewoie`) and go back to step 2 with fresh baselines.

### 4. Stop conditions (hand back to the user)

Stop, kill any active watcher (`manage_task` `list` → `kill`) and delete any opt-in
trigger (`list_triggers` → `delete_trigger`) if one was created, and hand the PR
back to the user instead of re-requesting when:
- A finding returns after you have addressed it **twice**, or
- `reviewoie` has posted **6 reviews** on the PR without an approval.

## Interaction with other reviewers and safety rules

- Reviews and comments from anyone other than `reviewoie` follow the `pr-autofix` rules as usual; this loop does not wait on them.
- **Hard safety rules always win:** never push to a PR you did not open (unless the user explicitly asks), never approve, and never merge.

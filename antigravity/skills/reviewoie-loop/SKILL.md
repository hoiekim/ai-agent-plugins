---
name: reviewoie-loop
description: Drives a hoiekim/* pull request through automated code review by GitHub user reviewoie until approved (check status, request review, wait via scheduled check-in or local watcher, address findings in one round, reply only on declined findings, wait for CI, re-request up to 6 rounds). Use whenever PR auto-fix or monitoring is turned on for any hoiekim/* PR, or when asked to run a reviewoie review loop.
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

This skill authorizes requesting `reviewoie` reviews and replying on declined
findings for `hoiekim/*` PRs under auto-fix, without asking the user each round.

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

- **PR is `MERGED` or `CLOSED`:** Delete any active monitoring trigger (`list_triggers` → `delete_trigger`) and stop.
- **`reviewoie`'s latest review is `APPROVED` and `commit_id` equals `headRefOid`:** The loop is done; do nothing more. Delete any active trigger if CI is green and no other comments remain, and inform the user.
- **`reviewoie` is already in `reviewRequests`:** A review is already on its way; go to step 2.
- **Otherwise:** Request a review from `reviewoie`:
  ```bash
  gh pr edit <N> --repo hoiekim/<repo> --add-reviewer reviewoie
  ```
  *(API equivalent: `gh api -X POST repos/hoiekim/<repo>/pulls/<N>/requested_reviewers -f "reviewers[]=reviewoie"`. Requesting again after `reviewoie` has already reviewed re-requests it.)*

### 2. Wait for the review (do not synchronously sleep)

`reviewoie` typically takes **10 to 60 minutes** to post a review. End your turn
rather than sleeping or tight-polling.

- **With `create_trigger` (cloud & local where supported):**
  - Reuse the active `pr-autofix` check-in trigger for this PR (`*/15 * * * *`, `resume_current_conversation: true`, `skip_if_still_running: true`) if one already exists in `list_triggers`; otherwise create one (with `end_time` 24 hours out).
  - **90-minute fallback:** Track the timestamp when `reviewoie` was requested for the current `headRefOid`. If ~90 minutes pass with still no review on the current head, re-request `reviewoie` **once** for that head and continue waiting. If another ~90 minutes pass with still no review, delete the trigger and tell the user.
- **Without `create_trigger` (local fallback):**
  - Run a single bounded background watcher via `run_command` that checks `reviewoie`'s latest review every 3–5 minutes for up to 90 minutes and exits as soon as a new review for `headRefOid` arrives or the PR closes. If 90 minutes pass without a review, re-request once and inform the user if unattended waiting is not possible.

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
  - Delete any active monitoring trigger (`list_triggers` → `delete_trigger`).
  - Tell the user `hoiekim/<repo>#<N>` is approved, and **list any findings the approving review still carries without fixing them** unless the user asks.
- **Blocked or could not run:**
  - If the review says it was blocked or could not run, do **not** re-request.
  - Delete any active trigger and tell the user what it said.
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
  4. Wait for CI on the new head (`gh pr checks <N> -R hoiekim/<repo>`) and fix anything CI breaks before re-requesting `reviewoie`.
  5. Once CI is green on the new head, re-request `reviewoie` (`gh pr edit <N> --repo hoiekim/<repo> --add-reviewer reviewoie`) and go back to step 2.

### 4. Stop conditions (hand back to the user)

Stop, delete any active monitoring trigger (`list_triggers` → `delete_trigger`),
and hand the PR back to the user instead of re-requesting when:
- A finding returns after you have addressed it **twice**, or
- `reviewoie` has posted **6 reviews** on the PR without an approval.

## Interaction with other reviewers and safety rules

- Reviews and comments from anyone other than `reviewoie` follow the `pr-autofix` rules as usual; this loop does not wait on them.
- **Hard safety rules always win:** never push to a PR you did not open (unless the user explicitly asks), never approve, and never merge.

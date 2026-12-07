# Antigravity Skills

Ports of the `hoiekim` PR automation workflows as Antigravity skills, designed
to work in both cloud (remote agent) and local (desktop) Antigravity
environments.

| Skill | What it does |
| --- | --- |
| [`pr-autofix`](skills/pr-autofix/SKILL.md) | Automatically monitors CI and review comments for every PR Antigravity opens (without asking), and hands `hoiekim/*` PRs off to `reviewoie-loop`. |
| [`reviewoie-loop`](skills/reviewoie-loop/SKILL.md) | Drives a `hoiekim/*` PR through automated review by [`reviewoie`](https://github.com/reviewoie): check status, request review, wait, address findings in one round, reply only on declined findings, wait for CI, and re-request until approved (up to 6 rounds). |

## Install

In an Antigravity session with this repository checked out (or attached to your
project), ask Antigravity to install the skills from `antigravity/skills/pr-autofix`
and `antigravity/skills/reviewoie-loop` using `save_skill` (or `update_skill` to
update existing installs). Custom skills saved in Antigravity apply across both
cloud and local environments.

## Differences from the Claude Code plugins

- **Triggering:** Antigravity uses skill matching (`SKILL.md` descriptions) rather
  than Claude Code's `tool.call` / `prompt.submit` hook engine.
- **Waiting for events:** Instead of Claude Code's server-side GitHub webhook
  subscriptions (`subscribe_pr_activity` / `/autofix-pr`), the skills use a
  bounded background `run_command` watcher (polling `gh` every 2 minutes for up
  to 90 minutes, waking the session automatically via Antigravity's reactive
  wakeup as soon as an event arrives). This avoids `create_trigger` permission
  prompts; `create_trigger` cron check-ins remain available only if explicitly
  requested by the user.

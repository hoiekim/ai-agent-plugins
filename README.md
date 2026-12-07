# ai-agent-plugins

Plugins and skills for the `hoiekim` repositories across AI coding agents.

## Claude Code

Published as a Claude Code plugin marketplace (`.claude-plugin/marketplace.json`).

| Plugin | What it does |
| --- | --- |
| [`reviewoie-loop`](plugins/reviewoie-loop) | When PR auto-fix is turned on for a `hoiekim/*` PR, request a review from `reviewoie`, wait for it, address the findings and re-request until it approves. |
| [`pr-autofix`](plugins/pr-autofix) | Turns on PR auto-fix for every PR Claude opens, without asking: subscribes a cloud session to the PR, or runs `/autofix-pr` in a local one. |

### Install (Claude Code)

At the prompt of a Claude Code terminal session, for each plugin you want:

```
/plugin install reviewoie-loop --marketplace hoiekim/ai-agent-plugins
```

```
/plugin install pr-autofix --marketplace hoiekim/ai-agent-plugins
```

Answer `y` to add the marketplace, then pick a scope (user scope loads it in
every session you start after).

From a shell:

```bash
claude plugin install reviewoie-loop --marketplace hoiekim/ai-agent-plugins
```

```bash
claude plugin install pr-autofix --marketplace hoiekim/ai-agent-plugins
```

In the desktop app, where `/plugin` does not run: click + next to the prompt
box, then Plugins, Add marketplace with `hoiekim/ai-agent-plugins`, then Add
plugin for each one.

#### In a repository's settings

To have every session in a repository load it, cloud sessions included, add
this to that repository's `.claude/settings.json`:

```json
{
  "extraKnownMarketplaces": {
    "hoiekim": { "source": { "source": "github", "repo": "hoiekim/ai-agent-plugins" } }
  },
  "enabledPlugins": { "reviewoie-loop@hoiekim": true, "pr-autofix@hoiekim": true }
}
```

While this repository is private, installing needs a git credential for
github.com that can read it.

## Antigravity

Skills for cloud and local Antigravity environments live under [`antigravity/`](antigravity/README.md):

| Skill | What it does |
| --- | --- |
| [`pr-autofix`](antigravity/skills/pr-autofix/SKILL.md) | Automatically monitors CI and review comments for every PR Antigravity opens (without asking), and hands `hoiekim/*` PRs off to `reviewoie-loop`. |
| [`reviewoie-loop`](antigravity/skills/reviewoie-loop/SKILL.md) | Drives a `hoiekim/*` PR through automated review by `reviewoie` until approved (up to 6 rounds), using a bounded background watcher (no trigger permission prompts). |

See [`antigravity/README.md`](antigravity/README.md) for install instructions.

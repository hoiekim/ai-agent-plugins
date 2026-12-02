import type { EngineInterface, Register } from 'claude-code'

// Auto-fix is the session's subscription to a PR's activity: the
// PR-activity subscription tool, served by whichever MCP server the host
// names (claude-code-remote in cloud sessions), so it is matched by suffix.
const SUBSCRIBE = /^mcp__.+__subscribe_pr_activity$/

// The ways Claude opens a PR:
// - `gh pr create` (alias `gh pr new`) where porcelain gh works.
// - A POST to the REST pulls collection, `gh api repos/o/r/pulls -f ...`, the
//   one way cloud sessions have; curl to api.github.com reads the same.
// - A GitHub MCP server's `create_pull_request` tool.
const CREATE_PR_TOOL = /^mcp__.+__create_pull_request$/
const GH_PR_CREATE = /\bgh\s+pr\s+(?:create|new)\b/
// The pulls collection itself, never a path under one PR (`pulls/5/...`).
const PULLS_ENDPOINT = /\brepos\/([^\s/'"]+)\/([^\s/'"]+)\/pulls\/?(?=$|[\s'"?])/m
// Cheap gate for the Bash hook; `opensPR` decides.
const MAY_OPEN_PR = /\bgh\s+pr\s+(?:create|new)\b|\brepos\/[^\s/'"]+\/[^\s/'"]+\/pulls\b/
const METHOD = /(?:^|\s)(?:-X|--method|--request)(?:\s*|=)['"]?([A-Za-z]+)/
// gh api and curl send a POST when given a body and no method.
const BODY_FLAG = /(?:^|\s)(?:-[fFd]|--field|--raw-field|--input|--data(?:-raw|-binary|-urlencode)?|--json)(?=[\s=])/

const opensPR = (command: string) => {
  if (GH_PR_CREATE.test(command)) return true
  if (!PULLS_ENDPOINT.test(command)) return false
  const method = METHOD.exec(command)?.[1]
  return method ? method.toUpperCase() === 'POST' : BODY_FLAG.test(command)
}

type PR = { owner: string; repo: string; pullNumber: number }
type Repo = { owner: string; repo: string }

const NAME = /^[\w.-]+$/
// The repository a command names outright; `{owner}/{repo}` gh fills in itself.
const endpointRepo = (command: string): Repo | undefined => {
  const [, owner = '', repo = ''] = PULLS_ENDPOINT.exec(command) ?? []
  return NAME.test(owner) && NAME.test(repo) ? { owner, repo } : undefined
}

// The created PR in a tool's output, most telling form first:
// - the REST response's own `html_url`, its first one (a URL in the body is a
//   JSON-escaped string, and the user's and repos' html_urls are not /pull/ URLs);
// - a line holding only a PR URL: `gh pr create`, or `--jq .html_url`;
// - given the repository: any PR URL of it (an MCP server's short answer),
//   a `"number"` field, or a bare number (`--jq .number`).
const HTML_URL = /"html_url"\s*:\s*"https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/pull\/(\d+)"/
const URL_LINE = /^\s*"?https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/pull\/(\d+)"?\s*$/gm
const NUMBER_FIELD = /"number"\s*:\s*(\d+)/
const NUMBER_ONLY = /^\s*(\d+)\s*$/

const toPR = (match: RegExpExecArray | RegExpMatchArray | null | undefined): PR | undefined => {
  const [, owner, repo, pullNumber] = match ?? []
  return owner && repo && pullNumber ? { owner, repo, pullNumber: Number(pullNumber) } : undefined
}

const findPR = (text: string, known?: Repo): PR | undefined => {
  const fromJson = toPR(HTML_URL.exec(text))
  if (fromJson) return fromJson
  const fromLine = toPR([...text.matchAll(URL_LINE)].at(-1))
  if (fromLine) return fromLine
  if (!known) return undefined

  const { owner, repo } = known
  const escape = (s: string) => s.replace(/[.]/g, '\\.')
  const ofRepo = new RegExp(`https://github\\.com/(${escape(owner)})/(${escape(repo)})/pull/(\\d+)`, 'i')
  const fromUrl = toPR(ofRepo.exec(text))
  if (fromUrl) return fromUrl
  const [, pullNumber] = NUMBER_FIELD.exec(text) ?? NUMBER_ONLY.exec(text) ?? []
  return pullNumber ? { owner, repo, pullNumber: Number(pullNumber) } : undefined
}

// The tool's arguments are model-written; keep only what a name can be.
const slug = (value: unknown) => String(value ?? '').replace(/[^\w.-]/g, '')

const turnedOn = (ref: string, answer: string) =>
  `pr-autofix: auto-fix is on for ${ref}. The user's pr-autofix plugin subscribed this session to the PR's activity as soon as it opened, because they want auto-fix on for every PR you open. Don't ask whether to watch it and don't subscribe again: its CI results, comments and reviews arrive here as PR events, and the auto-fix rules arrive with the subscription.created event. Say in your reply that auto-fix is on. The subscribe tool answered: ${answer || '(nothing)'}`

const failed = (ref: string, reason: string) =>
  `pr-autofix: ${ref} is open, but turning auto-fix on for it failed: ${reason}. Call the subscribe_pr_activity tool for it once yourself; if that fails too, tell the user auto-fix is off for this PR and why.`

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

// A cloud session: subscribe the session to the PR.
const subscribe = async ($: EngineInterface, tool: `mcp__${string}__${string}`, pr: PR, ref: string) => {
  try {
    const sub = await $.tool.call({ tool, owner: pr.owner, repo: pr.repo, pullNumber: pr.pullNumber })
    if (sub.deny !== undefined) return [failed(ref, sub.deny)]
    if (sub.isError) return [failed(ref, sub.text || 'the tool reported an error')]
    // Another plugin's note on the subscription (reviewoie-loop's) rides along.
    return [turnedOn(ref, sub.text ?? ''), ...(sub.context ?? [])]
  } catch (error) {
    return [failed(ref, errorText(error))]
  }
}

// A local session has no subscribe tool. There auto-fix is `/autofix-pr`,
// which starts a cloud session to watch the PR of the branch checked out in
// the session's folder, so the PR just opened has to be that one.
const AUTOFIX_COMMAND = 'autofix-pr'
const PR_URL = /https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/pull\/(\d+)/
// The PRs /autofix-pr was queued for, so one PR never starts two cloud sessions.
const queued = new Set<string>()

const notLocally = (ref: string, why: string) =>
  `pr-autofix: ${ref} is open, but auto-fix couldn't be turned on for it here: ${why} Tell the user auto-fix is off for this PR and that they can run /autofix-pr from a checkout of its branch.`

const autofixLocally = async ($: EngineInterface, pr: PR, ref: string) => {
  try {
    if (!(await $.command.list()).some(c => c.name === AUTOFIX_COMMAND))
      return notLocally(ref, 'this session has no /autofix-pr command (it needs a claude.ai login, and an organization can turn remote sessions off).')

    const view = await $.process.run(['gh', 'pr', 'view', '--json', 'url'], { timeoutMs: 20_000 })
    const current = view.exitCode === 0 ? toPR(PR_URL.exec(view.stdout)) : undefined
    const key = ref.toLowerCase()
    if (!current || `${current.owner}/${current.repo}#${current.pullNumber}`.toLowerCase() !== key)
      return notLocally(ref, "/autofix-pr acts on the PR of the branch checked out in this session's folder, and that isn't this PR.")

    if (!queued.has(key)) {
      queued.add(key)
      // `$.command.run` refuses a call from a hook the turn waits on, so it is
      // started from a timer; it then waits for the session to be idle.
      $.clock.after(0, () => {
        $.command.run({ command: AUTOFIX_COMMAND }).catch(error => {
          queued.delete(key)
          $.ui.toast(`pr-autofix: /autofix-pr didn't run for ${ref}: ${errorText(error)}`)
        })
      })
    }
    return `pr-autofix: ${ref} is open, and /autofix-pr will run for it as soon as this turn ends, because the user wants auto-fix on for every PR you open. It starts a cloud session that watches the PR and fixes its CI failures and review comments. Don't ask whether to watch the PR and don't tell the user to run /autofix-pr. Say in your reply that auto-fix starts when this turn ends.`
  } catch (error) {
    return notLocally(ref, `checking whether /autofix-pr could take it failed (${errorText(error)}).`)
  }
}

// Turns auto-fix on for the PR and adds what happened to the result the model reads.
const withAutofix = async <R extends { context?: readonly string[] }>($: EngineInterface, ran: R, pr: PR): Promise<R> => {
  const ref = `${pr.owner}/${pr.repo}#${pr.pullNumber}`
  const tool = (await $.tool.list()).find(t => SUBSCRIBE.test(t.name))?.name as `mcp__${string}__${string}` | undefined
  const notes = tool ? await subscribe($, tool, pr, ref) : [await autofixLocally($, pr, ref)]
  return { ...ran, context: [...(ran.context ?? []), ...notes] }
}

export const register: Register = on => {
  on('tool.call', { tool: 'Bash', command: MAY_OPEN_PR }, async ($, e, next) => {
    const ran = await next(e)
    if (ran.deny !== undefined || ran.isError || !opensPR(e.command)) return ran

    const pr = findPR(ran.text ?? '', endpointRepo(e.command))
    return pr ? withAutofix($, ran, pr) : ran
  }).catch(($, e, next) => next(e))

  on('tool.call', { tool: CREATE_PR_TOOL }, async ($, e, next) => {
    const ran = await next(e)
    if (ran.deny !== undefined || ran.isError) return ran

    // A regex on `tool` doesn't narrow `e` to the MCP branch, so read the arguments loosely.
    const args: Record<string, unknown> = e
    const owner = slug(args.owner)
    const repo = slug(args.repo)
    const pr = findPR(ran.text ?? '', owner && repo ? { owner, repo } : undefined)
    return pr ? withAutofix($, ran, pr) : ran
  }).catch(($, e, next) => next(e))
}

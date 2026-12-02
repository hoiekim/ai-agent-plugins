import { expect, test, type TestBody } from 'claude-code/testing'

const SUBSCRIBE = 'mcp__claude-code-remote__subscribe_pr_activity'

type Answer = { result: unknown; text?: string; isError?: true; context?: string[] }

// A cloud session: the subscribe tool is served, and each call to it is recorded.
// `answers` stands for every other tool the test runs.
const cloud = (on: Parameters<TestBody>[1], answers: (e: { tool: string; command?: unknown }) => Answer, subscribed: unknown[] = [], tools = [SUBSCRIBE]) => {
  on('tool.list', () => ({ value: tools.map(name => ({ name, description: '', mcp: name.startsWith('mcp__') })) }))
  on('tool.call', (_, e) => {
    if (e.tool !== SUBSCRIBE) return answers(e)
    const { tool, tool_use_id, ...args } = e as Record<string, unknown>
    subscribed.push(args)
    return { result: 'ok', text: 'Subscribed to PR activity.' }
  })
  return subscribed
}

// `gh api` answers a POST to the pulls collection with the new PR, compact.
const CREATED = (owner: string, repo: string, n: number) =>
  JSON.stringify({
    url: `https://api.github.com/repos/${owner}/${repo}/pulls/${n}`,
    id: 1,
    html_url: `https://github.com/${owner}/${repo}/pull/${n}`,
    number: n,
    state: 'open',
    user: { login: 'claude', html_url: 'https://github.com/claude' },
    body: `Follows https://github.com/${owner}/${repo}/pull/${n - 1}`,
    head: { repo: { html_url: `https://github.com/${owner}/${repo}` } },
  })

test('gh api POST to the pulls collection turns auto-fix on for the new PR', async ($, on) => {
  const subscribed = cloud(on, () => ({ result: {}, text: CREATED('hoiekim', 'budget', 1201) }))

  const ran = await $.tool.call({
    tool: 'Bash',
    command: `gh api repos/hoiekim/budget/pulls -f title='Fix totals' -f head=claude/fix -f base=main -f body="$(cat <<'EOF'\nFixes totals; see repos/hoiekim/budget/pulls/1200\nEOF\n)"`,
  })

  expect(subscribed).toEqual([{ owner: 'hoiekim', repo: 'budget', pullNumber: 1201 }])
  expect(ran.context?.length).toBe(1)
  expect(ran.context?.[0]).toContain('auto-fix is on for hoiekim/budget#1201')
  expect(ran.context?.[0]).toContain('Subscribed to PR activity.')
})

test('an explicit POST with --input, and with {owner}/{repo} placeholders, counts', async ($, on) => {
  const subscribed = cloud(on, () => ({ result: {}, text: CREATED('hoiekim', 'mail', 7) }))

  await $.tool.call({ tool: 'Bash', command: 'gh api --method POST /repos/{owner}/{repo}/pulls --input pr.json' })
  await $.tool.call({ tool: 'Bash', command: 'gh api -XPOST "repos/hoiekim/mail/pulls" --input pr.json' })

  expect(subscribed).toEqual([
    { owner: 'hoiekim', repo: 'mail', pullNumber: 7 },
    { owner: 'hoiekim', repo: 'mail', pullNumber: 7 },
  ])
})

test('gh pr create, and --jq picking the URL or the number, count', async ($, on) => {
  const outputs: Record<string, string> = {
    'git push -u origin claude/x && gh pr create --fill': 'Creating pull request for claude/x into main in hoiekim/stack\n\nhttps://github.com/hoiekim/stack/pull/76\n',
    "gh api repos/hoiekim/stack/pulls -f title=t -f head=h -f base=main --jq .html_url": 'https://github.com/hoiekim/stack/pull/77\n',
    'gh api repos/hoiekim/stack/pulls -f title=t -f head=h -f base=main -q .number': '78\n',
  }
  const subscribed = cloud(on, e => ({ result: {}, text: outputs[String(e.command)] ?? '' }))

  for (const command of Object.keys(outputs)) await $.tool.call({ tool: 'Bash', command })

  expect(subscribed.map(s => (s as { pullNumber: number }).pullNumber)).toEqual([76, 77, 78])
})

test('reads of PRs, and writes under one PR, turn nothing on', async ($, on) => {
  const subscribed = cloud(on, () => ({ result: {}, text: CREATED('hoiekim', 'budget', 5) }))

  for (const command of [
    'gh api repos/hoiekim/budget/pulls',
    'gh api repos/hoiekim/budget/pulls/5',
    'gh api -X GET repos/hoiekim/budget/pulls -f state=open',
    'gh api repos/hoiekim/budget/pulls/5 -X PATCH -f title=new',
    'gh api repos/hoiekim/budget/pulls/5/requested_reviewers -f "reviewers[]=reviewoie"',
    'gh api repos/hoiekim/budget/pulls/5/comments -f body=hi',
    'gh pr view 5 --json url',
  ]) {
    const ran = await $.tool.call({ tool: 'Bash', command })
    expect(ran.context).toBeUndefined()
  }

  expect(subscribed).toEqual([])
})

test('a PR that failed to open turns nothing on', async ($, on) => {
  const subscribed = cloud(on, () => ({
    result: {},
    isError: true,
    text: 'a pull request for branch "claude/x" into branch "main" already exists:\nhttps://github.com/hoiekim/stack/pull/76',
  }))

  const ran = await $.tool.call({ tool: 'Bash', command: 'gh pr create --fill' })

  expect(subscribed).toEqual([])
  expect(ran.context).toBeUndefined()
})

test("a GitHub MCP server's create_pull_request turns auto-fix on", async ($, on) => {
  const subscribed = cloud(on, () => ({ result: 'ok', text: '{"id":"2981","url":"https://github.com/hoiekim/turnip-ios/pull/330"}' }))

  const ran = await $.tool.call({ tool: 'mcp__github__create_pull_request', owner: 'hoiekim', repo: 'turnip-ios', title: 't', head: 'h', base: 'main' })

  expect(subscribed).toEqual([{ owner: 'hoiekim', repo: 'turnip-ios', pullNumber: 330 }])
  expect(ran.context?.[0]).toContain('auto-fix is on for hoiekim/turnip-ios#330')
})

test('a session with no subscribe tool (a local one) is left as it was', async ($, on) => {
  const subscribed = cloud(on, () => ({ result: {}, text: CREATED('hoiekim', 'budget', 9) }), [], ['Bash'])

  const ran = await $.tool.call({ tool: 'Bash', command: 'gh api repos/hoiekim/budget/pulls -f title=t -f head=h -f base=main' })

  expect(subscribed).toEqual([])
  expect(ran.context).toBeUndefined()
  expect(ran.text).toBe(CREATED('hoiekim', 'budget', 9))
})

test('a failed subscription tells the model to try once and then tell the user', async ($, on) => {
  on('tool.list', () => ({ value: [{ name: SUBSCRIBE, description: '', mcp: true }] }))
  on('tool.call', (_, e) =>
    e.tool === SUBSCRIBE
      ? { result: 'error', isError: true, text: 'GitHub App not installed on hoiekim/budget' }
      : { result: {}, text: CREATED('hoiekim', 'budget', 10) },
  )

  const ran = await $.tool.call({ tool: 'Bash', command: 'gh api repos/hoiekim/budget/pulls -f title=t -f head=h -f base=main' })

  expect(ran.context?.length).toBe(1)
  expect(ran.context?.[0]).toContain('turning auto-fix on for it failed: GitHub App not installed on hoiekim/budget')
})

test("another plugin's note on the subscription reaches the model", async ($, on) => {
  on('tool.list', () => ({ value: [{ name: SUBSCRIBE, description: '', mcp: true }] }))
  on('tool.call', (_, e) =>
    e.tool === SUBSCRIBE
      ? { result: 'ok', text: 'Subscribed.', context: ['reviewoie-loop: auto-fix is on for hoiekim/budget#11.'] }
      : { result: {}, text: CREATED('hoiekim', 'budget', 11) },
  )

  const ran = await $.tool.call({ tool: 'Bash', command: 'gh api repos/hoiekim/budget/pulls -f title=t -f head=h -f base=main' })

  expect(ran.context?.length).toBe(2)
  expect(ran.context?.[1]).toBe('reviewoie-loop: auto-fix is on for hoiekim/budget#11.')
})

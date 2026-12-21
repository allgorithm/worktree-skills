import { assert, mockHost, mount, test } from 'orca/testing'
import type { SkillsSnapshot } from './protocol'
import * as panel from './panel'

const loaded: SkillsSnapshot = {
  scannedAt: Date.UTC(2026, 10, 12),
  truncated: false,
  capped: false,
  worktrees: [
    {
      id: 'wt-demo',
      name: 'Demo',
      kind: 'worktree',
      branch: 'main',
      path: '/tmp/demo',
      project: 'alpha',
      focused: true,
      skills: [
        {
          name: 'demo',
          description: 'Reads the workspace.',
          scope: 'worktree',
          source: 'Agent Skills',
          location: '.agents/skills/demo',
          loaded: true,
          tokens: 7,
          manual: false,
          bytes: 3072,
          identity: 'demo-id'
        }
      ]
    }
  ],
  home: [
    {
      name: 'everywhere-skill',
      description: 'Applies in every worktree.',
      scope: 'home',
      source: 'Cursor',
      location: '~/.cursor/skills/everywhere-skill',
      loaded: true,
      tokens: 11,
      manual: false,
      bytes: 1024,
      identity: 'home-id'
    }
  ],
  agents: [
    {
      terminalId: 'term-1',
      title: 'Claude',
      agent: 'claude',
      state: 'working',
      memoryBytes: 50 * 1024 * 1024,
      stateStartedAt: Date.UTC(2026, 10, 12)
    }
  ]
}

test('shows the worktree skill and filters the list', async () => {
  const host = mockHost({ requests: { 'skills.snapshot': () => loaded } })
  const view = await mount(panel, { host })
  const before = drawn(view)
  assert.match(before, /This worktree/)
  assert.match(before, /4 KB/)
  assert.match(before, /~18/)
  assert.match(before, /context tokens/)
  assert.match(before, /Highest: everywhere-skill/)
  assert.match(before, /Everywhere/)
  assert.match(before, /loads them in every checkout/)
  assert.match(before, /including ones outside the scope/)
  assert.match(before, /Where the skills in this scope live/)
  assert.match(before, /2 sources/)
  assert.match(before, /3 KB/)
  assert.match(before, /~7 tokens/)
  assert.match(before, /1 agent running/)
  assert.equal(before.includes('50 MB'), false)
  assert.equal(before.includes('everywhere-skill ·'), false)
  assert.match(before, /Workspace/)
  assert.match(before, /Unloaded only/)
  assert.equal(before.includes('By size'), false)
  assert.match(before, /"label":"On"/)
  assert.match(before, /"open":false/)
  assert.equal(/"label":"Unload"/.test(before), false)
  assert.deepEqual(view.warnings, [])

  assert.equal(before.includes('Reads the workspace'), false)
  await view.toggle({ type: 'Collapsible', label: 'demo' })
  assert.match(drawn(view), /Reads the workspace/)
  await view.toggle({ type: 'Collapsible', text: /1 agent running/ })
  assert.match(drawn(view), /50 MB/)

  await view.type({ label: 'Search' }, 'nothing', { replace: true })
  const filtered = drawn(view)
  assert.match(filtered, /No matches/)
  assert.equal(filtered.includes('demo'), false)
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})

test('keeps the last list when a refresh fails', async () => {
  let calls = 0
  const host = mockHost({
    requests: {
      'skills.snapshot': () => {
        calls += 1
        if (calls > 1) throw new Error('broken')
        return loaded
      }
    }
  })
  const view = await mount(panel, { host })
  await view.press({ text: 'Refresh' })
  const after = drawn(view)
  assert.match(after, /broken/)
  assert.match(after, /Demo/)
  await view.unmount()
})

test('unload asks to rename the skill file and keeps the row', async () => {
  let change: unknown
  const host = mockHost({
    requests: {
      'skills.snapshot': () => loaded,
      'skills.setLoaded': (input) => {
        change = input
        const skill = { ...loaded.worktrees[0]!.skills[0]!, loaded: false }
        return { ...loaded, worktrees: [{ ...loaded.worktrees[0]!, skills: [skill] }] }
      }
    }
  })
  const view = await mount(panel, { host })
  await view.toggle({ type: 'Switch', testId: 'skill:wt-demo:.agents/skills/demo' })
  assert.deepEqual(change, { scope: 'worktree', scopeId: 'wt-demo', location: '.agents/skills/demo', loaded: false })
  const after = drawn(view)
  assert.match(after, /"label":"Off"/)
  assert.equal(/"icon":"play"/.test(after), false)
  assert.equal(/"label":"Unload"/.test(after), false)
  await view.unmount()
})

test('limits the list to the workspace, the project or everything', async () => {
  const skill = loaded.worktrees[0]!.skills[0]!
  const data: SkillsSnapshot = {
    ...loaded,
    worktrees: [
      loaded.worktrees[0]!,
      { ...loaded.worktrees[0]!, id: 'wt-branch', name: 'Branch', path: '/tmp/branch', focused: false, skills: [{ ...skill, name: 'branch-skill' }] },
      { ...loaded.worktrees[0]!, id: 'wt-other', name: 'Other', path: '/tmp/other', project: 'beta', focused: false, skills: [{ ...skill, name: 'other-skill' }] }
    ]
  }
  const view = await mount(panel, { host: mockHost({ requests: { 'skills.snapshot': () => data } }) })
  const workspace = drawn(view)
  assert.match(workspace, /Demo/)
  assert.equal(workspace.includes('Branch'), false)
  assert.equal(workspace.includes('Other'), false)

  await view.select({ label: 'Scope' }, 'project')
  const project = drawn(view)
  assert.match(project, /Branch/)
  assert.equal(project.includes('Other'), false)

  await view.select({ label: 'Scope' }, 'all')
  assert.match(drawn(view), /Other/)
  await view.unmount()
})

test('shows only unloaded skills and opens the skill file', async () => {
  let opened: unknown
  const parked = {
    ...loaded,
    worktrees: [
      {
        ...loaded.worktrees[0]!,
        skills: [{ ...loaded.worktrees[0]!.skills[0]!, loaded: false }]
      }
    ]
  }
  const view = await mount(panel, {
    host: mockHost({
      requests: {
        'skills.snapshot': () => parked,
        'skills.open': (input) => {
          opened = input
          return { opened: true }
        }
      }
    })
  })
  await view.toggle({ label: 'Unloaded only' })
  const shown = drawn(view)
  assert.match(shown, /"label":"Off"/)
  assert.match(shown, /demo/)
  assert.equal(shown.includes('skill:home:'), false)
  assert.match(shown, /Highest: everywhere-skill/)
  await view.toggle({ type: 'Collapsible', label: 'demo' })
  await view.press({ text: 'Open' })
  assert.deepEqual(opened, {
    scope: 'worktree',
    scopeId: 'wt-demo',
    location: '.agents/skills/demo',
    loaded: false,
    identity: 'demo-id'
  })
  await view.unmount()
})

test('counts one shared skill across checkouts', async () => {
  const skill = loaded.worktrees[0]!.skills[0]!
  const data: SkillsSnapshot = {
    ...loaded,
    worktrees: [
      loaded.worktrees[0]!,
      { ...loaded.worktrees[0]!, id: 'wt-copy', name: 'Copy', path: '/tmp/copy', focused: false, skills: [{ ...skill }] }
    ]
  }
  const view = await mount(panel, { host: mockHost({ requests: { 'skills.snapshot': () => data } }) })
  await view.select({ label: 'Scope' }, 'all')
  assert.match(drawn(view), /in 2 checkouts/)
  await view.unmount()
})

test('copies the skill name', async () => {
  let request: unknown
  const view = await mount(panel, {
    host: mockHost({
      requests: {
        'skills.snapshot': () => loaded,
        'skills.copyName': (input) => {
          request = input
          return { copied: true }
        }
      }
    })
  })
  await view.toggle({ type: 'Collapsible', label: 'demo' })
  await view.press({ text: 'Copy name' })
  assert.deepEqual(request, { name: 'demo' })
  assert.match(drawn(view), /"icon":"check"/)
  await view.unmount()
})

test('copies a home skill into the active worktree', async () => {
  let request: unknown
  const host = mockHost({
    requests: {
      'skills.snapshot': () => loaded,
      'skills.copyToProject': (input) => {
        request = input
        return loaded
      }
    }
  })
  const view = await mount(panel, { host })
  await view.toggle({ type: 'Collapsible', text: /^Everywhere/ })
  await view.toggle({ type: 'Collapsible', label: 'everywhere-skill' })
  assert.match(drawn(view), /"icon":"download"/)
  assert.match(drawn(view), /Copies this skill into the active worktree/)
  await view.press({ text: 'To project' })
  assert.deepEqual(request, {
    location: '~/.cursor/skills/everywhere-skill',
    identity: 'home-id',
    workspaceId: 'wt-demo'
  })
  await view.unmount()
})

test('opens a home skill with the system when it is outside a checkout', async () => {
  const view = await mount(panel, {
    host: mockHost({
      requests: {
        'skills.snapshot': () => loaded,
        'skills.open': () => ({ opened: true, external: 'file:///Users/me/.cursor/skills/everywhere-skill/SKILL.md' })
      }
    })
  })
  await view.toggle({ type: 'Collapsible', text: /^Everywhere/ })
  await view.toggle({ type: 'Collapsible', label: 'everywhere-skill' })
  await view.press({ text: 'Open' })
  assert.deepEqual(view.host.callsOf('shell.openExternal'), [{ url: 'file:///Users/me/.cursor/skills/everywhere-skill/SKILL.md' }])
  await view.unmount()
})

test('shows share circles in Sources and supports unused filter and open folder', async () => {
  let folderOpened = false
  const trackedSnapshot: SkillsSnapshot = {
    ...loaded,
    usageTracked: true,
    usage: {
      demo: { calls: 5, lastUsed: Date.UTC(2026, 10, 12) }
    },
    worktrees: [
      {
        ...loaded.worktrees[0]!,
        skills: [
          {
            ...loaded.worktrees[0]!.skills[0]!,
            contentTokens: 420
          }
        ]
      }
    ]
  }
  const view = await mount(panel, {
    host: mockHost({
      requests: {
        'skills.snapshot': () => trackedSnapshot,
        'skills.openFolder': () => {
          folderOpened = true
          return { opened: true }
        }
      }
    })
  })

  const initial = drawn(view)
  assert.match(initial, /5× \(30d\)/)
  assert.match(initial, /Unused only/)

  await view.toggle({ type: 'Collapsible', text: /^Sources/ })
  const sourcesOpen = drawn(view)
  assert.match(sourcesOpen, /Share of loaded context tokens/)
  assert.match(sourcesOpen, /100%/)
  assert.match(sourcesOpen, /61%/)
  assert.match(sourcesOpen, /39%/)

  await view.toggle({ type: 'Collapsible', label: 'demo' })
  const detailOpen = drawn(view)
  assert.match(detailOpen, /~420 tokens when called/)
  await view.press({ text: 'Open folder' })
  assert.equal(folderOpened, true)

  await view.toggle({ type: 'Switch', label: 'Unused only' })
  const unusedView = drawn(view)
  assert.equal(unusedView.includes('5× (30d)'), false)
  assert.match(unusedView, /everywhere-skill/)
  assert.match(unusedView, /unused \(30d\)/)

  await view.unmount()
})

test('shows recoverable tokens circle, bulk unload unused, and Context & MCP section', async () => {
  let batchChanges: unknown = null
  const richSnapshot: SkillsSnapshot = {
    ...loaded,
    usageTracked: true,
    usage: {
      demo: { calls: 4, lastUsed: Date.UTC(2026, 10, 12) }
    },
    contextAssets: [
      {
        kind: 'memory',
        name: 'CLAUDE.md',
        scope: 'worktree',
        source: 'Claude',
        location: 'CLAUDE.md',
        tokens: 350,
        bytes: 1400
      },
      {
        kind: 'mcp',
        name: 'plane',
        scope: 'home',
        source: 'Claude',
        location: '~/.claude.json',
        tokens: null,
        bytes: null
      }
    ]
  }
  const view = await mount(panel, {
    host: mockHost({
      requests: {
        'skills.snapshot': () => richSnapshot,
        'skills.setLoadedBatch': (input: unknown) => {
          batchChanges = input
          return {
            ...richSnapshot,
            home: richSnapshot.home.map((skill) => ({ ...skill, loaded: false }))
          }
        }
      }
    })
  })

  const before = drawn(view)
  assert.match(before, /~11 tokens recoverable/)
  assert.match(before, /1 unused active skill \(30d\)/)
  assert.match(before, /Unload unused/)
  assert.match(before, /Context & MCP/)
  assert.match(before, /1 MCP/)

  await view.toggle({ type: 'Collapsible', text: /^Context & MCP/ })
  const contextOpen = drawn(view)
  assert.match(contextOpen, /CLAUDE\.md/)
  assert.match(contextOpen, /plane/)
  assert.match(contextOpen, /Memory & Agents/)

  await view.press({ text: 'Unload unused' })
  assert.deepEqual(batchChanges, {
    changes: [
      {
        scope: 'home',
        scopeId: 'home',
        location: '~/.cursor/skills/everywhere-skill',
        loaded: false
      }
    ]
  })
  assert.equal(drawn(view).includes('tokens recoverable'), false)

  await view.unmount()
})

function drawn(view: { tree(): unknown }): string {
  return JSON.stringify(view.tree())
}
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
          description: 'Liest den Workspace.',
          scope: 'worktree',
          source: 'Agent Skills',
          location: '.agents/skills/demo',
          loaded: true,
          bytes: 3072,
          identity: 'demo-id'
        }
      ]
    }
  ],
  home: [
    {
      name: 'überall-skill',
      description: 'Gilt in jedem Worktree.',
      scope: 'home',
      source: 'Cursor',
      location: '~/.cursor/skills/ueberall-skill',
      loaded: true,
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
  assert.match(before, /Im Checkout/)
  assert.match(before, /Überall/)
  assert.match(before, /Quellen/)
  assert.match(before, /100%/)
  assert.match(before, /75%/)
  assert.match(before, /3 KB/)
  assert.match(before, /Geladene Agenten/)
  assert.match(before, /50 MB/)
  assert.match(before, /Arbeitsbereich/)
  assert.match(before, /Nur entladen/)
  assert.match(before, /Nach Größe/)
  assert.match(before, /In jedem Worktree/)
  assert.match(before, /"open":false/)
  assert.equal(before.includes('Entladen'), false)
  assert.deepEqual(view.warnings, [])

  await view.toggle({ type: 'Collapsible', text: /^Demo/ })
  assert.match(drawn(view), /Entladen/)
  assert.equal(drawn(view).includes('Liest den Workspace'), false)
  await view.toggle({ type: 'Collapsible', label: 'demo' })
  assert.match(drawn(view), /Liest den Workspace/)

  await view.type({ label: 'Suchen' }, 'nichts', { replace: true })
  const filtered = drawn(view)
  assert.match(filtered, /Keine Treffer/)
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
        if (calls > 1) throw new Error('kaputt')
        return loaded
      }
    }
  })
  const view = await mount(panel, { host })
  await view.press({ text: 'Aktualisieren' })
  const after = drawn(view)
  assert.match(after, /kaputt/)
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
  await view.toggle({ type: 'Collapsible', text: /^Demo/ })
  await view.press({ text: 'Entladen' })
  assert.deepEqual(change, { scope: 'worktree', scopeId: 'wt-demo', location: '.agents/skills/demo', loaded: false })
  const after = drawn(view)
  assert.match(after, /Laden/)
  assert.match(after, /entladen/)
  assert.equal(after.includes('Entladen'), false)
  await view.unmount()
})

test('limits the list to the workspace, the project or everything', async () => {
  const skill = loaded.worktrees[0]!.skills[0]!
  const data: SkillsSnapshot = {
    ...loaded,
    worktrees: [
      loaded.worktrees[0]!,
      { ...loaded.worktrees[0]!, id: 'wt-branch', name: 'Zweig', path: '/tmp/zweig', focused: false, skills: [{ ...skill, name: 'zweig-skill' }] },
      { ...loaded.worktrees[0]!, id: 'wt-other', name: 'Fremd', path: '/tmp/fremd', project: 'beta', focused: false, skills: [{ ...skill, name: 'fremd-skill' }] }
    ]
  }
  const view = await mount(panel, { host: mockHost({ requests: { 'skills.snapshot': () => data } }) })
  const workspace = drawn(view)
  assert.match(workspace, /Demo/)
  assert.equal(workspace.includes('Zweig'), false)
  assert.equal(workspace.includes('Fremd'), false)

  await view.select({ label: 'Bereich' }, 'project')
  const project = drawn(view)
  assert.match(project, /Zweig/)
  assert.equal(project.includes('Fremd'), false)

  await view.select({ label: 'Bereich' }, 'all')
  assert.match(drawn(view), /Fremd/)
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
  await view.toggle({ label: 'Nur entladen' })
  const shown = drawn(view)
  assert.match(shown, /Laden/)
  assert.match(shown, /demo/)
  await view.toggle({ type: 'Collapsible', label: 'demo · entladen' })
  await view.press({ text: 'Öffnen' })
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
      { ...loaded.worktrees[0]!, id: 'wt-copy', name: 'Kopie', path: '/tmp/kopie', focused: false, skills: [{ ...skill }] }
    ]
  }
  const view = await mount(panel, { host: mockHost({ requests: { 'skills.snapshot': () => data } }) })
  await view.select({ label: 'Bereich' }, 'all')
  await view.toggle({ type: 'Collapsible', text: /^Demo/ })
  assert.match(drawn(view), /liegt in 2 Checkouts/)
  await view.unmount()
})

test('opens a home skill with the system when it is outside a checkout', async () => {
  const view = await mount(panel, {
    host: mockHost({
      requests: {
        'skills.snapshot': () => loaded,
        'skills.open': () => ({ opened: true, external: 'file:///Users/me/.cursor/skills/ueberall-skill/SKILL.md' })
      }
    })
  })
  await view.toggle({ type: 'Collapsible', text: /^In jedem Worktree/ })
  await view.toggle({ type: 'Collapsible', label: 'überall-skill' })
  await view.press({ text: 'Öffnen' })
  assert.deepEqual(view.host.callsOf('shell.openExternal'), [{ url: 'file:///Users/me/.cursor/skills/ueberall-skill/SKILL.md' }])
  await view.unmount()
})

function drawn(view: { tree(): unknown }): string {
  return JSON.stringify(view.tree())
}

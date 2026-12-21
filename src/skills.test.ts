import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { assert, test } from 'orca/testing'
import type { WorkspaceRef } from './protocol'
import { describeAgents } from './agents'
import { copySkillName } from './clipboard'
import { collectSkills, copyHomeSkillToWorktree, parseSkillMarkdown, projectSkillLocation, setSkillLoaded, skillOpenTarget } from './skills'

const fixture = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../fixtures/sample-worktree')

test('keeps the listed agent and its measured memory', () => {
  const agents = describeAgents(
    [{ terminalId: 'term-1', title: null, agent: 'claude', state: 'waiting', stateStartedAt: 4 }],
    new Map([['claude', 2048]])
  )
  assert.equal(agents[0]?.title, 'claude')
  assert.equal(agents[0]?.memoryBytes, 2048)
})

test('opens a checkout skill in the editor and a home skill as a file', () => {
  const checkout = skillOpenTarget({
    workspaces: [workspace('wt', 'Demo', '/tmp/demo', 'main')],
    homeDir: '/Users/me',
    change: { scope: 'worktree', scopeId: 'wt', location: '.agents/skills/demo', loaded: true, identity: '/tmp/demo/.agents/skills/demo' }
  })
  assert.deepEqual(checkout, { editor: { workspaceId: 'wt', path: '.agents/skills/demo/SKILL.md' } })
  const home = skillOpenTarget({
    workspaces: [workspace('wt', 'Demo', '/tmp/demo', 'main')],
    homeDir: '/Users/me',
    change: { scope: 'home', scopeId: 'home', location: '~/.cursor/skills/demo', loaded: false, identity: '/Users/me/.cursor/skills/demo' }
  })
  assert.deepEqual(home, { external: 'file:///Users/me/.cursor/skills/demo/SKILL.md.unloaded' })
})

test('reads a folded skill description', () => {
  const parsed = parseSkillMarkdown(
    ['---', 'name: "demo"', 'description: >-', '  First line', '  second line', '---', '# Demo'].join('\n'),
    'fallback'
  )
  assert.equal(parsed.name, 'demo')
  assert.equal(parsed.description, 'First line second line')
  assert.equal(parsed.manual, false)
  assert.equal(parsed.tokens, Math.ceil('demo: First line second line'.length / 4))
})

test('uses the directory name when frontmatter is missing', () => {
  assert.deepEqual(parseSkillMarkdown('# Text only\n', 'folder'), {
    name: 'folder',
    description: '',
    manual: false,
    tokens: Math.ceil('folder: '.length / 4),
    contentTokens: Math.ceil('# Text only\n'.length / 4)
  })
})

test('counts no context tokens when the model may not invoke the skill', () => {
  const parsed = parseSkillMarkdown(
    ['---', 'name: parked', 'description: A long description', 'disable-model-invocation: true', '---'].join('\n'),
    'fallback'
  )
  assert.equal(parsed.manual, true)
  assert.equal(parsed.tokens, 0)
})

test('lists a worktree skill and ignores SKILL.md outside skill folders', async () => {
  const snapshot = await collectSkills({
    workspaces: [workspace('sample', 'Sample', fixture, 'main')],
    truncated: false,
    context: { branch: 'refs/heads/main', displayName: 'Sample' },
    homeDir: null,
    now: 10
  })
  assert.equal(snapshot.scannedAt, 10)
  assert.equal(snapshot.worktrees.length, 1)
  assert.equal(snapshot.worktrees[0]?.focused, true)
  assert.equal(snapshot.worktrees[0]?.branch, 'main')
  assert.deepEqual(
    snapshot.worktrees[0]?.skills.map((skill) => skill.name),
    ['beispiel']
  )
  assert.equal(snapshot.worktrees[0]?.skills[0]?.location, '.agents/skills/beispiel')
  assert.equal((snapshot.worktrees[0]?.skills[0]?.bytes ?? 0) > 0, true)
  assert.equal(snapshot.worktrees[0]?.skills[0]?.description, 'Shows how a skill is detected in a worktree.')
  assert.deepEqual(snapshot.home, [])
})

test('lists a qwen skill in the checkout and in the home directory', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'worktree-skills-qwen-'))
  const home = await mkdtemp(path.join(tmpdir(), 'worktree-skills-qwen-home-'))
  try {
    await mkdir(path.join(root, '.qwen', 'skills', 'qwen-projekt'), { recursive: true })
    await writeFile(path.join(root, '.qwen', 'skills', 'qwen-projekt', 'SKILL.md'), '---\nname: qwen-projekt\ndescription: In checkout.\n---\n')
    await mkdir(path.join(home, '.qwen', 'skills', 'qwen-home'), { recursive: true })
    await writeFile(path.join(home, '.qwen', 'skills', 'qwen-home', 'SKILL.md'), '---\nname: qwen-home\ndescription: In home directory.\n---\n')
    const snapshot = await collectSkills({
      workspaces: [workspace('qwen', 'Qwen', root, 'main')],
      truncated: false,
      context: null,
      homeDir: home
    })
    assert.deepEqual(
      snapshot.worktrees[0]?.skills.map((skill) => ({ name: skill.name, source: skill.source, location: skill.location })),
      [{ name: 'qwen-projekt', source: 'Qwen', location: '.qwen/skills/qwen-projekt' }]
    )
    assert.deepEqual(
      snapshot.home.map((skill) => ({ name: skill.name, source: skill.source })),
      [{ name: 'qwen-home', source: 'Qwen' }]
    )
  } finally {
    await rm(root, { recursive: true, force: true })
    await rm(home, { recursive: true, force: true })
  }
})

test('finds a nested skill once when another root links to it', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'worktree-skills-'))
  try {
    const skillDir = path.join(root, '.claude', 'skills', 'synced', 'abc', 'nested-deep')
    await mkdir(skillDir, { recursive: true })
    await writeFile(path.join(skillDir, 'SKILL.md'), '---\nname: nested-deep\ndescription: Deep.\n---\n')
    await mkdir(path.join(root, '.cursor', 'skills'), { recursive: true })
    await symlink(skillDir, path.join(root, '.cursor', 'skills', 'nested-deep'))
    await mkdir(path.join(root, 'docs'), { recursive: true })
    await writeFile(path.join(root, 'docs', 'SKILL.md'), '---\nname: nein\n---\n')

    const snapshot = await collectSkills({
      workspaces: [workspace('nested', 'Nested', root, 'feature')],
      truncated: true,
      context: null,
      homeDir: null
    })
    assert.equal(snapshot.truncated, true)
    const names = snapshot.worktrees[0]?.skills.map((skill) => skill.name)
    assert.deepEqual(names, ['nested-deep'])
    assert.equal(names?.includes('nein'), false)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('marks only a unique focused worktree and reports an unreadable path', async () => {
  const first = await mkdtemp(path.join(tmpdir(), 'worktree-skills-a-'))
  const second = await mkdtemp(path.join(tmpdir(), 'worktree-skills-b-'))
  try {
    const snapshot = await collectSkills({
      workspaces: [
        workspace('a', 'main', first, 'main'),
        workspace('b', 'main', second, 'refs/heads/main'),
        workspace('missing', 'gone', path.join(first, 'missing'), null)
      ],
      truncated: false,
      context: { branch: 'main', displayName: 'main' },
      homeDir: null
    })
    const focused = snapshot.worktrees.filter((worktree) => worktree.focused)
    assert.equal(focused.length, 1)
    assert.equal(focused[0]?.name, 'main')
    assert.equal(snapshot.worktrees.some((worktree) => worktree.id === 'missing' && worktree.focused), false)
    assert.equal(snapshot.worktrees.find((worktree) => worktree.id === 'missing')?.error, 'This path is not readable from here.')
  } finally {
    await rm(first, { recursive: true, force: true })
    await rm(second, { recursive: true, force: true })
  }
})

test('focuses the only worktree with the current name when the branch differs', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'worktree-skills-focus-'))
  try {
    const snapshot = await collectSkills({
      workspaces: [workspace('one', 'Demo', root, 'feature'), workspace('two', 'Other', root, 'main')],
      truncated: false,
      context: { branch: 'main', displayName: 'Demo' },
      homeDir: null
    })
    assert.deepEqual(
      snapshot.worktrees.map((worktree) => [worktree.id, worktree.focused]),
      [
        ['one', true],
        ['two', false]
      ]
    )
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('unload renames SKILL.md and keeps the bytes', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'worktree-skills-unload-'))
  try {
    const dir = path.join(root, '.agents', 'skills', 'demo')
    await mkdir(path.join(dir, 'references'), { recursive: true })
    const body = '---\nname: demo\ndescription: Stays.\n---\n# Content stays\n'
    await writeFile(path.join(dir, 'SKILL.md'), body)
    await writeFile(path.join(dir, 'references', 'note.md'), 'do not touch')
    const change = { scope: 'worktree' as const, scopeId: 'wt', location: '.agents/skills/demo', loaded: false }
    await setSkillLoaded({ workspaces: [workspace('wt', 'Demo', root, 'main')], homeDir: root, change })
    assert.equal(await readFile(path.join(dir, 'SKILL.md.unloaded'), 'utf8'), body)
    await assert.rejects(readFile(path.join(dir, 'SKILL.md'), 'utf8'))
    assert.equal(await readFile(path.join(dir, 'references', 'note.md'), 'utf8'), 'do not touch')
    const snapshot = await collectSkills({
      workspaces: [workspace('wt', 'Demo', root, 'main')],
      truncated: false,
      context: null,
      homeDir: null
    })
    assert.equal(snapshot.worktrees[0]?.skills[0]?.loaded, false)
    await setSkillLoaded({
      workspaces: [workspace('wt', 'Demo', root, 'main')],
      homeDir: root,
      change: { ...change, loaded: true }
    })
    assert.equal(await readFile(path.join(dir, 'SKILL.md'), 'utf8'), body)
    await assert.rejects(
      setSkillLoaded({
        workspaces: [workspace('wt', 'Demo', root, 'main')],
        homeDir: root,
        change: { ...change, location: '../outside' }
      })
    )
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('unload replaces a stale SKILL.md.unloaded file while load refuses to overwrite SKILL.md', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'worktree-skills-stale-unloaded-'))
  try {
    const dir = path.join(root, '.cursor', 'skills-cursor', 'demo')
    await mkdir(dir, { recursive: true })
    const fresh = '---\nname: demo\ndescription: Updated.\n---\n# Fresh\n'
    const stale = '---\nname: demo\ndescription: Stale.\n---\n# Old\n'
    await writeFile(path.join(dir, 'SKILL.md'), fresh)
    await writeFile(path.join(dir, 'SKILL.md.unloaded'), stale)
    const change = { scope: 'home' as const, scopeId: 'home', location: '~/.cursor/skills-cursor/demo', loaded: false }

    await assert.rejects(
      setSkillLoaded({ workspaces: [], homeDir: root, change: { ...change, loaded: true } }),
      /destination file already exists/
    )
    await setSkillLoaded({ workspaces: [], homeDir: root, change })
    assert.equal(await readFile(path.join(dir, 'SKILL.md.unloaded'), 'utf8'), fresh)
    await assert.rejects(readFile(path.join(dir, 'SKILL.md'), 'utf8'))
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('rejects an empty skill name before touching the clipboard', async () => {
  await assert.rejects(copySkillName('   '), /no name/)
})

test('copies a home skill into the active worktree and leaves the home copy', async () => {
  const home = await mkdtemp(path.join(tmpdir(), 'worktree-skills-home-'))
  const root = await mkdtemp(path.join(tmpdir(), 'worktree-skills-project-'))
  try {
    const source = path.join(home, '.cursor', 'skills', 'demo')
    await mkdir(path.join(source, 'references'), { recursive: true })
    await writeFile(path.join(source, 'SKILL.md.unloaded'), '---\nname: demo\ndescription: From home.\n---\n')
    await writeFile(path.join(source, 'references', 'note.md'), 'keep')
    assert.equal(projectSkillLocation('~/.cursor/skills-cursor/bundled'), '.cursor/skills/bundled')
    await copyHomeSkillToWorktree({
      workspaces: [workspace('wt', 'Demo', root, 'main')],
      homeDir: home,
      request: { location: '~/.cursor/skills/demo', identity: source, workspaceId: 'wt' }
    })
    assert.equal(await readFile(path.join(root, '.cursor', 'skills', 'demo', 'SKILL.md'), 'utf8'), '---\nname: demo\ndescription: From home.\n---\n')
    assert.equal(await readFile(path.join(root, '.cursor', 'skills', 'demo', 'references', 'note.md'), 'utf8'), 'keep')
    assert.equal(await readFile(path.join(source, 'SKILL.md.unloaded'), 'utf8'), '---\nname: demo\ndescription: From home.\n---\n')
    await assert.rejects(
      copyHomeSkillToWorktree({
        workspaces: [workspace('wt', 'Demo', root, 'main')],
        homeDir: home,
        request: { location: '~/.cursor/skills/demo', identity: source, workspaceId: 'wt' }
      }),
      /already in the project/
    )
    assert.equal(await readFile(path.join(root, '.cursor', 'skills', 'demo', 'references', 'note.md'), 'utf8'), 'keep')
  } finally {
    await rm(home, { recursive: true, force: true })
    await rm(root, { recursive: true, force: true })
  }
})

function workspace(id: string, name: string, folder: string, branch: string | null): WorkspaceRef {
  return { id, kind: 'worktree', name, path: folder, branch }
}

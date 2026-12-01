import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { assert, test } from 'orca/testing'
import type { WorkspaceRef } from './protocol'
import { describeAgents } from './agents'
import { collectSkills, parseSkillMarkdown, setSkillLoaded, skillOpenTarget } from './skills'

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
    ['---', 'name: "demo"', 'description: >-', '  Erste Zeile', '  zweite Zeile', '---', '# Demo'].join('\n'),
    'fallback'
  )
  assert.equal(parsed.name, 'demo')
  assert.equal(parsed.description, 'Erste Zeile zweite Zeile')
})

test('uses the directory name when frontmatter is missing', () => {
  assert.deepEqual(parseSkillMarkdown('# Nur Text\n', 'ordner'), { name: 'ordner', description: '' })
})

test('lists a worktree skill and ignores SKILL.md outside skill folders', async () => {
  const snapshot = await collectSkills({
    workspaces: [workspace('sample', 'Beispiel', fixture, 'main')],
    truncated: false,
    context: { branch: 'refs/heads/main', displayName: 'Beispiel' },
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
  assert.equal(snapshot.worktrees[0]?.skills[0]?.description, 'Zeigt, wie ein Skill im Worktree erkannt wird.')
  assert.deepEqual(snapshot.home, [])
})

test('lists a qwen skill in the checkout and in the home directory', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'worktree-skills-qwen-'))
  const home = await mkdtemp(path.join(tmpdir(), 'worktree-skills-qwen-home-'))
  try {
    await mkdir(path.join(root, '.qwen', 'skills', 'qwen-projekt'), { recursive: true })
    await writeFile(path.join(root, '.qwen', 'skills', 'qwen-projekt', 'SKILL.md'), '---\nname: qwen-projekt\ndescription: Im Checkout.\n---\n')
    await mkdir(path.join(home, '.qwen', 'skills', 'qwen-home'), { recursive: true })
    await writeFile(path.join(home, '.qwen', 'skills', 'qwen-home', 'SKILL.md'), '---\nname: qwen-home\ndescription: Im Benutzerordner.\n---\n')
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
    const skillDir = path.join(root, '.claude', 'skills', 'synced', 'abc', 'verschachtelt')
    await mkdir(skillDir, { recursive: true })
    await writeFile(path.join(skillDir, 'SKILL.md'), '---\nname: verschachtelt\ndescription: Tief.\n---\n')
    await mkdir(path.join(root, '.cursor', 'skills'), { recursive: true })
    await symlink(skillDir, path.join(root, '.cursor', 'skills', 'verschachtelt'))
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
    assert.deepEqual(names, ['verschachtelt'])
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
        workspace('missing', 'weg', path.join(first, 'fehlt'), null)
      ],
      truncated: false,
      context: { branch: 'main', displayName: 'main' },
      homeDir: null
    })
    const focused = snapshot.worktrees.filter((worktree) => worktree.focused)
    assert.equal(focused.length, 1)
    assert.equal(focused[0]?.name, 'main')
    assert.equal(snapshot.worktrees.some((worktree) => worktree.id === 'missing' && worktree.focused), false)
    assert.equal(snapshot.worktrees.find((worktree) => worktree.id === 'missing')?.error, 'Dieser Pfad ist von hier nicht lesbar.')
  } finally {
    await rm(first, { recursive: true, force: true })
    await rm(second, { recursive: true, force: true })
  }
})

test('focuses the only worktree with the current name when the branch differs', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'worktree-skills-focus-'))
  try {
    const snapshot = await collectSkills({
      workspaces: [workspace('one', 'Demo', root, 'feature'), workspace('two', 'Andere', root, 'main')],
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
    const body = '---\nname: demo\ndescription: Bleibt.\n---\n# Inhalt bleibt\n'
    await writeFile(path.join(dir, 'SKILL.md'), body)
    await writeFile(path.join(dir, 'references', 'note.md'), 'nicht anfassen')
    const change = { scope: 'worktree' as const, scopeId: 'wt', location: '.agents/skills/demo', loaded: false }
    await setSkillLoaded({ workspaces: [workspace('wt', 'Demo', root, 'main')], homeDir: root, change })
    assert.equal(await readFile(path.join(dir, 'SKILL.md.unloaded'), 'utf8'), body)
    await assert.rejects(readFile(path.join(dir, 'SKILL.md'), 'utf8'))
    assert.equal(await readFile(path.join(dir, 'references', 'note.md'), 'utf8'), 'nicht anfassen')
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
        change: { ...change, location: '../fremd' }
      })
    )
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

function workspace(id: string, name: string, folder: string, branch: string | null): WorkspaceRef {
  return { id, kind: 'worktree', name, path: folder, branch }
}

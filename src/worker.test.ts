import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import './protocol'
import * as main from './worker'

test('returns the skill loaded from a worktree', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'worktree-skills-worker-'))
  try {
    const skillDir = path.join(root, '.agents', 'skills', 'demo')
    await mkdir(skillDir, { recursive: true })
    await writeFile(path.join(skillDir, 'SKILL.md'), '---\nname: demo\ndescription: For this checkout.\n---\n')
    const host = mockHost({
      capabilities: ['workspace:read', 'agent:read', 'storage:own'],
      results: {
        'agents.list': {
          agents: [
            {
              terminalId: 'term-1',
              title: 'Claude',
              agent: 'claude',
              state: 'working',
              stateStartedAt: 10
            }
          ]
        },
        'workspace.list': {
          workspaces: [{ id: 'demo', kind: 'worktree', name: 'Demo', path: root, branch: 'main', hostId: 'local' }],
          truncated: false
        },
        'workspace.readContext': { branch: 'main', displayName: 'Demo', terminals: [] }
      }
    })
    const worker = await mountWorker(main, {
      host,
      events: ['workspace.created', 'workspace.removed', 'workspace.changed', 'agent.status.changed']
    })
    const snapshot = await worker.request('skills.snapshot')
    const worktree = snapshot.worktrees.find((entry) => entry.id === 'demo')
    assert.equal(worktree?.focused, true)
    assert.equal(worktree?.skills[0]?.name, 'demo')
    assert.equal(worktree?.skills[0]?.scope, 'worktree')
    assert.equal((worktree?.skills[0]?.bytes ?? 0) > 0, true)
    assert.equal(snapshot.agents[0]?.agent, 'claude')
    assert.equal(snapshot.agents[0]?.memoryBytes === null || typeof snapshot.agents[0]?.memoryBytes === 'number', true)
    assert.equal(Array.isArray(snapshot.home), true)
    assert.equal(worker.posts.at(-1)?.event, 'skills.updated')
    assert.deepEqual(worker.refusals, [])
    await worker.deactivate()
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

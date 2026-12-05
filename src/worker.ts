import { homedir } from 'node:os'
import type { OrcaWorkerApi } from 'orca/worker'
import './protocol'
import type { AgentRecord, SkillsSnapshot } from './protocol'
import { describeAgents, memoryByAgent } from './agents'
import { copySkillName } from './clipboard'
import { collectSkills, copyHomeSkillToWorktree, markFocused, setSkillLoaded, skillOpenTarget } from './skills'

let current: SkillsSnapshot | null = null
let tail: Promise<void> = Promise.resolve()

function enqueue<T>(work: () => Promise<T>): Promise<T> {
  const run = tail.then(work, work)
  tail = run.then(
    () => undefined,
    () => undefined
  )
  return run
}

async function publish(orca: OrcaWorkerApi, mode: 'full' | 'focus'): Promise<SkillsSnapshot> {
  if (mode === 'focus' && current) {
    const context = await orca.host.call('workspace.readContext')
    current = { ...current, worktrees: markFocused(current.worktrees, context), agents: await loadAgents(orca) }
  } else {
    const listed = await orca.host.call('workspace.list')
    const context = await orca.host.call('workspace.readContext')
    current = {
      ...(await collectSkills({
        workspaces: listed.workspaces,
        truncated: listed.truncated,
        context,
        homeDir: homedir()
      })),
      agents: await loadAgents(orca)
    }
  }
  orca.panels.post('skills.updated', current)
  return current
}

export default function activate(orca: OrcaWorkerApi): void {
  const refresh = (mode: 'full' | 'focus') => {
    void enqueue(() => publish(orca, mode)).catch((error: unknown) => {
      orca.log(error instanceof Error ? error.message : 'Could not read skills.')
    })
  }

  orca.panels.handle('skills.snapshot', () => enqueue(() => publish(orca, 'full')))
  orca.panels.handle('skills.setLoaded', (change) =>
    enqueue(async () => {
      const listed = await orca.host.call('workspace.list')
      await setSkillLoaded({ workspaces: listed.workspaces, homeDir: homedir(), change })
      return publish(orca, 'full')
    })
  )
  orca.panels.handle('skills.copyName', ({ name }) =>
    enqueue(async () => {
      await copySkillName(name)
      return { copied: true as const }
    })
  )
  orca.panels.handle('skills.copyToProject', (request) =>
    enqueue(async () => {
      const listed = await orca.host.call('workspace.list')
      await copyHomeSkillToWorktree({ workspaces: listed.workspaces, homeDir: homedir(), request })
      return publish(orca, 'full')
    })
  )
  orca.panels.handle('skills.open', (change) =>
    enqueue(async () => {
      const listed = await orca.host.call('workspace.list')
      const target = skillOpenTarget({ workspaces: listed.workspaces, homeDir: homedir(), change })
      if (!target) throw new Error('The skill file was not found. Nothing was changed.')
      if ('editor' in target) {
        await orca.host.call('editor.open', target.editor)
        return { opened: true as const }
      }
      return { opened: true as const, external: target.external }
    })
  )
  orca.events.on('workspace.created', () => refresh('full'))
  orca.events.on('workspace.removed', () => refresh('full'))
  orca.events.on('workspace.changed', () => refresh('focus'))
  orca.events.on('agent.status.changed', () => {
    void enqueue(async () => {
      if (!current) return publish(orca, 'full')
      current = { ...current, agents: await loadAgents(orca) }
      orca.panels.post('skills.updated', current)
      return current
    }).catch((error: unknown) => {
      orca.log(error instanceof Error ? error.message : 'Could not read agents.')
    })
  })
}

async function loadAgents(orca: OrcaWorkerApi): Promise<AgentRecord[]> {
  try {
    const listed = await orca.host.call('agents.list')
    const memory = await memoryByAgent(listed.agents.map((agent) => agent.agent ?? '')).catch(() => new Map<string, number | null>())
    return describeAgents(listed.agents, memory)
  } catch (error) {
    orca.log(error instanceof Error ? error.message : 'Could not read agents.')
    return []
  }
}

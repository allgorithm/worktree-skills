import { spawn } from 'node:child_process'
import { homedir } from 'node:os'
import type { OrcaWorkerApi } from 'orca/worker'
import './protocol'
import type { AgentRecord, SkillsSnapshot } from './protocol'
import { describeAgents, memoryByAgent } from './agents'
import { copySkillName } from './clipboard'
import { collectContextAssets } from './context'
import { collectSkills, copyHomeSkillToWorktree, markFocused, setSkillLoaded, skillFolderTarget, skillOpenTarget } from './skills'
import {
  emptyUsageStore,
  extractSkillFromToolCall,
  isUsageTracked,
  parseUsageStore,
  pruneUsageStore,
  recordSkillUse,
  scanRecentSessionUsage,
  summarizeUsage,
  USAGE_STORAGE_KEY,
  type UsageStore
} from './usage'

const USAGE_SCAN_TTL_MS = 60_000

let current: SkillsSnapshot | null = null
let tail: Promise<void> = Promise.resolve()
let usageStore: UsageStore | null = null
let lastUsageScan = 0
let saveTimer: ReturnType<typeof setTimeout> | null = null

function enqueue<T>(work: () => Promise<T>): Promise<T> {
  const run = tail.then(work, work)
  tail = run.then(
    () => undefined,
    () => undefined
  )
  return run
}

async function ensureUsageStore(orca: OrcaWorkerApi): Promise<UsageStore> {
  if (usageStore) return usageStore
  try {
    const raw = await orca.storage.get(USAGE_STORAGE_KEY)
    usageStore = parseUsageStore(raw)
  } catch {
    usageStore = emptyUsageStore()
  }
  return usageStore
}

async function saveUsageStore(orca: OrcaWorkerApi): Promise<void> {
  if (!usageStore) return
  pruneUsageStore(usageStore)
  try {
    await orca.storage.set(USAGE_STORAGE_KEY, JSON.parse(JSON.stringify(usageStore)))
  } catch {
    // Storage may be unavailable in restricted test hosts.
  }
}

function scheduleSaveUsage(orca: OrcaWorkerApi): void {
  if (saveTimer !== null) return
  saveTimer = setTimeout(() => {
    saveTimer = null
    void enqueue(() => saveUsageStore(orca))
  }, 3000)
}

function withUsage(snapshot: SkillsSnapshot, store: UsageStore | null): SkillsSnapshot {
  if (!store) return snapshot
  return {
    ...snapshot,
    usage: summarizeUsage(store),
    usageTracked: isUsageTracked(store)
  }
}

async function publish(orca: OrcaWorkerApi, mode: 'full' | 'focus'): Promise<SkillsSnapshot> {
  const store = await ensureUsageStore(orca)
  const home = homedir()
  if (mode === 'focus' && current) {
    const context = await orca.host.call('workspace.readContext')
    const worktrees = markFocused(current.worktrees, context)
    const focused = worktrees.find((entry) => entry.focused)
    const contextAssets = await collectContextAssets({ worktreePath: focused?.path ?? null, homeDir: home })
    current = withUsage({ ...current, worktrees, contextAssets, agents: await loadAgents(orca) }, store)
  } else {
    const listed = await orca.host.call('workspace.list')
    const context = await orca.host.call('workspace.readContext')
    if (Date.now() - lastUsageScan >= USAGE_SCAN_TTL_MS) {
      lastUsageScan = Date.now()
      const changed = await scanRecentSessionUsage(home, store).catch(() => false)
      if (changed) void saveUsageStore(orca)
    }
    const collected = await collectSkills({
      workspaces: listed.workspaces,
      truncated: listed.truncated,
      context,
      homeDir: home
    })
    const focused = collected.worktrees.find((entry) => entry.focused)
    const contextAssets = await collectContextAssets({ worktreePath: focused?.path ?? null, homeDir: home })
    current = withUsage(
      {
        ...collected,
        contextAssets,
        agents: await loadAgents(orca)
      },
      store
    )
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
  orca.panels.handle('skills.setLoadedBatch', ({ changes }) =>
    enqueue(async () => {
      const listed = await orca.host.call('workspace.list')
      const home = homedir()
      let succeeded = 0
      let firstError: unknown = null
      for (const change of changes.slice(0, 100)) {
        try {
          await setSkillLoaded({ workspaces: listed.workspaces, homeDir: home, change })
          succeeded += 1
        } catch (error) {
          firstError ??= error
        }
      }
      if (changes.length > 0 && succeeded === 0 && firstError) throw firstError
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
  orca.panels.handle('skills.openFolder', (change) =>
    enqueue(async () => {
      const listed = await orca.host.call('workspace.list')
      const dir = skillFolderTarget({ workspaces: listed.workspaces, homeDir: homedir(), change })
      if (!dir) throw new Error('The skill folder was not found. Nothing was changed.')
      openDirectoryInSystem(dir)
      return { opened: true as const }
    })
  )
  if (orca.hooks?.on) {
    orca.hooks.on('agent.tool.after', (event) => {
      const skill = extractSkillFromToolCall(event.tool, event.input)
      if (!skill) return
      void enqueue(async () => {
        const store = await ensureUsageStore(orca)
        const recorded = recordSkillUse(store, skill, Date.now(), 1, event.callId ?? null)
        if (!recorded) return
        scheduleSaveUsage(orca)
        if (current) {
          current = withUsage(current, store)
          orca.panels.post('skills.updated', current)
        }
      })
    })
  }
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

function openDirectoryInSystem(dir: string): void {
  const [cmd, args] = process.platform === 'darwin' ? ['open', [dir]] : process.platform === 'win32' ? ['explorer.exe', [dir]] : ['xdg-open', [dir]]
  const child = spawn(cmd, args, { stdio: 'ignore', detached: true })
  child.on('error', () => undefined)
  child.unref()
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

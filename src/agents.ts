import { execFile as execFileCallback } from 'node:child_process'
import type { AgentRecord } from './protocol'

export interface ListedAgent {
  terminalId: string | null
  title: string | null
  agent: string | null
  state: AgentRecord['state']
  stateStartedAt: number
}

/** Ordnet die Agenten aus `agents.list` zu und hängt den gemessenen Arbeitsspeicher an. */
export function describeAgents(listed: readonly ListedAgent[], memory: ReadonlyMap<string, number | null>): AgentRecord[] {
  return listed.map((agent) => {
    const name = agent.agent?.trim() || 'unbekannt'
    return {
      terminalId: agent.terminalId,
      title: agent.title?.trim() || name,
      agent: name,
      state: agent.state,
      stateStartedAt: agent.stateStartedAt,
      memoryBytes: memory.get(name) ?? null
    }
  })
}

/** Summe des residenten Speichers je Agentenname. `null`, wenn `ps` nichts zuordnen kann. */
export async function memoryByAgent(names: readonly string[]): Promise<Map<string, number | null>> {
  const wanted = [...new Set(names.map((name) => name.trim()).filter((name) => name.length > 0))]
  const result = new Map<string, number | null>(wanted.map((name) => [name, null]))
  if (wanted.length === 0) return result
  let stdout = ''
  try {
    stdout = await execFile('ps', ['-ax', '-o', 'rss=,command='])
  } catch {
    return result
  }
  const totals = new Map<string, number>()
  const lines = typeof stdout === 'string' ? stdout.split('\n') : []
  for (const line of lines) {
    const match = /^(\d+)\s+(\S+)/.exec(line.trim())
    if (!match) continue
    const rssBytes = Number(match[1]) * 1024
    const base = (match[2] ?? '').split('/').pop()?.toLowerCase() ?? ''
    if (!Number.isFinite(rssBytes) || base.length === 0) continue
    for (const name of wanted) {
      if (!commandMatches(base, name)) continue
      totals.set(name, (totals.get(name) ?? 0) + rssBytes)
    }
  }
  for (const name of wanted) {
    if (totals.has(name)) result.set(name, totals.get(name) ?? 0)
  }
  return result
}

function execFile(file: string, args: readonly string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFileCallback(file, args, { timeout: 1500, maxBuffer: 2_000_000, encoding: 'utf8' }, (error, stdout) => {
      if (error) reject(error)
      else resolve(stdout)
    })
  })
}

function commandMatches(command: string, agent: string): boolean {
  const token = agent.toLowerCase().split(/[^a-z0-9]+/).find((part) => part.length >= 3)
  if (!token) return false
  return command === token || command.startsWith(`${token}-`)
}

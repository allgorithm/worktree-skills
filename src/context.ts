import { readdir, readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import type { ContextAssetRecord } from './protocol'
import { parseSkillMarkdown } from './skills'

const MAX_TEXT_BYTES = 512 * 1024
const MAX_JSON_BYTES = 4 * 1024 * 1024
const MAX_AGENTS = 100

async function readSmallFile(filePath: string, maxBytes: number): Promise<{ text: string; bytes: number } | null> {
  try {
    const info = await stat(filePath)
    if (!info.isFile() || info.size <= 0 || info.size > maxBytes) return null
    const text = await readFile(filePath, 'utf8')
    return { text, bytes: info.size }
  } catch {
    return null
  }
}

async function scanMemoryFile(
  filePath: string,
  name: string,
  scope: 'worktree' | 'home',
  source: string,
  location: string
): Promise<ContextAssetRecord | null> {
  const file = await readSmallFile(filePath, MAX_TEXT_BYTES)
  if (!file) return null
  return {
    kind: 'memory',
    name,
    scope,
    source,
    location,
    tokens: Math.ceil(file.text.length / 4),
    bytes: file.bytes
  }
}

/** Reads only MCP server names from JSON (`mcpServers` object keys). Never reads env values or tokens. */
async function scanJsonMcp(
  filePath: string,
  scope: 'worktree' | 'home',
  source: string,
  location: string
): Promise<ContextAssetRecord[]> {
  const file = await readSmallFile(filePath, MAX_JSON_BYTES)
  if (!file) return []
  try {
    const parsed = JSON.parse(file.text) as Record<string, unknown>
    const servers = parsed?.mcpServers
    if (typeof servers !== 'object' || servers === null || Array.isArray(servers)) return []
    return Object.keys(servers as Record<string, unknown>)
      .map((name) => name.trim())
      .filter(Boolean)
      .sort((a, b) => a.localeCompare(b, 'en'))
      .map((name) => ({
        kind: 'mcp' as const,
        name,
        scope,
        source,
        location,
        tokens: null,
        bytes: null
      }))
  } catch {
    return []
  }
}

/** Reads only `[mcp_servers.<name>]` headers from Codex `config.toml`. Never reads env values or secrets. */
async function scanTomlMcp(filePath: string, location: string): Promise<ContextAssetRecord[]> {
  const file = await readSmallFile(filePath, MAX_TEXT_BYTES)
  if (!file) return []
  const names = new Set<string>()
  const re = /^\s*\[mcp_servers\.([^\].\s#]+)\]/gm
  let match: RegExpExecArray | null
  while ((match = re.exec(file.text)) !== null) {
    const raw = match[1]?.replace(/^["']|["']$/g, '').trim()
    if (raw) names.add(raw)
  }
  return [...names]
    .sort((a, b) => a.localeCompare(b, 'en'))
    .map((name) => ({
      kind: 'mcp' as const,
      name,
      scope: 'home' as const,
      source: 'Codex',
      location,
      tokens: null,
      bytes: null
    }))
}

async function scanSubagents(
  dirPath: string,
  scope: 'worktree' | 'home',
  source: string,
  locationPrefix: string
): Promise<ContextAssetRecord[]> {
  let entries: string[]
  try {
    entries = (await readdir(dirPath)).filter((name) => name.endsWith('.md') && !name.startsWith('.')).sort().slice(0, MAX_AGENTS)
  } catch {
    return []
  }
  const out: ContextAssetRecord[] = []
  for (const entry of entries) {
    const file = await readSmallFile(path.join(dirPath, entry), MAX_TEXT_BYTES)
    if (!file) continue
    const fallback = entry.replace(/\.md$/i, '')
    const parsed = parseSkillMarkdown(file.text, fallback)
    out.push({
      kind: 'agent',
      name: parsed.name,
      scope,
      source,
      location: `${locationPrefix}/${entry}`,
      tokens: parsed.tokens,
      bytes: file.bytes
    })
  }
  return out
}

/** Collects read-only context files (`CLAUDE.md`, `AGENTS.md`, `GEMINI.md`), MCP server names, and subagents. */
export async function collectContextAssets(input: { worktreePath: string | null; homeDir: string | null }): Promise<ContextAssetRecord[]> {
  const tasks: Promise<ContextAssetRecord | ContextAssetRecord[] | null>[] = []

  if (input.worktreePath) {
    const wt = input.worktreePath
    tasks.push(
      scanMemoryFile(path.join(wt, 'CLAUDE.md'), 'CLAUDE.md', 'worktree', 'Claude', 'CLAUDE.md'),
      scanMemoryFile(path.join(wt, 'AGENTS.md'), 'AGENTS.md', 'worktree', 'Codex / Agents', 'AGENTS.md'),
      scanMemoryFile(path.join(wt, 'GEMINI.md'), 'GEMINI.md', 'worktree', 'Gemini', 'GEMINI.md'),
      scanJsonMcp(path.join(wt, '.mcp.json'), 'worktree', 'Project MCP', '.mcp.json'),
      scanSubagents(path.join(wt, '.claude', 'agents'), 'worktree', 'Claude', '.claude/agents')
    )
  }

  if (input.homeDir) {
    const home = input.homeDir
    tasks.push(
      scanMemoryFile(path.join(home, '.claude', 'CLAUDE.md'), 'CLAUDE.md', 'home', 'Claude', '~/.claude/CLAUDE.md'),
      scanMemoryFile(path.join(home, '.codex', 'AGENTS.md'), 'AGENTS.md', 'home', 'Codex', '~/.codex/AGENTS.md'),
      scanMemoryFile(path.join(home, '.gemini', 'GEMINI.md'), 'GEMINI.md', 'home', 'Gemini', '~/.gemini/GEMINI.md'),
      scanJsonMcp(path.join(home, '.claude.json'), 'home', 'Claude', '~/.claude.json'),
      scanJsonMcp(path.join(home, '.gemini', 'settings.json'), 'home', 'Gemini', '~/.gemini/settings.json'),
      scanTomlMcp(path.join(home, '.codex', 'config.toml'), '~/.codex/config.toml'),
      scanSubagents(path.join(home, '.claude', 'agents'), 'home', 'Claude', '~/.claude/agents')
    )
  }

  const results = await Promise.all(tasks)
  const flat: ContextAssetRecord[] = []
  for (const item of results) {
    if (!item) continue
    if (Array.isArray(item)) flat.push(...item)
    else flat.push(item)
  }

  const kindOrder: Record<ContextAssetRecord['kind'], number> = { memory: 0, agent: 1, mcp: 2 }
  return flat.sort(
    (a, b) =>
      kindOrder[a.kind] - kindOrder[b.kind] ||
      (b.tokens ?? -1) - (a.tokens ?? -1) ||
      a.name.localeCompare(b.name, 'en', { sensitivity: 'base' })
  )
}

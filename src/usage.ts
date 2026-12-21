import { open, readdir, stat } from 'node:fs/promises'
import path from 'node:path'
import type { SkillUsageSummary } from './protocol'

export const USAGE_STORAGE_KEY = 'skill-usage:v2'
const KEEP_DAYS = 30
const DAY_MS = 86_400_000
const MAX_FILES_PER_SCAN = 250
const MAX_CHUNK_BYTES = 2 * 1024 * 1024
const MAX_FILE_BYTES = 32 * 1024 * 1024
const MAX_TRACKED_FILES = 2000
const MAX_SEEN_IDS = 4000
const MAX_SKILLS = 500

const BUILTIN_COMMANDS = new Set([
  'add-dir',
  'agents',
  'bug',
  'clear',
  'compact',
  'config',
  'context',
  'cost',
  'doctor',
  'exit',
  'export',
  'help',
  'hooks',
  'ide',
  'init',
  'login',
  'logout',
  'mcp',
  'memory',
  'model',
  'permissions',
  'plugin',
  'pr-comments',
  'quit',
  'release-notes',
  'resume',
  'review',
  'rewind',
  'sandbox',
  'security-review',
  'stats',
  'status',
  'statusline',
  'terminal-setup',
  'todos',
  'usage',
  'vim'
])

export interface UsageSkillBucket {
  /** Calls per UTC day (`YYYY-MM-DD`). */
  days: Record<string, number>
  lastUsed: number | null
}

export interface UsageStore {
  v: 2
  /** Byte offsets already processed per session file. */
  offsets: Record<string, number>
  /** Short call IDs already counted (deduplicates live hook + session log + resumed sessions). */
  seen: string[]
  /** Skill call buckets by normalized skill name. */
  skills: Record<string, UsageSkillBucket>
}

export function emptyUsageStore(): UsageStore {
  return { v: 2, offsets: {}, seen: [], skills: {} }
}

export function dayKey(timestamp: number): string {
  return new Date(timestamp).toISOString().slice(0, 10)
}

export function shortCallId(callId: string): string {
  const clean = callId.trim()
  return clean.length > 12 ? clean.slice(-12) : clean
}

export function parseUsageStore(raw: unknown): UsageStore {
  if (typeof raw !== 'object' || raw === null) return emptyUsageStore()
  const obj = raw as Record<string, unknown>
  if (obj.v !== 2) return emptyUsageStore()
  const offsets: Record<string, number> = {}
  if (typeof obj.offsets === 'object' && obj.offsets !== null) {
    for (const [k, v] of Object.entries(obj.offsets as Record<string, unknown>)) {
      if (typeof v === 'number' && Number.isFinite(v) && v >= 0) offsets[k] = Math.floor(v)
    }
  }
  const seen = Array.isArray(obj.seen)
    ? obj.seen.filter((entry): entry is string => typeof entry === 'string' && entry.length > 0).slice(-MAX_SEEN_IDS)
    : []
  const skills: Record<string, UsageSkillBucket> = {}
  if (typeof obj.skills === 'object' && obj.skills !== null) {
    for (const [k, v] of Object.entries(obj.skills as Record<string, unknown>)) {
      if (typeof v !== 'object' || v === null) continue
      const entry = v as Record<string, unknown>
      const days: Record<string, number> = {}
      if (typeof entry.days === 'object' && entry.days !== null) {
        for (const [d, n] of Object.entries(entry.days as Record<string, unknown>)) {
          if (/^\d{4}-\d{2}-\d{2}$/.test(d) && typeof n === 'number' && Number.isFinite(n) && n > 0) {
            days[d] = Math.floor(n)
          }
        }
      }
      if (Object.keys(days).length > 0) {
        skills[k] = {
          days,
          lastUsed: typeof entry.lastUsed === 'number' && Number.isFinite(entry.lastUsed) ? entry.lastUsed : null
        }
      }
    }
  }
  return { v: 2, offsets, seen, skills }
}

export function normalizeSkillKey(raw: string): string {
  const trimmed = raw.trim().replace(/^\/+/, '').toLowerCase()
  const colon = trimmed.indexOf(':')
  return colon >= 0 ? trimmed.slice(colon + 1) : trimmed
}

function skillNameFromPath(value: string): string | null {
  const match = /(?:^|[\\/])skills[\\/]([^\\/\s"']+)[\\/]SKILL\.md(?:\.unloaded)?/i.exec(value)
  if (!match?.[1]) return null
  return normalizeSkillKey(match[1])
}

/** Extracts a skill name from an `agent.tool.after` tool call, or null if unrelated. */
export function extractSkillFromToolCall(tool: string, input: unknown): string | null {
  const toolLower = tool.trim().toLowerCase()
  if (typeof input === 'object' && input !== null) {
    const obj = input as Record<string, unknown>
    if (toolLower === 'skill') {
      const candidate = typeof obj.skill === 'string' ? obj.skill : typeof obj.name === 'string' ? obj.name : ''
      const normalized = candidate ? normalizeSkillKey(candidate) : ''
      return normalized || null
    }
    for (const field of ['file_path', 'path', 'Path', 'AbsolutePath', 'target_file', 'command', 'cmd']) {
      const value = obj[field]
      if (typeof value === 'string') {
        const hit = skillNameFromPath(value)
        if (hit) return hit
      }
    }
  } else if (typeof input === 'string') {
    return skillNameFromPath(input)
  }
  return null
}

/** Records a skill call, deduplicating by optional `callId`. Returns true when recorded. */
export function recordSkillUse(store: UsageStore, skillName: string, timestamp: number, count = 1, callId?: string | null): boolean {
  const key = normalizeSkillKey(skillName)
  if (!key || count <= 0) return false
  if (callId) {
    const short = `${key}:${shortCallId(callId)}`
    if (store.seen.includes(short)) return false
    store.seen.push(short)
    if (store.seen.length > MAX_SEEN_IDS) store.seen.splice(0, store.seen.length - MAX_SEEN_IDS)
  }
  const day = dayKey(timestamp)
  const existing = store.skills[key]
  if (existing) {
    existing.days[day] = (existing.days[day] ?? 0) + count
    if (existing.lastUsed === null || timestamp > existing.lastUsed) existing.lastUsed = timestamp
  } else {
    if (Object.keys(store.skills).length >= MAX_SKILLS) return false
    store.skills[key] = { days: { [day]: count }, lastUsed: timestamp }
  }
  return true
}

/** Prunes day buckets older than `KEEP_DAYS` and keeps offsets bounded. */
export function pruneUsageStore(store: UsageStore, now = Date.now()): void {
  const cutoffDay = dayKey(now - KEEP_DAYS * DAY_MS)
  for (const [skill, bucket] of Object.entries(store.skills)) {
    for (const day of Object.keys(bucket.days)) {
      if (day < cutoffDay) delete bucket.days[day]
    }
    if (Object.keys(bucket.days).length === 0) delete store.skills[skill]
  }
  const offsetKeys = Object.keys(store.offsets)
  if (offsetKeys.length > MAX_TRACKED_FILES) {
    for (const key of offsetKeys.slice(0, offsetKeys.length - MAX_TRACKED_FILES)) {
      delete store.offsets[key]
    }
  }
}

/** Aggregates rolling 30-day counts into the compact snapshot map. */
export function summarizeUsage(store: UsageStore, now = Date.now()): Record<string, SkillUsageSummary> {
  const cutoffDay = dayKey(now - KEEP_DAYS * DAY_MS)
  const out: Record<string, SkillUsageSummary> = {}
  for (const [skill, bucket] of Object.entries(store.skills)) {
    let calls = 0
    for (const [day, n] of Object.entries(bucket.days)) {
      if (day >= cutoffDay) calls += n
    }
    if (calls > 0) {
      out[skill] = { calls, lastUsed: bucket.lastUsed }
    }
  }
  return out
}

function parseTimestamp(line: string, fallback: number): number {
  const m = /"timestamp"\s*:\s*"([^"]+)"/.exec(line)
  if (m?.[1]) {
    const parsed = Date.parse(m[1])
    if (Number.isFinite(parsed)) return parsed
  }
  return fallback
}

export interface SessionSkillHit {
  skill: string
  callId?: string
}

/** Extracts skill hits (and optional call IDs for deduplication) from a JSONL session line without keeping prompts/secrets. */
export function extractSkillsFromSessionLine(line: string): SessionSkillHit[] {
  const found: SessionSkillHit[] = []
  // Try to read the line's call/tool_use id when present for deduplication
  const callIdMatch = /"(?:call_id|id)"\s*:\s*"((?:toolu_|call_)[^"]{4,80})"/.exec(line)
  const lineCallId = callIdMatch?.[1]

  if (line.includes('"Skill"')) {
    const re = /"skill"\s*:\s*"([^"]{1,120})"/g
    let m: RegExpExecArray | null
    while ((m = re.exec(line)) !== null) {
      const skill = m[1] ? normalizeSkillKey(m[1]) : ''
      if (skill) found.push({ skill, callId: lineCallId })
    }
  }
  if (line.includes('<command-name>')) {
    const re = /<command-name>\/?([^<\s]{1,120})<\/command-name>/g
    let m: RegExpExecArray | null
    while ((m = re.exec(line)) !== null) {
      const cmd = m[1] ? normalizeSkillKey(m[1]) : ''
      if (cmd && !BUILTIN_COMMANDS.has(cmd)) found.push({ skill: cmd, callId: lineCallId })
    }
  }
  if (line.includes('SKILL.md')) {
    const re = /skills[\\/]([^\\/\s"']+)[\\/]SKILL\.md/gi
    let m: RegExpExecArray | null
    while ((m = re.exec(line)) !== null) {
      const skill = m[1] ? normalizeSkillKey(m[1]) : ''
      if (skill) found.push({ skill, callId: lineCallId })
    }
  }
  return found
}

async function listDirSafe(dir: string): Promise<string[]> {
  try {
    return await readdir(dir)
  } catch {
    return []
  }
}

interface SessionCandidate {
  key: string
  path: string
  size: number
  mtimeMs: number
}

async function collectSessionFiles(homeDir: string, oldestMs: number): Promise<SessionCandidate[]> {
  const out: SessionCandidate[] = []
  const claudeRoot = path.join(homeDir, '.claude', 'projects')
  for (const project of await listDirSafe(claudeRoot)) {
    const projectDir = path.join(claudeRoot, project)
    for (const entry of await listDirSafe(projectDir)) {
      if (entry.endsWith('.jsonl')) {
        const full = path.join(projectDir, entry)
        const info = await stat(full).catch(() => null)
        if (info?.isFile() && info.mtimeMs >= oldestMs && info.size <= MAX_FILE_BYTES) {
          out.push({ key: `claude:${project}/${entry}`, path: full, size: info.size, mtimeMs: info.mtimeMs })
        }
      } else if (!entry.startsWith('.')) {
        const subDir = path.join(projectDir, entry, 'subagents')
        for (const sub of await listDirSafe(subDir)) {
          if (!sub.endsWith('.jsonl')) continue
          const full = path.join(subDir, sub)
          const info = await stat(full).catch(() => null)
          if (info?.isFile() && info.mtimeMs >= oldestMs && info.size <= MAX_FILE_BYTES) {
            out.push({ key: `claude:${project}/${entry}/subagents/${sub}`, path: full, size: info.size, mtimeMs: info.mtimeMs })
          }
        }
      }
    }
  }

  const codexRoot = path.join(homeDir, '.codex', 'sessions')
  for (const y of await listDirSafe(codexRoot)) {
    for (const m of await listDirSafe(path.join(codexRoot, y))) {
      for (const d of await listDirSafe(path.join(codexRoot, y, m))) {
        for (const file of await listDirSafe(path.join(codexRoot, y, m, d))) {
          if (!file.endsWith('.jsonl')) continue
          const full = path.join(codexRoot, y, m, d, file)
          const info = await stat(full).catch(() => null)
          if (info?.isFile() && info.mtimeMs >= oldestMs && info.size <= MAX_FILE_BYTES) {
            out.push({ key: `codex:${y}/${m}/${d}/${file}`, path: full, size: info.size, mtimeMs: info.mtimeMs })
          }
        }
      }
    }
  }

  return out.sort((a, b) => b.mtimeMs - a.mtimeMs).slice(0, MAX_FILES_PER_SCAN)
}

/** Reads newly appended complete lines from a file starting at `offset`, returning text and next byte offset. */
async function readNewLines(filePath: string, offset: number, fileSize: number): Promise<{ text: string; nextOffset: number } | null> {
  const start = fileSize < offset ? 0 : offset
  const toRead = Math.min(fileSize - start, MAX_CHUNK_BYTES)
  if (toRead <= 0) return null
  const handle = await open(filePath, 'r').catch(() => null)
  if (!handle) return null
  try {
    const buffer = Buffer.alloc(toRead)
    const { bytesRead } = await handle.read(buffer, 0, toRead, start)
    if (bytesRead <= 0) return null
    const slice = buffer.subarray(0, bytesRead)
    const lastNewline = slice.lastIndexOf(0x0a)
    if (lastNewline < 0) {
      // If we hit EOF without a trailing newline and it's a complete small write, process it; otherwise wait for newline
      if (start + bytesRead >= fileSize) {
        return { text: slice.toString('utf8'), nextOffset: start + bytesRead }
      }
      return null
    }
    return {
      text: slice.subarray(0, lastNewline).toString('utf8'),
      nextOffset: start + lastNewline + 1
    }
  } finally {
    await handle.close().catch(() => undefined)
  }
}

/** Incrementally scans recent Claude/Codex session logs by byte offset. Returns true if store changed. */
export async function scanRecentSessionUsage(homeDir: string, store: UsageStore, now = Date.now()): Promise<boolean> {
  const oldestMs = now - KEEP_DAYS * DAY_MS
  const candidates = await collectSessionFiles(homeDir, oldestMs)
  let changed = false

  for (const file of candidates) {
    const prevOffset = store.offsets[file.key] ?? 0
    if (prevOffset === file.size) continue
    const chunk = await readNewLines(file.path, prevOffset, file.size)
    if (!chunk) continue

    for (const line of chunk.text.split(/\r?\n/)) {
      if (!line) continue
      const hits = extractSkillsFromSessionLine(line)
      if (hits.length === 0) continue
      const ts = parseTimestamp(line, file.mtimeMs)
      if (ts < oldestMs) continue
      for (const hit of hits) {
        recordSkillUse(store, hit.skill, ts, 1, hit.callId)
      }
    }
    store.offsets[file.key] = chunk.nextOffset
    changed = true
  }

  pruneUsageStore(store, now)
  return changed
}

export function isUsageTracked(store: UsageStore): boolean {
  return Object.keys(store.offsets).length > 0 || Object.keys(store.skills).length > 0
}

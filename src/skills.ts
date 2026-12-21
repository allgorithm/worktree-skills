import { copyFile, lstat, mkdir, readdir, readFile, realpath, rename, rm, stat } from 'node:fs/promises'
import path from 'node:path'
import type { SkillCopyRequest, SkillLoadChange, SkillOpenRequest, SkillRecord, SkillsSnapshot, WorkspaceRef, WorktreeSkills } from './protocol'

const LOADED_FILE = 'SKILL.md'
const UNLOADED_FILE = 'SKILL.md.unloaded'

const MAX_DEPTH = 5
const MAX_ENTRIES = 400
const MAX_SKILLS = 200
const MAX_FILE_BYTES = 65_536
const MAX_NAME = 120
const MAX_DESCRIPTION = 400

const PROJECT_ROOTS = [
  { dir: '.agents/skills', source: 'Agent Skills' },
  { dir: '.cursor/skills', source: 'Cursor' },
  { dir: '.claude/skills', source: 'Claude' },
  { dir: '.codex/skills', source: 'Codex' },
  { dir: '.gemini/skills', source: 'Gemini' },
  { dir: '.qwen/skills', source: 'Qwen' },
  { dir: 'skills', source: 'Project' }
] as const

const SKIP = new Set(['node_modules', '.git', 'dist', 'out', 'coverage', 'vendor'])

/** About 4 characters per token, counting only the name and description a session keeps loaded. */
export function contextTokens(name: string, description: string, manual: boolean): number {
  if (manual) return 0
  return Math.ceil(`${name}: ${description}`.length / 4)
}

export function parseSkillMarkdown(
  text: string,
  fallbackName: string
): { name: string; description: string; manual: boolean; tokens: number; contentTokens: number } {
  const frontmatter = text.match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1] ?? ''
  const name = clean(readScalar(frontmatter, 'name') || fallbackName, MAX_NAME) || fallbackName
  const description = clean(collapse(readField(frontmatter, 'description')), MAX_DESCRIPTION)
  const flag = readScalar(frontmatter, 'disable-model-invocation').toLowerCase()
  const manual = flag === 'true' || flag === 'yes'
  return {
    name,
    description,
    manual,
    tokens: contextTokens(name, description, manual),
    contentTokens: Math.ceil(text.length / 4)
  }
}

export function markFocused(
  worktrees: readonly WorktreeSkills[],
  context: { branch: string; displayName: string } | null
): WorktreeSkills[] {
  const winner = pickFocused(worktrees, context)
  return worktrees
    .map((worktree) => ({ ...worktree, focused: worktree.id === winner }))
    .sort((a, b) => {
      if (a.focused !== b.focused) return a.focused ? -1 : 1
      const byName = compareText(a.name, b.name)
      return byName === 0 ? compareText(a.path, b.path) : byName
    })
}

export async function collectSkills(input: {
  workspaces: readonly WorkspaceRef[]
  truncated: boolean
  context: { branch: string; displayName: string } | null
  homeDir: string | null
  now?: number
}): Promise<SkillsSnapshot> {
  const scanned = await Promise.all(input.workspaces.map((workspace) => scanWorkspace(workspace)))
  const home = input.homeDir ? await scanHome(input.homeDir) : { skills: [], capped: false }
  return {
    worktrees: markFocused(
      scanned.map((entry) => entry.worktree),
      input.context
    ),
    home: home.skills,
    agents: [],
    truncated: input.truncated,
    capped: scanned.some((entry) => entry.capped) || home.capped,
    scannedAt: input.now ?? Date.now()
  }
}

async function scanWorkspace(workspace: WorkspaceRef): Promise<{ worktree: WorktreeSkills; capped: boolean }> {
  const base = {
    id: workspace.id,
    name: workspace.name,
    kind: workspace.kind,
    branch: shortBranch(workspace.branch) || null,
    path: workspace.path,
    project: workspace.project ?? null,
    focused: false,
    skills: [] as SkillRecord[]
  }
  if ((await pathKind(workspace.path)) !== 'dir') {
    return {
      capped: false,
      worktree: { ...base, error: 'This path is not readable from here.' }
    }
  }
  const seen = new Set<string>()
  const skills: SkillRecord[] = []
  let capped = false
  for (const root of PROJECT_ROOTS) {
    const batch = await scanRoot(
      path.join(workspace.path, ...root.dir.split('/')),
      'worktree',
      root.source,
      (dir) => relativeLocation(workspace.path, dir),
      seen
    )
    skills.push(...batch.skills)
    capped = capped || batch.capped
  }
  skills.sort(compareSkills)
  return { capped, worktree: { ...base, skills } }
}

async function scanHome(homeDir: string): Promise<{ skills: SkillRecord[]; capped: boolean }> {
  const seen = new Set<string>()
  const skills: SkillRecord[] = []
  let capped = false
  for (const root of homeSkillRoots(homeDir)) {
    const batch = await scanRoot(root.path, 'home', root.source, (dir) => homeLocation(homeDir, dir), seen)
    skills.push(...batch.skills)
    capped = capped || batch.capped
  }
  skills.sort(compareSkills)
  return { skills, capped }
}

function homeSkillRoots(homeDir: string): { path: string; source: string }[] {
  return [
    { path: path.join(homeDir, '.agents', 'skills'), source: 'Agent Skills' },
    { path: path.join(homeDir, '.cursor', 'skills'), source: 'Cursor' },
    { path: path.join(homeDir, '.cursor', 'skills-cursor'), source: 'Cursor bundled' },
    { path: path.join(homeDir, '.claude', 'skills'), source: 'Claude' },
    { path: path.join(homeDir, '.codex', 'skills'), source: 'Codex' },
    { path: path.join(homeDir, '.gemini', 'skills'), source: 'Gemini' },
    { path: path.join(homeDir, '.gemini', 'config', 'skills'), source: 'Gemini' },
    { path: path.join(homeDir, '.qwen', 'skills'), source: 'Qwen' }
  ]
}

async function scanRoot(
  rootDir: string,
  scope: SkillRecord['scope'],
  source: string,
  locate: (dir: string) => string,
  seen: Set<string>
): Promise<{ skills: SkillRecord[]; capped: boolean }> {
  const skills: SkillRecord[] = []
  let capped = false

  async function visit(dir: string, depth: number): Promise<void> {
    if (skills.length >= MAX_SKILLS || depth > MAX_DEPTH) {
      capped = capped || skills.length >= MAX_SKILLS
      return
    }
    let real = dir
    try {
      real = await realpath(dir)
    } catch {
      return
    }
    if (seen.has(real)) return
    seen.add(real)

    let entries
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    const loadedFile = entries.some((entry) => entry.name === LOADED_FILE)
    const unloadedFile = entries.some((entry) => entry.name === UNLOADED_FILE)
    if (loadedFile || unloadedFile) {
      const skill = await readSkill(dir, scope, source, locate(dir), loadedFile ? LOADED_FILE : UNLOADED_FILE, loadedFile, real)
      if (skill) skills.push(skill)
      return
    }
    let walked = 0
    for (const entry of entries) {
      if (walked >= MAX_ENTRIES) {
        capped = true
        break
      }
      if (SKIP.has(entry.name) || entry.name.startsWith('.')) continue
      const child = path.join(dir, entry.name)
      if (!(await isDirectory(entry, child))) continue
      walked += 1
      await visit(child, depth + 1)
    }
  }

  await visit(rootDir, 0)
  return { skills, capped }
}

async function readSkill(
  dir: string,
  scope: SkillRecord['scope'],
  source: string,
  location: string,
  fileName: string,
  loaded: boolean,
  identity: string
): Promise<SkillRecord | null> {
  const file = path.join(dir, fileName)
  try {
    const info = await stat(file)
    if (!info.isFile() || info.size > MAX_FILE_BYTES) return null
    const text = await readFile(file, 'utf8')
    const parsed = parseSkillMarkdown(text.slice(0, MAX_FILE_BYTES), path.basename(dir))
    return {
      name: parsed.name,
      description: parsed.description,
      scope,
      source,
      location,
      loaded,
      tokens: parsed.tokens,
      contentTokens: parsed.contentTokens,
      manual: parsed.manual,
      bytes: await directoryBytes(dir),
      identity
    }
  } catch {
    return null
  }
}

/** Editor path when the file sits in a checkout, otherwise a `file:` URL. */
export function skillOpenTarget(input: {
  workspaces: readonly WorkspaceRef[]
  homeDir: string
  change: SkillOpenRequest
}): { editor: { workspaceId: string; path: string } } | { external: string } | null {
  const dir = resolveSkillDir(input)
  if (!dir) return null
  const fileName = input.change.loaded ? LOADED_FILE : UNLOADED_FILE
  const file = path.join(dir, fileName)
  const editor = editorTarget(input.workspaces, file)
  return editor ? { editor } : { external: fileUrl(file) }
}

/** Validated skill directory path for opening in the system file manager. */
export function skillFolderTarget(input: {
  workspaces: readonly WorkspaceRef[]
  homeDir: string
  change: SkillOpenRequest
}): string | null {
  return resolveSkillDir(input)
}

function resolveSkillDir(input: { workspaces: readonly WorkspaceRef[]; homeDir: string; change: SkillOpenRequest }): string | null {
  if (input.change.scope === 'worktree') {
    const workspace = input.workspaces.find((entry) => entry.id === input.change.scopeId)
    const dir = workspace ? skillDirectory(workspace.path, input.change.location) : null
    if (dir) return dir
  }
  const atHome = skillDirectory(input.homeDir, input.change.location)
  if (atHome) return atHome
  const identity = path.resolve(input.change.identity)
  if (identity.startsWith(path.resolve(input.homeDir) + path.sep)) return identity
  for (const workspace of input.workspaces) {
    if (containsPath(workspace.path, identity)) return identity
  }
  return null
}

function editorTarget(workspaces: readonly WorkspaceRef[], file: string): { workspaceId: string; path: string } | null {
  const containers = workspaces
    .filter((workspace) => containsPath(workspace.path, file))
    .sort((a, b) => path.resolve(b.path).length - path.resolve(a.path).length)
  const container = containers[0]
  if (!container) return null
  return { workspaceId: container.id, path: slash(path.relative(container.path, file)) }
}

function containsPath(root: string, target: string): boolean {
  const base = path.resolve(root)
  const full = path.resolve(target)
  return full === base || full.startsWith(base + path.sep)
}

function fileUrl(file: string): string {
  const resolved = path.resolve(file)
  return `file://${resolved.split(path.sep).map((part) => encodeURIComponent(part)).join('/')}`
}

/** Renames only `SKILL.md` ↔ `SKILL.md.unloaded`. Nothing is deleted. */
export async function setSkillLoaded(input: {
  workspaces: readonly WorkspaceRef[]
  homeDir: string
  change: SkillLoadChange
}): Promise<void> {
  const root = skillRoot(input)
  const dir = skillDirectory(root, input.change.location)
  if (!dir) throw new Error('This path is outside the skills folder. Nothing was deleted.')
  const fromName = input.change.loaded ? UNLOADED_FILE : LOADED_FILE
  const toName = input.change.loaded ? LOADED_FILE : UNLOADED_FILE
  const from = path.join(dir, fromName)
  const to = path.join(dir, toName)
  if ((await pathKind(from)) === 'missing') {
    throw new Error('The skill file was not found. Nothing was deleted.')
  }
  if ((await pathKind(to)) !== 'missing') {
    // Tools like Cursor recreate SKILL.md on update while an older SKILL.md.unloaded remains.
    const toStat = !input.change.loaded ? await lstatSafe(to) : null
    if (!toStat?.isFile() || toStat.isSymbolicLink()) {
      throw new Error('The destination file already exists. Nothing was deleted.')
    }
  }
  await rename(from, to)
}

const HOME_PROJECT_ROOTS = [
  { prefix: '.agents/skills/', dest: '.agents/skills/' },
  { prefix: '.cursor/skills-cursor/', dest: '.cursor/skills/' },
  { prefix: '.cursor/skills/', dest: '.cursor/skills/' },
  { prefix: '.claude/skills/', dest: '.claude/skills/' },
  { prefix: '.codex/skills/', dest: '.codex/skills/' },
  { prefix: '.gemini/config/skills/', dest: '.gemini/skills/' },
  { prefix: '.gemini/skills/', dest: '.gemini/skills/' },
  { prefix: '.qwen/skills/', dest: '.qwen/skills/' }
] as const

/** Project-relative folder for a home skill location. Bundled Cursor skills land in `.cursor/skills`. */
export function projectSkillLocation(location: string): string | null {
  const relative = location.startsWith('~/') ? location.slice(2) : location
  const match = HOME_PROJECT_ROOTS.find((root) => relative.startsWith(root.prefix))
  if (!match) return null
  const rest = relative.slice(match.prefix.length)
  if (!rest || rest.split('/').some((part) => part === '' || part === '.' || part === '..')) return null
  return `${match.dest}${rest}`
}

/** Copies a home skill folder into the active worktree and loads it there. The home copy stays. */
export async function copyHomeSkillToWorktree(input: {
  workspaces: readonly WorkspaceRef[]
  homeDir: string
  request: SkillCopyRequest
}): Promise<void> {
  const workspace = input.workspaces.find((entry) => entry.id === input.request.workspaceId)
  if (!workspace) throw new Error('The worktree is unknown. Nothing was copied.')
  const source = skillDirectory(input.homeDir, input.request.location)
  const destinationRelative = projectSkillLocation(input.request.location)
  const destination = destinationRelative ? skillDirectory(workspace.path, destinationRelative) : null
  if (!source || !destination || !underHomeSkillRoot(input.homeDir, source)) {
    throw new Error('This path is outside the skills folder. Nothing was copied.')
  }
  const sourceStat = await lstatSafe(source)
  if (!sourceStat?.isDirectory() || sourceStat.isSymbolicLink()) {
    throw new Error('The skill folder was not found. Nothing was copied.')
  }
  let real = source
  try {
    real = await realpath(source)
  } catch {
    throw new Error('The skill folder was not found. Nothing was copied.')
  }
  let claimed = ''
  try {
    claimed = await realpath(input.request.identity)
  } catch {
    claimed = ''
  }
  if (claimed !== real || !(await realUnderHomeSkillRoot(input.homeDir, real))) {
    throw new Error('The skill path does not match. Nothing was copied.')
  }
  if ((await pathKind(path.join(source, LOADED_FILE))) === 'missing' && (await pathKind(path.join(source, UNLOADED_FILE))) === 'missing') {
    throw new Error('The skill file was not found. Nothing was copied.')
  }
  await mkdir(path.dirname(destination), { recursive: true })
  try {
    await mkdir(destination)
  } catch (error) {
    const code = typeof error === 'object' && error && 'code' in error ? error.code : ''
    if (code === 'EEXIST') throw new Error('This skill is already in the project. Nothing was copied.')
    throw new Error('The skill could not be copied. Nothing was copied.')
  }
  try {
    await copySkillTree(source, destination)
    const loaded = path.join(destination, LOADED_FILE)
    const unloaded = path.join(destination, UNLOADED_FILE)
    if ((await pathKind(loaded)) === 'missing' && (await pathKind(unloaded)) !== 'missing') await rename(unloaded, loaded)
  } catch (error) {
    await rm(destination, { recursive: true, force: true })
    if (error instanceof Error && error.message.startsWith('This skill')) throw error
    throw new Error('The skill could not be copied. Nothing was copied.')
  }
}

async function realUnderHomeSkillRoot(homeDir: string, skillReal: string): Promise<boolean> {
  for (const root of homeSkillRoots(homeDir)) {
    try {
      const base = await realpath(root.path)
      if (skillReal === base || skillReal.startsWith(base + path.sep)) return true
    } catch {
      // That skill root is not on disk.
    }
  }
  return false
}

function underHomeSkillRoot(homeDir: string, skillDir: string): boolean {
  const full = path.resolve(skillDir)
  return homeSkillRoots(homeDir).some((root) => {
    const base = path.resolve(root.path)
    return full === base || full.startsWith(base + path.sep)
  })
}

async function lstatSafe(target: string): Promise<{ isDirectory(): boolean; isFile(): boolean; isSymbolicLink(): boolean } | null> {
  try {
    return await lstat(target)
  } catch {
    return null
  }
}

async function copySkillTree(from: string, to: string): Promise<void> {
  let files = 0
  let bytes = 0
  const visit = async (src: string, dest: string, depth: number): Promise<void> => {
    if (depth > 6) throw new Error('This skill is nested too deeply. Nothing was copied.')
    await mkdir(dest, { recursive: true })
    const entries = await readdir(src, { withFileTypes: true })
    for (const entry of entries) {
      if (SKIP.has(entry.name) || entry.isSymbolicLink()) continue
      if (files >= 500 || bytes >= 64 * 1024 * 1024) throw new Error('This skill is too large to copy. Nothing was copied.')
      const childSrc = path.join(src, entry.name)
      const childDest = path.join(dest, entry.name)
      if (entry.isDirectory()) {
        await visit(childSrc, childDest, depth + 1)
        continue
      }
      if (!entry.isFile()) continue
      const info = await stat(childSrc)
      bytes += info.size
      if (bytes >= 64 * 1024 * 1024) throw new Error('This skill is too large to copy. Nothing was copied.')
      files += 1
      await copyFile(childSrc, childDest)
    }
  }
  await visit(from, to, 0)
}

function skillRoot(input: { workspaces: readonly WorkspaceRef[]; homeDir: string; change: SkillLoadChange }): string {
  if (input.change.scope === 'home') return input.homeDir
  const workspace = input.workspaces.find((entry) => entry.id === input.change.scopeId)
  if (!workspace) throw new Error('The worktree is unknown. Nothing was deleted.')
  return workspace.path
}

function skillDirectory(root: string, location: string): string | null {
  const relative = location.startsWith('~/') ? location.slice(2) : location
  if (relative.startsWith('/') || relative.split('/').some((part) => part === '' || part === '.' || part === '..')) return null
  const full = path.resolve(root, relative)
  const base = path.resolve(root)
  if (full !== base && !full.startsWith(base + path.sep)) return null
  return full
}

async function directoryBytes(dir: string): Promise<number> {
  let total = 0
  let walked = 0
  const visit = async (current: string, depth: number): Promise<void> => {
    if (depth > 6 || walked >= 500 || total >= 64 * 1024 * 1024) return
    let entries
    try {
      entries = await readdir(current, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (walked >= 500 || total >= 64 * 1024 * 1024) return
      walked += 1
      if (entry.isSymbolicLink() || entry.name === 'node_modules' || entry.name === '.git') continue
      const child = path.join(current, entry.name)
      if (entry.isDirectory()) {
        await visit(child, depth + 1)
        continue
      }
      if (!entry.isFile()) continue
      try {
        total += (await stat(child)).size
      } catch {
        // Skip unreadable files.
      }
    }
  }
  await visit(dir, 0)
  return total
}

async function isDirectory(entry: { isDirectory(): boolean; isSymbolicLink(): boolean }, target: string): Promise<boolean> {
  if (entry.isDirectory()) return true
  if (!entry.isSymbolicLink()) return false
  return (await pathKind(target)) === 'dir'
}

async function pathKind(target: string): Promise<'dir' | 'other' | 'missing'> {
  try {
    const info = await stat(target)
    return info.isDirectory() ? 'dir' : 'other'
  } catch {
    return 'missing'
  }
}

function readField(frontmatter: string, key: string): string {
  const lines = frontmatter.split(/\r?\n/)
  for (let index = 0; index < lines.length; index += 1) {
    const match = lines[index]?.match(new RegExp(`^${key}:\\s*(.*)$`))
    if (!match) continue
    const rest = match[1]?.trim() ?? ''
    if (rest === '' || rest === '>' || rest === '>-' || rest === '|' || rest === '|-') {
      const block: string[] = []
      for (let next = index + 1; next < lines.length; next += 1) {
        const line = lines[next] ?? ''
        if (line !== '' && !/^\s/.test(line)) break
        block.push(line.trim())
      }
      return block.join(rest.startsWith('|') ? '\n' : ' ')
    }
    return unquote(rest)
  }
  return ''
}

function readScalar(frontmatter: string, key: string): string {
  return unquote(readField(frontmatter, key).trim())
}

function unquote(value: string): string {
  if (value.length >= 2 && ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")))) {
    return value.slice(1, -1)
  }
  return value
}

function collapse(value: string): string {
  return value.replace(/\s+/g, ' ').trim()
}

function clean(value: string, max: number): string {
  return collapse(value).slice(0, max)
}

function shortBranch(branch: string | null | undefined): string {
  return (branch ?? '').replace(/^refs\/heads\//, '')
}

function sameBranch(stored: string | null, incoming: string): boolean {
  return shortBranch(stored) === shortBranch(incoming)
}

/** One match is enough. With the same name, matching branch wins, then the shorter path. */
function pickFocused(worktrees: readonly WorktreeSkills[], context: { branch: string; displayName: string } | null): string | null {
  if (!context) return null
  const ranked = worktrees
    .map((worktree) => ({ id: worktree.id, score: focusScore(worktree, context), path: worktree.path }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.path.length - b.path.length || compareText(a.path, b.path))
  return ranked[0]?.id ?? null
}

function focusScore(worktree: WorktreeSkills, context: { branch: string; displayName: string }): number {
  const name = worktree.name === context.displayName
  const base = path.basename(worktree.path) === context.displayName
  const project = worktree.project === context.displayName
  if (!name && !base && !project) return 0
  const branch = sameBranch(worktree.branch, context.branch)
  if (name && branch) return 8
  if (name) return 6
  if (base && branch) return 4
  if (base) return 3
  if (project && branch) return 2
  return 1
}

function relativeLocation(root: string, skillDir: string): string {
  const relative = slash(path.relative(root, skillDir))
  return relative.startsWith('..') ? slash(skillDir) : relative
}

function homeLocation(homeDir: string, skillDir: string): string {
  const relative = relativeLocation(homeDir, skillDir)
  return relative.startsWith('/') || relative.startsWith('..') ? relative : `~/${relative}`
}

function slash(value: string): string {
  return value.split(path.sep).join('/')
}

function compareSkills(a: SkillRecord, b: SkillRecord): number {
  const byName = compareText(a.name, b.name)
  return byName === 0 ? compareText(a.location, b.location) : byName
}

function compareText(a: string, b: string): number {
  return a.localeCompare(b, 'en', { sensitivity: 'base' })
}

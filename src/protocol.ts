export interface SkillRecord {
  name: string
  description: string
  scope: 'worktree' | 'home'
  source: string
  location: string
  /** False when the file is named `SKILL.md.unloaded`. Content stays in the folder. */
  loaded: boolean
  /** Estimated tokens of the name and description while the skill is on. Manual skills are 0. */
  tokens: number
  /** Estimated tokens of the full SKILL.md content loaded when the skill is called. */
  contentTokens?: number
  /** True when `disable-model-invocation` is set, so the skill adds no context tokens. */
  manual: boolean
  /** Size of skill files in the folder, excluding symlink targets. */
  bytes: number
  /** Canonical folder path. The same file in multiple checkouts shares this value. */
  identity: string
}

export interface AgentRecord {
  terminalId: string | null
  title: string
  agent: string
  state: 'working' | 'blocked' | 'waiting' | 'done'
  stateStartedAt: number
  /** Resident memory for all processes of this agent, or null. */
  memoryBytes: number | null
}

export interface SkillLoadChange {
  scope: 'worktree' | 'home'
  scopeId: string
  location: string
  loaded: boolean
}

export interface SkillOpenRequest extends SkillLoadChange {
  /** Canonical folder path when `location` is not inside the checkout. */
  identity: string
}

export interface SkillCopyRequest {
  /** Home skill location, such as `~/.cursor/skills/demo`. */
  location: string
  /** Canonical folder path of the home skill. */
  identity: string
  /** Active worktree that receives the copy. */
  workspaceId: string
}

export interface WorktreeSkills {
  id: string
  name: string
  kind: 'worktree' | 'folder'
  branch: string | null
  path: string
  /** Orca project name so the Project filter can find sibling worktrees. */
  project: string | null
  focused: boolean
  skills: SkillRecord[]
  error?: string
}

export interface SkillUsageSummary {
  calls: number
  lastUsed: number | null
}

export interface ContextAssetRecord {
  kind: 'memory' | 'mcp' | 'agent'
  name: string
  scope: 'worktree' | 'home'
  source: string
  location: string
  /** Estimated always-loaded tokens, or null when unknown (such as MCP tool schemas). */
  tokens: number | null
  bytes: number | null
}

export interface SkillsSnapshot {
  worktrees: WorktreeSkills[]
  home: SkillRecord[]
  agents: AgentRecord[]
  /** Read-only context files (CLAUDE.md/AGENTS.md/GEMINI.md), MCP servers, and subagents. */
  contextAssets?: ContextAssetRecord[]
  /** Skill usage counts (rolling 30 days) by lowercased skill name. */
  usage?: Record<string, SkillUsageSummary>
  /** True once usage history or live tool calls have been observed. */
  usageTracked?: boolean
  truncated: boolean
  capped: boolean
  scannedAt: number
}

export interface WorkspaceRef {
  id: string
  kind: 'worktree' | 'folder'
  name: string
  path: string
  branch: string | null
  project?: string | null
}

declare module 'orca' {
  interface PluginRequests {
    'skills.snapshot': { output: SkillsSnapshot }
    /** Renames `SKILL.md`. Does not delete any file. */
    'skills.setLoaded': { input: SkillLoadChange; output: SkillsSnapshot }
    /** Non-destructively unloads multiple skills at once. Nothing is deleted. */
    'skills.setLoadedBatch': { input: { changes: SkillLoadChange[] }; output: SkillsSnapshot }
    /** Opens `SKILL.md` in the editor or, outside a checkout, in the system. */
    'skills.open': { input: SkillOpenRequest; output: { opened: true; external?: string } }
    /** Opens the skill's folder in the system file manager. */
    'skills.openFolder': { input: SkillOpenRequest; output: { opened: true } }
    /** Copies a home skill into the active worktree. The home copy stays. */
    'skills.copyToProject': { input: SkillCopyRequest; output: SkillsSnapshot }
    /** Copies the skill name to the system clipboard. */
    'skills.copyName': { input: { name: string }; output: { copied: true } }
  }
  interface PluginPanelEvents {
    'skills.updated': SkillsSnapshot
  }
}
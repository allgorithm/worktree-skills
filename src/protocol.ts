export interface SkillRecord {
  name: string
  description: string
  scope: 'worktree' | 'home'
  source: string
  location: string
  /** False when the file is named `SKILL.md.unloaded`. Content stays in the folder. */
  loaded: boolean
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

export interface SkillsSnapshot {
  worktrees: WorktreeSkills[]
  home: SkillRecord[]
  agents: AgentRecord[]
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
    /** Opens `SKILL.md` in the editor or, outside a checkout, in the system. */
    'skills.open': { input: SkillOpenRequest; output: { opened: true; external?: string } }
    /** Copies a home skill into the active worktree. The home copy stays. */
    'skills.copyToProject': { input: SkillCopyRequest; output: SkillsSnapshot }
    /** Copies the skill name to the system clipboard. */
    'skills.copyName': { input: { name: string }; output: { copied: true } }
  }
  interface PluginPanelEvents {
    'skills.updated': SkillsSnapshot
  }
}
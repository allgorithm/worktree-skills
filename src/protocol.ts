export interface SkillRecord {
  name: string
  description: string
  scope: 'worktree' | 'home'
  source: string
  location: string
  /** False, wenn die Datei `SKILL.md.unloaded` heißt. Der Inhalt bleibt im Ordner. */
  loaded: boolean
  /** Größe der Skill-Dateien im Ordner, ohne Ziele von Verknüpfungen. */
  bytes: number
  /** Echter Ordnerpfad. Dieselbe Datei in mehreren Checkouts teilt sich diesen Wert. */
  identity: string
}

export interface AgentRecord {
  terminalId: string | null
  title: string
  agent: string
  state: 'working' | 'blocked' | 'waiting' | 'done'
  stateStartedAt: number
  /** Arbeitsspeicher aller Prozesse dieses Agenten, sonst null. */
  memoryBytes: number | null
}

export interface SkillLoadChange {
  scope: 'worktree' | 'home'
  scopeId: string
  location: string
  loaded: boolean
}

export interface SkillOpenRequest extends SkillLoadChange {
  /** Echter Ordnerpfad, falls `location` nicht im Checkout liegt. */
  identity: string
}

export interface WorktreeSkills {
  id: string
  name: string
  kind: 'worktree' | 'folder'
  branch: string | null
  path: string
  /** Orca-Projektname, damit der Filter „Projekt“ Geschwister-Worktrees findet. */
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
    /** Benennt `SKILL.md` um. Löscht keine Datei. */
    'skills.setLoaded': { input: SkillLoadChange; output: SkillsSnapshot }
    /** Öffnet `SKILL.md` im Editor oder, außerhalb eines Checkouts, im System. */
    'skills.open': { input: SkillOpenRequest; output: { opened: true; external?: string } }
  }
  interface PluginPanelEvents {
    'skills.updated': SkillsSnapshot
  }
}

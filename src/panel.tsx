import {
  atom,
  Badge,
  Box,
  Button,
  Callout,
  Collapsible,
  EmptyState,
  Grid,
  Heading,
  host,
  Input,
  plugin,
  RadioGroup,
  read,
  RelativeTime,
  Row,
  set,
  Spinner,
  Stack,
  Switch,
  Text,
  update,
  type PanelContext,
  type Tone
} from 'orca'
import './protocol'
import type { AgentRecord, SkillRecord, SkillsSnapshot, WorktreeSkills } from './protocol'

const HOME_KEY = 'home'
type SkillScope = 'workspace' | 'project' | 'all'
const snapshot = atom<SkillsSnapshot | null>(null)
const status = atom<'loading' | 'ready' | 'error'>('loading')
const loadError = atom<string | null>(null)
const errorTitle = atom('Skills nicht gelesen')
const query = atom('')
const scope = atom<SkillScope>('workspace')
const unloadedOnly = atom(false)
const bySize = atom(true)
const expanded = atom<readonly string[]>([])
const openedSkills = atom<readonly string[]>([])
const pending = atom<string | null>(null)

function worktreeKey(id: string): string {
  return `wt:${id}`
}

function skillKey(scopeId: string, location: string): string {
  return `skill:${scopeId}:${location}`
}

function apply(next: SkillsSnapshot): void {
  set(snapshot, next)
  set(status, 'ready')
}

async function changeLoaded(scopeId: string, skill: SkillRecord, loaded: boolean): Promise<void> {
  const key = skillKey(scopeId, skill.location)
  set(pending, key)
  try {
    apply(await plugin.request('skills.setLoaded', { scope: skill.scope, scopeId, location: skill.location, loaded }))
    set(loadError, null)
  } catch (error) {
    set(errorTitle, 'Skill nicht geändert')
    set(loadError, error instanceof Error ? error.message : 'Der Skill wurde nicht geändert. Nichts wurde gelöscht.')
  } finally {
    set(pending, null)
  }
}

async function openSkill(scopeId: string, skill: SkillRecord): Promise<void> {
  const key = skillKey(scopeId, skill.location)
  set(pending, key)
  try {
    const opened = await plugin.request('skills.open', {
      scope: skill.scope,
      scopeId,
      location: skill.location,
      loaded: skill.loaded,
      identity: skill.identity
    })
    if (opened.external) await host.call('shell.openExternal', { url: opened.external })
    set(loadError, null)
  } catch (error) {
    set(errorTitle, 'Skill nicht geöffnet')
    set(loadError, error instanceof Error ? error.message : 'Die Skill-Datei wurde nicht geöffnet.')
  } finally {
    set(pending, null)
  }
}

async function reload(): Promise<void> {
  set(status, 'loading')
  try {
    apply(await plugin.request('skills.snapshot'))
    set(loadError, null)
  } catch (error) {
    set(status, 'error')
    set(errorTitle, 'Skills nicht gelesen')
    set(loadError, error instanceof Error ? error.message : 'Skills konnten nicht gelesen werden.')
  }
}

export function setup(ctx: PanelContext): void {
  ctx.subscriptions.push(
    plugin.on('skills.updated', (payload) => {
      apply(payload)
      set(loadError, null)
    })
  )
  void reload()
}

export default function Panel() {
  const data = read(snapshot)
  const phase = read(status)
  const message = read(loadError)
  const queryText = read(query).trim().toLocaleLowerCase('de')
  const scopeValue = read(scope)
  const onlyUnloaded = read(unloadedOnly)
  const sizeSort = read(bySize)
  const open = read(expanded)
  const busy = read(pending)
  const view = data ? filterSnapshot(data, queryText, scopeValue, onlyUnloaded) : null
  const projectCount = data ? countUniqueLoaded(data.worktrees.flatMap((worktree) => worktree.skills)) : 0
  const homeLoaded = data ? countLoaded(data.home) : 0
  const sources = data ? sourceTotals(data) : []
  const focused = data?.worktrees.find((worktree) => worktree.focused) ?? null
  const unreadable = data ? data.worktrees.filter((worktree) => worktree.error).length : 0

  return (
    <Stack gap="md">
      <Box background="accent" border="accent" radius="lg" padding="md" gap="sm">
        <Row justify="between" align="center">
          <Heading>Skills</Heading>
          <Button icon="refresh" variant="solid" tone="accent" size="sm" disabled={phase === 'loading'} onPress={() => void reload()}>
            Aktualisieren
          </Button>
        </Row>
        <Text size="sm">Projekt-Skills stehen unter ihrem Worktree. Benutzer-Skills gelten in jedem Checkout.</Text>
        {data ? (
          <Row gap="xs" align="center" wrap>
            <Badge tone="accent">Dashboard</Badge>
            <Text muted size="xs">
              Stand
            </Text>
            <RelativeTime at={data.scannedAt} muted />
          </Row>
        ) : null}
      </Box>
      {data ? (
        <Grid columns={2} gap="sm">
          {metric('accent', 'Worktrees', data.worktrees.length)}
          {metric('success', 'Im Checkout', projectCount)}
          {metric('warning', 'Überall', homeLoaded)}
          {unreadable > 0 ? metric('danger', 'Nicht lesbar', unreadable) : metric('neutral', 'Quellen', sources.length)}
        </Grid>
      ) : null}
      {focused ? (
        <Box background="success" border="success" radius="lg" padding="md" gap="xs">
          <Row justify="between" align="center">
            <Text weight="semibold">{focused.name}</Text>
            <Badge tone="success">Aktiv</Badge>
          </Row>
          <Text size="sm">{worktreeDescription(focused)}</Text>
        </Box>
      ) : null}
      {sources.length > 0 ? (
        <Box background="card" border radius="lg" padding="md" gap="sm">
          <Stack gap="none">
            <Text weight="semibold">Quellen</Text>
            <Text muted size="xs">
              Anteil am Speicher der geladenen Skills.
            </Text>
          </Stack>
          <Grid columns={2} gap="sm">
            {shareCircle('neutral', '100%', 'Gesamt', formatBytes(sources.reduce((sum, entry) => sum + entry.bytes, 0)))}
            {shareParts(sources).map((entry) =>
              shareCircle(entry.tone, percentText(entry.percent, entry.bytes), entry.source, `${formatBytes(entry.bytes)} · ${entry.count}`)
            )}
          </Grid>
        </Box>
      ) : null}
      <Box background="muted" border radius="lg" padding="md" gap="sm">
        <Text weight="semibold">Geladene Agenten</Text>
        {data && data.agents.length > 0 ? (
          <Stack gap="sm">
            {data.agents.map((agent) => agentRow(agent, data.agents))}
          </Stack>
        ) : (
          <Text muted size="sm">
            Im aktiven Worktree ist kein Agent geladen.
          </Text>
        )}
      </Box>
      <RadioGroup
        label="Bereich"
        labelHidden
        orientation="horizontal"
        value={scopeValue}
        options={[
          { value: 'workspace', label: 'Arbeitsbereich' },
          { value: 'project', label: 'Projekt' },
          { value: 'all', label: 'Alle' }
        ]}
        onChange={(value) => {
          if (value === 'workspace' || value === 'project' || value === 'all') set(scope, value)
        }}
      />
      <Row gap="md" wrap>
        <Switch label="Nur entladen" checked={onlyUnloaded} onChange={(checked) => set(unloadedOnly, checked)} />
        <Switch label="Nach Größe" checked={sizeSort} onChange={(checked) => set(bySize, checked)} />
      </Row>
      <Text muted size="xs">
        Geladen heißt verfügbar. Orca meldet nicht, welchen Skill ein Agent gerade ausführt.
      </Text>
      <Input
        label="Suchen"
        type="search"
        placeholder="Name oder Beschreibung"
        value={read(query)}
        onChange={(value) => set(query, value)}
      />
      {message ? (
        <Callout tone="danger" title={read(errorTitle)}>
          {message}
        </Callout>
      ) : null}
      {data?.truncated ? (
        <Callout tone="warning" title="Unvollständige Liste">
          Orca hat nicht alle Worktrees geliefert.
        </Callout>
      ) : null}
      {data?.capped ? (
        <Callout tone="warning" title="Gekürzt">
          Es werden nur die ersten Skills je Ordner angezeigt.
        </Callout>
      ) : null}
      {phase === 'loading' && !data ? <Spinner label="Skills werden gelesen" /> : null}
      {view && data && data.worktrees.length === 0 && !queryText ? (
        <Callout title="Keine Worktrees">Orca hat keinen Worktree gemeldet.</Callout>
      ) : null}
      {view && data && data.worktrees.length > 0 && view.worktrees.length === 0 && !queryText ? (
        <Callout title="Kein aktiver Arbeitsbereich">Kein Worktree ist eindeutig der aktuelle. Unter Projekt oder Alle siehst du die Checkouts.</Callout>
      ) : null}
      {view && view.worktrees.length === 0 && view.home.length === 0 ? (
        <EmptyState
          icon="search"
          title={onlyUnloaded && !queryText ? 'Keine entladenen Skills' : 'Keine Treffer'}
          description={onlyUnloaded && !queryText ? 'Jeder Skill ist geladen.' : 'Kein Skill passt zur Suche.'}
        />
      ) : null}
      {view && (view.worktrees.length > 0 || view.home.length > 0) ? (
        <Box background="muted" border radius="lg" padding="sm" gap="sm">
          <Stack gap="none">
            <Text weight="semibold">Geladene Skills</Text>
            <Text muted size="xs">
              Der Schalter benennt SKILL.md nur um. Es wird nichts gelöscht.
            </Text>
          </Stack>
          {view.worktrees.map((worktree) =>
            skillGroup(
              worktreeKey(worktree.id),
              worktree.name,
              worktreeDescription(worktree),
              worktree.id,
              worktree.skills,
              open,
              queryText !== '' || onlyUnloaded,
              sizeSort,
              data
            )
          )}
          {!queryText || view.home.length > 0
            ? skillGroup(HOME_KEY, 'In jedem Worktree', homeDescription(view.home), HOME_KEY, view.home, open, queryText !== '' || onlyUnloaded, sizeSort, data)
            : null}
        </Box>
      ) : null}
    </Stack>
  )
}

function skillGroup(
  key: string,
  title: string,
  description: string,
  scopeId: string,
  skills: readonly SkillRecord[],
  open: readonly string[],
  forceOpen: boolean,
  sizeSort: boolean,
  data: SkillsSnapshot | null
) {
  const shown = forceOpen || open.includes(key)
  return (
    <Collapsible
      title={title}
      description={description}
      open={shown}
      onChange={(next) => {
        update(expanded, (keys) => (next ? (keys.includes(key) ? keys : [...keys, key]) : keys.filter((entry) => entry !== key)))
      }}
    >
      {shown ? (
        <Stack gap="sm">{sortSkills(skills, sizeSort).map((skill) => skillRow(scopeId, skill, data ? copyCount(data, skill.identity) : 1))}</Stack>
      ) : null}
    </Collapsible>
  )
}

function skillRow(scopeId: string, skill: SkillRecord, copies: number) {
  const key = skillKey(scopeId, skill.location)
  const open = read(openedSkills).includes(key)
  const name = skill.loaded ? skill.name : `${skill.name} · entladen`
  const shared = copies > 1 ? `liegt in ${copies} Checkouts` : ''
  return (
    <Row key={key} align="start" gap="sm">
      <Box grow>
        <Collapsible
          title={name}
          description={[skill.source, skill.location, formatBytes(skill.bytes), shared].filter(Boolean).join(' · ')}
          open={open}
          onChange={(next) => {
            update(openedSkills, (keys) => (next ? (keys.includes(key) ? keys : [...keys, key]) : keys.filter((entry) => entry !== key)))
          }}
        >
          {open ? (
            <Stack gap="xs">
              <Text size="sm">{skill.description || 'Keine Beschreibung.'}</Text>
              <Button size="xs" variant="outline" tone="accent" disabled={read(pending) === key} onPress={() => void openSkill(scopeId, skill)}>
                Öffnen
              </Button>
            </Stack>
          ) : null}
        </Collapsible>
      </Box>
      <Button
        size="xs"
        variant="solid"
        tone={skill.loaded ? 'danger' : 'success'}
        disabled={read(pending) === key}
        tooltip={skill.loaded ? 'Benennt SKILL.md in SKILL.md.unloaded um. Nichts wird gelöscht.' : 'Benennt SKILL.md.unloaded wieder in SKILL.md um.'}
        onPress={() => void changeLoaded(scopeId, skill, !skill.loaded)}
      >
        {skill.loaded ? 'Entladen' : 'Laden'}
      </Button>
    </Row>
  )
}

function sortSkills(skills: readonly SkillRecord[], sizeSort: boolean): SkillRecord[] {
  return [...skills].sort((a, b) => {
    if (sizeSort && a.bytes !== b.bytes) return b.bytes - a.bytes
    return loadedFirst(a, b)
  })
}

function loadedFirst(a: SkillRecord, b: SkillRecord): number {
  if (a.loaded !== b.loaded) return a.loaded ? -1 : 1
  return a.name.localeCompare(b.name, 'de', { sensitivity: 'base' })
}

function copyCount(data: SkillsSnapshot, identity: string): number {
  const worktrees = data.worktrees.filter((worktree) => worktree.skills.some((skill) => skill.identity === identity)).length
  const home = data.home.some((skill) => skill.identity === identity) ? 1 : 0
  return worktrees + home
}

function countUniqueLoaded(skills: readonly SkillRecord[]): number {
  return new Set(skills.filter((skill) => skill.loaded).map((skill) => skill.identity)).size
}

function countLoaded(skills: readonly SkillRecord[]): number {
  return skills.filter((skill) => skill.loaded).length
}

function homeDescription(skills: readonly SkillRecord[]): string {
  const loaded = countLoaded(skills)
  const parked = skills.length - loaded
  if (loaded === 0 && parked === 0) return 'Keine Benutzer-Skills'
  return [loaded > 0 ? skillCount(loaded, 'Benutzer-Skill', 'Benutzer-Skills') : '', parked > 0 ? `${parked} entladen` : ''].filter(Boolean).join(' · ')
}

function metric(tone: Tone, label: string, value: number) {
  return (
    <Box background={tone} border={tone} radius="lg" padding="md" gap="xs">
      <Text size="xs" weight="semibold">
        {label}
      </Text>
      <Heading level={2}>{String(value)}</Heading>
    </Box>
  )
}

function sourceTotals(data: SkillsSnapshot): { source: string; count: number; bytes: number; tone: Tone }[] {
  const seen = new Set<string>()
  const counts = new Map<string, { count: number; bytes: number }>()
  const consider = (skill: SkillRecord) => {
    if (!skill.loaded || seen.has(skill.identity)) return
    seen.add(skill.identity)
    addSource(counts, skill)
  }
  for (const worktree of data.worktrees) {
    for (const skill of worktree.skills) consider(skill)
  }
  for (const skill of data.home) consider(skill)
  return [...counts.entries()]
    .map(([source, total]) => ({ source, count: total.count, bytes: total.bytes, tone: sourceTone(source) }))
    .sort((a, b) => b.bytes - a.bytes || b.count - a.count || a.source.localeCompare(b.source, 'de'))
}

function addSource(counts: Map<string, { count: number; bytes: number }>, skill: SkillRecord): void {
  if (!skill.loaded) return
  const current = counts.get(skill.source) ?? { count: 0, bytes: 0 }
  counts.set(skill.source, { count: current.count + 1, bytes: current.bytes + skill.bytes })
}

function sourceTone(source: string): Tone {
  if (source.startsWith('Cursor')) return 'success'
  if (source === 'Claude') return 'warning'
  if (source === 'Codex') return 'danger'
  if (source === 'Gemini') return 'accent'
  if (source === 'Qwen') return 'accent'
  if (source === 'Agent Skills') return 'accent'
  return 'neutral'
}

function shareParts(sources: readonly { source: string; count: number; bytes: number; tone: Tone }[]) {
  const weights = sources.map((entry) => (entry.bytes > 0 ? entry.bytes : entry.count))
  return percents(weights).map((percent, index) => ({ ...sources[index]!, percent }))
}

function percents(weights: readonly number[]): number[] {
  const total = weights.reduce((sum, value) => sum + value, 0)
  if (total <= 0) return weights.map(() => 0)
  const exact = weights.map((value) => (value / total) * 100)
  const floors = exact.map((value) => Math.floor(value))
  let leftover = 100 - floors.reduce((sum, value) => sum + value, 0)
  const order = exact
    .map((value, index) => ({ index, fraction: value - Math.floor(value) }))
    .sort((a, b) => b.fraction - a.fraction || a.index - b.index)
  for (const entry of order) {
    if (leftover <= 0) break
    floors[entry.index] = (floors[entry.index] ?? 0) + 1
    leftover -= 1
  }
  return floors
}

function percentText(percent: number, bytes: number): string {
  if (percent === 0 && bytes > 0) return '<1%'
  return `${percent}%`
}

function shareCircle(tone: Tone, percent: string, label: string, detail: string) {
  return (
    <Box key={label} direction="row" align="center" gap="sm" border radius="lg" padding="sm" background="card">
      <Box width={56} height={56} minWidth={56} minHeight={56} radius="full" background={tone} align="center" justify="center">
        <Box width={42} height={42} minWidth={42} minHeight={42} radius="full" background="card" align="center" justify="center">
          <Text size="xs" weight="semibold">
            {percent}
          </Text>
        </Box>
      </Box>
      <Stack gap="none">
        <Text weight="semibold">{label}</Text>
        <Text muted size="xs">
          {detail}
        </Text>
      </Stack>
    </Box>
  )
}

function agentRow(agent: AgentRecord, agents: readonly AgentRecord[]) {
  const shared = agents.filter((entry) => entry.agent === agent.agent).length > 1
  const memory = agent.memoryBytes === null ? 'nicht messbar' : shared ? `${formatBytes(agent.memoryBytes)} gemeinsam` : formatBytes(agent.memoryBytes)
  return (
    <Row key={agent.terminalId ?? agent.title} justify="between" align="center" gap="sm">
      <Stack gap="none">
        <Text weight="medium">{agent.title}</Text>
        <Text muted size="xs">
          {`${agent.agent} · ${agentState(agent.state)}`}
        </Text>
      </Stack>
      <Stack gap="none" align="end">
        <Text size="sm" weight="semibold">
          {memory}
        </Text>
        <RelativeTime at={agent.stateStartedAt} muted />
      </Stack>
    </Row>
  )
}

function agentState(state: AgentRecord['state']): string {
  if (state === 'working') return 'arbeitet'
  if (state === 'blocked') return 'blockiert'
  if (state === 'waiting') return 'wartet'
  return 'fertig'
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  const units = ['KB', 'MB', 'GB']
  let value = bytes / 1024
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  const rounded = value >= 10 ? Math.round(value) : Math.round(value * 10) / 10
  const text = Number.isInteger(rounded) ? String(rounded) : String(rounded).replace('.', ',')
  return `${text} ${units[unit]}`
}

function filterSnapshot(data: SkillsSnapshot, queryText: string, scopeValue: SkillScope, onlyUnloaded: boolean): SkillsSnapshot {
  const scoped = onlyUnloaded ? keepUnloaded(applyScope(data, scopeValue)) : applyScope(data, scopeValue)
  if (!queryText) return scoped
  return {
    ...scoped,
    worktrees: scoped.worktrees
      .map((worktree) => filterWorktree(worktree, queryText))
      .filter((worktree): worktree is WorktreeSkills => worktree !== null),
    home: scoped.home.filter((skill) => skillMatches(skill, queryText))
  }
}

function keepUnloaded(data: SkillsSnapshot): SkillsSnapshot {
  return {
    ...data,
    worktrees: data.worktrees
      .map((worktree) => ({ ...worktree, skills: worktree.skills.filter((skill) => !skill.loaded) }))
      .filter((worktree) => worktree.skills.length > 0),
    home: data.home.filter((skill) => !skill.loaded)
  }
}

function applyScope(data: SkillsSnapshot, scopeValue: SkillScope): SkillsSnapshot {
  if (scopeValue === 'all') return data
  const focused = data.worktrees.find((worktree) => worktree.focused) ?? null
  if (scopeValue === 'workspace' || !focused?.project) {
    return { ...data, worktrees: focused ? [focused] : [] }
  }
  return { ...data, worktrees: data.worktrees.filter((worktree) => worktree.project === focused.project) }
}

function filterWorktree(worktree: WorktreeSkills, queryText: string): WorktreeSkills | null {
  const meta = `${worktree.name} ${worktree.path} ${worktree.branch ?? ''}`.toLocaleLowerCase('de')
  if (meta.includes(queryText)) return worktree
  const skills = worktree.skills.filter((skill) => skillMatches(skill, queryText))
  if (skills.length === 0) return null
  return { ...worktree, skills }
}

function skillMatches(skill: SkillRecord, queryText: string): boolean {
  return `${skill.name}\n${skill.description}\n${skill.location}\n${skill.source}`.toLocaleLowerCase('de').includes(queryText)
}

function worktreeDescription(worktree: WorktreeSkills): string {
  const loaded = countLoaded(worktree.skills)
  const parked = worktree.skills.length - loaded
  const count = worktree.error ? 'Nicht lesbar' : loaded === 0 ? 'Keine Projekt-Skills' : skillCount(loaded, 'Projekt-Skill', 'Projekt-Skills')
  const place = worktree.kind === 'folder' ? 'Ordner' : (worktree.branch ?? 'ohne Branch')
  return [worktree.focused ? 'Aktiv' : '', count, parked > 0 ? `${parked} entladen` : '', place].filter(Boolean).join(' · ')
}

function skillCount(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`
}

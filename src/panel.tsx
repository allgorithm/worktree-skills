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
  Separator,
  set,
  Spinner,
  Stack,
  Switch,
  Text,
  update,
  type OrcaNode,
  type PanelContext,
  type Tone
} from 'orca'
import './protocol'
import type { AgentRecord, ContextAssetRecord, SkillLoadChange, SkillRecord, SkillsSnapshot, SkillUsageSummary, WorktreeSkills } from './protocol'

const HOME_KEY = 'home'
const PAGE_SIZE = 80
type SkillScope = 'workspace' | 'project' | 'all'
const snapshot = atom<SkillsSnapshot | null>(null)
const status = atom<'loading' | 'ready' | 'error'>('loading')
const loadError = atom<string | null>(null)
const errorTitle = atom('Could not read skills')
const query = atom('')
const scope = atom<SkillScope>('scope', 'workspace', { persist: 'plugin' })
const unloadedOnly = atom('unloadedOnly', false, { persist: 'plugin' })
const unusedOnly = atom('unusedOnly', false, { persist: 'plugin' })
const expanded = atom<readonly string[]>('expanded', [], { persist: 'plugin' })
const openedSkills = atom<readonly string[]>('openedSkills', [], { persist: 'plugin' })
const listLimits = atom<Record<string, number>>({})
const pending = atom<string | null>(null)
const copiedName = atom<string | null>(null)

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
    set(errorTitle, 'Skill not changed')
    set(loadError, error instanceof Error ? error.message : 'The skill was not changed. Nothing was deleted.')
  } finally {
    set(pending, null)
  }
}

async function unloadUnusedSkills(changes: readonly SkillLoadChange[]): Promise<void> {
  if (changes.length === 0) return
  set(pending, 'bulk:unload-unused')
  try {
    apply(await plugin.request('skills.setLoadedBatch', { changes: [...changes] }))
    set(loadError, null)
  } catch (error) {
    set(errorTitle, 'Skills not unloaded')
    set(loadError, error instanceof Error ? error.message : 'Unused skills could not be unloaded. Nothing was deleted.')
  } finally {
    set(pending, null)
  }
}

async function copyName(scopeId: string, skill: SkillRecord): Promise<void> {
  const key = skillKey(scopeId, skill.location)
  set(pending, key)
  try {
    await plugin.request('skills.copyName', { name: skill.name })
    set(copiedName, key)
    set(loadError, null)
    setTimeout(() => {
      try {
        if (read(copiedName) === key) set(copiedName, null)
      } catch {
        // The panel closed before the icon reset.
      }
    }, 1200)
  } catch (error) {
    set(errorTitle, 'Name not copied')
    set(loadError, error instanceof Error ? error.message : 'The skill name was not copied.')
  } finally {
    set(pending, null)
  }
}

async function copyToProject(skill: SkillRecord, workspaceId: string): Promise<void> {
  const key = skillKey(HOME_KEY, skill.location)
  set(pending, key)
  try {
    apply(await plugin.request('skills.copyToProject', { location: skill.location, identity: skill.identity, workspaceId }))
    set(loadError, null)
  } catch (error) {
    set(errorTitle, 'Skill not copied')
    set(loadError, error instanceof Error ? error.message : 'The skill was not copied. The home copy is unchanged.')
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
    set(errorTitle, 'Skill not opened')
    set(loadError, error instanceof Error ? error.message : 'The skill file could not be opened.')
  } finally {
    set(pending, null)
  }
}

async function openSkillFolder(scopeId: string, skill: SkillRecord): Promise<void> {
  const key = skillKey(scopeId, skill.location)
  set(pending, key)
  try {
    await plugin.request('skills.openFolder', {
      scope: skill.scope,
      scopeId,
      location: skill.location,
      loaded: skill.loaded,
      identity: skill.identity
    })
    set(loadError, null)
  } catch (error) {
    set(errorTitle, 'Folder not opened')
    set(loadError, error instanceof Error ? error.message : 'The skill folder could not be opened.')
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
    set(errorTitle, 'Could not read skills')
    set(loadError, error instanceof Error ? error.message : 'Could not read skills.')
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
  const queryText = read(query).trim().toLocaleLowerCase('en')
  const scopeValue = read(scope)
  const onlyUnloaded = read(unloadedOnly)
  const onlyUnused = Boolean(data?.usageTracked) && read(unusedOnly)
  const open = read(expanded)
  const view = data ? filterSnapshot(data, queryText, scopeValue, onlyUnloaded, onlyUnused) : null
  const counted = data ? filterSnapshot(data, '', scopeValue, onlyUnloaded, onlyUnused) : null
  const focused = data?.worktrees.find((worktree) => worktree.focused) ?? null
  const sources = counted ? sourceTotals(counted, !onlyUnloaded) : []
  const load = data ? sessionLoad(data) : null
  const revealed = queryText !== '' || onlyUnloaded || onlyUnused
  const current = focused && view ? view.worktrees.find((worktree) => worktree.id === focused.id) ?? null : null
  const others = view ? view.worktrees.filter((worktree) => worktree.id !== focused?.id && (worktree.skills.length > 0 || worktree.error)) : []
  const anySkill = view ? view.home.length > 0 || view.worktrees.some((worktree) => worktree.skills.length > 0) : false
  const showHome = view ? view.home.length > 0 || (!queryText && !onlyUnloaded && !onlyUnused) : false
  const showCurrent = current ? current.skills.length > 0 || Boolean(current.error) || (!queryText && !onlyUnloaded && !onlyUnused) : false
  const showEmpty = Boolean(view) && !anySkill && (queryText !== '' || onlyUnloaded || onlyUnused)

  return (
    <Stack gap="md">
      <Box background="card" border radius="lg" padding="md" gap="xs">
        <Row justify="between" align="center" gap="sm">
          <Stack gap="xs">
            <Row align="center" gap="xs" wrap>
              <Heading>{focused?.name ?? 'Skills'}</Heading>
              <Badge tone={focused ? 'success' : 'neutral'}>{headerSubtitle(data, phase, focused)}</Badge>
            </Row>
            <Text muted size="xs">
              Manage skill context load across this worktree and user roots.
            </Text>
          </Stack>
          <Box shrink={false}>
            <Button icon="refresh" variant="solid" tone="accent" size="sm" disabled={phase === 'loading'} onPress={() => void reload()}>
              Refresh
            </Button>
          </Box>
        </Row>
      </Box>
      {load ? dashboard(load, focused !== null) : null}
      {sources.length > 0 ? sourcesDashboard(sources, scopeValue, onlyUnloaded) : null}
      <Box background="card" border radius="lg" padding="sm" gap="sm">
        <Input label="Search" type="search" placeholder="Name, description, or source" value={read(query)} onChange={(value) => set(query, value)} />
        <Row justify="between" align="center" gap="sm" wrap>
          <RadioGroup
            label="Scope"
            labelHidden
            orientation="horizontal"
            value={scopeValue}
            options={[
              { value: 'workspace', label: 'Workspace' },
              { value: 'project', label: 'Project' },
              { value: 'all', label: 'All' }
            ]}
            onChange={(value) => {
              if (value === 'workspace' || value === 'project' || value === 'all') set(scope, value)
            }}
          />
          <Row gap="md" wrap>
            <Switch label="Unloaded only" checked={onlyUnloaded} onChange={(checked) => set(unloadedOnly, checked)} />
            {data?.usageTracked ? <Switch label="Unused only" checked={read(unusedOnly)} onChange={(checked) => set(unusedOnly, checked)} /> : null}
          </Row>
        </Row>
      </Box>
      {message ? (
        <Callout tone="danger" title={read(errorTitle)}>
          {message}
        </Callout>
      ) : null}
      {data?.truncated ? (
        <Callout tone="warning" title="Incomplete list">
          Orca did not return all worktrees.
        </Callout>
      ) : null}
      {data?.capped ? (
        <Callout tone="warning" title="Truncated">
          Only the first skills per folder are shown.
        </Callout>
      ) : null}
      {phase === 'loading' && !data ? <Spinner label="Reading skills" /> : null}
      {view && data && data.worktrees.length === 0 && !queryText ? (
        <Callout title="No worktrees">Orca reported no worktree.</Callout>
      ) : null}
      {view && data && data.worktrees.length > 0 && view.worktrees.length === 0 && !queryText ? (
        <Callout title="No active workspace">No worktree is clearly the current one. Switch to Project or All to see checkouts.</Callout>
      ) : null}
      {data ? (
        <Callout tone="neutral" icon="info" title="Non-destructive skill toggle">
          On keeps SKILL.md available to the next agent. Off renames it to SKILL.md.unloaded. Nothing is deleted. Usage counts come from tool calls and recent session logs.
        </Callout>
      ) : null}
      {showEmpty ? (
        <EmptyState
          icon="search"
          title={onlyUnloaded && !queryText ? 'No unloaded skills' : onlyUnused && !queryText ? 'No unused skills' : 'No matches'}
          description={onlyUnloaded && !queryText ? 'Every skill is loaded.' : onlyUnused && !queryText ? 'Every tracked skill was used in the last 30 days.' : 'No skill matches the search.'}
        />
      ) : null}
      {view && data && showHome
        ? fold(
            'everywhere',
            'Everywhere',
            everywhereMeaning(view.home),
            revealed || open.includes('everywhere'),
            view.home.length > 0 ? skillRows(HOME_KEY, view.home, data, focused?.id ?? null) : <Text muted size="sm">Nothing in the home directory.</Text>
          )
        : null}
      {view && data && showCurrent && current
        ? skillSection({
            title: 'This checkout',
            description: `${worktreeDescription(current)}. Skills saved in this checkout. They load only here.`,
            scopeId: current.id,
            skills: current.skills,
            note: current.error,
            data,
            workspaceId: focused?.id ?? null
          })
        : null}
      {view && data
        ? others.map((worktree) => {
            const key = worktreeKey(worktree.id)
            const shown = revealed || open.includes(key)
            return (
              <Box key={key} background="card" border radius="lg" padding="sm">
                <Collapsible
                  title={worktree.name}
                  description={worktreeDescription(worktree)}
                  open={shown}
                  onChange={(next) => {
                    update(expanded, (keys) => (next ? (keys.includes(key) ? keys : [...keys, key]) : keys.filter((entry) => entry !== key)))
                  }}
                >
                  {shown ? (
                    <Stack gap="sm">
                      {worktree.error ? <Text size="sm">{worktree.error}</Text> : null}
                      {sortSkills(worktree.skills).map((skill) => skillRow(worktree.id, skill, data, focused?.id ?? null))}
                    </Stack>
                  ) : null}
                </Collapsible>
              </Box>
            )
          })
        : null}
      {data ? (
        <Stack gap="sm">
          {fold('all-checkouts', 'All checkouts', allCheckoutsMeaning(data.worktrees.length), open.includes('all-checkouts'), checkoutList(data.worktrees))}
          {(data.contextAssets?.length ?? 0) > 0
            ? fold(
                'context-assets',
                'Context & MCP',
                contextAssetsMeaning(data.contextAssets ?? []),
                open.includes('context-assets'),
                contextAssetsList(data.contextAssets ?? [], load?.tokens ?? 0)
              )
            : null}
          {fold(AGENTS_KEY, agentTitle(data.agents.length), 'Agents running in the active worktree, with memory when it can be measured.', open.includes(AGENTS_KEY), agentList(data.agents))}
        </Stack>
      ) : null}
    </Stack>
  )
}

const AGENTS_KEY = 'agents'

function headerSubtitle(data: SkillsSnapshot | null, phase: 'loading' | 'ready' | 'error', focused: WorktreeSkills | null): string {
  if (!data) return phase === 'loading' ? 'Reading skills' : 'No skills yet'
  if (!focused) return 'No active worktree'
  return focused.kind === 'folder' ? 'Folder' : (focused.branch ?? 'no branch')
}

function dashboard(load: SessionLoad, focused: boolean) {
  const top = load.highest
  const bulkBusy = read(pending) === 'bulk:unload-unused'
  const totalContextTokens = load.tokens + load.extraTokens
  const usedTokens = Math.max(0, load.tokens - load.recoverableTokens)
  const efficiencyPercent = load.tokens > 0 ? Math.round((usedTokens / load.tokens) * 100) : 100
  const skillsContextShare = totalContextTokens > 0 ? Math.round((load.tokens / totalContextTokens) * 100) : load.skills > 0 ? 100 : 0
  const activeSkillPercent = load.totalSkills > 0 ? Math.round((load.skills / load.totalSkills) * 100) : 0
  const unusedTokenPercent = load.tokens > 0 ? Math.round((load.recoverableTokens / load.tokens) * 100) : 0
  const tokenCircleText = load.usageTracked && load.tokens > 0 ? `${efficiencyPercent}%` : `${skillsContextShare}%`
  const tokenCircleTone: Tone = load.usageTracked && load.recoverableTokens > 0 ? (efficiencyPercent < 50 ? 'warning' : 'accent') : 'accent'
  const tokenCircleSub =
    load.usageTracked && load.tokens > 0
      ? `${efficiencyPercent}% used (30d)`
      : load.extraTokens > 0
        ? `+~${formatTokens(load.extraTokens)} memory`
        : 'skills per session'

  return (
    <Box background="card" border radius="lg" padding="md" gap="sm">
      <Row justify="between" align="center" gap="sm">
        <Text weight="semibold">{focused ? 'This worktree' : 'Loaded skills'}</Text>
        <Row gap="xs" align="center" wrap>
          {load.mcpCount > 0 ? <Badge tone="neutral">{`${load.mcpCount} MCP`}</Badge> : null}
          <Badge tone={load.skills > 0 ? 'accent' : 'neutral'}>{`${load.skills} active`}</Badge>
        </Row>
      </Row>
      <Grid columns={2} gap="sm">
        <Box direction="row" align="center" gap="sm" background="muted" border={tokenCircleTone} radius="lg" padding="sm">
          <Box width={50} height={50} minWidth={50} minHeight={50} radius="full" background={tokenCircleTone} border={tokenCircleTone} align="center" justify="center">
            <Text size="xs" weight="semibold">
              {tokenCircleText}
            </Text>
          </Box>
          <Stack gap="none">
            <Heading level={2}>{`~${formatTokens(load.tokens)}`}</Heading>
            <Text muted size="xs">
              context tokens
            </Text>
            <Text muted size="xs">
              {tokenCircleSub}
            </Text>
          </Stack>
        </Box>
        <Box direction="row" align="center" gap="sm" background="muted" border="success" radius="lg" padding="sm">
          <Box width={50} height={50} minWidth={50} minHeight={50} radius="full" background="success" border="success" align="center" justify="center">
            <Text size="xs" weight="semibold">
              {`${activeSkillPercent}%`}
            </Text>
          </Box>
          <Stack gap="none">
            <Heading level={2}>{formatBytes(load.bytes)}</Heading>
            <Text muted size="xs">
              on disk
            </Text>
            <Text muted size="xs">
              {`${load.skills}/${load.totalSkills} loaded`}
            </Text>
          </Stack>
        </Box>
      </Grid>
      {load.usageTracked && load.unusedLoaded.length > 0 ? (
        <Box background="card" border="warning" radius="lg" padding="sm">
          <Row align="center" justify="between" gap="sm">
            <Box direction="row" align="center" gap="sm" grow minWidth={0}>
              <Box width={44} height={44} minWidth={44} minHeight={44} radius="full" background="warning" border="warning" align="center" justify="center">
                <Text size="xs" weight="semibold">
                  {load.tokens > 0 ? `${unusedTokenPercent}%` : String(load.unusedLoaded.length)}
                </Text>
              </Box>
              <Stack gap="none">
                <Text size="sm" weight="semibold">
                  {`~${formatTokens(load.recoverableTokens)} tokens recoverable`}
                </Text>
                <Text muted size="xs">
                  {`${load.unusedLoaded.length} unused active ${load.unusedLoaded.length === 1 ? 'skill' : 'skills'} (30d)`}
                </Text>
              </Stack>
            </Box>
            <Box shrink={false}>
              <Button size="xs" variant="solid" tone="warning" disabled={bulkBusy} onPress={() => void unloadUnusedSkills(load.unusedLoaded)}>
                Unload unused
              </Button>
            </Box>
          </Row>
        </Box>
      ) : null}
      <Text muted size="xs">
        {load.skills === 0
          ? 'No skill is on. Disk and tokens count loaded skills from Everywhere and this checkout.'
          : 'Loaded skills from Everywhere and this checkout. Tokens estimate the name and description, about 4 characters each. Manual skills add none.'}
      </Text>
      {top || load.extraTokens > 0 || load.mcpCount > 0 ? (
        <>
          <Separator />
          <Stack gap="xs">
            {top ? (
              <Text muted size="xs">
                {`Highest: ${top.name}, ~${formatTokens(top.tokens)} tokens.`}
              </Text>
            ) : null}
            {load.extraTokens > 0 || load.mcpCount > 0 ? (
              <Text muted size="xs">
                {[
                  load.extraTokens > 0 ? `Memory & agents: ~${formatTokens(load.extraTokens)} tokens` : '',
                  load.mcpCount > 0 ? `${load.mcpCount} MCP ${load.mcpCount === 1 ? 'server' : 'servers'} configured (names only)` : ''
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </Text>
            ) : null}
          </Stack>
        </>
      ) : null}
    </Box>
  )
}

function skillSection(input: {
  title: string
  description: string
  scopeId: string
  skills: readonly SkillRecord[]
  note?: string
  data: SkillsSnapshot
  workspaceId: string | null
}) {
  return (
    <Stack gap="sm">
      <Row justify="between" align="center" gap="sm">
        <Stack gap="none">
          <Text weight="semibold">{input.title}</Text>
          <Text muted size="xs">
            {input.description}
          </Text>
        </Stack>
        <Badge tone="neutral">{String(input.skills.length)}</Badge>
      </Row>
      {input.note ? <Text size="sm">{input.note}</Text> : null}
      {input.skills.length > 0 ? skillRows(input.scopeId, input.skills, input.data, input.workspaceId) : null}
    </Stack>
  )
}

function skillRows(scopeId: string, skills: readonly SkillRecord[], data: SkillsSnapshot, workspaceId: string | null) {
  const sorted = sortSkills(skills)
  const limit = read(listLimits)[scopeId] ?? PAGE_SIZE
  const visible = sorted.slice(0, limit)
  const remaining = sorted.length - visible.length
  return (
    <Stack gap="sm">
      {visible.map((skill) => skillRow(scopeId, skill, data, workspaceId))}
      {remaining > 0 ? (
        <Button
          size="xs"
          variant="outline"
          onPress={() => update(listLimits, (current) => ({ ...current, [scopeId]: limit + PAGE_SIZE }))}
        >
          {`Show ${Math.min(remaining, PAGE_SIZE)} more (${remaining} left)`}
        </Button>
      ) : null}
    </Stack>
  )
}

function skillRow(scopeId: string, skill: SkillRecord, data: SkillsSnapshot, workspaceId: string | null) {
  const key = skillKey(scopeId, skill.location)
  const open = read(openedSkills).includes(key)
  const copies = copyCount(data, skill.identity)
  const shared = copies > 1 ? `in ${copies} checkouts` : ''
  const usageText = skillUsageLabel(skill, data)
  const busy = read(pending) === key
  return (
    <Box key={key} background="card" border radius="lg" padding="sm" gap="xs">
      <Row align="start" justify="between" gap="sm">
        <Box grow minWidth={0}>
          <Collapsible
            title={skill.name}
            description={[skill.source, formatBytes(skill.bytes), tokenLabel(skill), usageText, shared].filter(Boolean).join(' · ')}
            open={open}
            onChange={(next) => {
              update(openedSkills, (keys) => (next ? (keys.includes(key) ? keys : [...keys, key]) : keys.filter((entry) => entry !== key)))
            }}
          >
            {open ? (
              <Stack gap="sm">
                <Separator />
                <Text size="sm">{skill.description || 'No description.'}</Text>
                <Box background="muted" radius="md" padding="sm" gap="xs">
                  <Text muted size="xs">
                    {tokenDetail(skill)}
                  </Text>
                  <Text muted size="xs">
                    {skill.location}
                  </Text>
                </Box>
                <Row gap="xs" wrap>
                  <Button size="xs" variant="outline" tone="accent" disabled={busy} onPress={() => void openSkill(scopeId, skill)}>
                    Open
                  </Button>
                  <Button size="xs" variant="outline" icon="folder" disabled={busy} onPress={() => void openSkillFolder(scopeId, skill)}>
                    Open folder
                  </Button>
                  <Button
                    size="xs"
                    variant="outline"
                    icon={read(copiedName) === key ? 'check' : 'copy'}
                    disabled={busy}
                    onPress={() => void copyName(scopeId, skill)}
                  >
                    {read(copiedName) === key ? 'Copied' : 'Copy name'}
                  </Button>
                  {skill.scope === 'home' ? (
                    <Button
                      size="xs"
                      variant="outline"
                      tone="accent"
                      icon="download"
                      disabled={busy || !workspaceId}
                      tooltip={workspaceId ? 'Copies this skill into the active worktree and loads it there. The home copy stays.' : 'No active worktree.'}
                      onPress={() => {
                        if (workspaceId) void copyToProject(skill, workspaceId)
                      }}
                    >
                      To project
                    </Button>
                  ) : null}
                </Row>
              </Stack>
            ) : null}
          </Collapsible>
        </Box>
        <Box shrink={false}>
          <Switch key={key} label={skill.loaded ? 'On' : 'Off'} checked={skill.loaded} disabled={busy} onChange={(checked) => void changeLoaded(scopeId, skill, checked)} />
        </Box>
      </Row>
    </Box>
  )
}

function sortSkills(skills: readonly SkillRecord[]): SkillRecord[] {
  return [...skills].sort((a, b) => {
    const byCost = contextCost(b) - contextCost(a)
    if (byCost !== 0) return byCost
    if (a.bytes !== b.bytes) return b.bytes - a.bytes
    return loadedFirst(a, b)
  })
}

function loadedFirst(a: SkillRecord, b: SkillRecord): number {
  if (a.loaded !== b.loaded) return a.loaded ? -1 : 1
  return a.name.localeCompare(b.name, 'en', { sensitivity: 'base' })
}

function copyCount(data: SkillsSnapshot, identity: string): number {
  const worktrees = data.worktrees.filter((worktree) => worktree.skills.some((skill) => skill.identity === identity)).length
  const home = data.home.some((skill) => skill.identity === identity) ? 1 : 0
  return worktrees + home
}

function countLoaded(skills: readonly SkillRecord[]): number {
  return skills.filter((skill) => skill.loaded).length
}

function homeDescription(skills: readonly SkillRecord[]): string {
  const loaded = countLoaded(skills)
  const parked = skills.length - loaded
  if (loaded === 0 && parked === 0) return 'No user skills'
  return [loaded > 0 ? skillCount(loaded, 'user skill', 'user skills') : '', parked > 0 ? `${parked} unloaded` : ''].filter(Boolean).join(' · ')
}

interface SourceTotal {
  source: string
  count: number
  totalCount: number
  bytes: number
  tokens: number
}

function sourceTotals(data: SkillsSnapshot, loadedOnly: boolean): SourceTotal[] {
  const seen = new Set<string>()
  const counts = new Map<string, { count: number; totalCount: number; bytes: number; tokens: number }>()
  const consider = (skill: SkillRecord) => {
    if (seen.has(skill.identity)) return
    seen.add(skill.identity)
    const current = counts.get(skill.source) ?? { count: 0, totalCount: 0, bytes: 0, tokens: 0 }
    const include = loadedOnly ? skill.loaded : true
    counts.set(skill.source, {
      count: current.count + (include ? 1 : 0),
      totalCount: current.totalCount + 1,
      bytes: current.bytes + (include ? skill.bytes : 0),
      tokens: current.tokens + (include ? contextCost(skill) : 0)
    })
  }
  for (const worktree of data.worktrees) {
    for (const skill of worktree.skills) consider(skill)
  }
  for (const skill of data.home) consider(skill)
  return [...counts.entries()]
    .map(([source, total]) => ({
      source,
      count: total.count,
      totalCount: total.totalCount,
      bytes: total.bytes,
      tokens: total.tokens
    }))
    .filter((entry) => entry.count > 0)
    .sort((a, b) => b.tokens - a.tokens || b.bytes - a.bytes || b.count - a.count || a.source.localeCompare(b.source, 'en'))
}

function fold(key: string, title: string, description: string | undefined, shown: boolean, body: OrcaNode) {
  return (
    <Box key={key} background="card" border radius="lg" padding="sm">
      <Collapsible
        title={title}
        description={description}
        open={shown}
        onChange={(next) => {
          update(expanded, (keys) => (next ? (keys.includes(key) ? keys : [...keys, key]) : keys.filter((entry) => entry !== key)))
        }}
      >
        {shown ? body : null}
      </Collapsible>
    </Box>
  )
}

function checkoutList(worktrees: readonly WorktreeSkills[]) {
  if (worktrees.length === 0) return <Text muted size="sm">Orca reported no worktree.</Text>
  return (
    <Stack gap="sm">
      {worktrees.map((worktree) => (
        <Row key={worktree.id} justify="between" align="center" gap="sm">
          <Text weight="medium">{worktree.name}</Text>
          <Text muted={!worktree.error} tone={worktree.error ? 'danger' : undefined} size="xs">
            {checkoutLine(worktree)}
          </Text>
        </Row>
      ))}
    </Stack>
  )
}

const SOURCE_TONES: readonly Tone[] = ['success', 'warning', 'accent', 'neutral']

function scopeLabel(scopeValue: SkillScope): string {
  if (scopeValue === 'project') return 'This project + Everywhere'
  if (scopeValue === 'all') return 'All checkouts + Everywhere'
  return 'This worktree + Everywhere'
}

function sourcesDashboard(sources: readonly SourceTotal[], scopeValue: SkillScope, onlyUnloaded: boolean) {
  const totalTokens = sources.reduce((sum, entry) => sum + entry.tokens, 0)
  const totalBytes = sources.reduce((sum, entry) => sum + entry.bytes, 0)
  const byTokens = !onlyUnloaded && totalTokens > 0
  const weights = sources.map((entry) => (byTokens ? entry.tokens : entry.bytes))
  const shares = percents(weights)
  return (
    <Box background="card" border radius="lg" padding="md" gap="sm">
      <Row justify="between" align="center" gap="sm" wrap>
        <Text weight="semibold">Sources</Text>
        <Row gap="xs" align="center" wrap>
          <Badge tone="neutral">{scopeLabel(scopeValue)}</Badge>
          <Badge tone="accent">{sources.length === 1 ? '1 source' : `${sources.length} sources`}</Badge>
        </Row>
      </Row>
      <Grid columns={2} gap="sm">
        {shareCircle(
          'accent',
          '100%',
          'Total',
          byTokens ? `~${formatTokens(totalTokens)} tok · ${formatBytes(totalBytes)}` : formatBytes(totalBytes)
        )}
        {sources.map((entry, index) => {
          const share = shares[index] ?? 0
          const weight = byTokens ? entry.tokens : entry.bytes
          const tone = SOURCE_TONES[index % SOURCE_TONES.length] ?? 'neutral'
          const countLabel = !onlyUnloaded && entry.totalCount > entry.count ? `${entry.count}/${entry.totalCount}` : String(entry.count)
          const detail = byTokens
            ? `~${formatTokens(entry.tokens)} tok · ${formatBytes(entry.bytes)} · ${countLabel}`
            : `${formatBytes(entry.bytes)} · ${countLabel}`
          return shareCircle(tone, percentText(share, weight), entry.source, detail)
        })}
      </Grid>
      <Text muted size="xs">
        {byTokens
          ? `Share of loaded context tokens and disk for ${scopeLabel(scopeValue)}.`
          : `Share of disk space for ${onlyUnloaded ? 'unloaded' : 'loaded'} skills in ${scopeLabel(scopeValue)}.`}
      </Text>
    </Box>
  )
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

function percentText(percent: number, weight: number): string {
  if (percent === 0 && weight > 0) return '<1%'
  return `${percent}%`
}

function shareCircle(tone: Tone, percent: string, label: string, detail: string) {
  return (
    <Box key={label} direction="row" align="center" gap="sm" border={tone} radius="lg" padding="sm" background="card">
      <Box width={52} height={52} minWidth={52} minHeight={52} radius="full" background={tone} border={tone} align="center" justify="center">
        <Text size="xs" weight="semibold">
          {percent}
        </Text>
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

function agentList(agents: readonly AgentRecord[]) {
  if (agents.length === 0) return <Text muted size="sm">No agent is running in the active worktree.</Text>
  return (
    <Stack gap="sm">
      {agents.map((agent) => agentRow(agent, agents))}
    </Stack>
  )
}

function everywhereMeaning(skills: readonly SkillRecord[]): string {
  return `${homeDescription(skills)}. Skills in the home directory. A new agent loads them in every checkout.`
}

function allCheckoutsMeaning(count: number): string {
  const label = count === 1 ? '1 worktree' : `${count} worktrees`
  return `${label}. Every checkout Orca knows, including ones outside the scope above.`
}

function contextAssetsMeaning(assets: readonly ContextAssetRecord[]): string {
  const memory = assets.filter((entry) => entry.kind === 'memory').length
  const agents = assets.filter((entry) => entry.kind === 'agent').length
  const mcp = assets.filter((entry) => entry.kind === 'mcp').length
  return [
    memory > 0 ? `${memory} memory ${memory === 1 ? 'file' : 'files'}` : '',
    agents > 0 ? `${agents} ${agents === 1 ? 'subagent' : 'subagents'}` : '',
    mcp > 0 ? `${mcp} MCP ${mcp === 1 ? 'server' : 'servers'}` : ''
  ]
    .filter(Boolean)
    .join(' · ')
}

function contextAssetsList(assets: readonly ContextAssetRecord[], skillTokens: number) {
  const memoryTokens = assets.filter((entry) => entry.kind === 'memory').reduce((sum, entry) => sum + (entry.tokens ?? 0), 0)
  const agentTokens = assets.filter((entry) => entry.kind === 'agent').reduce((sum, entry) => sum + (entry.tokens ?? 0), 0)
  const extraTokens = memoryTokens + agentTokens
  const totalTokens = skillTokens + extraTokens
  const share = totalTokens > 0 ? percents([skillTokens, extraTokens]) : [0, 0]

  return (
    <Stack gap="sm">
      {totalTokens > 0 && extraTokens > 0 ? (
        <Grid columns={2} gap="sm">
          {shareCircle('accent', percentText(share[0] ?? 0, skillTokens), 'Skills', `~${formatTokens(skillTokens)} tok`)}
          {shareCircle('warning', percentText(share[1] ?? 0, extraTokens), 'Memory & Agents', `~${formatTokens(extraTokens)} tok`)}
        </Grid>
      ) : null}
      <Text muted size="xs">
        Read-only visibility. MCP entries read server names only; no env values or secrets are ever read.
      </Text>
      <Stack gap="xs">
        {assets.map((entry) => (
          <Row key={`${entry.kind}:${entry.location}:${entry.name}`} justify="between" align="center" gap="sm">
            <Stack gap="none">
              <Row align="center" gap="xs" wrap>
                <Text size="sm" weight="medium">
                  {entry.name}
                </Text>
                <Badge tone={entry.kind === 'memory' ? 'warning' : entry.kind === 'agent' ? 'accent' : 'neutral'}>
                  {entry.kind === 'memory' ? 'Memory' : entry.kind === 'agent' ? 'Subagent' : 'MCP'}
                </Badge>
              </Row>
              <Text muted size="xs">
                {`${entry.source} · ${entry.location}`}
              </Text>
            </Stack>
            <Text muted size="xs">
              {entry.tokens !== null
                ? `~${formatTokens(entry.tokens)} tok${entry.bytes !== null ? ` · ${formatBytes(entry.bytes)}` : ''}`
                : 'tool schema'}
            </Text>
          </Row>
        ))}
      </Stack>
    </Stack>
  )
}

function agentTitle(count: number): string {
  if (count === 0) return 'No agent is running'
  return count === 1 ? '1 agent running' : `${count} agents running`
}

function checkoutLine(worktree: WorktreeSkills): string {
  return [worktree.focused ? 'Current' : '', worktreeDescription(worktree)].filter(Boolean).join(' · ')
}

interface SessionLoad {
  bytes: number
  tokens: number
  skills: number
  totalSkills: number
  highest: SkillRecord | null
  usageTracked: boolean
  recoverableTokens: number
  unusedLoaded: SkillLoadChange[]
  extraTokens: number
  mcpCount: number
}

function sessionLoad(data: SkillsSnapshot): SessionLoad {
  const focused = data.worktrees.find((worktree) => worktree.focused)
  const seenAll = new Set<string>()
  const seenLoaded = new Set<string>()
  let bytes = 0
  let tokens = 0
  let skills = 0
  let totalSkills = 0
  let highest: SkillRecord | null = null
  let recoverableTokens = 0
  const unusedLoaded: SkillLoadChange[] = []
  const tracked = Boolean(data.usageTracked)

  const candidates: { scopeId: string; skill: SkillRecord }[] = [
    ...(focused?.skills ?? []).map((skill) => ({ scopeId: focused?.id ?? HOME_KEY, skill })),
    ...data.home.map((skill) => ({ scopeId: HOME_KEY, skill }))
  ]

  for (const { scopeId, skill } of candidates) {
    if (!seenAll.has(skill.identity)) {
      seenAll.add(skill.identity)
      totalSkills += 1
    }
    if (!skill.loaded || seenLoaded.has(skill.identity)) continue
    seenLoaded.add(skill.identity)
    bytes += skill.bytes
    const cost = contextCost(skill)
    tokens += cost
    skills += 1
    if (cost > contextCost(highest)) highest = skill
    if (tracked && (skillUsage(skill, data)?.calls ?? 0) === 0) {
      recoverableTokens += cost
      unusedLoaded.push({ scope: skill.scope, scopeId, location: skill.location, loaded: false })
    }
  }

  const assets = data.contextAssets ?? []
  const extraTokens = assets.reduce((sum, entry) => sum + (entry.tokens ?? 0), 0)
  const mcpCount = assets.filter((entry) => entry.kind === 'mcp').length

  return {
    bytes,
    tokens,
    skills,
    totalSkills,
    highest,
    usageTracked: tracked,
    recoverableTokens,
    unusedLoaded,
    extraTokens,
    mcpCount
  }
}

function contextCost(skill: SkillRecord | null): number {
  if (!skill || !skill.loaded || skill.manual) return 0
  return skill.tokens
}

function tokenLabel(skill: SkillRecord): string {
  if (skill.manual) return 'manual'
  if (!skill.loaded) return '0 tokens'
  return `~${formatTokens(skill.tokens)} tokens`
}

function tokenDetail(skill: SkillRecord): string {
  const onCall = skill.contentTokens && skill.contentTokens > 0 ? ` ~${formatTokens(skill.contentTokens)} tokens when called.` : ''
  if (skill.manual) return `Manual: the model does not load this skill on its own, so it adds no context tokens.${onCall}`
  const estimate = `~${formatTokens(skill.tokens)} tokens`
  if (!skill.loaded) return `${estimate} of the name and description when this skill is on. It adds none while off.${onCall}`
  return `${estimate} of the name and description stay in every new session while this skill is on.${onCall}`
}

function skillUsage(skill: SkillRecord, data: SkillsSnapshot): SkillUsageSummary | null {
  if (!data.usageTracked) return null
  const key = skill.name.trim().toLowerCase()
  return data.usage?.[key] ?? null
}

function skillUsageLabel(skill: SkillRecord, data: SkillsSnapshot): string {
  if (!data.usageTracked) return ''
  const entry = skillUsage(skill, data)
  if (!entry || entry.calls === 0) return 'unused (30d)'
  return `${entry.calls}× (30d)`
}

function formatTokens(tokens: number): string {
  if (!Number.isFinite(tokens) || tokens <= 0) return '0'
  return Math.round(tokens).toLocaleString('en-US')
}

function agentRow(agent: AgentRecord, agents: readonly AgentRecord[]) {
  const shared = agents.filter((entry) => entry.agent === agent.agent).length > 1
  const memory = agent.memoryBytes === null ? 'not measurable' : shared ? `${formatBytes(agent.memoryBytes)} shared` : formatBytes(agent.memoryBytes)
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
  if (state === 'working') return 'working'
  if (state === 'blocked') return 'blocked'
  if (state === 'waiting') return 'waiting'
  return 'done'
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
  const text = Number.isInteger(rounded) ? String(rounded) : String(rounded)
  return `${text} ${units[unit]}`
}

function filterSnapshot(
  data: SkillsSnapshot,
  queryText: string,
  scopeValue: SkillScope,
  onlyUnloaded: boolean,
  onlyUnused: boolean
): SkillsSnapshot {
  let scoped = applyScope(data, scopeValue)
  if (onlyUnloaded) scoped = keepUnloaded(scoped)
  if (onlyUnused) scoped = keepUnused(scoped, data)
  if (!queryText) return scoped
  return {
    ...scoped,
    worktrees: scoped.worktrees
      .map((worktree) => filterWorktree(worktree, queryText))
      .filter((worktree): worktree is WorktreeSkills => worktree !== null),
    home: scoped.home.filter((skill) => skillMatches(skill, queryText))
  }
}

function keepUnused(data: SkillsSnapshot, root: SkillsSnapshot): SkillsSnapshot {
  const isUnused = (skill: SkillRecord) => (skillUsage(skill, root)?.calls ?? 0) === 0
  return {
    ...data,
    worktrees: data.worktrees
      .map((worktree) => ({ ...worktree, skills: worktree.skills.filter(isUnused) }))
      .filter((worktree) => worktree.skills.length > 0),
    home: data.home.filter(isUnused)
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
  const meta = `${worktree.name} ${worktree.path} ${worktree.branch ?? ''}`.toLocaleLowerCase('en')
  if (meta.includes(queryText)) return worktree
  const skills = worktree.skills.filter((skill) => skillMatches(skill, queryText))
  if (skills.length === 0) return null
  return { ...worktree, skills }
}

function skillMatches(skill: SkillRecord, queryText: string): boolean {
  return `${skill.name}\n${skill.description}\n${skill.location}\n${skill.source}`.toLocaleLowerCase('en').includes(queryText)
}

function worktreeDescription(worktree: WorktreeSkills): string {
  const loaded = countLoaded(worktree.skills)
  const parked = worktree.skills.length - loaded
  const count = worktree.error
    ? 'Unreadable'
    : loaded === 0 && parked === 0
      ? 'No project skills'
      : [loaded > 0 ? skillCount(loaded, 'project skill', 'project skills') : '', parked > 0 ? `${parked} unloaded` : ''].filter(Boolean).join(' · ')
  const place = worktree.kind === 'folder' ? 'Folder' : (worktree.branch ?? 'no branch')
  return [count, place].filter(Boolean).join(' · ')
}

function skillCount(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`
}

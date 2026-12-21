import { appendFile, mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { assert, test } from 'orca/testing'
import {
  emptyUsageStore,
  extractSkillFromToolCall,
  extractSkillsFromSessionLine,
  parseUsageStore,
  pruneUsageStore,
  recordSkillUse,
  scanRecentSessionUsage,
  summarizeUsage
} from './usage'

test('extracts skill calls from Skill tool and file reads', () => {
  assert.equal(extractSkillFromToolCall('Skill', { skill: 'my-plugin:Demo-Skill' }), 'demo-skill')
  assert.equal(extractSkillFromToolCall('read_file', { path: '/Users/me/.claude/skills/orca-cli/SKILL.md' }), 'orca-cli')
  assert.equal(extractSkillFromToolCall('Read', { file_path: '/repo/.agents/skills/review/SKILL.md.unloaded' }), 'review')
  assert.equal(extractSkillFromToolCall('Bash', { command: 'ls -la' }), null)
})

test('extracts skills and call IDs from Claude and Codex session lines without storing prompts', () => {
  const line = JSON.stringify({
    timestamp: '2026-12-20T10:00:00Z',
    type: 'assistant',
    message: {
      content: [
        { type: 'tool_use', id: 'toolu_01ABCDEF123456', name: 'Skill', input: { skill: 'worktree-helper' } },
        { type: 'tool_use', name: 'Read', input: { file_path: '/tmp/.codex/skills/sql-check/SKILL.md' } }
      ]
    }
  })
  const hits = extractSkillsFromSessionLine(line)
  assert.deepEqual(
    hits.map((h) => h.skill),
    ['worktree-helper', 'sql-check']
  )
  assert.equal(hits[0]?.callId, 'toolu_01ABCDEF123456')

  const slashLine = '<command-name>/custom-skill</command-name> <command-name>/model</command-name>'
  assert.deepEqual(
    extractSkillsFromSessionLine(slashLine).map((h) => h.skill),
    ['custom-skill']
  )
})

test('deduplicates calls by callId and prunes old days', () => {
  const now = Date.UTC(2026, 11, 21)
  const store = emptyUsageStore()
  assert.equal(recordSkillUse(store, 'Demo', now - 1000, 1, 'toolu_1234567890ab'), true)
  assert.equal(recordSkillUse(store, 'demo', now, 1, 'toolu_1234567890ab'), false)
  assert.equal(recordSkillUse(store, 'demo', now, 1, 'toolu_9999999999zz'), true)
  // Add an entry older than 30 days
  assert.equal(recordSkillUse(store, 'stale-skill', now - 45 * 86_400_000, 3), true)

  pruneUsageStore(store, now)
  const summary = summarizeUsage(store, now)
  assert.equal(summary.demo?.calls, 2)
  assert.equal(summary['stale-skill'], undefined)

  const parsed = parseUsageStore(JSON.parse(JSON.stringify(store)))
  assert.equal(summarizeUsage(parsed, now).demo?.calls, 2)
  assert.deepEqual(parseUsageStore({ v: 1 }), emptyUsageStore())
})

test('reads appended lines incrementally by byte offset without double-counting', async () => {
  const home = await mkdtemp(path.join(tmpdir(), 'worktree-skills-usage-'))
  try {
    const projectDir = path.join(home, '.claude', 'projects', 'demo-proj')
    await mkdir(projectDir, { recursive: true })
    const logFile = path.join(projectDir, 'sess-1.jsonl')
    const now = Date.now()
    const ts = new Date(now).toISOString()

    const line1 = JSON.stringify({
      timestamp: ts,
      message: { content: [{ type: 'tool_use', id: 'toolu_firstcall001', name: 'Skill', input: { skill: 'alpha' } }] }
    })
    await writeFile(logFile, `${line1}\n`)

    const store = emptyUsageStore()
    assert.equal(await scanRecentSessionUsage(home, store, now), true)
    assert.equal(summarizeUsage(store, now).alpha?.calls, 1)

    // Re-scan unchanged file: no changes
    assert.equal(await scanRecentSessionUsage(home, store, now), false)
    assert.equal(summarizeUsage(store, now).alpha?.calls, 1)

    // Append a new line to the growing session file
    const line2 = JSON.stringify({
      timestamp: ts,
      message: { content: [{ type: 'tool_use', id: 'toolu_secondcall02', name: 'Skill', input: { skill: 'alpha' } }] }
    })
    await appendFile(logFile, `${line2}\n`)

    assert.equal(await scanRecentSessionUsage(home, store, now), true)
    assert.equal(summarizeUsage(store, now).alpha?.calls, 2)
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

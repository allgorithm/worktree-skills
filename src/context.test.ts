import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { assert, test } from 'orca/testing'
import { collectContextAssets } from './context'

test('collects memory files, subagents, and MCP server names without secrets', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'worktree-skills-context-'))
  const worktree = path.join(root, 'wt')
  const home = path.join(root, 'home')
  try {
    await mkdir(path.join(worktree, '.claude', 'agents'), { recursive: true })
    await mkdir(path.join(home, '.codex'), { recursive: true })
    await mkdir(path.join(home, '.gemini'), { recursive: true })

    await writeFile(path.join(worktree, 'CLAUDE.md'), '# Project rules\nKeep changes focused.\n')
    await writeFile(
      path.join(worktree, '.mcp.json'),
      JSON.stringify({
        mcpServers: {
          postgres: { command: 'npx', env: { SECRET_TOKEN: 'super-secret-value' } }
        }
      })
    )
    await writeFile(
      path.join(worktree, '.claude', 'agents', 'reviewer.md'),
      '---\nname: reviewer\ndescription: Reviews pull requests carefully.\n---\nBody\n'
    )
    await writeFile(path.join(home, '.codex', 'config.toml'), '[mcp_servers.plane]\ncommand = "plane"\nenv = { API_KEY = "secret" }\n')
    await writeFile(path.join(home, '.gemini', 'settings.json'), JSON.stringify({ mcpServers: { gdrive: { token: 'secret' } } }))

    const assets = await collectContextAssets({ worktreePath: worktree, homeDir: home })
    const serialized = JSON.stringify(assets)

    // Must never contain any secret values
    assert.equal(serialized.includes('super-secret-value'), false)
    assert.equal(serialized.includes('API_KEY'), false)

    const memory = assets.find((entry) => entry.kind === 'memory' && entry.name === 'CLAUDE.md')
    assert.equal(Boolean(memory && (memory.tokens ?? 0) > 0), true)

    const agent = assets.find((entry) => entry.kind === 'agent' && entry.name === 'reviewer')
    assert.equal(Boolean(agent && (agent.tokens ?? 0) > 0), true)

    const mcpNames = assets.filter((entry) => entry.kind === 'mcp').map((entry) => entry.name)
    assert.deepEqual(mcpNames, ['gdrive', 'plane', 'postgres'])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

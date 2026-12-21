import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineCheck } from 'orca/testing'

const fixture = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../fixtures/sample-worktree')

export default defineCheck({
  beispiel: {
    capabilities: ['workspace:read', 'agent:read', 'storage:own'],
    results: {
      'workspace.list': {
        truncated: false,
        workspaces: [
          {
            id: 'sample',
            kind: 'worktree',
            name: 'Beispiel',
            path: fixture,
            branch: 'main',
            hostId: 'local'
          }
        ]
      },
      'workspace.readContext': { branch: 'main', displayName: 'Beispiel', terminals: [] }
    }
  }
})

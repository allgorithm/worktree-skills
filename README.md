# Worktree Skills

Sidebar panel for the skills in a worktree. It shows what is loaded, how much disk space each source uses, and which agents are running.

![Worktree Skills dashboard with metrics, the active worktree, and the SKILL.md to SKILL.md.unloaded toggle.](images/cover.jpg)

![Scattered skill folders with warnings on the left; an overview with share bars and a non-destructive toggle on the right.](images/vorher-nachher.jpg)

Version 0.1.2. Requires Orca 1.4.248 or newer.

Project skills live under the checkout (`.agents/skills`, `.cursor/skills`, `.claude/skills`, `.codex/skills`, `.gemini/skills`, `.qwen/skills`, and `skills`). Skills from the home directory, including `~/.qwen/skills`, appear under **In every worktree** because they apply in every checkout. Those home folders are gitignored at the checkout root, so a push of this plugin does not publish local skills. Test fixtures under `fixtures/` stay in git.

## Icons

Each skill row uses icon buttons. Hover shows the action.

| Icon | Action |
| --- | --- |
| Copy | Puts the skill name on the clipboard. The name is at most 200 characters. The clipboard write times out after 3 seconds and never shows the tool's own error text. |
| Download | Shown under **In every worktree**. Copies that skill into the active worktree. |
| Pause | Renames `SKILL.md` to `SKILL.md.unloaded`. Nothing is deleted. |
| Play | Renames `SKILL.md.unloaded` back to `SKILL.md`. |

A newly started agent sees a skill only when the file is named `SKILL.md`.

## Copy into the project

The download icon copies the skill folder into the active worktree and leaves the home copy in place.

| Home | Project |
| --- | --- |
| `~/.agents/skills/…` | `.agents/skills/…` |
| `~/.cursor/skills/…` | `.cursor/skills/…` |
| `~/.cursor/skills-cursor/…` | `.cursor/skills/…` |
| `~/.claude/skills/…` | `.claude/skills/…` |
| `~/.codex/skills/…` | `.codex/skills/…` |
| `~/.gemini/skills/…` and `~/.gemini/config/skills/…` | `.gemini/skills/…` |
| `~/.qwen/skills/…` | `.qwen/skills/…` |

The project copy is loaded as `SKILL.md`, even when the home file was `SKILL.md.unloaded`. The copy refuses paths outside those skill roots, symlink entries, more than 500 files, more than 64 MB, and a destination that already exists. A failed copy removes only the folder it just created.

## Sources

Each source has its own colour on the share cards: Agent Skills and Gemini use the accent colour, Project is orange, Cursor is green, and Cursor bundled is red.

## Capabilities

- `workspace:read` lists worktrees.
- `agent:read` reads agent status.
- `workspace:write` opens a skill file in Orca, renames it, and copies a home skill into the active worktree.

## Marketplace

The community catalog lists the newest `vX.Y.Z` tag. After this release is pushed, the listing usually follows within an hour. In Orca, refresh catalogs under Settings → Plugins. Status: [orca.dev/plugins/allgorithm/worktree-skills](https://orca.dev/plugins/allgorithm/worktree-skills).

## Another machine

Orca 1.4.248 or newer must be installed and plugins must be enabled. Install from the community catalog, or from a checkout of tag `v0.1.2`:

```sh
orca plugin install . --json
```

The first run prints the required capabilities and a fingerprint. Repeat the same command with `--approve` and that fingerprint. Then open the sidebar:

```sh
orca plugin open local.worktree-skills --panel worktree-skills
```

## Development

```sh
orca plugin validate .
orca plugin test .
orca plugin check .
npm exec --yes --package typescript -- tsc -p . --noEmit
orca plugin dev watch .
```

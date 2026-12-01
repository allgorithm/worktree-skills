# Worktree Skills

Sidebar panel for skills in a worktree. It shows what is loaded, how much disk space each source uses, and which agents are running.

![Worktree Skills dashboard with metrics, the active worktree, and the SKILL.md to SKILL.md.unloaded toggle.](images/cover.jpg)

![Scattered skill folders with warnings on the left; an overview with share bars and a non-destructive toggle on the right.](images/vorher-nachher.jpg)

Project skills live under the checkout (`.agents/skills`, `.cursor/skills`, `.claude/skills`, `.codex/skills`, `.gemini/skills`, `.qwen/skills`, and `skills`). Skills from your home directory, including `~/.qwen/skills`, appear under **In every worktree** because they apply in every checkout.

## Unload

The toggle renames `SKILL.md` to `SKILL.md.unloaded`. Nothing is deleted. **Load** restores the name. A newly started agent only sees the skill again when the file is named `SKILL.md`.

## Capabilities

- `workspace:read` lists worktrees.
- `agent:read` reads agent status.
- `workspace:write` opens the skill file in Orca and renames it.

Requires Orca 1.4.248 or newer.

## Another machine

Orca 1.4.248 or newer must be installed there and plugins must be enabled. Unpack the `worktree-skills-0.1.0.zip` archive, then in the unpacked folder:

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
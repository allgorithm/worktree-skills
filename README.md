# Worktree Skills

See which skills load into this [Orca](https://orca.dev) worktree, which ones were used in the last 30 days, and turn unused skills off without deleting files. Also lists memory files, subagents, and MCP server names, with estimated context tokens.

![Worktree Skills panel showing loaded context tokens, unused skills, recoverable tokens, and Unload unused.](images/cover.png)

![Worktree Skills dashboard with context tokens, 30-day usage, unused skills, sources, and the non-destructive toggle notice.](images/screenshot-overview.png)

**Version:** `0.2.1` (`v0.2.1`) · **Requires:** Orca `>= 1.4.248` · **License:** MIT

---

## Why Worktree Skills

Every active skill, memory file, and MCP server adds overhead to new agent sessions. Worktree Skills shows what this checkout actually loads, which skills were used in the last 30 days, and lets you park unused skills without deleting a file.

Worktree Skills combines **usage-aware analytics** with **non-destructive worktree management** in one sidebar panel:

- **Circle KPI Dashboard:** Shows loaded context tokens per session (with 30-day usage efficiency `%`), active skills and disk usage (`%` loaded), and configured MCP count at a glance.
- **Recoverable Context & One-Click Unload:** Highlights unused active skills over the last 30 days, calculates recoverable tokens (`%` + `~N tokens recoverable`), and lets you safely unload them in one click (`SKILL.md` → `SKILL.md.unloaded`).
- **Real 30-Day Usage Tracking (v2):** Counts live calls via `agent.tool.after` and incrementally imports recent Claude Code (`~/.claude/projects`) and Codex (`~/.codex/sessions`) session logs by byte offset with Call-ID deduplication.
- **Context & MCP Visibility (Read-Only):** Inspects `CLAUDE.md`, `AGENTS.md`, `GEMINI.md`, `.claude/agents/*.md`, and configured MCP server names (`.mcp.json`, `~/.claude.json`, `~/.codex/config.toml`, `~/.gemini/settings.json`) with a Skills vs. Memory & Agents token circle breakdown.
- **Sources Share-Circles:** Visualizes each skill source's percentage share of loaded context tokens (falling back to disk share when loaded tokens are zero).
- **Non-Destructive Controls:** Per-skill **On/Off** switch, **Open** in Orca editor, **Open folder** in the system file manager, **Copy name**, and **To project** (promote a home skill into the active worktree).
- **Scales Cleanly:** Persists panel filters and open sections (`persist: 'plugin'`) and paginates large lists (`80` rows per page) to stay well within Orca's render budget.

---

## Supported Skill Roots

Project skills live inside the active checkout; user skills in the home directory appear under **Everywhere** because agents load them in every checkout.

| Source | Home (`Everywhere`) | Project (`This checkout`) |
| --- | --- | --- |
| Agent Skills | `~/.agents/skills/…` | `.agents/skills/…` |
| Cursor | `~/.cursor/skills/…` and `~/.cursor/skills-cursor/…` | `.cursor/skills/…` |
| Claude | `~/.claude/skills/…` | `.claude/skills/…` |
| Codex | `~/.codex/skills/…` | `.codex/skills/…` |
| Gemini | `~/.gemini/skills/…` and `~/.gemini/config/skills/…` | `.gemini/skills/…` |
| Qwen | `~/.qwen/skills/…` | `.qwen/skills/…` |
| Project | — | `skills/…` |

All project-root skill folders and local MCP/agent runtime configs (`/.mcp.json`, `/.claude/settings.local.json`, `/.claude/agents/`, `/**/SKILL.md.unloaded`) are gitignored at the repository root so local setups are never published by accident. Test fixtures under `fixtures/` remain versioned.

---

## Panel Architecture

1. **Workspace Header:** Displays the active worktree name, branch/folder status badge, and a manual **Refresh** action.
2. **Enterprise Circle Dashboard:**
   - **Context Tokens Circle:** Always-loaded tokens (`~4` characters per token for `name: description`; `0` when `disable-model-invocation: true`) plus 30-day usage efficiency `%`.
   - **Active Skills & Disk Circle:** Percentage of loaded skills (`active/total`) and total disk footprint.
   - **Recoverable Context Banner:** Appears when tracked unused active skills exist, showing the exact recoverable token count and an **Unload unused** bulk action.
   - **Highest & Extra Context Summary:** Names the most expensive active skill and summarizes memory/subagent tokens and configured MCP servers.
3. **Sources Share-Circles Dashboard:** Placed directly below the workspace KPI card with an explicit scope badge (`This worktree + Everywhere`, `This project + Everywhere`, or `All checkouts + Everywhere`), displaying loaded token share, loaded disk bytes (matching the dashboard total), and `active/total` counts per source.
4. **Filter Toolbar:** Search by name, description, location, or source; scope selector (**Workspace**, **Project**, **All**); **Unloaded only** and **Unused only** switches.
5. **Non-Destructive Notice:** `Callout` confirming that **On** keeps `SKILL.md` available, **Off** renames it to `SKILL.md.unloaded`, nothing is deleted, and usage counts come from tool calls and recent session logs.
6. **Skill Cards:** Ordered by loaded context cost. Each card keeps its **On/Off** switch aligned on the right and expands to show description, always-loaded + on-call (`~N tokens when called`) estimates, path, and actions (**Open**, **Open folder**, **Copy name**, and **To project** for home skills).
7. **Collapsed Insights:** **All checkouts**, **Context & MCP** (with Skills vs. Memory & Agents Share-Circles), and **Running agents** (with resident memory when measurable).

---

## Copy Into the Project (`To project`)

**To project** copies a home skill folder into the active worktree while leaving the home copy untouched.

- The project copy is activated as `SKILL.md` even if the home copy was `SKILL.md.unloaded`.
- Guardrails refuse paths outside the supported skill roots, symlink entries, folders exceeding `500` files or `64 MB`, and existing destination paths.
- If a copy fails midway, only the newly created destination folder is rolled back.

---

## Privacy, Security & Capabilities

Worktree Skills runs locally as an Orca `trusted-worker` plugin with **zero network requests** and **zero telemetry**:

- **No secrets or prompts stored:** Usage tracking records only lowercased skill names, UTC day counters, short call IDs (`12` chars for deduplication), and file byte offsets in Orca's own plugin storage. Prompts, model answers, file contents, environment variables, and API tokens are never stored.
- **MCP inspection is name-only:** Only server names (`mcpServers` keys or `[mcp_servers.<name>]` headers) are read from MCP config files.
- **Validated paths only:** `skills.setLoaded`, `skills.setLoadedBatch`, `skills.open`, `skills.openFolder`, and `skills.copyToProject` validate every path against known scanned workspace and home roots.
- **Safe clipboard handling:** `Copy name` caps input at `200` characters, times out after `3` seconds, and never leaks subprocess error text into the panel.

### Declared Capabilities & Hooks

| Grant | Purpose |
| --- | --- |
| `workspace:read` | Lists worktrees and reads the focused workspace context. |
| `agent:read` | Reads running agent status and terminal metadata. |
| `workspace:write` | Opens skill files in Orca, renames `SKILL.md` ↔ `SKILL.md.unloaded`, and copies home skills into the active worktree. |
| `storage:own` | Stores compact rolling 30-day skill usage counters and byte offsets in the plugin's own storage. |
| `agent.tool.after` (hook) | Counts live `Skill` tool calls and `SKILL.md` reads with call-ID deduplication. |

---

## Installation

### Orca Community Catalog

The community catalog indexes the newest `vX.Y.Z` release tag (usually within an hour after pushing a release tag). In Orca, open **Settings → Plugins**, refresh catalogs, and install **Worktree Skills**.

Catalog status: [orca.dev/plugins/allgorithm/worktree-skills](https://orca.dev/plugins/allgorithm/worktree-skills)

### Local / CLI Install

Requires Orca `1.4.248` or newer with plugins enabled. From a checkout of tag `v0.2.1`:

```sh
orca plugin install . --json
```

The first command prints the capability summary and approval fingerprint. Re-run with `--approve <fingerprint>`, then open the sidebar panel:

```sh
orca plugin open local.worktree-skills --panel worktree-skills
```

For local development from this checkout:

```sh
orca plugin dev load . --json
```

---

## Development & Verification

```sh
orca plugin validate .
orca plugin test .
orca plugin check .
npm exec --yes --package typescript -- tsc -p . --noEmit
orca plugin dev watch .
```

# Changelog

All notable changes to **Worktree Skills** are documented in this file.

## [0.2.2] - 2026-12-25

### Changed
- Cover and screenshots use the Worktree Skills worktree-and-agent look again, plus the real Skills panel on a worktree background.

## [0.2.1] - 2026-12-25

### Changed
- Catalog description now states the worktree job: see loaded skills, 30-day usage, and turn unused skills off without deleting files.
- Cover and screenshots show the real Skills panel, with captions for overview, recoverable tokens, and sources.

## [0.2.0] - 2026-12-21

### Added
- **Enterprise Circle KPI Dashboard:** Two circle metric cards for loaded context tokens (with 30-day usage efficiency `%`) and active skills/disk load (`%` active), plus an MCP count badge.
- **Recoverable Context & Bulk Unload:** Warning circle banner calculating unused active skill tokens over the last 30 days with a one-click non-destructive **Unload unused** action (`skills.setLoadedBatch`).
- **30-Day Usage Tracking (v2):** Live `agent.tool.after` hook tracking plus incremental byte-offset scanning of recent Claude Code (`~/.claude/projects`) and Codex (`~/.codex/sessions`) session logs with Call-ID deduplication and rolling 30-day day-bucket pruning in `storage:own`.
- **Read-Only Context & MCP Section:** Scans `CLAUDE.md`, `AGENTS.md`, `GEMINI.md`, `.claude/agents/*.md`, and MCP server names (`.mcp.json`, `~/.claude.json`, `~/.codex/config.toml`, `~/.gemini/settings.json`) with Skills vs. Memory & Agents token Share-Circles and zero secret exposure.
- **Sources Share-Circles Dashboard:** Placed directly below the `This worktree` KPI card with an explicit scope badge (`This worktree + Everywhere`, `This project + Everywhere`, `All checkouts + Everywhere`), displaying loaded token share, consistent loaded disk totals, and `active/total` skill counts per source.
- **On-Call Token Cost & Open Folder:** Displays full `SKILL.md` on-call token estimates (`contentTokens`) and adds an **Open folder** button (`skills.openFolder`) in expanded skill cards.
- **Enterprise UI/UX & Scale:** Card-based layout fixing right-edge switch clipping, structured `Callout` notice for the non-destructive toggle, persistent panel state (`persist: 'plugin'`), and list pagination (`80` rows per page).

### Security & Tooling
- Hardened `.gitignore` to also exclude root-level `/.mcp.json`, `/.claude/settings.local.json`, `/.claude/agents/`, and `.tgz`/`.tar.gz` archives.
- Expanded `src/node.d.ts` so `tsc -p . --noEmit` passes cleanly with zero errors.
- Added unit tests for `src/context.ts`, `src/usage.ts`, and all new panel flows (`30/30` passing).

## [0.1.2] - 2026-12-05

- Added safe **To project** home-to-worktree copy with symlink, file-count, and size guards.
- Added clipboard **Copy name** with 3-second timeout and sanitized error handling.
- Refined source colors and panel clarity.

## [0.1.1] - 2026-12-01

- Switched user-facing copy and documentation to English for Orca community catalog listing.
- Hardened `.gitignore` to protect local skills and secrets.

## [0.1.0] - 2026-11-12

- Initial release with multi-worktree skill discovery, disk size tracking, running agent memory view, and non-destructive `SKILL.md` ↔ `SKILL.md.unloaded` toggle.

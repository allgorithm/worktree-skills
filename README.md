# Worktree-Skills

Seitenleiste für die Skills eines Worktrees. Sie zeigt, was geladen ist, wie viel Platz jede Quelle braucht und welche Agenten gerade laufen.

![Schalttafel Worktree-Skills mit Kennzahlen, aktivem Worktree und dem Schalter von SKILL.md zu SKILL.md.unloaded.](images/cover.jpg)

![Links verstreute Skill-Ordner mit Warnungen, rechts eine Übersicht mit Anteilen und dem Schalter, der nichts löscht.](images/vorher-nachher.jpg)

Projekt-Skills stehen unter dem Checkout (`.agents/skills`, `.cursor/skills`, `.claude/skills`, `.codex/skills`, `.gemini/skills`, `.qwen/skills` und `skills`). Skills aus dem Benutzerordner, auch `~/.qwen/skills`, stehen unter „In jedem Worktree“, weil sie in jedem Checkout zusätzlich gelten.

## Entladen

Der Schalter benennt `SKILL.md` in `SKILL.md.unloaded` um. Es wird nichts gelöscht. **Laden** stellt den Namen wieder her. Ein neu gestarteter Agent sieht den Skill erst wieder, wenn die Datei `SKILL.md` heißt.

## Zugriff

- `workspace:read` liest die Worktrees.
- `agent:read` liest den Status der Agenten.
- `workspace:write` öffnet die Skill-Datei in Orca und benennt sie um.

Orca ab 1.4.248.

## Anderer Rechner

Orca ab 1.4.248 muss dort laufen und Plugins müssen an sein. Das Archiv `worktree-skills-0.1.0.zip` entpacken, dann im entpackten Ordner:

```sh
orca plugin install . --json
```

Der erste Lauf nennt den Zugriff und einen Fingerabdruck. Denselben Befehl mit `--approve` und diesem Fingerabdruck wiederholen. Danach die Seitenleiste öffnen:

```sh
orca plugin open local.worktree-skills --panel worktree-skills
```

## Entwicklung

```sh
orca plugin validate .
orca plugin test .
orca plugin check .
npm exec --yes --package typescript -- tsc -p . --noEmit
orca plugin dev watch .
```

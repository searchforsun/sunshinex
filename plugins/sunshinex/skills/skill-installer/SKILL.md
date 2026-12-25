---
name: skill-installer
description: Install, import, or package skills into Sunshinex. Use when the user asks to add a skill, install a skill plugin, convert a folder or repository into a Sunshinex plugin, or fix where a skill is installed and how it is discovered.
version: 1.0.0
---

# Skill Installer

Install skills into the locations Sunshinex actually loads. Pick the layout from the source: one skill is a plain directory; multiple skills or a repository are normally installed as a plugin.

## Where skills are loaded from

Single skills (highest priority first, same-name entries are shadowed near-to-far):

- Project: `<project>/.sunshinex/skills/<id>/SKILL.md`, then compatibility roots `<project>/.agents/skills/`, `.claude/skills/`, `.codex/skills/`, `.cursor/skills/`
- Global: `~/.sunshinex/skills/<id>/SKILL.md` (or `SUNSHINEX_USER_SKILLS_DIR` override), then `~/.agents/skills/`, `~/.claude/skills/`, `~/.codex/skills/`, `~/.cursor/skills/`
- Learned: `<project data>/skills/<id>/SKILL.md`
- Plugins: `~/.sunshinex/plugins/<plugin-id>/plugin.json` with `skills` directories (typically `skills/<id>/SKILL.md`); each skill id is `<plugin-id>:<skill-id>`

Filename is `SKILL.md` (preferred) or `skill.md`. Directory/id must be lowercase kebab-case (`^[a-z0-9]+(-[a-z0-9]+)*$`). Each skill needs YAML frontmatter with `name`, `description`, and optional `version`; body is the full instructions loaded when the skill triggers.

## Installing one skill

1. Create `<skills-root>/<id>/SKILL.md` under the project root (`<project>/.sunshinex/skills`) for project-only skills, or under the global root (`~/.sunshinex/skills`) for skills shared across workspaces.
2. Put any helper files (references/scripts/assets) as sibling files under `<id>/`.
3. Keep `name` aligned with the directory id and make `description` state both what the skill does and when it should trigger.
4. Verify: `sunshinex skills list --scope=all` or `sunshinex skills list --scope=global --json`.

## Installing a plugin or repository

For a directory/repository containing multiple skills or a `plugin.json`, install it as a plugin:

```bash
sunshinex skills install <git-url | owner/repo | local-dir> [--as <plugin-id>] [--force]
```

- Source discovery looks for `skills/`, then project skill roots, then a flat root containing `<id>/SKILL.md`.
- Installed location is `~/.sunshinex/plugins/<plugin-id>/` (global). Existing target is skipped unless `--force` replaces it.
- With a `plugin.json`, the source is copied as-is; without one, Sunshinex creates a minimal manifest.
- Use plugin-prefixed ids such as `/my-plugin:my-skill` or `my-plugin:my-skill`.
- Remove with `sunshinex skills remove <plugin-id>`. The built-in `sunshinex` plugin id is reserved and cannot be installed over or removed.
- Validate a plugin package with `sunshinex plugins validate <plugin-dir>` and list it with `sunshinex plugins list`.

## Built-in skills

The built-in `sunshinex`, `browser-use`, and `computer-use` plugins are installed into `~/.sunshinex/plugins/<plugin-id>/` by the app installer or npm install; `sunshinex` is enabled by default (`sunshinex:*` ids). Do not place user skills in that managed directory; use `~/.sunshinex/skills/` or another plugin under `~/.sunshinex/plugins/<plugin-id>/`. Disable or re-enable built-ins in GUI settings or with `sunshinex plugins disable sunshinex --scope=global` / `enable`.

## Rules

- Install only what the user asked for; do not overwrite an existing skill or plugin without explicit permission or `--force`.
- Never edit `settings.json` directly to install skills; install files and let the loader discover them.
- Report the exact installed path(s), skill id(s), and that the skill is usable right away in the current conversation (no new session needed).

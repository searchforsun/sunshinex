---
name: prompt-strategy-creator
description: >-
  Customize a built-in prompt policy slot via append or replace overrides; use when tuning internal prompts.
version: 1.0.0
---

# Prompt Strategy Creator

Customize one of the seven internal prompt policy slots through `sunshinex prompts` — never write prompt override files by hand. Slots are fixed: `memory-extraction`, `memory-consolidation`, `learned-distill`, `compaction`, `init-guide`, `plan-doc`, `sunx-strategy`. Default scope is `global` (`prompts get|set|delete` default to global; `prompts list` defaults to `all`). Global overrides write `<user config dir>/prompts/<slot>.md` (default `~/.sunshinex/prompts/<slot>.md`); project overrides write `<root>/.sunshinex/prompts/<slot>.md`. A project override shadows the global override entirely (they do not merge). The override body language is the user's choice.

## 1. Collect (discover options, validate user ideas, recommend)

- Discover first (read-only, no confirmation needed):
  - `sunshinex prompts list --scope=global --json` — output is `{ok, entries, warnings?}`; each entry is `{id, titleEn, titleZh, timing, overrides: [{scope, path, mode}]}` for the seven slots in registry order. `--scope` accepts `all|global|project` (default `all`; project uses cwd or `--root <dir>`).
  - `sunshinex prompts get <slot> --scope=global --json` — output is `{ok, id, exists, path, content, mode}`. When `exists` is false, `content` is the built-in default body and `mode` is `append`; when true, `content` is the override file verbatim (including its leading frontmatter block) and `mode` is the effective mode from that frontmatter.
  - `sunshinex paths --json` — get `specDir` (where spec files are staged).
  - Remote workspace: run every discovery command with `exec host:'local'`.
- If the user already gave an idea (which behavior to tune and the new policy text), map it to a slot and text. Validate:
  - the slot must be exactly one of the seven ids; explain its timing: `memory-extraction`, `memory-consolidation`, `learned-distill`, `compaction`, `init-guide` are call-time; `plan-doc` is chain-tail; `sunx-strategy` is session-frozen;
  - `mode` is `append` (recommended: keeps built-in updates; the effective prompt is the built-in default plus a blank line plus your override) or `replace` (the override fully replaces the built-in text);
  - `prompts set` replaces the override file. If an override already exists, read it with `prompts get`, preserve existing user content, and compose the full resulting body instead of overwriting it silently; show how the text will be combined. If the content begins with `---` frontmatter, it is written verbatim and the file's frontmatter `mode` wins over the `mode` argument;
  - project scope requires a local project root (`--scope=project --root <abs local dir>`; defaults to cwd); in a remote workspace session use global scope.
  If an idea is invalid, explain why and offer valid alternatives; do not silently substitute another value.
- If the user gave no idea, present the seven slots with ids, titles, timings, and current override status, recommend `append` as the default mode, and ask what behavior to tune; offer examples of short, concrete rules. Do not invent new slots, model fields, or permission fields.

## 2. Confirm

Show the slot, scope, mode, existing override summary (or "no override — built-in default"), the exact new body or edit, how it combines with the built-in default or the existing override, and the target path, with source labels (user-specified / validated idea / recommended). Explain effect timing: call-time slots take effect on their next call; `plan-doc` is read at the next plan-mode task submission; `sunx-strategy` loads into new Sunx sessions (a running Sunx session gets a drift notice at the next task line). No restart is required. Wait for explicit confirmation before any write.

## 3. Execute

Choose one form (never combine them):
- Spec form: write `{content, mode?}` (`mode` is `append` or `replace`, default `append`) to `<specDir>/<file>.json` (get `specDir` from `sunshinex paths --json`; the file must be a direct `.json` child of `specDir`) and run:
  `sunshinex prompts set <slot> --scope=global --spec-file=<abs> --consume-spec --json`
- Plain-text form: write the body to a file and run:
  `sunshinex prompts set <slot> --scope=global --mode=append --content-file=<path> --json` (use `replace` when chosen; `--mode` defaults to `append` when omitted).
  `--spec-file` cannot be combined with `--mode` or `--content-file` (rejected with `INVALID_ARG`); `--consume-spec` deletes the spec after reading.
- Project scope: `sunshinex prompts set <slot> --scope=project --root=<abs local dir> --spec-file=<abs> --consume-spec --json` (or `--content-file` plus `--mode`).
- Content starting with `---` is written verbatim and its frontmatter `mode` controls append/replace; otherwise the CLI wraps the body in `---`/`mode: <mode>` frontmatter. The content must be non-empty; an override with an empty body is ignored and the built-in default applies.
- To remove an override and restore the built-in default: `sunshinex prompts delete <slot> --scope=<scope> [--root <dir>] --json` (a missing override returns `NOT_FOUND`, exit 1).
- Remote workspace: write the spec with `write host:'local'` to a daemon-host path under `specDir`, and run every `sunshinex` command with `exec host:'local'`; use global scope for remote workspaces.
- On `{ok:false}` read `code`/`error` and correct the arguments; never bypass the CLI by editing files directly.

## 4. Verify and hand over

Run `sunshinex prompts get <slot> --scope=<scope> --json` (add `--root` for project scope) and confirm `exists: true`, the effective `mode`, and that `content` matches the intended override; run `sunshinex prompts list --scope=<scope> --json` (add `--root <project-root>` for project scope) to confirm the override row. Report the slot, scope, path, mode, what changed, the effective timing for that slot, and how to change it (`prompts set` again, or `prompts delete <slot>` to restore the built-in default). Ask the user to accept or request changes.

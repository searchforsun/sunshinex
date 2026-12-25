---
name: external-agent-creator
description: >-
  Configure and probe an external coding agent via CLI; use when adding or editing one.
version: 1.0.0
---

# External Agent Creator

Configure an external coding-agent CLI through `sunshinex external-agents`. Entries are global only (no `--scope`, `--root`, or project-level file) and live in global `settings.json` — never edit `settings.json` by hand.

The schema has no first-class model, reasoning-effort, or session permission fields. If the user asks for those, map them to the external CLI's own documented flags or environment variables in `args`/`env` (for example `--model`, `--config`, or provider API key env vars), verify those flags really exist by running the CLI's `--help` via `exec` or asking the user, and never invent flags. `approval` only controls how ACP permission requests from the external agent are handled (`ask` routes to the session approval UI, `deny` always rejects, `allow` auto-allows); it is not the Sunshinex session permission mode and has no effect for CLI text/stream-json/codex-jsonl entries.

## 1. Collect (discover options, validate user ideas, recommend)

- Discover first (read-only, no confirmation needed):
  - `sunshinex external-agents list --json` — output is `{ok, entries, presets}`. `entries` are resolved entries (`id`, `name`, `description?`, `transport`, `command`, `args`, `dialect`, `approval`, `resumeArgs?`, `env?`, `loginHint?`, `probeArgs?`, `enabled`). `presets` lists the 7 presets as `{key, name, command}`: `codex`, `claude-code`, `opencode`, `dsh`, `antigravity`, `grok`, `glm`.
  - Remote workspace: run every discovery command with `exec host:'local'`.
- If the user already gave an idea, map it to `id` (required, matches `^[A-Za-z0-9][A-Za-z0-9_-]*$`, unique) and either a `preset` or a custom `command` (required without a preset), plus optional `name`, `description`, `args[]`, `env{}`, `dialect`, `approval`, `loginHint`, `probeArgs[]`. Validate:
  - the id is unique unless the user confirms updating the existing entry (`add`/`update` patch the existing entry with the provided fields);
  - `preset` is one of the 7 keys; a custom entry requires a non-empty `command`;
  - `dialect` is one of `text|claude-stream-json|codex-jsonl|acp` (a preset supplies its own dialect; custom defaults to `text`);
  - `approval` is one of `ask|deny|allow` (default `ask`);
  - `env` values support `$ENV:NAME` references (expanded from the environment when the external agent launches) and `~/` home paths; prefer `$ENV:NAME` for secrets. The CLI validates references at write time: if the variable is not defined in the CLI process environment the write is rejected with `INVALID`, so tell the user which variable to define and retry (or use a literal value only if the user explicitly chooses to); never echo raw secret values in the report;
  - CLI arguments go in `args`; placeholders `{prompt}` (argv) and `{promptFile}` (temporary brief file) are substituted, and with neither the prompt is sent on stdin; ACP entries do not use placeholders;
  - `probeArgs` defaults to `["--version"]` for installation probes.
  If an idea is invalid, explain why and offer valid alternatives; do not silently substitute another value.
- If the user gave no idea, present the 7 presets with the recommended default (the preset matching the user's tool, otherwise a custom `command`), `approval=ask`, preset dialect (custom: `text`), and `probeArgs` default `["--version"]`. Let the user choose or say "use defaults". A preset can be combined with explicit overrides for only the fields that need changing.

## 2. Confirm

Show the id, type (preset or custom), command, `args`, env keys (secret values masked), dialect, approval routing, login hint, and that a NEW session can dispatch it. Mention that dispatching this entry launches a local executable, so the user is trusting that command. Wait for explicit confirmation before any write.

## 3. Execute

- Preset form:
  `sunshinex external-agents add <id> --preset=<preset> --json`
- Custom form:
  `sunshinex external-agents add <id> --command=<cmd> [--name=<n>] [--description=<d>] [--arg=<a>]... [--env=K=V]... [--dialect=text|claude-stream-json|codex-jsonl|acp] [--approval=ask|deny|allow] [--login-hint=<h>] [--probe-arg=<a>]... --json`
- Spec form (preferred for structured args/env): write `{id, preset?, name?, description?, command?, args?, env?, dialect?, approval?, loginHint?, probeArgs?}` to `<specDir>/<file>.json` (get `specDir` from `sunshinex paths --json`; the file must be a direct `.json` child of `specDir`) and run:
  `sunshinex external-agents add <id> --spec-file=<abs> --consume-spec --json`
  Unknown fields are rejected with `SPEC_INVALID`; `--spec-file` is mutually exclusive with the resource flags.
- `add` and `update` both upsert: on an existing id only the provided fields are patched, and unset fields stay unchanged. Switching `preset` without an explicit `dialect` resets `dialect` to the new preset's dialect.
- New entries are enabled by default; use `sunshinex external-agents disable <id> --json` to turn one off (there is no `--enabled` flag on add).
- Remote workspace: write the spec with `write host:'local'` to a daemon-host path under `specDir`, and run every `sunshinex` command with `exec host:'local'`.
- On `{ok:false}` read `code`/`error` and correct the arguments; never bypass the CLI by editing `settings.json` directly. Write-time validation checks the whole `externalAgents` list, so an existing entry with an unresolved `$ENV:NAME` reference blocks later writes until the variable is defined or that entry is fixed.

## 4. Verify and hand over

Run `sunshinex external-agents test <id> --json` and `sunshinex external-agents list --json`. `test` prints `{ok: true, status, detail?, version?}` with `status` in `ok|not_installed|handshake_failed|error` and exits 0 for diagnostic results (exit 1 only for `NOT_FOUND` or usage errors). Report `status`, `detail`, and `version`; when `not_installed`, also report the entry's `loginHint` from `list --json` if present and how to install or log in. Confirm the entry appears in `list` with the expected fields and `enabled: true`. Report that a NEW session can dispatch it, and how to change it (`sunshinex external-agents update|enable|disable|remove <id> --json`). Ask the user to accept or request changes.

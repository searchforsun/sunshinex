---
name: mcp-creator
description: >-
  Add or update an MCP server via CLI, approve project entries, and probe; use when configuring MCP.
version: 1.0.0
---

# MCP Creator

Create or update an MCP server through `sunshinex mcp` — never edit `mcp.json` by hand for global entries. Default to `--scope=global`, but remember that `mcp add` defaults to project scope, so always pass `--scope=global` explicitly. Project scope writes `<root>/.sunshinex/mcp.json`, requires a local `--root` (remote `ssh://` roots are unsupported), and requires approval before its servers load.

## 1. Collect (discover options, validate user ideas, recommend)

- Discover first (read-only, no confirmation needed):
  - `sunshinex mcp list --json --redact` — bare JSON array of entries `{name, scope, shadowed, server, approval}` (always pass `--redact`: env/header values are masked as `***`; plain `--json` preserves raw values and may expose credentials). `--scope=global` filters to global entries; otherwise the view merges global and project entries (`--root <dir>` selects the project root, default cwd). `approval` is `none` for global entries and `pending` | `approved` | `denied` for project entries.
  - Remote workspace: run every discovery command with `exec host:'local'`.
- If the user already gave an idea, map it to `name` (required, non-empty, not `__proto__`), `transport` (`stdio` for command entries; `http` or `sse` for URL entries, with a URL entry defaulting to `http`), stdio `command` plus optional `args[]`, `env{}`, `disabledTools[]`, or http/sse `url` plus optional `headers{}`, `disabledTools[]`, and `enabled` (default true). Validate:
  - the name is unique unless the user confirms overwriting (`add` replaces the whole server entry);
  - stdio requires a non-empty `command`; http/sse requires a non-empty `url`; `transport=stdio` with only `url` or `transport=http|sse` without `url` is rejected;
  - `--arg` and `--env` are valid only with `--command`; `--transport` and `--header` are valid only with `--url`; `--disabled-tool` works with either form;
  - `--env` pairs must be `K=V` and `--header` pairs must be `K:V` (quote values containing spaces or shell metacharacters);
  - project scope needs approval after add and is not loaded until approved — explain this before writing.
  If an idea is invalid, explain why and offer valid alternatives; do not silently substitute another value.
- If the user gave no idea, recommend: global scope, `transport=stdio` with a concrete command and args (for example `npx -y <package>`) or `transport=http` with a concrete URL, `enabled=true`, and no headers/env unless the user provides them. Let the user choose or say "use defaults". MCP servers have no model, effort, or permission fields; do not invent them.

## 2. Confirm

Show the name, scope, transport, command or URL, args and env/header keys (secret values masked), disabled tools, approval requirement, target file (`~/.sunshinex/mcp.json` or `<root>/.sunshinex/mcp.json`), and that a NEW session is required. Mention that an MCP server runs a local command or connects to a remote URL and can expose tools, so the user is trusting that server. Wait for explicit confirmation before any write.

## 3. Execute

- Simple stdio form:
  `sunshinex mcp add <name> --command=<cmd> [--arg=<a>]... [--env=K=V]... [--disabled-tool=<tool>]... --scope=global --json`
- Simple http/sse form:
  `sunshinex mcp add <name> --url=<url> [--transport=http|sse] [--header="K: value"]... [--disabled-tool=<tool>]... --scope=global --json`
- Spec form (preferred for complex config or secret headers): write `{name, scope?, root?, server: {transport?, command?, args?, env?, url?, headers?, enabled?, disabledTools?}}` to `<specDir>/<file>.json` (get `specDir` from `sunshinex paths --json`; the file must be a direct `.json` child of `specDir`) and run:
  `sunshinex mcp add <name> --scope=global --spec-file=<abs> --consume-spec --json`
  Unknown top-level or `server` fields are rejected with `SPEC_INVALID`; `--spec-file` is mutually exclusive with the resource flags (only `--scope`, `--root`, `--json`, `--consume-spec` may accompany it).
- Remote workspace: write the spec with `write host:'local'` to a daemon-host path under `specDir`, and run every `sunshinex` command with `exec host:'local'`. Prefer the spec file over command-line flags for secrets.
- Project scope: after add, only after explicit user confirmation of approval, run `sunshinex mcp approve <name> --scope=project --root <root> --json`. `approve` and `deny` are project-level operations only (`--scope=global` is rejected); `deny` records a refusal. Global entries need no approval.
- On `{ok:false}` read `code`/`error` and correct the arguments; never bypass the CLI by editing `mcp.json` directly.

## 4. Verify and hand over

Run `sunshinex mcp test <name> --json` (add `--scope=project --root <root>` for a project entry, or `--scope=global` to force a global entry). In `--json` mode the probe result is `{ok: true, tools: [...], note?}` or `{ok: false, error}`, and the exit code stays 0 even when the probe fails, so check `ok` in the JSON. Run `sunshinex mcp list --json --redact` (add `--root <root>` for a project entry) and check the approval state for project entries. Report the probe result and tool names, approval state, scope, that a NEW session is required, and how to change it (`sunshinex mcp enable|disable|remove <name> --scope=<scope> [--root <root>] --json`; for a project entry, `sunshinex mcp approve|deny <name> --scope=project --root <root> --json`). If the probe fails, report the error and suggest fixes instead of claiming success. Ask the user to accept or request changes.

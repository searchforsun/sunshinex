---
name: voice-creator
description: >-
  Configure and probe a speech-to-text voice model via CLI and manage voiceInput; use for voice input setup.
version: 1.0.0
---

# Voice Creator

Configure a speech-to-text endpoint (`settings.json` `voiceModels` array) through `sunshinex voice-models` — never edit `settings.json` by hand. Default to `--scope=global`; the CLI defaults `--scope` to `global`, and a project-level `voiceModels` key shadows the global list entirely (even an empty array), so always pass `--scope=global` explicitly and warn before choosing project scope. The master switch is the semantic settings key `voiceInput` (`on`/`off`, default `off`); voice input becomes available only when `voiceInput=on` and at least one enabled voice model entry exists. Never echo the API key.

## 1. Collect (discover options, validate user ideas, recommend)

- Discover first (read-only, no confirmation needed):
  - `sunshinex voice-models list --scope=global --json` — output is `{ok, entries, warnings}`; entries contain `name`, `baseUrl`, `model`, `mode` (`stream`|`batch`), `enabled`, `apiKeyPresent`, and optional `params`. The stored key is not echoed (only `apiKeyPresent`). Use it to detect name conflicts and inspect existing entries.
  - `sunshinex settings get voiceInput` — prints `voiceInput=<on|off> (source: env|project|global|default[, env override])`; read the current master switch (a project at cwd or an exported env variable can override the global value).
  - `sunshinex paths --json` — get `specDir` (where spec files are staged).
  - Remote workspace: run every discovery command with `exec host:'local'`.
- If the user already gave an idea (name, base URL, model, mode, key, params, enable state), map it to fields and validate:
  - `name` must be non-empty and unique unless the user confirms overwriting the existing entry (`add` upserts; on an existing name it patches provided fields; `update` does the same).
  - `baseUrl` and `model` must be non-empty (both required for a new entry).
  - `mode` is `stream` (default; OpenAI Realtime standard protocol) or `batch` (OpenAI-compatible `/audio/transcriptions`); the endpoint must support the chosen protocol shape, and stream vs batch are not interchangeable.
  - `apiKey` is optional (trimmed, max 2000 chars; an empty string clears it on update).
  - `params` must be an object and must not use protocol reserved keys `model`, `messages`, `tools`, `tool_choice`, `stream`, `stream_options` or the form field `file`; values must be JSON-compatible (finite numbers, max nesting 8).
  - `enabled` is a boolean (default on). The flag form has only `--enabled` (no `--disabled`): set `enabled: false` in the spec, or run `voice-models disable <name>` after creation.
  If an idea is invalid, explain why and offer valid alternatives; do not silently substitute another value.
- If the user gave no idea, present the fields once with recommended defaults and let the user choose, adjust, or say "use defaults": global scope, `mode=stream`, enable only after a successful probe (write `enabled: false` in the spec, then enable), key and params unset unless the user provides them. Ask for missing required values (`name`, `baseUrl`, `model`). Voice models have no model/effort/permission fields beyond the endpoint config; do not invent endpoint or model names.
- Explain that `voice-models test` runs a compatibility probe (stream: WebSocket handshake with a standard `session.update` expecting `session.updated`; batch: uploads a tiny silent WAV to `/audio/transcriptions` and requires 2xx). The probe result is diagnostic only and does not change runtime protocol behavior.

## 2. Confirm

Show a table of resolved fields with source labels (user-specified / validated idea / recommended): name, base URL, model, mode, key masked, params, scope, enable state, and whether the `voiceInput` master switch will be turned on; include the project-scope shadowing warning when project scope is chosen. Wait for explicit confirmation before any write.

## 3. Execute

- Simple form:
  `sunshinex voice-models add <name> --base-url=<url> --model=<model> [--mode=stream|batch] [--api-key=<key>] [--params-file=<path>] --scope=global --json`
  Optional `--enabled`; `--params-file` is a JSON object file resolved on the CLI host.
- Spec form (preferred for secrets or disabled-first entries): write `{name, baseUrl, model, mode?, apiKey?, params?, enabled?, scope?, root?}` to `<specDir>/<file>.json` (get `specDir` from `sunshinex paths --json`; direct `.json` child) and run:
  `sunshinex voice-models add <name> --scope=global --spec-file=<abs> --consume-spec --json`
  Unknown spec keys are rejected (`SPEC_INVALID`); `--spec-file` is mutually exclusive with the resource flags (`--base-url`, `--model`, `--mode`, `--api-key`, `--params-file`, `--enabled`); a positional name must match spec `name` when both are present. `--consume-spec` deletes the spec after reading.
- Recommended probe-then-enable flow: write `enabled: false` in the spec (or run `sunshinex voice-models disable <name> --scope=global --json` right after adding), run the probe in Step 4, and run `sunshinex voice-models enable <name> --scope=global --json` only after the probe passes. On failure, keep it disabled or run `sunshinex voice-models remove <name> --scope=global --json`.
- Incremental edit: `sunshinex voice-models update <name> [--base-url=...] [--model=...] [--mode=stream|batch] [--api-key=...] [--params-file=...] [--enabled] --scope=global --json` (or `--spec-file`).
- Master switch, only after explicit confirmation: `sunshinex settings set voiceInput on --scope=global` (use `off` to disable; the settings CLI defaults to project scope, so pass `--scope=global`). `voiceInput` is the string `on`/`off`; setting it to `on` has effect only with an enabled voice model.
- Remote workspace: write the spec with `write host:'local'` to a daemon-host path under `specDir`, and run every `sunshinex` command with `exec host:'local'`.
- On `{ok:false}` read `code`/`error` and correct the arguments; never bypass the CLI by editing files directly.

## 4. Verify and hand over

Run `sunshinex voice-models test <name> --scope=global --json` — output is `{ok:true}` or `{ok:false, error}`; a probe failure is diagnostic and exits 0, while an unknown name returns an error envelope and exit 1. If the probe fails, report the error and do not claim the entry works; keep it disabled or remove it. Run `sunshinex voice-models list --scope=global --json` and confirm the entry and `enabled` state, then `sunshinex settings get voiceInput` to confirm the master switch; enable only when the probe passed. Report the name, scope, endpoint, model, mode, key presence (never the value), params, probe result, `voiceInput` state, and that voice models are loaded per request while the daemon reloads settings on file change (no restart needed). Ask the user to accept or request changes.

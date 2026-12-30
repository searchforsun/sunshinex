---
name: voice-creator
description: >-
  Guide the user through adding or updating a speech-to-text voice model, probing compatibility, and turning the voice input switch on or off safely.
version: 1.1.0
---

# Voice Creator

Add or update a speech-to-text voice model, then optionally turn on the Voice input switch. Work through the CLI silently; the user only sees plain-language choices and results.

## How to present this to the user

- Reply in the user's language. Before your first message, fetch the UI labels with `sunshinex i18n --json --keys=voice.title.models,voice.action.addModel,common.field.name,provider.field.baseUrl,provider.field.modelId,voice.field.streamModel,voice.field.batchModel,provider.field.apiKey,common.field.mode,voice.mode.stream,voice.mode.batch,voice.hint.mode,common.action.enable,common.status.disabled,voice.status.inUse,settings.nav.voice,voice.field.switch,common.action.testConnection,provider.tip.keyConfigured,provider.tip.keyMissing,agent.scope.global,agent.scope.project` (run it with `exec host:'local'` in a remote workspace session). Use `terms["<key>"]` for every field, option, and button you name; fall back to English only when a key is missing. Never translate UI labels yourself.
- Use display names for voice models and providers. Internal ids, slugs, file paths, file names, CLI commands/flags, raw JSON, field names and error codes stay private. Show an id only when the user supplied it or explicitly asks for it.
- Never echo an API key. Show only whether a key is configured.
- Never paste command output, raw errors, source labels, or storage paths. If a command fails, correct it internally or explain the problem and the next step in plain language.
- When you present choices or a confirmation as a table, use four columns: `Item | Description | Recommended default | Alternatives`. Description gives a one-sentence plain-language explanation for every row and never stays blank (use the localized UI explanation when one exists); Alternatives lists the real choices, and when the list is long you may summarize or omit the extra values.
- When editing an existing item, show its current content first: for a text field show the current text verbatim, for structured settings show the current values. Then give your recommended change with a one-line reason. If the user supplies their own wording or values, explain what it will affect and what stays unchanged; call out conflicts when they matter.
- When asking the user to choose with ask_question, pick the right mode: set multiple: true when more than one choice can be selected (for example policies, members, tools or fields to edit); use single-select only when exactly one choice is valid; set allowCustom: true when free-form input is allowed.

## 1. Collect requirements and options

- Discover first (internal, read-only, no confirmation needed):
  - `sunshinex voice-models list --scope=global --json` - existing voice models (name, endpoint, model name, mode, enabled state, whether a key is configured). Never read back or echo key values.
  - `sunshinex settings get voiceInput` - current state of the master switch (on or off). Remember that a project or environment override can change the effective value.
  - `sunshinex paths --json` - locate where temporary spec files are staged.
  - Remote workspace: run every discovery command with `exec host:'local'`.
- If the user already described what they want (name, base URL, model name, streaming or batch, key, extra parameters, enabled, master switch), map it to those options and validate:
  - A voice model needs a display Name, a Base URL and a model name. An API key is optional when the endpoint needs none.
  - Mode is either Streaming or Batch. Streaming transcribes while the user speaks; Batch transcribes a finished recording as a whole. Use the localized hint `terms["voice.hint.mode"]` when explaining the difference; the endpoint must support the chosen mode.
  - Optional advanced parameters are for users who have a specific JSON object to send; do not invent endpoint or model names.
  - Enable is a simple switch; the default recommendation is to test first and enable only after the probe passes.
  - The Voice input master switch is separate from the model: voice input only works when the switch is on and at least one enabled voice model exists. Ask separately whether the user wants the switch turned on.
  - If an idea is invalid (empty name/endpoint/model, unknown mode, invalid parameters), explain the conflict plainly and offer valid alternatives; never silently substitute.
- If the user gave no idea, present the fields once with recommended defaults and let the user choose, adjust, or accept the recommendations: Global scope, Streaming mode unless the endpoint is batch-only, test first then enable, key and extra parameters left unset unless provided. Ask only for the missing essentials (Name, Base URL, model name).
- If the user refers to an existing voice model, find it by display name and ask whether to update it.

## Modifying an existing voice model

- By default create a new item. Only enter this modification flow when the user explicitly asks to modify an existing item (or confirms updating an existing entry after a name collision); never silently overwrite an existing entry.

- To edit, find the voice model by name in `sunshinex voice-models list --scope=global --json`.
- Editable: Base URL, model name, Mode, API key, More parameters, Enable.
- Fixed: the entry name (remove and re-add to rename); scope cannot be moved in place.
- Underlying support: `sunshinex voice-models update <name>` patches fields; enable/disable/remove/test are supported.
- Flow: show current settings with key status hidden; explain recommended change; confirm before/after; apply; re-test; report the result.

## 2. Confirm before creating

Show one short confirmation list using the localized labels: Name, Base URL, model name, Mode (Streaming or Batch), API key status (Key configured / No key configured, never the value), Enable state, and where it applies (Global or Project). If Project scope is selected, explain plainly that project-level settings replace the global voice model list inside that project and recommend Global unless the user specifically wants a project override. State whether the Voice input switch will be turned on. Say that it takes effect immediately in the app without restarting (the Voice models page and composer voice button update automatically, and the next recording uses the new setup). Do not show ids, paths, source labels or raw output. Wait for explicit confirmation before writing anything; ask separately before turning the Voice input switch on.

## 3. Create or update (internal)

- Default to global scope (`--scope=global`; always pass it explicitly). Project scope requires a local workspace project root (`--scope=project --root <local dir>`), and a project-level voice model list hides the global list there.
- Simple form:
  `sunshinex voice-models add <name> --base-url=<url> --model=<model> [--mode=stream|batch] [--api-key=<key>] [--params-file=<path>] --scope=global --json`
  Optional `--enabled`; `--params-file` points to a JSON object file on the CLI host. Prefer the spec file when a key is involved.
- Preferred spec form: write `{name, baseUrl, model, mode?, apiKey?, params?, enabled?, scope?, root?}` to a direct `.json` file under `specDir` (get it from `sunshinex paths --json`) and run:
  `sunshinex voice-models add <name> --scope=global --spec-file=<abs> --consume-spec --json`
  Unknown fields are rejected; `--spec-file` cannot be combined with the resource flags. The spec is deleted after it is read.
- Test-then-enable flow: write `enabled: false` in the spec (or disable the entry right after adding), run the probe in Step 4, and enable it only after the probe passes. On failure, keep it disabled or remove it.
- Incremental edit: `sunshinex voice-models update <name> [--base-url=...] [--model=...] [--mode=stream|batch] [--api-key=...] [--params-file=...] [--enabled] --scope=global --json` (or `--spec-file`).
- Master switch, only after explicit confirmation: `sunshinex settings set voiceInput on --scope=global` (use `off` to disable; the settings CLI defaults to project scope, so pass `--scope=global`).
- A remote workspace session stages the spec with `write host:'local'` under `specDir` on the daemon host and runs every `sunshinex` command with `exec host:'local'`.
- On `{ok:false}`, read `code`/`error` internally, correct the input, and retry. Never edit `settings.json` by hand.

## 4. Verify and hand over

- Run `sunshinex voice-models test <name> --scope=global --json`. In JSON mode a failed probe is diagnostic and exits 0, so check `ok` internally. If the probe fails, translate the failure into plain language and suggest concrete fixes (endpoint, key, model name, or the other mode); do not claim the model works and keep it disabled or remove it.
- Confirm the entry through `sunshinex voice-models list --scope=global --json` and check the `voiceInput` state with `sunshinex settings get voiceInput`. Enable the model only after the probe passed, and turn the master switch on only when the user agreed.
- Tell the user: model display name, Base URL, model name, Mode, key status (configured or not), probe result, Enable state, whether Voice input is on or off, and that the change takes effect immediately on the next recording without a restart. Do not show ids, paths, raw fields, status codes or command output.
- Explain how to change it later: ask in chat or use the localized Voice models settings page (edit, test, enable/disable, or remove, and toggle Voice input). Ask the user to accept the result or request changes.

## Related creator skills

- provider-creator - configure the chat model providers used alongside voice input.

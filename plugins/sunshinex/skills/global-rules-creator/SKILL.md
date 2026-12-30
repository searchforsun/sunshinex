---
name: global-rules-creator
description: >-
  Guide the user through adding or refining their global AGENTS.md norms in plain language, preserving existing rules and confirming the exact change.
version: 1.1.0
---

# Global Rules Creator

Add or refine the user's global AGENTS.md norms: the short conventions that should apply to every project. Work through the CLI silently; the user only sees a plain-language summary of the change and result.

## How to present this to the user

- Reply in the user's language. Before your first message, fetch the UI labels with `sunshinex i18n --json --keys=settings.globalRules.title,common.action.reload,common.action.save,agent.scope.global,common.action.createInChat` (run it with `exec host:'local'` in a remote workspace session). Use `terms["<key>"]` for every field, option, and button you name; fall back to English only when a key is missing. Never translate UI labels yourself.
- Talk about global norms and the user's conventions, not file paths, CLI commands/flags, raw JSON, field names, error codes or storage details. Never paste command output or raw errors. If a command fails, correct it internally or explain the problem and the next step in plain language.
- Keep the global rules concise and durable; they apply to every project on this machine.
- When you present choices or a confirmation as a table, use four columns: `Item | Description | Recommended default | Alternatives`. Description gives a one-sentence plain-language explanation for every row and never stays blank (use the localized UI explanation when one exists); Alternatives lists the real choices, and when the list is long you may summarize or omit the extra values.
- When editing an existing item, show its current content first: for a text field show the current text verbatim, for structured settings show the current values. Then give your recommended change with a one-line reason. If the user supplies their own wording or values, explain what it will affect and what stays unchanged; call out conflicts when they matter.
- When asking the user to choose with ask_question, pick the right mode: set multiple: true when more than one choice can be selected (for example policies, members, tools or fields to edit); use single-select only when exactly one choice is valid; set allowCustom: true when free-form input is allowed.

## 1. Collect requirements and options

- Discover first (internal, read-only, no confirmation needed):
  - `sunshinex rules get --json` to read the complete current global norms. Never overwrite without reading them first; if none exist yet, start from an empty text. When the user asks to review or change the norms, show the current text verbatim in a quote or code block before proposing edits instead of replacing it with a summary.
  - `sunshinex settings get globalAgents` only when the user asks where the norms live or whether a custom location is configured.
  - `sunshinex paths --json` to locate where temporary spec files are staged.
  - Remote workspace: run every discovery command with `exec host:'local'`.
- If the user already described rules to add, remove or reword, draft the exact new or changed lines, preserve all unrelated content, and validate:
  - This is a merge, not a blind overwrite: keep existing sections intact unless the user explicitly asks to remove or reword them.
  - Surface existing rules that conflict with or are superseded by the new idea; do not silently delete them.
  - When the user supplies their own rule or wording, evaluate and state its impact before confirmation: which existing rules it adds to, rewords, conflicts with or supersedes, what behavior changes, where it applies, when it takes effect, and what unrelated content remains unchanged.
  - The norms are plain Markdown. There are no model, permission or per-project fields; this flow edits the global norms only.
  - If the user wants conventions for one project only, explain that project-specific instructions belong to that project's own AGENTS.md and not to this global flow.
  - If an idea conflicts or is invalid, explain why and offer alternatives; never silently substitute.
- If the user gave no idea, suggest a short section (for example preferences, coding conventions, or review expectations) and ask what conventions to codify; recommend short, testable rules over long essays.

## Modifying existing global norms

- There is no new-item creation for this resource; modify the existing fixed policies or norms only when the user asks, after showing the original content and getting explicit confirmation.

- Read the complete current text with `sunshinex rules get --json`; the whole Markdown text is the editable unit.
- Editable: any part of the global norms (add, reword, remove), preserving unrelated sections unless the user asks to remove them.
- Fixed: global-only scope (project conventions belong to that project's AGENTS.md); saving replaces the whole file, so keep all unmodified content.
- Underlying support: `sunshinex rules set` writes the complete resulting text; there is no per-line update command.
- Flow: show the current text verbatim first, then recommended change and impact; confirm before/after; apply; verify; report the result.

## 2. Confirm before saving

Show the current norms text verbatim first if it was not shown yet, then the exact addition or edit as a clear before/after diff (for very long norms, quote the affected section and state that the rest is preserved; do not include secrets). Explain in plain language when it takes effect: new conversations use the updated norms right away, a conversation already in progress is told about the update at its next message, and the Global norms page refreshes automatically without a restart. Mention a custom rules location only when the user asks where they live. Never show raw file paths by default, source labels, or command output. Wait for explicit confirmation before writing anything.

## 3. Save the norms (internal)

- Write the full resulting text (existing content plus the approved changes) to a direct `.json` file under `specDir` (get it from `sunshinex paths --json`) as `{"content": "..."}` and run:
  `sunshinex rules set --spec-file=<abs> --consume-spec --json`
- Alternative plain-file form on the CLI host: `sunshinex rules set --file=<path> --json`. Use exactly one of `--file` or `--spec-file`; combining them is rejected. The spec is deleted after it is read.
- Always use the CLI: it resolves the configured global location and writes the norms atomically, even when a custom location was chosen.
- A remote workspace session stages the spec with `write host:'local'` under `specDir` on the daemon host and runs every `sunshinex` command with `exec host:'local'`, because global norms live on the daemon host.
- On `{ok:false}`, read `code`/`error` internally, correct the input, and retry. Never write the global AGENTS.md by hand.

## 4. Verify and hand over

- Run `sunshinex rules get --json` and confirm the saved content matches what the user approved.
- Tell the user in plain language: what changed in their global norms, when it takes effect (new conversations immediately; active conversations at their next message), that the Global norms page refreshes automatically, and that they can ask to revise it later. Do not show paths, raw fields or command output unless the user explicitly asks where the norms live.
- Explain how to edit it later: ask in chat or use the localized Global norms (AGENTS.md) settings page (Reload and Save). Ask the user to accept the result or request changes.

## Related creator skills

- prompt-strategy-creator - tune Sunshinex's internal prompt policies instead of user-wide conventions.
- agent-creator - give one subagent role its own instructions instead of adding a global rule.

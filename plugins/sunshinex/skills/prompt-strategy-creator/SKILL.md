---
name: prompt-strategy-creator
description: >-
  Guide the user through customizing a built-in prompt policy in plain language, preserving existing text and explaining how the change combines and when it applies.
version: 1.1.0
---

# Prompt Strategy Creator

Customize one or more of Sunshinex's seven built-in prompt policies. Work through the CLI silently; the user only sees the policy titles, their current text, a plain-language confirmation and the result.

## How to present this to the user

- Reply in the user's language. Before your first message, fetch the UI labels with `sunshinex i18n --json --keys=settings.nav.prompts,common.action.edit,common.action.restoreDefault,agent.scope.global,agent.scope.project,settings.scope.allProjects,common.action.save,prompt.slot.memory-extraction.title,prompt.slot.memory-consolidation.title,prompt.slot.learned-distill.title,prompt.slot.compaction.title,prompt.slot.init-guide.title,prompt.slot.plan-doc.title,prompt.slot.sunx-strategy.title` (run it with `exec host:'local'` in a remote workspace session). Use `terms["<key>"]` for every policy title, field, option, and button you name; fall back to English only when a key is missing. Never translate UI labels yourself.
- Use the localized policy titles; keep internal slot ids, file paths, file names, CLI commands/flags, raw JSON, field names, mode names and error codes private. Never paste command output, raw errors, source labels, or storage paths.
- Explain the result in user terms: which policy is being tuned, how the new text combines with the built-in policy, where it applies (All projects or Project), and when it takes effect. If a command fails, correct it internally or explain the problem and the next step in plain language.
- When you present choices or a confirmation as a table, use four columns: `Item | Description | Recommended default | Alternatives`. Description gives a one-sentence plain-language explanation for every row and never stays blank (use the localized UI explanation when one exists); Alternatives lists the real choices, and when the list is long you may summarize or omit the extra values.
- When editing an existing item, show its current content first: for a text field show the current text verbatim, for structured settings show the current values. Then give your recommended change with a one-line reason. If the user supplies their own wording or values, explain what it will affect and what stays unchanged; call out conflicts when they matter.
- When asking the user to choose with ask_question, pick the right mode: set multiple: true when more than one choice can be selected (for example policies, members, tools or fields to edit); use single-select only when exactly one choice is valid; set allowCustom: true when free-form input is allowed.

## 1. Collect requirements and options

- Discover first (internal, read-only, no confirmation needed):
  - `sunshinex prompts list --scope=global --json` to see the seven policies and whether a custom version exists. Present each by its localized title from `terms`, with a short plain-language description of what it tunes:
    - Memory extraction: what gets extracted from conversations into memory.
    - Memory consolidation: how existing memories are merged and cleaned up.
    - Skill distillation: when and how repeated workflows become reusable skills.
    - Compaction summary: how long conversations are summarized when context is compacted.
    - `/init writing norms`: how project instructions are written or updated.
    - Plan document structure: how a plan document is structured.
    - Sunx orchestration strategy: how Sunx instances plan and coordinate their work.
  - `sunshinex prompts get <slot> --scope=global --json` to read the current policy text and whether it is the built-in default or a custom version. Always read it before editing; never overwrite without showing what changes. After the user picks one or more policies (allow multi-select when asking with ask_question), show the current text of each selected policy verbatim in a quote or code block before asking what to change; do not replace it with a paraphrase. If it is a custom version, show only its human-readable policy body (hide the mode/frontmatter header) and state whether it adds to or replaces the built-in policy; if it is built-in, label it as the built-in default text. Then give a one-sentence recommendation for each (usually: add on top of the built-in policy so future built-in improvements still apply) and its reason.
  - `sunshinex paths --json` to locate where temporary spec files are staged.
  - Remote workspace: run every discovery command with `exec host:'local'`.
- If the user already described the behavior to tune and the new instruction text, map it to the matching policy or policies and validate:
  - The policy must be one of the seven titles above; if the request does not match one, explain which policies exist and ask which fits, or suggest global-rules-creator for general user conventions. If multiple policies are selected, keep each policy's changes separate and confirm the mapping instead of applying one rule blindly to all of them.
  - By default the user's text is added to the built-in policy (append, recommended so built-in improvements keep flowing in). Only fully replace the built-in policy when the user explicitly asks for that.
  - If a custom version already exists, read it and preserve the user's existing text unless they ask to remove or reword it; compose the full resulting text and show how it combines.
  - Project scope requires a local workspace project root and hides the global custom version inside that project; recommend All projects unless the user specifically wants a project override.
  - Text must be non-empty. A policy has no model, permission or scope fields beyond where it applies; do not invent any.
  - If an idea is invalid or conflicts with an existing custom text, explain why and offer alternatives; never silently substitute.
  - When the user gives their own rule or definition, evaluate and state its impact before confirmation: which behavior or step changes, how it combines with the existing and built-in text, any conflict or overlap with the current policy, where it applies, when it takes effect, and what stays unaffected. If the rule is vague or conflicts, point it out and suggest a concrete rewrite.
- If the user gave no idea, present the seven policies by localized title with their short descriptions and whether each is using the built-in default or a custom text, recommend adding to the built-in policy (append) by default, and ask which policy or policies to tune and what rule to add; when using ask_question, allow multiple selection so the user can choose one or several. After the user chooses, show the original text of each selected policy verbatim before collecting changes for each, and offer short, concrete rule examples.

## Modifying an existing prompt policy

- There is no new-item creation for this resource; modify the existing fixed policies or norms only when the user asks, after showing the original content and getting explicit confirmation.

- There is no arbitrary slot creation; the seven policy identities are fixed. Choose one or more existing policies by their localized titles.
- Editable: the policy text (added on top of the built-in policy by default, or replacing it only on explicit request); where it applies (All projects or Project); restore the built-in default.
- Fixed: the policy identity itself; project scope hides the global version inside that project.
- Underlying support: `sunshinex prompts get <slot>` reads the original; `sunshinex prompts set` replaces the override; `sunshinex prompts delete` restores the built-in default.
- Flow: show the current policy text verbatim first, then the recommended change and its impact; confirm the resulting text; apply; verify; report the result.

## 2. Confirm before editing

Show one short confirmation per changed policy using the localized labels: the policy title, whether it currently uses the built-in default or a custom version, the exact text being added or changed, how it combines (adds to the built-in policy, or replaces the built-in policy when explicitly requested), the full resulting policy text when replacing the built-in policy or editing an existing custom version, where it applies (All projects or Project), and when it takes effect in plain language:
- Policies that guide an individual step take effect the next time that step runs.
- The plan document structure takes effect for the next plan.
- The Sunx orchestration strategy takes effect for new Sunx sessions, and a running Sunx picks it up at its next task.
The Prompt policies page refreshes automatically; no restart is needed. Do not show slot ids, storage paths, file names, mode labels, source labels or raw output. Wait for explicit confirmation before writing anything.

## 3. Save the policy (internal)

Choose one form and never combine them:
- Spec form: write `{content, mode?}` (`mode` is `append` or `replace`, default `append`) to a direct `.json` file under `specDir` (get it from `sunshinex paths --json`) and run:
  `sunshinex prompts set <slot> --scope=global --spec-file=<abs> --consume-spec --json`
- Plain-text form: write the body to a file and run:
  `sunshinex prompts set <slot> --scope=global --mode=append --content-file=<path> --json` (use `replace` only when the user explicitly chose to replace the built-in policy).
  `--spec-file` cannot be combined with `--mode` or `--content-file`; the spec is deleted after it is read.
- Project scope: `sunshinex prompts set <slot> --scope=project --root=<local dir> --spec-file=<abs> --consume-spec --json` (or `--content-file` plus `--mode`).
- Content starting with `---` is written verbatim and its frontmatter mode controls append/replace; otherwise the CLI wraps the body with the chosen mode. Content must be non-empty.
- To restore the built-in default: `sunshinex prompts delete <slot> --scope=<scope> [--root <dir>] --json` (a missing custom version returns an error; never paste it).
- A remote workspace session stages the spec with `write host:'local'` under `specDir` on the daemon host and runs every `sunshinex` command with `exec host:'local'`; use All projects scope there.
- Repeat the save step for each selected policy that has changes; unchanged selected policies stay as they are.
- On `{ok:false}`, read `code`/`error` internally, correct the input, and retry. Never write prompt override files by hand.

## 4. Verify and hand over

- For each changed policy, run `sunshinex prompts get <slot> --scope=<scope> --json` (add `--root` for project scope) and confirm the custom policy exists, uses the intended combination, and its text matches what the user approved. Run `sunshinex prompts list --scope=<scope> --json` to confirm the custom versions are listed.
- Tell the user in plain language: each changed policy's localized title, where it applies, whether their text adds to or replaces the built-in policy, a brief summary of what changed, when it takes effect, and that the Prompt policies page refreshes automatically without a restart. Do not show slot ids, paths, raw mode values or command output.
- Explain how to change it later: ask in chat or use the localized Prompt policies settings page to edit it or use Restore default. Ask the user to accept the result or request changes.

## Related creator skills

- global-rules-creator - add user-wide conventions and coding rules instead of tuning an internal policy.
- sunx-creator - create the Sunx sessions that use the Sunx orchestration strategy.

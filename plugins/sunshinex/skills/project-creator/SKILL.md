---
name: project-creator
description: >-
  Register a local or remote project via CLI; use when adding a project folder or remote-host workspace.
version: 1.0.0
---

# Project Creator

Register a project workspace through `sunshinex projects` (requires a running app daemon; if a command fails with `NO_DAEMON`, tell the user to open the desktop app or run `sunshinex serve`). Never edit workspace registration files by hand. In a remote workspace session, run every `sunshinex` command with `exec host:'local'`.

## 1. Collect (discover options, validate user ideas, recommend)

- Discover first (read-only, no confirmation needed):
  - `sunshinex projects list --json` -> `{ok, entries}`; each workspace row has `root?` (absolute local path, or `ssh://<hostId>/<path>` for remote), `kind?` (`local` or `remote`), `hostId?`, `hostName?`, `name?` (display alias), `slug`, `sessionCount`, `isDefault`, `hidden?`, `running?`, `mtime`, `createdAt`. Use it to spot existing roots (re-adding an existing root is idempotent and clears its `hidden` flag) and display names.
  - `sunshinex remote-hosts list --json` -> `{ok, entries}` remote hosts (`id`, `name`, `host`, `port?`, `auth`, `enabled`, `state`, `lastError?`). A remote project can only use an existing, enabled remote host. If the user names a host that is not in the list, explain it is missing, confirm the host details, and hand off to `remote-host-creator` first (the host must be added and enabled before the project).
  - `sunshinex paths --json` -> daemon info (`daemon` is `null` or `{port, pid, source, alive}`) and `specDir`.
  - Remote workspace: run every discovery command with `exec host:'local'`.
- If the user already gave an idea (device, folder, display name), map it to fields and validate:
  - Device: this PC (local) or an existing remote host id (remote). The local/remote choice is made by whether `--remote-host` is passed.
  - `--path=<abs>` (required):
    - Local: the directory must exist; the daemon checks `stat` and rejects missing paths (`path does not exist`) or non-directories (`path is not a directory`). Require an absolute path (a relative path would resolve against the daemon's working directory).
    - Remote (`--remote-host=<host-id> --path=<abs>`): the path must be an absolute remote path starting with `/`; `~` shorthand is rejected (including `/~/...`). The daemon checks the remote path over SSH and rejects a path that does not exist or is not a directory. Use the remote host's real absolute directory (for example `/home/you/repo`).
    - `--remote-host` must not be empty when provided.
  - `--name=<display>` (optional): display alias, trimmed, at most 60 code points, and no control characters. Validate this before running: the CLI registers the project first and then renames it in a second request, so an invalid name can fail after registration (leaving the default basename alias). Leave it blank to use the default: basename of the registered root for local projects, or the decoded last path segment for remote projects.
  - There are no model, permission, or runtime fields on a project; do not invent any.
  - If the idea is invalid (missing host, disabled host, relative or tilde remote path, missing local directory, too-long name), explain why and offer valid alternatives; do not silently change the path or name.
- If the user gave no idea, present the options once with recommended defaults and let the user choose, adjust, or say "use defaults": device this PC, display name blank (folder basename), and ask for the folder path (and the remote host when remote). Ask only for the missing required values.

## 2. Confirm

Show a table of resolved fields with source labels (user-specified / validated idea / recommended default): device (this PC or remote host id + name), root form (`local` or `remote <hostName> (<hostId>)`), path (local path or remote path), and display name (or "default: basename"). Include that:
- the project registration lives on the daemon host and is added to the project registry (`projects list` and project pickers),
- a newly registered project stays hidden from the sidebar project groups until its first session exists (`hidden: true` on the row; project selectors still see it),
- no model/permission fields exist.
Wait for explicit confirmation before any write.

## 3. Execute

- Local project:
  `sunshinex projects add --path=<abs> [--name=<display>] --json`
- Remote project:
  `sunshinex projects add --remote-host=<host-id> --path=<abs> [--name=<display>] --json`
- Remote workspace session: run the command with `exec host:'local'` (no spec file is needed).
- Success output: `{ok, root, slug, name}`; for remote projects `root` is the `ssh://<hostId>/<path>` URI. If `--name` differs from the default basename, the CLI performs the rename; if that rename fails it returns `{ok: false, code, root, slug, error}` with exit code 1 after the project was already registered. In that case report the created `root`/`slug` and the rename failure, and let the user retry the display name in the app.
- Errors: `INVALID_ARG` for a missing/empty `--path` or an empty `--remote-host`; HTTP errors (`{ok: false, code: "HTTP_ERROR", error}`) for a nonexistent remote host, a disabled host, a non-absolute or `~` remote path, a remote path that is not a directory, a local path that does not exist/is not a directory, or a display name rejected during the rename step (which returns `{ok: false, code, root, slug, error}` after registration). Read `code`/`error`, fix the arguments, and retry; never bypass the CLI.

## 4. Verify and hand over

Run `sunshinex projects list --json` and find the entry matching the returned `root` or `slug`; confirm `root`, `slug`, `name`, `kind`, and `hostId`/`hostName` when remote. Report the slug, root, display name, device, and whether the row is still hidden (a new project stays out of the sidebar project groups until its first session is created; it remains available in project pickers). Explain how to change or remove it in the app's project menu, and ask the user to accept or request changes.

# 0003. One TypeScript/Effect engine in Electron and headless; Automerge on Hosts; phone without a sync engine

- **Status:** Accepted, 2026-12-03
- **Sources:** [#487](https://github.com/CeeWire/ceewire-app/issues/487), [#488](https://github.com/CeeWire/ceewire-app/issues/488)

## Context

v1 needs macOS, Windows and iPhone clients, a headless Host on a user's own Linux server, and a browser Client. Every Host keeps a full copy built from operations (who, when, which device), merges structured fields field by field and prose as text, keeps version history on every item, and must surface real conflicts on a Thesis or Decision field as Inbox conflict items rather than resolving them silently. Plugins must be sandboxed per declared network domains. The iPhone can't run harnesses and needs only a read cache plus an offline queue.

## Decision

- **One Host engine program** in TypeScript on Effect 4 (Node). It runs headless on Linux; the desktop app embeds it ("engine + window"), never a separate code path.
- **Electron** for desktop, one **React + TypeScript** web UI shown in the window and served to browsers.
- **Automerge (automerge-repo) on every Host**, with our own milestones, permanent deletion (rebuild without purged data, retire the old ID, signed purge instruction to every Host) and a content-addressed binary store.
- **iPhone: Expo/React Native with no sync engine**: Host-made snapshots in an encrypted SQLite cache, offline actions as a command queue applied by a Host on reconnect.
- The plugin API is plain TypeScript with promises; plugin authors never need Effect.

## Consequences

- Installers are about 240–400 MB.
- Deleting data from history is our code, not Automerge's; it must be correct across every Host.
- Host data at rest relies on OS disk encryption; end-to-end encrypted sync waits for Keyhive/Subduction.
- A stale queued phone action becomes a conflict item.
- T3 Code's MIT desktop, ACP and pairing code is reusable because the shape matches.

## Alternatives considered

- **Tauri 2.** Can't filter a web view's ordinary requests (needed for per-plugin domain limits) and renders with three engines.
- **Yjs.** Silent last-writer-wins on maps; history only with GC off everywhere.
- **Loro.** Last-writer-wins maps, no many-document layer; kept as runner-up for its purge tools.
- **Automerge on the phone.** Its JS build needs WebAssembly, which Hermes lacks, and the phone doesn't need a replica.
- **Mac App Store distribution.** Its sandbox is inherited by child processes, so harness CLIs couldn't read their own config, and runtime plugin and Python downloads break its rules.

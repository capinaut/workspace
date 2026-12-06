# How T3 Code's web UI is built, and what Capinaut could copy

Research for [capinaut/workspace#3](https://github.com/capinaut/workspace/issues/3), part of the web UI spec map ([#2](https://github.com/capinaut/workspace/issues/2)). This file sets out facts only. G2 and the build order decide what gets copied.

**Source.** Shallow clone of [github.com/pingdotgg/t3code](https://github.com/pingdotgg/t3code) at commit `1c8b5ec4d5f443d1ab72b109e086420c9e9f22c3` (2026-12-06, "fix(mobile): scrolling up the conversation dismisses the keyboard (#50133)"). Every path below is relative to that commit; prefix `https://github.com/pingdotgg/t3code/blob/1c8b5ec4d5f443d1ab72b109e086420c9e9f22c3/` to open one. I only read the code: nothing was installed, built or run. Dependency licences come from the npm registry (`npm view <pkg> license`).

**How lines were counted.** `wc -l` over `*.ts`/`*.tsx` files, excluding `*.test.*` unless a figure says otherwise. Blank lines and comments are included. The figures are rough.

## 1. Where the web UI sits

- `AGENTS.md` ("Where code lives"): `apps/web` is the "React/Vite UI. `apps/desktop` wraps it; `apps/mobile` is React Native". `packages/client-runtime` is "client connection and domain state shared by web and mobile". `packages/contracts` holds the "Effect/Schema wire contracts".
- `docs/internals/01_architecture.md` ("Ownership boundaries"): the server owns "provider processes, terminals, Git, checkpoints, durable state, and project files". Clients "control it over authenticated RPC". The desktop app bundles a server, and its renderer follows the same boundary.
- The server serves the built web bundle from `staticDir` (`apps/server/src/http.ts:908`, `apps/server/src/config.ts:95`). The Electron window loads an application URL (`apps/desktop/src/window/DesktopWindow.ts:933`). This matches Capinaut's "one React codebase, shown in the desktop window and served by Hosts to browsers" (SPEC §3.8).
- `apps/mobile/package.json:75-76` depends on `@t3tools/client-runtime` and `@t3tools/contracts`, so web and mobile share the runtime.

### Sizes

| Area | Path | Non-test LOC | Test LOC |
|---|---|---:|---:|
| Whole web app | `apps/web/src` | ~402,000 | ~95,000 |
| of which `components/` | `apps/web/src/components` | ~318,000 | ~61,000 |
| Client runtime | `packages/client-runtime/src` | ~93,000 | n/a |
| Wire contracts | `packages/contracts/src` | ~36,000 | n/a |
| All TS/TSX under `apps/` + `packages/` (tests and generated files included) | | ~2.29M | |

The largest folders under `apps/web/src/components`: `settings/` 77k, `chat/` 76k, `pullRequest/` 28k, `files/` 26k, `sidebar/` 8k, `ui/` 8k, `workflows/` 6k, `preview/` 5k, `usage/` 5k.

## 2. Framework, build and routing

- **React 19.3 + TypeScript**, bundled by **Vite** through VoidZero's `vite-plus` toolchain (`apps/web/package.json` scripts `vp dev` / `vp build`; `pnpm-workspace.yaml` catalog: `react: 19.3.0`, `vite: npm:@voidzero-dev/vite-plus-core@8.3.8001`, `vite-plus: 1.8.0`).
- **React Compiler is on** (`apps/web/vite.config.ts:435`, `react({ compiler: true })`). The house rules forbid `useMemo` and `useCallback`, and every file must compile under the compiler (`docs/internals/10_web-ui.md`, "React Compiler"; enforced by `apps/web/src/reactCompilerCoverage.test.ts`).
- **Routing: TanStack Router** (`@tanstack/react-router ^1.160.2`). Routes are file-based in `apps/web/src/routes/` (47 files, 1,505 LOC), with a generated `routeTree.gen.ts` (1,052 LOC) produced by `tanstackRouter({ autoCodeSplitting: true })` (`vite.config.ts:432`). Router setup is `apps/web/src/router.ts` (`defaultPreload: "intent"`).
- **Route layout.** One `_chat` layout (`routes/_chat.tsx`) holds the conversation routes (`_chat.$environmentId.$threadId.tsx`, `_chat.draft.$draftId.tsx`, `_chat.new.tsx`), `_chat.issues`, `_chat.pull-requests`, `_chat.usage`, `_chat.workflows`, and 29 `_chat.settings.*` pages. Outside that layout are `pair.tsx`, `connect.tsx`, `guest.tsx`, `welcome.tsx` and `approve-agent.tsx`. Most route files are 4–60 lines that mount a component from `components/`.
- **Entry point.** `apps/web/src/main.tsx` starts app services, loads Clerk only for the hosted/cloud build, and renders `<AppRoot router>`.
- **i18n.** `gt-react` (General Translation) with a build-time compiler (`vite.config.ts:434`; `docs/internals/14_i18n.md`). User-facing strings in components go through `msg`/`<T>`/`useMessages`.

## 3. State management

There are two layers, split by ownership:

1. **Server-derived domain state uses Effect atoms** (`effect/reactivity` `Atom`/`AsyncResult` plus `@effect/atom-react` 4.2.0). Atom factories live in `packages/client-runtime/src/state/` (130 files, ~41k LOC), for example `createEnvironmentThreadStateAtoms` and `createThreadFamilyAtoms` in `state/threads.ts`, and `createOrchestrationEnvironmentAtoms` in `state/orchestration.ts`. The web app binds them to its connection runtime in `apps/web/src/state/*.ts` (~7.3k LOC). For example, `apps/web/src/state/threads.ts` wires `connectionAtomRuntime` into the shared factories and exposes `useEnvironmentThread(environmentId, threadId)`. About 220 non-test web files import `@effect/atom-react`.
2. **Client-only UI state uses Zustand 5** (`zustand ^5.0.11`). It is used in 42 non-test files: composer drafts (`composerDraftStore.ts`, 5,030 LOC, persisted via `zustand/middleware` `persist`), panels (`rightPanelStore.ts`, `diffPanelStore.ts`), terminal UI, command palette, thread selection, and the per-feature stores in `components/chat/` and `components/pullRequest/`.

Rules from `docs/internals/09_connection-runtime.md` ("Subscriptions, caching, and mutations"): mounted consumers share one live thread stream; a short-lived cache keeps state plus its replay cursor; cached state and cursor commit together; reconnection never replays mutations.

## 4. Styling and components

- **Tailwind CSS v4** via `@tailwindcss/vite` (`tailwindcss: 4.3.3`). There is one global stylesheet, `apps/web/src/index.css` (2,831 lines), that sets layer order, `dark`/`light`/`wco` custom variants, view-transition animations and runtime theme variables. The rules are in `docs/internals/10_web-ui.md` ("Styles"): styling uses classes in the owning component, and global CSS covers only what classes can't express.
- **Component library: shadcn-style primitives on Base UI**, not Radix. `apps/web/components.json` declares shadcn with `"style": "base-mira"`, `baseColor: zinc`, `iconLibrary: lucide`, plus the extra registries `@coss` (`coss.com/ui`) and `@spell` (`spell.sh`). The primitives are in `apps/web/src/components/ui/` (60 files, ~8,000 LOC): button, dialog, menu, popover, select, combobox, command, sidebar, sheet, toast, tooltip, table, wizard and others. They are built from `@base-ui/react` (MIT), `class-variance-authority`, `tailwind-merge` (`~/lib/utils` `cn`) and `lucide-react`.
- Primitives own their look. Callers pick a `variant`/`size` and must not restyle with `className`, and lint enforces this (`shadcn/no-restyle`, `docs/internals/10_web-ui.md` "Primitives"). The composition reference is `components/chat/ComposerBanner.tsx` with `ComposerBannerStack.tsx` (same doc, "Composition").
- **Theming.** `themePalette.ts` (1,897 LOC), `themeCss.ts`, VS Code theme import (`vscodeThemeImport.ts`, `openVsxThemes.ts`). The font is Inter (`@fontsource-variable/inter`).
- **Other UI libraries** (`apps/web/package.json`): `@legendapp/list` (virtualised lists, MIT); `@tiptap/*` 3.x (rich-text composer); `@pierre/diffs` and `@pierre/trees` (diff view and file tree, Apache-2.0); a vendored fork of `@pierre/words` (WebAssembly Markdown renderer, Apache-2.0, `apps/web/deps/pierre-words-0.2.2-t3.4-*.tgz`); `pele` (Mermaid renderer, MIT); `katex`; `pdfjs-dist`; `@betteroffice/*` (docx/pptx/xlsx preview); `@dnd-kit/*`.
- **How coupled the primitives are.** In `components/ui/`, the imports are almost all `react`, `@base-ui/react`, `cva`, `lucide-react`, `gt-react` and `~/lib/utils`. The exceptions: `standalone-page.tsx` imports `T3Wordmark`, which is a brand asset (line 3); `toast.tsx` and `toast.logic.ts` import `@t3tools/contracts`; `dialog.tsx`, `command.tsx` and `tooltip.tsx` use `~/lib/windowControlsOverlay` (Electron titlebar geometry). None mention git, worktrees or diffs.

## 5. The conversation renderer (Harness session view)

T3 Code calls a Harness session a "thread". The pieces, from the wire to the screen:

### 5.1 The data the renderer receives

- **Turn items.** `OrchestrationV2TurnItem` (`packages/contracts/src/orchestrationV2.ts:2063`) is a tagged union. Its kinds are `user_message`, `assistant_message` (with `streaming: boolean`), `reasoning`, `proposed_plan`, `todo_list`, `user_input_request`, `file_change` (`diffStr`, `additions`, `deletions`), `command_execution` (`input`, `output`, `exitCode`, `outputOmitted`), `file_search`, `web_search`, `approval_request` (`requestId`, `requestKind`, `prompt`, `reason`, `options`), `checkpoint`, `run_interrupt_request`/`result`, `system_notice`, `error`, `compaction`, `handoff`, `fork`, `thread_created`, `subagent`, `dynamic_tool`, `notification`, plus `secret_request`, `link_request`, `handoff_request`, `feedback_request` (lines 1978–2300).
- **Thread stream.** `OrchestrationV2ThreadStreamItem` (`orchestrationV2.ts:4946-4970`) is one of `snapshot` (a full `OrchestrationV2ThreadProjection`, history cursor), `event` (sequence plus a domain event such as `turn-item.updated`, `message.updated`, `runtime-request.updated`, `checkpoint.captured`; lines 2356–2510), `text-delta`, `synchronized`, or `unknown-event`.
- **Streaming text.** A `text-delta` targets a `message`, a `turn-item` or a `plan` by id, carrying `offset`, `chunk` and an optional `done` (`orchestrationV2.ts:4906-4943`). The client appends a chunk only when the existing text length equals `offset` and the item is still `streaming`; otherwise it reports a mismatch (`packages/client-runtime/src/state/orchestrationV2Projection.ts:612-640`, `state/threads.ts:703-716`). Command output for an expanded row is a separate unpersisted stream (`subscribeCommandOutput`, `OrchestrationV2CommandOutputFrame`, `orchestrationV2.ts:4502-4520`).
- **The reducer is shared.** `applyThreadStreamItem` (`packages/client-runtime/src/state/threadStream.ts`) does what the owning client does: a snapshot replaces the projection, then events go through `applyOrchestrationV2ProjectionEvent`.

### 5.2 From projection to rows

- `apps/web/src/session-logic.ts` (1,236 LOC) turns visible turn items into `TimelineEntry` rows (`kind: "message" | "proposed-plan" | "html-render" | …`, line 107; `deriveTimelineEntriesFromVisibleTurnItems`, line 591). It also derives pending approvals and user inputs (lines 230–240), the session phase, and whether a run can be interrupted.
- Tool-call wording and grouping live in `packages/client-runtime/src/work-log/` (~9.8k non-test LOC): `threadFeed.ts`, `presentation.ts`, `commandLabel.ts` (shell-command labels, using `unbash`), `t3ToolSentences.ts`, `itemDetail.ts`. Its imports are `@t3tools/contracts`, `@t3tools/shared/*` and `gt-i18n`, with no React.

### 5.3 Rendering

- `apps/web/src/components/chat/MessagesTimeline.tsx` (2,242 LOC) plus `MessagesTimeline.logic.ts` (3,161 LOC) render the list with `@legendapp/list/react` (line 67–71). Scroll anchoring, a minimap, find-in-thread and read-aloud are layered in. Row components: `TimelineUserMessageRow.tsx`, `TimelineAssistantRows.tsx`, `TimelineWorkEntryRow.tsx`, `TimelineWorkGroupRows.tsx`, `WorkLog.tsx`, `TimelineV2EventRow.tsx`, `V2LifecycleRow.tsx`. The timeline core (`MessagesTimeline*`, `Timeline*`, `WorkLog*`, `useTimeline*`, `timeline*`, plus `session-logic.ts`) is ~13.5k LOC.
- **Approvals.** `TimelinePendingApprovalRow.tsx` (138 LOC) maps `requestKind` (`command`, `file-change`, `file-read`, `permission`, `mcp-elicitation`) to an icon and label, and offers actions through `ComposerPendingApprovalActions.tsx`. A click dispatches the orchestration command `runtime-request.respond` with `{ threadId, requestId, decision, feedback? }` (`packages/client-runtime/src/operations/commands.ts:1083-1095`; schema `orchestrationV2.ts:4074-4083`). Structured questions use the same command with `answers` (`commands.ts:1097-1110`) and are rendered by `ComposerPendingUserInputPanel.tsx`. The approval and user-input UI is ~1.8k LOC.
- **Markdown.** `components/ChatMarkdown.tsx` (2,306 LOC) with `apps/web/src/markdown/wordsHast.ts` (1,647 LOC, on `@pierre/words`), plus `MarkdownCodeBlock.tsx`, `MarkdownFileLink.tsx`, `ChatMarkdownMedia.tsx` and `MermaidDiagram.tsx`: ~6.3k LOC in total. `ChatMarkdown.tsx` resolves workspace file paths (`@t3tools/shared/path`) and pull-request links (`usePullRequestLinking`, line 21).
- **Composer.** `components/chat/ChatComposer.tsx` (4,722 LOC), the Tiptap editor `components/ComposerPromptEditorTiptap.tsx` (2,426 LOC) and `composerDraftStore.ts` (5,030 LOC) total ~28k LOC with the related `composer-*`/`useComposer*` files.
- **Screen shell.** `components/ChatView.tsx` (4,654 LOC) plus `ChatView.logic.ts` (1,788 LOC), with 221 import lines. It wires the timeline, composer, branch toolbar, worktree setup, terminal drawers, preview, diff panel and pull-request dialogs (see §7).
- T3 Code already renders **assistant citations** in the timeline: `AssistantCitationChip.tsx`, `AssistantCitationSource.tsx`, `citationProcedure.ts`, and `assistantCitations.ts` in contracts.

## 6. Client runtime and transport

- **One WebSocket per environment, carrying Effect RPC.** `packages/client-runtime/src/rpc/protocol.ts` builds `RpcClient.make(WsRpcClientGroup)` from `effect/rpc`. `rpc/session.ts:425-460` opens `Socket.layerWebSocket(socketUrl)` with client-driven idle pings (5 s interval, 15 s timeout) and `RpcClient.makeProtocolSocket`, serialised with `RpcSerialization.layerJson` (line 535). The socket path defaults to `/ws` (`connection/resolver.ts:85-88`). The dev proxy also forwards `/api`, `/oauth`, `/.well-known` and `/mcp` (`packages/shared/src/devProxy.ts:2`).
- **Contract.** `WsRpcGroup` in `packages/contracts/src/rpc.ts` (2,965 LOC) has ~250 method names in `WS_METHODS` (line 519 on: `projects.*`, `vcs.*`, `pullRequests.*`, terminals, previews, settings and others). The orchestration methods in `ORCHESTRATION_V2_WS_METHODS` (`orchestrationV2.ts:4480-4504`) include `dispatchCommand`, `subscribeShell`, `subscribeThread`, `subscribeCommandOutput`, `getTurnItem`, `getTurnDiff`, `getFullThreadDiff`, `launchThread` and `stopWorkflow`. Writes are one tagged `OrchestrationV2Command` union sent through `dispatchCommand` (`orchestrationV2.ts:3623`). It has about 54 `type` literals, including `message.dispatch`, `run.interrupt`, `runtime-request.respond`, `thread.create`/`fork`/`archive`/`settle`, `checkpoint.rollback`, `thread.pull-request.*` and `queued-run.*`.
- **Wire.** The web client does **not** speak ACP. `effect-acp` and `provider-acp` are not imported by `apps/web/src` or `packages/client-runtime/src` (grep). ACP lives behind provider adapters on the server (`docs/internals/01_architecture.md`, "Providers").
- **Connection management** is in `packages/client-runtime/src/connection/` (~7.3k LOC):
  - Targets: `PrimaryConnectionTarget` (http/ws base URLs), `BearerConnectionTarget`, `RelayConnectionTarget` (T3 Connect) and `SshConnectionTarget` (`connection/model.ts`).
  - One retry owner (`supervisor.ts`), a per-environment `registry.ts`, and a `catalog.ts`.
  - Rules are in `docs/internals/09_connection-runtime.md`: a single transport-retry owner with jittered backoff, health probes instead of blind reconnects, and token renewal on the live socket.
  - The web side binds it in `apps/web/src/connection/runtime.ts` and `apps/web/src/lib/runtime.ts` (`Socket.layerWebSocketConstructorGlobal`).
- The **RPC core** (`rpc/`, ~2.5k non-test LOC) is generic over `WsRpcClientGroup`. What makes it T3-specific is the contract it is built on and the server-config stream it waits for (`WsSubscribeServerConfigRpc` in `rpc/session.ts`).
- **The runtime's own dependencies** (`packages/client-runtime/package.json`) include `@t3tools/source-control-core`, `source-control-definitions`, `issue-tracker-linear`, seven `provider-*` packages, `secret-provider-definitions`, `@pierre/diffs` and `three`. Its `exports` map lists ~190 subpaths, among them `state/git`, `state/vcs`, `state/pull-requests`, `state/thread-checkpoints`, `worktree-setup` and `pull-request-*`.

## 7. Coupling to the orchestrator and to git, worktrees and diffs

- **Orchestrator contract.** Everything that reads or writes a Harness session goes through `OrchestrationV2*` types: projection, turn items, domain events and commands. `session-logic.ts`, the timeline, the approval rows, `state/threads.ts` and `operations/commands.ts` are all written against those types. In `components/chat/`, 210 of 312 non-test files import `@t3tools/contracts` or `@t3tools/client-runtime`.
- **Git, worktrees and diffs in the data model:**
  - `OrchestrationV2ThreadShell` carries `branch`, `worktreePath`, `linkedPullRequest`, `pullRequests` and `branchPullRequest` (`orchestrationV2.ts:2575` on).
  - Turn items include `checkpoint` and `file_change`. Thread workspace modes are `root`, `existing_worktree` and `worktree` (`orchestrationV2.ts:861-870`).
  - Checkpoints are hidden Git refs, and a run counts as waiting until the turn-end checkpoint is captured (`docs/internals/01_architecture.md`, "Turn completion and checkpoints").
- **Git, worktrees and diffs in the UI.** A case-insensitive grep for `worktree|checkpoint|pullRequest|diffPanel|gitBranch|state/git|state/vcs|sourceControl|TurnDiff` hits:
  - `components/chat/`: 50 of 312 files.
  - `components/settings/`: 36 of 198 files.
  - `components/ui/`: 0 of 55 files.
  - `ChatView.tsx`: 248 hits for `worktree|checkpoint|pullRequest|diff|branch`. It imports `BranchToolbar`, `useWorktreeSetup`, `findRevertCheckpoint`, `LinkPullRequestDialogHost`, `usePullRequestLinking`, the terminal actions and the preview state (lines found by grep).
  - `MessagesTimeline.tsx`: 50 hits. It imports `WorktreeSetupCard`, `ToolCallDiffTarget` from `diffPanelStore`, `TurnDiffSummary` and `useOpenPrLink`.
  - `MessagesTimeline.logic.ts`: 34 hits. `session-logic.ts`: 16 hits, and it re-exports `TurnDiffSummary`.
- **Git in client-runtime state.** 45 of 130 non-test files in `packages/client-runtime/src/state/` mention worktree, checkpoint, pull request, source control, VCS or branch. `state/pullRequests.ts` alone is 2,327 LOC, and the pull-request files total ~5.8k LOC.
- **Coding-only surfaces** that have no analyst counterpart: `components/pullRequest/` (28k), `BranchToolbar*`, `GitActionsControl*` (~3k), `DiffPanel.tsx` (2k), `ThreadTerminalDrawer.tsx` (2k) and `terminal/` (4.9k), `preview/` and `browser/` (11k), `device/` (4.6k), and source-control and worktree settings pages.
- **Hosted account.** Clerk (`@clerk/*`) powers T3 Connect / cloud sign-in. `main.tsx` loads it only when `VITE_CLERK_PUBLISHABLE_KEY` is set and cloud config exists. Relay targets are in `client-runtime/src/relay/` (2.7k LOC).

## 8. Licence and trademark

- **Licence.** `LICENSE`: MIT, "Copyright (c) 2026 T3 Tools Inc." Copied code must include that copyright and permission notice.
- **Code inside `apps/web` under other notices:**
  - `apps/web/src/components/files/office/` (18 files, ~6k LOC) is "Adapted from opencode (MIT). Copyright (c) 2025 opencode", with its own `LICENSE.opencode`. Copying it means keeping that notice too.
  - `@pierre/words` (vendored tgz), `@pierre/diffs` and `@pierre/trees` are Apache-2.0 dependencies; the tgz carries `LICENSE.md` and `NOTICE.md` in its `files` list.
  - The other UI dependencies checked are MIT: `@base-ui/react`, `@tanstack/react-router`, `zustand`, `effect`, `@effect/atom-react`, `@legendapp/list`, `pele`, `gt-react`, `vite-plus`, `@clerk/react`.
  - T3 Code generates a third-party licence manifest at build time (`thirdPartyLicensesPlugin`, `vite.config.ts`; `third-party-licenses.config.json`), and the app has a `settings/open-source-licenses` route.
- **Trademark** (`TRADEMARK.md`):
  - The MIT licence "applies **only to the source code**".
  - Protected: the names **T3 Code**, **T3 Connect** and **T3 Tools**; the **T3** wordmark, logos and app icons (including `assets/` and `T3Wordmark`) and the "visual trade dress"; the domains `t3.codes` and `app.t3.codes`.
  - Forks and derivatives must "use your own branding", "make it unmistakably clear that your project is unofficial", and keep references "strictly factual". A plain-text "derived from" attribution is allowed, without T3 logos or wordmarks and without adopting the name. The policy says infringements will be "pursued to the full extent of the law".
- **Branding inside the web code that a copy would have to strip or rename:**
  - `APP_BASE_NAME = "T3 Code"` and the `t3.codes` URLs (`apps/web/src/branding.ts:22-36`).
  - `T3Wordmark` (used by `components/ui/standalone-page.tsx:3`).
  - Icons in `apps/web/public/`.
  - The literal "T3 Code", which appears in 96 non-test web source files.
  - `t3-` CSS identifiers in `index.css` (29 lines).
  - The `@t3tools/*` package scope, `T3CODE_*` env vars and `t3code/*` lint rules.

## 9. Piece → copyable? effort → coupling

"Copyable" means legally and technically separable under MIT. Effort is a rough size of the lift, not an estimate.

| Piece | Location (LOC) | Copyable? | Effort | Coupling notes |
|---|---|---|---|---|
| UI primitives (shadcn/Base UI) | `apps/web/src/components/ui` (~8k) | Yes | Low | Depends only on React, Base UI, cva, tailwind-merge, lucide, gt-react. `standalone-page.tsx` uses `T3Wordmark`, which must go; toast imports contracts. No git or orchestrator ties. |
| Global CSS and theme tokens | `index.css` (2.8k), `themePalette.ts`, `themeCss.ts` | Yes | Low–medium | Tailwind v4. `t3-` identifiers and Electron WCO variants. The "visual trade dress" is protected, so a copied look needs its own identity. |
| Routing setup | `router.ts`, `routes/` (1.5k + generated 1k) | Pattern only | Low | Standard TanStack file routes. The route set is T3's own (threads, PRs, issues, 29 settings pages). |
| Effect-atom state factories | `client-runtime/src/state` (~41k) | Partly | High | Written against `OrchestrationV2*` contracts. 45 of 130 files touch git, PRs or worktrees. The generic helpers (`runtime.ts`, `query.ts`, `revisionedQuery.ts`, `entities.ts`) carry less domain weight. |
| Zustand UI stores | `apps/web/src/*Store.ts` and others (42 files) | Pattern; some files | Low–medium | Per-feature. `composerDraftStore.ts` is tied to T3 attachments and the environment model; `diffPanelStore` and `worktree*Store` are git-specific. |
| RPC core over WebSocket | `client-runtime/src/rpc` (~2.5k) | Yes, with re-typing | Medium | Effect RPC + `Socket.layerWebSocket`, pings, ack windows. Typed by `WsRpcGroup` and waits on T3's server-config stream; needs our own contract. |
| Connection runtime (supervisor, registry, targets) | `client-runtime/src/connection` (~7.3k) | Yes, with trimming | Medium–high | Platform-neutral and shared with mobile. Includes Relay (T3 Connect) and SSH targets, auto-saving of T3 Connect account environments (`connection/layer.ts`), and server-version compatibility for T3's server. |
| Wire contracts | `contracts/src` (~36k; `rpc.ts` 3k, `orchestrationV2.ts` 5.4k) | Reference only | n/a | The thread, turn-item, event and command model is T3's orchestrator. Thread shells carry branch, worktree and PR fields. Not ACP. |
| Thread stream reducer and text-delta streaming | `client-runtime/src/state/threadStream.ts`, `orchestrationV2Projection.ts` (~0.8k) | Pattern; code with re-typing | Medium | Offset-checked append and snapshot→event→delta sequencing are generic ideas. The code is typed on `OrchestrationV2ThreadProjection`. |
| Tool-call presentation (work log) | `client-runtime/src/work-log` (~9.8k) | Partly | Medium | No React. Typed on contracts turn items. `commandLabel.ts` and `t3ToolSentences.ts` are tuned to coding tools and shell commands. |
| Timeline renderer | `MessagesTimeline*`, `Timeline*`, `WorkLog*`, `session-logic.ts` (~13.5k) | Partly | High | Uses `@legendapp/list`. Imports `WorktreeSetupCard`, `diffPanelStore`, `TurnDiffSummary`, PR links, read-aloud and find-in-thread; written against `TimelineEntry`/`OrchestrationV2*`. |
| Approval and user-input UI | `TimelinePendingApprovalRow.tsx`, `ComposerPendingApprovalActions.tsx`, `ComposerPendingUserInputPanel.tsx` and others (~1.8k) | Yes, with re-typing | Low–medium | Small. The kinds (`command`, `file-change`, `file-read`, `permission`, `mcp-elicitation`) and the `runtime-request.respond` command come from T3's orchestrator. |
| Markdown renderer | `ChatMarkdown.tsx`, `markdown/` and others (~6.3k) | Partly | Medium | Relies on a vendored Apache-2.0 fork of `@pierre/words` (WASM). Resolves workspace file paths and PR links. |
| Composer (Tiptap) | `ChatComposer.tsx`, `ComposerPromptEditorTiptap.tsx`, `composerDraftStore.ts` and others (~28k) | Partly | High | Large. Tied to model pickers, provider traits, attachments, queued runs and environment routing. |
| Citation chips | `AssistantCitationChip.tsx`, `AssistantCitationSource.tsx`, `citationProcedure.ts` | Reference | n/a | Cites text in the conversation, not documents with source blocks. |
| ChatView screen shell | `ChatView.tsx` + logic (~6.4k) | No (reference) | n/a | 221 import lines. Branch toolbar, worktree setup, checkpoints, terminals, preview and PR dialogs are woven in. |
| Coding surfaces (PRs, diffs, git actions, terminal, preview, devices) | `pullRequest/`, `DiffPanel`, `GitActionsControl*`, `terminal/`, `preview/`, `browser/`, `device/` (~85k) | Not relevant | n/a | Git-, worktree- and dev-tool-specific. |
| Office/PDF file preview | `components/files/office` (~6k) | Yes | Medium | Carries an extra opencode MIT notice. Uses `@betteroffice/*` and `pdfjs-dist`. |
| Branding | `branding.ts`, `T3Wordmark`, `public/` icons, "T3 Code" strings in 96 files | Must not copy | n/a | `TRADEMARK.md` forbids reuse; replace and add an "unofficial" statement where T3 Code is mentioned. |

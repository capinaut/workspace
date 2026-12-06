# How the web UI reaches Host data

Research for [capinaut/workspace#5](https://github.com/capinaut/workspace/issues/5), part of the web UI map ([#2](https://github.com/capinaut/workspace/issues/2)). It covers facts and trade-offs only. The Client–Host contract is decided elsewhere (G3).

Checked 2026-12-06. Sources pinned for this note:

- npm registry (`npm view <pkg> dist-tags` / `time`) and the published tarballs.
- `automerge/automerge-repo` at [`18ba973`](https://github.com/automerge/automerge-repo/tree/18ba97347f738e07bf987f2020303e87904bc563).
- `automerge/automerge.github.io` (the automerge.org source) at `247df20`.
- `pingdotgg/t3code` (MIT) at [`1c8b5ec`](https://github.com/pingdotgg/t3code/tree/1c8b5ec4d5f443d1ab72b109e086420c9e9f22c3). T3 links below are relative to that commit.
- `effect@4.2.1` and `@effect/platform-browser@4.2.1` / `@effect/platform-node@4.2.1` tarball sources.

## The question in one picture

Every Host runs automerge-repo over a full copy of the data ([ADR 0003](../adr/0003-one-typescript-engine-automerge-on-hosts.md), [SPEC §3.3](../../SPEC.md#33-data-model-and-sync)). The same React UI runs in two places:

1. **The desktop window.** It is an Electron renderer inside the app that embeds the Host engine.
2. **A browser Client.** It is served by a Host and reached over LAN, VPN or relay ([SPEC §3.5](../../SPEC.md#35-connections-487-488)).

There are two ways the UI can get its data:

- **A. Replica in the UI.** The UI runs its own automerge-repo `Repo`, with storage in IndexedDB or in memory. It syncs documents with the Host's `Repo` using the automerge-repo protocol.
- **B. No replica.** The UI calls the Host (queries and commands) and subscribes to change streams. The Host is the only party that touches Automerge.

Hybrids are possible too, for example B for most screens and A only for live co-editing of one prose document.

## (a) automerge-repo in the browser

### Versions (npm, 2026-12-06)

| Package | Version | Notes |
|---|---|---|
| `@automerge/automerge` | `latest` = **3.5.0** (published 2026-09-16) | `next` = 3.6.0-alpha.0. |
| `@automerge/automerge-repo` | **2.5.6** is the newest non-prerelease (2026-05-18) | The `latest` dist-tag points at **2.6.0-alpha.3**. `next` = **3.0.0-beta.0** (2026-11-27). |
| `-storage-indexeddb`, `-network-websocket`, `-network-broadcastchannel`, `-network-messagechannel` | Same as above | `latest` = 2.6.0-alpha.3, `next` = 2.6.0-alpha.5. |

Points to know before choosing a version:

- **The 2.x line on npm is in an odd state.** The `latest` tag points at an alpha (`npm view @automerge/automerge-repo dist-tags`). `main` is at `2.6.0-alpha.5` ([packages/automerge-repo/package.json](https://github.com/automerge/automerge-repo/blob/18ba97347f738e07bf987f2020303e87904bc563/packages/automerge-repo/package.json)).
- **automerge-repo 3.0 replaces the adapter model.** In 3.0, "instead of plugging network and storage adapters straight into the `Repo`, automerge-repo 3.0 talks to a *Sedimentree backend* that owns them, and the first one is built on Subduction" ([automerge.org/blog/2026-november](https://automerge.org/blog/2026-november/)). The 3.0.0-beta.0 `RepoConfig` takes `{ backend, id }` and no longer takes `network`/`storage` (`dist/Repo.d.ts` in the tarball). The blog says of the alpha: "not ready for production yet, and the API may still change" ([same post](https://automerge.org/blog/2026-november/)).
  - Any custom `NetworkAdapter` or `StorageAdapter` written against 2.x is therefore expected to need rework for 3.0.

### WASM bundle size

Automerge's JS package is a Rust core compiled to WebAssembly ([automerge.org/docs/reference/library-initialization](https://automerge.org/docs/reference/library-initialization/)). These sizes were measured from the `@automerge/automerge@3.5.0` tarball:

| Asset | Raw | gzip -9 | brotli q11 |
|---|---|---|---|
| `dist/automerge.wasm` (identical copy in every `wasm_bindgen_output/*` target) | 3,644,225 B (3.5 MiB) | 1,143,961 B (1.09 MiB) | 792,564 B (774 KiB) |
| `wasm_bindgen_output/web/automerge_wasm.js` (JS glue) | 78,448 B | 9,716 B | 8,479 B |
| `automerge_wasm_bg_base64.js` (base64-inlined WASM) | 4,859,005 B | 1,623,967 B | 1,106,771 B |

How the WASM gets loaded:

- The `browser` export condition resolves to `fullfat_bundler.js`, which imports the `.wasm` through the bundler. The plain `import` condition resolves to `fullfat_base64.js`, which inlines the WASM as base64 and costs about 33% more raw bytes (`package.json` `exports`).
- With Vite, the docs require `vite-plugin-wasm` and `vite-plugin-top-level-await`. The alternative is the `/slim` entry points with `initializeWasm(wasmUrl)` ([library-initialization](https://automerge.org/docs/reference/library-initialization/)).
- `@automerge/automerge-repo@2.5.6` adds about 888 KB of unminified `dist/` (ESM + .d.ts). Its runtime dependencies are `bs58check`, `cbor-x`, `debug`, `eventemitter3`, `fast-sha256`, `uuid`, `xstate` (tarball `package.json`). 3.0.0-beta.0 drops `xstate`, `uuid` and `fast-sha256`.

### Storage in the browser: IndexedDB

- `IndexedDBStorageAdapter` stores data in IndexedDB. The database name defaults to `"automerge"` and the object store to `"documents"` ([packages/automerge-repo-storage-indexeddb/src/index.ts](https://github.com/automerge/automerge-repo/blob/18ba97347f738e07bf987f2020303e87904bc563/packages/automerge-repo-storage-indexeddb/src/index.ts)).
- The storage adapter "is safe for concurrent use so you can have multiple tabs pointing at the same storage." Tabs "will not live update" unless a MessageChannel or BroadcastChannel adapter links them; concurrent changes merge on refresh ([automerge.org/docs/reference/repositories/storage](https://automerge.org/docs/reference/repositories/storage/)).
- A `Repo` can run without storage, but it "will be entirely transient and will have to load all its data from remote peers on every restart" ([same page](https://automerge.org/docs/reference/repositories/storage/)).
- Browser eviction applies to any IndexedDB replica ([MDN, Storage quotas and eviction criteria](https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria)):
  - Best-effort storage (the default) can be evicted LRU under storage pressure unless the origin was granted `navigator.storage.persist()`.
  - Chromium and Safari approve or deny `persist()` from interaction history without a prompt. Firefox prompts the user.
  - Safari, with tracking prevention on, deletes script-created data after seven days of browser use without interaction with the origin.

### Network adapters

The networking reference is [automerge.org/docs/reference/repositories/networking](https://automerge.org/docs/reference/repositories/networking/).

- **WebSocket.** It comes as `WebSocketClientAdapter` and `WebSocketServerAdapter` (the server side runs on `ws`, standalone or via an HTTP `upgrade` handler). The docs say "they will both work in a browser or in Node".
  - The client adapter's constructor takes only `(url, retryInterval = 5000)`. It calls `new WebSocket(this.url)` and retries on an interval ([WebSocketClientAdapter.ts L55–L85](https://github.com/automerge/automerge-repo/blob/18ba97347f738e07bf987f2020303e87904bc563/packages/automerge-repo-network-websocket/src/WebSocketClientAdapter.ts#L55-L85)).
  - Frames are CBOR-encoded ([same file](https://github.com/automerge/automerge-repo/blob/18ba97347f738e07bf987f2020303e87904bc563/packages/automerge-repo-network-websocket/src/WebSocketClientAdapter.ts)). The handshake messages are `join` / `peer` / `error`, under protocol version `"1"` ([messages.ts](https://github.com/automerge/automerge-repo/blob/18ba97347f738e07bf987f2020303e87904bc563/packages/automerge-repo-network-websocket/src/messages.ts), [protocolVersion.ts](https://github.com/automerge/automerge-repo/blob/18ba97347f738e07bf987f2020303e87904bc563/packages/automerge-repo-network-websocket/src/protocolVersion.ts)).
- **MessageChannel** is for two `Repo`s in the same browser. **BroadcastChannel** is for tabs. The docs note BroadcastChannel "will in general be quite inefficient because the sync protocol is point-to-point… It's better to use `MessageChannel` if you can" ([networking](https://automerge.org/docs/reference/repositories/networking/)).
- **Custom adapters.** A "network" is "any other instance of `Repo` which I am communicating with by message passing", behind the `NetworkAdapter` interface ([networking](https://automerge.org/docs/reference/repositories/networking/)).
  - SPEC §3.5 wants an inner device-key-authenticated channel (Noise or mutual TLS with pinned keys) inside HTTPS/WebSocket. The stock browser adapter has no hook for that, so a replica on that route would need a custom `NetworkAdapter` (inference from the constructor signature above).

### Syncing with a Node automerge-repo peer

- **One protocol.** Browser and Node run the same `Repo` and the same repo-level messages: `sync`, `request`, `doc-unavailable`, `ephemeral`, `remote-subscription-change`, `remote-heads-changed` ([network/messages.ts](https://github.com/automerge/automerge-repo/blob/18ba97347f738e07bf987f2020303e87904bc563/packages/automerge-repo/src/network/messages.ts)).
- **The docs' setup.** The documented server setup is a Node `Repo` with `NodeFSStorageAdapter` and a WebSocket server adapter ([automerge.org/docs/reference/repositories](https://automerge.org/docs/reference/repositories/)). The Rust implementation `samod` is "wire-compatible with the JavaScript one" ([automerge.org/blog/2026-august](https://automerge.org/blog/2026-august/)).
- **Who gets which documents.** By default a `Repo` "share[s] all documents with all peers" ([packages/automerge-repo/README.md](https://github.com/automerge/automerge-repo/blob/18ba97347f738e07bf987f2020303e87904bc563/packages/automerge-repo/README.md#share-policy)).
  - "The share policy will not stop a document being *requested* by another peer by its `DocumentId`" ([README L106](https://github.com/automerge/automerge-repo/blob/18ba97347f738e07bf987f2020303e87904bc563/packages/automerge-repo/README.md?plain=1#L106)).
  - Gating reads takes `shareConfig: { announce, access }` ([Repo.ts L909–L925](https://github.com/automerge/automerge-repo/blob/18ba97347f738e07bf987f2020303e87904bc563/packages/automerge-repo/src/Repo.ts#L909-L925)). It is marked "experimental API and will very likely change without a major release" ([Repo.ts L815–L823](https://github.com/automerge/automerge-repo/blob/18ba97347f738e07bf987f2020303e87904bc563/packages/automerge-repo/src/Repo.ts#L815-L823); the same wording is in the 2.5.6 `dist/Repo.d.ts`).
- **No write control.** No per-field or per-change *write* authorization exists in automerge-repo. Access control and encryption are Keyhive's job, which SPEC §3.3 lists as pre-alpha.

### Partial sync and loading a document at a time

- **The unit is the document.** A peer only holds what it creates, is announced, or asks for: `repo.find(url)` loads or requests one document and resolves when it is ready ([Repo.ts L561–L582](https://github.com/automerge/automerge-repo/blob/18ba97347f738e07bf987f2020303e87904bc563/packages/automerge-repo/src/Repo.ts#L561-L582)). A browser `Repo` paired with a Host whose `announce` policy returns `false` therefore pulls only the documents the UI opens.
- **Within a document, sync is whole-history.** The Automerge sync protocol exchanges changes until both sides have the same heads. A doc URL can pin heads or a path (`#h1|h2`, `/a/@0/b`), but those are views over a fully loaded document, not partial transfer ([Repo.ts L524–L559](https://github.com/automerge/automerge-repo/blob/18ba97347f738e07bf987f2020303e87904bc563/packages/automerge-repo/src/Repo.ts#L524-L559)).
- **Unloading.** Removing a loaded document from memory is `repo.removeFromCache(documentId)`, marked "`@hidden` this API is experimental and may change" ([Repo.ts L749–L760](https://github.com/automerge/automerge-repo/blob/18ba97347f738e07bf987f2020303e87904bc563/packages/automerge-repo/src/Repo.ts#L749-L760)).
  - Automatic collection of unused documents is in progress: "groundwork for garbage-collecting documents that nobody is using: weak caches" ([automerge.org/blog/2026-september](https://automerge.org/blog/2026-september/), repo PR #736).
- **3.0 loading.** "Each document loads with a single storage read, and many documents load in parallel", and `Repo.query()` returns an observable ([automerge.org/blog/2026-november](https://automerge.org/blog/2026-november/)).

### Memory with many documents

- **No published per-document figure.** Automerge does not publish a per-document memory figure. Its own stated scale target is Patchwork, "in which users can load low thousands of Automerge documents at a time" ([automerge.org/blog/2026-july](https://automerge.org/blog/2026-july/)).
- **What has improved.** Hexane v1 made save/load "2–9× faster" and "raises the ceiling on… how many documents they can have open at once" ([blog/2026-august](https://automerge.org/blog/2026-august/)). The repo gained a memory profiling harness ([same post](https://automerge.org/blog/2026-august/)).
- **Local measurement.** This is indicative only, not a browser benchmark. Setup:
  - Node 26.13, `@automerge/automerge@3.5.0` alone (no repo, no sync state), `--expose-gc`.
  - Each document was a small map plus a 5,000-character text field built in 20 changes.
  - The text was repetitive, so the saved size is unrealistically small: about 640 B per document.
  - Results:

  | Documents loaded | RSS growth | JS heap growth |
  |---|---|---|
  | 100 | 42.9 MB (includes one-time WASM instantiation) | 2.1 MB |
  | 1,000 | 98.1 MB | 11.3 MB |
  | 3,000 | 194.6 MB | 31.7 MB |

  The marginal cost was about 48 KB RSS per loaded document (1,000 → 3,000). Real notes with real histories will cost more, and automerge-repo adds handles and per-peer sync state on top.

## (b) No replica: the UI calls the Host and subscribes

### Effect 4 status

- **Released and LTS.** `effect` 4.0.0 was published 2026-10-01. The current `latest` is **4.2.1** (2026-12-06). `@effect/platform-browser` and `@effect/platform-node` are at 4.2.1 (npm `time`). The package README says: "Effect 4.x is a long-term support (LTS) release, with at least three years of bug and security fixes" (`effect@4.2.1` README). It requires TypeScript ≥ 5.9 and Node ≥ 22.19 (same README). The capinaut repo pins `typescript` 5.9.3 and `node >=22.18` ([package.json](../../package.json)), one patch release below Effect's Node floor.
- **Where RPC lives.** In v4, RPC ships inside `effect` as `effect/rpc`, alongside `effect/socket`, `effect/http` and `effect/reactivity` (README: "functionality that previously lived in separate packages ships inside `effect` under the `effect/*` namespaces, including `http`, `http-api`, `rpc`…"). The npm package `@effect/rpc` (`latest` 0.76.2) is the Effect 3 line: its peer dependency is `effect ^3.22.1`.
- **RPC is "unstable".** Every `effect/rpc` module is tagged `@stability unstable` (`src/rpc/index.ts`). The [migration guide](https://github.com/Effect-TS/effect/blob/main/MIGRATION.md) defines the tiers:
  - Unstable "means an API may receive new features in patch releases and breaking changes in minor releases."
  - Experimental allows breaks across patches.
  - Untagged or stable APIs follow strict semver.
  - Modules in packages other than `effect` are currently all unstable.

### What `effect/rpc` provides (4.2.1 source)

- **Definitions.** `Rpc.make(tag, { payload, success, error, stream })` defines a call. "`stream: true` wraps the success and error schemas in a stream schema" (`src/rpc/Rpc.ts` around L970–L1030). `RpcGroup` collects calls into a typed contract shared by client and Host.
- **Transports.** Client side (`src/rpc/RpcClient.ts`):
  - `makeProtocolSocket` / `layerProtocolSocket` over `effect/socket` WebSocket, with `pingInterval` (default 5 s), `pingTimeout`, `retryTransientErrors` and `retryPolicy`.
  - `makeProtocolHttp`.
  - `makeProtocolWorker`.
  - Host side (`src/rpc/RpcServer.ts`): `makeProtocolWebsocket`, `makeProtocolWithHttpEffectWebsocket` (mount on an existing HTTP router), `makeProtocolHttp`, `makeProtocolStdio`, `makeProtocolWorkerRunner`.
- **Wire messages.** Client to Host: `Request`, `Ack`, `Interrupt`, `Eof`, `Ping`. Host to client: `Chunk`, `Exit`, `Defect`, `ClientProtocolError` (`src/rpc/RpcMessage.ts`). Streams send `Chunk`s, which the client `Ack`s; T3 Code builds byte/ack windows on top of this (below).
- **Serialization.** JSON, NDJSON, JSON-RPC 2.0, NDJSON-RPC and SchemaBinary (`src/rpc/RpcSerialization.ts` header).
- **React.** `effect/reactivity` has `Atom`, `AtomRpc`, `AsyncResult`. `@effect/atom-react@4.2.0` binds them to React 19 (peer dependency `react >=19 <20`, `effect ^4.2.0`).
- **MessagePort transport.** In the browser, `@effect/platform-browser` `BrowserWorker.layer(spawn)` accepts a `Worker`, `SharedWorker` **or `MessagePort`**, and `BrowserWorkerRunner` can serve over a `MessagePort` (`src/BrowserWorker.ts`, `src/BrowserWorkerRunner.ts`). `@effect/platform-node@4.2.1` has `worker_threads` / `child_process` runners, but no adapter for Electron's `MessagePortMain` (no match for "electron" or "MessagePortMain" in its `src/`).

### What B moves to the Host

The Host has to own several things:

- view-shaped queries (Dossier, Inbox, Harness session transcript);
- change feeds per view;
- commands for every edit, including prose;
- resuming after a dropped connection.

Prose editing with merge-as-text (SPEC §3.3) then needs either operations sent as commands or a hybrid (see Trade-offs).

## (c) How T3 Code's web client talks to its server

T3 Code uses approach B throughout, on the same Effect version family this project picked.

- **Stack.** The workspace catalog pins `effect: 4.2.0` and `@effect/atom-react: 4.2.0` ([pnpm-workspace.yaml L48, L77](https://github.com/pingdotgg/t3code/blob/1c8b5ec4d5f443d1ab72b109e086420c9e9f22c3/pnpm-workspace.yaml#L48)).
- **One typed contract.** `packages/contracts/src/rpc.ts` defines **274** `Rpc.make` calls, **34** of them `stream: true`, gathered into `WsRpcGroup` ([rpc.ts L2690](https://github.com/pingdotgg/t3code/blob/1c8b5ec4d5f443d1ab72b109e086420c9e9f22c3/packages/contracts/src/rpc.ts#L2690)). Examples:
  - `subscribeShell` (list of projects and threads) and `subscribeThread` (one Harness session) are streaming RPCs ([rpc.ts L2443–L2458](https://github.com/pingdotgg/t3code/blob/1c8b5ec4d5f443d1ab72b109e086420c9e9f22c3/packages/contracts/src/rpc.ts#L2443-L2458)).
  - There are many `subscribe*` feeds: server config, VCS status, terminal metadata, auth access and others ([rpc.ts L774–L789](https://github.com/pingdotgg/t3code/blob/1c8b5ec4d5f443d1ab72b109e086420c9e9f22c3/packages/contracts/src/rpc.ts#L774-L789)).
- **Snapshot, then sequenced deltas, with resume.**
  - **Shell stream.** Items are `snapshot`, `cursor`, `synchronized`, `snapshot-required`, `project.updated`, `thread.updated` and so on, each carrying a `sequence` ([orchestrationV2.ts L2860ff](https://github.com/pingdotgg/t3code/blob/1c8b5ec4d5f443d1ab72b109e086420c9e9f22c3/packages/contracts/src/orchestrationV2.ts#L2860)). An HTTP snapshot route answers `resumeFrom` with `resumable: true` when the socket can replay from that cursor ([orchestrationV2.ts L2851–L2857](https://github.com/pingdotgg/t3code/blob/1c8b5ec4d5f443d1ab72b109e086420c9e9f22c3/packages/contracts/src/orchestrationV2.ts#L2851-L2857)).
  - **Thread stream.** It sends a `snapshot` (projection plus history cursor), then `event` items and `text-delta` items carrying an offset and chunk ([orchestrationV2.ts L4906–L4968](https://github.com/pingdotgg/t3code/blob/1c8b5ec4d5f443d1ab72b109e086420c9e9f22c3/packages/contracts/src/orchestrationV2.ts#L4906-L4968)).
- **Transport.**
  - **Client.** The client runtime builds `Socket.layerWebSocket(url, { openTimeout, headers })` → `RpcClient.makeProtocolSocket` → `RpcSerialization.layerJson` ([client-runtime/src/rpc/session.ts L436–L540](https://github.com/pingdotgg/t3code/blob/1c8b5ec4d5f443d1ab72b109e086420c9e9f22c3/packages/client-runtime/src/rpc/session.ts#L436-L540)).
  - **Its own additions.** It wraps the socket for frame parts, idle-only pings and an ack window (`DEFAULT_SOCKET_ACK_WINDOW = 4`, [shared/src/socketFrameParts.ts L9](https://github.com/pingdotgg/t3code/blob/1c8b5ec4d5f443d1ab72b109e086420c9e9f22c3/packages/shared/src/socketFrameParts.ts#L9)). It also turns off Effect's own retry and ping in favour of these ([session.ts L447–L456](https://github.com/pingdotgg/t3code/blob/1c8b5ec4d5f443d1ab72b109e086420c9e9f22c3/packages/client-runtime/src/rpc/session.ts#L447-L456)).
  - **Ping timeout.** "A server busy for a few seconds stops answering pings. Allow 15 seconds" ([rpc/protocol.ts](https://github.com/pingdotgg/t3code/blob/1c8b5ec4d5f443d1ab72b109e086420c9e9f22c3/packages/client-runtime/src/rpc/protocol.ts)).
- **The server side.**
  - **Route and auth.** One `GET /ws` route checks the orchestration protocol version (HTTP 426 if the client is too old) and authenticates the upgrade. It then runs `RpcServer.makeProtocolWithHttpEffectWebsocket` with JSON serialization and per-session `RpcAuthorization` scopes ([apps/server/src/ws.ts L4711–L4790](https://github.com/pingdotgg/t3code/blob/1c8b5ec4d5f443d1ab72b109e086420c9e9f22c3/apps/server/src/ws.ts#L4711-L4790)).
  - **Authorization in the contract.** The client group adds `RpcScopeAuthorization` middleware ([clientGroup.ts L66–L72](https://github.com/pingdotgg/t3code/blob/1c8b5ec4d5f443d1ab72b109e086420c9e9f22c3/packages/client-runtime/src/rpc/clientGroup.ts#L66-L72)).
- **No replica, only caches and an outbox.**
  - **Client state.** It lives in `effect/reactivity` atoms with idle TTLs. Some query results are persisted (web: one IndexedDB row per cached query) and re-served before the fresh answer arrives ([client-runtime/src/state/runtime.ts L899–L911](https://github.com/pingdotgg/t3code/blob/1c8b5ec4d5f443d1ab72b109e086420c9e9f22c3/packages/client-runtime/src/state/runtime.ts#L899-L911)).
  - **Offline edits.** Edits made while offline go to a retrying outbox, with backoff capped at 16 s ([state/threadOutbox.ts L20–L26](https://github.com/pingdotgg/t3code/blob/1c8b5ec4d5f443d1ab72b109e086420c9e9f22c3/packages/client-runtime/src/state/threadOutbox.ts#L20-L26)).
- **The same client code on the phone.** The Expo app depends on `@t3tools/client-runtime`, `effect` and `@effect/atom-react` ([apps/mobile/package.json L58, L75, L85](https://github.com/pingdotgg/t3code/blob/1c8b5ec4d5f443d1ab72b109e086420c9e9f22c3/apps/mobile/package.json#L58)). The RPC client therefore runs on Hermes without WebAssembly.
- **The desktop window uses the same path as a remote browser.**
  - **Separate process.** The Electron main process spawns the T3 Code server as a separate process: `process.execPath` with `ELECTRON_RUN_AS_NODE=1`, bootstrap data on fd 3 ([apps/desktop/src/backend/DesktopBackendConfiguration.ts L567–L589](https://github.com/pingdotgg/t3code/blob/1c8b5ec4d5f443d1ab72b109e086420c9e9f22c3/apps/desktop/src/backend/DesktopBackendConfiguration.ts#L567-L589)). It waits for loopback HTTP readiness ([DesktopBackendManager.ts L686–L701](https://github.com/pingdotgg/t3code/blob/1c8b5ec4d5f443d1ab72b109e086420c9e9f22c3/apps/desktop/src/backend/DesktopBackendManager.ts#L686-L701)).
  - **Connecting.** The preload exposes `desktopBridge` via `contextBridge`, including `getLocalEnvironmentBootstraps` ([apps/desktop/src/preload.ts L109, L155](https://github.com/pingdotgg/t3code/blob/1c8b5ec4d5f443d1ab72b109e086420c9e9f22c3/apps/desktop/src/preload.ts#L109)). The web app uses it to get `httpBaseUrl`, `wsBaseUrl` and a `bootstrapToken`, exchanges the token for a bearer session, and then connects like any remote client ([apps/web/src/connection/platform.ts L527–L560](https://github.com/pingdotgg/t3code/blob/1c8b5ec4d5f443d1ab72b109e086420c9e9f22c3/apps/web/src/connection/platform.ts#L527-L560)).
  - **What IPC is for.** The preload's 117 `ipcRenderer.invoke` calls serve desktop-only features, not data.

## (d) What ADR 0003 implies or leaves open

### What it fixes

- One Host engine program on Effect 4. The desktop "embeds it ('engine + window'), never a separate code path." There is one React UI "shown in the window and served to browsers" ([ADR 0003](../adr/0003-one-typescript-engine-automerge-on-hosts.md)).
- Automerge runs "on every Host". A Host "stores a full copy"; a Client is "a screen onto a Host" ([SPEC §3.2](../../SPEC.md#32-hosts-clients-and-the-network-487), [GLOSSARY](../../GLOSSARY.md)).
- The phone has no sync engine. It gets Host-made snapshots and an offline command queue, applied by a Host, with stale actions becoming conflict items. There are two reasons: "Its JS build needs WebAssembly, which Hermes lacks, **and** the phone doesn't need a replica" (ADR 0003, SPEC §3.7).
- The iPhone "shares contracts and client code with the web UI" ([SPEC §3.8](../../SPEC.md#38-stack-per-platform-488)).

### What it leaves open for the browser

- **The browser is not mentioned.** ADR 0003 decides Hosts and the phone only.
  - The phone's *technical* reason (no WASM in Hermes) does not apply to browsers.
  - The *product* reason ("doesn't need a replica") is not argued for the browser either way.
- **A browser replica would be a new role.** It would be a Client holding a partial Automerge copy, a third role beside "Host (full copy)" and "Client (screen)". Several Host rules would then have to reach it:
  - **Permanent deletion.** It is "a signed purge instruction to every Host" (SPEC §3.3). A browser IndexedDB copy would also hold the purged history, and the ADR names only Hosts as recipients.
  - **Agent proposes, analyst signs.** Thesis and Decision changes take effect only on signature, and harness writes become Update Proposals (SPEC §3.3, GLOSSARY). With a replica, the browser's writes reach the Host as already-merged Automerge changes.
    - automerge-repo has no write authorization: `access` gates reads per document and is experimental.
    - Automerge "authors" are self-declared until signatures land ("The second half… will be signatures for provenance and revocation", [blog/2026-september](https://automerge.org/blog/2026-september/)).
    - Enforcement would have to happen after the merge on the Host, or the browser would have to be restricted to some document types.
  - **Conflict items.** Concurrent field writes from a browser replica surface on the Host like any other peer's, via `getConflicts`. That part works unchanged.
  - **Data at rest.** SPEC relies on OS disk encryption on Hosts. Browser IndexedDB on an arbitrary machine is outside that assumption.
- **Shared client code.** The phone needs a Host query and snapshot API anyway. If the browser and window used a replica, the shared web/phone client code would have two data paths. If they use RPC, the phone and browser share one contract, as T3 Code's mobile and web do.
- **Transport.** Either option rides the SPEC §3.5 transport (HTTPS/WebSocket outside, Noise or mTLS inside, still **Open**).
  - Neither stock adapter speaks that inner layer.
  - With A, you write a custom automerge-repo `NetworkAdapter`.
  - With B, you wrap `effect/socket`'s `Socket`, as T3 Code already wraps it for framing.

### What it leaves open for the desktop window: same process or IPC

- **What "same process" can and cannot mean.** SPEC §3.1 draws "Desktop UI ◄── same process ──► Host engine". In Electron:
  - every `BrowserWindow` renderer is its own OS process;
  - the renderer "has no direct access to `require` or other Node.js APIs" by default ([electronjs.org/docs/latest/tutorial/process-model](https://www.electronjs.org/docs/latest/tutorial/process-model)).

  So the window can never share a JS heap with the engine. "Same process" can only describe where the engine runs (main process vs a child), and some IPC or socket always sits between the UI and the engine.
- **Where the engine can run:**
  1. **The Electron main process.** Electron warns: "Under no circumstances should you block this process… your entire app will freeze". For CPU-heavy work, "make use of worker threads… (as a last resort) spawn a dedicated process" ([tutorial/performance](https://www.electronjs.org/docs/latest/tutorial/performance)).
  2. **A `utilityProcess`.** It is "a child process with Node.js and Message ports enabled", the "equivalent of `child_process.fork`" ([api/utility-process](https://www.electronjs.org/docs/latest/api/utility-process)). It is recommended for "untrusted services, CPU intensive tasks or crash prone components", and "can establish a communication channel with a renderer process using" MessagePorts ([process-model](https://www.electronjs.org/docs/latest/tutorial/process-model)).
  3. **A Node child via `ELECTRON_RUN_AS_NODE`.** This is T3 Code's choice (above).
- **How the window can reach the engine:**
  - **Loopback WebSocket.** Byte-for-byte the browser path, as in T3 Code. It matches "never a separate code path" most literally. Cost: a local port and token bootstrap.
  - **MessagePort.** A main-created port is handed to the renderer with `webContents.postMessage`; `send`/`invoke` cannot transfer ports. Main-side ports are `MessagePortMain` with Node-style events ([tutorial/message-ports](https://www.electronjs.org/docs/latest/tutorial/message-ports)).
    - automerge-repo's `MessageChannelNetworkAdapter` and Effect's `BrowserWorker` both accept a DOM `MessagePort` on the renderer side.
    - The engine side would need an adapter for `MessagePortMain`, since none exists in `@effect/platform-node@4.2.1`.
  - **`contextBridge` + `ipcRenderer.invoke`.** Request/response only. T3 Code keeps this for desktop-only features.

## Trade-offs

| | A. Replica in the UI (automerge-repo in browser/window) | B. No replica (Effect RPC + streams) |
|---|---|---|
| Download | +774 KiB brotli / +1.09 MiB gzip of WASM, plus the repo and its dependencies; bundler WASM plugins needed | No WASM. Effect is already the Host's dependency |
| Offline in the browser | Reads and edits work offline if IndexedDB survives eviction | Needs a cache and outbox, as in T3 Code; edits queue as commands (the phone model) |
| Prose co-editing | Native: text CRDT merges in the UI | Needs a text-op protocol, or a hybrid with a replica for that one document |
| Host rules (signing, proposals, purge, authorship) | Enforced after the merge; purge must reach Client copies too; authors unsigned until Automerge signatures ship | Enforced before applying: every write is a command the Host validates |
| Shape of data in the UI | Raw documents; the UI builds views (Dossier, Inbox) from many docs, and memory grows with documents opened | View-shaped snapshots and deltas built by the Host; the UI loads only what is on screen |
| Read access control | `shareConfig.access`, per document, experimental | Per-call authorization middleware (T3 Code: scopes per session) |
| Phone parity | Phone cannot use this path (Hermes has no WASM); two data paths in shared client code | One contract for window, browser and phone |
| API stability | automerge-repo 2.x stable tag is odd; 3.0 replaces adapters with a Sedimentree backend (beta) | `effect/rpc` is `@stability unstable`: breaking changes allowed in minor releases |
| Precedent | Automerge's own apps (Patchwork) | T3 Code (desktop, web, mobile) on Effect 4.2 RPC |

## Open questions for G3

- Does the browser Client need offline edits, or only reads with an outbox, as the phone has?
- Is live prose co-editing of one note across two Clients in v1? If yes, is that the one place for a hybrid?
- Where does the engine run in the desktop app: main process, `utilityProcess` or Node child? Does the window use loopback WebSocket (one code path) or MessagePort?
- Should the purge instruction and the signing rules ever have to reach a Client copy? If not, option A is limited to read-only or non-Thesis documents.

## Not checked

- Browser-side memory of automerge-repo (the measurement above is Node, Automerge only).
- Real WASM instantiation time on low-end hardware.
- Effect RPC bundle size after tree-shaking.
- Whether `samod`'s "bind a transport to an authenticated peer ID" ([blog/2026-september](https://automerge.org/blog/2026-september/)) has a JS counterpart.

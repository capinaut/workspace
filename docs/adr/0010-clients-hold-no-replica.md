# 0010. Clients hold no replica; they use one typed contract to a Host

- **Status:** Accepted, 2026-12-07
- **Sources:** [workspace#5](https://github.com/capinaut/workspace/issues/5) (research), [workspace#10](https://github.com/capinaut/workspace/issues/10) (decision)

Every Host keeps a full Automerge copy (ADR 0003), but **no Client does**: not the browser, not the iPhone, and not the desktop window, which is a Client of the engine it embeds. A Client talks to one Host through **one typed contract over one WebSocket**: subscriptions that send a snapshot and then numbered updates (resumable after a drop, with live session text as deltas), and commands. Commands never name an author; the Host adds who and which device from the authenticated connection. The note editor sends text changes made against a known version, and the Host applies them to the Automerge text. We chose this so that only Hosts ever write the data (one place to enforce authorship, the agent's read-only areas, signing and purge), so that adding a Client on any route is one more connection rather than one more sync peer, and because the browser would otherwise download about 774 KiB (brotli) of WebAssembly and keep an evictable partial copy.

## Considered options

- **automerge-repo in the browser** (a replica in the UI): editing would keep working offline and the editor could bind straight to Automerge. Rejected because it makes the browser a new "Client with a partial copy" role that the purge, signing and Update Proposal rules don't cover, Automerge has no write authorization, read gating and unloading are experimental, each document syncs its whole history, and IndexedDB can be evicted.
- **A replica in the desktop window only:** two code paths for one web UI.

## Consequences

- The contract is a shared package built on `effect/rpc`, which is tagged unstable, so Effect versions are pinned exactly. T3 Code (no replica; snapshot plus sequenced deltas with resume) is the reference.
- The Host keeps a short buffer of numbered updates per subscription and computes each view once for all its subscribers.
- A disconnected browser shows that it is disconnected and pauses editing; an offline queue of edits, sent on reconnect, arrives with Many devices (slice 6), like the phone's command queue. A Field Note that isn't saved yet isn't on the Host at all, so its text stays on the Client and can still be written while disconnected.
- Moving from loopback (slice 1) to the VPN, local network or relay routes (SPEC §3.5) changes the address and the sign-in (a paired device key instead of a one-time token), not the contract. Slice 1 therefore authenticates every connection, gives every command a request id so retries are safe, and versions every text change.
- Typing over a slow link echoes locally and is confirmed by the Host a moment later; speed work comes after v1's slices prove the shape.

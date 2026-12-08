# Client–Host contract

These decisions come from three tickets:
- **The contract:** [Client–Host contract for the first slice](https://github.com/capinaut/workspace/issues/10), recorded in [ADR 0010](../adr/0010-clients-hold-no-replica.md);
- **Host-only actions:** [What differs between the browser Client and the desktop window, screen by screen](https://github.com/capinaut/workspace/issues/25);
- **The facts behind them:** [How the web UI reaches Host data](https://github.com/capinaut/workspace/issues/5).

The diagrams are on [`prototype/client-host-contract`](https://github.com/capinaut/workspace/tree/prototype/client-host-contract/prototypes/client-host-contract).

![Contract](images/contract.png)

## No replica in any Client

- **No Client keeps a copy of the data:** not the browser, not the iPhone app, not the desktop window. Automerge runs on Hosts only.
- **The note editor sends text changes,** each made against a known version, and the Host applies them.
- **Adding a Client on any route** (LAN, VPN or relay) is one more connection on the same contract. Only the address and the sign-in change.

## One typed contract

- **One typed Effect RPC contract over one WebSocket per Host,** in `packages/contracts` ([Codebase](codebase.md)). Effect versions are pinned exactly, because `effect/rpc` is tagged unstable.
- **Subscriptions** start with a snapshot, then send numbered updates, and resume after a drop. Live session text streams as deltas. T3 Code's approach is the reference.
- **Commands never carry an author.** The Host adds who and which device from the authenticated connection, and attributes harness writes to the session.
- **The Host computes citation health** through the gateway, and rechecks a note's citations every time the note changes, with results cached per source.
- **Every connection has capabilities.** When an action isn't allowed on a connection, the contract gives a typed answer: "do this on the Host", naming the Host (see below).

### Built into slice 1, so remote Clients stay cheap

- **Every connection is authenticated,** never "it's loopback, so trust it".
- **Every command carries a request id,** so a retry over a flaky network doesn't create two Dossiers.
- **Every text change says which version it was made against.**
- **Nothing assumes the Client and the Host share a disk.**

![Slice 1 and remote Clients](images/remote.png)

- **Slice 1** listens on loopback only, with a one-time token opened in the browser.
- **Slice 6** is done when a phone on mobile data and a browser on another network both use a Host through the relay on the unchanged contract, and a dropped connection resumes without a full reload.
- **Speed targets come later,** as separate work.

## Host-only actions

A Host can be a server with no desktop, so the line isn't between desktop and browser. It's whether you are **on the Host itself**. A **Host-only action** adds access or code to a Host, or needs that machine. Every other action works from any Client.

| Action | Host's own window or command line | Browser on the same machine (token) | Browser or phone elsewhere (paired) |
| --- | --- | --- | --- |
| Read; write notes and Field Notes; cite | ✓ | ✓ | ✓ |
| Sign a Thesis or Update Proposal; log a Decision | ✓ | ✓ | ✓ |
| Start, answer, message or stop a Harness session | ✓ | ✓ | ✓ |
| Turn a plugin on or off; revoke a device | ✓ | ✓ | ✓ |
| Import a CSV (upload); export `.xlsx` or a memo (download) | ✓ | ✓ | ✓ |
| Harness sign-in and setup | ✓ | ✓ | on the Host |
| Install, update or remove a plugin | ✓ | ✓ | on the Host |
| Add or change Data Provider keys | ✓ | ✓ | on the Host |
| Pair a new device; first run | ✓ | ✓ | on the Host |
| Folder shortcuts: open the research folder, reveal in Finder, open in editor | ✓ (window) | ✓, opened by the Host on its own screen | "Copy path" |

- **A browser on the Host's own machine,** signed in with the one-time token, counts as on the Host, folder shortcuts included. A server Host with no screen doesn't offer the folder shortcuts.
- **A Host-only action stays visible** with a small ⌂ mark and a dashed button. Clicking it explains where and how: for example "Install it on studio-mac itself: open Capinaut on studio-mac → Settings → Plugins", or for a server Host, `capinaut plugins install <name>`. Host-only Settings sections show read-only with the same note. A Host-only action is never hidden and never a dead button.
- **Signing from elsewhere** needs only the paired device key. Every signature is stamped with who and which device, and a revoked device can't sign. There is no extra confirmation step.
- **Capinaut never touches harness logins.** A Host whose harness isn't signed in says "sign in on <Host> itself" ([Harness sessions](sessions.md#starting-a-session)).

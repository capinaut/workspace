# Prototype: Client–Host contract (throwaway)

Diagrams shown while deciding [workspace#10](https://github.com/capinaut/workspace/issues/10). Not merged; the decision lives in ADR 0010 and the issue's resolution comment.

- `contract.html` / `contract.png`: the slice 1 contract. The browser holds no copy of the data; commands and subscriptions go over one WebSocket to the Host engine, which reaches providers through the gateway.
- `remote.html` / `remote.png`: what changes when Clients connect over the internet (slice 6). Only the address and the sign-in change; the contract stays the same.

The HTML uses T3 Code theme variables; the PNGs were rendered with plain fallbacks.

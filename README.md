# Trigger Protocol

A valid approval makes an action available. The operator can still leave it undone.

## Try the human trigger

From the source repository, use a private POSIX terminal with Node.js 18+ and Python 3 installed.

```sh
git clone https://github.com/mowdmd/trigger-protocol.git
cd trigger-protocol
git checkout trigger-mcp-proxy-v0.3.0-rc.2
npm ci
npm run demo:human
```

The demo proposes one harmless greeting. Inspect the target, tool and arguments.
Type the displayed execution phrase to send it, reject to retire the receipt,
or press Enter to defer. Each run creates a new temporary approval. The operator
uses the controlling terminal while the agent speaks MCP on standard input.

For the unattended execution and replay checks, run `npm run demo`.

The demo uses a temporary Ed25519 key and a local MCP server with a harmless
`hello` tool. It runs three calls and checks all three outcomes.

```text
Changed arguments: blocked
Approved arguments: Hello, Trigger.
Repeated approval: blocked
```

## npm release candidate

The release candidate is available from its GitHub tag. Install it in your project and verify its CLI and packaged demo:

```sh
npm install https://github.com/mowdmd/trigger-protocol/archive/refs/tags/trigger-mcp-proxy-v0.3.0-rc.2.tar.gz
npx trigger-mcp-proxy --help
npm --prefix node_modules/trigger-mcp-proxy run demo
```

## How it works

| Record | What it captures |
| --- | --- |
| Proposal | The target, operation and digest of the proposed input |
| Decision | Who approved, rejected, deferred or requested a revision to that proposal |
| Trigger Receipt | A signed, expiring authorization for one approved invocation |
| Execution and Outcome | What the executor attempted and what it can substantiate afterward |

The verifier checks the signature, compares the receipt against the configured
target and policy, resolves the decision and authority, and claims the receipt
in a replay store. An authorization event records permission to forward. The
executor records the result of the operation separately.

## Integrate an executor

- **MCP over stdio.** Use `trigger-mcp-proxy --mode enforce` with a trusted public
  key, receipt, trust snapshot, and replay directory. The [execution profile](protocol/execution-profile.md)
  includes the command and describes the operator-controlled inputs.
- **Other transports.** Use the profile's invocation digest and verifier at the
  service that performs the operation. The [reference implementation](protocol/execution-gate.mjs)
  accepts trust and replay callbacks so an adapter can use its own backend.
- **Existing integrations.** The stdio adapter still supports `observe` and
  legacy `gate` mode. See the [compatibility guide](mcp-proxy/README.md) for
  their verification rules.

With `--reload-receipt`, the operator can atomically replace the receipt between calls in one enforce session. For multiple proxy hosts, configure one SSH-backed SQLite ledger. It atomically consumes approvals and records executor-confirmed outcomes for later lookup. Setup and recovery are described in the [execution profile](protocol/execution-profile.md).

## Specification and verification

- [Execution profile](protocol/execution-profile.md)
- [Record semantics](SPEC.md)
- [Threat model](THREAT_MODEL.md)
- [Conformance vectors](conformance/CONFORMANCE.md)
- [Roadmap](ROADMAP.md)

From the source checkout, run `npm test` for the Node suite and demo. Python conformance checks are listed
in the [conformance guide](conformance/CONFORMANCE.md).

[CC0 1.0](LICENSE)

In human-trigger mode, rejection and deferral also pause further reviews of
the same target and tool. An operator can reopen review from the terminal.
See the [human trigger recovery procedure](protocol/execution-profile.md#human-trigger).

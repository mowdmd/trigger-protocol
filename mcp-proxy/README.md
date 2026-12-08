# trigger-mcp-proxy

A schema-validated stdio middleware that inserts a Trigger Protocol authorization boundary between an existing MCP client/agent and MCP server.


For new deployments, use [execution profile v1](../protocol/execution-profile.md)
with `--mode enforce`. Run `npm run demo` from the checkout to try the complete
signed approval flow. This guide covers the original `observe` and `gate` modes.

## Install / run

Once published:

```bash
npx trigger-mcp-proxy -- npx -y <your-mcp-server> <args>
```

No global installation is required.

The proxy uses the upstream process's stdin/stdout as the MCP JSON-RPC stream and keeps its own diagnostics on stderr.

## The important distinction

The default is **observe mode** because it must be possible to insert the proxy into an existing agent environment without changing behavior.

Observe mode is **not authorization**.

For an actual enforcement boundary, use **gate mode**:

```bash
npx trigger-mcp-proxy \
  --mode gate \
  --receipt ./trigger-receipt.json \
  -- npx -y <your-mcp-server> <args>
```

Gate mode forwards a `tools/call` only when the supplied Trigger Receipt authorizes that concrete invocation.

## What gate mode verifies

The receipt must:

- use the Trigger Protocol core format (`trigger/0.2`) or the compatible experimental trust-layer format (`trigger/0.3`);
- contain the required authorization-event fields, including `proposal_hash`;
- not be expired;
- not be explicitly revoked;
- use `action: "mcp.tools/call"`;
- contain a valid non-empty `scope` that covers the requested tool (string for `trigger/0.2`; string or non-empty string array for `trigger/0.3`);
- contain the MCP extension with an exact non-empty `tool_name`;
- contain `arguments_sha256` and match the canonical-JSON SHA-256 of the requested arguments.

Malformed, missing, or mismatched bindings are rejected; they are never treated as absent optional checks.

When signature enforcement is enabled, the proxy additionally verifies the experimental Ed25519 signature profile and the configured trusted public key. Signature verification authenticates receipt integrity; it does not establish authority by itself.

An unauthorized request is **blocked before it reaches the upstream MCP server** and receives JSON-RPC error `-32001`.

The proxy never turns an AI recommendation into authority.

## Receipt is evidence, not authority

The proxy does not mint, infer, or broaden authority.

A receipt says which proposal, proposal hash, decision, actor, authority, action, and scope are being presented at the execution boundary. The deployment still needs a trust layer capable of establishing that those references are legitimate.

The proxy validates the receipt artifact and invocation binding locally. It does **not** dereference `decision_id` to prove that the referenced Decision has `decision: "approve"`, nor does it independently establish that the actor held the referenced authority. Those checks remain deployment trust-layer responsibilities, as required by the core specification.

Consequently, gate mode should be understood as a **receipt and invocation enforcement point**, not a universal identity or governance verifier.

## Exact invocation binding

For consequential tools, the MCP adapter requires the receipt to bind to the exact tool and arguments:

```json
{
  "action": "mcp.tools/call",
  "scope": "delete_file",
  "proposal_hash": "sha256:<proposal-content-hash>",
  "extensions": {
    "https://trigger-protocol.org/ns/mcp-proxy": {
      "tool_name": "delete_file",
      "arguments_sha256": "<sha256 of canonical JSON arguments>"
    }
  }
}
```

Arguments are hashed from canonical JSON with object keys sorted recursively.

For `trigger/0.3`, `scope` may be an array, but the current adapter still requires one exact `tool_name` and one exact arguments hash for each `tools/call`. Array scope does not expand that concrete binding to multiple tools or invocations.

## One-minute demo

From the repository root:

```bash
npm test

npx trigger-mcp-proxy \
  --mode gate \
  --receipt ./examples/mcp-demo-receipt.json \
  -- node ./examples/mcp-demo-server.mjs
```

Then send:

```json
{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"hello","arguments":{"name":"Trigger"}}}
```

The included demo server exposes a harmless `hello` tool. The example receipt authorizes exactly `hello` with the demo invocation arguments.

The optional `nonce` field is an identifier carried by the receipt; it is consumed only when `--replay-dir` is configured. That opt-in local store prevents reuse across requests and process restarts; distributed replay prevention remains a deployment responsibility.

## Security boundary

The proxy answers one narrow question:

> Was this concrete MCP action presented with a structurally valid Trigger Receipt whose scope, exact tool, and exact arguments cover this invocation before it reached the upstream server?

Without `--trust-state`, it does not independently resolve whether the referenced proposal hash matches a separately stored proposal, whether the referenced Decision was actually an approval, or whether the named actor truly held the authority; those remain deployment trust-layer checks.

It does not answer:

- whether the underlying decision was substantively correct;
- whether the organization chose a good policy;
- whether an identity is genuine;
- whether an MCP tool itself is safe;
- whether a human should have approved the proposal.

Those are separate governance and trust layers.

## Scope

The current adapter gates `tools/call`. Other MCP methods pass through unchanged.

Future adapter profiles can extend the same boundary to additional consequential operations.

## Development

```bash
npm test
node bin/trigger-mcp-proxy.mjs --help
npm pack --dry-run
```

See [the local trust profile](../protocol/local-trust-profile.md) for `--key-id`, `--trust-state`, `--replay-dir`, migration details, and limitations.

# Execution profile v1

This profile defines a portable boundary for one approved invocation. It uses
the existing `trigger/0.3` receipt, its Ed25519 signature profile, and the
Proposal and Decision schemas. The transport and the mechanism for issuing
approvals are deployment choices.

## Invocation binding

The approving system and executor compute a lowercase SHA-256 hex digest of
the UTF-8 JCS canonical JSON for this object.

```json
{
  "profile": "https://trigger-protocol.org/ns/execution/v1",
  "action": "mcp.tools/call",
  "resource": "urn:trigger:demo:hello:v1",
  "scope": "hello",
  "input": { "name": "Trigger" }
}
```

Write the digest into both the Proposal and the receipt in
`extensions["https://trigger-protocol.org/ns/execution/v1"].invocation_sha256`.
The optional second member `human_trigger: true` requires a fresh operator choice. Every other extension member in this object is rejected. The receipt and the approving
Decision carry the canonical Proposal hash. The resource identifies the actual
execution target. Use distinct identifiers across environments, tenants or
workload revisions whenever approvals must stay within those boundaries.

## Verification

An executor must establish each condition before dispatch.

1. Verify the receipt against the configured trusted key and key ID. The receipt
   must include a nonce and an expiry and have a lifetime of at most 15 minutes.
2. Compare action, resource, scope and policy version with the actual operation
   and current operator configuration. Compute the invocation digest over the
   input the executor will dispatch.
3. Resolve the Proposal, an approving Decision, and current authority. Check
   the Proposal hash, matching invocation extension, signer authority, policy
   and revocation state. The local stdio profile requires a snapshot published
   within the last five minutes.
4. Durably claim the receipt ID and nonce within the authority namespace. Only the
   caller that successfully claims both may dispatch. Any missing record,
   unsupported constraint or unavailable claim store prevents dispatch.
5. After the durable claim returns, reload the trusted key and verify the same
   signed receipt. Reload the trust snapshot, repeat the Decision, authority,
   delegation, policy, freshness and revocation checks with the current clock,
   and check receipt validity again. A failed final check leaves the claim spent.
   Only a successful final check permits dispatch of the exact invocation.

The final check uses the key and snapshot observed after the claim. An operator
can withdraw an approval by publishing a revocation in the trust state. Systems
requiring revocation to take effect atomically with a downstream side effect
must also enforce authority at the executor's transaction boundary.

A claim is spent even if dispatch fails or the executor crashes. An approval
covers one dispatch attempt. Recovery after an uncertain outcome requires an
executor-side idempotency or reconciliation strategy. Distributed implementations
need an atomic uniqueness guarantee across all execution hosts.

The reference verifier takes synchronous trust and claim callbacks that return
`true` only after completing their checks. An adapter must pass validated JSON
data and dispatch that same normalized input. Use distinct trust domains and
configure executor identity and policy outside agent-controlled data.

## MCP stdio adapter

```sh
npx trigger-mcp-proxy --mode enforce \
  --receipt ./receipt.json --public-key ./operator.pem --key-id operator \
  --require-signature --trust-state ./trust-state.json --replay-dir ./claims \
  --resource urn:example:tenant:service:v1 --policy-version releases/7 \
  -- node ./mcp-server.mjs
```

The adapter pins one approval by default. In enforce mode, `--reload-receipt` accepts the current receipt at each invocation. Publish its trust snapshot first, then atomically rename the signed receipt into place. Keep the same replay store across replacements. Concurrent callers see the current file, so use separate sessions for independent approval streams. The trust snapshot and
verification key are read again at execution time. The operator must control
the upstream command, key, receipt, snapshot and shared local claim directory
and prevent direct access to the upstream execution path. Publish snapshots
atomically and maintain a reliable executor clock. See the [local trust
profile](local-trust-profile.md) for the snapshot format and filesystem details.

The adapter forwards initialization, ping and tool discovery. It accepts
`tools/call` requests with an ID and only `name` and `arguments` in the
parameters. Missing arguments normalize to an empty object. It forwards the
normalized request after authorization. Client-side responses, task calls
and additional MCP methods are outside this profile. Use a trusted upstream
whose initialization and discovery operations are safe.

## Shared ledger and outcome reconciliation

On a single durable ledger host, run
`python3 bin/trigger-ledger.py /var/lib/trigger/claims.db init` once in a private
directory. Pin the SSH host key on every proxy. Configure a dedicated SSH key
with an authorized_keys forced command, for example
`restrict,command="/usr/bin/python3 /opt/trigger/bin/trigger-ledger.py /var/lib/trigger/claims.db claim"`.
Use the same ledger host and database for every proxy in the trust domain.
Configure the user and identity in an SSH host alias. Pass
`--ledger-host ALIAS` in place of `--replay-dir`. Each call opens an SSH
session and waits up to five seconds for a committed claim. A duplicate or
unavailable ledger blocks dispatch. Preserve the database across restarts.
Restoring an old snapshot can resurrect spent claims. Use an empty store only
after outstanding approvals for the old store have expired.

The upstream tool receives the authority and receipt IDs in MCP metadata
`org.trigger-protocol/operation`. Persist this pair with the downstream effect
or its idempotency record. A claim starts in state `unknown`. After a disconnect,
query the downstream system using the pair. Once the executor has durable
evidence, submit one JSON line through a separate SSH key forced to the
`resolve` role, for example
`{"op":"resolve","authority":"demo","receipt":"r1","status":"applied","evidence":"transaction/42"}`.
Use `not-applied` only after the executor establishes a terminal non-execution.
Matching reports are idempotent and conflicting reports are rejected.
For lookup, send `{"op":"status","authority":"demo","receipt":"r1"}` through
a key forced to the `status` role. Every outcome leaves the claim spent.

## Human trigger

Sign `human_trigger: true` inside the execution binding in both Proposal and
receipt. The executor must fail closed when it cannot obtain the choice. Start
the stdio adapter with `--mode enforce --human-trigger` and a private local
replay directory. This configuration requires review for every tool call.
Only one operator should control the terminal. Keep the terminal, replay
directory, proxy configuration and upstream entry point outside the agent's
control. The terminal demonstrates local operator presence. Deployments that
require named individual attribution need a separately authenticated channel.

The terminal shows the exact arguments and target after verification. Execution
and rejection require the fresh phrase displayed for that review. Rejection
spends the receipt in the replay store. Deferral leaves it available for a new
review. Missing terminal, blank input, an unrecognized answer, or a wait of
60 seconds (or earlier expiry) defers the call. Review pauses this proxy.
Choices are recorded as individual files in the replay directory, correlated
with the Decision, receipt and invocation digest. A recorded choice documents
intent. Replay conflicts or failed final checks can still prevent dispatch.

A rejection or deferral pauses the configured resource and tool across all
human-trigger proxies using the same local replay directory. Changing the
receipt, policy revision or arguments cannot reopen that capability. Other
resource/tool pairs keep their own state. The adapter reserves the capability
before prompting. It limits each review to 8192 displayed characters and 100
lines, and competing prompts on one terminal defer.

To reopen a paused capability, read its choice record and run
`python3 bin/operator-choice.py --resume REPLAY_DIR CHOICE_ID` on the operator
terminal. Confirm the displayed record. The next invocation needs a fresh
operator choice. The original rejected receipt remains spent.

Every path to a protected capability must enforce the same operator policy
and share the same protected directory. Bind aliases to one canonical target
and tool or disable those aliases. An interrupted review can leave an empty
`review-*` directory. For recovery, stop all proxies using that store, inspect
the choice records and downstream outcome, then remove only the corresponding
empty directory before restarting. Keep receipt and nonce claims intact.

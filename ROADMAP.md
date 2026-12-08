# Roadmap

## Available

- Versioned Proposal, Decision and Trigger Receipt schemas, plus canonical
  serialization and independent signature vectors.
- Execution profile v1 with exact invocation, target and policy binding.
- Local reference verifier and stdio adapter with signature verification,
  fresh revocation snapshots and durable single-use claims.
- Runnable example covering changed input, an approved call and replay.

- Shared SSH ledger with atomic claims and evidence-backed outcome reconciliation.

## Next

1. Integrate the profile into an independent executor and share conformance
   fixtures for target substitution, policy changes and replay.
2. Exercise deployment failover and integrate reconciliation with independent executors.
3. Publish key rotation and issuer interoperability profiles. Version any
   future signature algorithms explicitly and exercise migration with
   independent implementations.

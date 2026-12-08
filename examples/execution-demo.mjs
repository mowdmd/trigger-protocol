// Harmless local example. The demo operator explicitly approves one hello call.
import { generateKeyPairSync, sign, createHash, randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { canonicalJsonSha256 } from '../protocol/canonical-json.mjs';
import { EXECUTION_PROFILE, invocationDigest } from '../protocol/execution-gate.mjs';
import { signingBytes } from '../protocol/receipt-signature.mjs';

export function demoApproval(now = Date.now(), human = false) {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const issued_at = new Date(now).toISOString();
  const expires_at = new Date(now + 60_000).toISOString();
  const actor = 'human:demo';
  const authority_id = 'authority:demo';
  const policy_version = 'demo-policy/1';
  const action = 'mcp.tools/call';
  const resource = 'urn:trigger:demo:hello:v1';
  const scope = 'hello';
  const input = { name: 'Trigger' };
  const extensions = {
    [EXECUTION_PROFILE]: { invocation_sha256: invocationDigest(action, resource, scope, input), ...(human && { human_trigger: true }) }
  };
  const proposal = {
    id: randomUUID(), protocol: 'trigger/0.2', agent: 'agent:demo', action, resource, scope, extensions
  };
  const proposal_hash = 'sha256:' + canonicalJsonSha256(proposal, createHash);
  const decision = {
    id: randomUUID(), protocol: 'trigger/0.2', proposal_id: proposal.id, proposal_hash,
    authority_id, actor, issued_at, expires_at, decision: 'approve'
  };
  const receipt = {
    id: randomUUID(), protocol: 'trigger/0.3', proposal_id: proposal.id, proposal_hash,
    decision_id: decision.id, actor, authority_id, action, resource, scope, policy_version,
    issued_at, expires_at, nonce: randomUUID(), extensions
  };
  const keyId = 'demo-operator';
  function signReceipt(value) {
    value.signature = {
      algorithm: 'Ed25519', key_id: keyId,
      signature: sign(null, signingBytes(value), privateKey).toString('base64url')
    };
  }
  signReceipt(receipt);
  const state = {
    updated_at: issued_at, expires_at, proposals: [proposal], decisions: [decision],
    authorities: [{
      id: authority_id, protocol: 'trigger/0.2', holder: actor, scope,
      action_patterns: [action], resource_patterns: [resource], policy: policy_version
    }],
    delegations: [], key_bindings: [{ key_id: keyId, actor, authority_ids: [authority_id] }],
    revoked_receipt_ids: [], revoked_key_ids: []
  };
  return { publicKey, keyId, receipt, state, input, signReceipt };
}

function runDemo(human) {
  const { publicKey, keyId, receipt, state, input } = demoApproval(Date.now(), human);
  const directory = mkdtempSync(join(tmpdir(), 'trigger-demo-'));
  try {
    const receiptPath = join(directory, 'receipt.json');
    const statePath = join(directory, 'state.json');
    const keyPath = join(directory, 'public.pem');
    const replayDir = join(directory, 'claims');
    mkdirSync(replayDir, { mode: 0o700 });
    writeFileSync(receiptPath, JSON.stringify(receipt));
    writeFileSync(statePath, JSON.stringify(state));
    writeFileSync(keyPath, publicKey.export({ type: 'spki', format: 'pem' }));
    const local = path => fileURLToPath(new URL(path, import.meta.url));
    const calls = (human ? [input] : [{ name: 'Different' }, input, input]).map((args, index) => JSON.stringify({
      jsonrpc: '2.0', id: index + 1, method: 'tools/call', params: { name: 'hello', arguments: args }
    })).join('\n') + '\n';
    const result = spawnSync(process.execPath, [
      local('../bin/trigger-mcp-proxy.mjs'), '--mode', 'enforce', ...(human ? ['--human-trigger'] : []), '--receipt', receiptPath,
      '--public-key', keyPath, '--key-id', keyId, '--require-signature',
      '--trust-state', statePath, '--replay-dir', replayDir, '--resource', receipt.resource,
      '--policy-version', receipt.policy_version, '--', process.execPath, local('./mcp-demo-server.mjs')
    ], { input: calls, encoding: 'utf8', timeout: human ? 65_000 : 10_000 });
    if (result.error) throw result.error;
    if (result.status !== 0) throw new Error(result.stderr || 'proxy failed');
    const replies = result.stdout.trim().split('\n').map(line => JSON.parse(line));
    if (human) {
      const reply = replies[0];
      if (reply?.result?.content?.[0]?.text === 'Hello, Trigger.') console.log('Executed: Hello, Trigger.');
      else if (reply?.error?.code === -32001) console.log('No execution.');
      else throw new Error('unexpected upstream response');
      return;
    }
    for (const [id, label, expected] of [
      [1, 'Changed arguments', -32001], [2, 'Approved arguments', 'Hello, Trigger.'], [3, 'Repeated approval', -32001]
    ]) {
      const reply = replies.find(item => item.id === id);
      if ((reply?.error?.code ?? reply?.result?.content?.[0]?.text) !== expected) {
        throw new Error(`unexpected response for ${label}`);
      }
      console.log(`${label}: ${expected === -32001 ? 'blocked' : expected}`);
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) runDemo(process.argv.includes('--human'));

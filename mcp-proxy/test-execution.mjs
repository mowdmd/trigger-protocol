import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { demoApproval } from '../examples/execution-demo.mjs';
import { createExecutionGate, invocationDigest, EXECUTION_PROFILE } from '../protocol/execution-gate.mjs';
import { beginReview } from './operator-review.mjs';
import { checkTrust, consumeReceipt } from './trust.mjs';

function setup(t, now, human = false) {
  const fixture = demoApproval(now, human);
  const { receipt, state, keyId, publicKey } = fixture;
  const dir = mkdtempSync(join(tmpdir(), 'trigger-execution-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const statePath = join(dir, 'state.json');
  const claims = join(dir, 'claims');
  mkdirSync(claims);
  const publish = () => writeFileSync(statePath, JSON.stringify(state));
  publish();
  const claim = value => consumeReceipt(value, claims);
  const gate = (overrides = {}) => createExecutionGate({
    action: receipt.action, resource: receipt.resource, policyVersion: receipt.policy_version,
    keyId, readPublicKey: () => publicKey.export({ type: 'spki', format: 'pem' }),
    checkTrust: (value, time) => checkTrust(value, statePath, keyId, time, EXECUTION_PROFILE),
    claim,
    ...overrides
  });
  return { ...fixture, gate, publish, claim };
}

test('only the approved invocation at the configured target can claim the receipt', t => {
  const { receipt, gate, input } = setup(t);
  assert.throws(() => gate({ resource: 'urn:other:target' })(receipt, 'hello', input), /target/);
  assert.throws(() => gate({ policyVersion: 'retired' })(receipt, 'hello', input), /target/);
  assert.throws(() => gate()(receipt, 'hello', { name: 'Changed' }), /invocation/);
  gate()(receipt, 'hello', input);
  assert.throws(() => gate()(receipt, 'hello', input), /replay/);
});

test('valid signatures still need a live approval, valid authority and fresh revocation data', t => {
  const { receipt, state, gate, input, publish } = setup(t);
  state.decisions[0].decision = 'reject';
  publish();
  assert.throws(() => gate()(receipt, 'hello', input), /does not approve/);
  state.decisions[0].decision = 'approve';
  state.authorities[0].resource_patterns = ['urn:wrong'];
  publish();
  assert.throws(() => gate()(receipt, 'hello', input), /resource mismatch/);
  state.authorities[0].resource_patterns = [receipt.resource];
  state.revoked_receipt_ids.push(receipt.id);
  publish();
  assert.throws(() => gate()(receipt, 'hello', input), /revoked receipt/);
  state.revoked_receipt_ids.length = 0;
  state.updated_at = new Date(Date.now() - 6 * 60_000).toISOString();
  publish();
  assert.throws(() => gate()(receipt, 'hello', input), /stale/);
});

test('rejects unsigned receipts, excessive lifetime and unavailable replay storage', t => {
  const { receipt, input, gate, signReceipt } = setup(t);
  const unsigned = { ...receipt };
  delete unsigned.signature;
  assert.throws(() => gate()(unsigned, 'hello', input), /signature/);
  const tooLong = { ...receipt, expires_at: new Date(Date.now() + 16 * 60_000).toISOString() };
  signReceipt(tooLong);
  assert.throws(() => gate()(tooLong, 'hello', input), /lifetime/);
  assert.throws(() => gate({ claim: () => false })(receipt, 'hello', input), /replay claim/);
});

test('a claim stays spent when current trust changes before dispatch', async t => {
  const changes = [
    ['withdrawn decision', state => { state.decisions[0].decision = 'reject'; }, /does not approve/],
    ['removed authority', state => { state.authorities.length = 0; }, /missing or ambiguous/],
    ['revoked key', (state, keyId) => { state.revoked_key_ids.push(keyId); }, /revoked signing key/]
  ];
  for (const [name, update, expected] of changes) {
    await t.test(name, subtest => {
      const { receipt, input, state, keyId, publish, claim, gate } = setup(subtest);
      const initial = structuredClone(state);
      const authorize = gate({ claim(value) {
        claim(value);
        update(state, keyId);
        publish();
        return true;
      } });
      assert.throws(() => authorize(receipt, 'hello', input), expected);
      Object.assign(state, initial);
      publish();
      assert.throws(() => gate()(receipt, 'hello', input), /replay/);
    });
  }
});

test('rotation of the trusted public key during the claim blocks dispatch', t => {
  const { receipt, publicKey, input, claim, gate } = setup(t);
  let key = publicKey;
  const replacement = demoApproval().publicKey;
  const authorize = gate({
    readPublicKey: () => key.export({ type: 'spki', format: 'pem' }),
    claim(value) {
      claim(value);
      key = replacement;
      return true;
    }
  });
  assert.throws(() => authorize(receipt, 'hello', input), /signature/);
  assert.throws(() => gate()(receipt, 'hello', input), /replay/);
});

test('execution digest matches independent Python vector', () => {
  const vector = JSON.parse(readFileSync(new URL('../conformance/execution-vector.json', import.meta.url)));
  const { profile, action, resource, scope, input } = vector.invocation;
  assert.equal(profile, EXECUTION_PROFILE);
  assert.equal(invocationDigest(action, resource, scope, input), vector.sha256);
});

test('operator can rotate receipts in a running session while previous claims remain spent', { timeout: 10000 }, async t => {
  const { spawn } = await import('node:child_process');
  const { createInterface } = await import('node:readline');
  const { renameSync } = await import('node:fs');
  const { receipt, state, publicKey, keyId, signReceipt, input } = demoApproval();
  const dir = mkdtempSync(join(tmpdir(), 'trigger-session-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = name => join(dir, name);
  const publish = value => {
    writeFileSync(file('next'), JSON.stringify(value));
    renameSync(file('next'), file('receipt'));
  };
  publish(receipt);
  writeFileSync(file('state'), JSON.stringify(state));
  writeFileSync(file('key'), publicKey.export({ type: 'spki', format: 'pem' }));
  mkdirSync(file('claims'));
  const child = spawn(process.execPath, ['bin/trigger-mcp-proxy.mjs', '--mode', 'enforce',
    '--reload-receipt', '--receipt', file('receipt'), '--trust-state', file('state'),
    '--replay-dir', file('claims'), '--public-key', file('key'), '--key-id', keyId,
    '--require-signature', '--resource', receipt.resource, '--policy-version', receipt.policy_version,
    '--', process.execPath, 'examples/mcp-demo-server.mjs']);
  t.after(() => child.kill());
  const replies = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const call = async id => {
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call',
      params: { name: 'hello', arguments: input } }) + '\n');
    return JSON.parse((await replies.next()).value);
  };
  assert.ok((await call(1)).result);
  const next = { ...receipt, id: 'second', nonce: 'second' };
  signReceipt(next);
  publish(next);
  assert.ok((await call(2)).result);
  publish(receipt);
  assert.equal((await call(3)).error.code, -32001);
  child.stdin.end();
});

test('signed human trigger requires a fresh choice and rejection spends the receipt', t => {
  const { receipt, input, gate } = setup(t, Date.now(), true);
  const attempt = choice => gate({ operatorChoice: () => choice })(receipt, 'hello', input);
  assert.throws(() => gate()(receipt, 'hello', input), /operator trigger required/);
  assert.throws(() => attempt('defer'), /deferred/);
  assert.throws(() => attempt('reject'), /rejected/);
  assert.throws(() => attempt('execute'), /replay/);
});

test('revocation while reviewing prevents dispatch', t => {
  const { receipt, input, gate, state, publish } = setup(t, Date.now(), true);
  const authorize = gate({ operatorChoice: () => {
    state.revoked_receipt_ids.push(receipt.id);
    publish();
    return 'execute';
  } });
  assert.throws(() => authorize(receipt, 'hello', input), /revoked/);
});

test('expiry while waiting for the replay store prevents dispatch', t => {
  const { receipt, input, gate } = setup(t);
  const originalNow = Date.now;
  t.after(() => { Date.now = originalNow; });
  const authorize = gate({ claim: () => {
    Date.now = () => Date.parse(receipt.expires_at);
    return true;
  } });
  assert.throws(() => authorize(receipt, 'hello', input), /expired/);
});

test('concurrent reviews share one reservation per capability and deferral keeps it paused', t => {
  const store = mkdtempSync(join(tmpdir(), 'trigger-review-'));
  t.after(() => rmSync(store, { recursive: true, force: true }));
  const first = beginReview(store, 'target', 'hello');
  assert.throws(() => beginReview(store, 'target', 'hello'), /paused/);
  beginReview(store, 'target', 'unrelated').finish();
  first.record('defer', { receipt: 'one' });
  first.stop(new Error('deferred'));
  assert.throws(() => beginReview(store, 'target', 'hello'), /paused/);
});

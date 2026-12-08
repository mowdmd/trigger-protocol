import { createHash } from 'node:crypto';
import { canonicalJsonSha256 } from './canonical-json.mjs';
import { verifyReceipt } from './receipt-signature.mjs';
import { checkValidity, timestamp, validateReceipt } from './validation.mjs';

export const EXECUTION_PROFILE = 'https://trigger-protocol.org/ns/execution/v1';

export function invocationDigest(action, resource, scope, input) {
  return canonicalJsonSha256({ profile: EXECUTION_PROFILE, action, resource, scope, input }, createHash);
}

export function createExecutionGate({ action, resource, policyVersion, readPublicKey, keyId, checkTrust, claim, operatorChoice }) {
  for (const value of [action, resource, policyVersion, keyId]) {
    if (typeof value !== 'string' || !value.trim()) throw new TypeError('gate configuration requires nonempty identifiers');
  }
  for (const callback of [readPublicKey, checkTrust, claim]) {
    if (typeof callback !== 'function') throw new TypeError('gate requires a key, trust verifier and replay store');
  }

  // Read the configured key and trust snapshot afresh at each boundary.
  function verifyCurrentAuthority(receipt) {
    verifyReceipt(receipt, readPublicKey(), keyId);
    if (checkTrust(receipt, Date.now()) !== true) throw new Error('trust verification failed');
    checkValidity(receipt);
  }

  // The adapter must dispatch the same validated input immediately after success.
  return function authorize(receipt, scope, input) {
    validateReceipt(receipt);
    if (receipt.protocol !== 'trigger/0.3' || !receipt.expires_at || !receipt.nonce) {
      throw new Error('execution requires a signed v0.3 receipt with expiry and nonce');
    }
    if (timestamp(receipt.expires_at) - timestamp(receipt.issued_at) > 15 * 60 * 1000) {
      throw new Error('receipt lifetime exceeds 15 minutes');
    }
    if (receipt.action !== action || receipt.resource !== resource ||
        receipt.policy_version !== policyVersion || receipt.scope !== scope ||
        typeof scope !== 'string' || !scope) {
      throw new Error('receipt does not match the configured execution target');
    }
    const binding = receipt.extensions?.[EXECUTION_PROFILE];
    const requiresOperator = binding?.human_trigger === true;
    if (!binding || Object.keys(binding).length !== (requiresOperator ? 2 : 1) ||
        binding.invocation_sha256 !== invocationDigest(action, resource, scope, input)) {
      throw new Error('invocation does not match approval');
    }
    verifyCurrentAuthority(receipt);
    if (requiresOperator && !operatorChoice) throw new Error('operator trigger required');
    if (operatorChoice) {
      const choice = operatorChoice(receipt, scope, input);
      if (choice === 'reject') {
        if (claim(receipt) !== true) throw new Error('replay claim failed');
        const rejection = new Error('operator rejected receipt');
        rejection.code = 'OPERATOR_REJECTED';
        throw rejection;
      }
      if (choice !== 'execute') throw new Error('operator deferred execution');
      verifyCurrentAuthority(receipt);
    }
    if (claim(receipt) !== true) throw new Error('replay claim failed');
    verifyCurrentAuthority(receipt);
  };
}

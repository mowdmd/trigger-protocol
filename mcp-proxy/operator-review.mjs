import { closeSync, fsyncSync, mkdirSync, openSync, rmdirSync, writeFileSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { join } from 'node:path';

function syncDirectory(path) {
  const fd = openSync(path, 'r');
  try { fsyncSync(fd); } finally { closeSync(fd); }
}

// Only the process that created the directory may complete this review.
// Losing the process leaves the capability paused for operator recovery.
export function beginReview(store, resource, tool) {
  const scope = createHash('sha256').update(JSON.stringify([resource, tool])).digest('hex');
  const name = 'review-' + scope;
  const path = join(store, name);
  try { mkdirSync(path, { mode: 0o700 }); }
  catch (error) {
    if (error.code === 'EEXIST') throw new Error('operator review in progress or paused: ' + name);
    throw error;
  }
  syncDirectory(store);
  let recordedId;
  let recordedChoice;
  return {
    record(choice, details) {
      const id = randomUUID();
      const record = { ...details, resource, tool, choice, review: name, id, timestamp: new Date().toISOString() };
      const file = openSync(join(store, 'choice-' + id + '.json'), 'wx', 0o600);
      try { writeFileSync(file, JSON.stringify(record) + '\n'); fsyncSync(file); }
      finally { closeSync(file); }
      syncDirectory(store);
      recordedId = id;
      recordedChoice = choice;
    },
    stop(error) {
      if (recordedChoice === "execute") {
        rmdirSync(path);
        syncDirectory(store);
        return;
      }
      // A rejected receipt must be durably spent before its pause can be reopened.
      if (!recordedId || (recordedChoice === 'reject' && error.code !== 'OPERATOR_REJECTED')) return;
      // The unique marker ties any later manual resume to this exact decision.
      const marker = openSync(join(path, recordedId), 'wx', 0o600);
      try { fsyncSync(marker); } finally { closeSync(marker); }
      syncDirectory(path);
    },
    finish() {
      rmdirSync(path);
      syncDirectory(store);
    }
  };
}

// The redaction engine and the evidence quote check come from their owner repos at the commit
// pinned in vendor.json. Nothing under src/vendor may be edited by hand or drift from that pin.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ownerBytes, sha256 } from '../scripts/sync-vendor.mjs';

const rootDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const lock = JSON.parse(readFileSync(join(rootDir, 'vendor.json'), 'utf8'));

function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else out.push(relative(rootDir, full));
  }
  return out;
}

describe('Vendored engines match their pinned owner commits', () => {
  const listed = lock.sources.flatMap((s) => s.files.map((f) => ({ ...f, source: s })));

  it('pins full commits in the two owner repos', () => {
    assert.deepEqual(lock.sources.map((s) => s.repo).sort(), [
      'kvmadden/patient-identifier-screen',
      'kvmadden/prior-auth-evidence-review'
    ]);
    for (const s of lock.sources) assert.match(s.commit, /^[0-9a-f]{40}$/, `${s.id} must pin a full commit`);
  });

  it('every vendored file hashes to the owner bytes recorded at sync time', () => {
    assert.ok(listed.length >= 16, `expected at least 16 vendored files, saw ${listed.length}`);
    for (const f of listed) {
      const owner = ownerBytes(f.from, readFileSync(join(rootDir, f.to)));
      assert.ok(owner, `${f.to} lost its JSON module wrapper`);
      assert.equal(sha256(owner), f.sha256, `${f.to} drifted from ${f.source.repo}@${f.source.commit.slice(0, 8)}:${f.from}. Rerun scripts/sync-vendor.mjs`);
    }
  });

  it('src/vendor holds only the files vendor.json lists', () => {
    const want = new Set(listed.map((f) => f.to));
    for (const file of walk(join(rootDir, 'src/vendor'))) assert.ok(want.has(file), `${file} is not in vendor.json`);
    assert.equal(walk(join(rootDir, 'src/vendor')).length, want.size);
  });

  it('keeps no forked copy of either engine in src/engine', () => {
    const engineFiles = readdirSync(join(rootDir, 'src/engine'));
    assert.equal(engineFiles.includes('redaction-gate.js'), false);
    assert.equal(engineFiles.includes('redaction-helpers.js'), false);
    for (const file of engineFiles) {
      const code = readFileSync(join(rootDir, 'src/engine', file), 'utf8');
      assert.equal(/export function (redactText|routeCriterionCall)\b/.test(code), false, `${file} defines an owner function`);
    }
  });
});

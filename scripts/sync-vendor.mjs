// Copies the engines Prior Auth Desk imports from their owner repos, at the commit pinned in
// vendor.json, into src/vendor/. The owner repos stay the source of truth. Never edit
// src/vendor/ by hand: tests/vendor-pins.test.mjs fails if a file drifts from its recorded hash.
//
//   node scripts/sync-vendor.mjs                     re-copy every source at its pin
//   node scripts/sync-vendor.mjs <id> <commit> [tag] move one source to a new pin and re-copy it
//   node scripts/sync-vendor.mjs --check             fetch every pin and fail if src/vendor differs
//
// JSON files are written as ES modules (export default <the JSON bytes>) so the browser and
// Node load them without import attributes. The recorded hash is always of the owner's bytes.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const lockFile = path.join(root, 'vendor.json');

export const JSON_PREFIX = 'export default ';
export const JSON_SUFFIX = ';\n';
export const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

export function vendoredBytes(sourcePath, bytes) {
  return sourcePath.endsWith('.json') ? Buffer.concat([Buffer.from(JSON_PREFIX), bytes, Buffer.from(JSON_SUFFIX)]) : bytes;
}

export function ownerBytes(sourcePath, vendored) {
  if (!sourcePath.endsWith('.json')) return vendored;
  const text = vendored.toString('utf8');
  if (!text.startsWith(JSON_PREFIX) || !text.endsWith(JSON_SUFFIX)) return null;
  return Buffer.from(text.slice(JSON_PREFIX.length, -JSON_SUFFIX.length), 'utf8');
}

function fetchPin(source) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), `vendor-${source.id}-`));
  const run = (args) => execFileSync('git', args, { cwd: work, stdio: ['ignore', 'pipe', 'inherit'] }).toString().trim();
  run(['init', '-q']);
  run(['fetch', '-q', '--depth', '1', `https://github.com/${source.repo}.git`, source.commit]);
  run(['checkout', '-q', 'FETCH_HEAD']);
  if (run(['rev-parse', 'HEAD']) !== source.commit) throw new Error(`${source.id}: fetched the wrong commit`);
  return work;
}

function main() {
  const lock = JSON.parse(fs.readFileSync(lockFile, 'utf8'));
  const args = process.argv.slice(2);
  const check = args.includes('--check');
  const [id, commit, tag] = args.filter((a) => !a.startsWith('--'));
  if (commit && !/^[0-9a-f]{40}$/.test(commit)) throw new Error('Pin a full 40-character commit');
  const targets = id ? lock.sources.filter((s) => s.id === id) : lock.sources;
  if (!targets.length) throw new Error(`Unknown vendored source: ${id}`);
  let drift = 0;
  for (const source of targets) {
    if (commit) {
      source.commit = commit;
      if (tag) source.tag = tag;
      else delete source.tag;
    }
    const work = fetchPin(source);
    try {
      for (const file of source.files) {
        const bytes = fs.readFileSync(path.join(work, file.from));
        const want = vendoredBytes(file.from, bytes);
        const target = path.join(root, file.to);
        if (check) {
          const have = fs.existsSync(target) ? fs.readFileSync(target) : null;
          if (!have || !have.equals(want) || file.sha256 !== sha256(bytes)) {
            drift += 1;
            console.error(`${file.to} differs from ${source.repo}@${source.commit.slice(0, 8)}:${file.from}`);
          }
        } else {
          fs.mkdirSync(path.dirname(target), { recursive: true });
          fs.writeFileSync(target, want);
          file.sha256 = sha256(bytes);
        }
      }
      console.log(`${source.id}: ${source.repo}@${source.commit.slice(0, 8)}${source.tag ? ` (${source.tag})` : ''}, ${source.files.length} files`);
    } finally {
      fs.rmSync(work, { recursive: true, force: true });
    }
  }
  if (check) {
    if (drift) process.exit(1);
    console.log('src/vendor matches every pin');
  } else {
    fs.writeFileSync(lockFile, JSON.stringify(lock, null, 2) + '\n');
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) main();

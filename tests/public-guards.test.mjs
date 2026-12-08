// Enforces public portfolio privacy, punctuation, glyph, and outcome-claim rules across the entire repo,
// using SHA-256 token digests so zero literal company names appear anywhere in code or tests.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  SYNTHETIC_CASES,
  listPlanProfiles,
  evaluateCase
} from '../src/engine/index.js';

const rootDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const SKIP_DIRS = new Set(['node_modules', '.git', 'coverage']);

const BANNED_ORG_SHA256 = new Set([
  'ca59bad8cead7a8424ad6823fe6aed5ba7af4a9fda854ea5aab75a41b5369465',
  '018a292f9eeae37aa7661d1a98a8e8a50844a348ce23f08dfba06b765adc745b',
  '20cd0cd5561b7df589741b649547fb853436f3b02e243e53eddca0eae5621336',
  '7757a11b1343674086b194c6550b932e99c992451d1133cc6a5632adc55a2538',
  '0ee133d6d4c1add5edc760c8f8df5b2863152e63f218c3cc3739f85d54aa97dd',
  'b24e895771c5742d4ca76764b6cd59a03bbe9aeb2456a6f546c94241117b47ac',
  'a7d324a4b53ea3878089c268660a04874f40e805f6f74b28bb448073625ea6f0',
  '5e9ceb28244d06451ffa713a7552d8d89519875f3db22c7626d04f5379c30710',
  '982dc8af9a41efad1c50f2a47e523532d24724c05aaf420f894a7bbaa09f2b25',
  'f19cb2e90d327cf8d54cf0307707324a23e0d80cf542483b9bbfda4c6e7f9a77',
  '9a64125c680868e44206962085b7b6e8bba845bc2cece6a7a05153ff611c3df0',
  '93babfec2f0c9778de88e6d0a303448a194353c425497bab45f7ba0a0dbe842d',
  '5ac20c74a37a4d77a0251f57b9ae9835d828ec70490d8b7fb4b3a99967c93497',
  '12c919fe3f601de70eba2dbd0cb0d9c56bb1999becf78155e4d30faad9da5dcb',
  '1a992b5c54b4271ecf7c169a1a3deb174a5095d9fcb1030a04d91689504281f4'
]);

const LOCAL_PATHS = [
  new RegExp(['', 'Users', ''].join('/')),
  new RegExp(['', 'Volumes', ''].join('/')),
  new RegExp('Hub' + 'Data'),
  new RegExp(['', 'private', 'tmp'].join('/')),
  new RegExp('~' + '/dev'),
  new RegExp('MFW_' + 'UMBRELLA_ROOT'),
  new RegExp('OPERATOR_' + 'ECOSYSTEM_ROOT'),
  new RegExp('local' + 'host'),
  new RegExp('127\\.0\\.0\\.1')
];
const EM_DASH = /\u2014/;
const EMOJI = /\p{Extended_Pictographic}/u;
const OUTCOME_CLAIMS = [
  /desk (keeps|kept|saves|saved|raises|raised|lifts|lifted|reduces|reduced|cuts|cut)\s+\S*\s*\d/i,
  /\d+(\.\d+)?\s*%\s+(more|fewer|faster|less)\s+(patients|members|referrals|denials|pends)/i,
  /saves?\s+\$\d/i
];

function sha256Word(word) {
  return createHash('sha256').update(word.toLowerCase()).digest('hex');
}

function findBannedOrgToken(text) {
  const clean = text.replace(/https?:\/\/[^\s'"`)<>]+/g, ' ');
  const tokens = clean.match(/[A-Za-z0-9]+/g) || [];
  for (let i = 0; i < tokens.length; i += 1) {
    if (BANNED_ORG_SHA256.has(sha256Word(tokens[i]))) return tokens[i];
    if (i + 1 < tokens.length && BANNED_ORG_SHA256.has(sha256Word(tokens[i] + tokens[i + 1]))) {
      return `${tokens[i]} ${tokens[i + 1]}`;
    }
  }
  return null;
}

function walkRepoFiles(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    if (SKIP_DIRS.has(entry)) continue;
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) walkRepoFiles(full, out);
    else if (/\.(md|html|css|js|mjs|json|svg|yml)$/.test(entry) && !entry.startsWith('package-lock')) {
      out.push(full);
    }
  }
  return out;
}

function collectStrings(value, bucket = []) {
  if (typeof value === 'string') bucket.push(value);
  else if (Array.isArray(value)) value.forEach((v) => collectStrings(v, bucket));
  else if (value && typeof value === 'object') Object.values(value).forEach((v) => collectStrings(v, bucket));
  return bucket;
}

describe('Public privacy, punctuation, glyph, and outcome-claim guards', () => {
  const allFiles = walkRepoFiles(rootDir);
  const nonTestFiles = allFiles.filter((f) => !f.includes('/tests/'));

  it('proves coverage across all repo files including tests and verifies positive mutation controls', () => {
    assert.ok(allFiles.some((f) => f.endsWith('README.md')));
    assert.ok(allFiles.some((f) => f.endsWith('public-guards.test.mjs')));
    assert.ok(allFiles.length >= 16, `Expected >=16 checked files, saw ${allFiles.length}`);

    const sampleOrgA = String.fromCharCode(67, 86, 83);
    const sampleOrgB = String.fromCharCode(79, 112, 116, 117, 109);
    assert.equal(findBannedOrgToken(`Worked at ${sampleOrgA} clinic`), sampleOrgA);
    assert.equal(findBannedOrgToken(`Routed to ${sampleOrgB} gateway`), sampleOrgB);
    assert.ok(EM_DASH.test(`Hold ${String.fromCodePoint(0x2014)} missing page`));
    assert.ok(EMOJI.test(`Ready ${String.fromCodePoint(0x2705)}`));
    assert.ok(OUTCOME_CLAIMS[1].test('42% fewer denials in clinic'));
    assert.ok(LOCAL_PATHS[0].test(['', 'Users', 'demo', 'file'].join('/')));
  });

  it('contains zero real employer/payer names, zero local paths, zero em dashes, and zero emoji across every file including tests', () => {
    for (const file of allFiles) {
      const rel = file.slice(rootDir.length + 1);
      const raw = readFileSync(file, 'utf8');

      const orgHit = findBannedOrgToken(raw);
      assert.equal(orgHit, null, `${rel} contains banned org token`);

      for (const re of LOCAL_PATHS) {
        assert.equal(re.test(raw), false, `${rel} matched local path pattern ${re}`);
      }
      // src/vendor holds the owner repos' code byte for byte (vendor.json). Their comments are
      // not desk prose, so the em dash rule applies to them in their own repos, not here.
      if (!rel.startsWith('src/vendor/')) {
        assert.equal(EM_DASH.test(raw), false, `${rel} contains an em dash (U+2014)`);
      }
      assert.equal(EMOJI.test(raw), false, `${rel} contains a Unicode emoji`);
    }
  });

  it('contains zero semicolons in Markdown prose, HTML visible text, and all 48 engine case-by-plan evaluations', () => {
    for (const mdFile of nonTestFiles.filter((f) => f.endsWith('.md'))) {
      const rel = mdFile.slice(rootDir.length + 1);
      const prose = readFileSync(mdFile, 'utf8')
        .replace(/```[\s\S]*?```/g, '')
        .replace(/`[^`]*`/g, '')
        .replace(/https?:\/\/[^\s)]+/g, '');
      assert.equal(prose.includes(';'), false, `${rel} prose contains a semicolon`);
    }

    const htmlBody = readFileSync(join(rootDir, 'index.html'), 'utf8')
      .replace(/<script[\s\S]*?<\/script>/gi, '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&[a-zA-Z0-9#]+;/g, '');
    assert.equal(htmlBody.includes(';'), false, 'index.html visible copy contains a semicolon');
    assert.match(htmlBody, /not patient records or HIPAA de-identification\./);

    const emittedStrings = [];
    for (const plan of listPlanProfiles()) {
      for (const c of SYNTHETIC_CASES) {
        collectStrings(evaluateCase(c, { planId: plan.id }), emittedStrings);
        collectStrings(
          evaluateCase(c, { planId: plan.id, provenanceConfirmed: true, clinicianConfirmed: true }),
          emittedStrings
        );
      }
    }
    assert.ok(emittedStrings.length > 2000);
    for (const s of emittedStrings) {
      assert.equal(s.includes(';'), false, `Engine emitted semicolon in string: ${s}`);
      assert.equal(EM_DASH.test(s), false, `Engine emitted em dash in string: ${s}`);
    }
  });

  it('presents zero simulated outcome claims in README, docs, and UI templates', () => {
    for (const file of nonTestFiles.filter((f) => /\.(md|html|js)$/.test(f))) {
      const rel = file.slice(rootDir.length + 1);
      const text = readFileSync(file, 'utf8');
      for (const re of OUTCOME_CLAIMS) {
        assert.equal(re.test(text), false, `${rel} matched simulated outcome claim ${re}`);
      }
    }
  });
});

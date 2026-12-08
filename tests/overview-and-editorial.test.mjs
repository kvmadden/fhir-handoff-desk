import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SYNTHETIC_CASES, evaluateCase, getCaseById } from '../src/engine/index.js';

const rootDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => readFileSync(join(rootDir, file), 'utf8');

describe('Prior Auth Desk five-chapter walkthrough (the UI served at kvmadden.com/pa)', () => {
  it('opens on chapter 01 of five, keeps the canonical URL and the github.io redirect', () => {
    const html = read('index.html');
    assert.match(html, /<title>Prior Auth Desk · Kevin Madden<\/title>/);
    assert.match(html, /<span class="brand-title">Prior Auth Desk<\/span>/);
    assert.match(html, /<link\s+rel="canonical"\s+href="https:\/\/kvmadden\.com\/pa\/"\s*>/i);
    assert.match(html, /location\.hostname\.endsWith\('github\.io'\)/);
    assert.match(html, /<meta property="og:image" content="https:\/\/kvmadden\.com\/pa\/share\.png">/);
    const tabs = [...html.matchAll(/role="tab"[^>]*data-chapter="(ch-0\d)"/g)].map((m) => m[1]);
    assert.deepEqual(tabs, ['ch-01', 'ch-02', 'ch-03', 'ch-04', 'ch-05']);
    assert.match(html, /id="tab-ch-01" aria-selected="true"/);
    assert.equal(/<kbd\b/i.test(html), false, 'Keyboard shortcut chips (<kbd>) are banned');
    assert.equal(/\.\.\.|…/.test(html), false, 'Trailing ellipses are banned in HTML');
  });

  it('declares the same five chapters in the UI script, with no visible ellipses', () => {
    const appJs = read('src/ui/app.js');
    const chapters = [...appJs.matchAll(/\{ id: '(ch-0\d)', num: '0\d', label: '([^']+)' \}/g)].map((m) => m[2]);
    assert.deepEqual(chapters, ['Fax intake', 'Privacy screen', 'Chart quotes', 'Pharmacist sign-off', 'Payer delivery']);
    assert.equal(/<kbd\b/i.test(appJs), false);
    assert.equal(/…/.test(appJs), false, 'Zero ellipsis glyphs allowed in app.js');
  });

  it('shows the screened note text, not the engine flag, and reads both benchmarks from the owner metrics', () => {
    const appJs = read('src/ui/app.js');
    // Regression: the site copy printed redaction.redacted (a boolean) as the screened text.
    assert.equal(/redaction\.redacted/.test(appJs), false);
    assert.match(appJs, /esc\(redaction\.text\)/);
    assert.match(appJs, /PII_REDACTION_BENCHMARK\.totalIdentifiers/);
    assert.match(appJs, /ROUTING_EVAL_120_BENCHMARK\.autoAssembledCalls\} of \$\{ROUTING_EVAL_120_BENCHMARK\.totalCalls/);
    assert.equal(/\|\|\s*(2577|73|120)\b/.test(appJs), false, 'No hand-typed benchmark fallbacks');
  });

  it('keeps 44px touch targets and no truncation or dark-mode overrides in styles.css', () => {
    const css = read('styles.css');
    assert.match(css, /\.chapter-tab\s*\{[\s\S]*?min-height:\s*46px/);
    assert.ok((css.match(/min-height:\s*44px/g) || []).length >= 4);
    assert.equal(/text-overflow\s*:\s*ellipsis/i.test(css), false, 'Ellipsis truncation is banned');
    assert.equal(/line-clamp/i.test(css), false, 'Line clamping is banned');
    assert.equal(/prefers-color-scheme\s*:\s*dark/i.test(css), false);
  });

  it('computes first-pass 278 A1 misses per plan rulebook', () => {
    const misses = (planId) =>
      SYNTHETIC_CASES.filter((c) => evaluateCase(c, { planId }).roundTrip.payerResponse.x12.hcr01Code !== 'A1').length;
    assert.equal(misses('meridian-strict'), 7);
    assert.equal(misses('pelican-flex'), 6);
    assert.equal(misses('harbor-tight'), 7);
  });

  it('rejects an empty HL7 override instead of silently falling back to the case message', () => {
    assert.throws(
      () => evaluateCase(getCaseById('elena-rostova-confirm'), { hl7Override: '' }),
      /HL7 v2 input must start with a valid MSH segment/
    );
  });
});

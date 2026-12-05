import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SYNTHETIC_CASES, evaluateCase, getCaseById } from '../src/engine/index.js';
import {
  PUBLISHED_BENCHMARKS,
  WALKTHROUGH_PRESETS,
  WEEK1_DATA_BUCKETS,
  computePaReworkModel
} from '../src/ui/app.js';

const rootDir = join(dirname(fileURLToPath(import.meta.url)), '..');

describe('Executive 4-chapter structure, Clinical Wire & Blueprint palette, and Week-1 framework', () => {
  it('opens on 1 · Pitch & Walkthrough by default while keeping case, data-ask, and desk views hidden in index.html', () => {
    const html = readFileSync(join(rootDir, 'index.html'), 'utf8');
    assert.match(html, /<meta\s+name="theme-color"\s+content="#f6f8fa"\s*>/i);
    assert.match(html, /<link\s+rel="canonical"\s+href="https:\/\/kvmadden\.com\/pa\/"\s*>/i);
    assert.match(html, /location\.hostname\.endsWith\('github\.io'\)/);
    assert.match(html, /location\.replace\('https:\/\/kvmadden\.com\/pa\/'/);
    assert.match(html, /id="pitch-view"/);
    assert.match(html, /<section\s+id="case-view"[^>]*\bhidden\b/);
    assert.match(html, /<section\s+id="data-ask-view"[^>]*\bhidden\b/);
    assert.match(html, /<section\s+id="desk-view"[^>]*\bhidden\b/);
    assert.match(html, /data-view="pitch"/);
    assert.match(html, /data-view="case"/);
    assert.match(html, /data-view="data-ask"/);
    assert.match(html, /data-view="desk"/);
    assert.match(html, /data-mode="provenance"/);
    assert.match(html, /data-mode="roundtrip"/);
    assert.equal(/<kbd\b/i.test(html), false, 'Keyboard shortcut chips (<kbd>) are banned');
    assert.equal(/\.\.\.|…/.test(html), false, 'Trailing ellipses are banned in HTML');
  });

  it('enforces Clinical Wire & Blueprint CSS palette without dark-mode overrides and uses native reading cursor', () => {
    const css = readFileSync(join(rootDir, 'styles.css'), 'utf8');
    assert.equal(/prefers-color-scheme\s*:\s*dark/i.test(css), false, 'Dark-mode overrides must be removed');
    assert.match(css, /:root\s*\{[\s\S]*?cursor:\s*default/);
    assert.match(css, /--bg:\s*#f6f8fa/i);
    assert.match(css, /--surface:\s*#ffffff/i);
    assert.match(css, /--rule:\s*#dce3ea/i);
    assert.match(css, /--ink:\s*#0f172a/i);
    assert.match(css, /--accent:\s*#0d9488/i);
    assert.match(css, /--warn-ink:\s*#b45309/i);
    assert.match(css, /--err-ink:\s*#dc2626/i);
    assert.match(css, /--font-serif:\s*"Newsreader"/);
    assert.match(css, /\.pitch-grid\s*\{[\s\S]*?grid-template-columns:\s*minmax\(0,\s*5fr\)\s+minmax\(0,\s*7fr\)/);
  });

  it('uses twin linked FHIR handoff brackets in favicon.svg with Clinical Wire & Blueprint palette', () => {
    const svg = readFileSync(join(rootDir, 'favicon.svg'), 'utf8');
    assert.match(svg, /#f6f8fa/i);
    assert.match(svg, /#0f172a/i);
    assert.match(svg, /#0d9488/i);
    assert.match(svg, /<svg\b/);
  });

  it('provides Simone Alvarez · Dupixent 300 mg default walkthrough, published PA calculator math, and 3-bucket Week-1 data ask', () => {
    assert.equal(WALKTHROUGH_PRESETS[0].patient, 'Simone Alvarez');
    assert.equal(WALKTHROUGH_PRESETS[0].rx, 'Dupixent 300 mg');
    assert.equal(WALKTHROUGH_PRESETS.length, 3);

    assert.equal(PUBLISHED_BENCHMARKS.manualPaCost, 14.49);
    assert.equal(PUBLISHED_BENCHMARKS.electronicPaCost, 3.64);
    assert.equal(PUBLISHED_BENCHMARKS.avgReworkMinutes, 16);

    const model = computePaReworkModel(2500, 40);
    assert.equal(model.monthlyPended, 1000);
    assert.equal(model.annualPended, 12000);
    assert.equal(model.annualManualCost, 173880);
    assert.equal(model.annualElectronicCost, 43680);
    assert.equal(model.annualCostGap, 130200);
    assert.equal(model.annualReworkHours, 3200);

    assert.deepEqual(
      WEEK1_DATA_BUCKETS.map((b) => b.title),
      ['Likely already has', 'Could find', 'Would have to pull']
    );
  });

  it('computes first-pass 278 A1 misses dynamically across plan rulebooks and includes zero <kbd> or ellipses in UI code', () => {
    const appJs = readFileSync(join(rootDir, 'src/ui/app.js'), 'utf8');
    assert.equal(/<kbd\b/i.test(appJs), false);
    assert.equal(/\.\.\.|…/.test(appJs), false, 'Zero ellipses allowed in app.js');
    assert.match(appJs, /Verify &amp; Sign Quote/);
    assert.match(appJs, /Estimate rework hours &amp; admin cost at your PA volume/);
    assert.match(appJs, /0-unverified-AI-quote hard stop rule/);
    assert.match(appJs, /x12\.hcr01Code\s*!==\s*'A1'/);
    assert.match(appJs, /overview-open-desk-btn/);
    assert.match(appJs, /overview-simone-btn/);
    assert.match(appJs, /renderStandardsView/);

    const meridianMisses = SYNTHETIC_CASES.filter(
      (c) => evaluateCase(c, { planId: 'meridian-strict' }).roundTrip.payerResponse.x12.hcr01Code !== 'A1'
    ).length;
    const pelicanMisses = SYNTHETIC_CASES.filter(
      (c) => evaluateCase(c, { planId: 'pelican-flex' }).roundTrip.payerResponse.x12.hcr01Code !== 'A1'
    ).length;
    const harborMisses = SYNTHETIC_CASES.filter(
      (c) => evaluateCase(c, { planId: 'harbor-tight' }).roundTrip.payerResponse.x12.hcr01Code !== 'A1'
    ).length;

    assert.equal(meridianMisses, 7);
    assert.equal(pelicanMisses, 6);
    assert.equal(harborMisses, 7);
  });

  it('rejects empty HL7 override instead of silently falling back to original case message (Bug B regression)', () => {
    const appJs = readFileSync(join(rootDir, 'src/ui/app.js'), 'utf8');
    assert.match(appJs, /customHl7\s*!==\s*undefined/);
    assert.equal(/confirm-prov-btn/.test(appJs), false, 'Dead #confirm-prov-btn listener should be removed');
    assert.throws(
      () => evaluateCase(getCaseById('elena-rostova-confirm'), { hl7Override: '' }),
      /HL7 v2 input must start with a valid MSH segment/
    );
  });

  it('keeps masthead non-overlapping at 761-980px, single-row mode-bar on mobile, and stacked rulebook cards below 768px (Bug A regression)', () => {
    const css = readFileSync(join(rootDir, 'styles.css'), 'utf8');
    assert.match(css, /@media\s*\(max-width:\s*980px\)[\s\S]*?\.masthead-inner\s*\{[\s\S]*?flex-wrap:\s*wrap/);
    assert.match(css, /@media\s*\(max-width:\s*768px\)[\s\S]*?\.rules-table-wrap\s*\{[\s\S]*?display:\s*none[\s\S]*?\.rules-cards-mobile\s*\{[\s\S]*?display:\s*flex/);
    assert.match(css, /@media\s*\(max-width:\s*680px\)[\s\S]*?\.mode-bar\s*\{[\s\S]*?flex-wrap:\s*nowrap[\s\S]*?overflow-x:\s*auto/);
    assert.match(css, /\.check-row-head\s*\{[^}]*justify-content:\s*space-between[^}]*\}/);
    assert.equal(/\.check-row-head\s*\{[^}]*flex-wrap:\s*wrap/.test(css), false);
  });
});

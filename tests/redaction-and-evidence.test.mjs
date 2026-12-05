import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BLOCKED_TEXT,
  PII_REDACTION_BENCHMARK,
  ROUTING_EVAL_120_BENCHMARK,
  SYNTHETIC_CASES,
  CASE_FAX_FIXTURES,
  sha256Hex,
  redactClinicalNote,
  assertSendable,
  verifyVerbatimSpan,
  routeCriterionCall,
  mapChartEvidence,
  getCaseById,
  evaluateCase
} from '../src/engine/index.js';
import {
  WALKTHROUGH_PRESETS,
  WEEK1_DATA_BUCKETS
} from '../src/ui/app.js';

const rootDir = join(dirname(fileURLToPath(import.meta.url)), '..');

describe('PA Desk branding, Gate 1 PHI redaction + send guard, and Gate 2 verbatim evidence map', () => {
  it('enforces exact PA Desk product name, subtitle, fonts, and zero semicolons in UI data structures', () => {
    const html = readFileSync(join(rootDir, 'index.html'), 'utf8');
    const readme = readFileSync(join(rootDir, 'README.md'), 'utf8');
    const css = readFileSync(join(rootDir, 'styles.css'), 'utf8');

    assert.match(html, /<span class="brand-title">PA Desk<\/span>/);
    assert.match(
      html,
      /From messy clinical fax and EHR order to PHI-scrubbed, provenance-signed FHIR submission\./
    );
    assert.match(html, /Plus\+Jakarta\+Sans/);
    assert.match(html, /JetBrains\+Mono/);
    assert.match(css, /--font-sans:\s*"Plus Jakarta Sans"/);
    assert.match(css, /--font-mono:\s*"JetBrains Mono"/);
    assert.match(readme, /^# PA Desk/m);
    assert.match(
      readme,
      /From messy clinical fax and EHR order to PHI-scrubbed, provenance-signed FHIR submission\./
    );

    const uiStrings = [];
    const gather = (v) => {
      if (typeof v === 'string') uiStrings.push(v);
      else if (Array.isArray(v)) v.forEach(gather);
      else if (v && typeof v === 'object') Object.values(v).forEach(gather);
    };
    gather(WALKTHROUGH_PRESETS);
    gather(WEEK1_DATA_BUCKETS);
    gather(PII_REDACTION_BENCHMARK);
    gather(ROUTING_EVAL_120_BENCHMARK);

    for (const s of uiStrings) {
      assert.equal(s.includes(';'), false, `Found semicolon in UI data string: ${s}`);
      assert.equal(/\u2014/.test(s), false, `Found em dash in UI data string: ${s}`);
    }
  });

  it('matches Node crypto SHA-256 byte-for-byte across empty, short, UTF-8, and multi-block strings', () => {
    const samples = [
      '',
      'PA Desk',
      'Completed 8-week Tacrolimus 0.1% trial plus Metformin 1000mg BID for 120 days.',
      '✓ Provenance target · EASI 22.4 · HbA1c 8.6% · eGFR 54 mL/min · '.repeat(12)
    ];
    for (const sample of samples) {
      const expected = createHash('sha256').update(sample, 'utf8').digest('hex');
      assert.equal(sha256Hex(sample), expected);
    }
  });

  it('strips synthetic Patient Name, DOB, MRN, Phone, Member ID, and Address while preserving clinical meds and labs', () => {
    const simoneFixture = CASE_FAX_FIXTURES['simone-beaulieu-provenance-gate'];
    const res = redactClinicalNote(simoneFixture.rawClinicFax, {
      profile: 'identifiers',
      peopleMap: simoneFixture.peopleMap
    });

    assert.equal(res.blocked, false);
    assert.equal(res.status, 'clean');
    assert.equal(assertSendable(res), res);

    // Every synthetic identifier must be stripped from output
    for (const phi of [
      'Simone Alvarez',
      '07/19/1985',
      'MRN-94510',
      'SUB-4491027',
      '(941) 555-0184',
      '814 Harbor Point Rd',
      'Claire Moreau'
    ]) {
      assert.equal(res.text.includes(phi), false, `Expected PHI "${phi}" to be removed from scrubbed text`);
    }

    // Typed replacement tokens present
    assert.match(res.text, /\[patient\]/);
    assert.match(res.text, /\[dob\]/);
    assert.match(res.text, /\[mrn\]/);
    assert.match(res.text, /\[member-id\]/);
    assert.match(res.text, /\[phone\]/);
    assert.match(res.text, /\[address\]/);

    // Clinical medications, doses, and labs preserved intact and highlighted
    for (const clinicalKeep of [
      'Dupixent 300 mg',
      'Semaglutide',
      'Tacrolimus 0.1%',
      'Metformin 1000mg BID',
      'EASI 22.4',
      'PASI 16.4',
      'HbA1c 8.6%',
      'eGFR 54 mL/min',
      'LDL-C 148 mg/dL'
    ]) {
      assert.equal(
        res.text.includes(clinicalKeep),
        true,
        `Expected clinical term "${clinicalKeep}" to survive redaction`
      );
    }
    assert.ok(res.preservedSpans.length >= 6);
  });

  it('strips raw synthetic identifiers across all 8 workbench fax fixtures and remains idempotent on re-redaction', () => {
    for (const c of SYNTHETIC_CASES) {
      const ev = evaluateCase(c, { planId: 'meridian-strict' });
      assert.equal(ev.redaction.blocked, false);
      assert.equal(ev.redaction.text.includes(c.patientDisplay), false, `Leaked patient name for ${c.id}`);
      assert.ok(ev.redaction.identifierCount >= 5, `Expected >=5 stripped identifiers on ${c.id}`);

      const secondPass = redactClinicalNote(ev.redaction.text, { profile: 'identifiers' });
      assert.equal(secondPass.text, ev.redaction.text, `Expected idempotent second pass for ${c.id}`);
    }
  });

  it('fails closed to [redaction-blocked] and throws RedactionBlockedError in assertSendable when any stage faults', () => {
    const rawSecret = 'Patient: Simone Alvarez · SSN: 123-45-6789 · Phone: (941) 555-0184';

    const faulted = redactClinicalNote(rawSecret, { simulateFault: true });
    assert.equal(faulted.blocked, true);
    assert.equal(faulted.status, 'blocked');
    assert.equal(faulted.text, BLOCKED_TEXT);
    assert.equal(faulted.text.includes('Alvarez'), false);
    assert.equal(faulted.text.includes('123-45-6789'), false);
    assert.throws(() => assertSendable(faulted), { name: 'RedactionBlockedError' });

    const hookFault = redactClinicalNote(rawSecret, {
      customStageHook: () => {
        throw new Error(rawSecret);
      }
    });
    assert.equal(hookFault.blocked, true);
    assert.equal(hookFault.text, BLOCKED_TEXT);
    // Error object carries stage + error name only, never the message built from raw input
    assert.equal(JSON.stringify(hookFault).includes('Alvarez'), false);
    assert.throws(() => assertSendable(hookFault), { name: 'RedactionBlockedError' });

    const badProfile = redactClinicalNote(rawSecret, { profile: 'clinical_typo' });
    assert.equal(badProfile.blocked, true);
    assert.equal(badProfile.text, BLOCKED_TEXT);
    assert.throws(() => assertSendable(badProfile), { name: 'RedactionBlockedError' });

    const nonString = redactClinicalNote({ note: rawSecret });
    assert.equal(nonString.blocked, true);
    assert.equal(nonString.text, BLOCKED_TEXT);
    assert.throws(() => assertSendable(nonString), { name: 'RedactionBlockedError' });
  });

  it('rejects unsealed or spread-copied objects in assertSendable so callers cannot bypass Gate 1', () => {
    const valid = redactClinicalNote('Continue Metformin 1000mg BID and check HbA1c 8.6%.');
    assert.equal(assertSendable(valid), valid);

    const forged = { text: 'Patient: Raw Name', blocked: false, status: 'clean' };
    assert.throws(() => assertSendable(forged), { name: 'UnsealedRedactionError' });

    const spreadCopy = { ...valid };
    assert.throws(() => assertSendable(spreadCopy), { name: 'UnsealedRedactionError' });
    assert.throws(() => assertSendable(null), { name: 'UnsealedRedactionError' });
  });

  it('maps clean scrubbed charts to exact character-offset verbatim quotes and verifies SHA-256 quote digests', () => {
    const nadiaEv = evaluateCase(getCaseById('nadia-kowalski-ready'));
    assert.equal(nadiaEv.evidenceMap.blocked, false);
    assert.equal(nadiaEv.evidenceMap.status, 'evidence_complete');
    assert.equal(nadiaEv.evidenceMap.counts.found, 4);
    assert.equal(nadiaEv.evidenceMap.routingDecision, 'auto_assembled');

    for (const crit of nadiaEv.evidenceMap.criteria) {
      assert.equal(crit.status, 'evidence_found');
      assert.equal(crit.quoteVerified, true);
      const sliced = nadiaEv.redaction.text.slice(crit.startOffset, crit.endOffset);
      assert.equal(sliced, crit.verbatimQuote, `Character offset mismatch on ${crit.id}`);
      assert.match(crit.quoteSha256, /^sha256:[0-9a-f]{64}$/);
    }
  });

  it('rejects blank, symbol-only, control-character, out-of-bounds, and mismatched spans in verifyVerbatimSpan', () => {
    const chart = 'Labs: HbA1c 8.6%, eGFR 54 mL/min, LDL-C 148 mg/dL.';
    const ok = verifyVerbatimSpan(chart, 'HbA1c 8.6%', 6, 16);
    assert.equal(ok.valid, true);

    assert.equal(verifyVerbatimSpan(chart, '   ', 0, 3).valid, false);
    assert.equal(verifyVerbatimSpan(chart, '---', 0, 3).valid, false);
    assert.equal(verifyVerbatimSpan('bad\u0007text', 'bad\u0007text', 0, 8).valid, false);
    assert.equal(verifyVerbatimSpan(chart, 'HbA1c 7.0%', 6, 16).valid, false);
    assert.equal(verifyVerbatimSpan(chart, 'HbA1c', 0, 999).valid, false);
  });

  it('holds blurry <80% OCR scans and missing fax pages in Amber needs_review instead of hallucinating, and blocks when Gate 1 faults', () => {
    const blurry = evaluateCase(getCaseById('devon-takahashi-low-ocr'));
    assert.equal(blurry.evidenceMap.ocrConfidence, 74);
    assert.equal(blurry.evidenceMap.status, 'needs_review');
    assert.equal(blurry.evidenceMap.routingDecision, 'pharmacist_review');
    const screenCrit = blurry.evidenceMap.criteria.find((c) => c.id === 'contraindication-screen');
    assert.equal(screenCrit.status, 'needs_review');
    assert.match(screenCrit.holdReason, /74%.*<80% OCR/);

    // Legible diagnosis and step therapy on page 1 stay verified ("Found stays found")
    const diagCrit = blurry.evidenceMap.criteria.find((c) => c.id === 'specialist-diagnosis');
    assert.equal(diagCrit.status, 'evidence_found');

    // Faulting Gate 1 blocks Gate 2 completely
    const faultedCase = evaluateCase(getCaseById('nadia-kowalski-ready'), { simulateRedactorFault: true });
    assert.equal(faultedCase.redaction.blocked, true);
    assert.equal(faultedCase.evidenceMap.blocked, true);
    assert.equal(faultedCase.evidenceMap.status, 'blocked_by_redactor');
    assert.equal(faultedCase.evidenceMap.criteria.length, 0);
  });

  it('enforces Design E 4-model consensus + quote check + reader veto and preserves 120-call benchmark invariants', () => {
    // 4/4 agree + quote verified + no reader veto -> auto_assembled
    const settled = routeCriterionCall({
      modelVotes: ['evidence_found', 'evidence_found', 'evidence_found', 'missing'],
      quoteVerified: true,
      readerVeto: false
    });
    assert.equal(settled.autoDecided, true);
    assert.equal(settled.decision, 'evidence_found');

    // 2-2 split -> pharmacist_review
    const split = routeCriterionCall({
      modelVotes: ['evidence_found', 'evidence_found', 'missing', 'missing'],
      quoteVerified: true,
      readerVeto: false
    });
    assert.equal(split.autoDecided, false);
    assert.equal(split.decision, 'pharmacist_review');

    // Unverified quote -> pharmacist_review even if 4/4 models claim found
    const badQuote = routeCriterionCall({
      modelVotes: ['evidence_found', 'evidence_found', 'evidence_found', 'evidence_found'],
      quoteVerified: false,
      readerVeto: false
    });
    assert.equal(badQuote.autoDecided, false);
    assert.equal(badQuote.routeReason, 'quote_verification_failed');

    // Deterministic reader veto -> pharmacist_review
    const vetoed = routeCriterionCall({
      modelVotes: ['evidence_found', 'evidence_found', 'evidence_found', 'evidence_found'],
      quoteVerified: true,
      readerVeto: true
    });
    assert.equal(vetoed.autoDecided, false);
    assert.equal(vetoed.routeReason, 'deterministic_reader_veto');

    // Verify 120-call benchmark arithmetic
    assert.equal(ROUTING_EVAL_120_BENCHMARK.totalCalls, 120);
    assert.equal(
      ROUTING_EVAL_120_BENCHMARK.autoAssembledCalls + ROUTING_EVAL_120_BENCHMARK.routedToClinicianCalls,
      120
    );
    assert.equal(ROUTING_EVAL_120_BENCHMARK.autoAssembledCalls, 73);
    assert.equal(ROUTING_EVAL_120_BENCHMARK.routedToClinicianCalls, 47);
    assert.equal(ROUTING_EVAL_120_BENCHMARK.silentCoverageErrors, 0);

    // Verify 132-note redaction benchmark arithmetic
    assert.equal(PII_REDACTION_BENCHMARK.corpusNotes, 132);
    assert.equal(PII_REDACTION_BENCHMARK.totalIdentifiers, 2577);
    assert.equal(PII_REDACTION_BENCHMARK.silentLeaksInCleanDocs, 12);
    assert.equal(PII_REDACTION_BENCHMARK.presidioSilentMisses, 701);
  });

  it('stamps deterministic urn:pa-desk:sha256-target digests onto US Core Provenance entities in Gate 3', () => {
    const attested = evaluateCase(getCaseById('simone-beaulieu-provenance-gate'), {
      planId: 'meridian-strict',
      provenanceConfirmed: true
    });
    const provResources = attested.intakeBundle.entry
      .map((e) => e.resource)
      .filter((r) => r.resourceType === 'Provenance');
    assert.equal(provResources.length, 6);
    for (const prov of provResources) {
      const ident = prov.entity?.[0]?.what?.identifier;
      assert.equal(ident?.system, 'urn:pa-desk:sha256-target');
      assert.match(ident?.value || '', /^sha256:[0-9a-f]{64}$/);
    }
  });
});

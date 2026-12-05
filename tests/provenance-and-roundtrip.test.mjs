import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  PROFILES,
  PROVENANCE_MODES,
  DEFINITION_STEWARD_REGISTRY,
  buildProvenanceResource,
  parseProvenanceResource,
  evaluateBundleProvenance,
  applyHumanProvenanceAttestation,
  translateHl7v2ToFhirBundle,
  validateHandoffBundle,
  buildCms0057RoundTrip,
  getCaseById,
  evaluateCase
} from '../src/engine/index.js';

const rootDir = join(dirname(fileURLToPath(import.meta.url)), '..');

describe('HL7 FHIR R4 Provenance and Definition-Steward Gating', () => {
  it('defines all four establishment modes and marks only ocr_model_quote as requiring human confirmation', () => {
    assert.deepEqual(Object.keys(PROVENANCE_MODES), [
      'claim_feed',
      'ehr_extract',
      'ocr_model_quote',
      'clinician_confirmed'
    ]);
    assert.equal(PROVENANCE_MODES.claim_feed.trustedForAutomation, true);
    assert.equal(PROVENANCE_MODES.ehr_extract.trustedForAutomation, true);
    assert.equal(PROVENANCE_MODES.clinician_confirmed.trustedForAutomation, true);
    assert.equal(PROVENANCE_MODES.ocr_model_quote.trustedForAutomation, false);
    assert.equal(PROVENANCE_MODES.ocr_model_quote.requiresHumanReview, true);
  });

  it('builds and parses US Core Provenance resources with steward, canonical version, and deterministic expiry date', () => {
    const prov = buildProvenanceResource({
      id: 'prov-unit-1',
      targetRefs: ['QuestionnaireResponse/qr-1'],
      factDomain: 'step-therapy',
      mode: 'claim_feed',
      definitionVersion: '2026.2',
      occurredDate: '2026-10-01',
      freshnessDays: 60,
      authorDisplay: 'Synthetic Pharmacy Claim Feed',
      sourceTrace: 'ClaimFeed#1'
    });

    assert.equal(prov.resourceType, 'Provenance');
    assert.equal(prov.meta.profile[0], PROFILES.US_CORE_PROVENANCE);
    assert.equal(prov.target[0].reference, 'QuestionnaireResponse/qr-1');

    const parsed = parseProvenanceResource(prov);
    assert.equal(parsed.factDomain, 'step-therapy');
    assert.equal(parsed.mode, 'claim_feed');
    assert.equal(parsed.definitionVersion, '2026.2');
    assert.equal(parsed.steward, DEFINITION_STEWARD_REGISTRY['step-therapy'].steward);
    assert.equal(parsed.freshnessDays, 60);
    assert.equal(parsed.expiresOn, '2026-11-30');
  });

  it('emits linked Provenance resources across all governed domains during HL7 v2 translation', () => {
    const elena = getCaseById('elena-rostova-confirm');
    const { bundle } = translateHl7v2ToFhirBundle(elena.hl7Message);
    const provResources = bundle.entry
      .map((e) => e.resource)
      .filter((r) => r.resourceType === 'Provenance');

    assert.ok(provResources.length >= 5, `Expected >=5 Provenance resources, got ${provResources.length}`);
    const check = evaluateBundleProvenance(bundle, {
      referenceDate: elena.referenceDate,
      protocol: { requiredLabs: ['71426-1', '5196-1'] }
    });
    assert.equal(check.allVerified, true);
    assert.equal(check.counts.verified, 5);
  });

  it('blocks downstream automation on Simone Beaulieu when unconfirmed OCR quote, drifted definition version, and expired window appear', () => {
    const res = evaluateCase(getCaseById('simone-beaulieu-provenance-gate'), { planId: 'meridian-strict' });

    // Surface wire, packet, and clinical thresholds all pass
    assert.equal(res.validation.counts.schemaPass, 5);
    assert.equal(res.validation.counts.adminPass, 4);
    assert.equal(res.validation.counts.clinicalMeets, 6);

    // Provenance and steward gate deterministically blocks automation
    assert.equal(res.validation.overallStatus, 'hold_provenance_review');
    assert.equal(res.validation.readyForPas, false);
    assert.equal(res.validation.counts.provenanceVerified, 2);
    assert.equal(res.validation.counts.provenanceTotal, 5);

    const byId = Object.fromEntries(res.validation.provenanceChecks.map((p) => [p.id, p]));
    assert.equal(byId['prov-step-therapy'].status, 'unconfirmed_provenance');
    assert.equal(byId['prov-disease-severity'].status, 'definition_drift');
    assert.equal(byId['prov-coverage-eligibility'].status, 'expired_provenance');
    assert.equal(byId['prov-clinical-indication'].status, 'verified');
    assert.equal(byId['prov-safety-labs'].status, 'verified');
  });

  it('clears Simone Beaulieu to ready_to_submit when human provenance attestation upgrades records to clinician_confirmed and syncs steward versions', () => {
    const attested = evaluateCase(getCaseById('simone-beaulieu-provenance-gate'), {
      planId: 'meridian-strict',
      provenanceConfirmed: true
    });

    assert.equal(attested.validation.overallStatus, 'ready_to_submit');
    assert.equal(attested.validation.readyForPas, true);
    assert.equal(attested.validation.counts.provenanceVerified, 5);
    assert.equal(
      attested.validation.provenanceChecks.every((p) => !p.blocksAutomation),
      true
    );
  });

  it('blocks automation in isolation when only ocr_model_quote is introduced on an otherwise clean case', () => {
    const nadia = structuredClone(getCaseById('nadia-kowalski-ready').nativeFhirBundle);
    const stepProv = nadia.entry.find((e) => e.resource.id === 'prov-step-301').resource;
    stepProv.activity.coding[0].code = 'ocr_model_quote';
    stepProv.activity.coding[0].display = 'OCR or model quote';

    const val = validateHandoffBundle(nadia, {
      planId: 'meridian-strict',
      protocolId: 'semaglutide-cardiometabolic',
      referenceDate: '2026-12-05'
    });
    assert.equal(val.overallStatus, 'hold_provenance_review');
    assert.equal(val.readyForPas, false);
    const check = val.provenanceChecks.find((c) => c.id === 'prov-step-therapy');
    assert.equal(check.status, 'unconfirmed_provenance');
  });

  it('blocks automation in isolation when steward owner mismatches or canonical version drifts', () => {
    const nadia = structuredClone(getCaseById('nadia-kowalski-ready').nativeFhirBundle);
    const condProv = nadia.entry.find((e) => e.resource.id === 'prov-cond-301').resource;
    const verExt = condProv.extension.find((x) => x.url.endsWith('definition-version'));
    verExt.valueString = '2024.9';

    const val = validateHandoffBundle(nadia, {
      planId: 'meridian-strict',
      protocolId: 'semaglutide-cardiometabolic',
      referenceDate: '2026-12-05'
    });
    assert.equal(val.overallStatus, 'hold_provenance_review');
    assert.equal(val.readyForPas, false);
    const check = val.provenanceChecks.find((c) => c.id === 'prov-clinical-indication');
    assert.equal(check.status, 'definition_drift');
  });

  it('blocks automation in isolation when a Provenance resource is stripped from a native Bundle', () => {
    const nadia = structuredClone(getCaseById('nadia-kowalski-ready').nativeFhirBundle);
    nadia.entry = nadia.entry.filter((e) => e.resource.id !== 'prov-lab-301');

    const val = validateHandoffBundle(nadia, {
      planId: 'meridian-strict',
      protocolId: 'semaglutide-cardiometabolic',
      referenceDate: '2026-12-05'
    });
    assert.equal(val.overallStatus, 'hold_provenance_review');
    assert.equal(val.readyForPas, false);
    const check = val.provenanceChecks.find((c) => c.id === 'prov-safety-labs');
    assert.equal(check.status, 'missing_provenance');
  });

  it('keeps applyHumanProvenanceAttestation idempotent on already-verified Provenance bundles', () => {
    const nadia = getCaseById('nadia-kowalski-ready').nativeFhirBundle;
    const once = applyHumanProvenanceAttestation(nadia, { referenceDate: '2026-12-05' });
    const val = validateHandoffBundle(once, {
      planId: 'meridian-strict',
      protocolId: 'semaglutide-cardiometabolic',
      referenceDate: '2026-12-05'
    });
    assert.equal(val.overallStatus, 'ready_to_submit');
    assert.equal(val.counts.provenanceVerified, 5);
  });
});

describe('CMS-0057-F Prior Authorization API End-to-End Round-Trip (CRD -> DTR -> PAS -> ClaimResponse)', () => {
  it('assigns 7-calendar-day standard SLA on routine referrals and 72-hour expedited SLA on STAT or ASAP referrals in CRD', () => {
    const routine = evaluateCase(getCaseById('nadia-kowalski-ready'));
    assert.equal(routine.roundTrip.crd.hook, 'order-select');
    assert.equal(routine.roundTrip.crd.card.coverageInformation.cms0057Sla.category, 'standard');
    assert.equal(routine.roundTrip.crd.card.coverageInformation.cms0057Sla.maxHours, 168);

    const asap = evaluateCase(getCaseById('tariq-almansoor-missing-page'));
    assert.equal(asap.roundTrip.crd.card.coverageInformation.cms0057Sla.category, 'expedited');
    assert.equal(asap.roundTrip.crd.card.coverageInformation.cms0057Sla.maxHours, 72);
  });

  it('certifies Nadia Kowalski end-to-end with ClaimResponse outcome="complete", X12 278 HCR01 A1, and 180-day preAuthPeriod', () => {
    const res = evaluateCase(getCaseById('nadia-kowalski-ready'), { planId: 'meridian-strict' });
    const rt = res.roundTrip;

    assert.equal(rt.crd.stageState, 'done');
    assert.equal(rt.dtr.status, 'complete');
    assert.equal(rt.dtr.prefilledCount, 6);
    assert.equal(rt.pas.transmittable, true);
    assert.equal(rt.pas.provenanceCount, 5);

    const pr = rt.payerResponse;
    assert.equal(pr.disposition, 'complete');
    assert.equal(pr.fhirOutcome, 'complete');
    assert.equal(pr.x12.hcr01Code, 'A1');
    assert.match(pr.authNumber, /^PA-MER-2026-\d{5}$/);
    assert.equal(pr.effectivePeriod.start, '2026-12-05');
    assert.equal(pr.effectivePeriod.end, '2027-06-03');
    assert.equal(pr.pendedDocumentationRequest, null);
    assert.equal(pr.responseBundle.meta.profile[0], PROFILES.PAS_RESPONSE_BUNDLE);
    assert.equal(pr.responseBundle.entry[0].resource.resourceType, 'ClaimResponse');
  });

  it('flips Carmen Delgado from X12 278 A4 pended on Meridian Strict to X12 278 A1 complete with auth number on Pelican Choice', () => {
    const strict = evaluateCase(getCaseById('carmen-delgado-plan-sensitive'), { planId: 'meridian-strict' });
    assert.equal(strict.roundTrip.payerResponse.disposition, 'pended');
    assert.equal(strict.roundTrip.payerResponse.fhirOutcome, 'queued');
    assert.equal(strict.roundTrip.payerResponse.x12.hcr01Code, 'A4');
    assert.equal(strict.roundTrip.payerResponse.x12.pwkAttachmentType.code, 'DG');
    assert.equal(strict.roundTrip.payerResponse.authNumber, null);
    assert.ok(strict.roundTrip.payerResponse.pendedDocumentationRequest.payload.length >= 2);

    const flex = evaluateCase(getCaseById('carmen-delgado-plan-sensitive'), { planId: 'pelican-flex' });
    assert.equal(flex.roundTrip.payerResponse.disposition, 'complete');
    assert.equal(flex.roundTrip.payerResponse.x12.hcr01Code, 'A1');
    assert.match(flex.roundTrip.payerResponse.authNumber, /^PA-PEL-2026-/);
  });

  it('transitions Elena Rostova from X12 278 A4 pended (PWK OZ) to X12 278 A1 complete when clinicianConfirmed is set', () => {
    const pending = evaluateCase(getCaseById('elena-rostova-confirm'));
    assert.equal(pending.roundTrip.dtr.status, 'awaiting_clinician_confirm');
    assert.equal(pending.roundTrip.payerResponse.disposition, 'pended');
    assert.equal(pending.roundTrip.payerResponse.x12.hcr01Code, 'A4');
    assert.equal(pending.roundTrip.payerResponse.x12.pwkAttachmentType.code, 'OZ');

    const signed = evaluateCase(getCaseById('elena-rostova-confirm'), { clinicianConfirmed: true });
    assert.equal(signed.validation.overallStatus, 'ready_to_submit');
    assert.equal(signed.roundTrip.dtr.status, 'complete');
    assert.equal(signed.roundTrip.payerResponse.disposition, 'complete');
    assert.equal(signed.roundTrip.payerResponse.x12.hcr01Code, 'A1');
    assert.ok(signed.roundTrip.payerResponse.authNumber);
  });

  it('maps missing fax pages to X12 PWK B4 and expired or blurry labs to X12 PWK LA in CommunicationRequest', () => {
    const faxHold = evaluateCase(getCaseById('tariq-almansoor-missing-page'));
    assert.equal(faxHold.roundTrip.payerResponse.disposition, 'pended');
    assert.equal(faxHold.roundTrip.payerResponse.x12.pwkAttachmentType.code, 'B4');
    assert.equal(
      faxHold.roundTrip.payerResponse.pendedDocumentationRequest.resourceType,
      'CommunicationRequest'
    );

    const expiredLab = evaluateCase(getCaseById('marcus-vance-expired-lab'), { planId: 'meridian-strict' });
    assert.equal(expiredLab.roundTrip.payerResponse.disposition, 'pended');
    assert.equal(expiredLab.roundTrip.payerResponse.x12.pwkAttachmentType.code, 'LA');

    const blurry = evaluateCase(getCaseById('devon-takahashi-low-ocr'));
    assert.equal(blurry.roundTrip.payerResponse.disposition, 'pended');
    assert.equal(blurry.roundTrip.payerResponse.x12.pwkAttachmentType.code, 'LA');
  });

  it('returns ClaimResponse outcome="error" with X12 278 HCR01 A3 and AAA 15, 43, and 62 reject codes on broken wire exports', () => {
    const broken = evaluateCase(getCaseById('owen-lindqvist-interface-defect'));
    const pr = broken.roundTrip.payerResponse;

    assert.equal(broken.roundTrip.crd.stageState, 'blocked');
    assert.equal(pr.disposition, 'error');
    assert.equal(pr.fhirOutcome, 'error');
    assert.equal(pr.x12.hcr01Code, 'A3');
    assert.equal(pr.authNumber, null);
    assert.equal(pr.pendedDocumentationRequest, null);

    const aaaCodes = pr.x12.aaaRejectCodes.map((c) => c.code).sort();
    assert.deepEqual(aaaCodes, ['15', '43', '62']);
  });

  it('maintains valid internal FHIR references across both PAS Request Bundle and PAS Response Bundle on valid cases', () => {
    const collectRefs = (obj, out = []) => {
      if (!obj || typeof obj !== 'object') return out;
      if (typeof obj.reference === 'string' && obj.reference.includes('/')) out.push(obj.reference);
      for (const v of Object.values(obj)) {
        if (v && typeof v === 'object') collectRefs(v, out);
      }
      return out;
    };

    for (const caseId of ['nadia-kowalski-ready', 'simone-beaulieu-provenance-gate', 'marcus-vance-expired-lab']) {
      const ev = evaluateCase(getCaseById(caseId));
      const reqIds = new Set(ev.pasBundle.entry.map((e) => `${e.resource.resourceType}/${e.resource.id}`));
      for (const ref of collectRefs(ev.pasBundle.entry.map((e) => e.resource))) {
        if (!ref.startsWith('http') && !ref.startsWith('urn:')) {
          assert.equal(reqIds.has(ref), true, `Unresolved ref ${ref} in PAS Request Bundle for ${caseId}`);
        }
      }

      const respBundle = ev.roundTrip.payerResponse.responseBundle;
      const respIds = new Set([
        ...respBundle.entry.map((e) => `${e.resource.resourceType}/${e.resource.id}`),
        'Claim/pas-claim-1'
      ]);
      for (const ref of collectRefs(respBundle.entry.map((e) => e.resource))) {
        if (!ref.startsWith('http') && !ref.startsWith('urn:')) {
          assert.equal(respIds.has(ref), true, `Unresolved ref ${ref} in PAS Response Bundle for ${caseId}`);
        }
      }
    }
  });

  it('configures responsive CSS breakpoints for the 4-stage roundtrip strip and 4-tab mode bar without ellipses', () => {
    const css = readFileSync(join(rootDir, 'styles.css'), 'utf8');
    const html = readFileSync(join(rootDir, 'index.html'), 'utf8');

    assert.match(html, /data-mode="provenance"/);
    assert.match(html, /data-mode="roundtrip"/);
    assert.match(css, /@media\s*\(max-width:\s*1200px\)[\s\S]*?\.roundtrip-strip\s*\{[\s\S]*?flex-direction:\s*column/);
    assert.equal(/text-overflow\s*:\s*ellipsis/i.test(css), false);
    assert.equal(/line-clamp/i.test(css), false);
  });

  it('builds round-trip directly via buildCms0057RoundTrip when invoked standalone on a validated bundle', () => {
    const nadia = getCaseById('nadia-kowalski-ready');
    const validation = validateHandoffBundle(nadia.nativeFhirBundle, {
      planId: 'meridian-strict',
      protocolId: nadia.protocolId,
      referenceDate: nadia.referenceDate
    });
    const rt = buildCms0057RoundTrip(nadia.nativeFhirBundle, validation);
    assert.equal(rt.steps.length, 4);
    assert.equal(rt.payerResponse.disposition, 'complete');
  });
});

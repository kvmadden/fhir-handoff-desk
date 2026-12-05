import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeNpiCheckDigit,
  validateNpi,
  getCaseById,
  evaluateCase,
  validateHandoffBundle
} from '../src/engine/index.js';

describe('Clinical, administrative, and interoperability rule engine', () => {
  it('computes and verifies CMS 80840 Luhn check digits on 10-digit US NPIs', () => {
    assert.equal(computeNpiCheckDigit('123456789'), '3');
    assert.equal(validateNpi('1234567893').valid, true);
    assert.equal(validateNpi('1407825318').valid, true);
    assert.equal(validateNpi('1234567890').valid, false);
    assert.equal(validateNpi('9234567893').valid, false);
    assert.equal(validateNpi('12345').valid, false);
  });

  it('clears complete native FHIR R4 referral (Nadia Kowalski) for immediate Da Vinci PAS transmission', () => {
    const res = evaluateCase(getCaseById('nadia-kowalski-ready'), { planId: 'meridian-strict' });
    assert.equal(res.validation.overallStatus, 'ready_to_submit');
    assert.equal(res.validation.readyForPas, true);
    assert.equal(res.validation.counts.schemaPass, 5);
    assert.equal(res.validation.counts.adminPass, 4);
    assert.equal(res.validation.counts.clinicalMeets, 6);
  });

  it('accepts partner pregnancy planning as methotrexate contraindication and routes palmar-plantar <3% BSA to clinician confirm', () => {
    const res = evaluateCase(getCaseById('elena-rostova-confirm'), { planId: 'meridian-strict' });
    assert.equal(res.validation.overallStatus, 'clinician_confirmation');
    assert.equal(res.validation.readyForPas, true);

    const stepCheck = res.validation.clinicalChecks.find((c) => c.id === 'clinical-step-therapy');
    assert.equal(stepCheck.status, 'meets');
    assert.match(stepCheck.detail, /partner is planning pregnancy/i);

    const sevCheck = res.validation.clinicalChecks.find((c) => c.id === 'clinical-severity');
    assert.equal(sevCheck.status, 'clinician_confirm');
    assert.match(sevCheck.detail, /hands and feet/i);
  });

  it('preserves confirmed clinical findings when middle fax page 3 of 4 is missing (Found stays found)', () => {
    const res = evaluateCase(getCaseById('tariq-almansoor-missing-page'), { planId: 'meridian-strict' });
    assert.equal(res.validation.overallStatus, 'hold_incomplete_packet');
    assert.equal(res.validation.readyForPas, false);
    assert.equal(res.validation.counts.clinicalMeets, 6);

    const pageCheck = res.validation.adminChecks.find((c) => c.id === 'packet-pages');
    assert.equal(pageCheck.status, 'admin_gap');
    assert.match(pageCheck.detail, /Missing page 3 of 4/);
  });

  it('blocks negative does_not_meet findings when scan OCR confidence is below 85% or unread lines >=15%', () => {
    const res = evaluateCase(getCaseById('devon-takahashi-low-ocr'), { planId: 'meridian-strict' });
    assert.equal(res.validation.overallStatus, 'hold_illegible_scan');

    const hbsAgCheck = res.validation.clinicalChecks.find((c) => c.id === 'lab-5196-1');
    assert.equal(hbsAgCheck.status, 'uncertain');
    assert.equal(hbsAgCheck.blockedByOcr, true);
    assert.equal(
      res.validation.clinicalChecks.some((c) => c.status === 'does_not_meet'),
      false,
      'Low OCR must block every does_not_meet conclusion on unextracted items'
    );
  });

  it('separates expired LOINC lab recency from missing prescriber signature across plan profiles', () => {
    const strict = evaluateCase(getCaseById('marcus-vance-expired-lab'), { planId: 'meridian-strict' });
    assert.equal(strict.validation.overallStatus, 'action_clinical_gap');
    const tbStrict = strict.validation.clinicalChecks.find((c) => c.id === 'lab-71426-1');
    assert.equal(tbStrict.status, 'does_not_meet');
    assert.equal(tbStrict.recency.elapsedDays, 244);

    // Switching to Pelican Choice (365-day TB window) clears clinical criteria and isolates the unsigned order as an admin gap
    const flex = evaluateCase(getCaseById('marcus-vance-expired-lab'), { planId: 'pelican-flex' });
    assert.equal(flex.validation.overallStatus, 'hold_admin_gap');
    assert.equal(flex.validation.counts.clinicalMeets, 6);
    const sigCheck = flex.validation.adminChecks.find((c) => c.id === 'prescriber-signature');
    assert.equal(sigCheck.status, 'admin_gap');
  });

  it('keeps uncertain distinct from does_not_meet on approximate age and undated trial duration, and honors plan opt-in', () => {
    const strict = evaluateCase(getCaseById('carmen-delgado-plan-sensitive'), { planId: 'meridian-strict' });
    assert.equal(strict.validation.overallStatus, 'action_clarify_evidence');
    const ageStrict = strict.validation.clinicalChecks.find((c) => c.id === 'clinical-age');
    const trialStrict = strict.validation.clinicalChecks.find((c) => c.id === 'clinical-step-therapy');
    assert.equal(ageStrict.status, 'uncertain');
    assert.equal(trialStrict.status, 'uncertain');

    const flex = evaluateCase(getCaseById('carmen-delgado-plan-sensitive'), { planId: 'pelican-flex' });
    assert.equal(flex.validation.overallStatus, 'ready_to_submit');
    assert.equal(flex.validation.readyForPas, true);
  });

  it('catches broken internal FHIR references, invalid NPI check digits, uncoded RxNorm drugs, and malformed Bundles', () => {
    const broken = evaluateCase(getCaseById('owen-lindqvist-interface-defect'), { planId: 'meridian-strict' });
    assert.equal(broken.validation.overallStatus, 'hold_interface_error');
    const failedIds = broken.validation.schemaChecks.filter((c) => c.status === 'fail').map((c) => c.id);
    assert.deepEqual(failedIds, ['bundle-references', 'practitioner-npi', 'medication-rxnorm']);

    const nullBundle = validateHandoffBundle({ resourceType: 'Patient' });
    assert.equal(nullBundle.overallStatus, 'hold_interface_error');
    assert.equal(nullBundle.schemaChecks[0].id, 'bundle-root');
  });
});

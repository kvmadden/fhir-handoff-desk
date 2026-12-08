import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  translateHl7v2ToFhirBundle,
  validateHandoffBundle,
  getCaseById,
  evaluateCase
} from '../src/engine/index.js';

describe('UI layout invariants and clinical edge cases', () => {
  it('rejects short step-therapy duration (<12 weeks) as does_not_meet even under Pelican Choice duration-flexible plan', () => {
    const base = getCaseById('tariq-almansoor-missing-page').hl7Message
      .replace('pages_received=1+2+4', 'pages_received=1+2+3+4')
      .replace('start=2026-06-01,stop=2026-09-14,duration_weeks=15', 'duration_weeks=4');
    const { bundle, metadata } = translateHl7v2ToFhirBundle(base, { referenceDate: '2026-12-05' });
    const res = validateHandoffBundle(bundle, { planId: 'pelican-flex', metadata, referenceDate: '2026-12-05' });
    const step = res.clinicalChecks.find((c) => c.id === 'clinical-step-therapy');
    assert.equal(step.status, 'does_not_meet');
    assert.equal(res.overallStatus, 'action_clinical_gap');
  });

  it('flags missing OBX-14 lab collection date as uncertain rather than meets or does_not_meet', () => {
    const base = getCaseById('elena-rostova-confirm').hl7Message.replace(
      'OBX|2|CWE|71426-1^TB IGRA screen^LN||Negative||||||F|||20261025',
      'OBX|2|CWE|71426-1^TB IGRA screen^LN||Negative||||||F|||'
    );
    const { bundle, metadata } = translateHl7v2ToFhirBundle(base, { referenceDate: '2026-12-05' });
    const res = validateHandoffBundle(bundle, { planId: 'meridian-strict', metadata, referenceDate: '2026-12-05' });
    const tb = res.clinicalChecks.find((c) => c.id === 'lab-71426-1');
    assert.equal(tb.status, 'uncertain');
  });

  it('waives separate prescriber signature on Harbor Exchange while enforcing 90-day lab recency', () => {
    const marcus = evaluateCase(getCaseById('marcus-vance-expired-lab'), { planId: 'harbor-tight' });
    const sig = marcus.validation.adminChecks.find((c) => c.id === 'prescriber-signature');
    const tb = marcus.validation.clinicalChecks.find((c) => c.id === 'lab-71426-1');
    assert.equal(sig.status, 'pass');
    assert.equal(tb.status, 'does_not_meet');
    assert.equal(tb.recency.maxDays, 90);
  });

  it('marks underage patient (<18 years) as does_not_meet on adult biologic protocol', () => {
    const underage = getCaseById('elena-rostova-confirm').hl7Message.replace('19880614', '20130614');
    const { bundle, metadata } = translateHl7v2ToFhirBundle(underage, { referenceDate: '2026-12-05' });
    const res = validateHandoffBundle(bundle, { planId: 'meridian-strict', metadata, referenceDate: '2026-12-05' });
    const age = res.clinicalChecks.find((c) => c.id === 'clinical-age');
    assert.equal(age.status, 'does_not_meet');
  });
});

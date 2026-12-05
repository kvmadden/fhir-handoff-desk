import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  PROFILES,
  getCaseById,
  evaluateCase
} from '../src/engine/index.js';

const rootDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const cliPath = join(rootDir, 'bin', 'fhir-handoff.mjs');

describe('HL7 Da Vinci PAS Request Bundle assembly and CLI verification', () => {
  it('places Claim (use="preauthorization") as entry[0] with profile-pas-request-bundle and sequenced supportingInfo', () => {
    const res = evaluateCase(getCaseById('nadia-kowalski-ready'), { planId: 'meridian-strict' });
    const pas = res.pasBundle;

    assert.equal(pas.resourceType, 'Bundle');
    assert.equal(pas.meta.profile[0], PROFILES.PAS_REQUEST_BUNDLE);
    assert.ok(pas.entry.length >= 8);

    const firstResource = pas.entry[0].resource;
    assert.equal(firstResource.resourceType, 'Claim');
    assert.equal(firstResource.use, 'preauthorization');
    assert.equal(firstResource.meta.profile[0], PROFILES.PAS_CLAIM);
    assert.equal(firstResource.patient.reference, 'Patient/pat-301');
    assert.equal(firstResource.insurance[0].coverage.reference, 'Coverage/cov-301');
    assert.equal(firstResource.supportingInfo.length, 3);
    assert.equal(firstResource.supportingInfo[0].valueReference.reference, 'QuestionnaireResponse/qr-301');
  });

  it('tracks closed-loop Task output reference only when pre-submission checks clear for PAS', () => {
    const ready = evaluateCase(getCaseById('nadia-kowalski-ready'));
    assert.equal(ready.closedLoopTask.status, 'accepted');
    assert.equal(ready.closedLoopTask.output.length, 1);

    const held = evaluateCase(getCaseById('tariq-almansoor-missing-page'));
    assert.equal(held.closedLoopTask.status, 'on-hold');
    assert.equal(held.closedLoopTask.output.length, 0);
  });

  it('runs CLI --all --json, --case --pas --json, and --roundtrip / --provenance flags cleanly from child process', () => {
    const allRaw = execFileSync(process.execPath, [cliPath, '--all', '--json'], { encoding: 'utf8' });
    const summary = JSON.parse(allRaw);
    assert.equal(summary.length, 8);
    assert.equal(summary[0].id, 'nadia-kowalski-ready');
    assert.equal(summary[0].readyForPas, true);
    assert.equal(summary[0].roundTripDisposition, 'complete');
    assert.equal(summary[0].x12ActionCode, 'A1');
    assert.match(summary[0].authNumber, /^PA-MER-2026-/);

    const simoneSummary = summary.find((s) => s.id === 'simone-beaulieu-provenance-gate');
    assert.equal(simoneSummary.overallStatus, 'hold_provenance_review');
    assert.equal(simoneSummary.readyForPas, false);
    assert.equal(simoneSummary.roundTripDisposition, 'pended');
    assert.equal(simoneSummary.x12ActionCode, 'A4');

    const singleRaw = execFileSync(
      process.execPath,
      [cliPath, '--case', 'elena-rostova-confirm', '--pas', '--json'],
      { encoding: 'utf8' }
    );
    const single = JSON.parse(singleRaw);
    assert.equal(single.validation.overallStatus, 'clinician_confirmation');
    assert.equal(single.pasBundle.entry[0].resource.resourceType, 'Claim');

    const attestedRaw = execFileSync(
      process.execPath,
      [cliPath, '--case', 'simone-beaulieu-provenance-gate', '--confirm-provenance', '--roundtrip', '--json'],
      { encoding: 'utf8' }
    );
    const attested = JSON.parse(attestedRaw);
    assert.equal(attested.validation.overallStatus, 'ready_to_submit');
    assert.equal(attested.roundTrip.payerResponse.disposition, 'complete');
    assert.equal(attested.roundTrip.payerResponse.x12.hcr01Code, 'A1');
  });
});

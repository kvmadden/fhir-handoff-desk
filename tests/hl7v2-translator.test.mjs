import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  getHl7Field,
  parseHl7Date,
  translateHl7v2ToFhirBundle,
  getCaseById,
  CODE_SYSTEMS
} from '../src/engine/index.js';

describe('HL7 v2.5.1 segment indexing and FHIR R4 normalization', () => {
  it('indexes MSH-1 as field separator and MSH-9/MSH-12 accurately', () => {
    const msh = 'MSH|^~\\&|EHR_DERM|HARBORVIEW_DERM|INTAKE_HUB|BAY_SPECIALTY_RX|20261205091000||REF^I12^REF_I12|MSG-101|P|2.5.1';
    assert.equal(getHl7Field(msh, 1), '|');
    assert.equal(getHl7Field(msh, 2), '^~\\&');
    assert.equal(getHl7Field(msh, 3), 'EHR_DERM');
    assert.equal(getHl7Field(msh, 4), 'HARBORVIEW_DERM');
    assert.equal(getHl7Field(msh, 9), 'REF^I12^REF_I12');
    assert.equal(getHl7Field(msh, 10), 'MSG-101');
    assert.equal(getHl7Field(msh, 12), '2.5.1');
  });

  it('indexes non-MSH segments (PID-3, PID-5, PID-7, PID-8) using standard 1-based positions', () => {
    const pid = 'PID|1||MRN-40821^^^HARBORVIEW^MR||Rostova^Elena^M||19880614|F';
    assert.equal(getHl7Field(pid, 1), '1');
    assert.equal(getHl7Field(pid, 3), 'MRN-40821^^^HARBORVIEW^MR');
    assert.equal(getHl7Field(pid, 5), 'Rostova^Elena^M');
    assert.equal(getHl7Field(pid, 7), '19880614');
    assert.equal(getHl7Field(pid, 8), 'F');
  });

  it('parses full YYYYMMDD, partial YYYYMM, and year-only YYYY HL7 dates with explicit precision', () => {
    assert.deepEqual(parseHl7Date('19880614'), { iso: '1988-06-14', precision: 'day', raw: '19880614' });
    assert.deepEqual(parseHl7Date('202611'), { iso: '2026-11', precision: 'month', raw: '202611' });
    assert.deepEqual(parseHl7Date('1982'), { iso: '1982', precision: 'year', raw: '1982' });
    assert.deepEqual(parseHl7Date(''), { iso: null, precision: 'missing', raw: '' });
  });

  it('translates REF^I12 message into linked FHIR R4 resources with segment provenance', () => {
    const elena = getCaseById('elena-rostova-confirm');
    const { bundle, metadata } = translateHl7v2ToFhirBundle(elena.hl7Message);

    assert.equal(bundle.resourceType, 'Bundle');
    assert.equal(metadata.messageType, 'REF^I12');
    assert.equal(metadata.controlId, 'MSG-101');

    const types = new Set(bundle.entry.map((e) => e.resource.resourceType));
    for (const expected of [
      'Patient',
      'Practitioner',
      'Organization',
      'Coverage',
      'Condition',
      'ServiceRequest',
      'MedicationRequest',
      'Observation',
      'QuestionnaireResponse',
      'Task'
    ]) {
      assert.ok(types.has(expected), `Expected Bundle to contain ${expected}`);
    }

    const medReq = bundle.entry.find((e) => e.resource.resourceType === 'MedicationRequest').resource;
    assert.equal(medReq.medicationCodeableConcept.coding[0].system, CODE_SYSTEMS.RXNORM);
    assert.equal(medReq.medicationCodeableConcept.coding[0].code, '2166041');
    assert.match(metadata.provenanceMap['Patient/pat-1'], /PID/);
    assert.match(metadata.provenanceMap['Observation/obs-2'], /OBX\[2\]/);
  });

  it('translates ORM^O01 pharmacy order message and links Task.focus to MedicationRequest', () => {
    const marcus = getCaseById('marcus-vance-expired-lab');
    const { bundle, metadata } = translateHl7v2ToFhirBundle(marcus.hl7Message);
    assert.equal(metadata.messageType, 'ORM^O01');

    const task = bundle.entry.find((e) => e.resource.resourceType === 'Task').resource;
    assert.equal(task.focus.reference, 'MedicationRequest/medreq-1');
    assert.equal(task.for.reference, 'Patient/pat-1');
  });

  it('rejects malformed input lacking an MSH header segment', () => {
    assert.throws(
      () => translateHl7v2ToFhirBundle('PID|1||MRN-1||Doe^Jane||19900101|F'),
      /valid MSH segment/
    );
  });
});

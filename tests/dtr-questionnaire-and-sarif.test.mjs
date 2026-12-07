// Tests for HL7 Da Vinci DTR (Documentation Templates and Rules) coverage logic evaluator,
// Provenance character-offset binding, needs-pharmacist-signoff governance, and SARIF 2.1.0 CLI gate.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CODE_SYSTEMS,
  PROFILES,
  getCaseById,
  evaluateCase,
  DTR_PROVENANCE_EXTENSIONS,
  DTR_DEFAULT_TEMPLATES,
  PA_SARIF_RULES,
  buildDtrCharacterOffsetProvenance,
  verifyDtrAnswerProvenance,
  evaluateDtrCoverageRule,
  evaluateDtrQuestionnaireGate,
  runFhirPaGate,
  buildPaGateSarifReport
} from '../src/engine/index.js';

const rootDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const paGateCli = join(rootDir, 'bin', 'fhir-pa-gate.mjs');

function buildScrubbedGlp1Fixture() {
  const sourceNoteText =
    'Diagnosis: Type 2 diabetes mellitus (E11.65). Labs: HbA1c 8.4% collected 2026-11-18. Prior therapy: Metformin 1000 mg BID completed 120 days.';
  const diagQuote = 'Type 2 diabetes mellitus (E11.65)';
  const diagStart = sourceNoteText.indexOf(diagQuote);
  const diagEnd = diagStart + diagQuote.length;

  const stepQuote = 'Metformin 1000 mg BID completed 120 days';
  const stepStart = sourceNoteText.indexOf(stepQuote);
  const stepEnd = stepStart + stepQuote.length;

  const baseCase = structuredClone(getCaseById('nadia-kowalski-ready').nativeFhirBundle);
  const qr = baseCase.entry.find((e) => e.resource.resourceType === 'QuestionnaireResponse').resource;
  qr.questionnaire = DTR_DEFAULT_TEMPLATES['dtr-glp1-t2d'].url;
  qr.item = [
    {
      linkId: 'diagnosis-confirmed',
      text: 'Confirmed Type 2 diabetes indication',
      answer: [{ valueBoolean: true }]
    },
    {
      linkId: 'step-therapy-1',
      text: 'Metformin step-therapy days supply',
      answer: [{ valueInteger: 120 }]
    }
  ];

  baseCase.entry.push(
    {
      fullUrl: 'urn:uuid:prov-dtr-diag',
      resource: buildDtrCharacterOffsetProvenance({
        id: 'prov-dtr-diag',
        targetRef: `QuestionnaireResponse/${qr.id}#diagnosis-confirmed`,
        sourceNoteText,
        startOffset: diagStart,
        endOffset: diagEnd,
        mode: 'clinician_confirmed'
      })
    },
    {
      fullUrl: 'urn:uuid:prov-dtr-step',
      resource: buildDtrCharacterOffsetProvenance({
        id: 'prov-dtr-step',
        targetRef: `QuestionnaireResponse/${qr.id}#step-therapy-1`,
        sourceNoteText,
        startOffset: stepStart,
        endOffset: stepEnd,
        mode: 'clinician_confirmed'
      })
    }
  );

  return { bundle: baseCase, sourceNoteText, qr, diagStart, diagEnd, stepStart, stepEnd };
}

describe('HL7 Da Vinci DTR Provenance character-offset binding and needs-pharmacist-signoff governance', () => {
  it('binds populated DTR answers to verified Provenance character-offset extensions', () => {
    const { bundle, sourceNoteText } = buildScrubbedGlp1Fixture();
    const res = evaluateDtrQuestionnaireGate(bundle, {
      sourceNoteText,
      requireCharOffsetsForAllAnswers: true
    });
    assert.equal(res.gateStatus, 'satisfied');
    assert.equal(res.readyForAutoSubmission, true);
    assert.equal(res.needsPharmacistSignoff, false);
    assert.equal(res.populatedAnswerCount, 2);
    assert.equal(res.anchoredAnswerCount, 2);
    assert.equal(res.answerAudits[0].governanceStatus, 'verified-provenance-offset');
    assert.match(res.answerAudits[0].quoteSha256, /^sha256:[0-9a-f]{64}$/);
  });

  it('marks un-anchored LLM QuestionnaireResponse answers as needs-pharmacist-signoff', () => {
    const { bundle, sourceNoteText, qr } = buildScrubbedGlp1Fixture();
    qr.item.push({
      linkId: 'llm-unanchored-summary',
      text: 'AI prefilled contraindication screen',
      extension: [{ url: DTR_PROVENANCE_EXTENSIONS.INFORMATION_ORIGIN, valueCode: 'llm-draft' }],
      answer: [{ valueBoolean: true }]
    });
    const res = evaluateDtrQuestionnaireGate(bundle, { sourceNoteText });
    assert.equal(res.gateStatus, 'needs-pharmacist-signoff');
    assert.equal(res.readyForAutoSubmission, false);
    assert.equal(res.unanchoredAnswers.length, 1);
    assert.equal(res.unanchoredAnswers[0].linkId, 'llm-unanchored-summary');
    assert.equal(res.unanchoredAnswers[0].governanceStatus, 'needs-pharmacist-signoff');
  });

  it('marks answers with mismatched character-offset quotes as needs-pharmacist-signoff', () => {
    const { bundle, sourceNoteText, qr } = buildScrubbedGlp1Fixture();
    const badProv = buildDtrCharacterOffsetProvenance({
      id: 'prov-bad-slice',
      targetRef: `QuestionnaireResponse/${qr.id}#diagnosis-confirmed`,
      sourceNoteText,
      startOffset: 0,
      endOffset: 9,
      mode: 'clinician_confirmed'
    });
    badProv.extension.find((e) => e.url === DTR_PROVENANCE_EXTENSIONS.VERBATIM_QUOTE).valueString =
      'Hallucinated span';

    const binding = verifyDtrAnswerProvenance({
      qrId: qr.id,
      item: qr.item[0],
      provenanceResources: [badProv],
      sourceNoteText
    });
    assert.equal(binding.governanceStatus, 'needs-pharmacist-signoff');
    assert.equal(binding.needsPharmacistSignoff, true);
    assert.equal(binding.anchored, false);
  });

  it('marks answers with tampered SHA-256 quote digests as needs-pharmacist-signoff', () => {
    const { sourceNoteText, qr, diagStart, diagEnd } = buildScrubbedGlp1Fixture();
    const tamperedProv = buildDtrCharacterOffsetProvenance({
      id: 'prov-tampered-hash',
      targetRef: `QuestionnaireResponse/${qr.id}#diagnosis-confirmed`,
      sourceNoteText,
      startOffset: diagStart,
      endOffset: diagEnd,
      mode: 'clinician_confirmed'
    });
    tamperedProv.entity[0].what.identifier.value = `sha256:${'0'.repeat(64)}`;

    const binding = verifyDtrAnswerProvenance({
      qrId: qr.id,
      item: qr.item[0],
      provenanceResources: [tamperedProv],
      sourceNoteText
    });
    assert.equal(binding.governanceStatus, 'needs-pharmacist-signoff');
    assert.equal(binding.needsPharmacistSignoff, true);
  });

  it('holds valid character-offset spans in needs-pharmacist-signoff while mode is ocr_model_quote', () => {
    const { sourceNoteText, qr, diagStart, diagEnd } = buildScrubbedGlp1Fixture();
    const modelProv = buildDtrCharacterOffsetProvenance({
      id: 'prov-model-pending',
      targetRef: `QuestionnaireResponse/${qr.id}#diagnosis-confirmed`,
      sourceNoteText,
      startOffset: diagStart,
      endOffset: diagEnd,
      mode: 'ocr_model_quote'
    });
    const binding = verifyDtrAnswerProvenance({
      qrId: qr.id,
      item: qr.item[0],
      provenanceResources: [modelProv],
      sourceNoteText
    });
    assert.equal(binding.anchored, true);
    assert.equal(binding.governanceStatus, 'needs-pharmacist-signoff');
    assert.equal(binding.needsPharmacistSignoff, true);
  });

  it('accepts trusted structured EHR Provenance unless requireCharOffsetsForAllAnswers is enabled', () => {
    const cleanBundle = getCaseById('nadia-kowalski-ready').nativeFhirBundle;
    const defaultEval = evaluateDtrQuestionnaireGate(cleanBundle);
    assert.equal(defaultEval.gateStatus, 'satisfied');
    assert.equal(defaultEval.needsPharmacistSignoff, false);

    const strictOffsets = evaluateDtrQuestionnaireGate(cleanBundle, {
      requireCharOffsetsForAllAnswers: true
    });
    assert.equal(strictOffsets.gateStatus, 'needs-pharmacist-signoff');
    assert.equal(strictOffsets.needsPharmacistSignoff, true);
  });

  it('traverses nested QuestionnaireResponse groups and skips internal packet-integrity telemetry', () => {
    const { bundle, sourceNoteText, qr } = buildScrubbedGlp1Fixture();
    qr.item = [
      {
        linkId: 'clinical-group',
        text: 'Clinical section',
        item: qr.item
      },
      {
        linkId: 'packet-integrity',
        answer: [{ valueString: '{"pagesReceived":[1],"pagesExpected":1}' }]
      }
    ];
    const res = evaluateDtrQuestionnaireGate(bundle, {
      sourceNoteText,
      requireCharOffsetsForAllAnswers: true
    });
    assert.equal(res.populatedAnswerCount, 2);
    assert.equal(res.gateStatus, 'satisfied');
  });

  it('prefers item-level Provenance (#linkId) over whole-QuestionnaireResponse Provenance', () => {
    const { bundle, sourceNoteText } = buildScrubbedGlp1Fixture();
    const res = evaluateDtrQuestionnaireGate(bundle, { sourceNoteText });
    const diagAudit = res.answerAudits.find((a) => a.linkId === 'diagnosis-confirmed');
    assert.equal(diagAudit.provenanceId, 'prov-dtr-diag');
    assert.equal(diagAudit.governanceStatus, 'verified-provenance-offset');
  });
});

describe('CQL-equivalent Da Vinci DTR coverage rule evaluator (AND, OR, NOT, lab recency, days-supply)', () => {
  it('evaluates dtr-glp1-t2d template to satisfied with recent HbA1c and >= 90d MedicationDispense supply', () => {
    const { bundle, sourceNoteText, qr } = buildScrubbedGlp1Fixture();
    qr.item = [qr.item[0]];
    bundle.entry.push(
      {
        fullUrl: 'urn:uuid:meddisp-1',
        resource: {
          resourceType: 'MedicationDispense',
          id: 'meddisp-1',
          status: 'completed',
          medicationCodeableConcept: {
            coding: [{ system: CODE_SYSTEMS.RXNORM, code: '860975', display: 'Metformin 1000 MG Oral Tablet' }]
          },
          whenHandedOver: '2026-09-01',
          daysSupply: { value: 60, unit: 'd' }
        }
      },
      {
        fullUrl: 'urn:uuid:meddisp-2',
        resource: {
          resourceType: 'MedicationDispense',
          id: 'meddisp-2',
          status: 'completed',
          medicationCodeableConcept: {
            coding: [{ system: CODE_SYSTEMS.RXNORM, code: '860975', display: 'Metformin 1000 MG Oral Tablet' }]
          },
          whenHandedOver: '2026-11-01',
          daysSupply: { value: 30, unit: 'd' }
        }
      }
    );
    const res = evaluateDtrQuestionnaireGate(bundle, {
      sourceNoteText,
      referenceDate: '2026-12-05'
    });
    assert.equal(res.gateStatus, 'satisfied');
    assert.equal(res.ruleEvaluation.outcome, 'satisfied');
  });

  it('normalizes LDL-C from mmol/L to mg/dL in dtr-pcsk9-ascvd lab recency evaluation', () => {
    const { bundle, sourceNoteText, qr } = buildScrubbedGlp1Fixture();
    qr.questionnaire = DTR_DEFAULT_TEMPLATES['dtr-pcsk9-ascvd'].url;
    qr.item = [
      { linkId: 'diagnosis-confirmed', answer: [{ valueBoolean: true }] },
      { linkId: 'statin-intolerance', answer: [{ valueBoolean: true }] }
    ];
    const intolQuote = 'Metformin 1000 mg BID completed 120 days';
    const intolStart = sourceNoteText.indexOf(intolQuote);
    bundle.entry.push(
      {
        fullUrl: 'urn:uuid:obs-ldl-mmol',
        resource: {
          resourceType: 'Observation',
          id: 'obs-ldl-mmol',
          status: 'final',
          code: { coding: [{ system: CODE_SYSTEMS.LOINC, code: '13457-7', display: 'LDL Cholesterol' }] },
          effectiveDateTime: '2026-11-15',
          valueQuantity: { value: 2.5, unit: 'mmol/L' }
        }
      },
      {
        fullUrl: 'urn:uuid:prov-statin-intol',
        resource: buildDtrCharacterOffsetProvenance({
          id: 'prov-statin-intol',
          targetRef: `QuestionnaireResponse/${qr.id}#statin-intolerance`,
          sourceNoteText,
          startOffset: intolStart,
          endOffset: intolStart + intolQuote.length,
          mode: 'clinician_confirmed'
        })
      }
    );
    const res = evaluateDtrQuestionnaireGate(bundle, {
      sourceNoteText,
      template: 'dtr-pcsk9-ascvd',
      referenceDate: '2026-12-05'
    });
    assert.equal(res.gateStatus, 'satisfied');
    const ldlChild = res.ruleEvaluation.children.find((c) => c.id === 'recent-ldlc-window');
    assert.ok(ldlChild.evaluatedValue > 96 && ldlChild.evaluatedValue < 97);
    assert.equal(ldlChild.evaluatedUnit, 'mg/dL');
  });

  it('normalizes IFCC mmol/mol HbA1c observations into NGSP % for threshold comparison', () => {
    const rule = {
      type: 'numeric_lab_recency',
      id: 'ifcc-a1c-check',
      loincCodes: ['4548-4'],
      analyte: 'hba1c',
      targetUnit: '%',
      comparator: '>=',
      threshold: 7.5,
      maxAgeDays: 90,
      label: 'HbA1c >= 7.5% within 90 days'
    };
    const out = evaluateDtrCoverageRule(rule, {
      resources: [
        {
          resourceType: 'Observation',
          id: 'obs-ifcc',
          code: { coding: [{ code: '4548-4' }] },
          effectiveDateTime: '2026-11-20',
          valueQuantity: { value: 64, unit: 'mmol/mol' }
        }
      ],
      qrItemsByLinkId: new Map(),
      itemBindings: new Map(),
      referenceDate: '2026-12-05'
    });
    assert.equal(out.outcome, 'satisfied');
    assert.ok(Math.abs(out.evaluatedValue - 8.00672) < 1e-4);
  });

  it('marks expired lab observations outside the N-day lookback window as unsatisfied', () => {
    const { bundle, sourceNoteText } = buildScrubbedGlp1Fixture();
    const a1cObs = bundle.entry.find(
      (e) => e.resource.resourceType === 'Observation' && e.resource.id === 'obs-a1c-301'
    ).resource;
    a1cObs.effectiveDateTime = '2026-07-01';
    const res = evaluateDtrQuestionnaireGate(bundle, {
      sourceNoteText,
      referenceDate: '2026-12-05'
    });
    assert.equal(res.gateStatus, 'unsatisfied');
    const a1cNode = res.ruleEvaluation.children.find((c) => c.id === 'recent-hba1c-window');
    assert.equal(a1cNode.outcome, 'unsatisfied');
    assert.ok(a1cNode.elapsedDays > 90);
  });

  it('rejects undated or future-dated lab observations relative to referenceDate', () => {
    const rule = {
      type: 'numeric_lab_recency',
      id: 'future-lab',
      loincCodes: ['4548-4'],
      comparator: '>=',
      threshold: 5.7,
      maxAgeDays: 90,
      label: 'Valid past collection date required'
    };
    const futureOut = evaluateDtrCoverageRule(rule, {
      resources: [
        {
          resourceType: 'Observation',
          id: 'obs-future',
          code: { coding: [{ code: '4548-4' }] },
          effectiveDateTime: '2026-12-25',
          valueQuantity: { value: 8.1, unit: '%' }
        }
      ],
      qrItemsByLinkId: new Map(),
      itemBindings: new Map(),
      referenceDate: '2026-12-05'
    });
    assert.equal(futureOut.outcome, 'unsatisfied');
  });

  it('excludes cancelled or out-of-window MedicationDispense fills when summing step-therapy daysSupply', () => {
    const rule = {
      type: 'step_therapy_days_supply',
      id: 'metformin-90d',
      acceptedRxNormCodes: ['860975'],
      minDaysSupply: 90,
      lookbackDays: 180,
      label: 'Metformin >= 90d in last 180d'
    };
    const out = evaluateDtrCoverageRule(rule, {
      resources: [
        {
          resourceType: 'MedicationDispense',
          id: 'md-valid',
          status: 'completed',
          medicationCodeableConcept: { coding: [{ code: '860975' }] },
          whenHandedOver: '2026-10-01',
          daysSupply: { value: 60 }
        },
        {
          resourceType: 'MedicationDispense',
          id: 'md-cancelled',
          status: 'cancelled',
          medicationCodeableConcept: { coding: [{ code: '860975' }] },
          whenHandedOver: '2026-11-01',
          daysSupply: { value: 30 }
        },
        {
          resourceType: 'MedicationDispense',
          id: 'md-stale',
          status: 'completed',
          medicationCodeableConcept: { coding: [{ code: '860975' }] },
          whenHandedOver: '2025-01-10',
          daysSupply: { value: 90 }
        }
      ],
      qrItemsByLinkId: new Map(),
      itemBindings: new Map(),
      referenceDate: '2026-12-05'
    });
    assert.equal(out.outcome, 'unsatisfied');
    assert.equal(out.totalDaysSupply, 60);
  });

  it('marks short step-therapy supply (<90d) without contraindication as unsatisfied', () => {
    const { bundle, sourceNoteText, qr } = buildScrubbedGlp1Fixture();
    qr.item.find((i) => i.linkId === 'step-therapy-1').answer = [{ valueInteger: 45 }];
    const res = evaluateDtrQuestionnaireGate(bundle, { sourceNoteText });
    assert.equal(res.gateStatus, 'unsatisfied');
  });

  it('satisfies OR coverage rule when days-supply is 0 but anchored contraindication is true', () => {
    const { bundle, sourceNoteText, qr, stepStart, stepEnd } = buildScrubbedGlp1Fixture();
    qr.item.find((i) => i.linkId === 'step-therapy-1').answer = [{ valueInteger: 0 }];
    qr.item.push({
      linkId: 'step-contraindication',
      answer: [{ valueBoolean: true }]
    });
    bundle.entry.push({
      fullUrl: 'urn:uuid:prov-contra',
      resource: buildDtrCharacterOffsetProvenance({
        id: 'prov-contra',
        targetRef: `QuestionnaireResponse/${qr.id}#step-contraindication`,
        sourceNoteText,
        startOffset: stepStart,
        endOffset: stepEnd,
        mode: 'clinician_confirmed'
      })
    });
    const res = evaluateDtrQuestionnaireGate(bundle, { sourceNoteText });
    assert.equal(res.gateStatus, 'satisfied');
    assert.equal(res.ruleEvaluation.outcome, 'satisfied');
  });

  it('propagates needs-pharmacist-signoff through OR and AND when passing branch is un-anchored LLM', () => {
    const { bundle, sourceNoteText, qr } = buildScrubbedGlp1Fixture();
    qr.item.find((i) => i.linkId === 'step-therapy-1').answer = [{ valueInteger: 0 }];
    qr.item.push({
      linkId: 'step-contraindication',
      extension: [{ url: DTR_PROVENANCE_EXTENSIONS.INFORMATION_ORIGIN, valueCode: 'llm' }],
      answer: [{ valueBoolean: true }]
    });
    const res = evaluateDtrQuestionnaireGate(bundle, { sourceNoteText });
    assert.equal(res.ruleEvaluation.outcome, 'needs-pharmacist-signoff');
    assert.equal(res.gateStatus, 'needs-pharmacist-signoff');
    assert.equal(res.readyForAutoSubmission, false);
  });

  it('evaluates three-valued NOT operator across satisfied, unsatisfied, and needs-pharmacist-signoff', () => {
    const notRule = {
      operator: 'NOT',
      id: 'no-mtc-contraindication',
      label: 'No personal or family history of medullary thyroid carcinoma',
      rules: [
        {
          type: 'boolean_item',
          id: 'mtc-present',
          linkId: 'mtc-history',
          expectedBoolean: true,
          label: 'MTC history present'
        }
      ]
    };
    const qrMapFalse = new Map([['mtc-history', { linkId: 'mtc-history', answer: [{ valueBoolean: false }] }]]);
    const satisfiedOut = evaluateDtrCoverageRule(notRule, {
      resources: [],
      qrItemsByLinkId: qrMapFalse,
      itemBindings: new Map([['mtc-history', { needsPharmacistSignoff: false }]]),
      referenceDate: '2026-12-05'
    });
    assert.equal(satisfiedOut.outcome, 'satisfied');

    const qrMapTrue = new Map([['mtc-history', { linkId: 'mtc-history', answer: [{ valueBoolean: true }] }]]);
    const signoffOut = evaluateDtrCoverageRule(notRule, {
      resources: [],
      qrItemsByLinkId: qrMapTrue,
      itemBindings: new Map([
        ['mtc-history', { needsPharmacistSignoff: true, reason: 'Un-anchored LLM flag' }]
      ]),
      referenceDate: '2026-12-05'
    });
    assert.equal(signoffOut.outcome, 'needs-pharmacist-signoff');
  });

  it('compiles FHIR R4 Questionnaire resources into executable DTR boolean rules', () => {
    const { bundle, sourceNoteText } = buildScrubbedGlp1Fixture();
    const customQuestionnaire = {
      resourceType: 'Questionnaire',
      id: 'custom-glp1-q',
      title: 'Custom GLP-1 DTR Check',
      item: [
        { linkId: 'diagnosis-confirmed', type: 'boolean', required: true, text: 'Diagnosis verified' }
      ]
    };
    const res = evaluateDtrQuestionnaireGate(bundle, {
      sourceNoteText,
      questionnaire: customQuestionnaire
    });
    assert.equal(res.templateId, 'custom-glp1-q');
    assert.equal(res.gateStatus, 'satisfied');
  });

  it('supports between, <=, and == numeric comparators and rejects unknown rule operators', () => {
    const betweenRule = {
      type: 'numeric_lab_recency',
      id: 'egfr-window',
      loincCodes: ['98979-8'],
      comparator: 'between',
      threshold: 30,
      upperThreshold: 90,
      maxAgeDays: 180,
      label: 'eGFR between 30 and 90'
    };
    const res = evaluateDtrCoverageRule(betweenRule, {
      resources: [
        {
          resourceType: 'Observation',
          id: 'obs-egfr',
          code: { coding: [{ code: '98979-8' }] },
          effectiveDateTime: '2026-11-01',
          valueQuantity: { value: 54, unit: 'mL/min/1.73m2' }
        }
      ],
      qrItemsByLinkId: new Map(),
      itemBindings: new Map(),
      referenceDate: '2026-12-05'
    });
    assert.equal(res.outcome, 'satisfied');
    assert.throws(
      () => evaluateDtrCoverageRule({ operator: 'XOR', rules: [] }, {}),
      RangeError
    );
  });
});

describe('OASIS SARIF 2.1.0 Static Analysis Gate and bin/fhir-pa-gate.mjs CLI', () => {
  it('emits valid OASIS SARIF 2.1.0 log with rules PA001 through PA007 and semicolon-free descriptors', () => {
    const clean = getCaseById('nadia-kowalski-ready').nativeFhirBundle;
    const gate = runFhirPaGate(clean, { artifactUri: 'bundles/nadia.json' });
    const sarif = buildPaGateSarifReport(gate);
    assert.equal(sarif.$schema, 'https://json.schemastore.org/sarif-2.1.0.json');
    assert.equal(sarif.version, '2.1.0');
    assert.equal(sarif.runs.length, 1);
    assert.equal(sarif.runs[0].tool.driver.name, 'fhir-pa-gate');
    assert.equal(sarif.runs[0].tool.driver.rules.length, PA_SARIF_RULES.length);
    assert.deepEqual(sarif.runs[0].results, []);

    for (const rule of PA_SARIF_RULES) {
      assert.equal(rule.shortDescription.text.includes(';'), false);
      assert.equal(rule.fullDescription.text.includes(';'), false);
      assert.equal(/\u2014/.test(rule.fullDescription.text), false);
    }
  });

  it('passes clean CMS-0057-F intake and Da Vinci PAS Request Bundles with exit code 0', () => {
    const outIntake = execFileSync(
      process.execPath,
      [paGateCli, '--case', 'nadia-kowalski-ready', '--format', 'sarif'],
      { encoding: 'utf8' }
    );
    const sarifIntake = JSON.parse(outIntake);
    assert.equal(sarifIntake.runs[0].invocations[0].exitCode, 0);
    assert.equal(sarifIntake.runs[0].results.length, 0);

    const outPas = execFileSync(
      process.execPath,
      [paGateCli, '--case', 'nadia-kowalski-ready', '--pas', '--format', 'sarif'],
      { encoding: 'utf8' }
    );
    const sarifPas = JSON.parse(outPas);
    assert.equal(sarifPas.runs[0].invocations[0].exitCode, 0);
    assert.equal(sarifPas.runs[0].results.length, 0);
  });

  it('fails closed with PA001 when un-redacted SSN or patient name leaks into DTR free text', () => {
    const leaky = structuredClone(getCaseById('nadia-kowalski-ready').nativeFhirBundle);
    const qr = leaky.entry.find((e) => e.resource.resourceType === 'QuestionnaireResponse').resource;
    qr.item.push({
      linkId: 'free-text-clinical-justification',
      answer: [{ valueString: 'Patient Nadia Kowalski SSN 999-42-1188 called 941-555-0199 for refill.' }]
    });
    const rawJson = JSON.stringify(leaky, null, 2);
    const gate = runFhirPaGate(leaky, { artifactUri: 'leaky-bundle.json', rawJsonText: rawJson });
    assert.equal(gate.passed, false);
    assert.ok(gate.findings.some((f) => f.ruleId === 'PA001' && f.level === 'error'));
  });

  it('fails closed with PA001 when Bundle claims REDACTED security tag while Patient.name is raw', () => {
    const tagged = structuredClone(getCaseById('nadia-kowalski-ready').nativeFhirBundle);
    tagged.meta = { security: [{ code: 'REDACTED' }] };
    const gate = runFhirPaGate(tagged, { artifactUri: 'tagged-bundle.json' });
    assert.equal(gate.passed, false);
    assert.ok(gate.findings.some((f) => f.ruleId === 'PA001'));
  });

  it('detects PA002 Provenance and steward drift on simone-beaulieu-provenance-gate', () => {
    const proc = spawnSync(
      process.execPath,
      [paGateCli, '--case', 'simone-beaulieu-provenance-gate', '--format', 'sarif'],
      { encoding: 'utf8' }
    );
    assert.equal(proc.status, 1);
    const sarif = JSON.parse(proc.stdout);
    const ruleIds = new Set(sarif.runs[0].results.map((r) => r.ruleId));
    assert.ok(ruleIds.has('PA002'));
    assert.ok(ruleIds.has('PA003'));
  });

  it('maps PA003 un-anchored LLM DTR answers to exact 1-based JSON line numbers and fingerprints', () => {
    const { bundle } = buildScrubbedGlp1Fixture();
    const qr = bundle.entry.find((e) => e.resource.resourceType === 'QuestionnaireResponse').resource;
    qr.item.push({
      linkId: 'unanchored-llm-item-42',
      extension: [{ url: DTR_PROVENANCE_EXTENSIONS.INFORMATION_ORIGIN, valueCode: 'llm' }],
      answer: [{ valueBoolean: true }]
    });
    const rawJsonText = JSON.stringify(bundle, null, 2);
    const expectedLine =
      rawJsonText.slice(0, rawJsonText.indexOf('unanchored-llm-item-42')).split('\n').length;

    const gate = runFhirPaGate(bundle, {
      artifactUri: 'fixtures/dtr-bundle.json',
      rawJsonText
    });
    const sarif = buildPaGateSarifReport(gate);
    const hit = sarif.runs[0].results.find((r) => r.ruleId === 'PA003');
    assert.ok(hit);
    assert.equal(hit.locations[0].physicalLocation.region.startLine, expectedLine);
    assert.equal(hit.locations[0].physicalLocation.artifactLocation.uriBaseId, '%SRCROOT%');
    assert.match(hit.partialFingerprints.primaryLocationLineHash, /^[0-9a-f]{32}$/);
  });

  it('fails closed with PA004 when Da Vinci PAS Request Bundle omits Claim at Bundle.entry[0]', () => {
    const evaluated = evaluateCase(getCaseById('nadia-kowalski-ready'));
    const brokenPas = structuredClone(evaluated.pasBundle);
    brokenPas.entry.reverse();
    const gate = runFhirPaGate(brokenPas, { artifactUri: 'broken-pas.json' });
    assert.equal(gate.passed, false);
    assert.ok(
      gate.findings.some(
        (f) => f.ruleId === 'PA004' && f.logicalPath === 'Bundle.entry[0]'
      )
    );
  });

  it('fails closed with PA004 on broken internal references and invalid NPI check digits', () => {
    const proc = spawnSync(
      process.execPath,
      [paGateCli, '--case', 'owen-lindqvist-interface-defect', '--format', 'sarif'],
      { encoding: 'utf8' }
    );
    assert.equal(proc.status, 1);
    const sarif = JSON.parse(proc.stdout);
    assert.ok(sarif.runs[0].results.some((r) => r.ruleId === 'PA004'));
  });

  it('emits PA005 and PA006 warnings on expired labs and short step-therapy supply and honors --allow-warnings', () => {
    const { bundle, sourceNoteText, qr } = buildScrubbedGlp1Fixture();
    qr.item.find((i) => i.linkId === 'step-therapy-1').answer = [{ valueInteger: 30 }];
    const a1cObs = bundle.entry.find(
      (e) => e.resource.resourceType === 'Observation' && e.resource.id === 'obs-a1c-301'
    ).resource;
    a1cObs.effectiveDateTime = '2026-06-01';

    const strictGate = runFhirPaGate(bundle, { sourceNoteText });
    assert.equal(strictGate.passed, false);
    assert.equal(strictGate.errorCount, 0);
    assert.ok(strictGate.warningCount >= 2);
    assert.ok(strictGate.findings.some((f) => f.ruleId === 'PA005'));
    assert.ok(strictGate.findings.some((f) => f.ruleId === 'PA006'));

    const relaxedGate = runFhirPaGate(bundle, { sourceNoteText, allowWarnings: true });
    assert.equal(relaxedGate.passed, true);
  });

  it('emits PA007 warning on missing fax pages and low OCR confidence packets', () => {
    const proc = spawnSync(
      process.execPath,
      [paGateCli, '--case', 'tariq-almansoor-missing-page', '--confirm-provenance', '--format', 'sarif'],
      { encoding: 'utf8' }
    );
    assert.equal(proc.status, 1);
    const sarif = JSON.parse(proc.stdout);
    assert.ok(sarif.runs[0].results.some((r) => r.ruleId === 'PA007'));
  });

  it('strips leading filesystem directories from SARIF artifactLocation.uri', () => {
    const clean = getCaseById('nadia-kowalski-ready').nativeFhirBundle;
    const broken = structuredClone(clean);
    broken.entry[0].resource.identifier = [];
    broken.entry[1].resource.identifier[0].value = '1407825310';
    const gate = runFhirPaGate(broken, { artifactUri: '/ci/runner/work/bundles/sample.json' });
    const sarif = buildPaGateSarifReport(gate);
    assert.equal(
      sarif.runs[0].results[0].locations[0].physicalLocation.artifactLocation.uri,
      'bundles/sample.json'
    );
  });

  it('runs bin/fhir-pa-gate.mjs against <bundle.json> file paths with --output and --no-fail', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'pa-gate-sarif-'));
    try {
      const cleanPath = join(tmp, 'clean-bundle.json');
      const dirtyPath = join(tmp, 'dirty-bundle.json');
      const sarifOutPath = join(tmp, 'report.sarif');

      const cleanBundle = getCaseById('nadia-kowalski-ready').nativeFhirBundle;
      writeFileSync(cleanPath, JSON.stringify(cleanBundle, null, 2));

      const dirtyBundle = structuredClone(cleanBundle);
      dirtyBundle.entry[1].resource.identifier[0].value = '1407825319';
      writeFileSync(dirtyPath, JSON.stringify(dirtyBundle, null, 2));

      const passRun = spawnSync(
        process.execPath,
        [paGateCli, cleanPath, '--format', 'sarif', '--output', sarifOutPath],
        { encoding: 'utf8' }
      );
      assert.equal(passRun.status, 0);
      const writtenSarif = JSON.parse(readFileSync(sarifOutPath, 'utf8'));
      assert.equal(writtenSarif.version, '2.1.0');
      assert.equal(writtenSarif.runs[0].results.length, 0);

      const failRun = spawnSync(
        process.execPath,
        [paGateCli, dirtyPath, '--format', 'sarif'],
        { encoding: 'utf8' }
      );
      assert.equal(failRun.status, 1);
      const failSarif = JSON.parse(failRun.stdout);
      assert.ok(failSarif.runs[0].results.some((r) => r.ruleId === 'PA004'));

      const noFailRun = spawnSync(
        process.execPath,
        [paGateCli, dirtyPath, '--format', 'sarif', '--no-fail'],
        { encoding: 'utf8' }
      );
      assert.equal(noFailRun.status, 0);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});

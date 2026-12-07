export {
  CODE_SYSTEMS,
  PROFILES,
  LOINC_CATALOG,
  THERAPY_PROTOCOLS,
  computeNpiCheckDigit,
  validateNpi
} from './terminology.js';
export { PLAN_PROFILES, getPlanProfile, listPlanProfiles } from './plans.js';
export { sha256Hex } from './sha256.js';
export {
  REDACTION_VERSION,
  BLOCKED_TEXT,
  PII_REDACTION_BENCHMARK,
  normalizePeopleMap,
  extractPreservedClinicalSpans,
  redactClinicalNote,
  assertSendable
} from './redaction-gate.js';
export {
  ROUTING_EVAL_120_BENCHMARK,
  EVIDENCE_CRITERIA_PROFILES,
  verifyVerbatimSpan,
  routeCriterionCall,
  mapChartEvidence
} from './evidence-map.js';
export { CASE_FAX_FIXTURES, getCaseFaxFixture } from './case-fax-notes.js';
export {
  PROVENANCE_EXTENSIONS,
  PROVENANCE_MODES,
  DEFINITION_STEWARD_REGISTRY,
  addDaysIso,
  daysBetweenIso,
  buildProvenanceResource,
  parseProvenanceResource,
  evaluateBundleProvenance,
  applyHumanProvenanceAttestation
} from './provenance.js';
export {
  getHl7Field,
  splitComponents,
  parseHl7Date,
  translateHl7v2ToFhirBundle
} from './hl7v2-translator.js';
export { validateHandoffBundle } from './validator.js';
export { buildDaVinciPasBundle, buildCms0057RoundTrip } from './davinci-pas.js';
export { SYNTHETIC_CASES, getCaseById } from './cases.js';
export {
  UCUM_CONVERSION_FACTORS,
  normalizeClinicalMeasurement,
  calculateBmiFromObservation,
  calculateCkdEpi2021Egfr,
  X12_278_AAA_RECOVERY_CATALOG,
  mapX12AaaRejectToRecovery,
  summarizeAaaRecoveryPlan
} from './clinicalCalculators.js';
export {
  DTR_PROVENANCE_EXTENSIONS,
  DTR_DEFAULT_TEMPLATES,
  PA_SARIF_RULES,
  buildDtrCharacterOffsetProvenance,
  verifyDtrAnswerProvenance,
  evaluateDtrCoverageRule,
  evaluateDtrQuestionnaireGate,
  runFhirPaGate,
  buildPaGateSarifReport
} from '../dtrQuestionnaireGate.mjs';

import { redactClinicalNote } from './redaction-gate.js';
import { mapChartEvidence } from './evidence-map.js';
import { getCaseFaxFixture } from './case-fax-notes.js';
import { translateHl7v2ToFhirBundle } from './hl7v2-translator.js';
import { applyHumanProvenanceAttestation } from './provenance.js';
import { validateHandoffBundle } from './validator.js';
import { buildDaVinciPasBundle, buildCms0057RoundTrip } from './davinci-pas.js';

function extractPacketSignals(intakeBundle) {
  const qr = (intakeBundle?.entry || [])
    .map((e) => e?.resource)
    .find((r) => r && r.resourceType === 'QuestionnaireResponse');
  const packetItem = (qr?.item || []).find((i) => i.linkId === 'packet-integrity');
  const rawJson = packetItem?.answer?.[0]?.valueString;
  if (!rawJson) {
    return { ocrConfidence: 98, missingPages: [] };
  }
  try {
    const parsed = JSON.parse(rawJson);
    const received = new Set(Array.isArray(parsed.pagesReceived) ? parsed.pagesReceived : []);
    const expected = Number(parsed.pagesExpected || received.size || 1);
    const missingPages = [];
    for (let p = 1; p <= expected; p += 1) {
      if (!received.has(p)) missingPages.push(p);
    }
    return {
      ocrConfidence: Number(parsed.ocrConfidence ?? 98),
      missingPages
    };
  } catch {
    return { ocrConfidence: 98, missingPages: [] };
  }
}

export function evaluateCase(caseItem, options = {}) {
  const planId = options.planId || 'meridian-strict';
  let intakeBundle = null;
  let metadata = null;

  if (options.hl7Override !== undefined || caseItem.hl7Message) {
    const translated = translateHl7v2ToFhirBundle(
      options.hl7Override !== undefined ? options.hl7Override : caseItem.hl7Message,
      { referenceDate: caseItem.referenceDate }
    );
    intakeBundle = translated.bundle;
    metadata = translated.metadata;
  } else {
    intakeBundle = structuredClone(caseItem.nativeFhirBundle);
    metadata = {
      sourceFormat: 'HL7 FHIR R4 Bundle (Native EHR)',
      referenceDate: caseItem.referenceDate,
      provenanceMap: caseItem.provenanceMap || {}
    };
  }

  if (options.provenanceConfirmed) {
    intakeBundle = applyHumanProvenanceAttestation(intakeBundle, {
      referenceDate: caseItem.referenceDate
    });
  }

  // Gate 1: Deterministic PHI Redaction + Fail-Closed Send Guard
  const faxFixture = getCaseFaxFixture(caseItem.id);
  const rawFaxText = options.faxOverride !== undefined ? options.faxOverride : faxFixture.rawClinicFax;
  const redaction = redactClinicalNote(rawFaxText, {
    profile: 'identifiers',
    peopleMap: faxFixture.peopleMap,
    simulateFault: Boolean(options.simulateRedactorFault)
  });

  // Gate 2: Verbatim Character-Offset Evidence Mapping on PHI-Scrubbed Chart
  const packetSignals = extractPacketSignals(intakeBundle);
  const effectiveOcr =
    options.ocrConfidenceOverride !== undefined
      ? options.ocrConfidenceOverride
      : faxFixture.ocrConfidenceOverride ?? packetSignals.ocrConfidence;

  const evidenceMap = mapChartEvidence(redaction, {
    criteriaProfileId: faxFixture.criteriaProfileId,
    ocrConfidence: effectiveOcr,
    missingPages: packetSignals.missingPages,
    undatedTrial: Boolean(faxFixture.undatedTrial) && planId !== 'pelican-flex'
  });

  // Gate 3 & Gate 4: FHIR R4 Validation, Provenance Steward Gate, and CMS-0057-F 278 Round-Trip
  const validation = validateHandoffBundle(intakeBundle, {
    planId,
    protocolId: caseItem.protocolId,
    referenceDate: caseItem.referenceDate,
    clinicianConfirmed: Boolean(options.clinicianConfirmed),
    metadata
  });

  const pas = buildDaVinciPasBundle(intakeBundle, validation);
  const roundTrip = buildCms0057RoundTrip(intakeBundle, validation, pas);

  return {
    caseItem,
    intakeBundle,
    metadata,
    redaction,
    evidenceMap,
    validation,
    pasBundle: pas.pasBundle,
    closedLoopTask: pas.closedLoopTask,
    roundTrip
  };
}

export {
  CODE_SYSTEMS,
  PROFILES,
  LOINC_CATALOG,
  THERAPY_PROTOCOLS,
  computeNpiCheckDigit,
  validateNpi
} from './terminology.js';
export { PLAN_PROFILES, getPlanProfile, listPlanProfiles } from './plans.js';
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

import { translateHl7v2ToFhirBundle } from './hl7v2-translator.js';
import { applyHumanProvenanceAttestation } from './provenance.js';
import { validateHandoffBundle } from './validator.js';
import { buildDaVinciPasBundle, buildCms0057RoundTrip } from './davinci-pas.js';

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
    validation,
    pasBundle: pas.pasBundle,
    closedLoopTask: pas.closedLoopTask,
    roundTrip
  };
}

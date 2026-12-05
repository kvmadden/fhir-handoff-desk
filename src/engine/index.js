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
  getHl7Field,
  splitComponents,
  parseHl7Date,
  translateHl7v2ToFhirBundle
} from './hl7v2-translator.js';
export { validateHandoffBundle } from './validator.js';
export { buildDaVinciPasBundle } from './davinci-pas.js';
export { SYNTHETIC_CASES, getCaseById } from './cases.js';

import { translateHl7v2ToFhirBundle } from './hl7v2-translator.js';
import { validateHandoffBundle } from './validator.js';
import { buildDaVinciPasBundle } from './davinci-pas.js';

export function evaluateCase(caseItem, options = {}) {
  const planId = options.planId || 'meridian-strict';
  let intakeBundle = null;
  let metadata = null;

  if (options.hl7Override || caseItem.hl7Message) {
    const translated = translateHl7v2ToFhirBundle(options.hl7Override || caseItem.hl7Message, {
      referenceDate: caseItem.referenceDate
    });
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

  const validation = validateHandoffBundle(intakeBundle, {
    planId,
    protocolId: caseItem.protocolId,
    referenceDate: caseItem.referenceDate,
    metadata
  });

  const pas = buildDaVinciPasBundle(intakeBundle, validation);

  return {
    caseItem,
    intakeBundle,
    metadata,
    validation,
    pasBundle: pas.pasBundle,
    closedLoopTask: pas.closedLoopTask
  };
}

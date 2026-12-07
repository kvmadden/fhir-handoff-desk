// HL7 Da Vinci DTR (Documentation Templates and Rules) Coverage-Rule Evaluator
// and OASIS SARIF 2.1.0 Static Analysis Gate for CMS-0057-F FHIR R4 Prior Authorization Bundles.
// Evaluates CQL-equivalent boolean, AND, OR, NOT, quantitative lab recency, and step-therapy
// days-supply rules while binding populated QuestionnaireResponse answers to verified FHIR
// Provenance character-offset extensions and routing un-anchored LLM answers to pharmacist sign-off.

import { CODE_SYSTEMS, PROFILES, LOINC_CATALOG } from './engine/terminology.js';
import { sha256Hex } from './engine/sha256.js';
import { redactClinicalNote } from './engine/redaction-gate.js';
import { verifyVerbatimSpan } from './engine/evidence-map.js';
import {
  PROVENANCE_MODES,
  DEFINITION_STEWARD_REGISTRY,
  daysBetweenIso,
  buildProvenanceResource,
  evaluateBundleProvenance
} from './engine/provenance.js';
import { normalizeClinicalMeasurement } from './engine/clinicalCalculators.js';
import { validateHandoffBundle } from './engine/validator.js';

export const DTR_PROVENANCE_EXTENSIONS = Object.freeze({
  INFORMATION_ORIGIN: 'http://hl7.org/fhir/us/davinci-dtr/StructureDefinition/information-origin',
  TARGET_ELEMENT: 'http://hl7.org/fhir/StructureDefinition/targetElement',
  CHAR_OFFSET_START: 'https://kvmadden.com/pa/StructureDefinition/provenance-char-offset-start',
  CHAR_OFFSET_END: 'https://kvmadden.com/pa/StructureDefinition/provenance-char-offset-end',
  VERBATIM_QUOTE: 'https://kvmadden.com/pa/StructureDefinition/provenance-verbatim-quote',
  SOURCE_NOTE_ID: 'https://kvmadden.com/pa/StructureDefinition/provenance-source-note-id'
});

export const DTR_DEFAULT_TEMPLATES = Object.freeze({
  'dtr-glp1-t2d': Object.freeze({
    id: 'dtr-glp1-t2d',
    url: 'http://hl7.org/fhir/us/davinci-dtr/Questionnaire/dtr-glp1-t2d',
    version: '2026.2',
    title: 'Da Vinci DTR Cardiometabolic GLP-1 Coverage Rules (Synthetic)',
    rootRule: Object.freeze({
      operator: 'AND',
      id: 'glp1-coverage-root',
      label: 'Cardiometabolic GLP-1 prior authorization coverage criteria',
      rules: Object.freeze([
        Object.freeze({
          type: 'boolean_item',
          id: 'active-cardiometabolic-indication',
          linkId: 'diagnosis-confirmed',
          fallbackIcd10Prefixes: ['E11', 'E66'],
          expectedBoolean: true,
          label: 'Confirmed Type 2 diabetes or high-risk cardiometabolic diagnosis'
        }),
        Object.freeze({
          type: 'numeric_lab_recency',
          id: 'recent-hba1c-window',
          linkId: 'hba1c-value',
          loincCodes: ['4548-4'],
          analyte: 'hba1c',
          targetUnit: '%',
          comparator: '>=',
          threshold: 5.7,
          maxAgeDays: 90,
          label: 'HbA1c documented within 90-day lookback window'
        }),
        Object.freeze({
          operator: 'OR',
          id: 'step-therapy-or-contraindication',
          label: 'At least 90 days supply of step therapy or documented contraindication',
          rules: Object.freeze([
            Object.freeze({
              type: 'step_therapy_days_supply',
              id: 'metformin-90d-supply',
              linkId: 'step-therapy-1',
              acceptedAgents: ['metformin', 'structured nutrition and activity program'],
              acceptedRxNormCodes: ['860975', '6809'],
              minDaysSupply: 90,
              lookbackDays: 365,
              label: 'Step therapy exposure >= 90 days supply'
            }),
            Object.freeze({
              type: 'boolean_item',
              id: 'metformin-contraindication',
              linkId: 'step-contraindication',
              expectedBoolean: true,
              defaultWhenUnanswered: false,
              label: 'Documented renal or gastrointestinal contraindication to step agent'
            })
          ])
        })
      ])
    })
  }),
  'dtr-pcsk9-ascvd': Object.freeze({
    id: 'dtr-pcsk9-ascvd',
    url: 'http://hl7.org/fhir/us/davinci-dtr/Questionnaire/dtr-pcsk9-ascvd',
    version: '2026.2',
    title: 'Da Vinci DTR PCSK9 Inhibitor Lipid Coverage Rules (Synthetic)',
    rootRule: Object.freeze({
      operator: 'AND',
      id: 'pcsk9-coverage-root',
      label: 'PCSK9 inhibitor prior authorization coverage criteria',
      rules: Object.freeze([
        Object.freeze({
          type: 'boolean_item',
          id: 'ascvd-or-fh-diagnosis',
          linkId: 'diagnosis-confirmed',
          fallbackIcd10Prefixes: ['I25', 'E78'],
          expectedBoolean: true,
          label: 'Confirmed clinical ASCVD or familial hypercholesterolemia'
        }),
        Object.freeze({
          type: 'numeric_lab_recency',
          id: 'recent-ldlc-window',
          linkId: 'ldlc-value',
          loincCodes: ['13457-7', '18262-6', '2089-1'],
          analyte: 'ldl-c',
          targetUnit: 'mg/dL',
          comparator: '>=',
          threshold: 70,
          maxAgeDays: 90,
          label: 'LDL-C >= 70 mg/dL collected within 90 days'
        }),
        Object.freeze({
          operator: 'OR',
          id: 'statin-step-or-intolerance',
          label: 'High-intensity statin >= 90 days supply or statin intolerance',
          rules: Object.freeze([
            Object.freeze({
              type: 'step_therapy_days_supply',
              id: 'statin-90d-supply',
              linkId: 'step-therapy-statin',
              acceptedAgents: ['atorvastatin', 'rosuvastatin'],
              acceptedRxNormCodes: ['617311', '83367', '301542'],
              minDaysSupply: 90,
              lookbackDays: 365,
              label: 'High-intensity statin >= 90 days supply'
            }),
            Object.freeze({
              type: 'boolean_item',
              id: 'statin-intolerance',
              linkId: 'statin-intolerance',
              expectedBoolean: true,
              defaultWhenUnanswered: false,
              label: 'Documented rhabdomyolysis or recurrent myalgia statin intolerance'
            })
          ])
        })
      ])
    })
  })
});

export const PA_SARIF_RULES = Object.freeze([
  Object.freeze({
    id: 'PA001',
    name: 'UnredactedPhiDetected',
    shortDescription: {
      text: 'Unredacted patient identifier or raw PHI detected in clinical payload'
    },
    fullDescription: {
      text: 'Detects raw SSNs, phone numbers, street addresses, email addresses, or unredacted person names inside QuestionnaireResponse answers, clinical notes, or de-identified FHIR bundles.'
    },
    help: {
      text: 'Run Gate 1 deterministic PHI redaction before serializing clinical notes or DTR free-text answers into AI or CI artifacts.',
      markdown: 'Run Gate 1 (`redactClinicalNote` and `assertSendable`) before serializing clinical text.'
    },
    defaultConfiguration: { level: 'error' },
    properties: { tags: ['security', 'privacy', 'phi', 'cms-0057-f', 'fhir-r4'] }
  }),
  Object.freeze({
    id: 'PA002',
    name: 'MissingOrUnverifiedProvenance',
    shortDescription: {
      text: 'Missing, unattested, drifted, or expired US Core FHIR R4 Provenance'
    },
    fullDescription: {
      text: 'Every clinical coverage domain in a CMS-0057-F prior authorization bundle requires a fresh, steward-governed Provenance resource with SHA-256 source digest.'
    },
    help: {
      text: 'Attach US Core Provenance with valid agent, canonical definition version, freshness window, and SHA-256 target digest.',
      markdown: 'Attach `Provenance` via `buildProvenanceResource` or apply human attestation via `applyHumanProvenanceAttestation`.'
    },
    defaultConfiguration: { level: 'error' },
    properties: { tags: ['provenance', 'safety', 'cms-0057-f', 'fhir-r4'] }
  }),
  Object.freeze({
    id: 'PA003',
    name: 'UnanchoredLlmDtrAnswer',
    shortDescription: {
      text: 'Da Vinci DTR QuestionnaireResponse answer lacks verified character-offset Provenance'
    },
    fullDescription: {
      text: 'Populated DTR QuestionnaireResponse answers produced by LLM or OCR extraction must bind to verified character offsets in the scrubbed source note or wait for pharmacist sign-off.'
    },
    help: {
      text: 'Bind each populated DTR answer to a Provenance character-offset span verified against the scrubbed note, or route to needs-pharmacist-signoff.',
      markdown: 'Attach `DTR_PROVENANCE_EXTENSIONS` (`CHAR_OFFSET_START`, `CHAR_OFFSET_END`, `VERBATIM_QUOTE`) or pharmacist attestation.'
    },
    defaultConfiguration: { level: 'error' },
    properties: { tags: ['davinci-dtr', 'llm-safety', 'provenance', 'cms-0057-f'] }
  }),
  Object.freeze({
    id: 'PA004',
    name: 'BrokenDaVinciPasWireInvariant',
    shortDescription: {
      text: 'Broken FHIR R4 reference, NPI check digit, coding URI, or Da Vinci PAS Claim invariant'
    },
    fullDescription: {
      text: 'Checks internal Bundle reference resolution, CMS 80840 10-digit NPI Luhn check digits, canonical RxNorm and ICD-10-CM URIs, and Da Vinci PAS Claim entry[0] ordering.'
    },
    help: {
      text: 'Repair unresolved resource references, NPI Luhn digits, RxNorm or ICD-10-CM code URIs, and ensure Claim (use=preauthorization) is entry[0] in PAS bundles.',
      markdown: 'Ensure all internal FHIR references resolve, Practitioner NPI passes Luhn check, and PAS bundles place `Claim` at `entry[0]`.'
    },
    defaultConfiguration: { level: 'error' },
    properties: { tags: ['davinci-pas', 'interoperability', 'x12-278', 'cms-0057-f'] }
  }),
  Object.freeze({
    id: 'PA005',
    name: 'DtrLabRecencyOrThresholdGap',
    shortDescription: {
      text: 'Required clinical laboratory observation is missing, out of range, or outside lookback window'
    },
    fullDescription: {
      text: 'Evaluates quantitative LOINC observations with UCUM unit normalization against DTR numeric thresholds and plan lookback windows.'
    },
    help: {
      text: 'Include a dated LOINC Observation within the plan recency window meeting the coverage threshold.',
      markdown: 'Supply a dated FHIR `Observation` with canonical LOINC code and UCUM unit within the required recency window.'
    },
    defaultConfiguration: { level: 'warning' },
    properties: { tags: ['davinci-dtr', 'loinc', 'clinical-rules', 'cms-0057-f'] }
  }),
  Object.freeze({
    id: 'PA006',
    name: 'StepTherapyDaysSupplyGap',
    shortDescription: {
      text: 'Step-therapy days-supply or trial duration falls short without documented contraindication'
    },
    fullDescription: {
      text: 'Verifies cumulative dispense days-supply or dated step-therapy exposure meets minimum protocol thresholds unless a clinical contraindication is documented.'
    },
    help: {
      text: 'Attach MedicationDispense or QuestionnaireResponse step-therapy history meeting minimum days-supply or document a valid clinical contraindication.',
      markdown: 'Provide `MedicationDispense` records summing to required `daysSupply` or a contraindication attestation.'
    },
    defaultConfiguration: { level: 'warning' },
    properties: { tags: ['davinci-dtr', 'step-therapy', 'rxnorm', 'cms-0057-f'] }
  }),
  Object.freeze({
    id: 'PA007',
    name: 'AdministrativePacketGap',
    shortDescription: {
      text: 'Incomplete fax packet pages, low OCR legibility, missing subscriber ID, or missing signature'
    },
    fullDescription: {
      text: 'Flags missing fax pages, low scan OCR confidence below 85%, missing Coverage subscriber ID, or missing required prescriber attestation.'
    },
    help: {
      text: 'Resolve administrative packet completeness gaps before transmitting Da Vinci PAS requests.',
      markdown: 'Supply missing fax pages, clear lab scans, active `Coverage.subscriberId`, and prescriber signature.'
    },
    defaultConfiguration: { level: 'warning' },
    properties: { tags: ['administrative', 'ocr', 'cms-0057-f'] }
  })
]);

/**
 * Builds a FHIR R4 Provenance resource carrying verified character-offset extensions
 * for a Da Vinci DTR QuestionnaireResponse item or clinical target resource.
 */
export function buildDtrCharacterOffsetProvenance({
  id,
  targetRef,
  linkId = null,
  factDomain = 'step-therapy',
  sourceNoteText,
  startOffset,
  endOffset,
  sourceNoteId = 'scrubbed-chart-note-1',
  mode = 'clinician_confirmed',
  recordedTimestamp = '2026-12-05T09:30:00Z',
  authorRef = null,
  authorDisplay = 'Clinical Pharmacist Reviewer'
}) {
  const quote =
    typeof sourceNoteText === 'string' &&
    Number.isInteger(startOffset) &&
    Number.isInteger(endOffset) &&
    startOffset >= 0 &&
    endOffset > startOffset
      ? sourceNoteText.slice(startOffset, endOffset)
      : '';
  const digest = `sha256:${sha256Hex(quote)}`;

  const rawRef = String(targetRef || '');
  const hashIdx = rawRef.indexOf('#');
  const cleanResourceRef = hashIdx >= 0 ? rawRef.slice(0, hashIdx) : rawRef;
  const resolvedLinkId = linkId || (hashIdx >= 0 ? rawRef.slice(hashIdx + 1) : null);
  const resolvedDomain = DEFINITION_STEWARD_REGISTRY[factDomain] ? factDomain : 'step-therapy';

  const baseProv = buildProvenanceResource({
    id,
    targetRefs: [cleanResourceRef],
    factDomain: resolvedDomain,
    mode,
    occurredDate: recordedTimestamp.slice(0, 10),
    recordedTimestamp,
    authorRef,
    authorDisplay,
    sourceTrace: `${sourceNoteId}[${startOffset}:${endOffset}]`,
    targetSha256: digest
  });

  if (resolvedLinkId && baseProv.target?.[0]) {
    baseProv.target[0] = {
      ...baseProv.target[0],
      extension: [
        {
          url: DTR_PROVENANCE_EXTENSIONS.TARGET_ELEMENT,
          valueUri: resolvedLinkId
        }
      ]
    };
  }

  baseProv.extension = [
    ...(baseProv.extension || []),
    { url: DTR_PROVENANCE_EXTENSIONS.SOURCE_NOTE_ID, valueString: sourceNoteId },
    { url: DTR_PROVENANCE_EXTENSIONS.CHAR_OFFSET_START, valueInteger: startOffset },
    { url: DTR_PROVENANCE_EXTENSIONS.CHAR_OFFSET_END, valueInteger: endOffset },
    { url: DTR_PROVENANCE_EXTENSIONS.VERBATIM_QUOTE, valueString: quote }
  ];

  return baseProv;
}

function flattenQuestionnaireItems(items = [], out = []) {
  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    out.push(item);
    if (Array.isArray(item.item)) {
      flattenQuestionnaireItems(item.item, out);
    }
  }
  return out;
}

function readExtensionValue(extensions = [], url) {
  const found = (extensions || []).find((e) => e && e.url === url);
  if (!found) return undefined;
  if (found.valueInteger !== undefined) return found.valueInteger;
  if (found.valueString !== undefined) return found.valueString;
  if (found.valueCode !== undefined) return found.valueCode;
  if (found.valueBoolean !== undefined) return found.valueBoolean;
  if (found.valueCoding?.code !== undefined) return found.valueCoding.code;
  if (found.extension) {
    const srcExt = found.extension.find((sub) => sub.url === 'source');
    if (srcExt?.valueCode) return srcExt.valueCode;
  }
  return undefined;
}

function isLlmOrUnattestedOrigin(item, answer, provResources) {
  const itemOrigin = readExtensionValue(item?.extension, DTR_PROVENANCE_EXTENSIONS.INFORMATION_ORIGIN);
  const ansOrigin = readExtensionValue(answer?.extension, DTR_PROVENANCE_EXTENSIONS.INFORMATION_ORIGIN);
  const origin = String(ansOrigin || itemOrigin || '').toLowerCase();

  if (
    origin.includes('llm') ||
    origin.includes('ai') ||
    origin.includes('model') ||
    origin === 'override'
  ) {
    return true;
  }

  for (const prov of provResources) {
    const mode = prov.activity?.coding?.[0]?.code || '';
    const authorName = String(prov.agent?.[0]?.who?.display || '').toLowerCase();
    if (
      mode === 'ocr_model_quote' ||
      mode === 'llm_prefill' ||
      mode === 'llm_draft' ||
      authorName.includes('llm') ||
      authorName.includes('model') ||
      authorName.includes('ai ')
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Verifies the Provenance binding for a single populated QuestionnaireResponse item.
 * Requires verified character-offset extensions against sourceNoteText when present or when
 * an answer originates from LLM/OCR extraction, marking un-anchored answers needs-pharmacist-signoff.
 */
export function verifyDtrAnswerProvenance({
  qrId,
  item,
  provenanceResources = [],
  sourceNoteText = null,
  requireCharOffsetsForAllAnswers = false
}) {
  const linkId = item?.linkId || 'unknown-item';
  const answer = item?.answer?.[0];
  if (!answer) {
    return {
      linkId,
      populated: false,
      governanceStatus: 'unpopulated',
      anchored: false,
      needsPharmacistSignoff: false,
      reason: 'Item has no populated answer'
    };
  }

  const itemTargetRef = qrId ? `QuestionnaireResponse/${qrId}#${linkId}` : `#${linkId}`;
  const qrLevelRef = qrId ? `QuestionnaireResponse/${qrId}` : null;

  // Prefer exact item-level Provenance target (targetElement extension or #linkId), falling back to QR-level
  const itemLevelMatches = provenanceResources.filter((p) =>
    (p.target || []).some((t) => {
      if (t.reference === itemTargetRef) return true;
      if (qrLevelRef && t.reference !== qrLevelRef) return false;
      const targetElem = (t.extension || []).find(
        (e) => e.url === DTR_PROVENANCE_EXTENSIONS.TARGET_ELEMENT
      );
      return (targetElem?.valueUri || targetElem?.valueString) === linkId;
    })
  );
  const qrLevelMatches = qrLevelRef
    ? provenanceResources.filter((p) =>
        (p.target || []).some(
          (t) =>
            t.reference === qrLevelRef &&
            !(t.extension || []).some((e) => e.url === DTR_PROVENANCE_EXTENSIONS.TARGET_ELEMENT)
        )
      )
    : [];
  const matchingProvs = itemLevelMatches.length > 0 ? itemLevelMatches : qrLevelMatches;

  const llmOrigin = isLlmOrUnattestedOrigin(item, answer, matchingProvs);

  if (matchingProvs.length === 0) {
    return {
      linkId,
      populated: true,
      governanceStatus: 'needs-pharmacist-signoff',
      anchored: false,
      needsPharmacistSignoff: true,
      provenanceId: null,
      reason: llmOrigin
        ? `Un-anchored LLM or model answer on ${linkId} has no linked Provenance resource`
        : `Populated DTR answer on ${linkId} has no linked Provenance resource`
    };
  }

  // Inspect candidate Provenance records for character-offset extensions
  for (const prov of matchingProvs) {
    const mode = prov.activity?.coding?.[0]?.code || 'unknown';
    const modeTrusted = Boolean(PROVENANCE_MODES[mode]?.trustedForAutomation);
    const startOffset = readExtensionValue(prov.extension, DTR_PROVENANCE_EXTENSIONS.CHAR_OFFSET_START);
    const endOffset = readExtensionValue(prov.extension, DTR_PROVENANCE_EXTENSIONS.CHAR_OFFSET_END);
    const verbatimQuote = readExtensionValue(prov.extension, DTR_PROVENANCE_EXTENSIONS.VERBATIM_QUOTE);
    const entitySha256 = prov.entity?.[0]?.what?.identifier?.value || null;
    const hasOffsetExt =
      Number.isInteger(startOffset) &&
      Number.isInteger(endOffset) &&
      typeof verbatimQuote === 'string';

    if (hasOffsetExt) {
      if (typeof sourceNoteText === 'string') {
        const spanCheck = verifyVerbatimSpan(sourceNoteText, verbatimQuote, startOffset, endOffset);
        if (!spanCheck.valid) {
          return {
            linkId,
            populated: true,
            governanceStatus: 'needs-pharmacist-signoff',
            anchored: false,
            needsPharmacistSignoff: true,
            provenanceId: prov.id || null,
            startOffset,
            endOffset,
            reason: `Provenance/${prov.id || 'unknown'} character offsets [${startOffset}, ${endOffset}) failed verbatim check (${spanCheck.reason})`
          };
        }
        if (entitySha256 && entitySha256 !== spanCheck.sha256) {
          return {
            linkId,
            populated: true,
            governanceStatus: 'needs-pharmacist-signoff',
            anchored: false,
            needsPharmacistSignoff: true,
            provenanceId: prov.id || null,
            startOffset,
            endOffset,
            reason: `Provenance/${prov.id || 'unknown'} SHA-256 digest does not match verbatim quote at [${startOffset}, ${endOffset})`
          };
        }
      }

      if (!modeTrusted) {
        return {
          linkId,
          populated: true,
          governanceStatus: 'needs-pharmacist-signoff',
          anchored: true,
          needsPharmacistSignoff: true,
          provenanceId: prov.id || null,
          startOffset,
          endOffset,
          verbatimQuote,
          reason: `Provenance/${prov.id || 'unknown'} carries character offsets [${startOffset}, ${endOffset}) under untrusted mode ${mode} and awaits pharmacist sign-off`
        };
      }

      return {
        linkId,
        populated: true,
        governanceStatus: 'verified-provenance-offset',
        anchored: true,
        needsPharmacistSignoff: false,
        provenanceId: prov.id || null,
        startOffset,
        endOffset,
        verbatimQuote,
        quoteSha256: `sha256:${sha256Hex(verbatimQuote)}`,
        reason: `Bound to verified Provenance/${prov.id || 'unknown'} character offsets [${startOffset}, ${endOffset})`
      };
    }

    // Structured EHR or claim feed without free-text note offsets
    if (!llmOrigin && !requireCharOffsetsForAllAnswers && modeTrusted) {
      return {
        linkId,
        populated: true,
        governanceStatus: 'verified-structured-provenance',
        anchored: true,
        needsPharmacistSignoff: false,
        provenanceId: prov.id || null,
        reason: `Bound to trusted structured Provenance/${prov.id || 'unknown'} (${mode})`
      };
    }
  }

  return {
    linkId,
    populated: true,
    governanceStatus: 'needs-pharmacist-signoff',
    anchored: false,
    needsPharmacistSignoff: true,
    provenanceId: matchingProvs[0]?.id || null,
    reason: `Answer on ${linkId} lacks a verified Provenance character-offset extension and requires pharmacist sign-off`
  };
}

function compareNumeric(actual, comparator, threshold, upperThreshold = null) {
  if (comparator === '>=') return actual >= threshold;
  if (comparator === '>') return actual > threshold;
  if (comparator === '<=') return actual <= threshold;
  if (comparator === '<') return actual < threshold;
  if (comparator === '==' || comparator === '=') return Math.abs(actual - threshold) < 1e-9;
  if (comparator === 'between' && Number.isFinite(upperThreshold)) {
    return actual >= threshold && actual <= upperThreshold;
  }
  return false;
}

function extractAnswerBoolean(item) {
  const ans = item?.answer?.[0];
  if (!ans) return null;
  if (typeof ans.valueBoolean === 'boolean') return ans.valueBoolean;
  if (typeof ans.valueString === 'string') {
    const clean = ans.valueString.trim().toLowerCase();
    if (clean === 'true' || clean === 'yes') return true;
    if (clean === 'false' || clean === 'no') return false;
  }
  return null;
}

function extractAnswerQuantity(item) {
  const ans = item?.answer?.[0];
  if (!ans) return null;
  if (ans.valueQuantity && Number.isFinite(ans.valueQuantity.value)) {
    return {
      value: Number(ans.valueQuantity.value),
      unit: ans.valueQuantity.unit || ans.valueQuantity.code || '',
      date: readExtensionValue(ans.extension, 'http://hl7.org/fhir/StructureDefinition/cqf-calculatedValue') || null
    };
  }
  if (Number.isFinite(ans.valueDecimal)) {
    return { value: Number(ans.valueDecimal), unit: '', date: null };
  }
  if (Number.isInteger(ans.valueInteger)) {
    return { value: Number(ans.valueInteger), unit: '', date: null };
  }
  return null;
}

function computeMedicationDaysSupply(resources, qrItemsByLinkId, rule, referenceDate) {
  const acceptedCodes = new Set((rule.acceptedRxNormCodes || []).map(String));
  const acceptedNames = (rule.acceptedAgents || []).map((a) => a.toLowerCase());
  const lookbackDays = rule.lookbackDays ?? 365;
  let totalDays = 0;
  const matchedSources = [];

  const matchesDrug = (codingList = [], displayFallback = '') => {
    for (const c of codingList) {
      if (c?.code && acceptedCodes.has(String(c.code))) return true;
      if (c?.display && acceptedNames.some((nm) => c.display.toLowerCase().includes(nm))) return true;
    }
    if (displayFallback && acceptedNames.some((nm) => displayFallback.toLowerCase().includes(nm))) {
      return true;
    }
    return false;
  };

  // 1. Check FHIR MedicationDispense resources
  for (const res of resources) {
    if (res.resourceType !== 'MedicationDispense') continue;
    if (res.status && !['completed', 'in-progress'].includes(res.status)) continue;
    const coding = res.medicationCodeableConcept?.coding || [];
    const text = res.medicationCodeableConcept?.text || '';
    if (!matchesDrug(coding, text)) continue;

    const handedOver = res.whenHandedOver ? String(res.whenHandedOver).slice(0, 10) : null;
    if (handedOver && referenceDate) {
      const age = daysBetweenIso(handedOver, referenceDate);
      if (age === null || age < 0 || age > lookbackDays) continue;
    }
    const days = Number(res.daysSupply?.value ?? 0);
    if (Number.isFinite(days) && days > 0) {
      totalDays += days;
      matchedSources.push(`MedicationDispense/${res.id || 'dispense'} (${days}d)`);
    }
  }

  // 2. Check QuestionnaireResponse step-therapy item (integer daysSupply or structured JSON trial)
  const qrItem = rule.linkId ? qrItemsByLinkId.get(rule.linkId) : null;
  if (qrItem?.answer?.[0]) {
    const ans = qrItem.answer[0];
    if (Number.isInteger(ans.valueInteger) && ans.valueInteger > 0) {
      totalDays = Math.max(totalDays, ans.valueInteger);
      matchedSources.push(`QuestionnaireResponse#${rule.linkId} (${ans.valueInteger}d)`);
    } else if (ans.valueQuantity?.value > 0) {
      totalDays = Math.max(totalDays, Number(ans.valueQuantity.value));
      matchedSources.push(`QuestionnaireResponse#${rule.linkId} (${ans.valueQuantity.value}d)`);
    } else if (typeof ans.valueString === 'string') {
      try {
        const parsed = JSON.parse(ans.valueString);
        const agentName = String(parsed.agent || '');
        if (
          acceptedNames.length === 0 ||
          acceptedNames.some((nm) => agentName.toLowerCase().includes(nm))
        ) {
          let itemDays = 0;
          if (Number.isFinite(parsed.daysSupply)) {
            itemDays = Number(parsed.daysSupply);
          } else if (parsed.start && parsed.stop) {
            const span = daysBetweenIso(parsed.start, parsed.stop);
            if (span !== null && span > 0) itemDays = span;
          } else if (Number.isFinite(parsed.durationWeeks)) {
            itemDays = Number(parsed.durationWeeks) * 7;
          }
          if (itemDays > 0) {
            totalDays = Math.max(totalDays, itemDays);
            matchedSources.push(`QuestionnaireResponse#${rule.linkId} (${itemDays}d)`);
          }
        }
      } catch {
        // Non-JSON string answer
      }
    }
  }

  return {
    totalDaysSupply: totalDays,
    matchedSources,
    linkedQrItem: Boolean(qrItem?.answer?.length)
  };
}

/**
 * Evaluates a declarative CQL-equivalent coverage rule node against bundle resources
 * and verified QuestionnaireResponse item provenance bindings.
 */
export function evaluateDtrCoverageRule(node, context) {
  if (!node || typeof node !== 'object') {
    throw new TypeError('Coverage rule node must be an object');
  }

  if (node.operator) {
    const op = String(node.operator).toUpperCase();
    const children = (node.rules || []).map((child) => evaluateDtrCoverageRule(child, context));

    if (op === 'AND') {
      const allSatisfied = children.length > 0 && children.every((c) => c.outcome === 'satisfied');
      const anyUnsatisfied = children.some((c) => c.outcome === 'unsatisfied');
      const anySignoff = children.some((c) => c.outcome === 'needs-pharmacist-signoff');
      let outcome = 'incomplete';
      if (allSatisfied) outcome = 'satisfied';
      else if (anyUnsatisfied) outcome = 'unsatisfied';
      else if (anySignoff) outcome = 'needs-pharmacist-signoff';

      return {
        id: node.id || 'and-group',
        operator: 'AND',
        label: node.label || 'All coverage conditions required',
        outcome,
        children
      };
    }

    if (op === 'OR') {
      const anySatisfied = children.some((c) => c.outcome === 'satisfied');
      const anySignoff = children.some((c) => c.outcome === 'needs-pharmacist-signoff');
      const allUnsatisfied = children.length > 0 && children.every((c) => c.outcome === 'unsatisfied');
      let outcome = 'incomplete';
      if (anySatisfied) outcome = 'satisfied';
      else if (anySignoff) outcome = 'needs-pharmacist-signoff';
      else if (allUnsatisfied) outcome = 'unsatisfied';

      return {
        id: node.id || 'or-group',
        operator: 'OR',
        label: node.label || 'At least one coverage pathway required',
        outcome,
        children
      };
    }

    if (op === 'NOT') {
      const child = children[0];
      let outcome = 'incomplete';
      if (child?.outcome === 'satisfied') outcome = 'unsatisfied';
      else if (child?.outcome === 'unsatisfied') outcome = 'satisfied';
      else if (child?.outcome === 'needs-pharmacist-signoff') outcome = 'needs-pharmacist-signoff';

      return {
        id: node.id || 'not-group',
        operator: 'NOT',
        label: node.label || 'Negated coverage condition',
        outcome,
        children
      };
    }

    throw new RangeError(`Unsupported coverage rule operator: ${node.operator}`);
  }

  const { resources, qrItemsByLinkId, itemBindings, referenceDate } = context;
  const binding = node.linkId ? itemBindings.get(node.linkId) : null;

  if (node.type === 'boolean_item') {
    const expected = node.expectedBoolean ?? true;
    const qrItem = node.linkId ? qrItemsByLinkId.get(node.linkId) : null;
    const boolVal = extractAnswerBoolean(qrItem);

    if (boolVal !== null) {
      if (boolVal !== expected) {
        return {
          id: node.id,
          type: node.type,
          linkId: node.linkId,
          label: node.label,
          outcome: 'unsatisfied',
          detail: `QuestionnaireResponse item ${node.linkId} answered ${boolVal} (expected ${expected}).`
        };
      }
      if (binding?.needsPharmacistSignoff) {
        return {
          id: node.id,
          type: node.type,
          linkId: node.linkId,
          label: node.label,
          outcome: 'needs-pharmacist-signoff',
          governanceStatus: 'needs-pharmacist-signoff',
          detail: `Answer on ${node.linkId} matches ${expected} but is blocked for pharmacist sign-off: ${binding.reason}.`
        };
      }
      return {
        id: node.id,
        type: node.type,
        linkId: node.linkId,
        label: node.label,
        outcome: 'satisfied',
        governanceStatus: binding?.governanceStatus || 'verified',
        detail: `QuestionnaireResponse item ${node.linkId} verified as ${boolVal} with anchored Provenance.`
      };
    }

    // Fallback to structured Condition ICD-10-CM when allowed
    if (Array.isArray(node.fallbackIcd10Prefixes) && expected === true) {
      const cond = resources.find(
        (r) =>
          r.resourceType === 'Condition' &&
          node.fallbackIcd10Prefixes.some((pref) =>
            String(r.code?.coding?.[0]?.code || '').startsWith(pref)
          )
      );
      if (cond) {
        const code = cond.code.coding[0].code;
        return {
          id: node.id,
          type: node.type,
          linkId: node.linkId,
          label: node.label,
          outcome: 'satisfied',
          governanceStatus: 'verified-structured-condition',
          detail: `Satisfied via structured Condition/${cond.id} (${code}).`
        };
      }
    }

    if (typeof node.defaultWhenUnanswered === 'boolean') {
      const defVal = node.defaultWhenUnanswered;
      return {
        id: node.id,
        type: node.type,
        linkId: node.linkId,
        label: node.label,
        outcome: defVal === expected ? 'satisfied' : 'unsatisfied',
        detail: `No answer documented on ${node.linkId} (defaults to ${defVal}).`
      };
    }

    return {
      id: node.id,
      type: node.type,
      linkId: node.linkId,
      label: node.label,
      outcome: 'incomplete',
      detail: `Missing required boolean answer on ${node.linkId}.`
    };
  }

  if (node.type === 'numeric_lab_recency') {
    const loincSet = new Set(node.loincCodes || []);
    const maxAgeDays = node.maxAgeDays ?? 90;
    const obsCandidates = resources.filter(
      (r) =>
        r.resourceType === 'Observation' &&
        (r.code?.coding || []).some((c) => loincSet.has(c.code))
    );

    let rawValue = null;
    let rawUnit = '';
    let effectiveDate = null;
    let sourceRef = null;
    let usedQrItem = false;

    if (obsCandidates.length > 0) {
      const obs = obsCandidates[0];
      rawValue = obs.valueQuantity?.value ?? null;
      rawUnit = obs.valueQuantity?.unit || obs.valueQuantity?.code || '';
      effectiveDate = obs.effectiveDateTime ? String(obs.effectiveDateTime).slice(0, 10) : null;
      sourceRef = `Observation/${obs.id}`;
    } else if (node.linkId && qrItemsByLinkId.has(node.linkId)) {
      const quant = extractAnswerQuantity(qrItemsByLinkId.get(node.linkId));
      if (quant) {
        rawValue = quant.value;
        rawUnit = quant.unit || node.targetUnit || '';
        effectiveDate = quant.date || referenceDate;
        sourceRef = `QuestionnaireResponse#${node.linkId}`;
        usedQrItem = true;
      }
    }

    if (rawValue === null || !Number.isFinite(Number(rawValue))) {
      return {
        id: node.id,
        type: node.type,
        linkId: node.linkId,
        label: node.label,
        outcome: 'unsatisfied',
        detail: `No Observation (${[...loincSet].join(', ')}) or DTR numeric answer found.`
      };
    }

    let evaluatedValue = Number(rawValue);
    let evaluatedUnit = rawUnit || node.targetUnit || '';
    if (node.analyte && node.targetUnit && rawUnit) {
      const norm = normalizeClinicalMeasurement({
        analyte: node.analyte,
        value: evaluatedValue,
        unit: rawUnit,
        targetUnit: node.targetUnit
      });
      if (!norm.valid) {
        return {
          id: node.id,
          type: node.type,
          linkId: node.linkId,
          label: node.label,
          outcome: 'unsatisfied',
          detail: `Invalid laboratory unit on ${sourceRef}: ${norm.error}.`
        };
      }
      evaluatedValue = norm.normalizedValue;
      evaluatedUnit = norm.normalizedUnit;
    }

    const ageDays = effectiveDate ? daysBetweenIso(effectiveDate, referenceDate) : null;
    if (ageDays === null || ageDays < 0 || ageDays > maxAgeDays) {
      return {
        id: node.id,
        type: node.type,
        linkId: node.linkId,
        label: node.label,
        outcome: 'unsatisfied',
        elapsedDays: ageDays,
        maxAgeDays,
        detail:
          ageDays === null || ageDays < 0
            ? `${sourceRef} is missing a valid past collection date relative to ${referenceDate}.`
            : `${sourceRef} (${evaluatedValue.toFixed(1)} ${evaluatedUnit}) is ${ageDays} days old, exceeding the ${maxAgeDays}-day lookback window.`
      };
    }

    const passesValue = compareNumeric(
      evaluatedValue,
      node.comparator || '>=',
      node.threshold,
      node.upperThreshold ?? null
    );
    if (!passesValue) {
      return {
        id: node.id,
        type: node.type,
        linkId: node.linkId,
        label: node.label,
        outcome: 'unsatisfied',
        evaluatedValue,
        evaluatedUnit,
        elapsedDays: ageDays,
        detail: `${sourceRef} value ${evaluatedValue.toFixed(1)} ${evaluatedUnit} does not satisfy ${node.comparator || '>='} ${node.threshold} ${node.targetUnit || ''}.`
      };
    }

    if ((usedQrItem || qrItemsByLinkId.has(node.linkId)) && binding?.needsPharmacistSignoff) {
      return {
        id: node.id,
        type: node.type,
        linkId: node.linkId,
        label: node.label,
        outcome: 'needs-pharmacist-signoff',
        governanceStatus: 'needs-pharmacist-signoff',
        evaluatedValue,
        evaluatedUnit,
        elapsedDays: ageDays,
        detail: `${sourceRef} meets numeric and ${maxAgeDays}-day recency criteria (${ageDays}d old) but awaits pharmacist sign-off: ${binding.reason}.`
      };
    }

    return {
      id: node.id,
      type: node.type,
      linkId: node.linkId,
      label: node.label,
      outcome: 'satisfied',
      evaluatedValue,
      evaluatedUnit,
      elapsedDays: ageDays,
      maxAgeDays,
      detail: `${sourceRef} (${evaluatedValue.toFixed(1)} ${evaluatedUnit}, ${ageDays}d old) satisfies ${node.comparator || '>='} ${node.threshold} within ${maxAgeDays} days.`
    };
  }

  if (node.type === 'step_therapy_days_supply') {
    const minDays = node.minDaysSupply ?? 90;
    const supply = computeMedicationDaysSupply(
      resources,
      qrItemsByLinkId,
      node,
      referenceDate
    );

    if (supply.totalDaysSupply < minDays) {
      return {
        id: node.id,
        type: node.type,
        linkId: node.linkId,
        label: node.label,
        outcome: 'unsatisfied',
        totalDaysSupply: supply.totalDaysSupply,
        minDaysSupply: minDays,
        detail: `Documented step-therapy supply is ${supply.totalDaysSupply} days, below the ${minDays}-day minimum.`
      };
    }

    if (supply.linkedQrItem && binding?.needsPharmacistSignoff) {
      return {
        id: node.id,
        type: node.type,
        linkId: node.linkId,
        label: node.label,
        outcome: 'needs-pharmacist-signoff',
        governanceStatus: 'needs-pharmacist-signoff',
        totalDaysSupply: supply.totalDaysSupply,
        minDaysSupply: minDays,
        detail: `Step-therapy supply (${supply.totalDaysSupply} days >= ${minDays} days) awaits pharmacist sign-off: ${binding.reason}.`
      };
    }

    return {
      id: node.id,
      type: node.type,
      linkId: node.linkId,
      label: node.label,
      outcome: 'satisfied',
      totalDaysSupply: supply.totalDaysSupply,
      minDaysSupply: minDays,
      matchedSources: supply.matchedSources,
      detail: `Verified ${supply.totalDaysSupply} days supply (${supply.matchedSources.join(', ')}) meeting ${minDays}-day requirement.`
    };
  }

  throw new RangeError(`Unsupported DTR coverage leaf rule type: ${node.type}`);
}

function selectTemplateForBundle(bundle, explicitTemplateOrQuestionnaire = null) {
  if (explicitTemplateOrQuestionnaire && typeof explicitTemplateOrQuestionnaire === 'object') {
    if (explicitTemplateOrQuestionnaire.rootRule) {
      return explicitTemplateOrQuestionnaire;
    }
    if (explicitTemplateOrQuestionnaire.resourceType === 'Questionnaire') {
      const q = explicitTemplateOrQuestionnaire;
      if (q.id && DTR_DEFAULT_TEMPLATES[q.id]) return DTR_DEFAULT_TEMPLATES[q.id];
      const rules = flattenQuestionnaireItems(q.item || [])
        .filter((it) => it.type === 'boolean' && it.required)
        .map((it) => ({
          type: 'boolean_item',
          id: `q-${it.linkId}`,
          linkId: it.linkId,
          expectedBoolean: true,
          label: it.text || it.linkId
        }));
      return {
        id: q.id || 'custom-questionnaire',
        url: q.url || `http://hl7.org/fhir/us/davinci-dtr/Questionnaire/${q.id || 'custom'}`,
        version: q.version || '2026.2',
        title: q.title || 'Custom Da Vinci DTR Questionnaire',
        rootRule: {
          operator: 'AND',
          id: `${q.id || 'custom'}-root`,
          label: q.title || 'Questionnaire required coverage rules',
          rules
        }
      };
    }
  }
  if (typeof explicitTemplateOrQuestionnaire === 'string' && DTR_DEFAULT_TEMPLATES[explicitTemplateOrQuestionnaire]) {
    return DTR_DEFAULT_TEMPLATES[explicitTemplateOrQuestionnaire];
  }

  const resources = (bundle?.entry || []).map((e) => e?.resource).filter(Boolean);
  const qr = resources.find((r) => r.resourceType === 'QuestionnaireResponse');
  const canonical = String(qr?.questionnaire || '');
  if (canonical.includes('pcsk9')) return DTR_DEFAULT_TEMPLATES['dtr-pcsk9-ascvd'];
  if (canonical.includes('glp1')) return DTR_DEFAULT_TEMPLATES['dtr-glp1-t2d'];

  const medReq = resources.find((r) => r.resourceType === 'MedicationRequest');
  const rxCode = String(medReq?.medicationCodeableConcept?.coding?.[0]?.code || '');
  const rxText = String(medReq?.medicationCodeableConcept?.text || '').toLowerCase();
  if (rxText.includes('evolocumab') || rxText.includes('repatha') || rxText.includes('alirocumab')) {
    return DTR_DEFAULT_TEMPLATES['dtr-pcsk9-ascvd'];
  }
  if (rxCode === '2553902' || rxText.includes('semaglutide')) {
    return DTR_DEFAULT_TEMPLATES['dtr-glp1-t2d'];
  }
  return null;
}

const INTERNAL_METADATA_LINK_IDS = new Set(['packet-integrity']);

/**
 * Evaluates HL7 Da Vinci DTR QuestionnaireResponse items, Provenance character-offset bindings,
 * and CQL-equivalent coverage rules on a FHIR R4 Bundle.
 */
export function evaluateDtrQuestionnaireGate(bundle, options = {}) {
  const referenceDate = options.referenceDate || '2026-12-05';
  const resources = (bundle?.entry || []).map((e) => e?.resource).filter(Boolean);
  const qr = resources.find((r) => r.resourceType === 'QuestionnaireResponse') || null;
  const provenanceResources = resources.filter((r) => r.resourceType === 'Provenance');
  const flatItems = qr ? flattenQuestionnaireItems(qr.item || []) : [];

  const qrItemsByLinkId = new Map();
  const itemBindings = new Map();
  const answerAudits = [];

  for (const item of flatItems) {
    if (!item.linkId) continue;
    qrItemsByLinkId.set(item.linkId, item);
    if (INTERNAL_METADATA_LINK_IDS.has(item.linkId)) continue;
    if (!Array.isArray(item.answer) || item.answer.length === 0) continue;

    const binding = verifyDtrAnswerProvenance({
      qrId: qr.id,
      item,
      provenanceResources,
      sourceNoteText: options.sourceNoteText ?? null,
      requireCharOffsetsForAllAnswers: Boolean(options.requireCharOffsetsForAllAnswers)
    });
    itemBindings.set(item.linkId, binding);
    answerAudits.push(binding);
  }

  const unanchoredAnswers = answerAudits.filter((a) => a.needsPharmacistSignoff);
  const template = selectTemplateForBundle(bundle, options.template || options.questionnaire || null);

  const ruleEvaluation = template
    ? evaluateDtrCoverageRule(template.rootRule, {
        resources,
        qrItemsByLinkId,
        itemBindings,
        referenceDate
      })
    : null;

  let gateStatus = 'satisfied';
  if (unanchoredAnswers.length > 0 || ruleEvaluation?.outcome === 'needs-pharmacist-signoff') {
    gateStatus = 'needs-pharmacist-signoff';
  } else if (ruleEvaluation && ruleEvaluation.outcome !== 'satisfied') {
    gateStatus = ruleEvaluation.outcome;
  }

  return {
    questionnaireResponseId: qr?.id || null,
    templateId: template?.id || null,
    templateUrl: template?.url || qr?.questionnaire || null,
    referenceDate,
    gateStatus,
    readyForAutoSubmission: gateStatus === 'satisfied' && unanchoredAnswers.length === 0,
    needsPharmacistSignoff: gateStatus === 'needs-pharmacist-signoff',
    populatedAnswerCount: answerAudits.length,
    anchoredAnswerCount: answerAudits.length - unanchoredAnswers.length,
    unanchoredAnswers,
    answerAudits,
    ruleEvaluation
  };
}

function sanitizeArtifactUri(rawPath) {
  if (!rawPath || typeof rawPath !== 'string') return 'bundle.json';
  const normalized = rawPath.replace(/\\/g, '/');
  const parts = normalized.split('/').filter(Boolean);
  if (normalized.startsWith('/')) {
    return parts.slice(-2).join('/') || 'bundle.json';
  }
  return normalized.replace(/^\.\//, '') || 'bundle.json';
}

function locateLineInJson(rawJsonText, needle) {
  if (typeof rawJsonText !== 'string' || !needle) return 1;
  const idx = rawJsonText.indexOf(needle);
  if (idx < 0) return 1;
  let line = 1;
  for (let i = 0; i < idx; i += 1) {
    if (rawJsonText.charCodeAt(i) === 10) line += 1;
  }
  return line;
}

function collectFreeTextNarratives(bundle, externalNoteText = null) {
  const texts = [];
  if (typeof externalNoteText === 'string' && externalNoteText.trim()) {
    texts.push({ path: 'externalNote', needle: externalNoteText.slice(0, 24), text: externalNoteText });
  }
  const resources = (bundle?.entry || []).map((e) => e?.resource).filter(Boolean);

  // Detect raw SSN, phone, email, or street address anywhere in the serialized bundle
  const rawSerialized = JSON.stringify(bundle || {});
  const hardIdentifierMatch = rawSerialized.match(
    /(?<![\d-])\d{3}-\d{2}-\d{4}(?![\d-])|\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/
  );
  if (hardIdentifierMatch) {
    texts.push({
      path: 'Bundle',
      needle: hardIdentifierMatch[0],
      text: `SSN or Email: ${hardIdentifierMatch[0]}`
    });
  }

  for (const res of resources) {
    const rPath = `${res.resourceType}/${res.id || 'unknown'}`;
    if (res.text?.div && typeof res.text.div === 'string') {
      const stripped = res.text.div.replace(/<[^>]+>/g, ' ');
      texts.push({ path: `${rPath}.text.div`, needle: res.id || res.resourceType, text: stripped });
    }
    if (Array.isArray(res.note)) {
      for (const n of res.note) {
        if (typeof n?.text === 'string') {
          texts.push({ path: `${rPath}.note`, needle: n.text.slice(0, 24), text: n.text });
        }
      }
    }
    if (res.resourceType === 'QuestionnaireResponse') {
      for (const item of flattenQuestionnaireItems(res.item || [])) {
        if (INTERNAL_METADATA_LINK_IDS.has(item.linkId)) continue;
        for (const ans of item.answer || []) {
          if (typeof ans.valueString === 'string' && !ans.valueString.trim().startsWith('{')) {
            texts.push({
              path: `${rPath}#${item.linkId}`,
              needle: item.linkId,
              text: ans.valueString
            });
          }
        }
      }
    }
  }

  if (bundle?.meta?.security?.some((s) => s.code === 'REDACTED')) {
    const pat = resources.find((r) => r.resourceType === 'Patient');
    const rawName = pat?.name?.[0]
      ? `${pat.name[0].given?.[0] || ''} ${pat.name[0].family || ''}`.trim()
      : '';
    if (rawName && !rawName.startsWith('[')) {
      texts.push({
        path: `Patient/${pat.id || 'unknown'}.name`,
        needle: pat.name[0].family || rawName,
        text: `Patient: ${rawName}`
      });
    }
  }

  return texts;
}

function collectLeafRuleFailures(node, bucket = []) {
  if (!node) return bucket;
  if (Array.isArray(node.children)) {
    if (node.operator === 'OR' && node.outcome === 'satisfied') {
      return bucket;
    }
    for (const child of node.children) {
      collectLeafRuleFailures(child, bucket);
    }
    return bucket;
  }
  if (node.outcome !== 'satisfied') {
    bucket.push(node);
  }
  return bucket;
}

/**
 * Runs the complete CMS-0057-F prior authorization static analysis gate across PHI redaction,
 * US Core Provenance, Da Vinci DTR Questionnaire coverage rules, and Da Vinci PAS invariants.
 */
export function runFhirPaGate(bundle, options = {}) {
  const artifactUri = sanitizeArtifactUri(options.artifactUri || 'bundle.json');
  const rawJsonText = options.rawJsonText || JSON.stringify(bundle, null, 2);
  const referenceDate = options.referenceDate || '2026-12-05';
  const findings = [];

  const pushFinding = ({ ruleId, level, message, logicalPath, needle }) => {
    const ruleIndex = PA_SARIF_RULES.findIndex((r) => r.id === ruleId);
    const startLine = locateLineInJson(rawJsonText, needle);
    findings.push({
      ruleId,
      ruleIndex: ruleIndex >= 0 ? ruleIndex : 0,
      level,
      message: String(message).replace(/;/g, ',').replace(/\u2014/g, '-'),
      artifactUri,
      startLine,
      logicalPath: logicalPath || 'Bundle'
    });
  };

  // 1. Check Da Vinci PAS Request Bundle Claim[0] invariant when PAS profile or Claim is present
  const resources = Array.isArray(bundle?.entry)
    ? bundle.entry.map((e) => e?.resource).filter(Boolean)
    : [];
  const declaresPasProfile = Boolean(
    bundle?.meta?.profile?.includes(PROFILES.PAS_REQUEST_BUNDLE) ||
      resources.some((r) => r.resourceType === 'Claim')
  );
  if (declaresPasProfile) {
    const firstRes = resources[0];
    if (!firstRes || firstRes.resourceType !== 'Claim' || firstRes.use !== 'preauthorization') {
      pushFinding({
        ruleId: 'PA004',
        level: 'error',
        message:
          'Da Vinci PAS Request Bundle must place Claim with use="preauthorization" at Bundle.entry[0].',
        logicalPath: 'Bundle.entry[0]',
        needle: '"entry"'
      });
    }
  }

  // 2. Scan narrative, note, and DTR free-text fields for un-redacted PHI (PA001)
  const patientRes = resources.find((r) => r.resourceType === 'Patient');
  const knownPeople = [];
  if (patientRes?.name?.[0]) {
    const full = `${patientRes.name[0].given?.[0] || ''} ${patientRes.name[0].family || ''}`.trim();
    if (full) knownPeople.push({ name: full, role: 'patient' });
  }
  const narratives = collectFreeTextNarratives(bundle, options.sourceNoteText ?? null);
  for (const entry of narratives) {
    const gate = redactClinicalNote(entry.text, {
      profile: 'identifiers',
      peopleMap: { people: knownPeople }
    });
    if (gate.blocked || gate.identifierCount > 0) {
      const types = gate.hits.map((h) => h.type).join(', ') || 'blocked-redactor';
      pushFinding({
        ruleId: 'PA001',
        level: 'error',
        message: `Unredacted PHI detected in ${entry.path} (${gate.identifierCount || 1} identifier hit: ${types}).`,
        logicalPath: entry.path,
        needle: entry.needle
      });
    }
  }

  // 3. Run core FHIR R4 schema, administrative, clinical, and steward Provenance validator
  const validation = validateHandoffBundle(bundle, {
    planId: options.planId || 'meridian-strict',
    protocolId: options.protocolId,
    referenceDate,
    clinicianConfirmed: Boolean(options.clinicianConfirmed)
  });

  for (const s of validation.schemaChecks || []) {
    if (s.status === 'fail') {
      if (declaresPasProfile && s.id === 'task-closed-loop') continue;
      pushFinding({
        ruleId: 'PA004',
        level: 'error',
        message: `${s.label}: ${s.detail}`,
        logicalPath: s.sourceTrace,
        needle: s.sourceTrace.split('/')[1] || 'resourceType'
      });
    }
  }

  // If bundle is a PAS Claim bundle without Task, evaluate Provenance directly as well
  const provChecks =
    validation.provenanceChecks?.length > 0
      ? validation.provenanceChecks
      : evaluateBundleProvenance(bundle, { referenceDate }).provenanceChecks;

  for (const p of provChecks) {
    if (p.blocksAutomation) {
      pushFinding({
        ruleId: 'PA002',
        level: 'error',
        message: `${p.label}: ${p.detail}`,
        logicalPath: p.sourceTrace,
        needle: p.domain
      });
    }
  }

  for (const a of validation.adminChecks || []) {
    if (a.status === 'admin_gap') {
      pushFinding({
        ruleId: 'PA007',
        level: 'warning',
        message: `${a.label}: ${a.detail}`,
        logicalPath: a.sourceTrace,
        needle: a.id
      });
    }
  }

  // 4. Run HL7 Da Vinci DTR Questionnaire coverage & Provenance character-offset gate
  const dtr = evaluateDtrQuestionnaireGate(bundle, {
    referenceDate,
    questionnaire: options.questionnaire || null,
    template: options.template || null,
    sourceNoteText: options.sourceNoteText ?? null,
    requireCharOffsetsForAllAnswers: Boolean(options.requireCharOffsetsForAllAnswers)
  });

  for (const unanchored of dtr.unanchoredAnswers) {
    pushFinding({
      ruleId: 'PA003',
      level: 'error',
      message: `DTR item ${unanchored.linkId} marked needs-pharmacist-signoff: ${unanchored.reason}.`,
      logicalPath: `QuestionnaireResponse/${dtr.questionnaireResponseId || 'qr'}#${unanchored.linkId}`,
      needle: unanchored.linkId
    });
  }

  if (dtr.ruleEvaluation && dtr.ruleEvaluation.outcome !== 'satisfied') {
    const leafGaps = collectLeafRuleFailures(dtr.ruleEvaluation);
    for (const gap of leafGaps) {
      if (gap.outcome === 'needs-pharmacist-signoff') continue;
      const ruleId = gap.type === 'step_therapy_days_supply' ? 'PA006' : 'PA005';
      pushFinding({
        ruleId,
        level: 'warning',
        message: `${gap.label}: ${gap.detail}`,
        logicalPath: gap.linkId ? `QuestionnaireResponse#${gap.linkId}` : 'Observation',
        needle: gap.linkId || 'Observation'
      });
    }
  }

  for (const c of validation.clinicalChecks || []) {
    if (c.status === 'does_not_meet' || c.status === 'uncertain') {
      const ruleId = c.id === 'clinical-step-therapy' ? 'PA006' : 'PA005';
      const duplicate = findings.some((f) => f.ruleId === ruleId && f.logicalPath === c.sourceTrace);
      if (!duplicate) {
        pushFinding({
          ruleId,
          level: 'warning',
          message: `${c.label}: ${c.detail}`,
          logicalPath: c.sourceTrace,
          needle: c.sourceTrace.split('/')[1] || 'Observation'
        });
      }
    }
  }

  const errorCount = findings.filter((f) => f.level === 'error').length;
  const warningCount = findings.filter((f) => f.level === 'warning').length;
  const passed = errorCount === 0 && (options.allowWarnings ? true : warningCount === 0);

  return {
    passed,
    errorCount,
    warningCount,
    findings,
    dtr,
    validation
  };
}

/**
 * Formats a `runFhirPaGate` evaluation as an OASIS SARIF 2.1.0 log compatible with
 * GitHub Actions and GitHub Code Scanning (`github/codeql-action/upload-sarif`).
 */
export function buildPaGateSarifReport(gateReport) {
  const results = (gateReport.findings || []).map((f) => {
    const fingerprintSeed = `${f.ruleId}|${f.artifactUri}|${f.logicalPath}|${f.startLine}|${f.message}`;
    return {
      ruleId: f.ruleId,
      ruleIndex: f.ruleIndex,
      level: f.level,
      message: {
        text: f.message
      },
      locations: [
        {
          physicalLocation: {
            artifactLocation: {
              uri: f.artifactUri,
              uriBaseId: '%SRCROOT%'
            },
            region: {
              startLine: f.startLine,
              startColumn: 1
            }
          },
          logicalLocations: [
            {
              name: f.logicalPath,
              kind: 'resource'
            }
          ]
        }
      ],
      partialFingerprints: {
        primaryLocationLineHash: sha256Hex(fingerprintSeed).slice(0, 32)
      }
    };
  });

  return {
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    version: '2.1.0',
    runs: [
      {
        tool: {
          driver: {
            name: 'fhir-pa-gate',
            fullName: 'PA Desk CMS-0057-F FHIR Prior Authorization and Da Vinci DTR Gate',
            version: '2.1.0',
            informationUri: 'https://kvmadden.com/pa/',
            rules: PA_SARIF_RULES
          }
        },
        invocations: [
          {
            executionSuccessful: true,
            exitCode: gateReport.passed ? 0 : 1
          }
        ],
        results
      }
    ]
  };
}

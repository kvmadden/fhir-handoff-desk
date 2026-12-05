// Canonical HL7 FHIR R4 code systems, CMS NPI Luhn verification, and clinical criteria definitions.
// All URLs point to public standards or FDA/guideline specifications.

export const CODE_SYSTEMS = Object.freeze({
  ICD10CM: 'http://hl7.org/fhir/sid/icd-10-cm',
  RXNORM: 'http://www.nlm.nih.gov/research/umls/rxnorm',
  LOINC: 'http://loinc.org',
  CPT: 'http://www.ama-assn.org/go/cpt',
  SNOMED: 'http://snomed.info/sct',
  NPI: 'http://hl7.org/fhir/sid/us-npi',
  MRN: 'http://terminology.hl7.org/CodeSystem/v2-0203',
  UCUM: 'http://unitsofmeasure.org',
  TASK_CODE: 'http://hl7.org/fhir/CodeSystem/task-code',
  PAS_CLAIM_TYPE: 'http://terminology.hl7.org/CodeSystem/claim-type',
  PAS_SUPPORTING_INFO: 'http://hl7.org/fhir/us/davinci-pas/CodeSystem/PASSupportingInfoType',
  PROVENANCE_PARTICIPANT_TYPE: 'http://terminology.hl7.org/CodeSystem/provenance-participant-type',
  PROVENANCE_MODE: 'https://kvmadden.github.io/fhir-handoff-desk/CodeSystem/provenance-establishment-mode',
  X12_278_REVIEW_ACTION: 'https://codesystem.x12.org/005010/306',
  X12_278_REJECT_REASON: 'https://codesystem.x12.org/005010/901',
  X12_PWK_ATTACHMENT_TYPE: 'https://codesystem.x12.org/005010/755'
});

export const PROFILES = Object.freeze({
  PAS_REQUEST_BUNDLE: 'http://hl7.org/fhir/us/davinci-pas/StructureDefinition/profile-pas-request-bundle',
  PAS_RESPONSE_BUNDLE: 'http://hl7.org/fhir/us/davinci-pas/StructureDefinition/profile-pas-response-bundle',
  PAS_CLAIM: 'http://hl7.org/fhir/us/davinci-pas/StructureDefinition/profile-claim',
  PAS_CLAIM_RESPONSE: 'http://hl7.org/fhir/us/davinci-pas/StructureDefinition/profile-claimresponse',
  PAS_COMMUNICATION_REQUEST: 'http://hl7.org/fhir/us/davinci-pas/StructureDefinition/profile-communicationrequest',
  US_CORE_PATIENT: 'http://hl7.org/fhir/us/core/StructureDefinition/us-core-patient',
  US_CORE_PRACTITIONER: 'http://hl7.org/fhir/us/core/StructureDefinition/us-core-practitioner',
  US_CORE_PROVENANCE: 'http://hl7.org/fhir/us/core/StructureDefinition/us-core-provenance',
  DTR_QUESTIONNAIRE_RESPONSE: 'http://hl7.org/fhir/us/davinci-dtr/StructureDefinition/dtr-questionnaireresponse',
  CRD_SERVICE_REQUEST: 'http://hl7.org/fhir/us/davinci-crd/StructureDefinition/profile-servicerequest',
  CRD_MEDICATION_REQUEST: 'http://hl7.org/fhir/us/davinci-crd/StructureDefinition/profile-medicationrequest'
});

export const LOINC_CATALOG = Object.freeze({
  '71426-1': {
    code: '71426-1',
    display: 'Mycobacterium tuberculosis stimulated gamma interferon (IGRA)',
    shortLabel: 'TB IGRA screen',
    category: 'safety-lab'
  },
  '5196-1': {
    code: '5196-1',
    display: 'Hepatitis B virus surface Ag [Presence] in Serum or Plasma',
    shortLabel: 'Hepatitis B surface antigen (HBsAg)',
    category: 'safety-lab'
  },
  '4548-4': {
    code: '4548-4',
    display: 'Hemoglobin A1c/Hemoglobin.total in Blood',
    shortLabel: 'Hemoglobin A1c',
    category: 'clinical-lab'
  },
  '98979-8': {
    code: '98979-8',
    display: 'Glomerular filtration rate/1.73 sq M.predicted',
    shortLabel: 'Estimated GFR (eGFR)',
    category: 'safety-lab'
  },
  '1988-5': {
    code: '1988-5',
    display: 'C reactive protein [Mass/volume] in Serum or Plasma',
    shortLabel: 'C-reactive protein (CRP)',
    category: 'clinical-lab'
  },
  '39156-5': {
    code: '39156-5',
    display: 'Body mass index (BMI) [Ratio]',
    shortLabel: 'Body mass index (BMI)',
    category: 'vital-sign'
  },
  '82810-3': {
    code: '82810-3',
    display: 'Pregnancy status',
    shortLabel: 'Pregnancy status',
    category: 'clinical-assessment'
  },
  '59460-6': {
    code: '59460-6',
    display: 'Body surface area affected by psoriasis [Percent]',
    shortLabel: 'Psoriasis affected BSA',
    category: 'clinical-assessment'
  }
});

export const THERAPY_PROTOCOLS = Object.freeze({
  'risankizumab-psoriasis': {
    id: 'risankizumab-psoriasis',
    medicationLabel: 'Risankizumab-rzaa 150 mg/mL subcutaneous pen',
    rxnorm: '2166041',
    specialty: 'Dermatology',
    minAgeYears: 18,
    acceptedIcd10Prefixes: ['L40'],
    requiredLabs: ['71426-1', '5196-1'],
    stepTherapyClass: 'Conventional systemic agent (methotrexate, cyclosporine, or acitretin)',
    minTrialWeeks: 12,
    severityRule: 'psoriasis-bsa-or-high-impact-site',
    sources: [
      {
        label: 'AAD-NPF Joint Guidelines for Biologics in Psoriasis (Menter et al., JAAD 2019)',
        url: 'https://pubmed.ncbi.nlm.nih.gov/30772098/'
      },
      {
        label: 'FDA Methotrexate Prescribing Information (embryo-fetal toxicity and reproductive risk)',
        url: 'https://dailymed.nlm.nih.gov/dailymed/search.cfm?labeltype=all&query=methotrexate'
      }
    ]
  },
  'ustekinumab-crohns': {
    id: 'ustekinumab-crohns',
    medicationLabel: 'Ustekinumab 90 mg/mL subcutaneous syringe',
    rxnorm: '847083',
    specialty: 'Gastroenterology',
    minAgeYears: 18,
    acceptedIcd10Prefixes: ['K50'],
    requiredLabs: ['71426-1', '5196-1'],
    stepTherapyClass: 'Immunomodulator or anti-TNF biologic trial',
    minTrialWeeks: 12,
    severityRule: 'documented-moderate-severe',
    sources: [
      {
        label: 'AGA Clinical Practice Guidelines on Moderate to Severe Luminal Crohn Disease (2021)',
        url: 'https://pubmed.ncbi.nlm.nih.gov/34051985/'
      }
    ]
  },
  'semaglutide-cardiometabolic': {
    id: 'semaglutide-cardiometabolic',
    medicationLabel: 'Semaglutide 2.4 mg/0.75 mL subcutaneous pen',
    rxnorm: '2553902',
    specialty: 'Endocrinology',
    minAgeYears: 18,
    acceptedIcd10Prefixes: ['E66', 'E11', 'I10'],
    requiredLabs: ['4548-4', '39156-5'],
    stepTherapyClass: 'Structured lifestyle and nutrition program',
    minTrialWeeks: 24,
    severityRule: 'bmi-threshold',
    sources: [
      {
        label: 'FDA Wegovy (semaglutide injection 2.4 mg) Prescribing Information',
        url: 'https://www.accessdata.fda.gov/drugsatfda_docs/label/2024/215256s011lbl.pdf'
      }
    ]
  },
  'upadacitinib-rheumatology': {
    id: 'upadacitinib-rheumatology',
    medicationLabel: 'Upadacitinib 15 mg extended-release tablet',
    rxnorm: '2196093',
    specialty: 'Rheumatology',
    minAgeYears: 18,
    acceptedIcd10Prefixes: ['M05', 'M06'],
    requiredLabs: ['71426-1', '5196-1', '1988-5'],
    stepTherapyClass: 'TNF blocker inadequate response or intolerance',
    minTrialWeeks: 12,
    severityRule: 'documented-moderate-severe',
    sources: [
      {
        label: 'ACR Guideline for the Treatment of Rheumatoid Arthritis (Fraenkel et al., 2021)',
        url: 'https://pubmed.ncbi.nlm.nih.gov/34101376/'
      }
    ]
  },
  'fremanezumab-neurology': {
    id: 'fremanezumab-neurology',
    medicationLabel: 'Fremanezumab-vfrm 225 mg/1.5 mL autoinjector',
    rxnorm: '2058846',
    specialty: 'Neurology',
    minAgeYears: 18,
    acceptedIcd10Prefixes: ['G43'],
    requiredLabs: [],
    stepTherapyClass: 'Oral migraine preventive trial (topiramate, propranolol, or amitriptyline)',
    minTrialWeeks: 8,
    severityRule: 'migraine-frequency',
    sources: [
      {
        label: 'American Headache Society Consensus Statement on CGRP-Targeting Therapies (2024)',
        url: 'https://pubmed.ncbi.nlm.nih.gov/38465624/'
      }
    ]
  }
});

/**
 * Computes or verifies the 10-digit US CMS National Provider Identifier (NPI)
 * using the 45 CFR 162.406 Luhn check-digit formula with the 80840 health prefix.
 * Constant sum of prefix 80840 is 24.
 */
export function computeNpiCheckDigit(nineDigits) {
  if (!/^\d{9}$/.test(String(nineDigits))) {
    throw new Error('NPI base must be exactly 9 numeric digits.');
  }
  let sum = 24;
  for (let i = 0; i < 9; i += 1) {
    let digit = Number(nineDigits[i]);
    if (i % 2 === 0) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
  }
  return String((10 - (sum % 10)) % 10);
}

export function validateNpi(npi) {
  const clean = String(npi || '').trim();
  if (!/^\d{10}$/.test(clean)) {
    return {
      valid: false,
      reason: 'NPI must be a 10-digit numeric identifier.'
    };
  }
  if (!/^[12]/.test(clean)) {
    return {
      valid: false,
      reason: 'US NPI must start with 1 (Type 1 individual) or 2 (Type 2 organization).'
    };
  }
  const expected = computeNpiCheckDigit(clean.slice(0, 9));
  if (clean[9] !== expected) {
    return {
      valid: false,
      reason: `NPI check digit ${clean[9]} failed the CMS 80840 Luhn check (expected ${expected}).`
    };
  }
  return { valid: true, reason: 'Valid 10-digit US NPI.' };
}

// Deterministic clinical calculators, UCUM quantitative unit normalizers, and ANSI X12N 278
// AAA reject-code recovery mappers for prior authorization intake and Da Vinci PAS round-trips.
// Equations cite NKF/ASN 2021 race-free CKD-EPI (Inker et al., NEJM 2021), NGSP-IFCC HbA1c
// master conversion, UCUM molar weights, and X12N 005010X217 Health Care Services Review.

export const UCUM_CONVERSION_FACTORS = Object.freeze({
  CHOLESTEROL_MG_DL_PER_MMOL_L: 38.67,
  GLUCOSE_MG_DL_PER_MMOL_L: 18.0182,
  CREATININE_UMOL_L_PER_MG_DL: 88.42,
  KG_PER_LB_AVOIRDUPOIS: 0.45359237,
  METERS_PER_INCH: 0.0254,
  NGSP_HBA1C_SLOPE: 0.09148,
  NGSP_HBA1C_INTERCEPT: 2.152,
});

function canonicalUnitToken(rawUnit) {
  const raw = String(rawUnit || '').trim();
  const lower = raw.toLowerCase().replace(/\s+/g, '');
  if (lower === 'mg/dl') return 'mg/dL';
  if (lower === 'mmol/l') return 'mmol/L';
  if (lower === 'umol/l' || lower === 'µmol/l' || lower === 'mcmol/l') return 'umol/L';
  if (lower === '%' || lower === 'percent' || lower === '%ngsp') return '%';
  if (lower === 'mmol/mol') return 'mmol/mol';
  if (lower === 'kg' || lower === 'kilogram' || lower === 'kilograms') return 'kg';
  if (lower === 'lb' || lower === 'lbs' || lower === '[lb_av]') return 'lb';
  if (lower === 'cm' || lower === 'centimeter' || lower === 'centimeters') return 'cm';
  if (lower === 'm' || lower === 'meter' || lower === 'meters') return 'm';
  if (lower === 'in' || lower === 'inch' || lower === 'inches' || lower === '[in_i]') return 'in';
  return raw;
}

/**
 * Normalizes laboratory and anthropometric observations across UCUM and US clinic units.
 */
export function normalizeClinicalMeasurement({ analyte, value, unit, targetUnit = null }) {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) {
    return {
      valid: false,
      normalizedValue: null,
      normalizedUnit: null,
      error: 'Observation value must be a positive finite number',
    };
  }

  const key = String(analyte || '').trim().toLowerCase();
  const fromUnit = canonicalUnitToken(unit);

  if (key === 'ldl' || key === 'ldl-c' || key === 'cholesterol' || key === 'total-cholesterol') {
    const dest = targetUnit ? canonicalUnitToken(targetUnit) : 'mg/dL';
    if (fromUnit === dest && (dest === 'mg/dL' || dest === 'mmol/L')) {
      return { valid: true, analyte: key, normalizedValue: num, normalizedUnit: dest };
    }
    if (fromUnit === 'mmol/L' && dest === 'mg/dL') {
      return {
        valid: true,
        analyte: key,
        normalizedValue: num * UCUM_CONVERSION_FACTORS.CHOLESTEROL_MG_DL_PER_MMOL_L,
        normalizedUnit: 'mg/dL',
      };
    }
    if (fromUnit === 'mg/dL' && dest === 'mmol/L') {
      return {
        valid: true,
        analyte: key,
        normalizedValue: num / UCUM_CONVERSION_FACTORS.CHOLESTEROL_MG_DL_PER_MMOL_L,
        normalizedUnit: 'mmol/L',
      };
    }
    return { valid: false, normalizedValue: null, normalizedUnit: null, error: `Unsupported cholesterol unit pair ${fromUnit} to ${dest}` };
  }

  if (key === 'glucose' || key === 'fasting-glucose') {
    const dest = targetUnit ? canonicalUnitToken(targetUnit) : 'mg/dL';
    if (fromUnit === dest && (dest === 'mg/dL' || dest === 'mmol/L')) {
      return { valid: true, analyte: key, normalizedValue: num, normalizedUnit: dest };
    }
    if (fromUnit === 'mmol/L' && dest === 'mg/dL') {
      return {
        valid: true,
        analyte: key,
        normalizedValue: num * UCUM_CONVERSION_FACTORS.GLUCOSE_MG_DL_PER_MMOL_L,
        normalizedUnit: 'mg/dL',
      };
    }
    if (fromUnit === 'mg/dL' && dest === 'mmol/L') {
      return {
        valid: true,
        analyte: key,
        normalizedValue: num / UCUM_CONVERSION_FACTORS.GLUCOSE_MG_DL_PER_MMOL_L,
        normalizedUnit: 'mmol/L',
      };
    }
    return { valid: false, normalizedValue: null, normalizedUnit: null, error: `Unsupported glucose unit pair ${fromUnit} to ${dest}` };
  }

  if (key === 'creatinine' || key === 'serum-creatinine' || key === 'scr') {
    const dest = targetUnit ? canonicalUnitToken(targetUnit) : 'mg/dL';
    if (fromUnit === dest && (dest === 'mg/dL' || dest === 'umol/L')) {
      return { valid: true, analyte: key, normalizedValue: num, normalizedUnit: dest };
    }
    if (fromUnit === 'umol/L' && dest === 'mg/dL') {
      return {
        valid: true,
        analyte: key,
        normalizedValue: num / UCUM_CONVERSION_FACTORS.CREATININE_UMOL_L_PER_MG_DL,
        normalizedUnit: 'mg/dL',
      };
    }
    if (fromUnit === 'mg/dL' && dest === 'umol/L') {
      return {
        valid: true,
        analyte: key,
        normalizedValue: num * UCUM_CONVERSION_FACTORS.CREATININE_UMOL_L_PER_MG_DL,
        normalizedUnit: 'umol/L',
      };
    }
    return { valid: false, normalizedValue: null, normalizedUnit: null, error: `Unsupported creatinine unit pair ${fromUnit} to ${dest}` };
  }

  if (key === 'hba1c' || key === 'a1c') {
    const dest = targetUnit ? canonicalUnitToken(targetUnit) : '%';
    if (fromUnit === dest && (dest === '%' || dest === 'mmol/mol')) {
      return { valid: true, analyte: key, normalizedValue: num, normalizedUnit: dest };
    }
    if (fromUnit === 'mmol/mol' && dest === '%') {
      return {
        valid: true,
        analyte: key,
        normalizedValue:
          UCUM_CONVERSION_FACTORS.NGSP_HBA1C_SLOPE * num + UCUM_CONVERSION_FACTORS.NGSP_HBA1C_INTERCEPT,
        normalizedUnit: '%',
      };
    }
    if (fromUnit === '%' && dest === 'mmol/mol') {
      const ifcc =
        (num - UCUM_CONVERSION_FACTORS.NGSP_HBA1C_INTERCEPT) / UCUM_CONVERSION_FACTORS.NGSP_HBA1C_SLOPE;
      if (ifcc <= 0) {
        return { valid: false, normalizedValue: null, normalizedUnit: null, error: 'HbA1c percentage falls below physiological IFCC conversion domain' };
      }
      return {
        valid: true,
        analyte: key,
        normalizedValue: ifcc,
        normalizedUnit: 'mmol/mol',
      };
    }
    return { valid: false, normalizedValue: null, normalizedUnit: null, error: `Unsupported HbA1c unit pair ${fromUnit} to ${dest}` };
  }

  if (key === 'weight' || key === 'body-weight') {
    const dest = targetUnit ? canonicalUnitToken(targetUnit) : 'kg';
    if (fromUnit === dest && (dest === 'kg' || dest === 'lb')) {
      return { valid: true, analyte: key, normalizedValue: num, normalizedUnit: dest };
    }
    if (fromUnit === 'lb' && dest === 'kg') {
      return {
        valid: true,
        analyte: key,
        normalizedValue: num * UCUM_CONVERSION_FACTORS.KG_PER_LB_AVOIRDUPOIS,
        normalizedUnit: 'kg',
      };
    }
    if (fromUnit === 'kg' && dest === 'lb') {
      return {
        valid: true,
        analyte: key,
        normalizedValue: num / UCUM_CONVERSION_FACTORS.KG_PER_LB_AVOIRDUPOIS,
        normalizedUnit: 'lb',
      };
    }
    return { valid: false, normalizedValue: null, normalizedUnit: null, error: `Unsupported weight unit pair ${fromUnit} to ${dest}` };
  }

  if (key === 'height' || key === 'body-height') {
    const dest = targetUnit ? canonicalUnitToken(targetUnit) : 'm';
    let meters = null;
    if (fromUnit === 'm') meters = num;
    else if (fromUnit === 'cm') meters = num / 100;
    else if (fromUnit === 'in') meters = num * UCUM_CONVERSION_FACTORS.METERS_PER_INCH;
    if (meters == null) {
      return { valid: false, normalizedValue: null, normalizedUnit: null, error: `Unsupported height unit ${fromUnit}` };
    }
    if (dest === 'm') return { valid: true, analyte: key, normalizedValue: meters, normalizedUnit: 'm' };
    if (dest === 'cm') return { valid: true, analyte: key, normalizedValue: meters * 100, normalizedUnit: 'cm' };
    if (dest === 'in') {
      return {
        valid: true,
        analyte: key,
        normalizedValue: meters / UCUM_CONVERSION_FACTORS.METERS_PER_INCH,
        normalizedUnit: 'in',
      };
    }
    return { valid: false, normalizedValue: null, normalizedUnit: null, error: `Unsupported target height unit ${dest}` };
  }

  return { valid: false, normalizedValue: null, normalizedUnit: null, error: `Unsupported clinical analyte ${analyte}` };
}

/**
 * Computes adult BMI (kg/m2) from heterogeneous weight (lb, kg) and height (in, cm, m) inputs.
 */
export function calculateBmiFromObservation({ weightValue, weightUnit = 'kg', heightValue, heightUnit = 'cm' }) {
  const wNorm = normalizeClinicalMeasurement({
    analyte: 'weight',
    value: weightValue,
    unit: weightUnit,
    targetUnit: 'kg',
  });
  if (!wNorm.valid) {
    return { valid: false, bmiKgM2: null, error: wNorm.error };
  }
  const hNorm = normalizeClinicalMeasurement({
    analyte: 'height',
    value: heightValue,
    unit: heightUnit,
    targetUnit: 'm',
  });
  if (!hNorm.valid) {
    return { valid: false, bmiKgM2: null, error: hNorm.error };
  }
  if (hNorm.normalizedValue < 0.5 || hNorm.normalizedValue > 2.6) {
    return { valid: false, bmiKgM2: null, error: 'Normalized height falls outside plausible adult range (0.5 m to 2.6 m)' };
  }

  const bmiKgM2 = wNorm.normalizedValue / (hNorm.normalizedValue * hNorm.normalizedValue);
  return {
    valid: true,
    weightKg: wNorm.normalizedValue,
    heightM: hNorm.normalizedValue,
    bmiKgM2,
    meetsObesityThreshold30: bmiKgM2 >= 30,
    meetsOverweightThreshold27: bmiKgM2 >= 27,
  };
}

function classifyKdigoGfrStage(egfr) {
  if (egfr >= 90) return 'G1';
  if (egfr >= 60) return 'G2';
  if (egfr >= 45) return 'G3a';
  if (egfr >= 30) return 'G3b';
  if (egfr >= 15) return 'G4';
  return 'G5';
}

/**
 * Computes the 2021 NKF/ASN race-free CKD-EPI creatinine eGFR (mL/min/1.73m2)
 * for adults (>=18 years) and derives specialty/cardiometabolic PA renal dose flags.
 */
export function calculateCkdEpi2021Egfr({ serumCreatinine, unit = 'mg/dL', ageYears, sex }) {
  const age = Number(ageYears);
  if (!Number.isFinite(age) || age < 18 || age > 120) {
    return {
      valid: false,
      egfrMlMin173m2: null,
      kdigoStage: null,
      error: '2021 CKD-EPI adult creatinine equation requires age between 18 and 120 years',
    };
  }

  const crNorm = normalizeClinicalMeasurement({
    analyte: 'creatinine',
    value: serumCreatinine,
    unit,
    targetUnit: 'mg/dL',
  });
  if (!crNorm.valid) {
    return {
      valid: false,
      egfrMlMin173m2: null,
      kdigoStage: null,
      error: crNorm.error,
    };
  }

  const sexToken = String(sex || '').trim().toLowerCase();
  const isFemale = sexToken === 'f' || sexToken === 'female';
  const isMale = sexToken === 'm' || sexToken === 'male';
  if (!isFemale && !isMale) {
    return {
      valid: false,
      egfrMlMin173m2: null,
      kdigoStage: null,
      error: '2021 CKD-EPI equation requires biological sex parameter (F/female or M/male) for kappa and alpha selection',
    };
  }

  const kappa = isFemale ? 0.7 : 0.9;
  const alpha = isFemale ? -0.241 : -0.302;
  const sexMultiplier = isFemale ? 1.012 : 1.0;
  const scrMgDl = crNorm.normalizedValue;
  const ratio = scrMgDl / kappa;

  const egfrMlMin173m2 =
    142 *
    Math.pow(Math.min(ratio, 1), alpha) *
    Math.pow(Math.max(ratio, 1), -1.2) *
    Math.pow(0.9938, age) *
    sexMultiplier;

  const kdigoStage = classifyKdigoGfrStage(egfrMlMin173m2);
  const renalFlags = {
    metforminContraindicated: egfrMlMin173m2 < 30,
    metforminInitiationHold: egfrMlMin173m2 >= 30 && egfrMlMin173m2 < 45,
    sglt2iGlycemicEfficacyReduced: egfrMlMin173m2 < 45,
    severeRenalSpecialistReview: egfrMlMin173m2 < 30,
  };

  return {
    valid: true,
    equation: 'CKD-EPI-2021-Creatinine-Race-Free',
    serumCreatinineMgDl: scrMgDl,
    ageYears: age,
    sexNormalized: isFemale ? 'F' : 'M',
    egfrMlMin173m2,
    egfrRounded: Math.round(egfrMlMin173m2 * 10) / 10,
    kdigoStage,
    renalFlags,
  };
}

export const X12_278_AAA_RECOVERY_CATALOG = Object.freeze({
  '15': Object.freeze({
    aaa03Code: '15',
    x12Definition: 'Required Application Data Missing',
    aaa04FollowUpCode: 'C',
    aaa04FollowUpLabel: 'Please Correct and Resubmit',
    ownerRole: 'intake_coordinator',
    autoRetryEligible: false,
    pasClaimResponseOutcome: 'error',
    x12Hcr01Code: 'A3',
    disposition: 'Gateway reject (AAA 15): required PAS Claim, Patient, or Coverage element missing',
    remediationStep: 'Populate the missing mandatory FHIR PAS resource element or resolve broken internal Bundle references before resubmitting',
  }),
  '33': Object.freeze({
    aaa03Code: '33',
    x12Definition: 'Input Errors',
    aaa04FollowUpCode: 'C',
    aaa04FollowUpLabel: 'Please Correct and Resubmit',
    ownerRole: 'fhir_terminology_steward',
    autoRetryEligible: false,
    pasClaimResponseOutcome: 'error',
    x12Hcr01Code: 'A3',
    disposition: 'Gateway reject (AAA 33): malformed field syntax or invalid FHIR profile cardinality',
    remediationStep: 'Validate Bundle schema cardinality, UCUM units, and ISO-8601 date formatting in Gate 3 before resubmitting',
  }),
  '41': Object.freeze({
    aaa03Code: '41',
    x12Definition: 'Authorization/Access Restrictions',
    aaa04FollowUpCode: 'N',
    aaa04FollowUpLabel: 'Resubmission Not Allowed Without Access Provisioning',
    ownerRole: 'clearinghouse_ops',
    autoRetryEligible: false,
    pasClaimResponseOutcome: 'error',
    x12Hcr01Code: 'A3',
    disposition: 'Gateway reject (AAA 41): submitting client lacks trading-partner or SMART-on-FHIR authorization scope',
    remediationStep: 'Verify payer endpoint OAuth client registration, NPI trading-partner enrollment, and PAS scope grants before resending',
  }),
  '42': Object.freeze({
    aaa03Code: '42',
    x12Definition: 'Unable to Respond at Current Time',
    aaa04FollowUpCode: 'P',
    aaa04FollowUpLabel: 'Please Resubmit Original Transaction',
    ownerRole: 'clearinghouse_ops',
    autoRetryEligible: true,
    backoffPolicy: 'exponential_jitter_max_3_attempts',
    pasClaimResponseOutcome: 'queued',
    x12Hcr01Code: 'A4',
    disposition: 'Transient payer gateway unavailability (AAA 42): downstream adjudication timeout',
    remediationStep: 'Queue automatic idempotent PAS retry with exponential backoff while preserving original Claim identifier',
  }),
  '43': Object.freeze({
    aaa03Code: '43',
    x12Definition: 'Invalid/Missing Provider Identification',
    aaa04FollowUpCode: 'C',
    aaa04FollowUpLabel: 'Please Correct and Resubmit',
    ownerRole: 'intake_coordinator',
    autoRetryEligible: false,
    pasClaimResponseOutcome: 'error',
    x12Hcr01Code: 'A3',
    disposition: 'Gateway reject (AAA 43): ordering Practitioner NPI failed CMS 80840 Luhn validation or registry lookup',
    remediationStep: 'Verify the 10-digit ordering Practitioner NPI against NPPES and pass the CMS 80840 Luhn check digit gate',
  }),
  '56': Object.freeze({
    aaa03Code: '56',
    x12Definition: 'Inappropriate Date',
    aaa04FollowUpCode: 'C',
    aaa04FollowUpLabel: 'Please Correct and Resubmit',
    ownerRole: 'intake_coordinator',
    autoRetryEligible: false,
    pasClaimResponseOutcome: 'error',
    x12Hcr01Code: 'A3',
    disposition: 'Gateway reject (AAA 56): requested service date or lab timestamp falls outside active coverage window',
    remediationStep: 'Reconcile requested service start date and LOINC effectiveDateTime against active Coverage period bounds',
  }),
  '57': Object.freeze({
    aaa03Code: '57',
    x12Definition: 'Invalid/Missing Date(s) of Service',
    aaa04FollowUpCode: 'C',
    aaa04FollowUpLabel: 'Please Correct and Resubmit',
    ownerRole: 'intake_coordinator',
    autoRetryEligible: false,
    pasClaimResponseOutcome: 'error',
    x12Hcr01Code: 'A3',
    disposition: 'Gateway reject (AAA 57): Claim item servicedDate or servicedPeriod is absent or invalid',
    remediationStep: 'Attach explicit Claim.item.servicedDate or servicedPeriod and confirm OBX-14 collection dates before resubmitting',
  }),
  '62': Object.freeze({
    aaa03Code: '62',
    x12Definition: 'Invalid/Missing Drug or Diagnosis Code',
    aaa04FollowUpCode: 'C',
    aaa04FollowUpLabel: 'Please Correct and Resubmit',
    ownerRole: 'fhir_terminology_steward',
    autoRetryEligible: false,
    pasClaimResponseOutcome: 'error',
    x12Hcr01Code: 'A3',
    disposition: 'Gateway reject (AAA 62): uncoded or retired RxNorm, CPT, or ICD-10-CM code URI',
    remediationStep: 'Bind MedicationRequest and Condition codings to active canonical RxNorm and ICD-10-CM URIs before resubmitting',
  }),
  '72': Object.freeze({
    aaa03Code: '72',
    x12Definition: 'Invalid/Missing Subscriber/Insured ID',
    aaa04FollowUpCode: 'C',
    aaa04FollowUpLabel: 'Please Correct and Resubmit',
    ownerRole: 'member_eligibility_specialist',
    autoRetryEligible: false,
    pasClaimResponseOutcome: 'error',
    x12Hcr01Code: 'A3',
    disposition: 'Gateway reject (AAA 72): Coverage.subscriberId did not match active payer eligibility',
    remediationStep: 'Run X12 270/271 eligibility verification to confirm active subscriber ID and pharmacy/medical benefit segment',
  }),
  '73': Object.freeze({
    aaa03Code: '73',
    x12Definition: 'Invalid/Missing Subscriber/Insured Name',
    aaa04FollowUpCode: 'C',
    aaa04FollowUpLabel: 'Please Correct and Resubmit',
    ownerRole: 'member_eligibility_specialist',
    autoRetryEligible: false,
    pasClaimResponseOutcome: 'error',
    x12Hcr01Code: 'A3',
    disposition: 'Gateway reject (AAA 73): subscriber or patient name spelling conflicts with payer enrollment record',
    remediationStep: 'Reconcile Patient.name and relationship-to-subscriber fields against the verified 271 eligibility response',
  }),
  '79': Object.freeze({
    aaa03Code: '79',
    x12Definition: 'Invalid Participant Identification',
    aaa04FollowUpCode: 'C',
    aaa04FollowUpLabel: 'Please Correct and Resubmit',
    ownerRole: 'fhir_terminology_steward',
    autoRetryEligible: false,
    pasClaimResponseOutcome: 'error',
    x12Hcr01Code: 'A3',
    disposition: 'Gateway reject (AAA 79): payer Organization or facility routing identifier unrecognized',
    remediationStep: 'Verify target payer Organization identifier, NAIC/plan routing ID, and rendering facility NPI mapping',
  }),
});

/**
 * Maps an ANSI X12N 278 AAA03 reject reason code to a deterministic Da Vinci PAS
 * ClaimResponse disposition and clinician/steward remediation workflow.
 */
export function mapX12AaaRejectToRecovery(aaa03Code) {
  const normalized = String(aaa03Code || '').trim().padStart(2, '0');
  const entry = X12_278_AAA_RECOVERY_CATALOG[normalized];
  if (entry) {
    return {
      recognized: true,
      ...entry,
    };
  }
  return {
    recognized: false,
    aaa03Code: normalized || 'UNKNOWN',
    x12Definition: 'Unmapped X12 278 AAA Reject Reason',
    aaa04FollowUpCode: 'C',
    aaa04FollowUpLabel: 'Manual Intake Review Required',
    ownerRole: 'intake_coordinator',
    autoRetryEligible: false,
    pasClaimResponseOutcome: 'error',
    x12Hcr01Code: 'A3',
    disposition: `Gateway reject (AAA ${normalized || 'UNKNOWN'}): unmapped reject code routed to manual triage`,
    remediationStep: 'Hold automatic resubmission and route raw X12 278 AAA segment to intake coordinator for payer companion-guide review',
  };
}

/**
 * Summarizes a multi-segment X12 278 AAA reject list into a prioritized recovery plan.
 */
export function summarizeAaaRecoveryPlan(aaa03Codes = []) {
  const mapped = aaa03Codes.map((c) => mapX12AaaRejectToRecovery(c));
  const hasHardError = mapped.some((m) => !m.autoRetryEligible);
  const canAutoRetryAll = mapped.length > 0 && !hasHardError;

  return {
    rejectCount: mapped.length,
    canAutoRetryAll,
    pasClaimResponseOutcome: canAutoRetryAll ? 'queued' : 'error',
    x12Hcr01Code: canAutoRetryAll ? 'A4' : 'A3',
    items: mapped,
  };
}

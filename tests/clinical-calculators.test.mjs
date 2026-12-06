import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  UCUM_CONVERSION_FACTORS,
  calculateCkdEpi2021Egfr,
  normalizeClinicalMeasurement,
  calculateBmiFromObservation,
  X12_278_AAA_RECOVERY_CATALOG,
  mapX12AaaRejectToRecovery,
  summarizeAaaRecoveryPlan,
} from '../src/engine/index.js';

describe('2021 CKD-EPI race-free creatinine eGFR calculator and renal PA dose gating', () => {
  it('computes exact NKF/ASN 2021 race-free eGFR on the female low-creatinine branch (Scr <= 0.7)', () => {
    const scr = 0.56;
    const expected = 142 * Math.pow(scr / 0.7, -0.241) * Math.pow(0.9938, 42) * 1.012;
    const res = calculateCkdEpi2021Egfr({ serumCreatinine: scr, unit: 'mg/dL', ageYears: 42, sex: 'F' });
    assert.equal(res.valid, true);
    assert.ok(Math.abs(res.egfrMlMin173m2 - expected) < 1e-9);
    assert.equal(res.kdigoStage, 'G1');
  });

  it('computes exact NKF/ASN 2021 race-free eGFR on the female high-creatinine branch (Scr > 0.7)', () => {
    const scr = 1.4;
    const expected = 142 * Math.pow(scr / 0.7, -1.2) * Math.pow(0.9938, 64) * 1.012;
    const res = calculateCkdEpi2021Egfr({ serumCreatinine: scr, unit: 'mg/dL', ageYears: 64, sex: 'female' });
    assert.equal(res.valid, true);
    assert.ok(Math.abs(res.egfrMlMin173m2 - expected) < 1e-9);
    assert.equal(res.kdigoStage, 'G3b');
  });

  it('computes exact NKF/ASN 2021 race-free eGFR on the male low-creatinine branch (Scr <= 0.9)', () => {
    const scr = 0.72;
    const expected = 142 * Math.pow(scr / 0.9, -0.302) * Math.pow(0.9938, 50);
    const res = calculateCkdEpi2021Egfr({ serumCreatinine: scr, unit: 'mg/dL', ageYears: 50, sex: 'M' });
    assert.equal(res.valid, true);
    assert.ok(Math.abs(res.egfrMlMin173m2 - expected) < 1e-9);
    assert.equal(res.kdigoStage, 'G1');
  });

  it('computes exact NKF/ASN 2021 race-free eGFR on the male high-creatinine branch (Scr > 0.9)', () => {
    const scr = 1.8;
    const expected = 142 * Math.pow(scr / 0.9, -1.2) * Math.pow(0.9938, 68);
    const res = calculateCkdEpi2021Egfr({ serumCreatinine: scr, unit: 'mg/dL', ageYears: 68, sex: 'male' });
    assert.equal(res.valid, true);
    assert.ok(Math.abs(res.egfrMlMin173m2 - expected) < 1e-9);
    assert.equal(res.kdigoStage, 'G3b');
    assert.equal(res.renalFlags.metforminInitiationHold, true);
    assert.equal(res.renalFlags.metforminContraindicated, false);
  });

  it('normalizes micromolar creatinine (umol/L) identically to mg/dL and flags G4/G5 contraindications', () => {
    const fromMgDl = calculateCkdEpi2021Egfr({ serumCreatinine: 3.0, unit: 'mg/dL', ageYears: 72, sex: 'F' });
    const fromUmol = calculateCkdEpi2021Egfr({
      serumCreatinine: 3.0 * UCUM_CONVERSION_FACTORS.CREATININE_UMOL_L_PER_MG_DL,
      unit: 'umol/L',
      ageYears: 72,
      sex: 'F',
    });
    assert.ok(Math.abs(fromMgDl.egfrMlMin173m2 - fromUmol.egfrMlMin173m2) < 1e-9);
    assert.equal(fromUmol.kdigoStage, 'G4');
    assert.equal(fromUmol.renalFlags.metforminContraindicated, true);
    assert.equal(fromUmol.renalFlags.severeRenalSpecialistReview, true);

    const g5 = calculateCkdEpi2021Egfr({ serumCreatinine: 5.8, unit: 'mg/dL', ageYears: 70, sex: 'M' });
    assert.equal(g5.kdigoStage, 'G5');
    assert.equal(g5.renalFlags.metforminContraindicated, true);
  });

  it('classifies KDIGO G2 and G3a boundaries accurately for SGLT2i and metformin PA checks', () => {
    const g2 = calculateCkdEpi2021Egfr({ serumCreatinine: 1.05, unit: 'mg/dL', ageYears: 62, sex: 'M' });
    assert.equal(g2.kdigoStage, 'G2');
    assert.equal(g2.renalFlags.sglt2iGlycemicEfficacyReduced, false);

    const g3a = calculateCkdEpi2021Egfr({ serumCreatinine: 1.45, unit: 'mg/dL', ageYears: 62, sex: 'M' });
    assert.equal(g3a.kdigoStage, 'G3a');
    assert.equal(g3a.renalFlags.metforminInitiationHold, false);
    assert.equal(g3a.renalFlags.sglt2iGlycemicEfficacyReduced, false);
  });

  it('rejects pediatric (<18y), non-positive creatinine, and missing sex inputs safely without NaN', () => {
    assert.equal(calculateCkdEpi2021Egfr({ serumCreatinine: 0.8, ageYears: 15, sex: 'M' }).valid, false);
    assert.equal(calculateCkdEpi2021Egfr({ serumCreatinine: -1, ageYears: 45, sex: 'F' }).valid, false);
    assert.equal(calculateCkdEpi2021Egfr({ serumCreatinine: 1.0, ageYears: 45, sex: 'unknown' }).valid, false);
  });
});

describe('UCUM quantitative lab and anthropometric unit normalizer', () => {
  it('converts LDL-C and total cholesterol between mmol/L and mg/dL (factor 38.67) with exact round-trip parity', () => {
    const toMg = normalizeClinicalMeasurement({ analyte: 'ldl', value: 3.827256, unit: 'mmol/L', targetUnit: 'mg/dL' });
    assert.equal(toMg.valid, true);
    assert.ok(Math.abs(toMg.normalizedValue - 148.0) < 1e-3);
    const back = normalizeClinicalMeasurement({ analyte: 'ldl', value: toMg.normalizedValue, unit: 'mg/dL', targetUnit: 'mmol/L' });
    assert.ok(Math.abs(back.normalizedValue - 3.827256) < 1e-9);
  });

  it('converts fasting and random glucose between mmol/L and mg/dL (factor 18.0182)', () => {
    const toMg = normalizeClinicalMeasurement({ analyte: 'glucose', value: 7.0, unit: 'mmol/L', targetUnit: 'mg/dL' });
    assert.equal(toMg.valid, true);
    assert.ok(Math.abs(toMg.normalizedValue - 126.1274) < 1e-4);
    const toMmol = normalizeClinicalMeasurement({ analyte: 'glucose', value: 180.182, unit: 'mg/dL', targetUnit: 'mmol/L' });
    assert.ok(Math.abs(toMmol.normalizedValue - 10.0) < 1e-9);
  });

  it('converts HbA1c between IFCC mmol/mol and NGSP % via NGSP = 0.09148 * IFCC + 2.152', () => {
    const ngsp = normalizeClinicalMeasurement({ analyte: 'hba1c', value: 53, unit: 'mmol/mol', targetUnit: '%' });
    assert.equal(ngsp.valid, true);
    assert.ok(Math.abs(ngsp.normalizedValue - 7.00044) < 1e-5);
    const ifcc = normalizeClinicalMeasurement({ analyte: 'hba1c', value: ngsp.normalizedValue, unit: '%', targetUnit: 'mmol/mol' });
    assert.ok(Math.abs(ifcc.normalizedValue - 53) < 1e-9);
  });

  it('converts body weight between avoirdupois pounds (lb / [lb_av]) and kilograms (kg)', () => {
    const kg = normalizeClinicalMeasurement({ analyte: 'weight', value: 220, unit: '[lb_av]', targetUnit: 'kg' });
    assert.equal(kg.valid, true);
    assert.ok(Math.abs(kg.normalizedValue - 99.7903214) < 1e-6);
    const lb = normalizeClinicalMeasurement({ analyte: 'weight', value: kg.normalizedValue, unit: 'kg', targetUnit: 'lb' });
    assert.ok(Math.abs(lb.normalizedValue - 220) < 1e-9);
  });

  it('computes identical adult BMI (kg/m2) across lb + in, kg + cm, and kg + m clinic feeds', () => {
    const fromImperial = calculateBmiFromObservation({ weightValue: 220, weightUnit: 'lb', heightValue: 70, heightUnit: 'in' });
    const fromCm = calculateBmiFromObservation({ weightValue: 99.7903214, weightUnit: 'kg', heightValue: 177.8, heightUnit: 'cm' });
    const fromMeters = calculateBmiFromObservation({ weightValue: 99.7903214, weightUnit: 'kg', heightValue: 1.778, heightUnit: 'm' });

    assert.ok(Math.abs(fromImperial.bmiKgM2 - fromCm.bmiKgM2) < 1e-6);
    assert.ok(Math.abs(fromCm.bmiKgM2 - fromMeters.bmiKgM2) < 1e-9);
    assert.equal(fromImperial.meetsObesityThreshold30, true);
    assert.equal(fromImperial.meetsOverweightThreshold27, true);
  });

  it('rejects implausible heights, non-positive lab values, and unsupported unit pairs cleanly', () => {
    assert.equal(calculateBmiFromObservation({ weightValue: 80, weightUnit: 'kg', heightValue: 12, heightUnit: 'cm' }).valid, false);
    assert.equal(normalizeClinicalMeasurement({ analyte: 'ldl', value: -5, unit: 'mg/dL' }).valid, false);
    assert.equal(normalizeClinicalMeasurement({ analyte: 'ldl', value: 120, unit: 'kg', targetUnit: 'mg/dL' }).valid, false);
  });
});

describe('ANSI X12N 278 AAA reject-code and Da Vinci PAS recovery mapper', () => {
  const requiredCodes = ['15', '33', '41', '42', '56', '57', '72', '73', '79'];

  for (const code of requiredCodes) {
    it(`maps X12 278 AAA03=${code} to structured PAS ClaimResponse disposition and semicolon-free recovery guidance`, () => {
      assert.ok(X12_278_AAA_RECOVERY_CATALOG[code]);
      const mapped = mapX12AaaRejectToRecovery(code);
      assert.equal(mapped.recognized, true);
      assert.equal(mapped.aaa03Code, code);
      assert.ok(mapped.remediationStep.length > 15);
      assert.equal(mapped.remediationStep.includes(';'), false);
      assert.equal(mapped.disposition.includes(';'), false);
      assert.equal(/\u2014/.test(mapped.remediationStep), false);
      assert.equal(/\u2014/.test(mapped.disposition), false);
    });
  }

  it('marks only transient payer timeout AAA03=42 as auto-retry eligible and blocks silent retries when mixed with hard errors', () => {
    const onlyTransient = summarizeAaaRecoveryPlan(['42']);
    assert.equal(onlyTransient.canAutoRetryAll, true);
    assert.equal(onlyTransient.pasClaimResponseOutcome, 'queued');
    assert.equal(onlyTransient.x12Hcr01Code, 'A4');

    const mixedWithHardError = summarizeAaaRecoveryPlan(['42', '72']);
    assert.equal(mixedWithHardError.canAutoRetryAll, false);
    assert.equal(mixedWithHardError.pasClaimResponseOutcome, 'error');
    assert.equal(mixedWithHardError.x12Hcr01Code, 'A3');
  });

  it('routes unrecognized AAA03 reject codes to fail-closed manual coordinator triage', () => {
    const unknown = mapX12AaaRejectToRecovery('98');
    assert.equal(unknown.recognized, false);
    assert.equal(unknown.autoRetryEligible, false);
    assert.equal(unknown.pasClaimResponseOutcome, 'error');
    assert.equal(unknown.x12Hcr01Code, 'A3');
  });
});

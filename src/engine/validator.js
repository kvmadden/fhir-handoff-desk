// Deterministic pre-submission clinical and interoperability validator for FHIR R4 referral and PA bundles.
// Separates schema/wire defects, administrative packet blockers, and clinical criteria.
// Implements standing clinical evidence rules:
// - Missing middle pages hold the packet without undoing already-found clinical criteria.
// - Low OCR confidence (<85% or >=15% unread lines) blocks negative "does_not_meet" findings until a clearer copy arrives.
// - "does_not_meet", "uncertain", and "clinician_confirm" stay distinct.
// - Methotrexate stopped for pregnancy planning or partner pregnancy planning counts as a documented contraindication.
// - Plaque psoriasis on hands, feet, scalp, face, or genitals with BSA <3% routes to clinician confirmation.

import { CODE_SYSTEMS, LOINC_CATALOG, THERAPY_PROTOCOLS, validateNpi } from './terminology.js';
import { getPlanProfile } from './plans.js';
import { evaluateBundleProvenance } from './provenance.js';

function daysBetween(earlierIso, laterIso) {
  const d1 = Date.parse(`${earlierIso}T00:00:00Z`);
  const d2 = Date.parse(`${laterIso}T00:00:00Z`);
  if (Number.isNaN(d1) || Number.isNaN(d2)) return null;
  return Math.round((d2 - d1) / (1000 * 60 * 60 * 24));
}

function calculateExactAgeYears(birthIso, refIso) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(birthIso || ''))) return null;
  const [by, bm, bd] = birthIso.split('-').map(Number);
  const [ry, rm, rd] = refIso.split('-').map(Number);
  let age = ry - by;
  if (rm < bm || (rm === bm && rd < bd)) age -= 1;
  return age;
}

function extractApproxAgeYears(birthIso, ageNote, refIso) {
  if (/^\d{4}$/.test(String(birthIso || ''))) {
    const ry = Number(refIso.slice(0, 4));
    return ry - Number(birthIso);
  }
  const match = String(ageNote || '').match(/(\d{2})\s*(?:yo|y\/o|years?\s*old)/i);
  if (match) return Number(match[1]);
  return null;
}

function extractStructuredMetadataFromBundle(bundle, externalMeta = {}) {
  const qr = (bundle.entry || [])
    .map((e) => e.resource)
    .find((r) => r && r.resourceType === 'QuestionnaireResponse');

  const fallback = {
    priorTherapies: [],
    severity: {},
    packet: {
      pagesReceived: [1],
      pagesExpected: 1,
      ocrConfidence: 99,
      unreadLinePct: 0,
      signature: 'signed',
      ageNote: '',
      protocolId: ''
    }
  };

  if (externalMeta.structuredNotes) {
    return externalMeta.structuredNotes;
  }
  if (!qr || !Array.isArray(qr.item)) return fallback;

  for (const item of qr.item) {
    const val = item.answer?.[0]?.valueString;
    if (!val) continue;
    try {
      const parsed = JSON.parse(val);
      if (item.linkId.startsWith('step-therapy-')) fallback.priorTherapies.push(parsed);
      else if (item.linkId === 'disease-severity') fallback.severity = parsed;
      else if (item.linkId === 'packet-integrity') fallback.packet = { ...fallback.packet, ...parsed };
    } catch {
      // Ignore non-JSON free text answers
    }
  }
  return fallback;
}

function detectProtocol(bundle, structuredNotes, explicitProtocolId) {
  if (explicitProtocolId && THERAPY_PROTOCOLS[explicitProtocolId]) {
    return THERAPY_PROTOCOLS[explicitProtocolId];
  }
  if (structuredNotes.packet?.protocolId && THERAPY_PROTOCOLS[structuredNotes.packet.protocolId]) {
    return THERAPY_PROTOCOLS[structuredNotes.packet.protocolId];
  }
  const medReq = (bundle.entry || [])
    .map((e) => e.resource)
    .find((r) => r && r.resourceType === 'MedicationRequest');
  const rxCode = medReq?.medicationCodeableConcept?.coding?.[0]?.code;
  if (rxCode) {
    const match = Object.values(THERAPY_PROTOCOLS).find((p) => p.rxnorm === rxCode);
    if (match) return match;
  }
  return THERAPY_PROTOCOLS['risankizumab-psoriasis'];
}

function collectInternalReferences(obj, refs = []) {
  if (!obj || typeof obj !== 'object') return refs;
  if (typeof obj.reference === 'string' && obj.reference.includes('/')) {
    refs.push(obj.reference);
  }
  for (const val of Object.values(obj)) {
    if (val && typeof val === 'object') collectInternalReferences(val, refs);
  }
  return refs;
}

export function validateHandoffBundle(bundle, options = {}) {
  const plan = getPlanProfile(options.planId || options.metadata?.extractedPlanHint || 'meridian-strict');
  const referenceDate = options.referenceDate || options.metadata?.referenceDate || '2026-12-05';
  const provenanceMap = options.metadata?.provenanceMap || {};
  const structuredNotes = extractStructuredMetadataFromBundle(bundle, options.metadata);
  const protocol = detectProtocol(bundle, structuredNotes, options.protocolId);

  const schemaChecks = [];
  const adminChecks = [];
  const clinicalChecks = [];

  if (!bundle || bundle.resourceType !== 'Bundle' || !Array.isArray(bundle.entry)) {
    return {
      overallStatus: 'hold_interface_error',
      readyForPas: false,
      plan,
      protocol,
      referenceDate,
      schemaChecks: [
        {
          id: 'bundle-root',
          label: 'FHIR R4 Bundle structure',
          status: 'fail',
          detail: 'Input is not a valid FHIR R4 Bundle resource with an entry array.',
          sourceTrace: 'Bundle'
        }
      ],
      adminChecks: [],
      clinicalChecks: [],
      provenanceChecks: [],
      provenanceRecords: [],
      packetFlags: [],
      taskLifecycle: { currentStatus: 'rejected', steps: [] },
      counts: {
        schemaPass: 0,
        schemaTotal: 1,
        adminPass: 0,
        adminTotal: 0,
        clinicalMeets: 0,
        clinicalTotal: 0,
        provenanceVerified: 0,
        provenanceTotal: 0
      },
      oneNextMove: {
        code: 'FIX_INTERFACE_PAYLOAD',
        owner: 'EHR interface engineering',
        headline: 'Repair malformed FHIR R4 Bundle root before intake review',
        whyItUnblocks: 'Intake rules cannot inspect resources until the Bundle container parses cleanly.',
        draftMessage: 'Hold electronic submission. The outbound message did not produce a valid FHIR R4 Bundle container.'
      }
    };
  }

  const resources = bundle.entry.map((e) => e.resource).filter(Boolean);
  const resourceIndex = new Set(resources.map((r) => `${r.resourceType}/${r.id}`));
  const byType = (type) => resources.filter((r) => r.resourceType === type);

  // 1. SCHEMA & WIRE INVARIANTS
  const allRefs = collectInternalReferences(resources);
  const brokenRefs = Array.from(
    new Set(allRefs.filter((ref) => !ref.startsWith('http') && !ref.startsWith('urn:') && !resourceIndex.has(ref)))
  );
  schemaChecks.push({
    id: 'bundle-references',
    label: 'Internal FHIR resource reference integrity',
    status: brokenRefs.length === 0 ? 'pass' : 'fail',
    detail:
      brokenRefs.length === 0
        ? `All ${allRefs.length} internal resource references resolve inside the Bundle.`
        : `Unresolved internal reference target: ${brokenRefs.join(', ')}.`,
    sourceTrace: brokenRefs.length === 0 ? 'Bundle.entry[*]' : brokenRefs[0]
  });

  const practitioners = byType('Practitioner');
  const primaryPrac = practitioners[0];
  const npiIdentifier = primaryPrac?.identifier?.find((id) => id.system === CODE_SYSTEMS.NPI)?.value || '';
  const npiResult = validateNpi(npiIdentifier);
  schemaChecks.push({
    id: 'practitioner-npi',
    label: 'Ordering clinician US NPI (CMS 80840 Luhn check)',
    status: npiResult.valid ? 'pass' : 'fail',
    detail: npiResult.valid
      ? `NPI ${npiIdentifier} passed 10-digit Luhn verification.`
      : `${npiResult.reason}`,
    sourceTrace: provenanceMap[`Practitioner/${primaryPrac?.id}`] || 'Practitioner.identifier'
  });

  const medRequests = byType('MedicationRequest');
  const serviceRequests = byType('ServiceRequest');
  if (medRequests.length > 0) {
    const coding = medRequests[0].medicationCodeableConcept?.coding?.[0];
    const hasRxNorm = Boolean(coding?.code && coding?.system === CODE_SYSTEMS.RXNORM);
    schemaChecks.push({
      id: 'medication-rxnorm',
      label: 'MedicationRequest RxNorm coding',
      status: hasRxNorm ? 'pass' : 'fail',
      detail: hasRxNorm
        ? `RxNorm code ${coding.code} (${coding.display}) carries canonical URI.`
        : 'MedicationRequest lacks a coded RxNorm concept URI and would fail automated payer routing.',
      sourceTrace: provenanceMap[`MedicationRequest/${medRequests[0].id}`] || 'MedicationRequest.medicationCodeableConcept'
    });
  }

  const conditions = byType('Condition');
  const primaryCondCoding = conditions[0]?.code?.coding?.[0];
  const hasIcd10 = Boolean(primaryCondCoding?.code && primaryCondCoding?.system === CODE_SYSTEMS.ICD10CM);
  schemaChecks.push({
    id: 'condition-icd10',
    label: 'Condition ICD-10-CM diagnosis coding',
    status: hasIcd10 ? 'pass' : 'fail',
    detail: hasIcd10
      ? `ICD-10-CM ${primaryCondCoding.code} (${primaryCondCoding.display}) verified.`
      : 'Primary diagnosis lacks a canonical ICD-10-CM code and system URI.',
    sourceTrace: provenanceMap[`Condition/${conditions[0]?.id}`] || 'Condition.code'
  });

  const tasks = byType('Task');
  const handoffTask = tasks[0];
  const taskHasFocusAndFor = Boolean(handoffTask?.focus?.reference && handoffTask?.for?.reference);
  schemaChecks.push({
    id: 'task-closed-loop',
    label: 'Closed-loop Task focus and patient linkage',
    status: taskHasFocusAndFor ? 'pass' : 'fail',
    detail: taskHasFocusAndFor
      ? `Task/${handoffTask.id} links patient ${handoffTask.for.reference} to order ${handoffTask.focus.reference}.`
      : 'Closed-loop referral Task is missing focus or patient reference.',
    sourceTrace: provenanceMap[`Task/${handoffTask?.id}`] || 'Task'
  });

  // 2. PACKET INTEGRITY & ADMINISTRATIVE CHECKS (strictly separated from clinical criteria)
  const packet = structuredNotes.packet || {};
  const expectedPages = Number(packet.pagesExpected || 1);
  const receivedPages = Array.isArray(packet.pagesReceived) ? packet.pagesReceived : [1];
  const missingPages = [];
  for (let p = 1; p <= expectedPages; p += 1) {
    if (!receivedPages.includes(p)) missingPages.push(p);
  }
  const ocrConfidence = Number(packet.ocrConfidence ?? 99);
  const unreadLinePct = Number(packet.unreadLinePct ?? 0);
  const lowOcrBlocksNegatives = ocrConfidence < 85 || unreadLinePct >= 15;

  const packetFlags = [];
  if (missingPages.length > 0) {
    packetFlags.push({
      code: 'MISSING_PACKET_PAGES',
      label: `Incomplete fax packet: page ${missingPages.join(', ')} of ${expectedPages} missing`,
      detail: `Received pages ${receivedPages.join(', ')} of ${expectedPages}. Confirmed clinical findings stay confirmed, and the packet holds until page ${missingPages.join(', ')} arrives.`
    });
  }
  if (lowOcrBlocksNegatives) {
    packetFlags.push({
      code: 'LOW_OCR_CONFIDENCE',
      label: `Blurry intake scan (OCR ${ocrConfidence}%, ${unreadLinePct}% lines unread)`,
      detail: 'Low scan legibility blocks every "does not meet" conclusion on unfound items until a legible copy arrives.'
    });
  }

  adminChecks.push({
    id: 'packet-pages',
    label: 'Packet page continuity',
    status: missingPages.length === 0 ? 'pass' : 'admin_gap',
    detail:
      missingPages.length === 0
        ? `Complete packet received (${receivedPages.length} of ${expectedPages} pages).`
        : `Missing page ${missingPages.join(', ')} of ${expectedPages} (received ${receivedPages.join(', ')}). Found answers stay found while intake requests the missing page.`,
    sourceTrace: packet.sourceTrace || 'Packet header'
  });

  adminChecks.push({
    id: 'packet-ocr',
    label: 'Document scan legibility (OCR threshold 85%)',
    status: !lowOcrBlocksNegatives ? 'pass' : 'admin_gap',
    detail: !lowOcrBlocksNegatives
      ? `OCR confidence ${ocrConfidence}% with ${unreadLinePct}% unread lines clears legibility threshold.`
      : `OCR confidence ${ocrConfidence}% (${unreadLinePct}% unread lines) is below threshold. Missing clinical items are held as illegible rather than marked absent.`,
    sourceTrace: packet.sourceTrace || 'Document OCR telemetry'
  });

  const coverages = byType('Coverage');
  const primaryCov = coverages[0];
  const hasSubscriberId = Boolean(primaryCov?.subscriberId && String(primaryCov.subscriberId).trim().length >= 4);
  adminChecks.push({
    id: 'coverage-subscriber',
    label: 'Active Coverage and member subscriber ID',
    status: !plan.requireSubscriberId || hasSubscriberId ? 'pass' : 'admin_gap',
    detail: hasSubscriberId
      ? `Subscriber ID ${primaryCov.subscriberId} verified on active Coverage.`
      : 'Subscriber member ID is missing on Coverage (IN1-36). Flagged as an administrative gap, not a clinical denial.',
    sourceTrace: provenanceMap[`Coverage/${primaryCov?.id}`] || 'Coverage.subscriberId'
  });

  const isSigned = String(packet.signature || 'signed').toLowerCase() === 'signed';
  adminChecks.push({
    id: 'prescriber-signature',
    label: `Prescriber order attestation (${plan.requirePrescriberSignature ? 'required by plan' : 'waived on electronic order'})`,
    status: !plan.requirePrescriberSignature || isSigned ? 'pass' : 'admin_gap',
    detail: isSigned
      ? 'Prescriber signature attestation present.'
      : !plan.requirePrescriberSignature
        ? 'Unsigned fax note accepted because plan waives separate signature on electronic orders.'
        : 'Prescriber signature is missing. Routed as an administrative completion item apart from clinical review.',
    sourceTrace: packet.sourceTrace || 'ORC / attestation block'
  });

  // 3. CLINICAL CRITERIA & GUIDELINE ENGINE
  const maybeBlockNegative = (negativeStatus, missingDetail, trace) => {
    if (lowOcrBlocksNegatives) {
      return {
        status: 'uncertain',
        blockedByOcr: true,
        detail: `${missingDetail} Blocked from "does not meet" because packet OCR is ${ocrConfidence}% (${unreadLinePct}% unread lines). Request a clearer copy first.`,
        sourceTrace: trace
      };
    }
    return {
      status: negativeStatus,
      blockedByOcr: false,
      detail: missingDetail,
      sourceTrace: trace
    };
  };

  // 3a. Covered Indication (ICD-10-CM match)
  const matchingCond = conditions.find((c) => {
    const code = c.code?.coding?.[0]?.code || '';
    return protocol.acceptedIcd10Prefixes.some((prefix) => code.startsWith(prefix));
  });
  if (matchingCond) {
    const c = matchingCond.code.coding[0];
    clinicalChecks.push({
      id: 'clinical-indication',
      label: `Covered diagnosis for ${protocol.specialty.toLowerCase()} protocol`,
      status: 'meets',
      detail: `Documented ${c.code} (${c.display}) aligns with ${protocol.medicationLabel}.`,
      sourceTrace: provenanceMap[`Condition/${matchingCond.id}`] || 'Condition.code'
    });
  } else {
    const res = maybeBlockNegative(
      'does_not_meet',
      `No diagnosis matching ICD-10-CM ${protocol.acceptedIcd10Prefixes.join(' or ')} found for ${protocol.medicationLabel}.`,
      'Condition.code'
    );
    clinicalChecks.push({
      id: 'clinical-indication',
      label: `Covered diagnosis for ${protocol.specialty.toLowerCase()} protocol`,
      ...res
    });
  }

  // 3b. Age Verification (Exact DOB vs Plan Opt-In Approximate Age)
  const patient = byType('Patient')[0];
  const birthDate = patient?.birthDate || options.metadata?.birthMeta?.raw || '';
  const exactAge = calculateExactAgeYears(patient?.birthDate, referenceDate);
  if (exactAge !== null) {
    clinicalChecks.push({
      id: 'clinical-age',
      label: `Minimum age threshold (${protocol.minAgeYears}+ years)`,
      status: exactAge >= protocol.minAgeYears ? 'meets' : 'does_not_meet',
      detail:
        exactAge >= protocol.minAgeYears
          ? `Exact DOB ${patient.birthDate} confirms age ${exactAge} years (threshold ${protocol.minAgeYears}+).`
          : `Exact DOB ${patient.birthDate} gives age ${exactAge} years, below minimum age ${protocol.minAgeYears}.`,
      sourceTrace: provenanceMap[`Patient/${patient?.id}`] || 'Patient.birthDate'
    });
  } else {
    const approxAge = extractApproxAgeYears(birthDate, packet.ageNote, referenceDate);
    if (approxAge !== null) {
      if (
        plan.ageVerificationMode === 'allow_approx_clearing_cutoff_by_2y' &&
        approxAge >= protocol.minAgeYears + 2
      ) {
        clinicalChecks.push({
          id: 'clinical-age',
          label: `Minimum age threshold (${protocol.minAgeYears}+ years)`,
          status: 'meets',
          detail: `Approximate age ${approxAge} clears the ${protocol.minAgeYears}+ cutoff by at least 2 years, permitted by ${plan.name}.`,
          sourceTrace: packet.sourceTrace || provenanceMap[`Patient/${patient?.id}`] || 'PID-7 / NTE'
        });
      } else {
        clinicalChecks.push({
          id: 'clinical-age',
          label: `Minimum age threshold (${protocol.minAgeYears}+ years)`,
          status: 'uncertain',
          detail: `Document provides only approximate age (${approxAge} years) without full YYYY-MM-DD birth date. ${plan.name} requires an exact date of birth.`,
          sourceTrace: packet.sourceTrace || provenanceMap[`Patient/${patient?.id}`] || 'PID-7 / NTE'
        });
      }
    } else {
      const res = maybeBlockNegative(
        'uncertain',
        'Date of birth is missing from Patient resource and intake notes.',
        'Patient.birthDate'
      );
      clinicalChecks.push({
        id: 'clinical-age',
        label: `Minimum age threshold (${protocol.minAgeYears}+ years)`,
        ...res
      });
    }
  }

  // 3c. Disease Severity & High-Impact Site Rule
  const sev = structuredNotes.severity || {};
  const observations = byType('Observation');
  if (protocol.severityRule === 'psoriasis-bsa-or-high-impact-site') {
    const bsaObs = observations.find((o) => o.code?.coding?.[0]?.code === '59460-6');
    const bsaVal = bsaObs?.valueQuantity?.value ?? sev.bsaPercent;
    const highImpactSites = (sev.highImpactSites || []).filter((s) =>
      ['hands', 'feet', 'scalp', 'face', 'genitals'].includes(s.toLowerCase())
    );
    if (bsaVal !== null && bsaVal !== undefined && bsaVal >= 10) {
      clinicalChecks.push({
        id: 'clinical-severity',
        label: 'Plaque psoriasis disease severity (AAD-NPF guideline)',
        status: options.clinicianConfirmed ? 'meets' : 'clinician_confirm',
        detail: options.clinicianConfirmed
          ? `Documented BSA ${bsaVal}% meets AAD-NPF moderate-to-severe threshold (10% or higher). Confirmed by reviewing clinician.`
          : `Documented BSA ${bsaVal}% meets AAD-NPF moderate-to-severe threshold (10% or higher). Presenting to reviewing clinician to confirm.`,
        sourceTrace: bsaObs ? provenanceMap[`Observation/${bsaObs.id}`] : sev.sourceTrace || 'Clinical note'
      });
    } else if (highImpactSites.length > 0) {
      clinicalChecks.push({
        id: 'clinical-severity',
        label: 'Plaque psoriasis disease severity (AAD-NPF high-impact site rule)',
        status: options.clinicianConfirmed ? 'meets' : 'clinician_confirm',
        detail: options.clinicianConfirmed
          ? `BSA is ${bsaVal ?? 'under 3'}%, with involvement of ${highImpactSites.join(' and ')}. High-impact site severity confirmed by reviewing clinician.`
          : `BSA is ${bsaVal ?? 'under 3'}%, with involvement of ${highImpactSites.join(' and ')}. AAD-NPF guidelines classify hands, feet, scalp, face, or genital disease as moderate-to-severe candidates even under 3% BSA. Clinician confirms.`,
        sourceTrace: sev.sourceTrace || 'Clinical note'
      });
    } else {
      const res = maybeBlockNegative(
        'does_not_meet',
        `BSA ${bsaVal ?? 'unspecified'}% is under 10% with no documented high-impact site involvement.`,
        sev.sourceTrace || 'Clinical note'
      );
      clinicalChecks.push({
        id: 'clinical-severity',
        label: 'Plaque psoriasis disease severity (AAD-NPF guideline)',
        ...res
      });
    }
  } else if (protocol.severityRule === 'bmi-threshold') {
    const bmiObs = observations.find((o) => o.code?.coding?.[0]?.code === '39156-5');
    const bmiVal = bmiObs?.valueQuantity?.value ?? null;
    if (bmiVal !== null && bmiVal >= 30) {
      clinicalChecks.push({
        id: 'clinical-severity',
        label: 'Baseline BMI threshold (FDA Wegovy label)',
        status: 'meets',
        detail: `Baseline BMI ${bmiVal} kg/m2 meets FDA label criteria (30 kg/m2 or higher, or 27 kg/m2 with weight-related comorbidity).`,
        sourceTrace: provenanceMap[`Observation/${bmiObs.id}`] || 'Observation(39156-5)'
      });
    } else {
      const res = maybeBlockNegative(
        'does_not_meet',
        'No baseline BMI Observation meeting threshold was found.',
        'Observation(39156-5)'
      );
      clinicalChecks.push({
        id: 'clinical-severity',
        label: 'Baseline BMI threshold (FDA Wegovy label)',
        ...res
      });
    }
  } else if (protocol.severityRule === 'migraine-frequency') {
    const days = sev.migraineDaysPerMonth;
    if (days !== null && days >= 8) {
      clinicalChecks.push({
        id: 'clinical-severity',
        label: 'Monthly headache day frequency (AHS consensus)',
        status: 'meets',
        detail: `${days} monthly migraine days documented (meets 8+ days threshold).`,
        sourceTrace: sev.sourceTrace || 'Clinical note'
      });
    } else {
      const res = maybeBlockNegative(
        'uncertain',
        'Monthly migraine headache day count is not documented.',
        sev.sourceTrace || 'Clinical note'
      );
      clinicalChecks.push({
        id: 'clinical-severity',
        label: 'Monthly headache day frequency (AHS consensus)',
        ...res
      });
    }
  } else {
    const level = String(sev.level || '').toLowerCase();
    if (level.includes('moderate') || level.includes('severe') || level.includes('active')) {
      clinicalChecks.push({
        id: 'clinical-severity',
        label: 'Documented moderate-to-severe disease activity',
        status: 'meets',
        detail: `Active disease severity documented (${sev.level.replace(/_/g, ' ')}).`,
        sourceTrace: sev.sourceTrace || 'Clinical note'
      });
    } else {
      const res = maybeBlockNegative(
        'uncertain',
        'Baseline disease severity grading was not found in structured notes.',
        'Clinical note'
      );
      clinicalChecks.push({
        id: 'clinical-severity',
        label: 'Documented moderate-to-severe disease activity',
        ...res
      });
    }
  }

  // 3d. Step Therapy & Contraindication Rule
  const trials = structuredNotes.priorTherapies || [];
  if (trials.length === 0) {
    const res = maybeBlockNegative(
      'does_not_meet',
      `No prior trial or contraindication documented for ${protocol.stepTherapyClass}.`,
      'QuestionnaireResponse / NTE'
    );
    clinicalChecks.push({
      id: 'clinical-step-therapy',
      label: `Step therapy or contraindication (${protocol.stepTherapyClass})`,
      ...res
    });
  } else {
    const primaryTrial = trials[0];
    const reasonNorm = String(primaryTrial.reason || '').toLowerCase();
    if (
      primaryTrial.status === 'contraindicated' &&
      (reasonNorm.includes('pregnancy_planning') || reasonNorm.includes('partner_pregnancy_planning'))
    ) {
      const isPartner = reasonNorm.includes('partner');
      clinicalChecks.push({
        id: 'clinical-step-therapy',
        label: `Step therapy contraindication (${primaryTrial.agent})`,
        status: 'meets',
        detail: isPartner
          ? `${primaryTrial.agent} stopped because a reproductive partner is planning pregnancy. Accepted as a valid contraindication citing FDA methotrexate labeling and AAD-NPF psoriasis guidelines (note: ACR guidance differs on male partner washout).`
          : `${primaryTrial.agent} contraindicated due to active pregnancy planning per FDA methotrexate labeling and AAD-NPF guidelines.`,
        sourceTrace: primaryTrial.sourceTrace || 'QuestionnaireResponse'
      });
    } else if (primaryTrial.status === 'contraindicated') {
      clinicalChecks.push({
        id: 'clinical-step-therapy',
        label: `Step therapy contraindication (${primaryTrial.agent})`,
        status: 'meets',
        detail: `Documented clinical contraindication to ${primaryTrial.agent} (${primaryTrial.reason.replace(/_/g, ' ')}).`,
        sourceTrace: primaryTrial.sourceTrace || 'QuestionnaireResponse'
      });
    } else {
      const hasExactDates = Boolean(primaryTrial.start && primaryTrial.stop);
      const durationWeeks = primaryTrial.durationWeeks ?? (hasExactDates ? Math.floor((daysBetween(primaryTrial.start, primaryTrial.stop) || 0) / 7) : null);
      const meetsDuration = durationWeeks !== null && durationWeeks >= protocol.minTrialWeeks;

      if (meetsDuration && (hasExactDates || plan.trialEvidenceMode === 'duration_sufficient')) {
        clinicalChecks.push({
          id: 'clinical-step-therapy',
          label: `Step therapy trial (${primaryTrial.agent}, ${protocol.minTrialWeeks}+ weeks)`,
          status: 'meets',
          detail: hasExactDates
            ? `${primaryTrial.agent} trial from ${primaryTrial.start} to ${primaryTrial.stop} (${durationWeeks} weeks) meets ${protocol.minTrialWeeks}-week requirement.`
            : `${primaryTrial.agent} stated duration of ${durationWeeks} weeks meets ${protocol.minTrialWeeks}-week requirement (${plan.name} accepts stated duration without calendar dates).`,
          sourceTrace: primaryTrial.sourceTrace || 'QuestionnaireResponse'
        });
      } else if (meetsDuration && !hasExactDates && plan.trialEvidenceMode === 'dates_required') {
        clinicalChecks.push({
          id: 'clinical-step-therapy',
          label: `Step therapy trial (${primaryTrial.agent}, ${protocol.minTrialWeeks}+ weeks)`,
          status: 'uncertain',
          detail: `Note states ${durationWeeks} weeks on ${primaryTrial.agent}, but omits calendar start and stop dates required by ${plan.name}.`,
          sourceTrace: primaryTrial.sourceTrace || 'QuestionnaireResponse'
        });
      } else {
        clinicalChecks.push({
          id: 'clinical-step-therapy',
          label: `Step therapy trial (${primaryTrial.agent}, ${protocol.minTrialWeeks}+ weeks)`,
          status: 'does_not_meet',
          detail: `Documented ${primaryTrial.agent} duration (${durationWeeks ?? 0} weeks) is shorter than the ${protocol.minTrialWeeks}-week minimum without intolerance or contraindication.`,
          sourceTrace: primaryTrial.sourceTrace || 'QuestionnaireResponse'
        });
      }
    }
  }

  // 3e. Required LOINC Lab Recency Checks
  for (const loincCode of protocol.requiredLabs) {
    const labMeta = LOINC_CATALOG[loincCode] || { shortLabel: `LOINC ${loincCode}` };
    const maxDays = plan.labRecencyDays[loincCode] || 180;
    const obs = observations.find((o) => o.code?.coding?.[0]?.code === loincCode);

    if (!obs) {
      const res = maybeBlockNegative(
        'does_not_meet',
        `Missing required ${labMeta.shortLabel} (LOINC ${loincCode}) within ${maxDays}-day plan window.`,
        `Observation(${loincCode})`
      );
      clinicalChecks.push({
        id: `lab-${loincCode}`,
        label: `${labMeta.shortLabel} (LOINC ${loincCode}, ${maxDays}-day window)`,
        recency: { elapsedDays: null, maxDays },
        ...res
      });
    } else {
      const elapsedDays = obs.effectiveDateTime ? daysBetween(obs.effectiveDateTime, referenceDate) : null;
      const valText =
        obs.valueQuantity !== undefined
          ? `${obs.valueQuantity.value} ${obs.valueQuantity.unit || ''}`.trim()
          : obs.valueString || 'recorded';

      if (elapsedDays === null) {
        clinicalChecks.push({
          id: `lab-${loincCode}`,
          label: `${labMeta.shortLabel} (LOINC ${loincCode}, ${maxDays}-day window)`,
          status: 'uncertain',
          recency: { elapsedDays: null, maxDays },
          detail: `${labMeta.shortLabel} result (${valText}) has no collection date (OBX-14) to verify the ${maxDays}-day window.`,
          sourceTrace: provenanceMap[`Observation/${obs.id}`] || `Observation/${obs.id}`
        });
      } else if (elapsedDays <= maxDays && elapsedDays >= 0) {
        clinicalChecks.push({
          id: `lab-${loincCode}`,
          label: `${labMeta.shortLabel} (LOINC ${loincCode}, ${maxDays}-day window)`,
          status: 'meets',
          recency: { elapsedDays, maxDays },
          detail: `${valText} collected ${obs.effectiveDateTime} (${elapsedDays} days ago, within ${maxDays}-day limit).`,
          sourceTrace: provenanceMap[`Observation/${obs.id}`] || `Observation/${obs.id}`
        });
      } else {
        clinicalChecks.push({
          id: `lab-${loincCode}`,
          label: `${labMeta.shortLabel} (LOINC ${loincCode}, ${maxDays}-day window)`,
          status: 'does_not_meet',
          recency: { elapsedDays, maxDays },
          detail: `${valText} collected ${obs.effectiveDateTime} is ${elapsedDays} days old, exceeding ${plan.name}'s ${maxDays}-day recency limit by ${elapsedDays - maxDays} days.`,
          sourceTrace: provenanceMap[`Observation/${obs.id}`] || `Observation/${obs.id}`
        });
      }
    }
  }

  // 3f. HL7 FHIR R4 Provenance & Definition-Steward Gating
  const provenanceEval = evaluateBundleProvenance(bundle, {
    referenceDate,
    plan,
    protocol
  });
  const provenanceChecks = provenanceEval.provenanceChecks;

  // 4. COMPUTE OVERALL STATUS, CLOSED-LOOP TASK LIFECYCLE, AND SINGLE NEXT MOVE (CR-09)
  const failingSchema = schemaChecks.filter((c) => c.status === 'fail');
  const failingAdmin = adminChecks.filter((c) => c.status === 'admin_gap');
  const doesNotMeetClinical = clinicalChecks.filter((c) => c.status === 'does_not_meet');
  const uncertainClinical = clinicalChecks.filter((c) => c.status === 'uncertain');
  const confirmClinical = clinicalChecks.filter((c) => c.status === 'clinician_confirm');
  const failingProvenance = provenanceEval.blockingChecks;

  const patientName = patient?.name?.[0]
    ? `${patient.name[0].given?.[0] || ''} ${patient.name[0].family || ''}`.trim()
    : 'the patient';

  let overallStatus = 'ready_to_submit';
  let readyForPas = false;
  let oneNextMove = null;
  let taskStatus = 'accepted';

  if (failingSchema.length > 0) {
    overallStatus = 'hold_interface_error';
    taskStatus = 'on-hold';
    const first = failingSchema[0];
    oneNextMove = {
      code: 'FIX_FHIR_INTERFACE_ERROR',
      owner: 'Interface and EHR order queue',
      headline: `Fix ${failingSchema.length} interoperability defect${failingSchema.length > 1 ? 's' : ''} before submission (${first.label})`,
      whyItUnblocks: 'Clearinghouses reject malformed NPIs, uncoded drugs, and dangling FHIR references before clinical review ever starts.',
      draftMessage: `Intake hold for ${patientName} (${protocol.medicationLabel}): please correct ${failingSchema.map((f) => f.label.toLowerCase()).join(' and ')} in the EHR order export and resend.`
    };
  } else if (lowOcrBlocksNegatives) {
    overallStatus = 'hold_illegible_scan';
    taskStatus = 'on-hold';
    oneNextMove = {
      code: 'REQUEST_CLEAR_SCAN',
      owner: 'Specialty intake coordinator',
      headline: `Request a legible copy of blurry fax pages (OCR ${ocrConfidence}%)`,
      whyItUnblocks: 'Already-found diagnosis and lab values stay locked in, while unfound items cannot be treated as absent until a readable scan arrives.',
      draftMessage: `Request to referring clinic for ${patientName}: fax scan legibility was ${ocrConfidence}% (${unreadLinePct}% unread lines). Confirmed clinical findings are saved. Please resend a clear copy or direct EHR export so remaining safety checks can run.`
    };
  } else if (missingPages.length > 0) {
    overallStatus = 'hold_incomplete_packet';
    taskStatus = 'on-hold';
    oneNextMove = {
      code: 'REQUEST_MISSING_PAGES',
      owner: 'Specialty intake coordinator',
      headline: `Request missing fax page ${missingPages.join(', ')} of ${expectedPages} while keeping confirmed findings`,
      whyItUnblocks: `Confirmed clinical findings stay preserved${confirmClinical.length > 0 ? ' and queued for clinician sign-off' : ''}, so supplying page ${missingPages.join(', ')} completes the packet without re-reviewing pages ${receivedPages.join(', ')}.`,
      draftMessage: `Request to referring clinic for ${patientName} (${protocol.medicationLabel}): we received pages ${receivedPages.join(', ')} of ${expectedPages} and saved all confirmed clinical criteria. Please send page ${missingPages.join(', ')} to release prior authorization submission.`
    };
  } else if (doesNotMeetClinical.length > 0) {
    overallStatus = 'action_clinical_gap';
    taskStatus = 'on-hold';
    const first = doesNotMeetClinical[0];
    const adminSuffix =
      failingAdmin.length > 0
        ? ` Also collect ${failingAdmin.map((a) => a.label.toLowerCase()).join(' and ')} on the same outreach so the clinic is only contacted once.`
        : '';
    oneNextMove = {
      code: 'RESOLVE_CLINICAL_CRITERIA_GAP',
      owner: 'Referring clinic and pharmacist',
      headline: `Request updated clinical evidence: ${first.label}`,
      whyItUnblocks: `${first.detail}${adminSuffix}`,
      draftMessage: `Clinical intake request for ${patientName} (${protocol.medicationLabel}): before submitting to ${plan.name}, we need ${doesNotMeetClinical.map((c) => c.label).join(' and ')}.${failingAdmin.length > 0 ? ` Please also include ${failingAdmin.map((a) => a.label.toLowerCase()).join(' and ')} in the same reply.` : ''}`
    };
  } else if (uncertainClinical.length > 0) {
    overallStatus = 'action_clarify_evidence';
    taskStatus = 'on-hold';
    const first = uncertainClinical[0];
    oneNextMove = {
      code: 'CLARIFY_UNCERTAIN_EVIDENCE',
      owner: 'Specialty intake coordinator',
      headline: `Clarify missing specificity required by ${plan.name}: ${first.label}`,
      whyItUnblocks: first.detail,
      draftMessage: `Documentation clarification for ${patientName} (${protocol.medicationLabel}): ${plan.name} requires specific detail on ${uncertainClinical.map((c) => c.label.toLowerCase()).join(' and ')}. Please send exact dates so we can submit the prior authorization.`
    };
  } else if (failingAdmin.length > 0) {
    overallStatus = 'hold_admin_gap';
    taskStatus = 'on-hold';
    oneNextMove = {
      code: 'COMPLETE_ADMIN_ITEM',
      owner: 'Specialty intake coordinator',
      headline: `Complete administrative item: ${failingAdmin[0].label}`,
      whyItUnblocks: 'Every clinical criterion already passes. Completing this administrative field unlocks immediate Da Vinci PAS submission.',
      draftMessage: `Administrative completion for ${patientName} (${protocol.medicationLabel}): clinical criteria are complete. Please provide ${failingAdmin.map((a) => a.label.toLowerCase()).join(' and ')} to release the electronic prior authorization.`
    };
  } else if (failingProvenance.length > 0) {
    overallStatus = 'hold_provenance_review';
    readyForPas = false;
    taskStatus = 'on-hold';
    oneNextMove = {
      code: 'RESOLVE_PROVENANCE_AND_STEWARD_GATE',
      owner: 'Clinical reviewer and definition steward',
      headline: `Route to human review: ${failingProvenance.length} provenance or steward definition gate${failingProvenance.length > 1 ? 's' : ''} blocked automation`,
      whyItUnblocks: failingProvenance[0].detail,
      draftMessage: `Human review required for ${patientName} (${protocol.medicationLabel}): automated PAS submission paused because ${failingProvenance.map((p) => p.label.toLowerCase()).join(', ')} failed provenance freshness, human confirmation, or canonical steward version checks. Attest verified source evidence before release.`
    };
  } else if (confirmClinical.length > 0) {
    overallStatus = 'clinician_confirmation';
    readyForPas = true;
    taskStatus = 'received';
    oneNextMove = {
      code: 'CLINICIAN_SIGN_OFF',
      owner: 'Reviewing pharmacist or clinician',
      headline: `Confirm guideline severity finding (${confirmClinical[0].label}) and transmit PAS bundle`,
      whyItUnblocks: confirmClinical[0].detail,
      draftMessage: `Ready for clinician sign-off on ${patientName} (${protocol.medicationLabel}): packet, safety labs, and step-therapy contraindication are complete. Confirm guideline severity to transmit the Da Vinci PAS Claim bundle to ${plan.name}.`
    };
  } else {
    overallStatus = 'ready_to_submit';
    readyForPas = true;
    taskStatus = 'accepted';
    oneNextMove = {
      code: 'TRANSMIT_DAVINCI_PAS',
      owner: 'Automated PAS gateway',
      headline: `Transmit Da Vinci PAS preauthorization bundle to ${plan.name}`,
      whyItUnblocks: 'All FHIR R4 references, administrative checks, LOINC recency windows, and clinical criteria pass with zero gaps.',
      draftMessage: `Submission ready for ${patientName} (${protocol.medicationLabel}): pre-submission checks passed for ${plan.name}. Da Vinci PAS Claim bundle assembled with supporting LOINC observations and DTR QuestionnaireResponse.`
    };
  }

  const taskLifecycle = {
    currentStatus: taskStatus,
    steps: [
      { step: 'requested', label: 'EHR order received', state: 'done' },
      {
        step: 'received',
        label: 'FHIR R4 normalized',
        state: failingSchema.length > 0 ? 'blocked' : 'done'
      },
      {
        step: taskStatus === 'on-hold' ? 'on-hold' : 'accepted',
        label: taskStatus === 'on-hold' ? 'Held for pre-submission fix' : readyForPas && overallStatus === 'clinician_confirmation' ? 'Clinician confirm' : 'Cleared for PAS gateway',
        state: taskStatus === 'on-hold' ? 'blocked' : overallStatus === 'clinician_confirmation' ? 'active' : 'done'
      },
      {
        step: 'completed',
        label: 'Payer PAS Claim sent',
        state: overallStatus === 'ready_to_submit' ? 'active' : 'pending'
      }
    ]
  };

  return {
    overallStatus,
    readyForPas,
    plan,
    protocol,
    referenceDate,
    schemaChecks,
    adminChecks,
    clinicalChecks,
    provenanceChecks,
    provenanceRecords: provenanceEval.provenanceRecords,
    packetFlags,
    taskLifecycle,
    oneNextMove,
    counts: {
      schemaPass: schemaChecks.filter((c) => c.status === 'pass').length,
      schemaTotal: schemaChecks.length,
      adminPass: adminChecks.filter((c) => c.status === 'pass').length,
      adminTotal: adminChecks.length,
      clinicalMeets: clinicalChecks.filter((c) => c.status === 'meets' || c.status === 'clinician_confirm').length,
      clinicalTotal: clinicalChecks.length,
      provenanceVerified: provenanceEval.counts.verified,
      provenanceTotal: provenanceEval.counts.total
    }
  };
}

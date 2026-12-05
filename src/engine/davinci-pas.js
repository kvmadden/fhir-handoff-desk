// Assembles an HL7 Da Vinci Prior Authorization Support (PAS) Request Bundle (Claim use="preauthorization")
// and executes the deterministic CMS-0057-F Prior Authorization API end-to-end round-trip:
// 1. CRD (order-select CDS Hooks coverage card + CMS-0057-F 72h/7d SLA window)
// 2. DTR (QuestionnaireResponse prefill + provenance & clinical gap check)
// 3. PAS (Claim use="preauthorization" Request Bundle with linked Provenance)
// 4. Payer ClaimResponse (complete / pended / error + X12 278 HCR01 disposition, auth number, or CommunicationRequest)

import { CODE_SYSTEMS, PROFILES } from './terminology.js';
import { addDaysIso } from './provenance.js';

function deterministicAuthNumber(plan, intakeBundleId, patientId) {
  const prefix = String(plan?.id || 'mer').slice(0, 3).toUpperCase();
  const digitsSource = `${intakeBundleId || ''}${patientId || ''}`.replace(/\D/g, '');
  const digits = (digitsSource || '401').padStart(3, '0').slice(-3);
  const check = ((Number(digits) * 7 + 13) % 89) + 10;
  return `PA-${prefix}-2026-${digits}${check}`;
}

function selectPwkAttachmentType(validationResult) {
  const status = validationResult.overallStatus;
  if (status === 'hold_incomplete_packet' || status === 'hold_admin_gap') {
    return {
      code: 'B4',
      label: 'Referral Form or Administrative Attestation'
    };
  }
  if (status === 'hold_illegible_scan') {
    return {
      code: 'LA',
      label: 'Readable Laboratory and Diagnostic Scan'
    };
  }
  if (status === 'hold_provenance_review' || status === 'clinician_confirmation') {
    return {
      code: 'OZ',
      label: 'Support Data for Verification (Human Provenance or Clinician Sign-Off)'
    };
  }
  const hasLabGap = (validationResult.clinicalChecks || []).some(
    (c) => c.id.startsWith('lab-') && (c.status === 'does_not_meet' || c.status === 'uncertain')
  );
  if (hasLabGap) {
    return {
      code: 'LA',
      label: 'Laboratory Results Within Plan Recency Window'
    };
  }
  return {
    code: 'DG',
    label: 'Diagnostic and Prior Therapy Clinical Documentation'
  };
}

function mapAaaRejectCodes(failingSchema) {
  const codes = [];
  for (const check of failingSchema) {
    if (check.id === 'practitioner-npi') {
      codes.push({
        code: '43',
        checkId: check.id,
        label: 'Invalid or Missing Provider Identification (CMS 80840 NPI Luhn failure)',
        detail: check.detail
      });
    } else if (check.id === 'medication-rxnorm' || check.id === 'condition-icd10') {
      codes.push({
        code: '62',
        checkId: check.id,
        label: 'Invalid or Missing Drug or Diagnosis Code URI',
        detail: check.detail
      });
    } else {
      codes.push({
        code: '15',
        checkId: check.id,
        label: 'Required Application Data Missing or Unresolved FHIR Reference',
        detail: check.detail
      });
    }
  }
  return codes;
}

export function buildDaVinciPasBundle(intakeBundle, validationResult) {
  const resources = (intakeBundle?.entry || []).map((e) => e?.resource).filter(Boolean);
  const findFirst = (type) => resources.find((r) => r.resourceType === type);
  const findAll = (type) => resources.filter((r) => r.resourceType === type);

  const patient = findFirst('Patient');
  const coverage = findFirst('Coverage');
  const practitioner = findFirst('Practitioner');
  const payerOrg = findFirst('Organization') || {
    resourceType: 'Organization',
    id: 'org-payer-default',
    name: validationResult.plan.payerOrgName
  };
  const medReq = findFirst('MedicationRequest');
  const srvReq = findFirst('ServiceRequest');
  const conditions = findAll('Condition');
  const observations = findAll('Observation');
  const provenances = findAll('Provenance');
  const qr = findFirst('QuestionnaireResponse');

  const supportingInfo = [];
  let seq = 1;

  if (qr) {
    supportingInfo.push({
      sequence: seq,
      category: {
        coding: [
          {
            system: CODE_SYSTEMS.PAS_SUPPORTING_INFO,
            code: 'patientEvent',
            display: 'Da Vinci DTR Pre-populated QuestionnaireResponse'
          }
        ]
      },
      valueReference: { reference: `QuestionnaireResponse/${qr.id}` }
    });
    seq += 1;
  }

  for (const obs of observations) {
    supportingInfo.push({
      sequence: seq,
      category: {
        coding: [
          {
            system: CODE_SYSTEMS.PAS_SUPPORTING_INFO,
            code: 'additionalInformation',
            display: 'Supporting LOINC clinical observation'
          }
        ]
      },
      valueReference: { reference: `Observation/${obs.id}` }
    });
    seq += 1;
  }

  const orderCoding =
    medReq?.medicationCodeableConcept?.coding?.[0] ||
    srvReq?.code?.coding?.[0] || {
      system: CODE_SYSTEMS.CPT,
      code: '99204',
      display: 'Specialty referral service'
    };

  const isStat =
    medReq?.priority === 'stat' ||
    srvReq?.priority === 'stat' ||
    medReq?.priority === 'asap' ||
    srvReq?.priority === 'asap';

  const claimResource = {
    resourceType: 'Claim',
    id: 'pas-claim-1',
    meta: {
      profile: [PROFILES.PAS_CLAIM]
    },
    identifier: [
      {
        system: 'urn:ietf:rfc:3986',
        value: `urn:uuid:pas-${intakeBundle?.id || 'request'}`
      }
    ],
    status: 'active',
    type: {
      coding: [
        {
          system: CODE_SYSTEMS.PAS_CLAIM_TYPE,
          code: medReq ? 'pharmacy' : 'professional',
          display: medReq ? 'Pharmacy' : 'Professional'
        }
      ]
    },
    use: 'preauthorization',
    patient: patient ? { reference: `Patient/${patient.id}` } : undefined,
    created: validationResult.referenceDate,
    insurer: { reference: `Organization/${payerOrg.id}`, display: payerOrg.name },
    provider: practitioner ? { reference: `Practitioner/${practitioner.id}` } : undefined,
    priority: {
      coding: [
        {
          system: 'http://terminology.hl7.org/CodeSystem/processpriority',
          code: isStat ? 'stat' : 'normal'
        }
      ]
    },
    insurance: coverage
      ? [
          {
            sequence: 1,
            focal: true,
            coverage: { reference: `Coverage/${coverage.id}` }
          }
        ]
      : [],
    diagnosis: conditions.map((cond, idx) => ({
      sequence: idx + 1,
      diagnosisReference: { reference: `Condition/${cond.id}` }
    })),
    supportingInfo,
    item: [
      {
        sequence: 1,
        productOrService: {
          coding: [orderCoding]
        },
        servicedDate: validationResult.referenceDate,
        ...(conditions.length > 0 ? { diagnosisSequence: [1] } : {}),
        ...(supportingInfo.length > 0
          ? { informationSequence: supportingInfo.map((s) => s.sequence) }
          : {})
      }
    ]
  };

  // Claim must be the first entry in a Da Vinci PAS Request Bundle, with linked Provenance resources carried alongside
  const orderedResources = [
    claimResource,
    patient,
    coverage,
    practitioner,
    payerOrg,
    ...(medReq ? [medReq] : []),
    ...(srvReq ? [srvReq] : []),
    ...conditions,
    ...(qr ? [qr] : []),
    ...observations,
    ...provenances
  ].filter(Boolean);

  const pasBundle = {
    resourceType: 'Bundle',
    id: `davinci-pas-${intakeBundle?.id || '1'}`,
    meta: {
      profile: [PROFILES.PAS_REQUEST_BUNDLE]
    },
    identifier: {
      system: 'urn:ietf:rfc:3986',
      value: `urn:uuid:bundle-pas-${intakeBundle?.id || '1'}`
    },
    type: 'collection',
    timestamp: `${validationResult.referenceDate}T10:00:00Z`,
    entry: orderedResources.map((res) => ({
      fullUrl: `urn:uuid:${res.resourceType.toLowerCase()}-${res.id}`,
      resource: res
    }))
  };

  const closedLoopTask = {
    resourceType: 'Task',
    id: 'task-handoff-1',
    status: validationResult.taskLifecycle.currentStatus,
    statusReason: {
      text: validationResult.oneNextMove.headline
    },
    intent: 'order',
    code: {
      coding: [
        {
          system: CODE_SYSTEMS.TASK_CODE,
          code: 'fulfill',
          display: 'Closed-loop specialty referral and prior authorization handoff'
        }
      ]
    },
    focus: {
      reference: medReq ? `MedicationRequest/${medReq.id}` : srvReq ? `ServiceRequest/${srvReq.id}` : 'Claim/pas-claim-1'
    },
    for: patient ? { reference: `Patient/${patient.id}` } : undefined,
    authoredOn: validationResult.referenceDate,
    lastModified: `${validationResult.referenceDate}T10:00:00Z`,
    requester: practitioner ? { reference: `Practitioner/${practitioner.id}` } : undefined,
    owner: { display: validationResult.oneNextMove.owner },
    output: validationResult.readyForPas
      ? [
          {
            type: { text: 'Da Vinci PAS Request Bundle' },
            valueReference: { reference: `Bundle/${pasBundle.id}` }
          }
        ]
      : []
  };

  return {
    pasBundle,
    closedLoopTask
  };
}

export function buildCms0057RoundTrip(intakeBundle, validationResult, prebuiltPas = null) {
  const { pasBundle, closedLoopTask } = prebuiltPas || buildDaVinciPasBundle(intakeBundle, validationResult);
  const resources = (intakeBundle?.entry || []).map((e) => e?.resource).filter(Boolean);
  const findFirst = (type) => resources.find((r) => r.resourceType === type);
  const findAll = (type) => resources.filter((r) => r.resourceType === type);

  const patient = findFirst('Patient');
  const coverage = findFirst('Coverage');
  const practitioner = findFirst('Practitioner');
  const payerOrg = findFirst('Organization') || {
    resourceType: 'Organization',
    id: 'org-payer-default',
    name: validationResult.plan.payerOrgName
  };
  const medReq = findFirst('MedicationRequest');
  const srvReq = findFirst('ServiceRequest');
  const qr = findFirst('QuestionnaireResponse');
  const provenances = findAll('Provenance');
  const claimResource = pasBundle.entry[0]?.resource;

  const failingSchema = (validationResult.schemaChecks || []).filter((c) => c.status === 'fail');
  const failingAdmin = (validationResult.adminChecks || []).filter((c) => c.status === 'admin_gap');
  const failingProv = (validationResult.provenanceChecks || []).filter((c) => c.blocksAutomation);
  const clinicalChecks = validationResult.clinicalChecks || [];

  const isExpedited =
    medReq?.priority === 'stat' ||
    srvReq?.priority === 'stat' ||
    medReq?.priority === 'asap' ||
    srvReq?.priority === 'asap';

  const sla = {
    rule: 'CMS-0057-F (2026-2028 Prior Authorization API)',
    category: isExpedited ? 'expedited' : 'standard',
    maxHours: isExpedited ? 72 : 168,
    maxDaysLabel: isExpedited ? '72 hours (expedited)' : '7 calendar days (standard)',
    decisionDeadlineDate: addDaysIso(validationResult.referenceDate, isExpedited ? 3 : 7) || validationResult.referenceDate
  };

  const primaryOrderRef = medReq
    ? `MedicationRequest/${medReq.id}`
    : srvReq
      ? `ServiceRequest/${srvReq.id}`
      : 'ServiceRequest/sr-missing';

  const questionnaireCanonical = `http://hl7.org/fhir/us/davinci-dtr/Questionnaire/${validationResult.protocol.id}|2026.2`;

  // Stage 1: Da Vinci CRD (order-select coverage discovery card)
  const wireError = failingSchema.length > 0;
  const crd = {
    hook: 'order-select',
    stageState: wireError ? 'blocked' : 'done',
    request: {
      hook: 'order-select',
      hookInstance: `urn:uuid:crd-${intakeBundle?.id || '1'}`,
      context: {
        userId: practitioner ? `Practitioner/${practitioner.id}` : 'Practitioner/unknown',
        patientId: patient ? `Patient/${patient.id}` : 'Patient/unknown',
        selections: [primaryOrderRef]
      }
    },
    card: {
      summary: wireError
        ? `CRD order-select blocked: ${failingSchema[0].label}`
        : `Prior authorization required: ${validationResult.protocol.medicationLabel}`,
      indicator: wireError ? 'critical' : 'warning',
      detail: wireError
        ? `Payer CRD hook rejected order context due to ${failingSchema.length} wire defect${failingSchema.length > 1 ? 's' : ''}.`
        : `${validationResult.plan.name} requires prior authorization and DTR clinical documentation under ${sla.maxDaysLabel}.`,
      source: {
        label: validationResult.plan.payerOrgName,
        topic: 'HL7 Da Vinci CRD order-select'
      },
      coverageInformation: {
        coverageReference: coverage ? `Coverage/${coverage.id}` : null,
        paRequired: true,
        docNeeded: 'clinical',
        questionnaireCanonical,
        cms0057Sla: sla
      },
      links: [
        {
          label: 'Launch Da Vinci DTR Questionnaire',
          type: 'smart',
          url: 'https://payer.example.org/fhir/dtr/launch'
        }
      ]
    }
  };

  // Stage 2: Da Vinci DTR (QuestionnaireResponse prefill + gap check)
  const provByDomain = {};
  for (const p of validationResult.provenanceChecks || []) {
    provByDomain[p.domain] = p;
  }

  const mapCheckDomain = (checkId) => {
    if (checkId === 'clinical-indication') return 'clinical-indication';
    if (checkId === 'clinical-severity') return 'disease-severity';
    if (checkId === 'clinical-step-therapy') return 'step-therapy';
    if (checkId.startsWith('lab-')) return 'safety-labs';
    return 'clinical-indication';
  };

  const dtrItems = clinicalChecks.map((check) => {
    const dom = mapCheckDomain(check.id);
    const prov = provByDomain[dom];
    const provBlocked = Boolean(prov && prov.blocksAutomation);
    let itemStatus = 'gap';
    if (check.status === 'meets' && !provBlocked) {
      itemStatus = 'prefilled';
    } else if (check.status === 'clinician_confirm' && !provBlocked) {
      itemStatus = 'needs_attestation';
    } else if (check.status === 'meets' && provBlocked) {
      itemStatus = 'provenance_blocked';
    }

    return {
      linkId: check.id,
      label: check.label,
      clinicalStatus: check.status,
      dtrStatus: itemStatus,
      provenanceMode: prov?.mode || 'ehr_extract',
      definitionVersion: prov?.observedVersion || prov?.canonicalVersion || '2026.2',
      detail: provBlocked ? `${check.detail} Blocked by provenance gate: ${prov.status.replace(/_/g, ' ')}.` : check.detail
    };
  });

  const dtrGaps = [];
  for (const admin of failingAdmin) {
    dtrGaps.push({
      id: admin.id,
      category: 'administrative',
      label: admin.label,
      detail: admin.detail
    });
  }
  for (const clin of clinicalChecks) {
    if (clin.status === 'does_not_meet' || clin.status === 'uncertain') {
      dtrGaps.push({
        id: clin.id,
        category: clin.status,
        label: clin.label,
        detail: clin.detail
      });
    } else if (clin.status === 'clinician_confirm') {
      dtrGaps.push({
        id: clin.id,
        category: 'clinician_confirm',
        label: clin.label,
        detail: clin.detail
      });
    }
  }
  for (const prov of failingProv) {
    dtrGaps.push({
      id: prov.id,
      category: 'provenance_gate',
      label: prov.label,
      detail: prov.detail
    });
  }

  const prefilledCount = dtrItems.filter((i) => i.dtrStatus === 'prefilled').length;
  const hardDtrGaps = dtrGaps.filter((g) => g.category !== 'clinician_confirm');
  const dtrStatus = wireError
    ? 'blocked_wire'
    : dtrGaps.length === 0
      ? 'complete'
      : hardDtrGaps.length === 0
        ? 'awaiting_clinician_confirm'
        : 'incomplete';

  const dtr = {
    questionnaireCanonical,
    questionnaireResponseRef: qr ? `QuestionnaireResponse/${qr.id}` : null,
    status: dtrStatus,
    stageState: dtrStatus === 'complete' ? 'done' : dtrStatus === 'awaiting_clinician_confirm' ? 'active' : 'blocked',
    prefilledCount,
    totalCount: dtrItems.length,
    items: dtrItems,
    gaps: dtrGaps
  };

  // Stage 3: Da Vinci PAS Request Bundle summary
  const pasStageState = wireError
    ? 'blocked'
    : validationResult.overallStatus === 'ready_to_submit'
      ? 'done'
      : validationResult.readyForPas
        ? 'active'
        : 'blocked';

  const pas = {
    profile: PROFILES.PAS_REQUEST_BUNDLE,
    claimProfile: PROFILES.PAS_CLAIM,
    claimId: `Claim/${claimResource.id}`,
    use: claimResource.use,
    entryCount: pasBundle.entry.length,
    provenanceCount: provenances.length,
    supportingInfoCount: claimResource.supportingInfo.length,
    transmittable: validationResult.readyForPas,
    stageState: pasStageState,
    bundle: pasBundle
  };

  // Stage 4: Deterministic Payer ClaimResponse + X12 278 HCR01 Disposition
  let disposition = 'pended';
  if (wireError) {
    disposition = 'error';
  } else if (validationResult.overallStatus === 'ready_to_submit') {
    disposition = 'complete';
  } else {
    disposition = 'pended';
  }

  let payerResponse = null;
  if (disposition === 'error') {
    const aaaRejectCodes = mapAaaRejectCodes(failingSchema);
    const claimResponse = {
      resourceType: 'ClaimResponse',
      id: 'pas-claimresponse-1',
      meta: { profile: [PROFILES.PAS_CLAIM_RESPONSE] },
      status: 'active',
      type: claimResource.type,
      use: 'preauthorization',
      patient: claimResource.patient,
      created: `${validationResult.referenceDate}T10:01:00Z`,
      insurer: claimResource.insurer,
      request: { reference: `Claim/${claimResource.id}` },
      outcome: 'error',
      disposition: `Rejected at PAS gateway (X12 278 HCR01 A3 / AAA ${aaaRejectCodes.map((a) => a.code).join(', ')})`,
      error: aaaRejectCodes.map((a) => ({
        code: {
          coding: [
            {
              system: CODE_SYSTEMS.X12_278_REJECT_REASON,
              code: a.code,
              display: a.label
            }
          ]
        }
      }))
    };

    const responseBundle = {
      resourceType: 'Bundle',
      id: `davinci-pas-response-${intakeBundle?.id || '1'}`,
      meta: { profile: [PROFILES.PAS_RESPONSE_BUNDLE] },
      type: 'collection',
      timestamp: `${validationResult.referenceDate}T10:01:00Z`,
      entry: [claimResponse, payerOrg, patient].filter(Boolean).map((res) => ({
        fullUrl: `urn:uuid:${res.resourceType.toLowerCase()}-${res.id}`,
        resource: res
      }))
    };

    payerResponse = {
      disposition: 'error',
      fhirOutcome: 'error',
      stageState: 'blocked',
      authNumber: null,
      effectivePeriod: null,
      sla,
      x12: {
        transaction: 'X12 005010X217 (278)',
        hcr01Code: 'A3',
        hcr01Label: 'Not Certified (Gateway Wire Validation Error)',
        aaaRejectCodes,
        pwkAttachmentType: null
      },
      pendedDocumentationRequest: null,
      claimResponse,
      responseBundle
    };
  } else if (disposition === 'complete') {
    const authNumber = deterministicAuthNumber(
      validationResult.plan,
      intakeBundle?.id,
      patient?.id
    );
    const effectivePeriod = {
      start: validationResult.referenceDate,
      end: addDaysIso(validationResult.referenceDate, 180)
    };

    const claimResponse = {
      resourceType: 'ClaimResponse',
      id: 'pas-claimresponse-1',
      meta: { profile: [PROFILES.PAS_CLAIM_RESPONSE] },
      status: 'active',
      type: claimResource.type,
      use: 'preauthorization',
      patient: claimResource.patient,
      created: `${validationResult.referenceDate}T10:01:00Z`,
      insurer: claimResource.insurer,
      request: { reference: `Claim/${claimResource.id}` },
      outcome: 'complete',
      disposition: `Certified in total (X12 278 HCR01 A1) · Auth ${authNumber}`,
      preAuthRef: authNumber,
      preAuthPeriod: effectivePeriod,
      item: [
        {
          itemSequence: 1,
          extension: [
            {
              url: 'http://hl7.org/fhir/us/davinci-pas/StructureDefinition/extension-reviewAction',
              valueCodeableConcept: {
                coding: [
                  {
                    system: CODE_SYSTEMS.X12_278_REVIEW_ACTION,
                    code: 'A1',
                    display: 'Certified in total'
                  }
                ]
              }
            }
          ],
          adjudication: [
            {
              category: {
                coding: [
                  {
                    system: 'http://terminology.hl7.org/CodeSystem/adjudication',
                    code: 'submitted'
                  }
                ]
              },
              reason: {
                text: `Approved automatically under ${validationResult.plan.name} with verified FHIR R4 Provenance.`
              }
            }
          ]
        }
      ]
    };

    const responseBundle = {
      resourceType: 'Bundle',
      id: `davinci-pas-response-${intakeBundle?.id || '1'}`,
      meta: { profile: [PROFILES.PAS_RESPONSE_BUNDLE] },
      type: 'collection',
      timestamp: `${validationResult.referenceDate}T10:01:00Z`,
      entry: [claimResponse, payerOrg, patient, practitioner].filter(Boolean).map((res) => ({
        fullUrl: `urn:uuid:${res.resourceType.toLowerCase()}-${res.id}`,
        resource: res
      }))
    };

    payerResponse = {
      disposition: 'complete',
      fhirOutcome: 'complete',
      stageState: 'done',
      authNumber,
      effectivePeriod,
      sla,
      x12: {
        transaction: 'X12 005010X217 (278)',
        hcr01Code: 'A1',
        hcr01Label: 'Certified in total',
        aaaRejectCodes: [],
        pwkAttachmentType: null
      },
      pendedDocumentationRequest: null,
      claimResponse,
      responseBundle
    };
  } else {
    const pwk = selectPwkAttachmentType(validationResult);
    const requestedItems = dtrGaps.map((g) => `${g.label}: ${g.detail}`);
    const commRequest = {
      resourceType: 'CommunicationRequest',
      id: 'commreq-pas-pend-1',
      meta: { profile: [PROFILES.PAS_COMMUNICATION_REQUEST] },
      status: 'active',
      category: [
        {
          coding: [
            {
              system: CODE_SYSTEMS.X12_PWK_ATTACHMENT_TYPE,
              code: pwk.code,
              display: pwk.label
            }
          ]
        }
      ],
      priority: isExpedited ? 'stat' : 'routine',
      subject: claimResource.patient,
      about: [{ reference: `Claim/${claimResource.id}` }],
      authoredOn: `${validationResult.referenceDate}T10:01:00Z`,
      occurrenceDateTime: sla.decisionDeadlineDate,
      sender: claimResource.insurer,
      recipient: claimResource.provider ? [claimResource.provider] : [],
      payload: requestedItems.map((text) => ({ contentString: text }))
    };

    const claimResponse = {
      resourceType: 'ClaimResponse',
      id: 'pas-claimresponse-1',
      meta: { profile: [PROFILES.PAS_CLAIM_RESPONSE] },
      status: 'active',
      type: claimResource.type,
      use: 'preauthorization',
      patient: claimResource.patient,
      created: `${validationResult.referenceDate}T10:01:00Z`,
      insurer: claimResource.insurer,
      request: { reference: `Claim/${claimResource.id}` },
      outcome: 'queued',
      disposition: `Pended (X12 278 HCR01 A4 · PWK ${pwk.code}): Additional documentation or human review requested`,
      communicationRequest: [{ reference: `CommunicationRequest/${commRequest.id}` }],
      item: [
        {
          itemSequence: 1,
          extension: [
            {
              url: 'http://hl7.org/fhir/us/davinci-pas/StructureDefinition/extension-reviewAction',
              valueCodeableConcept: {
                coding: [
                  {
                    system: CODE_SYSTEMS.X12_278_REVIEW_ACTION,
                    code: 'A4',
                    display: 'Pended'
                  }
                ]
              }
            }
          ],
          adjudication: [
            {
              category: {
                coding: [
                  {
                    system: 'http://terminology.hl7.org/CodeSystem/adjudication',
                    code: 'submitted'
                  }
                ]
              },
              reason: {
                text: `Pended under ${sla.maxDaysLabel}: ${dtrGaps.length} documentation or reviewer item${dtrGaps.length === 1 ? '' : 's'} requested.`
              }
            }
          ]
        }
      ]
    };

    const responseBundle = {
      resourceType: 'Bundle',
      id: `davinci-pas-response-${intakeBundle?.id || '1'}`,
      meta: { profile: [PROFILES.PAS_RESPONSE_BUNDLE] },
      type: 'collection',
      timestamp: `${validationResult.referenceDate}T10:01:00Z`,
      entry: [claimResponse, commRequest, payerOrg, patient, practitioner].filter(Boolean).map((res) => ({
        fullUrl: `urn:uuid:${res.resourceType.toLowerCase()}-${res.id}`,
        resource: res
      }))
    };

    payerResponse = {
      disposition: 'pended',
      fhirOutcome: 'queued',
      stageState: 'active',
      authNumber: null,
      effectivePeriod: null,
      sla,
      x12: {
        transaction: 'X12 005010X217 (278)',
        hcr01Code: 'A4',
        hcr01Label: 'Pended',
        aaaRejectCodes: [],
        pwkAttachmentType: pwk
      },
      pendedDocumentationRequest: commRequest,
      requestedItems,
      claimResponse,
      responseBundle
    };
  }

  const steps = [
    {
      id: 'crd',
      step: 'CRD order-select',
      label: wireError ? 'Blocked on wire' : sla.category === 'expedited' ? 'PA · 72h SLA' : 'PA · 7d SLA',
      state: crd.stageState
    },
    {
      id: 'dtr',
      step: 'DTR prefill',
      label: `${dtr.prefilledCount}/${dtr.totalCount} verified`,
      state: dtr.stageState
    },
    {
      id: 'pas',
      step: 'PAS Claim',
      label: pas.transmittable ? `${pas.entryCount} entries ready` : 'Held pre-submit',
      state: pas.stageState
    },
    {
      id: 'response',
      step: `278 ${payerResponse.x12.hcr01Code} · ${payerResponse.disposition}`,
      label:
        payerResponse.disposition === 'complete'
          ? payerResponse.authNumber
          : payerResponse.disposition === 'pended'
            ? `PWK ${payerResponse.x12.pwkAttachmentType.code} (${dtrGaps.length} due)`
            : `AAA ${payerResponse.x12.aaaRejectCodes[0]?.code || '15'} reject`,
      state: payerResponse.stageState
    }
  ];

  return {
    crd,
    dtr,
    pas,
    payerResponse,
    closedLoopTask,
    steps
  };
}

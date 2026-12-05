// Assembles an HL7 Da Vinci Prior Authorization Support (PAS) Request Bundle (Claim use="preauthorization")
// linking Patient, Coverage, Practitioner, Organization, ServiceRequest/MedicationRequest, DTR QuestionnaireResponse,
// and supporting LOINC Observation resources, plus an updated closed-loop Referral Task.

import { CODE_SYSTEMS, PROFILES } from './terminology.js';

export function buildDaVinciPasBundle(intakeBundle, validationResult) {
  const resources = (intakeBundle?.entry || []).map((e) => e.resource).filter(Boolean);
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

  const claimResource = {
    resourceType: 'Claim',
    id: 'pas-claim-1',
    meta: {
      profile: [PROFILES.PAS_CLAIM]
    },
    identifier: [
      {
        system: 'urn:ietf:rfc:3986',
        value: `urn:uuid:pas-${intakeBundle.id || 'request'}`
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
          code: medReq?.priority === 'stat' || srvReq?.priority === 'stat' ? 'stat' : 'normal'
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

  // Claim must be the first entry in a Da Vinci PAS Request Bundle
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
    ...observations
  ].filter(Boolean);

  const pasBundle = {
    resourceType: 'Bundle',
    id: `davinci-pas-${intakeBundle.id || '1'}`,
    meta: {
      profile: [PROFILES.PAS_REQUEST_BUNDLE]
    },
    identifier: {
      system: 'urn:ietf:rfc:3986',
      value: `urn:uuid:bundle-pas-${intakeBundle.id || '1'}`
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

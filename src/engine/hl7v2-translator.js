// Deterministic HL7 v2.5.1 (REF^I12 specialty referral and ORM^O01 order) to HL7 FHIR R4 Bundle translator.
// Respects authentic HL7 v2 MSH-1 separator field indexing and attaches source segment provenance to every resource.

import { CODE_SYSTEMS, PROFILES, LOINC_CATALOG } from './terminology.js';
import { DEFINITION_STEWARD_REGISTRY, buildProvenanceResource } from './provenance.js';

export function getHl7Field(segmentLine, fieldIndex) {
  const parts = segmentLine.split('|');
  const segName = parts[0];
  if (segName === 'MSH') {
    if (fieldIndex === 1) return '|';
    if (fieldIndex === 2) return parts[1] || '^~\\&';
    return parts[fieldIndex - 1] || '';
  }
  return parts[fieldIndex] || '';
}

export function splitComponents(fieldValue) {
  return String(fieldValue || '').split('^');
}

export function parseHl7Date(raw) {
  const clean = String(raw || '').trim();
  if (/^\d{8}/.test(clean)) {
    const y = clean.slice(0, 4);
    const m = clean.slice(4, 6);
    const d = clean.slice(6, 8);
    return { iso: `${y}-${m}-${d}`, precision: 'day', raw: clean };
  }
  if (/^\d{6}$/.test(clean)) {
    const y = clean.slice(0, 4);
    const m = clean.slice(4, 6);
    return { iso: `${y}-${m}`, precision: 'month', raw: clean };
  }
  if (/^\d{4}$/.test(clean)) {
    return { iso: clean, precision: 'year', raw: clean };
  }
  return { iso: null, precision: 'missing', raw: clean };
}

function parseKeyValuePairs(text) {
  const out = {};
  const pairs = String(text || '').split(',');
  for (const item of pairs) {
    const eq = item.indexOf('=');
    if (eq === -1) continue;
    const key = item.slice(0, eq).trim();
    const val = item.slice(eq + 1).trim();
    if (key) out[key] = val;
  }
  return out;
}

function mapCodeSystemUri(hl7System) {
  const norm = String(hl7System || '').trim().toUpperCase();
  if (norm === 'ICD10CM' || norm === 'I10' || norm === 'ICD-10-CM') return CODE_SYSTEMS.ICD10CM;
  if (norm === 'RXNORM' || norm === 'RXN') return CODE_SYSTEMS.RXNORM;
  if (norm === 'LN' || norm === 'LOINC') return CODE_SYSTEMS.LOINC;
  if (norm === 'CPT' || norm === 'C4') return CODE_SYSTEMS.CPT;
  if (norm === 'SCT' || norm === 'SNOMED') return CODE_SYSTEMS.SNOMED;
  return '';
}

function mapGender(hl7Sex) {
  const s = String(hl7Sex || '').trim().toUpperCase();
  if (s === 'F') return 'female';
  if (s === 'M') return 'male';
  if (s === 'O') return 'other';
  return 'unknown';
}

function mapReferralPriority(rf1Priority) {
  const code = splitComponents(rf1Priority)[0].toUpperCase();
  if (code === 'S') return 'stat';
  if (code === 'A') return 'asap';
  return 'routine';
}

export function translateHl7v2ToFhirBundle(hl7Text, options = {}) {
  const lines = String(hl7Text || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  if (lines.length === 0 || !lines[0].startsWith('MSH|')) {
    throw new Error('HL7 v2 input must start with a valid MSH segment.');
  }

  const msh = lines[0];
  const msgTypeComp = splitComponents(getHl7Field(msh, 9));
  const messageCode = msgTypeComp[0] || 'UNKNOWN';
  const triggerEvent = msgTypeComp[1] || '';
  const messageType = triggerEvent ? `${messageCode}^${triggerEvent}` : messageCode;
  const controlId = getHl7Field(msh, 10) || 'MSG-UNSPECIFIED';
  const versionId = getHl7Field(msh, 12) || '2.5.1';
  const mshDate = parseHl7Date(getHl7Field(msh, 7));
  const referenceDate = options.referenceDate || mshDate.iso || '2026-12-05';
  const sendingFacility = splitComponents(getHl7Field(msh, 4))[0] || 'Referring Clinic';
  const receivingFacility = splitComponents(getHl7Field(msh, 6))[0] || 'Specialty Pharmacy Intake';

  const entries = [];
  const provenanceMap = {};
  const addEntry = (resource, segmentTrace) => {
    const fullUrl = `urn:uuid:${resource.resourceType.toLowerCase()}-${resource.id}`;
    provenanceMap[`${resource.resourceType}/${resource.id}`] = segmentTrace;
    entries.push({ fullUrl, resource });
    return `${resource.resourceType}/${resource.id}`;
  };

  let pidLine = null;
  let rf1Line = null;
  let in1Line = null;
  let orcLine = null;
  let obrLine = null;
  let rxoLine = null;
  const prdLines = [];
  const dg1Lines = [];
  const obxLines = [];
  const nteLines = [];

  lines.forEach((line, idx) => {
    const seg = line.slice(0, 3);
    const lineNum = idx + 1;
    if (seg === 'PID' && !pidLine) pidLine = { line, lineNum };
    else if (seg === 'RF1' && !rf1Line) rf1Line = { line, lineNum };
    else if (seg === 'IN1' && !in1Line) in1Line = { line, lineNum };
    else if (seg === 'ORC' && !orcLine) orcLine = { line, lineNum };
    else if (seg === 'OBR' && !obrLine) obrLine = { line, lineNum };
    else if (seg === 'RXO' && !rxoLine) rxoLine = { line, lineNum };
    else if (seg === 'PRD') prdLines.push({ line, lineNum });
    else if (seg === 'DG1') dg1Lines.push({ line, lineNum });
    else if (seg === 'OBX') obxLines.push({ line, lineNum });
    else if (seg === 'NTE') nteLines.push({ line, lineNum });
  });

  // 1. Parse Patient from PID
  let patientRef = null;
  let birthMeta = { iso: null, precision: 'missing', raw: '' };
  if (pidLine) {
    const pid3 = splitComponents(getHl7Field(pidLine.line, 3));
    const mrn = pid3[0] || 'MRN-UNKNOWN';
    const pid5 = splitComponents(getHl7Field(pidLine.line, 5));
    const family = pid5[0] || 'Unknown';
    const given = pid5[1] ? [pid5[1], ...(pid5[2] ? [pid5[2]] : [])] : ['Unknown'];
    birthMeta = parseHl7Date(getHl7Field(pidLine.line, 7));
    const gender = mapGender(getHl7Field(pidLine.line, 8));
    const addr = splitComponents(getHl7Field(pidLine.line, 11));

    const patientResource = {
      resourceType: 'Patient',
      id: 'pat-1',
      meta: {
        profile: [PROFILES.US_CORE_PATIENT],
        source: `HL7v2/${controlId}#PID`
      },
      identifier: [
        {
          system: CODE_SYSTEMS.MRN,
          value: mrn
        }
      ],
      name: [{ use: 'official', family, given }],
      gender,
      ...(birthMeta.iso ? { birthDate: birthMeta.iso } : {}),
      ...(addr[0]
        ? {
            address: [
              {
                line: [addr[0]],
                city: addr[2] || '',
                state: addr[3] || '',
                postalCode: addr[4] || ''
              }
            ]
          }
        : {})
    };
    patientRef = addEntry(patientResource, `PID (line ${pidLine.lineNum}): PID-3 MRN, PID-5 name, PID-7 DOB`);
  }

  // 2. Parse Referring and Receiving Practitioners from PRD and ORC-12
  let referringPractitionerRef = null;
  let receivingPractitionerRef = null;
  let pracCounter = 1;

  for (const prd of prdLines) {
    const roleCode = splitComponents(getHl7Field(prd.line, 1))[0].toUpperCase();
    const nameComp = splitComponents(getHl7Field(prd.line, 2));
    const idComp = splitComponents(getHl7Field(prd.line, 7));
    const npiValue = idComp[0] || '';
    const id = `prac-${pracCounter}`;
    pracCounter += 1;
    const pracResource = {
      resourceType: 'Practitioner',
      id,
      meta: {
        profile: [PROFILES.US_CORE_PRACTITIONER],
        source: `HL7v2/${controlId}#PRD-${pracCounter - 1}`
      },
      identifier: npiValue
        ? [{ system: CODE_SYSTEMS.NPI, value: npiValue }]
        : [],
      name: [
        {
          family: nameComp[0] || 'Clinician',
          given: nameComp[1] ? [nameComp[1]] : ['Ordering'],
          ...(nameComp[4] ? { suffix: [nameComp[4]] } : {})
        }
      ]
    };
    const ref = addEntry(pracResource, `PRD (line ${prd.lineNum}): PRD-1 role ${roleCode}, PRD-7 NPI`);
    if (roleCode === 'RP' || !referringPractitionerRef) {
      if (roleCode !== 'RT') referringPractitionerRef = ref;
    }
    if (roleCode === 'RT') {
      receivingPractitionerRef = ref;
    }
  }

  if (!referringPractitionerRef && orcLine) {
    const orc12 = splitComponents(getHl7Field(orcLine.line, 12));
    if (orc12[0] || orc12[1]) {
      const pracResource = {
        resourceType: 'Practitioner',
        id: `prac-${pracCounter}`,
        meta: {
          profile: [PROFILES.US_CORE_PRACTITIONER],
          source: `HL7v2/${controlId}#ORC-12`
        },
        identifier: orc12[0] ? [{ system: CODE_SYSTEMS.NPI, value: orc12[0] }] : [],
        name: [
          {
            family: orc12[1] || 'Clinician',
            given: orc12[2] ? [orc12[2]] : ['Ordering'],
            ...(orc12[6] ? { suffix: [orc12[6]] } : {})
          }
        ]
      };
      referringPractitionerRef = addEntry(pracResource, `ORC (line ${orcLine.lineNum}): ORC-12 ordering provider`);
    }
  }

  // 3. Parse Coverage from IN1
  let coverageRef = null;
  let extractedPlanHint = null;
  if (in1Line) {
    const planComp = splitComponents(getHl7Field(in1Line.line, 2));
    extractedPlanHint = planComp[0] || null;
    const payerId = splitComponents(getHl7Field(in1Line.line, 3))[0] || '';
    const payerName = getHl7Field(in1Line.line, 4) || 'Health Plan';
    const subscriberId = getHl7Field(in1Line.line, 36).trim();
    const effDate = parseHl7Date(getHl7Field(in1Line.line, 12));

    const payerOrgRef = addEntry(
      {
        resourceType: 'Organization',
        id: 'org-payer-1',
        identifier: payerId ? [{ system: 'urn:oid:2.16.840.1.113883.3.8901', value: payerId }] : [],
        name: payerName
      },
      `IN1 (line ${in1Line.lineNum}): IN1-3 payer ID, IN1-4 payer name`
    );

    const coverageResource = {
      resourceType: 'Coverage',
      id: 'cov-1',
      status: 'active',
      ...(subscriberId ? { subscriberId } : {}),
      beneficiary: patientRef ? { reference: patientRef } : undefined,
      payor: [{ reference: payerOrgRef, display: payerName }],
      ...(planComp[0]
        ? {
            class: [
              {
                type: { coding: [{ code: 'plan' }] },
                value: planComp[0],
                name: planComp[1] || planComp[0]
              }
            ]
          }
        : {}),
      ...(effDate.iso ? { period: { start: effDate.iso } } : {})
    };
    coverageRef = addEntry(coverageResource, `IN1 (line ${in1Line.lineNum}): IN1-2 plan, IN1-36 subscriber ID`);
  }

  // 4. Parse Conditions from DG1
  const conditionRefs = [];
  dg1Lines.forEach((dg1, idx) => {
    const dg3 = splitComponents(getHl7Field(dg1.line, 3));
    const code = dg3[0] || '';
    const display = dg3[1] || getHl7Field(dg1.line, 4) || 'Unspecified condition';
    const system = mapCodeSystemUri(dg3[2] || getHl7Field(dg1.line, 2));
    const condResource = {
      resourceType: 'Condition',
      id: `cond-${idx + 1}`,
      clinicalStatus: {
        coding: [{ system: 'http://terminology.hl7.org/CodeSystem/condition-clinical', code: 'active' }]
      },
      code: {
        coding: code
          ? [
              {
                ...(system ? { system } : {}),
                code,
                display
              }
            ]
          : [],
        text: display
      },
      subject: patientRef ? { reference: patientRef } : undefined
    };
    conditionRefs.push(addEntry(condResource, `DG1[${idx + 1}] (line ${dg1.lineNum}): DG1-3 diagnosis code`));
  });

  // 5. Parse NTE metadata for clinical trials, severity, packet completeness, and signature
  const structuredNotes = {
    priorTherapies: [],
    severity: {},
    provenanceOverrides: {},
    packet: {
      pagesReceived: [1],
      pagesExpected: 1,
      ocrConfidence: 99,
      unreadLinePct: 0,
      signature: 'signed',
      ageNote: '',
      protocolId: ''
    },
    rawNotes: []
  };

  nteLines.forEach((nte, idx) => {
    const nteType = getHl7Field(nte.line, 2).toUpperCase();
    const comment = getHl7Field(nte.line, 3);
    structuredNotes.rawNotes.push({ index: idx + 1, lineNum: nte.lineNum, type: nteType, comment });

    if (comment.startsWith('PRIOR_THERAPY:')) {
      const kv = parseKeyValuePairs(comment.slice('PRIOR_THERAPY:'.length));
      structuredNotes.priorTherapies.push({
        agent: kv.agent || 'Prior agent',
        status: kv.status || 'completed',
        reason: kv.reason || '',
        start: kv.start || '',
        stop: kv.stop || '',
        durationWeeks: kv.duration_weeks ? Number(kv.duration_weeks) : null,
        note: kv.note || '',
        sourceTrace: `NTE[${idx + 1}] (line ${nte.lineNum})`
      });
    } else if (comment.startsWith('SEVERITY:')) {
      const kv = parseKeyValuePairs(comment.slice('SEVERITY:'.length));
      structuredNotes.severity = {
        bsaPercent: kv.bsa_percent !== undefined && kv.bsa_percent !== '' ? Number(kv.bsa_percent) : null,
        pasi: kv.pasi !== undefined && kv.pasi !== '' ? Number(kv.pasi) : null,
        highImpactSites: kv.high_impact_sites ? kv.high_impact_sites.split('+').map((s) => s.trim()).filter(Boolean) : [],
        level: kv.level || '',
        migraineDaysPerMonth: kv.migraine_days ? Number(kv.migraine_days) : null,
        sourceTrace: `NTE[${idx + 1}] (line ${nte.lineNum})`
      };
    } else if (nteType === 'PACKET' || comment.startsWith('PACKET:')) {
      const rawPacket = comment.startsWith('PACKET:') ? comment.slice('PACKET:'.length) : comment;
      const kv = parseKeyValuePairs(rawPacket);
      if (kv.pages_received) {
        structuredNotes.packet.pagesReceived = kv.pages_received
          .split('+')
          .map((n) => Number(n.trim()))
          .filter((n) => Number.isFinite(n) && n > 0);
      }
      if (kv.pages_expected) structuredNotes.packet.pagesExpected = Number(kv.pages_expected);
      if (kv.ocr_confidence) structuredNotes.packet.ocrConfidence = Number(kv.ocr_confidence);
      if (kv.unread_line_pct) structuredNotes.packet.unreadLinePct = Number(kv.unread_line_pct);
      if (kv.signature) structuredNotes.packet.signature = kv.signature.toLowerCase();
      if (kv.age_note) structuredNotes.packet.ageNote = kv.age_note;
      if (kv.protocol) structuredNotes.packet.protocolId = kv.protocol;
      if (kv.broken_requester_ref) structuredNotes.packet.brokenRequesterRef = kv.broken_requester_ref;
      structuredNotes.packet.sourceTrace = `NTE[${idx + 1}] (line ${nte.lineNum})`;
    } else if (nteType === 'PROVENANCE' || comment.startsWith('PROVENANCE:')) {
      const rawProv = comment.startsWith('PROVENANCE:') ? comment.slice('PROVENANCE:'.length) : comment;
      const kv = parseKeyValuePairs(rawProv);
      if (kv.domain) {
        structuredNotes.provenanceOverrides[kv.domain] = {
          mode: kv.mode || undefined,
          definitionVersion: kv.def_version || undefined,
          steward: kv.steward || undefined,
          occurredDate: kv.recorded ? (parseHl7Date(kv.recorded).iso || kv.recorded) : undefined,
          freshnessDays: kv.freshness_days ? Number(kv.freshness_days) : undefined,
          authorDisplay: kv.author || undefined,
          sourceTrace: `NTE[${idx + 1}] (line ${nte.lineNum}): PROVENANCE ${kv.domain}`
        };
      }
    }
  });

  // 6. Parse ServiceRequest (from RF1 / OBR) and MedicationRequest (from RXO / ORC)
  const priority = rf1Line ? mapReferralPriority(getHl7Field(rf1Line.line, 2)) : 'routine';
  const referralId = rf1Line ? splitComponents(getHl7Field(rf1Line.line, 6))[0] || 'REF-1' : 'REF-1';
  const requesterReference = structuredNotes.packet.brokenRequesterRef || referringPractitionerRef || undefined;

  let serviceRequestRef = null;
  if (rf1Line || obrLine || messageCode === 'REF') {
    const obr4 = obrLine ? splitComponents(getHl7Field(obrLine.line, 4)) : ['99204', 'Specialty consultation and co-management', 'CPT'];
    const srvSystem = mapCodeSystemUri(obr4[2] || 'CPT');
    const srvResource = {
      resourceType: 'ServiceRequest',
      id: 'sr-1',
      meta: { profile: [PROFILES.CRD_SERVICE_REQUEST] },
      identifier: [{ value: referralId }],
      status: 'active',
      intent: 'order',
      priority,
      code: {
        coding: obr4[0]
          ? [
              {
                ...(srvSystem ? { system: srvSystem } : {}),
                code: obr4[0],
                display: obr4[1] || 'Specialty referral'
              }
            ]
          : [],
        text: obr4[1] || 'Specialty referral'
      },
      subject: patientRef ? { reference: patientRef } : undefined,
      authoredOn: referenceDate,
      ...(requesterReference ? { requester: { reference: requesterReference } } : {}),
      ...(receivingPractitionerRef ? { performer: [{ reference: receivingPractitionerRef }] } : {}),
      reasonReference: conditionRefs.map((ref) => ({ reference: ref })),
      insurance: coverageRef ? [{ reference: coverageRef }] : []
    };
    serviceRequestRef = addEntry(
      srvResource,
      rf1Line
        ? `RF1 (line ${rf1Line.lineNum})${obrLine ? ` + OBR (line ${obrLine.lineNum})` : ''}`
        : `OBR (line ${obrLine.lineNum})`
    );
  }

  let medicationRequestRef = null;
  if (rxoLine) {
    const rxo1 = splitComponents(getHl7Field(rxoLine.line, 1));
    const medCode = rxo1[0] || '';
    const medDisplay = rxo1[1] || 'Requested specialty medication';
    const medSystem = mapCodeSystemUri(rxo1[2]);
    const giveAmt = getHl7Field(rxoLine.line, 2);
    const unitComp = splitComponents(getHl7Field(rxoLine.line, 4));

    const medResource = {
      resourceType: 'MedicationRequest',
      id: 'medreq-1',
      meta: { profile: [PROFILES.CRD_MEDICATION_REQUEST] },
      status: 'active',
      intent: 'order',
      priority,
      medicationCodeableConcept: {
        coding: medCode
          ? [
              {
                ...(medSystem ? { system: medSystem } : {}),
                code: medCode,
                display: medDisplay
              }
            ]
          : [],
        text: medDisplay
      },
      subject: patientRef ? { reference: patientRef } : undefined,
      authoredOn: referenceDate,
      ...(requesterReference ? { requester: { reference: requesterReference } } : {}),
      reasonReference: conditionRefs.map((ref) => ({ reference: ref })),
      insurance: coverageRef ? [{ reference: coverageRef }] : [],
      ...(giveAmt
        ? {
            dosageInstruction: [
              {
                text: `${giveAmt} ${unitComp[0] || ''}`.trim(),
                doseAndRate: [
                  {
                    doseQuantity: {
                      value: Number(giveAmt),
                      unit: unitComp[0] || 'unit',
                      system: CODE_SYSTEMS.UCUM,
                      code: unitComp[0] || '1'
                    }
                  }
                ]
              }
            ]
          }
        : {})
    };
    medicationRequestRef = addEntry(medResource, `RXO (line ${rxoLine.lineNum}): RXO-1 drug code, RXO-2 dose`);
  }

  // 7. Parse Observations from OBX
  const observationEntries = [];
  obxLines.forEach((obx, idx) => {
    const valueType = getHl7Field(obx.line, 2).toUpperCase();
    const obx3 = splitComponents(getHl7Field(obx.line, 3));
    const loincCode = obx3[0] || '';
    const loincDisplay = obx3[1] || (LOINC_CATALOG[loincCode] ? LOINC_CATALOG[loincCode].display : 'Clinical observation');
    const codeSystem = mapCodeSystemUri(obx3[2] || 'LN');
    const rawValue = getHl7Field(obx.line, 5);
    const unit = splitComponents(getHl7Field(obx.line, 6))[0] || '';
    const obsDate = parseHl7Date(getHl7Field(obx.line, 14));

    const obsResource = {
      resourceType: 'Observation',
      id: `obs-${idx + 1}`,
      status: 'final',
      code: {
        coding: loincCode
          ? [
              {
                ...(codeSystem ? { system: codeSystem } : {}),
                code: loincCode,
                display: loincDisplay
              }
            ]
          : [],
        text: loincDisplay
      },
      subject: patientRef ? { reference: patientRef } : undefined,
      ...(obsDate.iso ? { effectiveDateTime: obsDate.iso } : {}),
      ...(valueType === 'NM' && rawValue !== '' && !Number.isNaN(Number(rawValue))
        ? {
            valueQuantity: {
              value: Number(rawValue),
              ...(unit ? { unit, system: CODE_SYSTEMS.UCUM, code: unit } : {})
            }
          }
        : {
            valueString: rawValue
          })
    };
    const trace = `OBX[${idx + 1}] (line ${obx.lineNum}): OBX-3 ${loincCode}, OBX-5 value, OBX-14 date`;
    const obsRef = addEntry(obsResource, trace);
    observationEntries.push({
      ref: obsRef,
      loincCode,
      effectiveDate: obsDate.iso || referenceDate,
      trace
    });
  });

  // 8. Build Da Vinci DTR QuestionnaireResponse from structured clinical metadata
  const qrItems = [];
  structuredNotes.priorTherapies.forEach((pt, idx) => {
    qrItems.push({
      linkId: `step-therapy-${idx + 1}`,
      text: `Prior therapy record: ${pt.agent}`,
      answer: [
        {
          valueString: JSON.stringify(pt)
        }
      ]
    });
  });
  if (Object.keys(structuredNotes.severity).length > 0) {
    qrItems.push({
      linkId: 'disease-severity',
      text: 'Documented clinical severity assessment',
      answer: [{ valueString: JSON.stringify(structuredNotes.severity) }]
    });
  }
  qrItems.push({
    linkId: 'packet-integrity',
    text: 'Intake packet completeness and signature metadata',
    answer: [{ valueString: JSON.stringify(structuredNotes.packet) }]
  });

  const qrTrace = nteLines.length > 0 ? `NTE[1..${nteLines.length}] structured intake notes` : 'MSH intake envelope';
  const qrRef = addEntry(
    {
      resourceType: 'QuestionnaireResponse',
      id: 'qr-dtr-1',
      meta: { profile: [PROFILES.DTR_QUESTIONNAIRE_RESPONSE] },
      status: 'completed',
      subject: patientRef ? { reference: patientRef } : undefined,
      authored: referenceDate,
      item: qrItems
    },
    qrTrace
  );

  // 9. Build Closed-Loop Referral Task resource
  const primaryFocus = medicationRequestRef || serviceRequestRef;
  addEntry(
    {
      resourceType: 'Task',
      id: 'task-handoff-1',
      status: 'requested',
      intent: 'order',
      priority,
      code: {
        coding: [
          {
            system: CODE_SYSTEMS.TASK_CODE,
            code: 'fulfill',
            display: 'Fulfill specialty referral and prior authorization handoff'
          }
        ]
      },
      ...(primaryFocus ? { focus: { reference: primaryFocus } } : {}),
      ...(patientRef ? { for: { reference: patientRef } } : {}),
      authoredOn: referenceDate,
      ...(requesterReference ? { requester: { reference: requesterReference } } : {}),
      owner: { display: receivingFacility }
    },
    `MSH + ${rf1Line ? 'RF1' : 'ORC'} closed-loop handoff tracker`
  );

  // 10. Emit linked HL7 FHIR R4 Provenance resources with steward and freshness metadata
  const validAuthorRef =
    referringPractitionerRef && !structuredNotes.packet.brokenRequesterRef
      ? referringPractitionerRef
      : undefined;
  const provOverrides = structuredNotes.provenanceOverrides || {};

  const emitDomainProvenance = (id, domain, targetRefs, defaultOccurred, defaultTrace, defaultMode = 'ehr_extract') => {
    if (!targetRefs || targetRefs.length === 0) return;
    const ov = provOverrides[domain] || {};
    const canonical = DEFINITION_STEWARD_REGISTRY[domain];
    const mode = ov.mode || defaultMode;
    const provRes = buildProvenanceResource({
      id,
      targetRefs,
      factDomain: domain,
      mode,
      definitionId: canonical.definitionId,
      definitionVersion: ov.definitionVersion || canonical.canonicalVersion,
      steward: ov.steward !== undefined ? ov.steward : canonical.steward,
      occurredDate: ov.occurredDate || defaultOccurred || referenceDate,
      recordedTimestamp: `${referenceDate}T09:30:00Z`,
      freshnessDays: ov.freshnessDays ?? canonical.defaultFreshnessDays,
      authorRef: mode === 'ehr_extract' || mode === 'clinician_confirmed' ? validAuthorRef : undefined,
      authorDisplay:
        ov.authorDisplay ||
        (mode === 'claim_feed'
          ? 'Payer Adjudicated Claim Feed'
          : mode === 'ocr_model_quote'
            ? 'Document OCR Quote Extractor'
            : `${sendingFacility} EHR`),
      sourceTrace: ov.sourceTrace || defaultTrace
    });
    addEntry(provRes, ov.sourceTrace || defaultTrace);
  };

  if (coverageRef) {
    emitDomainProvenance(
      'prov-coverage-1',
      'coverage-eligibility',
      [coverageRef],
      referenceDate,
      provenanceMap[coverageRef] || 'IN1 coverage segment',
      'claim_feed'
    );
  }

  if (conditionRefs.length > 0) {
    emitDomainProvenance(
      'prov-indication-1',
      'clinical-indication',
      conditionRefs,
      referenceDate,
      provenanceMap[conditionRefs[0]] || 'DG1 diagnosis segment',
      'ehr_extract'
    );
  }

  const severityObsRefs = observationEntries
    .filter((o) => o.loincCode === '59460-6' || o.loincCode === '39156-5')
    .map((o) => o.ref);
  emitDomainProvenance(
    'prov-severity-1',
    'disease-severity',
    [qrRef, ...severityObsRefs],
    referenceDate,
    structuredNotes.severity.sourceTrace || (severityObsRefs[0] ? provenanceMap[severityObsRefs[0]] : qrTrace),
    'ehr_extract'
  );

  emitDomainProvenance(
    'prov-step-therapy-1',
    'step-therapy',
    [qrRef],
    referenceDate,
    structuredNotes.priorTherapies[0]?.sourceTrace || qrTrace,
    'ehr_extract'
  );

  const labObs = observationEntries.filter((o) => o.loincCode !== '59460-6' && o.loincCode !== '39156-5');
  if (labObs.length > 0) {
    const labOv = provOverrides['safety-labs'] || {};
    labObs.forEach((lab, idx) => {
      const canonical = DEFINITION_STEWARD_REGISTRY['safety-labs'];
      const mode = labOv.mode || 'ehr_extract';
      const provRes = buildProvenanceResource({
        id: `prov-lab-${idx + 1}`,
        targetRefs: [lab.ref],
        factDomain: 'safety-labs',
        mode,
        definitionId: canonical.definitionId,
        definitionVersion: labOv.definitionVersion || canonical.canonicalVersion,
        steward: labOv.steward !== undefined ? labOv.steward : canonical.steward,
        occurredDate: labOv.occurredDate || lab.effectiveDate || referenceDate,
        recordedTimestamp: `${referenceDate}T09:30:00Z`,
        freshnessDays: labOv.freshnessDays ?? canonical.defaultFreshnessDays,
        authorRef: mode === 'ehr_extract' || mode === 'clinician_confirmed' ? validAuthorRef : undefined,
        authorDisplay: labOv.authorDisplay || `${sendingFacility} Lab Interface`,
        sourceTrace: labOv.sourceTrace || lab.trace
      });
      addEntry(provRes, labOv.sourceTrace || lab.trace);
    });
  }

  return {
    bundle: {
      resourceType: 'Bundle',
      id: `bundle-${controlId.toLowerCase()}`,
      type: 'collection',
      timestamp: `${referenceDate}T09:30:00Z`,
      entry: entries
    },
    metadata: {
      sourceFormat: `HL7 v${versionId} (${messageType})`,
      messageType,
      controlId,
      sendingFacility,
      receivingFacility,
      referenceDate,
      extractedPlanHint,
      birthMeta,
      structuredNotes,
      provenanceMap
    }
  };
}

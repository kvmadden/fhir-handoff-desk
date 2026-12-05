// Eight fictional specialty referral and prior authorization intake cases.
// Every patient, clinician, clinic, MRN, subscriber ID, and health plan is synthetic.

import { CODE_SYSTEMS, PROFILES } from './terminology.js';
import { buildProvenanceResource } from './provenance.js';

export const SYNTHETIC_CASES = [
  {
    id: 'nadia-kowalski-ready',
    patientDisplay: 'Nadia Kowalski',
    specialty: 'Endocrinology',
    therapyShort: 'Semaglutide 2.4 mg pen',
    protocolId: 'semaglutide-cardiometabolic',
    intakeChannel: 'FHIR R4 Native Bundle',
    referenceDate: '2026-12-05',
    scenarioSummary: 'Complete electronic EHR referral with current HbA1c, BMI 33.4, 26-week dated nutrition program, valid NPI, and active coverage.',
    nativeFhirBundle: {
      resourceType: 'Bundle',
      id: 'ehr-native-301',
      type: 'collection',
      timestamp: '2026-12-05T08:45:00Z',
      entry: [
        {
          fullUrl: 'urn:uuid:patient-pat-301',
          resource: {
            resourceType: 'Patient',
            id: 'pat-301',
            meta: { profile: [PROFILES.US_CORE_PATIENT] },
            identifier: [{ system: CODE_SYSTEMS.MRN, value: 'MRN-73019' }],
            name: [{ use: 'official', family: 'Kowalski', given: ['Nadia'] }],
            gender: 'female',
            birthDate: '1979-03-22'
          }
        },
        {
          fullUrl: 'urn:uuid:practitioner-prac-301',
          resource: {
            resourceType: 'Practitioner',
            id: 'prac-301',
            meta: { profile: [PROFILES.US_CORE_PRACTITIONER] },
            identifier: [{ system: CODE_SYSTEMS.NPI, value: '1407825318' }],
            name: [{ family: 'Patel', given: ['Arjun'], suffix: ['MD'] }]
          }
        },
        {
          fullUrl: 'urn:uuid:organization-org-payer-301',
          resource: {
            resourceType: 'Organization',
            id: 'org-payer-301',
            identifier: [{ system: 'urn:oid:2.16.840.1.113883.3.8901', value: 'PAYER-MERIDIAN-01' }],
            name: 'Meridian Regional Health Plan (Fictional)'
          }
        },
        {
          fullUrl: 'urn:uuid:coverage-cov-301',
          resource: {
            resourceType: 'Coverage',
            id: 'cov-301',
            status: 'active',
            subscriberId: 'SUB-9924108',
            beneficiary: { reference: 'Patient/pat-301' },
            payor: [{ reference: 'Organization/org-payer-301', display: 'Meridian Regional Health Plan (Fictional)' }]
          }
        },
        {
          fullUrl: 'urn:uuid:condition-cond-301',
          resource: {
            resourceType: 'Condition',
            id: 'cond-301',
            clinicalStatus: {
              coding: [{ system: 'http://terminology.hl7.org/CodeSystem/condition-clinical', code: 'active' }]
            },
            code: {
              coding: [{ system: CODE_SYSTEMS.ICD10CM, code: 'E66.01', display: 'Obesity due to excess calories with hypertension' }],
              text: 'Obesity with weight-related hypertension'
            },
            subject: { reference: 'Patient/pat-301' }
          }
        },
        {
          fullUrl: 'urn:uuid:servicerequest-sr-301',
          resource: {
            resourceType: 'ServiceRequest',
            id: 'sr-301',
            meta: { profile: [PROFILES.CRD_SERVICE_REQUEST] },
            status: 'active',
            intent: 'order',
            priority: 'routine',
            code: {
              coding: [{ system: CODE_SYSTEMS.CPT, code: '99204', display: 'Endocrinology weight management consultation' }]
            },
            subject: { reference: 'Patient/pat-301' },
            requester: { reference: 'Practitioner/prac-301' },
            reasonReference: [{ reference: 'Condition/cond-301' }],
            insurance: [{ reference: 'Coverage/cov-301' }]
          }
        },
        {
          fullUrl: 'urn:uuid:medicationrequest-medreq-301',
          resource: {
            resourceType: 'MedicationRequest',
            id: 'medreq-301',
            meta: { profile: [PROFILES.CRD_MEDICATION_REQUEST] },
            status: 'active',
            intent: 'order',
            priority: 'routine',
            medicationCodeableConcept: {
              coding: [{ system: CODE_SYSTEMS.RXNORM, code: '2553902', display: 'Semaglutide 2.4 mg/0.75 mL subcutaneous pen' }],
              text: 'Semaglutide 2.4 mg/0.75 mL subcutaneous pen'
            },
            subject: { reference: 'Patient/pat-301' },
            authoredOn: '2026-12-05',
            requester: { reference: 'Practitioner/prac-301' },
            reasonReference: [{ reference: 'Condition/cond-301' }],
            insurance: [{ reference: 'Coverage/cov-301' }]
          }
        },
        {
          fullUrl: 'urn:uuid:observation-obs-bmi-301',
          resource: {
            resourceType: 'Observation',
            id: 'obs-bmi-301',
            status: 'final',
            code: { coding: [{ system: CODE_SYSTEMS.LOINC, code: '39156-5', display: 'Body mass index (BMI) [Ratio]' }] },
            subject: { reference: 'Patient/pat-301' },
            effectiveDateTime: '2026-11-28',
            valueQuantity: { value: 33.4, unit: 'kg/m2', system: CODE_SYSTEMS.UCUM, code: 'kg/m2' }
          }
        },
        {
          fullUrl: 'urn:uuid:observation-obs-a1c-301',
          resource: {
            resourceType: 'Observation',
            id: 'obs-a1c-301',
            status: 'final',
            code: { coding: [{ system: CODE_SYSTEMS.LOINC, code: '4548-4', display: 'Hemoglobin A1c/Hemoglobin.total in Blood' }] },
            subject: { reference: 'Patient/pat-301' },
            effectiveDateTime: '2026-11-10',
            valueQuantity: { value: 5.9, unit: '%', system: CODE_SYSTEMS.UCUM, code: '%' }
          }
        },
        {
          fullUrl: 'urn:uuid:questionnaireresponse-qr-301',
          resource: {
            resourceType: 'QuestionnaireResponse',
            id: 'qr-301',
            meta: { profile: [PROFILES.DTR_QUESTIONNAIRE_RESPONSE] },
            status: 'completed',
            subject: { reference: 'Patient/pat-301' },
            authored: '2026-12-05',
            item: [
              {
                linkId: 'step-therapy-1',
                text: 'Structured lifestyle trial',
                answer: [
                  {
                    valueString: JSON.stringify({
                      agent: 'Structured nutrition and activity program',
                      status: 'completed',
                      start: '2026-05-04',
                      stop: '2026-11-02',
                      durationWeeks: 26,
                      sourceTrace: 'QuestionnaireResponse/qr-301#step-therapy-1'
                    })
                  }
                ]
              },
              {
                linkId: 'packet-integrity',
                text: 'Packet integrity metadata',
                answer: [
                  {
                    valueString: JSON.stringify({
                      pagesReceived: [1, 2, 3],
                      pagesExpected: 3,
                      ocrConfidence: 99,
                      unreadLinePct: 0,
                      signature: 'signed',
                      protocolId: 'semaglutide-cardiometabolic',
                      sourceTrace: 'FHIR Bundle provenance'
                    })
                  }
                ]
              }
            ]
          }
        },
        {
          fullUrl: 'urn:uuid:task-handoff-301',
          resource: {
            resourceType: 'Task',
            id: 'task-handoff-301',
            status: 'requested',
            intent: 'order',
            code: { coding: [{ system: CODE_SYSTEMS.TASK_CODE, code: 'fulfill' }] },
            focus: { reference: 'MedicationRequest/medreq-301' },
            for: { reference: 'Patient/pat-301' },
            requester: { reference: 'Practitioner/prac-301' },
            owner: { display: 'Suncoast Specialty Intake (Fictional)' }
          }
        },
        {
          fullUrl: 'urn:uuid:provenance-prov-cov-301',
          resource: buildProvenanceResource({
            id: 'prov-cov-301',
            targetRefs: ['Coverage/cov-301'],
            factDomain: 'coverage-eligibility',
            mode: 'claim_feed',
            occurredDate: '2026-12-01',
            recordedTimestamp: '2026-12-05T08:45:00Z',
            authorDisplay: 'Meridian Eligibility 271 Feed (Fictional)',
            sourceTrace: 'FHIR Coverage/cov-301 (271 eligibility feed)'
          })
        },
        {
          fullUrl: 'urn:uuid:provenance-prov-cond-301',
          resource: buildProvenanceResource({
            id: 'prov-cond-301',
            targetRefs: ['Condition/cond-301'],
            factDomain: 'clinical-indication',
            mode: 'ehr_extract',
            occurredDate: '2026-11-28',
            recordedTimestamp: '2026-12-05T08:45:00Z',
            authorRef: 'Practitioner/prac-301',
            authorDisplay: 'Arjun Patel, MD (EHR Problem List)',
            sourceTrace: 'FHIR Condition/cond-301 (ICD-10-CM E66.01)'
          })
        },
        {
          fullUrl: 'urn:uuid:provenance-prov-sev-301',
          resource: buildProvenanceResource({
            id: 'prov-sev-301',
            targetRefs: ['Observation/obs-bmi-301'],
            factDomain: 'disease-severity',
            mode: 'ehr_extract',
            occurredDate: '2026-11-28',
            recordedTimestamp: '2026-12-05T08:45:00Z',
            authorRef: 'Practitioner/prac-301',
            authorDisplay: 'Arjun Patel, MD (EHR Vital Signs)',
            sourceTrace: 'FHIR Observation/obs-bmi-301 (LOINC 39156-5)'
          })
        },
        {
          fullUrl: 'urn:uuid:provenance-prov-step-301',
          resource: buildProvenanceResource({
            id: 'prov-step-301',
            targetRefs: ['QuestionnaireResponse/qr-301'],
            factDomain: 'step-therapy',
            mode: 'claim_feed',
            occurredDate: '2026-11-05',
            recordedTimestamp: '2026-12-05T08:45:00Z',
            authorDisplay: 'Meridian Wellness Program Claim Feed (Fictional)',
            sourceTrace: 'QuestionnaireResponse/qr-301#step-therapy-1'
          })
        },
        {
          fullUrl: 'urn:uuid:provenance-prov-lab-301',
          resource: buildProvenanceResource({
            id: 'prov-lab-301',
            targetRefs: ['Observation/obs-a1c-301'],
            factDomain: 'safety-labs',
            mode: 'ehr_extract',
            occurredDate: '2026-11-10',
            recordedTimestamp: '2026-12-05T08:45:00Z',
            authorRef: 'Practitioner/prac-301',
            authorDisplay: 'Suncoast Reference Lab Interface (Fictional)',
            sourceTrace: 'FHIR Observation/obs-a1c-301 (LOINC 4548-4)'
          })
        }
      ]
    },
    provenanceMap: {
      'Patient/pat-301': 'FHIR Patient/pat-301 (birthDate, MRN)',
      'Practitioner/prac-301': 'FHIR Practitioner/prac-301 (NPI 1407825318)',
      'Coverage/cov-301': 'FHIR Coverage/cov-301 (SUB-9924108)',
      'Condition/cond-301': 'FHIR Condition/cond-301 (ICD-10-CM E66.01)',
      'MedicationRequest/medreq-301': 'FHIR MedicationRequest/medreq-301 (RxNorm 2553902)',
      'Observation/obs-bmi-301': 'FHIR Observation/obs-bmi-301 (LOINC 39156-5)',
      'Observation/obs-a1c-301': 'FHIR Observation/obs-a1c-301 (LOINC 4548-4)',
      'Task/task-handoff-301': 'FHIR Task/task-handoff-301'
    }
  },
  {
    id: 'elena-rostova-confirm',
    patientDisplay: 'Elena Rostova',
    specialty: 'Dermatology',
    therapyShort: 'Risankizumab 150 mg pen',
    protocolId: 'risankizumab-psoriasis',
    intakeChannel: 'HL7 v2.5.1 REF^I12',
    referenceDate: '2026-12-05',
    scenarioSummary: 'Palmar-plantar plaque psoriasis (BSA 2% on hands and feet) where methotrexate was stopped for partner pregnancy planning. Routes severity to clinician sign-off.',
    hl7Message: [
      'MSH|^~\\&|EHR_DERM|HARBORVIEW_DERM|INTAKE_HUB|BAY_SPECIALTY_RX|20261205091000||REF^I12^REF_I12|MSG-101|P|2.5.1',
      'RF1|P^Pending|R^Routine|DERM^Dermatology|WR^Written Report||REF-2026-101|20261205',
      'PRD|RP^Referring Provider|Chen^Maya^L^^MD|120 Harbor Blvd^^Clearwater^FL^33755||||1234567893^NPI',
      'PRD|RT^Referred To Provider|Alvarez^Mateo^^^PharmD|400 Bayshore Dr^^Tampa^FL^33606||||1528046133^NPI',
      'PID|1||MRN-40821^^^HARBORVIEW^MR||Rostova^Elena^M||19880614|F|||412 Palm Ave^^Dunedin^FL^34698',
      'IN1|1|meridian-strict^Meridian Commercial PPO|PAYER-MERIDIAN-01|Meridian Regional Health Plan||||||||20260101||||||||||||||||||||||||SUB-8849201',
      'DG1|1|I10|L40.0^Psoriasis vulgaris^ICD10CM|Plaque psoriasis of palms and soles|20261201|W',
      'ORC|NW|ORD-101|||SC||||20261205091000|||1234567893^Chen^Maya^^^^MD',
      'OBR|1|ORD-101||99204^Dermatology biologic initiation consult^CPT|||20261205',
      'RXO|2166041^Risankizumab-rzaa 150 mg/mL subcutaneous pen^RXNORM|150||mg^milligram^UCUM',
      'OBX|1|NM|59460-6^Psoriasis affected BSA^LN||2.0|%|<10|H|||F|||20261201',
      'OBX|2|CWE|71426-1^TB IGRA screen^LN||Negative||||||F|||20261025',
      'OBX|3|CWE|5196-1^Hepatitis B surface antigen^LN||Non-reactive||||||F|||20261025',
      'NTE|1|CLINICAL|PRIOR_THERAPY:agent=Methotrexate,status=contraindicated,reason=partner_pregnancy_planning,duration_weeks=0',
      'NTE|2|CLINICAL|SEVERITY:bsa_percent=2,high_impact_sites=hands+feet,level=palmar_plantar',
      'NTE|3|PACKET|pages_received=1+2+3+4,pages_expected=4,ocr_confidence=97,unread_line_pct=1,signature=signed,protocol=risankizumab-psoriasis'
    ].join('\n')
  },
  {
    id: 'tariq-almansoor-missing-page',
    patientDisplay: 'Tariq Al-Mansoor',
    specialty: 'Dermatology',
    therapyShort: 'Risankizumab 150 mg pen',
    protocolId: 'risankizumab-psoriasis',
    intakeChannel: 'HL7 v2.5.1 REF^I12 + Fax',
    referenceDate: '2026-12-05',
    scenarioSummary: 'Faxed referral received pages 1, 2, and 4 of 4 (page 3 missing). Keeps confirmed diagnosis, labs, and dated methotrexate trial intact while holding for page 3.',
    hl7Message: [
      'MSH|^~\\&|FAX_BRIDGE|PINELLAS_SKIN_CLINIC|INTAKE_HUB|BAY_SPECIALTY_RX|20261205092000||REF^I12^REF_I12|MSG-102|P|2.5.1',
      'RF1|P^Pending|A^ASAP|DERM^Dermatology|WR^Written Report||REF-2026-102|20261205',
      'PRD|RP^Referring Provider|Brooks^Hannah^^^MD|88 Gulfview Rd^^Largo^FL^33770||||1649217050^NPI',
      'PID|1||MRN-51904^^^PINELLAS_SKIN^MR||Al-Mansoor^Tariq||19761103|M|||905 Banyan Way^^Largo^FL^33771',
      'IN1|1|meridian-strict^Meridian Commercial PPO|PAYER-MERIDIAN-01|Meridian Regional Health Plan||||||||20260101||||||||||||||||||||||||SUB-7741039',
      'DG1|1|I10|L40.0^Psoriasis vulgaris^ICD10CM|Chronic plaque psoriasis|20261129|W',
      'ORC|NW|ORD-102|||SC||||20261205092000|||1649217050^Brooks^Hannah^^^^MD',
      'RXO|2166041^Risankizumab-rzaa 150 mg/mL subcutaneous pen^RXNORM|150||mg^milligram^UCUM',
      'OBX|1|NM|59460-6^Psoriasis affected BSA^LN||14.0|%|<10|H|||F|||20261129',
      'OBX|2|CWE|71426-1^TB IGRA screen^LN||Negative||||||F|||20261102',
      'OBX|3|CWE|5196-1^Hepatitis B surface antigen^LN||Non-reactive||||||F|||20261102',
      'NTE|1|CLINICAL|PRIOR_THERAPY:agent=Methotrexate 15 mg weekly,status=completed,start=2026-06-01,stop=2026-09-14,duration_weeks=15',
      'NTE|2|CLINICAL|SEVERITY:bsa_percent=14,level=moderate_to_severe',
      'NTE|3|PACKET|pages_received=1+2+4,pages_expected=4,ocr_confidence=95,unread_line_pct=2,signature=signed,protocol=risankizumab-psoriasis'
    ].join('\n')
  },
  {
    id: 'devon-takahashi-low-ocr',
    patientDisplay: 'Devon Takahashi',
    specialty: 'Rheumatology',
    therapyShort: 'Upadacitinib 15 mg tablet',
    protocolId: 'upadacitinib-rheumatology',
    intakeChannel: 'HL7 v2.5.1 ORM^O01 + Scan',
    referenceDate: '2026-12-05',
    scenarioSummary: 'Page 2 lab sheet scanned at 74% OCR confidence (19% unread lines). Blocks negative "does not meet" findings on unextracted HBsAg while preserving page 1 findings.',
    hl7Message: [
      'MSH|^~\\&|RHEUM_EHR|BAYSIDE_RHEUMATOLOGY|INTAKE_HUB|BAY_SPECIALTY_RX|20261205093500||ORM^O01^ORM_O01|MSG-103|P|2.5.1',
      'PID|1||MRN-66218^^^BAYSIDE_RHEUM^MR||Takahashi^Devon||19690418|M|||210 Cypress St^^Tampa^FL^33602',
      'IN1|1|meridian-strict^Meridian Commercial PPO|PAYER-MERIDIAN-01|Meridian Regional Health Plan||||||||20260101||||||||||||||||||||||||SUB-6612094',
      'DG1|1|I10|M05.79^Rheumatoid arthritis with rheumatoid factor^ICD10CM|Seropositive rheumatoid arthritis|20261202|W',
      'ORC|NW|ORD-103|||SC||||20261205093500|||1780634212^lin^Grace^^^^MD',
      'RXO|2196093^Upadacitinib 15 mg extended-release tablet^RXNORM|15||mg^milligram^UCUM',
      'OBX|1|CWE|71426-1^TB IGRA screen^LN||Negative||||||F|||20261018',
      'OBX|2|NM|1988-5^C-reactive protein^LN||24.6|mg/L|<5.0|H|||F|||20261125',
      'NTE|1|CLINICAL|PRIOR_THERAPY:agent=Adalimumab 40 mg biweekly,status=completed,start=2026-04-10,stop=2026-08-20,duration_weeks=18',
      'NTE|2|CLINICAL|SEVERITY:level=severe_active_synovitis',
      'NTE|3|PACKET|pages_received=1+2,pages_expected=2,ocr_confidence=74,unread_line_pct=19,signature=signed,protocol=upadacitinib-rheumatology'
    ].join('\n')
  },
  {
    id: 'marcus-vance-expired-lab',
    patientDisplay: 'Marcus Vance',
    specialty: 'Gastroenterology',
    therapyShort: 'Ustekinumab 90 mg syringe',
    protocolId: 'ustekinumab-crohns',
    intakeChannel: 'HL7 v2.5.1 ORM^O01',
    referenceDate: '2026-12-05',
    scenarioSummary: 'TB IGRA was collected 244 days ago (exceeds Meridian 180-day window, passes Pelican 365-day window) and prescriber signature is missing.',
    hl7Message: [
      'MSH|^~\\&|GI_CLINIC|GULF_GASTRO_GROUP|INTAKE_HUB|BAY_SPECIALTY_RX|20261205095000||ORM^O01^ORM_O01|MSG-104|P|2.5.1',
      'PID|1||MRN-88412^^^GULF_GI^MR||Vance^Marcus^D||19820909|M|||741 Magnolia Ave^^St Petersburg^FL^33701',
      'IN1|1|meridian-strict^Meridian Commercial PPO|PAYER-MERIDIAN-01|Meridian Regional Health Plan||||||||20260101||||||||||||||||||||||||SUB-5501982',
      'DG1|1|I10|K50.90^Crohn disease unspecified without complication^ICD10CM|Moderate to severe ileocolonic Crohn disease|20261130|W',
      'ORC|NW|ORD-104|||SC||||20261205095000|||1528046133^Alvarez^Mateo^^^^MD',
      'RXO|847083^Ustekinumab 90 mg/mL subcutaneous syringe^RXNORM|90||mg^milligram^UCUM',
      'OBX|1|CWE|71426-1^TB IGRA screen^LN||Negative||||||F|||20260405',
      'OBX|2|CWE|5196-1^Hepatitis B surface antigen^LN||Non-reactive||||||F|||20261107',
      'NTE|1|CLINICAL|PRIOR_THERAPY:agent=Adalimumab,status=completed,start=2026-05-01,stop=2026-09-04,duration_weeks=18',
      'NTE|2|CLINICAL|SEVERITY:level=moderate_to_severe_endoscopic_disease',
      'NTE|3|PACKET|pages_received=1+2+3,pages_expected=3,ocr_confidence=98,unread_line_pct=1,signature=unsigned,protocol=ustekinumab-crohns'
    ].join('\n')
  },
  {
    id: 'carmen-delgado-plan-sensitive',
    patientDisplay: 'Carmen Delgado',
    specialty: 'Neurology',
    therapyShort: 'Fremanezumab 225 mg autoinjector',
    protocolId: 'fremanezumab-neurology',
    intakeChannel: 'HL7 v2.5.1 REF^I12',
    referenceDate: '2026-12-05',
    scenarioSummary: 'Chart states "approx 44 yo" (birth year only) and "16 weeks on topiramate" without calendar start/stop dates. Uncertain on Meridian Strict, passes on Pelican Choice.',
    hl7Message: [
      'MSH|^~\\&|NEURO_EHR|SUNCOAST_NEUROLOGY|INTAKE_HUB|BAY_SPECIALTY_RX|20261205100500||REF^I12^REF_I12|MSG-105|P|2.5.1',
      'RF1|P^Pending|R^Routine|NEURO^Neurology|WR^Written Report||REF-2026-105|20261205',
      'PRD|RP^Referring Provider|Nair^Priya^^^MD|310 Citrus Park Blvd^^Tampa^FL^33625||||1407825318^NPI',
      'PID|1||MRN-30982^^^SUNCOAST_NEURO^MR||Delgado^Carmen||1982|F|||518 Bayview Ct^^Oldsmar^FL^34677',
      'IN1|1|meridian-strict^Meridian Commercial PPO|PAYER-MERIDIAN-01|Meridian Regional Health Plan||||||||20260101||||||||||||||||||||||||SUB-3320941',
      'DG1|1|I10|G43.709^Chronic migraine without aura not intractable^ICD10CM|Chronic migraine 16 headache days monthly|20261203|W',
      'ORC|NW|ORD-105|||SC||||20261205100500|||1407825318^Nair^Priya^^^^MD',
      'RXO|2058846^Fremanezumab-vfrm 225 mg/1.5 mL autoinjector^RXNORM|225||mg^milligram^UCUM',
      'NTE|1|CLINICAL|PRIOR_THERAPY:agent=Topiramate 100 mg daily,status=completed,duration_weeks=16',
      'NTE|2|CLINICAL|SEVERITY:migraine_days=16,level=chronic_migraine',
      'NTE|3|PACKET|pages_received=1+2,pages_expected=2,ocr_confidence=98,unread_line_pct=0,signature=signed,age_note=approx 44 yo female,protocol=fremanezumab-neurology'
    ].join('\n')
  },
  {
    id: 'owen-lindqvist-interface-defect',
    patientDisplay: 'Owen Lindqvist',
    specialty: 'Dermatology',
    therapyShort: 'Uncoded biologic order',
    protocolId: 'risankizumab-psoriasis',
    intakeChannel: 'HL7 v2.5.1 REF^I12 (Broken Export)',
    referenceDate: '2026-12-05',
    scenarioSummary: 'EHR export carries an invalid NPI check digit (1234567890), free-text medication without RxNorm coding, dangling Practitioner/prac-999 reference, and missing subscriber ID.',
    hl7Message: [
      'MSH|^~\\&|LEGACY_EHR|COASTAL_CLINIC|INTAKE_HUB|BAY_SPECIALTY_RX|20261205101500||REF^I12^REF_I12|MSG-106|P|2.5.1',
      'RF1|P^Pending|S^STAT|DERM^Dermatology|WR^Written Report||REF-2026-106|20261205',
      'PRD|RP^Referring Provider|Miller^Grant^^^MD|55 Causeway Blvd^^Dunedin^FL^34698||||1234567890^NPI',
      'PID|1||MRN-11904^^^COASTAL^MR||Lindqvist^Owen||19710214|M|||602 Harbor Dr^^Dunedin^FL^34698',
      'IN1|1|meridian-strict^Meridian Commercial PPO|PAYER-MERIDIAN-01|Meridian Regional Health Plan||||||||20260101||||||||||||||||||||||||',
      'DG1|1|I10|L40.0^Psoriasis vulgaris^ICD10CM|Plaque psoriasis|20261204|W',
      'ORC|NW|ORD-106|||SC||||20261205101500|||1234567890^Miller^Grant^^^^MD',
      'RXO|^Skyrizi starter pen free text^LOCAL|150||mg^milligram^UCUM',
      'OBX|1|NM|59460-6^Psoriasis affected BSA^LN||18.0|%|<10|H|||F|||20261204',
      'OBX|2|CWE|71426-1^TB IGRA screen^LN||Negative||||||F|||20261120',
      'OBX|3|CWE|5196-1^Hepatitis B surface antigen^LN||Non-reactive||||||F|||20261120',
      'NTE|1|CLINICAL|PRIOR_THERAPY:agent=Methotrexate,status=completed,start=2026-04-01,stop=2026-08-01,duration_weeks=17',
      'NTE|2|CLINICAL|SEVERITY:bsa_percent=18,level=severe',
      'NTE|3|PACKET|pages_received=1+2,pages_expected=2,ocr_confidence=99,unread_line_pct=0,signature=signed,broken_requester_ref=Practitioner/prac-999,protocol=risankizumab-psoriasis'
    ].join('\n')
  },
  {
    id: 'simone-beaulieu-provenance-gate',
    patientDisplay: 'Simone Beaulieu',
    specialty: 'Gastroenterology',
    therapyShort: 'Ustekinumab 90 mg syringe',
    protocolId: 'ustekinumab-crohns',
    intakeChannel: 'HL7 v2.5.1 REF^I12 + AI Quote',
    referenceDate: '2026-12-05',
    scenarioSummary: 'Clinical thresholds appear met, yet step therapy relies on an unconfirmed OCR model quote, severity uses drifted definition v2025.3, and coverage provenance expired.',
    hl7Message: [
      'MSH|^~\\&|GI_EHR|SARASOTA_DIGESTIVE|INTAKE_HUB|BAY_SPECIALTY_RX|20261205102500||REF^I12^REF_I12|MSG-107|P|2.5.1',
      'RF1|P^Pending|R^Routine|GI^Gastroenterology|WR^Written Report||REF-2026-107|20261205',
      'PRD|RP^Referring Provider|Moreau^Claire^^^MD|220 Osprey Ave^^Sarasota^FL^34236||||1891745204^NPI',
      'PID|1||MRN-94510^^^SARASOTA_GI^MR||Beaulieu^Simone^R||19850719|F|||814 Harbor Point Rd^^Sarasota^FL^34236',
      'IN1|1|meridian-strict^Meridian Commercial PPO|PAYER-MERIDIAN-01|Meridian Regional Health Plan||||||||20260101||||||||||||||||||||||||SUB-4491027',
      'DG1|1|I10|K50.00^Crohn disease of small intestine without complication^ICD10CM|Moderate to severe ileal Crohn disease|20261201|W',
      'ORC|NW|ORD-107|||SC||||20261205102500|||1891745204^Moreau^Claire^^^^MD',
      'OBR|1|ORD-107||99204^Gastroenterology biologic initiation consult^CPT|||20261205',
      'RXO|847083^Ustekinumab 90 mg/mL subcutaneous syringe^RXNORM|90||mg^milligram^UCUM',
      'OBX|1|CWE|71426-1^TB IGRA screen^LN||Negative||||||F|||20261118',
      'OBX|2|CWE|5196-1^Hepatitis B surface antigen^LN||Non-reactive||||||F|||20261118',
      'NTE|1|CLINICAL|PRIOR_THERAPY:agent=Adalimumab 40 mg biweekly,status=completed,start=2026-05-10,stop=2026-09-20,duration_weeks=19',
      'NTE|2|CLINICAL|SEVERITY:level=moderate_to_severe_ileal_disease',
      'NTE|3|PACKET|pages_received=1+2,pages_expected=2,ocr_confidence=96,unread_line_pct=1,signature=signed,protocol=ustekinumab-crohns',
      'NTE|4|PROVENANCE|domain=step-therapy,mode=ocr_model_quote,def_version=2026.2,recorded=20261204,freshness_days=365,author=Attachment LLM Quote Extractor',
      'NTE|5|PROVENANCE|domain=disease-severity,mode=ehr_extract,def_version=2025.3,recorded=20261125,freshness_days=90,author=Legacy GI Scoring Form',
      'NTE|6|PROVENANCE|domain=coverage-eligibility,mode=claim_feed,def_version=2026.1,recorded=20260915,freshness_days=30,author=Stale Batch 271 Cache'
    ].join('\n')
  }
];

export function getCaseById(caseId) {
  return SYNTHETIC_CASES.find((c) => c.id === caseId) || SYNTHETIC_CASES[0];
}

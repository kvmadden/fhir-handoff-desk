// HL7 FHIR R4 Provenance builder, parser, and Definition-Steward Gating engine.
// Records how each clinical or coverage fact was established, which steward and canonical
// definition version governed it, and its explicit freshness and expiry window.

import { CODE_SYSTEMS, PROFILES } from './terminology.js';
import { sha256Hex } from './sha256.js';

const EXT_BASE = 'https://kvmadden.github.io/fhir-handoff-desk/StructureDefinition/provenance-';

export const PROVENANCE_EXTENSIONS = Object.freeze({
  FACT_DOMAIN: `${EXT_BASE}fact-domain`,
  DEFINITION_ID: `${EXT_BASE}definition-id`,
  DEFINITION_VERSION: `${EXT_BASE}definition-version`,
  DEFINITION_STEWARD: `${EXT_BASE}definition-steward`,
  FRESHNESS_DAYS: `${EXT_BASE}freshness-window-days`,
  EXPIRES_ON: `${EXT_BASE}expires-on`
});

export const PROVENANCE_MODES = Object.freeze({
  claim_feed: {
    code: 'claim_feed',
    label: 'Adjudicated claim feed',
    trustedForAutomation: true,
    requiresHumanReview: false
  },
  ehr_extract: {
    code: 'ehr_extract',
    label: 'Structured EHR extract',
    trustedForAutomation: true,
    requiresHumanReview: false
  },
  ocr_model_quote: {
    code: 'ocr_model_quote',
    label: 'OCR or model quote',
    trustedForAutomation: false,
    requiresHumanReview: true
  },
  clinician_confirmed: {
    code: 'clinician_confirmed',
    label: 'Clinician confirmed',
    trustedForAutomation: true,
    requiresHumanReview: false
  }
});

export const DEFINITION_STEWARD_REGISTRY = Object.freeze({
  'coverage-eligibility': {
    domain: 'coverage-eligibility',
    definitionId: 'def-member-coverage',
    label: 'Active member coverage and benefit eligibility',
    canonicalVersion: '2026.1',
    steward: 'Payer Enrollment and Eligibility Steward',
    defaultFreshnessDays: 30
  },
  'clinical-indication': {
    domain: 'clinical-indication',
    definitionId: 'def-covered-indication',
    label: 'Covered ICD-10-CM diagnosis indication',
    canonicalVersion: '2026.2',
    steward: 'Medical Coding and Coverage Steward',
    defaultFreshnessDays: 365
  },
  'disease-severity': {
    domain: 'disease-severity',
    definitionId: 'def-disease-severity',
    label: 'Disease severity and functional site grading',
    canonicalVersion: '2026.2',
    steward: 'Specialty Utilization Management Steward',
    defaultFreshnessDays: 90
  },
  'step-therapy': {
    domain: 'step-therapy',
    definitionId: 'def-step-therapy-exposure',
    label: 'Step-therapy trial and contraindication history',
    canonicalVersion: '2026.2',
    steward: 'Clinical Pharmacy Policy Steward',
    defaultFreshnessDays: 365
  },
  'safety-labs': {
    domain: 'safety-labs',
    definitionId: 'def-baseline-safety-labs',
    label: 'Baseline infectious and metabolic safety labs',
    canonicalVersion: '2026.2',
    steward: 'Clinical Laboratory Standards Steward',
    defaultFreshnessDays: 365
  }
});

export function addDaysIso(isoDate, days) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(isoDate || ''))) return null;
  const baseMs = Date.parse(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(baseMs)) return null;
  const target = new Date(baseMs + Number(days) * 86400000);
  return target.toISOString().slice(0, 10);
}

export function daysBetweenIso(earlierIso, laterIso) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(earlierIso || '')) || !/^\d{4}-\d{2}-\d{2}$/.test(String(laterIso || ''))) {
    return null;
  }
  const d1 = Date.parse(`${earlierIso}T00:00:00Z`);
  const d2 = Date.parse(`${laterIso}T00:00:00Z`);
  if (Number.isNaN(d1) || Number.isNaN(d2)) return null;
  return Math.round((d2 - d1) / 86400000);
}

export function buildProvenanceResource({
  id,
  targetRefs,
  factDomain,
  mode = 'ehr_extract',
  definitionId,
  definitionVersion,
  steward,
  occurredDate,
  recordedTimestamp,
  freshnessDays,
  authorRef,
  authorDisplay = 'Structured EHR Interface',
  sourceTrace = 'FHIR Bundle entry',
  targetSha256
}) {
  const canonical = DEFINITION_STEWARD_REGISTRY[factDomain] || DEFINITION_STEWARD_REGISTRY['clinical-indication'];
  const resolvedDefId = definitionId || canonical.definitionId;
  const resolvedVersion = definitionVersion || canonical.canonicalVersion;
  const resolvedSteward = steward !== undefined ? steward : canonical.steward;
  const resolvedWindow = Number(freshnessDays ?? canonical.defaultFreshnessDays);
  const resolvedOccurred = occurredDate || (recordedTimestamp ? recordedTimestamp.slice(0, 10) : '2026-12-05');
  const expiresOn = addDaysIso(resolvedOccurred, resolvedWindow);
  const resolvedSha256 = targetSha256 || `sha256:${sha256Hex(`${resolvedDefId}|${resolvedVersion}|${sourceTrace}`)}`;
  const modeMeta = PROVENANCE_MODES[mode] || {
    code: mode,
    label: String(mode || 'unrecognized')
  };

  const targets = (Array.isArray(targetRefs) ? targetRefs : [targetRefs])
    .filter(Boolean)
    .map((ref) => ({ reference: ref }));

  return {
    resourceType: 'Provenance',
    id,
    meta: {
      profile: [PROFILES.US_CORE_PROVENANCE]
    },
    target: targets,
    occurredDateTime: resolvedOccurred,
    recorded: recordedTimestamp || `${resolvedOccurred}T09:30:00Z`,
    policy: [`urn:fhir-handoff-desk:definition:${resolvedDefId}@${resolvedVersion}`],
    activity: {
      coding: [
        {
          system: CODE_SYSTEMS.PROVENANCE_MODE,
          code: modeMeta.code,
          display: modeMeta.label
        }
      ]
    },
    agent: [
      {
        type: {
          coding: [
            {
              system: CODE_SYSTEMS.PROVENANCE_PARTICIPANT_TYPE,
              code: 'author',
              display: 'Author'
            }
          ]
        },
        who: authorRef
          ? { reference: authorRef, display: authorDisplay }
          : { display: authorDisplay }
      },
      {
        type: {
          coding: [
            {
              system: CODE_SYSTEMS.PROVENANCE_PARTICIPANT_TYPE,
              code: 'custodian',
              display: 'Definition Steward'
            }
          ]
        },
        who: { display: resolvedSteward || 'Unassigned Steward' }
      }
    ],
    entity: [
      {
        role: 'source',
        what: {
          display: sourceTrace,
          identifier: {
            system: 'urn:pa-desk:sha256-target',
            value: resolvedSha256
          }
        }
      }
    ],
    extension: [
      { url: PROVENANCE_EXTENSIONS.FACT_DOMAIN, valueCode: factDomain },
      { url: PROVENANCE_EXTENSIONS.DEFINITION_ID, valueCode: resolvedDefId },
      { url: PROVENANCE_EXTENSIONS.DEFINITION_VERSION, valueString: resolvedVersion },
      { url: PROVENANCE_EXTENSIONS.DEFINITION_STEWARD, valueString: resolvedSteward },
      { url: PROVENANCE_EXTENSIONS.FRESHNESS_DAYS, valueInteger: resolvedWindow },
      ...(expiresOn ? [{ url: PROVENANCE_EXTENSIONS.EXPIRES_ON, valueDate: expiresOn }] : [])
    ]
  };
}

export function parseProvenanceResource(prov) {
  if (!prov || prov.resourceType !== 'Provenance') return null;
  const extMap = {};
  for (const ext of prov.extension || []) {
    extMap[ext.url] =
      ext.valueCode ?? ext.valueString ?? ext.valueInteger ?? ext.valueDate ?? null;
  }

  const modeCoding = prov.activity?.coding?.[0] || {};
  const custodianAgent = (prov.agent || []).find(
    (a) => a.type?.coding?.[0]?.code === 'custodian'
  );
  const authorAgent = (prov.agent || []).find(
    (a) => a.type?.coding?.[0]?.code === 'author'
  );
  const occurredDate = prov.occurredDateTime ? String(prov.occurredDateTime).slice(0, 10) : null;
  const freshnessDays =
    extMap[PROVENANCE_EXTENSIONS.FRESHNESS_DAYS] !== undefined &&
    extMap[PROVENANCE_EXTENSIONS.FRESHNESS_DAYS] !== null
      ? Number(extMap[PROVENANCE_EXTENSIONS.FRESHNESS_DAYS])
      : null;
  const expiresOn =
    extMap[PROVENANCE_EXTENSIONS.EXPIRES_ON] ||
    (occurredDate && freshnessDays !== null ? addDaysIso(occurredDate, freshnessDays) : null);

  return {
    id: prov.id,
    targetRefs: (prov.target || []).map((t) => t.reference).filter(Boolean),
    factDomain: extMap[PROVENANCE_EXTENSIONS.FACT_DOMAIN] || null,
    definitionId: extMap[PROVENANCE_EXTENSIONS.DEFINITION_ID] || null,
    definitionVersion: extMap[PROVENANCE_EXTENSIONS.DEFINITION_VERSION] || null,
    steward:
      extMap[PROVENANCE_EXTENSIONS.DEFINITION_STEWARD] ??
      custodianAgent?.who?.display ??
      '',
    mode: modeCoding.code || 'unknown',
    modeLabel: PROVENANCE_MODES[modeCoding.code]?.label || modeCoding.display || 'Unverified mode',
    occurredDate,
    recorded: prov.recorded || null,
    freshnessDays,
    expiresOn,
    authorDisplay: authorAgent?.who?.display || authorAgent?.who?.reference || 'Unknown source',
    sourceTrace: prov.entity?.[0]?.what?.display || `Provenance/${prov.id}`,
    targetSha256: prov.entity?.[0]?.what?.identifier?.value || null
  };
}

function inferDomainFromTargets(targetRefs) {
  for (const ref of targetRefs) {
    if (ref.startsWith('Coverage/')) return 'coverage-eligibility';
    if (ref.startsWith('Condition/')) return 'clinical-indication';
    if (ref.startsWith('Observation/')) return 'safety-labs';
    if (ref.startsWith('QuestionnaireResponse/')) return 'step-therapy';
  }
  return null;
}

export function evaluateBundleProvenance(bundle, options = {}) {
  const referenceDate = options.referenceDate || '2026-12-05';
  const protocol = options.protocol || { requiredLabs: [] };
  const resources = (bundle?.entry || []).map((e) => e?.resource).filter(Boolean);
  const observations = resources.filter((r) => r.resourceType === 'Observation');
  const rawProvenance = resources.filter((r) => r.resourceType === 'Provenance');
  const parsedRecords = rawProvenance.map(parseProvenanceResource).filter(Boolean);

  const requiredDomains = [
    'coverage-eligibility',
    'clinical-indication',
    'disease-severity',
    'step-therapy',
    ...(protocol.requiredLabs?.length > 0 || observations.length > 0 ? ['safety-labs'] : [])
  ];

  const provenanceChecks = [];
  const domainRecords = [];

  for (const domain of requiredDomains) {
    const canonical = DEFINITION_STEWARD_REGISTRY[domain];
    const matching = parsedRecords.filter(
      (r) => (r.factDomain || inferDomainFromTargets(r.targetRefs)) === domain
    );

    if (matching.length === 0) {
      provenanceChecks.push({
        id: `prov-${domain}`,
        domain,
        label: `${canonical.label} provenance`,
        status: 'missing_provenance',
        blocksAutomation: true,
        gateReasons: ['missing_provenance'],
        mode: 'missing',
        modeLabel: 'Missing Provenance',
        steward: canonical.steward,
        canonicalVersion: canonical.canonicalVersion,
        observedVersion: null,
        freshness: { elapsedDays: null, freshnessDays: canonical.defaultFreshnessDays, expiresOn: null },
        detail: `No linked FHIR R4 Provenance resource records how ${canonical.label.toLowerCase()} was established under ${canonical.steward} (v${canonical.canonicalVersion}). Routed to human review.`,
        sourceTrace: 'Bundle.entry[Provenance]'
      });
      continue;
    }

    // Evaluate every Provenance record covering this domain (e.g. multiple safety labs)
    const gateReasons = [];
    const detailNotes = [];
    let worstRecord = matching[0];
    let maxElapsed = null;
    let windowDays = matching[0].freshnessDays ?? canonical.defaultFreshnessDays;
    let earliestExpiry = matching[0].expiresOn;

    for (const rec of matching) {
      const modeSpec = PROVENANCE_MODES[rec.mode];
      const elapsed = rec.occurredDate ? daysBetweenIso(rec.occurredDate, referenceDate) : null;
      const maxWin = rec.freshnessDays ?? canonical.defaultFreshnessDays;

      if (elapsed !== null && (maxElapsed === null || elapsed > maxElapsed)) {
        maxElapsed = elapsed;
        windowDays = maxWin;
        earliestExpiry = rec.expiresOn;
      }

      if (!modeSpec || !modeSpec.trustedForAutomation) {
        if (!gateReasons.includes('unconfirmed_provenance')) {
          gateReasons.push('unconfirmed_provenance');
        }
        worstRecord = rec;
        detailNotes.push(
          `Established via ${rec.modeLabel} (${rec.mode}) without clinician confirmation.`
        );
      }

      if (
        rec.definitionVersion !== canonical.canonicalVersion ||
        !rec.steward ||
        rec.steward !== canonical.steward
      ) {
        if (!gateReasons.includes('definition_drift')) {
          gateReasons.push('definition_drift');
        }
        worstRecord = rec;
        if (rec.definitionVersion !== canonical.canonicalVersion) {
          detailNotes.push(
            `Definition version ${rec.definitionVersion || 'unspecified'} drifted from active v${canonical.canonicalVersion} owned by ${canonical.steward}.`
          );
        } else {
          detailNotes.push(
            `Definition steward "${rec.steward || 'unassigned'}" does not match governed owner ${canonical.steward}.`
          );
        }
      }

      if (elapsed === null || elapsed < 0 || elapsed > maxWin) {
        if (!gateReasons.includes('expired_provenance')) {
          gateReasons.push('expired_provenance');
        }
        worstRecord = rec;
        if (elapsed === null || elapsed < 0) {
          detailNotes.push('Provenance occurredDateTime is missing or invalid for freshness verification.');
        } else {
          detailNotes.push(
            `Provenance recorded ${rec.occurredDate} is ${elapsed} days old (expired ${rec.expiresOn}, exceeding ${maxWin}-day freshness window by ${elapsed - maxWin} days).`
          );
        }
      }
    }

    domainRecords.push(...matching);

    if (gateReasons.length === 0) {
      const primary = matching[0];
      provenanceChecks.push({
        id: `prov-${domain}`,
        domain,
        label: `${canonical.label} provenance`,
        status: 'verified',
        blocksAutomation: false,
        gateReasons: [],
        mode: primary.mode,
        modeLabel: primary.modeLabel,
        steward: canonical.steward,
        canonicalVersion: canonical.canonicalVersion,
        observedVersion: primary.definitionVersion,
        freshness: {
          elapsedDays: maxElapsed ?? 0,
          freshnessDays: windowDays,
          expiresOn: earliestExpiry
        },
        detail: `Verified via ${primary.modeLabel} (${primary.mode}) under ${canonical.steward} v${canonical.canonicalVersion}. Fresh through ${earliestExpiry} (${maxElapsed ?? 0}d of ${windowDays}d window used).`,
        sourceTrace: primary.sourceTrace
      });
    } else {
      // Deterministic primary failure status priority: unconfirmed -> drift -> expired
      const primaryStatus = gateReasons.includes('unconfirmed_provenance')
        ? 'unconfirmed_provenance'
        : gateReasons.includes('definition_drift')
          ? 'definition_drift'
          : 'expired_provenance';

      provenanceChecks.push({
        id: `prov-${domain}`,
        domain,
        label: `${canonical.label} provenance`,
        status: primaryStatus,
        blocksAutomation: true,
        gateReasons,
        mode: worstRecord.mode,
        modeLabel: worstRecord.modeLabel,
        steward: worstRecord.steward || canonical.steward,
        canonicalVersion: canonical.canonicalVersion,
        observedVersion: worstRecord.definitionVersion,
        freshness: {
          elapsedDays: maxElapsed,
          freshnessDays: windowDays,
          expiresOn: earliestExpiry
        },
        detail: `${detailNotes.join(' ')} Downstream automation is blocked and routed to human review.`,
        sourceTrace: worstRecord.sourceTrace
      });
    }
  }

  const blockingChecks = provenanceChecks.filter((c) => c.blocksAutomation);
  return {
    provenanceChecks,
    provenanceRecords: parsedRecords,
    blockingChecks,
    allVerified: blockingChecks.length === 0,
    counts: {
      verified: provenanceChecks.length - blockingChecks.length,
      total: provenanceChecks.length,
      blocked: blockingChecks.length
    }
  };
}

export function applyHumanProvenanceAttestation(bundle, options = {}) {
  const referenceDate = options.referenceDate || '2026-12-05';
  const reviewerDisplay = options.reviewerDisplay || 'Reviewing Clinical Pharmacist (Human Attestation)';
  const cloned = structuredClone(bundle);

  cloned.entry = (cloned.entry || []).map((entry) => {
    const res = entry?.resource;
    if (!res || res.resourceType !== 'Provenance') return entry;
    const parsed = parseProvenanceResource(res);
    if (!parsed) return entry;
    const domain = parsed.factDomain || inferDomainFromTargets(parsed.targetRefs) || 'clinical-indication';
    const canonical = DEFINITION_STEWARD_REGISTRY[domain] || DEFINITION_STEWARD_REGISTRY['clinical-indication'];

    const needsUpgrade =
      !PROVENANCE_MODES[parsed.mode]?.trustedForAutomation ||
      parsed.definitionVersion !== canonical.canonicalVersion ||
      parsed.steward !== canonical.steward ||
      (parsed.occurredDate ? (daysBetweenIso(parsed.occurredDate, referenceDate) ?? 9999) > (parsed.freshnessDays ?? canonical.defaultFreshnessDays) : true);

    if (!needsUpgrade) return entry;

    const upgraded = buildProvenanceResource({
      id: res.id,
      targetRefs: parsed.targetRefs,
      factDomain: domain,
      mode: 'clinician_confirmed',
      definitionId: canonical.definitionId,
      definitionVersion: canonical.canonicalVersion,
      steward: canonical.steward,
      occurredDate: referenceDate,
      recordedTimestamp: `${referenceDate}T10:15:00Z`,
      freshnessDays: canonical.defaultFreshnessDays,
      authorDisplay: reviewerDisplay,
      sourceTrace: `${parsed.sourceTrace} -> Human review attestation`
    });
    return { ...entry, resource: upgraded };
  });

  return cloned;
}

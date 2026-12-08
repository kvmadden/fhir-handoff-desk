// Gate 2: tie each fictional plan criterion to an exact quote in the screened chart.
// The quote check is not copied here. It is verifyVerbatimSpan from Prior Auth Evidence
// Review, and the routing totals are that repo's published eval/portfolio-aggregate.json,
// both vendored at the commit pinned in vendor.json by scripts/sync-vendor.mjs.
// What stays in this file is the desk's own fixture reading: which labeled fax line answers
// each fictional criterion, and when to hold it for a pharmacist.
// Synthetic research rules only, not clinical coverage advice.

import { assertSendable } from './redaction.js';
import { sha256Hex } from './sha256.js';
import { verifyVerbatimSpan as ownerVerifyVerbatimSpan } from '../vendor/prior-auth-evidence-review/selectiveAbstention.mjs';
import evidenceAggregate from '../vendor/prior-auth-evidence-review/portfolio-aggregate.js';

function routingBenchmarkFrom({ bench }) {
  const r = bench.routing;
  const pct = (k) => Math.round((1000 * k) / r.calls) / 10;
  return Object.freeze({
    source: 'kvmadden/prior-auth-evidence-review eval/portfolio-aggregate.json',
    design: r.design,
    totalCalls: r.calls,
    syntheticPackets: bench.totals.packets,
    criteriaPerPacket: r.calls / bench.totals.packets,
    autoAssembledCalls: r.autoDecided,
    autoAssembledPct: pct(r.autoDecided),
    autoAssembledDisplayPct: Math.round(pct(r.autoDecided)),
    silentCoverageErrors: r.silent,
    routedToClinicianCalls: r.desk,
    routedToClinicianPct: pct(r.desk),
    routedToClinicianDisplayPct: Math.round(pct(r.desk)),
    pharmacistRulingsOnDesk: r.rulingsOnDesk,
    readerAloneSilentErrors: r.readerAloneSilent,
    alwaysFoundCorrect: bench.totals.alwaysFound,
    alwaysFoundSilentErrors: r.calls - bench.totals.alwaysFound
  });
}

// Read from the owner's published aggregate, never typed in here.
export const ROUTING_EVAL_120_BENCHMARK = routingBenchmarkFrom(evidenceAggregate);

export const EVIDENCE_CRITERIA_PROFILES = Object.freeze({
  'glp1-cardiometabolic': Object.freeze({
    id: 'glp1-cardiometabolic',
    title: 'GLP-1 / Cardiometabolic Prior Auth Criteria (Fictional)',
    criteria: Object.freeze([
      Object.freeze({
        id: 'specialist-diagnosis',
        label: 'Specialist Diagnosis',
        requirement: 'Documented cardiometabolic or type 2 diabetes indication with specialist code',
        coding: 'ICD-10-CM E11.65 / E66.01 · SNOMED CT 44054006',
        patterns: [
          /Diagnosis:\s*[^\n]+/i,
          /(?:Type 2 diabetes|Obesity with weight-related hypertension)[^\n.]*/i
        ]
      }),
      Object.freeze({
        id: 'prior-metformin',
        label: 'Prior Metformin >=90d',
        requirement: 'Documented >=90-day Metformin or structured step trial with dates, or intolerance',
        coding: 'RxNorm 860975 (Metformin) · Step duration >=90d',
        patterns: [
          /Prior [Tt]herapy:\s*[^\n]+/i,
          /Metformin\s+\d+\s*mg\s*(?:BID|daily)[^\n.]*/i,
          /Structured nutrition and activity program[^\n.]*/i
        ],
        checkConflictingOrUndated: true
      }),
      Object.freeze({
        id: 'recent-hba1c-lab',
        label: 'Recent HbA1c / Lab',
        requirement: 'HbA1c, eGFR, BMI, or LDL-C documented within plan lookback window',
        coding: 'LOINC 4548-4 (HbA1c) · LOINC 48642-3 (eGFR) · LOINC 13457-7 (LDL-C)',
        patterns: [
          /Labs?:\s*[^\n]+/i,
          /HbA1c\s+\d+(?:\.\d+)?%[^\n.]*/i
        ],
        sensitiveToLowOcr: true
      }),
      Object.freeze({
        id: 'contraindication-screen',
        label: 'Contraindication Screen',
        requirement: 'Medullary thyroid / MEN2 and pancreatitis safety screen documented',
        coding: 'SNOMED CT 182964004 · Safety attestation',
        patterns: [
          /Contraindication [Ss]creen:\s*[^\n]+/i,
          /Safety [Ss]creen:\s*[^\n]+/i
        ],
        sensitiveToLowOcr: true
      })
    ])
  }),
  'biologic-immunology': Object.freeze({
    id: 'biologic-immunology',
    title: 'Specialty Biologic / Immunology Prior Auth Criteria (Fictional)',
    criteria: Object.freeze([
      Object.freeze({
        id: 'specialist-diagnosis',
        label: 'Specialist Diagnosis',
        requirement: 'Specialist-confirmed plaque psoriasis, atopic dermatitis, IBD, RA, or migraine',
        coding: 'ICD-10-CM L40.0 / L20.89 / K50.00 · SNOMED CT 24079001',
        patterns: [
          /Diagnosis:\s*[^\n]+/i,
          /(?:Severe atopic dermatitis|Moderate-to-severe plaque psoriasis|Ileal Crohn disease|Seropositive rheumatoid arthritis|Chronic migraine)[^\n.]*/i
        ]
      }),
      Object.freeze({
        id: 'prior-step-therapy',
        label: 'Prior Step Therapy >=8-12w',
        requirement: 'Documented conventional step trial (Metformin, Tacrolimus, Methotrexate, or Topiramate) or contraindication',
        coding: 'RxNorm step-therapy lineage · Dated duration check',
        patterns: [
          /Prior [Tt]herapy:\s*[^\n]+/i,
          /Completed\s+\d+-week[^\n.]*/i
        ],
        checkConflictingOrUndated: true
      }),
      Object.freeze({
        id: 'recent-lab-severity',
        label: 'Recent Lab & Severity',
        requirement: 'Severity index (PASI, EASI, BSA) plus metabolic or baseline lab panel within window',
        coding: 'LOINC 4548-4 · LOINC 59460-6 · PASI / EASI / LDL-C',
        patterns: [
          /Labs?(?:\s+&\s+Severity)?:\s*[^\n]+/i,
          /(?:PASI\s+\d+(?:\.\d+)?|EASI\s+\d+(?:\.\d+)?|BSA\s+\d+(?:\.\d+)?%)[^\n]*/i
        ]
      }),
      Object.freeze({
        id: 'contraindication-screen',
        label: 'Contraindication & TB/HBV Screen',
        requirement: 'Pre-biologic TB IGRA and Hepatitis B surface antigen screen with legible date',
        coding: 'LOINC 71426-1 (TB IGRA) · LOINC 5196-1 (HBsAg)',
        patterns: [
          /Contraindication [Ss]creen:\s*[^\n]+/i,
          /Safety [Ss]creen:\s*[^\n]+/i
        ],
        sensitiveToLowOcr: true
      })
    ])
  }),
  'pcsk9-lipid': Object.freeze({
    id: 'pcsk9-lipid',
    title: 'PCSK9 Inhibitor Lipid Prior Auth Criteria (Fictional)',
    criteria: Object.freeze([
      Object.freeze({
        id: 'specialist-diagnosis',
        label: 'Specialist Diagnosis',
        requirement: 'Established ASCVD or familial hypercholesterolemia documented',
        coding: 'ICD-10-CM I25.10 / E78.01 · SNOMED CT 414545008',
        patterns: [/Diagnosis:\s*[^\n]+/i]
      }),
      Object.freeze({
        id: 'prior-statin',
        label: 'Prior High-Intensity Statin >=90d',
        requirement: 'Atorvastatin or Rosuvastatin >=90-day trial or documented statin intolerance',
        coding: 'RxNorm 617311 (Atorvastatin 40mg)',
        patterns: [/Prior [Tt]herapy:\s*[^\n]+/i],
        checkConflictingOrUndated: true
      }),
      Object.freeze({
        id: 'recent-ldlc-lab',
        label: 'Recent LDL-C >=70 mg/dL',
        requirement: 'LDL-C lab documented within 180 days before request',
        coding: 'LOINC 13457-7 (LDL-C)',
        patterns: [/Labs?:\s*[^\n]+/i, /LDL-C\s+\d+\s*mg\/dL[^\n.]*/i],
        sensitiveToLowOcr: true
      }),
      Object.freeze({
        id: 'contraindication-screen',
        label: 'Contraindication Screen',
        requirement: 'Hypersensitivity screen and concurrent therapy check documented',
        coding: 'SNOMED CT 419199007 · Safety check',
        patterns: [/Contraindication [Ss]creen:\s*[^\n]+/i, /Safety [Ss]creen:\s*[^\n]+/i],
        sensitiveToLowOcr: true
      })
    ])
  })
});

/**
 * Verifies that a proposed quote reproduces exactly at [startOffset, endOffset) in the screened text,
 * using Prior Auth Evidence Review's verifier with whitespace normalization off. Adds the SHA-256
 * digest the desk's FHIR Provenance records carry.
 */
export function verifyVerbatimSpan(scrubbedText, quote, startOffset, endOffset) {
  const check = ownerVerifyVerbatimSpan(scrubbedText, quote, startOffset, endOffset, {
    allowWhitespaceNormalization: false
  });
  if (!check.valid || !check.exactMatch) return { valid: false, reason: check.reason || 'span_mismatch' };
  return { valid: true, reason: 'verified_verbatim', sha256: `sha256:${sha256Hex(quote)}` };
}

/**
 * Maps plan coverage criteria against a Gate 1 PHI-scrubbed clinical chart note.
 * Enforces assertSendable(gateResult) upstream so unredacted or faulted notes cannot enter Gate 2.
 */
export function mapChartEvidence(gateResult, options = {}) {
  try {
    assertSendable(gateResult);
  } catch (err) {
    return {
      status: 'blocked_by_redactor',
      blocked: true,
      errorName: err.name || 'RedactionBlockedError',
      profileId: options.criteriaProfileId || 'biologic-immunology',
      ocrConfidence: options.ocrConfidence ?? 100,
      missingPages: options.missingPages || [],
      criteria: [],
      counts: { found: 0, review: 0, total: 0 },
      routingDecision: 'blocked',
      benchmark: ROUTING_EVAL_120_BENCHMARK
    };
  }

  const scrubbedText = gateResult.text;
  const profileId =
    options.criteriaProfileId && EVIDENCE_CRITERIA_PROFILES[options.criteriaProfileId]
      ? options.criteriaProfileId
      : 'biologic-immunology';
  const profile = EVIDENCE_CRITERIA_PROFILES[profileId];

  const ocrConfidence = Number(options.ocrConfidence ?? 98);
  const lowOcr = ocrConfidence < 80;
  const missingPages = Array.isArray(options.missingPages) ? options.missingPages : [];
  const hasConflictingDates = Boolean(options.conflictingDates);
  const hasUndatedTrial = Boolean(options.undatedTrial);

  const mappedCriteria = profile.criteria.map((rule) => {
    let matchedText = null;
    let startOffset = -1;
    let endOffset = -1;

    for (const pat of rule.patterns) {
      const re = new RegExp(pat.source, pat.flags.replace('g', ''));
      const m = re.exec(scrubbedText);
      if (m && m[0]) {
        matchedText = m[0].trim();
        startOffset = scrubbedText.indexOf(matchedText, m.index);
        endOffset = startOffset + matchedText.length;
        break;
      }
    }

    const spanCheck =
      matchedText !== null
        ? verifyVerbatimSpan(scrubbedText, matchedText, startOffset, endOffset)
        : { valid: false, reason: 'not_found_in_scrubbed_chart', sha256: null };

    const quoteHasBlurryMarker =
      matchedText !== null && /blurry|illegible|unreadable|<\s*80%\s*ocr|74%\s*ocr/i.test(matchedText);
    const quoteHasConflictMarker =
      matchedText !== null && /conflict|undated|approx|unclear\s+duration|expired/i.test(matchedText);

    // Case 1: Blurry OCR (<80%) or missing fax page on safety/lab item -> Amber HOLD, never hallucinate
    if (
      (rule.sensitiveToLowOcr && (lowOcr || quoteHasBlurryMarker)) ||
      (!spanCheck.valid && (lowOcr || missingPages.length > 0))
    ) {
      const holdReason = lowOcr || quoteHasBlurryMarker
        ? `Scan legibility is ${ocrConfidence}% (<80% OCR threshold). Held in Amber for clear lab re-scan instead of guessing or denying.`
        : `Fax packet is missing page ${missingPages.join(', ')}. Held in Amber for missing page instead of guessing.`;

      return {
        id: rule.id,
        label: rule.label,
        requirement: rule.requirement,
        coding: rule.coding,
        status: 'needs_review',
        badgeLabel: lowOcr || quoteHasBlurryMarker ? `Hold · ${ocrConfidence}% OCR` : `Hold · Missing p.${missingPages.join(',')}`,
        verbatimQuote: spanCheck.valid ? matchedText : null,
        startOffset: spanCheck.valid ? startOffset : null,
        endOffset: spanCheck.valid ? endOffset : null,
        quoteVerified: spanCheck.valid,
        quoteSha256: spanCheck.sha256 || null,
        holdReason
      };
    }

    // Case 2: Conflicting dates or undated trial duration -> Amber HOLD for pharmacist desk
    if (rule.checkConflictingOrUndated && (hasConflictingDates || hasUndatedTrial || quoteHasConflictMarker)) {

      return {
        id: rule.id,
        label: rule.label,
        requirement: rule.requirement,
        coding: rule.coding,
        status: 'needs_review',
        badgeLabel: 'Hold · Verify dates',
        verbatimQuote: spanCheck.valid ? matchedText : null,
        startOffset: spanCheck.valid ? startOffset : null,
        endOffset: spanCheck.valid ? endOffset : null,
        quoteVerified: spanCheck.valid,
        quoteSha256: spanCheck.sha256 || null,
        holdReason:
          'Chart shows conflicting start dates or undated step-therapy duration. Routed to pharmacist review rather than guessed.'
      };
    }

    // Case 3: Missing quote on a clean scan -> Amber HOLD for chart attachment
    if (!spanCheck.valid) {

      return {
        id: rule.id,
        label: rule.label,
        requirement: rule.requirement,
        coding: rule.coding,
        status: 'needs_review',
        badgeLabel: 'Hold · Missing lab/span',
        verbatimQuote: null,
        startOffset: null,
        endOffset: null,
        quoteVerified: false,
        quoteSha256: null,
        holdReason: 'No verbatim supporting span found in scrubbed chart. Held for clinic documentation.'
      };
    }

    // Case 4: Exact character-offset verbatim quote verified in scrubbed text

    return {
      id: rule.id,
      label: rule.label,
      requirement: rule.requirement,
      coding: rule.coding,
      status: 'evidence_found',
      badgeLabel: `chars ${startOffset}..${endOffset}`,
      verbatimQuote: matchedText,
      startOffset,
      endOffset,
      quoteVerified: true,
      quoteSha256: spanCheck.sha256,
      holdReason: null
    };
  });

  const foundCount = mappedCriteria.filter((c) => c.status === 'evidence_found').length;
  const reviewCount = mappedCriteria.length - foundCount;
  const overallStatus = reviewCount === 0 && missingPages.length === 0 ? 'evidence_complete' : 'needs_review';

  return {
    status: overallStatus,
    blocked: false,
    profileId: profile.id,
    profileTitle: profile.title,
    ocrConfidence,
    missingPages,
    criteria: mappedCriteria,
    counts: {
      found: foundCount,
      review: reviewCount,
      total: mappedCriteria.length
    },
    routingDecision: overallStatus === 'evidence_complete' ? 'auto_assembled' : 'pharmacist_review',
    benchmark: ROUTING_EVAL_120_BENCHMARK
  };
}

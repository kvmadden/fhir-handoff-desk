// Gate 1: screen identifiers with Patient Identifier Screen before any chart text moves on.
// The engine is not copied here. scripts/sync-vendor.mjs brings it in from
// kvmadden/patient-identifier-screen at the tag pinned in vendor.json, and its blind
// metrics come from the same pin. This file only shapes the engine's sealed result for the desk.
// Synthetic-data demonstration only, not certified clinical de-identification.

import {
  redactText,
  BLOCKED_TEXT,
  REDACTION_VERSION,
  normalizePeopleMap
} from '../vendor/patient-identifier-screen/engine.js';
import { assertSendable as ownerAssertSendable } from '../vendor/patient-identifier-screen/send-guard.js';
import screenMetrics from '../vendor/patient-identifier-screen/metrics.js';

export { BLOCKED_TEXT, REDACTION_VERSION, normalizePeopleMap };

const pct = (k, n) => Math.round((1000 * k) / n) / 10;

function benchmarkFrom(m) {
  const g = m.gate;
  const caught = g.identifiers - g.leftInClean;
  return Object.freeze({
    source: `kvmadden/patient-identifier-screen ${m.source}`,
    corpusNotes: m.documents,
    totalIdentifiers: g.identifiers,
    directRemoved: g.removed,
    directRemovedPct: pct(g.removed, g.identifiers),
    routedToReviewDocs: g.reviewDocuments,
    silentLeaksInCleanDocs: g.leftInClean,
    caughtOrHeldCount: caught,
    caughtOrHeldPct: pct(caught, g.identifiers),
    silentLeakPct: pct(g.leftInClean, g.identifiers),
    presidioSilentMisses: m.presidio.leftInClean,
    presidioMissPct: pct(m.presidio.leftInClean, m.presidio.identifiers),
    clinicalKeepIntact: g.clinicalSpansIntact,
    clinicalKeepTotal: g.clinicalSpans,
    clinicalKeepPct: pct(g.clinicalSpansIntact, g.clinicalSpans)
  });
}

// Read from the owner's published docs/metrics.json, never typed in here.
export const PII_REDACTION_BENCHMARK = benchmarkFrom(screenMetrics);

// Clinical terms the desk shows as kept after screening. A display count only: it
// decides nothing, and the engine above does all of the removing.
const KEPT_CLINICAL_PATTERNS = [
  {
    category: 'medication',
    re: /\b(?:Semaglutide(?:\s+\d+(?:\.\d+)?\s*mg(?:\s+weekly)?)?|Wegovy(?:\s+\d+(?:\.\d+)?\s*mg)?|Metformin\s+\d+\s*mg\s*(?:BID|daily|ER)?|Dupixent\s+\d+\s*mg|Tacrolimus\s+\d+(?:\.\d+)?%|Skyrizi\s+\d+\s*mg|Risankizumab(?:-rzaa)?\s+\d+\s*mg|Methotrexate(?:\s+\d+\s*mg(?:\s+weekly)?)?|Adalimumab\s+\d+\s*mg(?:\s+biweekly)?|Upadacitinib\s+\d+\s*mg|Ustekinumab\s+\d+\s*mg|Fremanezumab(?:-vfrm)?\s+\d+\s*mg|Topiramate\s+\d+\s*mg(?:\s+daily)?|Evolocumab\s+\d+\s*mg|Repatha\s+\d+\s*mg|Atorvastatin\s+\d+\s*mg(?:\s+daily)?)\b/gi
  },
  {
    category: 'lab',
    re: /\b(?:HbA1c\s+\d+(?:\.\d+)?%|A1c\s+\d+(?:\.\d+)?%|eGFR\s+\d+(?:\.\d+)?(?:\s*mL\/min(?:\/1\.73m2)?)?|LDL-C\s+\d+(?:\.\d+)?(?:\s*mg\/dL)?|PASI\s+\d+(?:\.\d+)?|EASI\s+\d+(?:\.\d+)?|BSA\s+\d+(?:\.\d+)?%|BMI\s+\d+(?:\.\d+)?(?:\s*kg\/m2)?|CRP\s+\d+(?:\.\d+)?\s*mg\/L|TB\s+IGRA\s+(?:Negative|Positive)|HBsAg\s+(?:Non-reactive|Negative))\b/gi
  }
];

export function extractPreservedClinicalSpans(scrubbedText) {
  if (typeof scrubbedText !== 'string' || !scrubbedText || scrubbedText === BLOCKED_TEXT) return [];
  const found = new Map();
  for (const group of KEPT_CLINICAL_PATTERNS) {
    for (const match of scrubbedText.matchAll(new RegExp(group.re.source, group.re.flags))) {
      const key = `${match.index}:${match.index + match[0].length}`;
      if (!found.has(key)) {
        found.set(key, {
          text: match[0],
          category: group.category,
          startOffset: match.index,
          endOffset: match.index + match[0].length
        });
      }
    }
  }
  return [...found.values()].sort((a, b) => a.startOffset - b.startOffset);
}

/**
 * Screen one clinical note with Patient Identifier Screen.
 * `gate` is the engine's own sealed result, the only thing assertSendable accepts.
 * simulateFault injects a real engine fault, so the block shown is the engine's own.
 */
const views = new WeakSet();

export function redactClinicalNote(text, options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const gate = redactText(text, {
    profile: opts.profile === undefined ? 'identifiers' : opts.profile,
    peopleMap: opts.peopleMap,
    injectFault: opts.simulateFault ? 'pattern' : undefined
  });
  const hits = Array.isArray(gate.hits) ? gate.hits : [];
  const blocked = gate.blocked !== false;
  const preservedSpans = blocked ? [] : extractPreservedClinicalSpans(gate.text);
  const view = Object.freeze({
    gate,
    version: REDACTION_VERSION,
    text: blocked ? BLOCKED_TEXT : gate.text,
    status: gate.status,
    blocked,
    redacted: gate.redacted,
    profile: gate.profile,
    hits,
    review: gate.review || [],
    identifierCount: blocked ? 0 : hits.reduce((n, h) => n + h.count, 0),
    reviewCount: blocked ? 0 : (gate.review || []).length,
    preservedSpans: Object.freeze(preservedSpans),
    preservedCount: preservedSpans.length,
    error: gate.error ?? null,
    benchmark: PII_REDACTION_BENCHMARK
  });
  views.add(view);
  return view;
}

/**
 * The engine's own send guard. A desk view is unwrapped to its sealed engine result.
 * The desk accepts review results, because a pharmacist reads every packet before
 * anything is sent: the review spans are shown, not hidden.
 */
export function assertSendable(result, options = {}) {
  const gate = views.has(result) ? result.gate : result;
  ownerAssertSendable(gate, { acceptReview: options.acceptReview !== false });
  return result;
}

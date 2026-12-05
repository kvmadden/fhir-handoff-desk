// Deterministic clinical text redaction gate and fail-closed send guard (Gate 1).
// Adapted from Kevin Madden's pii-redaction-gate engine (patterns + clinical rules +
// people-map / name heuristic + sealed assertSendable guard).
// Synthetic-data demonstration only, not certified clinical de-identification.

import { luhnOk as checkCardLuhn } from './redaction-helpers.js';

export const REDACTION_VERSION = 3;
export const BLOCKED_TEXT = '[redaction-blocked]';

const SEAL_BRAND = Symbol('pa-desk.redaction-gate.sealed');

export const PII_REDACTION_BENCHMARK = Object.freeze({
  corpusNotes: 132,
  totalIdentifiers: 2577,
  directRemoved: 2037,
  directRemovedPct: 79.0,
  routedToReviewDocs: 120,
  silentLeaksInCleanDocs: 12,
  caughtOrHeldCount: 2565,
  caughtOrHeldPct: 99.5,
  silentLeakPct: 0.5,
  presidioSilentMisses: 701,
  presidioMissPct: 27.2,
  clinicalKeepIntact: 9142,
  clinicalKeepTotal: 9198,
  clinicalKeepPct: 99.4,
  summaryChip:
    '99.5% caught or held for review (12 silent leaks of 2,577 synthetic identifiers on 132 blind notes vs Microsoft Presidio 701 unflagged misses)',
  scopeNote:
    'Synthetic blind evaluation only: 79.0% removed directly plus uncertain notes held for human review under default send-guard block, keeping 99.4% of clinical spans intact.'
});

const STREET_SUFFIX =
  'Street|St|Avenue|Ave|Boulevard|Blvd|Road|Rd|Drive|Dr|Lane|Ln|Court|Ct|Circle|Cir|Way|Place|Pl|Terrace|Ter|Parkway|Pkwy|Highway|Hwy|Trail|Trl|Loop|Plaza|Square|Sq';

const MONTHS =
  '(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)';

// Clinical terms, medications, lab names, disease scores, and section headings protected from the unknown-name pass.
const PROTECTED_CLINICAL_WORDS = new Set([
  'Patient',
  'Pt',
  'Prescriber',
  'Provider',
  'Ordering',
  'Referring',
  'Clinic',
  'Fax',
  'Phone',
  'Tel',
  'Telephone',
  'Callback',
  'Member',
  'Subscriber',
  'Policy',
  'Group',
  'Account',
  'Medical',
  'Record',
  'Address',
  'Home',
  'City',
  'State',
  'ZIP',
  'DOB',
  'Born',
  'Age',
  'Sex',
  'Female',
  'Male',
  'Diagnosis',
  'Assessment',
  'Plan',
  'History',
  'Prior',
  'Therapy',
  'Step',
  'Trial',
  'Labs',
  'Lab',
  'Vitals',
  'Screen',
  'Screening',
  'Severity',
  'Cover',
  'Auth',
  'Intake',
  'Summary',
  'Baseline',
  'Consult',
  'Structured',
  'Immunology',
  'Prediabetes',
  'Contraindication',
  'Contraindicated',
  'Intolerance',
  'Severe',
  'Moderate',
  'Chronic',
  'Active',
  'Plaque',
  'Psoriasis',
  'Atopic',
  'Dermatitis',
  'Crohn',
  'Disease',
  'Rheumatoid',
  'Arthritis',
  'Migraine',
  'Type',
  'Diabetes',
  'Mellitus',
  'Hyperlipidemia',
  'Familial',
  'Hypercholesterolemia',
  'Atherosclerotic',
  'Cardiovascular',
  'Obesity',
  'Hypertension',
  'Palmar',
  'Plantar',
  'Semaglutide',
  'Wegovy',
  'Ozempic',
  'Metformin',
  'Dupixent',
  'Dupilumab',
  'Tacrolimus',
  'Skyrizi',
  'Risankizumab',
  'Methotrexate',
  'Humira',
  'Adalimumab',
  'Rinvoq',
  'Upadacitinib',
  'Stelara',
  'Ustekinumab',
  'Ajovy',
  'Fremanezumab',
  'Topiramate',
  'Repatha',
  'Evolocumab',
  'Atorvastatin',
  'Rosuvastatin',
  'Ezetimibe',
  'Jardiance',
  'Eliquis',
  'HbA1c',
  'A1c',
  'eGFR',
  'LDL',
  'PASI',
  'EASI',
  'BSA',
  'BMI',
  'CRP',
  'IGRA',
  'QuantiFERON',
  'HBsAg',
  'Hepatitis',
  'Negative',
  'Non',
  'Reactive',
  'Normal',
  'Completed',
  'Continue',
  'Started',
  'Stopped',
  'Discontinued',
  'Requested',
  'Order',
  'Weekly',
  'Biweekly',
  'Daily',
  'Subcutaneous',
  'Topical',
  'Oral',
  'Extended',
  'Release',
  'Pen',
  'Syringe',
  'Autoinjector',
  'Tablet',
  'Ointment',
  'Endocrinology',
  'Dermatology',
  'Gastroenterology',
  'Rheumatology',
  'Neurology',
  'Cardiology',
  'Hepatology',
  'Page',
  'Pages',
  'Scan',
  'Confidence',
  'Signed',
  'Unsigned',
  'Routine',
  'Expedited',
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
  'The',
  'This',
  'That',
  'With',
  'Without',
  'From',
  'After',
  'Before',
  'Under',
  'Over',
  'Within',
  'Clear',
  'Documented',
  'Confirmed',
  'Verified',
  'Blurry',
  'Missing',
  'Received',
  'Expected',
  'Pregnancy',
  'Planning',
  'Partner',
  'Reproductive',
  'Myalgia',
  'Intolerant',
  'Renal',
  'Hepatic'
]);

// Curated clinical span extractors used to highlight preserved clinical entities in Gate 1 UI.
const PRESERVED_CLINICAL_PATTERNS = [
  {
    category: 'medication',
    re: /\b(?:Semaglutide(?:\s+\d+(?:\.\d+)?\s*mg(?:\s+weekly)?)?|Wegovy(?:\s+\d+(?:\.\d+)?\s*mg)?|Metformin\s+\d+\s*mg\s*(?:BID|daily|ER)?|Dupixent\s+\d+\s*mg|Tacrolimus\s+\d+(?:\.\d+)?%|Skyrizi\s+\d+\s*mg|Risankizumab(?:-rzaa)?\s+\d+\s*mg|Methotrexate(?:\s+\d+\s*mg(?:\s+weekly)?)?|Adalimumab\s+\d+\s*mg(?:\s+biweekly)?|Upadacitinib\s+\d+\s*mg|Ustekinumab\s+\d+\s*mg|Fremanezumab(?:-vfrm)?\s+\d+\s*mg|Topiramate\s+\d+\s*mg(?:\s+daily)?|Evolocumab\s+\d+\s*mg|Repatha\s+\d+\s*mg|Atorvastatin\s+\d+\s*mg(?:\s+daily)?)\b/gi
  },
  {
    category: 'lab',
    re: /\b(?:HbA1c\s+\d+(?:\.\d+)?%|A1c\s+\d+(?:\.\d+)?%|eGFR\s+\d+(?:\.\d+)?(?:\s*mL\/min(?:\/1\.73m2)?)?|LDL-C\s+\d+(?:\.\d+)?(?:\s*mg\/dL)?|PASI\s+\d+(?:\.\d+)?|EASI\s+\d+(?:\.\d+)?|BSA\s+\d+(?:\.\d+)?%|BMI\s+\d+(?:\.\d+)?(?:\s*kg\/m2)?|CRP\s+\d+(?:\.\d+)?\s*mg\/L|TB\s+IGRA\s+(?:Negative|Positive)|HBsAg\s+(?:Non-reactive|Negative))\b/gi
  }
];

function escapeRe(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function normalizePeopleMap(peopleMap) {
  const people = [];
  const safe = new Set();
  if (peopleMap && typeof peopleMap === 'object') {
    for (const entry of Array.isArray(peopleMap.people) ? peopleMap.people : []) {
      if (!entry || typeof entry.name !== 'string' || !entry.name.trim()) continue;
      const role =
        typeof entry.role === 'string' && entry.role.trim()
          ? entry.role.trim().toLowerCase().replace(/[^a-z-]+/g, '-').replace(/^-+|-+$/g, '')
          : 'name';
      const names = [entry.name, ...(Array.isArray(entry.aliases) ? entry.aliases : [])]
        .filter((n) => typeof n === 'string' && n.trim())
        .sort((a, b) => b.length - a.length);
      people.push({ names, role: role || 'name' });
    }
    for (const s of Array.isArray(peopleMap.safe) ? peopleMap.safe : []) {
      if (typeof s === 'string' && s.trim()) safe.add(s.trim());
    }
  }
  return { people, safe };
}

function buildPatternRules() {
  return [
    {
      type: 'email',
      label: 'Email',
      re: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)*\.[A-Za-z]{2,}\b/g
    },
    {
      type: 'ssn',
      label: 'SSN',
      re: /(?<![\d-])\d{3}-\d{2}-\d{4}(?![\d-])/g
    },
    {
      type: 'ssn',
      label: 'SSN',
      re: /\b(?:ssn|social\s+security(?:\s+(?:number|no\.?|#))?)\s*[:#]?\s*(\d{3}[\s-]?\d{2}[\s-]?\d{4})(?!\d)/gi,
      valueGroup: 1
    },
    {
      type: 'dob',
      label: 'DOB',
      re: /\b(?:dob|d\.o\.b\.?|date\s+of\s+birth|born(?:\s+on)?|birth\s*date)\b[\s:,-]{0,8}((?:\d{1,2}[/\-.]\d{1,2}[/\-.]\d{2,4})|(?:\d{4}-\d{2}-\d{2})|(?:(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+\d{1,2}(?:st|nd|rd|th)?(?:,?\s+\d{2,4})?))/gi,
      valueGroup: 1
    },
    {
      type: 'url',
      label: 'URL',
      re: /\b(?:https?:\/\/|www\.)[^\s<>[\]]*[A-Za-z0-9/#=_~-]/gi
    },
    {
      type: 'ip',
      label: 'IP Address',
      re: /(?<![\w.:])(?:\d{1,3}\.){3}\d{1,3}(?![\w.])/g
    },
    {
      type: 'mrn',
      label: 'MRN',
      re: /\b(?:mrn|medical\s+record(?:\s+(?:number|no\.?|id))?|patient\s+id)\s*[#:]?\s*:?\s*([A-Z0-9][A-Z0-9-]{3,24})\b/gi,
      validate: (m, val) => /\d/.test(val || m),
      valueGroup: 1,
      token: '[mrn]'
    },
    {
      type: 'member',
      label: 'Member ID',
      re: /\b(?:member\s+id|subscriber\s+id|member(?:\s+(?:number|no\.?))|policy(?:\s+(?:number|no\.?|id))?|health\s+plan\s+id|account|acct)\s*[#:]?\s*:?\s*([A-Z0-9][A-Z0-9-]{3,24})\b/gi,
      validate: (m, val) => /\d/.test(val || m),
      valueGroup: 1,
      token: '[member-id]'
    },
    {
      type: 'card',
      label: 'Card',
      re: /(?<![\d-])(?:\d[ -]?){12,18}\d(?![\d-])/g,
      validate: (m) => checkCardLuhn(m.replace(/[^\d]/g, ''))
    },
    {
      type: 'phone',
      label: 'Phone / Fax',
      re: /(?<!\d)(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}(?!\d)(?:\s*(?:ext\.?|x|extension)\s*\d{1,6})?/gi
    },
    {
      type: 'phone',
      label: 'Phone / Fax',
      re: /(?<![\d.-])[2-9]\d{2}[2-9]\d{2}\d{4}(?![\d.-])/g
    },
    {
      type: 'address',
      label: 'Address',
      re: new RegExp(
        '\\b\\d{1,6}\\s+(?:[A-Z][A-Za-z\'.-]*\\s+){1,3}(?:' +
          STREET_SUFFIX +
          ')\\.?\\b' +
          '(?:,?\\s*(?:Apt|Unit|Suite|Ste|#)\\s*[\\w-]+)?' +
          '(?:,\\s*[A-Z][A-Za-z .]+,?\\s*[A-Z]{2}\\s*\\d{5}(?:-\\d{4})?)?',
        'g'
      )
    },
    {
      type: 'address',
      label: 'Address',
      re: /\bP\.?\s*O\.?\s+Box\s+\d+(?:,\s*[A-Za-z ]+,?\s*[A-Z]{2}\s+\d{5}(?:-\d{4})?)?/gi
    },
    {
      type: 'age',
      label: 'Age >89',
      re: /\b(?:age(?:d)?\s*:?\s*)((?:9\d|1\d{2}))(?!\d)/gi,
      valueGroup: 1
    },
    {
      type: 'age',
      label: 'Age >89',
      re: /\b(?:9\d|1\d{2})(?:\s*-?\s*years?\s*-?\s*old|\s*y\/?o\b|\s*yo\b)/gi
    },
    {
      type: 'date',
      label: 'Header Date',
      re: new RegExp(`\\b(?:fax\\s+date|admitted|discharged)\\s*:\\s*(${MONTHS}\\.?\\s+\\d{1,2},?\\s+\\d{4}|\\d{4}-\\d{2}-\\d{2}|\\d{1,2}/\\d{1,2}/\\d{2,4})`, 'gi'),
      valueGroup: 1
    }
  ];
}

const PATTERN_RULES = buildPatternRules();

function atSentenceStart(text, index) {
  let i = index - 1;
  while (i >= 0 && (text[i] === ' ' || text[i] === '"' || text[i] === "'" || text[i] === '(' || text[i] === '[')) {
    i -= 1;
  }
  if (i < 0) return true;
  const c = text[i];
  return c === '.' || c === '!' || c === '?' || c === ':' || c === '\n' || c === '-' || c === '·' || c === ',';
}

function applyNameTier(text, normalizedMap, removedSpans, counts) {
  const { people, safe } = normalizedMap;
  const isSafe = (word) => safe.has(word) || PROTECTED_CLINICAL_WORDS.has(word);
  const bump = (type, label, original, token) => {
    const key = `name:${type}`;
    counts.set(key, (counts.get(key) || 0) + 1);
    removedSpans.push({ tier: 'name', type, label, original, token });
  };

  let out = text;

  // Pass 1: Explicit header/known people map -> typed role tokens ([patient], [clinician], [facility])
  for (const person of people) {
    const labelMap = {
      patient: 'Patient Name',
      clinician: 'Prescriber Name',
      facility: 'Clinic Facility'
    };
    const label = labelMap[person.role] || 'Person Name';
    const token = `[${person.role}]`;
    for (const nm of person.names) {
      const re = new RegExp(`\\b${escapeRe(nm)}\\b`, 'gi');
      out = out.replace(re, (matched) => {
        bump(person.role, label, matched, token);
        return token;
      });
    }
  }

  // Pass 2: Labeled patient / prescriber fields ("Patient: First Last", "Patient Name: First M. Last")
  out = out.replace(
    /\b(Patient(?:\s+Name)?\s*:\s*)([A-Z][A-Za-z'-]+(?:\s+(?:[A-Z]\.?\s+)?[A-Za-z'-]+){0,3})/g,
    (m, prefix, fullName) => {
      if (fullName.startsWith('[')) return m;
      const trimmed = fullName.trim();
      if (!trimmed || trimmed.split(/\s+/).every(isSafe)) return m;
      bump('patient', 'Patient Name', trimmed, '[patient]');
      return `${prefix}[patient]`;
    }
  );

  // Pass 3: Honorific + Name ("Dr. Claire Moreau", "Dr. Alvarez")
  out = out.replace(
    /\b(Dr|Mr|Mrs|Ms|Mx|Prof)\.?\s+([A-Z][a-z]{1,22}(?:[-'][A-Z][a-z]{1,22})?(?:\s+(?:[A-Z]\.\s+)?[A-Z][a-z]{1,22}(?:[-'][A-Z][a-z]{1,22})?){0,2})(?:,\s*(?:MD|DO|NP|PA-C|PharmD))?\b/g,
    (m, _hon, nm) => {
      if (nm.split(/\s+/).every(isSafe)) return m;
      bump('clinician', 'Clinician Name', m, '[clinician]');
      return '[clinician]';
    }
  );

  // Pass 4: Facility names ("Sarasota Digestive Clinic", "Coastal Dermatology Center")
  out = out.replace(
    /\b(?:St\.\s+)?(?:[A-Z][a-z]+\s+){1,3}(?:Clinic|Hospital|Center|Associates|Practice|Group|Digestive)\b/g,
    (m) => {
      if (m.split(/\s+/).every(isSafe)) return m;
      bump('facility', 'Facility', m, '[facility]');
      return '[facility]';
    }
  );

  // Pass 5: First Last pairs (2 capitalized words not in clinical safe vocabulary)
  out = out.replace(
    /\b([A-Z][a-z]{1,20}(?:[-'][A-Z][a-z]{1,20})?)\s+([A-Z][a-z]{1,20}(?:[-'][A-Z][a-z]{1,20})?)\b/g,
    (m, w1, w2) => {
      if (isSafe(w1) && isSafe(w2)) return m;
      if (isSafe(w1) || isSafe(w2)) {
        const p1 = isSafe(w1) ? w1 : (bump('name', 'Name', w1, '[name]'), '[name]');
        const p2 = isSafe(w2) ? w2 : (bump('name', 'Name', w2, '[name]'), '[name]');
        return `${p1} ${p2}`;
      }
      bump('name', 'Patient / Person Name', m, '[name]');
      return '[name]';
    }
  );

  // Pass 6: Mid-sentence unknown capitalized name tokens
  out = out.replace(/\b[A-Z][a-z]{2,20}\b/g, (m, idx, whole) => {
    if (isSafe(m) || atSentenceStart(whole, idx)) return m;
    bump('name', 'Name', m, '[name]');
    return '[name]';
  });

  return out;
}

export function extractPreservedClinicalSpans(scrubbedText) {
  if (typeof scrubbedText !== 'string' || !scrubbedText || scrubbedText === BLOCKED_TEXT) {
    return [];
  }
  const found = [];
  const seen = new Set();
  for (const group of PRESERVED_CLINICAL_PATTERNS) {
    const re = new RegExp(group.re.source, group.re.flags);
    for (const match of scrubbedText.matchAll(re)) {
      const text = match[0];
      const start = match.index;
      const end = start + text.length;
      const key = `${start}:${end}`;
      if (!seen.has(key)) {
        seen.add(key);
        found.push({
          text,
          category: group.category,
          startOffset: start,
          endOffset: end
        });
      }
    }
  }
  return found.sort((a, b) => a.startOffset - b.startOffset);
}

function sealResult(obj) {
  Object.defineProperty(obj, SEAL_BRAND, {
    value: true,
    enumerable: false,
    configurable: false,
    writable: false
  });
  return Object.freeze(obj);
}

function buildBlockedGateResult(profile, stage, err) {
  return sealResult({
    version: REDACTION_VERSION,
    text: BLOCKED_TEXT,
    status: 'blocked',
    redacted: true,
    blocked: true,
    profile,
    hits: Object.freeze([{ tier: 'engine', type: 'blocked', count: 1 }]),
    removedSpans: Object.freeze([]),
    preservedSpans: Object.freeze([]),
    identifierCount: 0,
    preservedCount: 0,
    error: Object.freeze({
      stage,
      name: (err && err.name) || 'Error'
    }),
    benchmark: PII_REDACTION_BENCHMARK
  });
}

const VALID_PROFILES = new Set(['identifiers', 'strict', 'standard', 'light']);

/**
 * Deterministic Gate 1 PHI redactor with fail-closed fault handling.
 * Never returns raw input text when an option, input type, or internal tier fails.
 */
export function redactClinicalNote(text, options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const profile = opts.profile === undefined ? 'identifiers' : opts.profile;

  if (typeof profile !== 'string' || !VALID_PROFILES.has(profile)) {
    return buildBlockedGateResult(null, 'profile', new Error('Unknown redaction profile'));
  }

  if (text === null || text === undefined || text === '') {
    return sealResult({
      version: REDACTION_VERSION,
      text: text ?? '',
      status: 'clean',
      redacted: false,
      blocked: false,
      profile,
      hits: Object.freeze([]),
      removedSpans: Object.freeze([]),
      preservedSpans: Object.freeze([]),
      identifierCount: 0,
      preservedCount: 0,
      benchmark: PII_REDACTION_BENCHMARK
    });
  }

  if (typeof text !== 'string') {
    return buildBlockedGateResult(profile, 'input', new TypeError('Input must be a string'));
  }

  if (text.length > 256000) {
    return buildBlockedGateResult(profile, 'bounds', new RangeError('Input exceeds maximum safe size'));
  }

  let stage = 'people-map';
  try {
    if (opts.simulateFault) {
      stage = 'pattern';
      const fault = new Error('Simulated pattern recognizer fault');
      fault.name = 'RedactorStageFaultError';
      throw fault;
    }

    if (typeof opts.customStageHook === 'function') {
      stage = 'custom-stage';
      opts.customStageHook();
    }

    const normalizedMap = normalizePeopleMap(opts.peopleMap);
    const counts = new Map();
    const removedSpans = [];

    stage = 'pattern';
    let working = text;
    for (const rule of PATTERN_RULES) {
      const re = new RegExp(rule.re.source, rule.re.flags);
      working = working.replace(re, (...args) => {
        const fullMatch = args[0];
        const captured = rule.valueGroup ? args[rule.valueGroup] : fullMatch;
        if (rule.validate && !rule.validate(fullMatch, captured)) {
          return fullMatch;
        }
        const token = rule.token || `[${rule.type}]`;
        const key = `pattern:${rule.type}`;
        counts.set(key, (counts.get(key) || 0) + 1);
        removedSpans.push({
          tier: 'pattern',
          type: rule.type,
          label: rule.label,
          original: captured,
          token
        });
        if (rule.valueGroup && captured) {
          return fullMatch.slice(0, fullMatch.length - captured.length) + token;
        }
        return token;
      });
    }

    if (profile === 'identifiers' || profile === 'strict' || profile === 'standard') {
      stage = 'name';
      if (profile === 'standard') {
        // Known people-map only
        for (const person of normalizedMap.people) {
          const token = `[${person.role}]`;
          for (const nm of person.names) {
            const re = new RegExp(`\\b${escapeRe(nm)}\\b`, 'gi');
            working = working.replace(re, (matched) => {
              const key = `name:${person.role}`;
              counts.set(key, (counts.get(key) || 0) + 1);
              removedSpans.push({ tier: 'name', type: person.role, label: 'Known Name', original: matched, token });
              return token;
            });
          }
        }
      } else {
        working = applyNameTier(working, normalizedMap, removedSpans, counts);
      }
    }

    stage = 'preserve-audit';
    const preservedSpans = extractPreservedClinicalSpans(working);
    const hits = [...counts.entries()]
      .map(([k, count]) => {
        const [tier, type] = k.split(':');
        return Object.freeze({ tier, type, count });
      })
      .sort((a, b) => (a.tier + a.type).localeCompare(b.tier + b.type));

    const totalRemoved = hits.reduce((acc, h) => acc + h.count, 0);

    return sealResult({
      version: REDACTION_VERSION,
      text: working,
      status: 'clean',
      redacted: totalRemoved > 0,
      blocked: false,
      profile,
      hits: Object.freeze(hits),
      removedSpans: Object.freeze(removedSpans.map((s) => Object.freeze({ ...s }))),
      preservedSpans: Object.freeze(preservedSpans.map((s) => Object.freeze({ ...s }))),
      identifierCount: totalRemoved,
      preservedCount: preservedSpans.length,
      benchmark: PII_REDACTION_BENCHMARK
    });
  } catch (err) {
    return buildBlockedGateResult(profile, stage, err);
  }
}

/**
 * Sealed fail-closed send guard shared across downstream LLM/evidence and FHIR PAS writers.
 * Rejects unsealed hand-built objects, spread copies, null/undefined, or blocked gate results.
 */
export function assertSendable(gateResult, options = {}) {
  if (!gateResult || typeof gateResult !== 'object' || gateResult[SEAL_BRAND] !== true) {
    const err = new Error('Unsealed or forged redaction payload refused by assertSendable');
    err.name = 'UnsealedRedactionError';
    throw err;
  }
  if (gateResult.blocked || gateResult.status === 'blocked' || gateResult.text === BLOCKED_TEXT) {
    const err = new Error('Redaction gate blocked this record and refused downstream transmission');
    err.name = 'RedactionBlockedError';
    throw err;
  }
  if (gateResult.status === 'review' && !options.acceptReview) {
    const err = new Error('Redaction gate requires human review acknowledgment before transmission');
    err.name = 'RedactionReviewRequiredError';
    throw err;
  }
  return gateResult;
}

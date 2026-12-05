import {
  SYNTHETIC_CASES,
  listPlanProfiles,
  getCaseById,
  evaluateCase
} from '../engine/index.js';

export const PUBLISHED_BENCHMARKS = {
  manualPaCost: 14.49,
  providerManualCost: 10.92,
  planManualCost: 3.57,
  electronicPaCost: 3.64,
  avgReworkMinutes: 16
};

export const WALKTHROUGH_PRESETS = [
  {
    id: 'simone-alvarez',
    patient: 'Simone Alvarez',
    rx: 'Dupixent 300 mg',
    tag: 'AI quote needs sign-off',
    workbenchCaseId: 'simone-beaulieu-provenance-gate',
    workbenchMode: 'provenance',
    todaySummary: 'Clearinghouse flags an unverified chart extract as a generic pend, triggering a 7 to 10 day fax and phone callback chase.',
    quoteText: 'Chart p.2 (AI/OCR extract): Completed 8-week topical tacrolimus 0.1% trial with persistent severe atopic dermatitis, EASI 22.4.'
  },
  {
    id: 'owen-lindqvist',
    patient: 'Owen Lindqvist',
    rx: 'Skyrizi 150 mg',
    tag: 'Broken order wire',
    workbenchCaseId: 'owen-lindqvist-interface-defect',
    workbenchMode: 'roundtrip',
    todaySummary: 'Legacy EHR sends free-text drug name and an invalid NPI check digit, returning an opaque gateway reject days later.',
    wireFixNote: 'Mapped free-text order to RxNorm 2166041 and verified 10-digit CMS NPI Luhn check digit.'
  },
  {
    id: 'nadia-kowalski',
    patient: 'Nadia Kowalski',
    rx: 'Wegovy 2.4 mg',
    tag: 'Clean GLP-1 packet',
    workbenchCaseId: 'nadia-kowalski-ready',
    workbenchMode: 'roundtrip',
    todaySummary: 'Even complete GLP-1 packets wait in manual fax queues when clinics lack a structured FHIR prior auth channel.'
  }
];

export const WEEK1_DATA_BUCKETS = [
  {
    id: 'already-has',
    step: 'Bucket 1',
    title: 'Likely already has',
    sourceTag: 'Week-1 SQL & gateway logs',
    pillClass: 'pill-ok',
    cardClass: '',
    subtitle: 'Queryable in Week 1 from existing prior-auth intake tables and clearinghouse logs.',
    items: [
      {
        lead: 'First-pass approval vs pend rate',
        detail: 'Current initial prior-auth certification share vs pended hold share split by specialty and GLP-1 drug class.'
      },
      {
        lead: 'Gateway reject code split',
        detail: 'Rejections separated into syntax or coding defects vs missing clinical attachments vs clinical criteria fails.'
      },
      {
        lead: 'Fax retry count per Rx',
        detail: 'Outbound and inbound fax transmissions per pended prescription before final payer determination.'
      },
      {
        lead: '14-day patient abandonment rate',
        detail: 'Share of prescriptions never dispensed within 14 days after an initial prior-auth pend.'
      }
    ]
  },
  {
    id: 'could-find',
    step: 'Bucket 2',
    title: 'Could find',
    sourceTag: 'Partner & payer specs',
    pillClass: 'pill-info',
    cardClass: 'is-find',
    subtitle: 'Compiled from payer developer portals, medical policy PDFs, and clearinghouse companion guides.',
    items: [
      {
        lead: 'Top-10 payer CMS-0057-F API dates',
        detail: 'Payer HL7 FHIR CRD, DTR, and PAS sandbox availability and January 2027 production cutover schedules.'
      },
      {
        lead: 'Drug-by-drug lab lookback windows',
        detail: 'Plan recency limits (90, 180, or 365 days) for TB IGRA, eGFR, HbA1c, and hepatitis B safety labs.'
      },
      {
        lead: 'X12 278 clearinghouse translation maps',
        detail: 'Field mappings between FHIR ClaimResponse outcomes and X12 278 HCR01, AAA reject, and PWK attachment codes.'
      }
    ]
  },
  {
    id: 'would-pull',
    step: 'Bucket 3',
    title: 'Would have to pull',
    sourceTag: 'Bench & pilot measurement',
    pillClass: 'pill-warn',
    cardClass: 'is-pull',
    subtitle: 'Measured prospectively during a bounded shadow replay and matched-queue intake pilot.',
    items: [
      {
        lead: 'Coordinator & pharmacist minutes per pend',
        detail: 'Timed staff rework minutes spent chasing chart notes, lab dates, and payer callbacks per pended referral today.'
      },
      {
        lead: 'Reviewer catch rate on AI/OCR quotes',
        detail: 'Share of AI-extracted chart quotes modified or rejected during pharmacist verification before submission.'
      },
      {
        lead: 'Matched-queue pilot & 0-quote hard stop',
        detail: 'Paired queue measuring turnaround hours and fill pull-through under a 0-unverified-AI-quote hard stop rule.'
      }
    ]
  }
];

export function computePaReworkModel(monthlyVolume = 2500, pendPct = 40) {
  const cleanVol = Math.max(100, Math.min(100000, Number(monthlyVolume) || 2500));
  const cleanPct = Math.max(5, Math.min(95, Number(pendPct) || 40));
  const monthlyPended = Math.round(cleanVol * (cleanPct / 100));
  const annualPended = monthlyPended * 12;
  const annualManualCost = Math.round(annualPended * PUBLISHED_BENCHMARKS.manualPaCost);
  const annualElectronicCost = Math.round(annualPended * PUBLISHED_BENCHMARKS.electronicPaCost);
  const annualCostGap = annualManualCost - annualElectronicCost;
  const annualReworkHours = Math.round((annualPended * PUBLISHED_BENCHMARKS.avgReworkMinutes) / 60);
  const fteEquivalent = Number((annualReworkHours / 2080).toFixed(1));

  return {
    monthlyVolume: cleanVol,
    pendPct: cleanPct,
    monthlyPended,
    annualPended,
    annualManualCost,
    annualElectronicCost,
    annualCostGap,
    annualReworkHours,
    fteEquivalent
  };
}

const state = {
  activeView: 'pitch',
  walkthroughPresetId: 'simone-alvarez',
  walkthroughLens: 'precheck',
  simoneQuoteSigned: false,
  owenWireFixed: false,
  calcMonthlyVolume: 2500,
  calcPendPct: 40,
  selectedCaseId: SYNTHETIC_CASES[0].id,
  selectedPlanId: 'meridian-strict',
  activeMode: 'readiness',
  activeRoundTripStage: 'response',
  queueFilter: 'all',
  hl7EditsByCase: {},
  provenanceConfirmedByCase: {},
  clinicianConfirmedByCase: {},
  parseError: null,
  copiedNotice: ''
};

function escapeHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatUsd(n) {
  return '$' + Math.round(n).toLocaleString('en-US');
}

function formatInt(n) {
  return Math.round(n).toLocaleString('en-US');
}

function overallBadge(overallStatus) {
  switch (overallStatus) {
    case 'ready_to_submit':
      return { glyph: '✓', label: 'Ready for PAS', cls: 'pill-ok', tone: 'tone-ok', bucket: 'ready' };
    case 'clinician_confirmation':
      return { glyph: '+', label: 'Clinician confirm', cls: 'pill-warn', tone: 'tone-warn', bucket: 'confirm' };
    case 'hold_provenance_review':
      return { glyph: '×', label: 'Provenance gate', cls: 'pill-warn', tone: 'tone-warn', bucket: 'hold' };
    case 'action_clarify_evidence':
      return { glyph: '·', label: 'Clarify dates', cls: 'pill-warn', tone: 'tone-warn', bucket: 'hold' };
    case 'hold_incomplete_packet':
      return { glyph: '×', label: 'Missing fax page', cls: 'pill-info', tone: 'tone-warn', bucket: 'hold' };
    case 'hold_illegible_scan':
      return { glyph: '×', label: 'Low OCR hold', cls: 'pill-info', tone: 'tone-warn', bucket: 'hold' };
    case 'hold_admin_gap':
      return { glyph: '×', label: 'Admin item due', cls: 'pill-info', tone: 'tone-warn', bucket: 'hold' };
    case 'action_clinical_gap':
      return { glyph: '×', label: 'Clinical lab due', cls: 'pill-err', tone: 'tone-err', bucket: 'hold' };
    default:
      return { glyph: '×', label: 'Interface error', cls: 'pill-err', tone: 'tone-err', bucket: 'hold' };
  }
}

function checkBadge(status) {
  if (status === 'pass' || status === 'meets' || status === 'verified') {
    const label = status === 'meets' ? 'Meets' : status === 'verified' ? 'Verified' : 'Pass';
    return { glyph: '✓', label, cls: 'pill-ok' };
  }
  if (status === 'clinician_confirm') {
    return { glyph: '+', label: 'Clinician confirm', cls: 'pill-warn' };
  }
  if (status === 'uncertain') {
    return { glyph: '·', label: 'Uncertain', cls: 'pill-warn' };
  }
  if (status === 'unconfirmed_provenance') {
    return { glyph: '×', label: 'Unconfirmed quote', cls: 'pill-warn' };
  }
  if (status === 'definition_drift') {
    return { glyph: '×', label: 'Steward drift', cls: 'pill-err' };
  }
  if (status === 'expired_provenance') {
    return { glyph: '×', label: 'Expired window', cls: 'pill-err' };
  }
  if (status === 'missing_provenance') {
    return { glyph: '×', label: 'Missing Provenance', cls: 'pill-err' };
  }
  if (status === 'admin_gap') {
    return { glyph: '×', label: 'Admin gap', cls: 'pill-info' };
  }
  if (status === 'does_not_meet') {
    return { glyph: '×', label: 'Does not meet', cls: 'pill-err' };
  }
  return { glyph: '×', label: 'Wire defect', cls: 'pill-err' };
}

function dtrStatusBadge(dtrStatus) {
  if (dtrStatus === 'prefilled') return { glyph: '✓', label: 'Prefilled', cls: 'pill-ok' };
  if (dtrStatus === 'needs_attestation') return { glyph: '+', label: 'Attest due', cls: 'pill-warn' };
  if (dtrStatus === 'provenance_blocked') return { glyph: '×', label: 'Prov gate', cls: 'pill-warn' };
  return { glyph: '×', label: 'Gap', cls: 'pill-err' };
}

function dispositionBadge(disposition) {
  if (disposition === 'complete') return { glyph: '✓', label: '278 A1 Complete', cls: 'pill-ok' };
  if (disposition === 'pended') return { glyph: '+', label: '278 A4 Pended', cls: 'pill-warn' };
  return { glyph: '×', label: '278 A3 Error', cls: 'pill-err' };
}

function evaluateWithState(caseItem) {
  const customHl7 = state.hl7EditsByCase[caseItem.id];
  const opts = {
    planId: state.selectedPlanId,
    provenanceConfirmed: Boolean(state.provenanceConfirmedByCase[caseItem.id]),
    clinicianConfirmed: Boolean(state.clinicianConfirmedByCase[caseItem.id])
  };
  if (customHl7 !== undefined) {
    opts.hl7Override = customHl7;
  }
  return evaluateCase(caseItem, opts);
}

function switchView(viewId) {
  state.activeView = viewId;
  render();
  if (typeof window !== 'undefined' && window.scrollTo) {
    window.scrollTo(0, 0);
  }
}

function openCaseInDesk(caseId, mode) {
  state.activeView = 'desk';
  state.selectedCaseId = caseId;
  state.activeMode = mode || 'readiness';
  state.queueFilter = 'all';
  state.parseError = null;
  state.copiedNotice = '';
  render();
  if (typeof window !== 'undefined' && window.scrollTo) {
    window.scrollTo(0, 0);
  }
}

function renderPlanSelector() {
  const select = document.getElementById('plan-select');
  if (!select) return;
  const plans = listPlanProfiles();
  select.innerHTML = plans
    .map(
      (p) =>
        `<option value="${escapeHtml(p.id)}" ${p.id === state.selectedPlanId ? 'selected' : ''}>${escapeHtml(p.name)}</option>`
    )
    .join('');
}

function renderNavigation() {
  document.querySelectorAll('.nav-tab').forEach((tab) => {
    const view = tab.getAttribute('data-view');
    const isActive = view === state.activeView;
    tab.classList.toggle('is-active', isActive);
    if (isActive) {
      tab.setAttribute('aria-current', 'page');
    } else {
      tab.removeAttribute('aria-current');
    }
  });

  const viewMap = {
    pitch: document.getElementById('pitch-view'),
    case: document.getElementById('case-view'),
    'data-ask': document.getElementById('data-ask-view'),
    desk: document.getElementById('desk-view')
  };

  Object.entries(viewMap).forEach(([key, el]) => {
    if (el) el.hidden = state.activeView !== key;
  });
}

function buildWalkthroughGates(preset) {
  if (preset.id === 'simone-alvarez') {
    const signed = state.simoneQuoteSigned;
    return {
      bannerTone: signed ? 'tone-ok' : 'tone-warn',
      bannerTitle: signed
        ? 'All 4 pre-check gates clear: Signed packet ready for live prior auth decision'
        : 'Held in 2 seconds at Gate 3: AI chart quote needs pharmacist sign-off before payer submission',
      bannerPill: signed
        ? { cls: 'pill-ok', text: '✓ Ready to submit' }
        : { cls: 'pill-warn', text: '+ Sign-off required' },
      gates: [
        {
          num: 'Gate 1',
          name: 'Order Wire',
          spec: 'HL7 v2 -> FHIR R4',
          cardCls: 'is-pass',
          pill: { cls: 'pill-ok', text: '✓ Clean wire' },
          body: 'Dispense order translated cleanly with valid prescriber NPI check digit, RxNorm 1876376, and LOINC lab codes.'
        },
        {
          num: 'Gate 2',
          name: 'Chart Packet',
          spec: 'DTR Completeness',
          cardCls: 'is-pass',
          pill: { cls: 'pill-ok', text: '✓ Complete' },
          body: 'Required EASI severity score (22.4), weight vitals, and 8-week topical trial dates are attached.'
        },
        {
          num: 'Gate 3',
          name: 'Human Sign-Off on AI Extraction',
          spec: 'FHIR Provenance',
          cardCls: signed ? 'is-pass' : 'is-hold',
          pill: signed
            ? { cls: 'pill-ok', text: '✓ Signed by PharmD' }
            : { cls: 'pill-warn', text: '+ Unverified AI quote' },
          body: signed
            ? 'Licensed pharmacist verified the extracted chart quote against p.2 and signed US Core FHIR Provenance.'
            : 'AI/OCR pulled the step-therapy quote below. Submission stays locked until a clinician or pharmacist verifies and signs it.',
          quoteBox: {
            signed,
            text: preset.quoteText
          }
        },
        {
          num: 'Gate 4',
          name: 'Live Prior Auth Decision',
          spec: 'CMS-0057-F PAS / X12 278',
          cardCls: signed ? 'is-pass' : 'is-waiting',
          pill: signed
            ? { cls: 'pill-ok', text: '✓ Auto-cleared' }
            : { cls: 'pill-neutral', text: '· Waiting on Gate 3' },
          body: signed
            ? 'Clean Da Vinci PAS packet clears automatically or routes only true clinical judgment to a reviewer.'
            : 'Paused pre-submission so an unverified AI quote never triggers an avoidable payer pend.'
        }
      ]
    };
  }

  if (preset.id === 'owen-lindqvist') {
    const fixed = state.owenWireFixed;
    return {
      bannerTone: fixed ? 'tone-ok' : 'tone-err',
      bannerTitle: fixed
        ? 'All 4 pre-check gates clear: Order wire normalized and ready for PAS submission'
        : 'Stopped in <1 second at Gate 1: Broken order wire caught before payer gateway reject',
      bannerPill: fixed
        ? { cls: 'pill-ok', text: '✓ Ready to submit' }
        : { cls: 'pill-err', text: '× Wire stop' },
      gates: [
        {
          num: 'Gate 1',
          name: 'Order Wire',
          spec: 'HL7 v2 -> FHIR R4',
          cardCls: fixed ? 'is-pass' : 'is-stop',
          pill: fixed
            ? { cls: 'pill-ok', text: '✓ Wire repaired' }
            : { cls: 'pill-err', text: '× Missing RxNorm & NPI' },
          body: fixed
            ? preset.wireFixNote
            : 'Legacy clinic export sent free-text "Skyrizi starter pen" without an RxNorm code and failed CMS NPI check-digit validation.',
          wireAction: { fixed }
        },
        {
          num: 'Gate 2',
          name: 'Chart Packet',
          spec: 'DTR Completeness',
          cardCls: 'is-pass',
          pill: { cls: 'pill-ok', text: '✓ Complete' },
          body: 'Plaque psoriasis BSA (18%), negative TB IGRA, HBsAg screen, and 17-week methotrexate dates are present.'
        },
        {
          num: 'Gate 3',
          name: 'Human Sign-Off on AI Extraction',
          spec: 'FHIR Provenance',
          cardCls: 'is-pass',
          pill: { cls: 'pill-ok', text: '✓ Structured EHR' },
          body: 'Clinical facts came from structured EHR segments with active steward definitions and zero unverified AI quotes.'
        },
        {
          num: 'Gate 4',
          name: 'Live Prior Auth Decision',
          spec: 'CMS-0057-F PAS / X12 278',
          cardCls: fixed ? 'is-pass' : 'is-waiting',
          pill: fixed
            ? { cls: 'pill-ok', text: '✓ Auto-cleared' }
            : { cls: 'pill-neutral', text: '· Blocked at Gate 1' },
          body: fixed
            ? 'Clean Da Vinci PAS packet clears for live payer adjudication without an X12 278 AAA wire reject.'
            : 'Held locally for instant pharmacy IT fix instead of burning days in a clearinghouse error queue.'
        }
      ]
    };
  }

  return {
    bannerTone: 'tone-ok',
    bannerTitle: 'All 4 pre-check gates clear on first pass: Ready for automated prior auth decision',
    bannerPill: { cls: 'pill-ok', text: '✓ First-pass clear' },
    gates: [
      {
        num: 'Gate 1',
        name: 'Order Wire',
        spec: 'HL7 v2 -> FHIR R4',
        cardCls: 'is-pass',
        pill: { cls: 'pill-ok', text: '✓ Clean wire' },
        body: 'Native EHR bundle carries valid NPI 1407825318, RxNorm 2553902, active subscriber ID, and UCUM units.'
      },
      {
        num: 'Gate 2',
        name: 'Chart Packet',
        spec: 'DTR Completeness',
        cardCls: 'is-pass',
        pill: { cls: 'pill-ok', text: '✓ Complete' },
        body: 'BMI 33.4 kg/m2, current HbA1c 5.9%, hypertension diagnosis, and 26-week lifestyle program dates attached.'
      },
      {
        num: 'Gate 3',
        name: 'Human Sign-Off on AI Extraction',
        spec: 'FHIR Provenance',
        cardCls: 'is-pass',
        pill: { cls: 'pill-ok', text: '✓ Verified EHR' },
        body: 'All 5 clinical and eligibility resources carry fresh EHR and claim-feed FHIR Provenance with zero AI quote holds.'
      },
      {
        num: 'Gate 4',
        name: 'Live Prior Auth Decision',
        spec: 'CMS-0057-F PAS / X12 278',
        cardCls: 'is-pass',
        pill: { cls: 'pill-ok', text: '✓ Auto-cleared' },
        body: 'Packet transmits immediately via Da Vinci PAS for fast electronic certification with zero manual rework.'
      }
    ]
  };
}

function renderPitchView(allEvals) {
  const container = document.getElementById('pitch-view');
  if (!container) return;

  const missCount = allEvals.filter((ev) => ev.roundTrip.payerResponse.x12.hcr01Code !== 'A1').length;
  const preset = WALKTHROUGH_PRESETS.find((p) => p.id === state.walkthroughPresetId) || WALKTHROUGH_PRESETS[0];
  const gateState = buildWalkthroughGates(preset);

  const presetButtonsHtml = WALKTHROUGH_PRESETS.map((p) => {
    const activeCls = p.id === preset.id ? 'is-active' : '';
    return `
      <button type="button" class="rx-preset-btn ${activeCls}" data-wt-preset="${escapeHtml(p.id)}">
        <span class="rx-preset-name">${escapeHtml(p.patient)}</span>
        <span class="rx-preset-drug">${escapeHtml(p.rx)} · ${escapeHtml(p.tag)}</span>
      </button>
    `;
  }).join('');

  let bodySchematicHtml = '';
  if (state.walkthroughLens === 'today') {
    const todaySteps = [
      {
        num: 'Step 1',
        title: 'Clinic sends Rx',
        desc: `${preset.patient} order (${preset.rx}) leaves the clinic EHR toward the payer.`,
        cls: ''
      },
      {
        num: 'Step 2',
        title: 'Generic payer pend',
        desc: 'Wire errors, missing labs, and unsigned AI quotes all return the same opaque "Pended" status.',
        cls: 'is-pend'
      },
      {
        num: 'Step 3',
        title: '10-day fax loop',
        desc: 'Staff spend 14 to 20 minutes per pended Rx trading faxes and phone callbacks.',
        cls: 'is-pend'
      },
      {
        num: 'Step 4',
        title: 'Stalled patient start',
        desc: 'Therapy sits on hold for days while abandonment risk climbs.',
        cls: ''
      }
    ];

    const stepNodes = [];
    todaySteps.forEach((s, idx) => {
      stepNodes.push(`
        <div class="today-step-card ${s.cls}">
          <span class="today-step-num">${escapeHtml(s.num)}</span>
          <strong class="today-step-title">${escapeHtml(s.title)}</strong>
          <p class="today-step-desc">${escapeHtml(s.desc)}</p>
        </div>
      `);
      if (idx < todaySteps.length - 1) {
        stepNodes.push('<span class="today-arrow today-arrow-right" aria-hidden="true">→</span>');
        stepNodes.push('<span class="today-arrow today-arrow-down" aria-hidden="true">↓</span>');
      }
    });

    bodySchematicHtml = `
      <div class="wt-banner tone-err">
        <span class="wt-banner-title">Today on ${escapeHtml(preset.patient)}: ${escapeHtml(preset.todaySummary)}</span>
        <span class="pill pill-err">× Generic Pend</span>
      </div>
      <div class="today-flow-strip" aria-label="Today generic payer pend workflow">
        ${stepNodes.join('')}
      </div>
      <div class="today-callout">
        <p>See how running 4 plain-English backend FHIR checks before payer submission catches the exact blocker in seconds.</p>
        <button type="button" class="btn-primary" id="switch-to-precheck-btn">See Backend FHIR Pre-Check →</button>
      </div>
    `;
  } else {
    const gatesHtml = gateState.gates
      .map((g) => {
        let extraHtml = '';
        if (g.quoteBox) {
          extraHtml = `
            <div class="quote-verify-box">
              <div class="quote-snippet ${g.quoteBox.signed ? 'is-signed' : ''}">${escapeHtml(g.quoteBox.text)}</div>
              <div class="gate-action-row">
                ${
                  g.quoteBox.signed
                    ? `
                      <span class="pill pill-ok">✓ Provenance signed: R. Patel, PharmD</span>
                      <button type="button" class="btn-secondary" id="reset-quote-btn">Reset sign-off demo</button>
                    `
                    : `
                      <button type="button" class="btn-amber" id="verify-quote-btn">Verify &amp; Sign Quote</button>
                      <span class="wt-group-label">1-tap pharmacist attestation unlocks Gate 4</span>
                    `
                }
              </div>
            </div>
          `;
        } else if (g.wireAction) {
          extraHtml = `
            <div class="gate-action-row" style="margin-top: 10px;">
              ${
                g.wireAction.fixed
                  ? `
                    <span class="pill pill-ok">✓ RxNorm &amp; NPI check digit valid</span>
                    <button type="button" class="btn-secondary" id="reset-wire-btn">Reset wire defect</button>
                  `
                  : `
                    <button type="button" class="btn-primary" id="fix-wire-btn">Normalize RxNorm &amp; NPI Wire</button>
                  `
              }
            </div>
          `;
        }

        return `
          <article class="gate-card ${g.cardCls}">
            <div class="gate-head">
              <div class="gate-title-group">
                <span class="gate-num-name">${escapeHtml(g.num)} · ${escapeHtml(g.name)}</span>
                <span class="wire-badge">${escapeHtml(g.spec)}</span>
              </div>
              <span class="pill ${g.pill.cls}">${escapeHtml(g.pill.text)}</span>
            </div>
            <p class="gate-body-text">${escapeHtml(g.body)}</p>
            ${extraHtml}
          </article>
        `;
      })
      .join('');

    bodySchematicHtml = `
      <div class="wt-banner ${gateState.bannerTone}">
        <span class="wt-banner-title">${escapeHtml(gateState.bannerTitle)}</span>
        <span class="pill ${gateState.bannerPill.cls}">${escapeHtml(gateState.bannerPill.text)}</span>
      </div>
      <div class="gate-stack" aria-label="4 plain-English FHIR pre-check gates">
        ${gatesHtml}
      </div>
    `;
  }

  container.innerHTML = `
    <div class="pitch-grid">
      <div class="pitch-copy">
        <span class="blueprint-kicker">Plain-English Executive Pitch</span>
        <h1 class="pitch-headline">
          Catch broken prior auth packets <em>before they vanish into a 10-day payer pend.</em>
        </h1>
        <p class="pitch-problem">
          When a clinic sends a specialty or GLP-1 prior authorization, broken pharmacy data wires, missing lab pages, unconfirmed AI chart quotes, and expired safety labs all return the same generic "pended" hold. Patient starts stall for days while clinic staff and pharmacists burn hours on phone callbacks.
        </p>

        <div class="contrast-summary" aria-label="Today versus Backend FHIR Pre-Check summary">
          <div class="contrast-row">
            <span class="contrast-tag is-today">× Today</span>
            <span class="contrast-text">Opaque payer pend triggers a multi-day fax and callback chase across every kind of error.</span>
          </div>
          <div class="contrast-row">
            <span class="contrast-tag is-precheck">✓ Pre-Check</span>
            <span class="contrast-text">Four backend FHIR gates separate wire, chart, and AI-quote holds in seconds before submission.</span>
          </div>
        </div>

        <div class="pitch-jump-row">
          <button type="button" class="btn-quiet-link" id="pitch-to-case-btn">2 · Published cost &amp; PA calculator →</button>
          <button type="button" class="btn-quiet-link" id="overview-open-desk-btn">4 · Open 8-Rx workbench (${missCount} of ${allEvals.length} held) →</button>
        </div>
      </div>

      <section class="walkthrough-plate" aria-label="Interactive prescription pre-check walkthrough">
        <div class="wt-top-controls">
          <div class="wt-control-group">
            <span class="wt-group-label">Select prescription walkthrough</span>
            <div class="rx-preset-row" role="group" aria-label="Sample prescriptions">
              ${presetButtonsHtml}
            </div>
          </div>

          <div class="wt-control-group">
            <span class="wt-group-label">Compare workflow</span>
            <div class="lens-toggle" role="group" aria-label="Today versus Backend FHIR Pre-Check">
              <button type="button" class="lens-btn lens-precheck ${state.walkthroughLens === 'precheck' ? 'is-active' : ''}" data-wt-lens="precheck">
                With FHIR Pre-Check (4 Gates)
              </button>
              <button type="button" class="lens-btn lens-today ${state.walkthroughLens === 'today' ? 'is-active' : ''}" data-wt-lens="today">
                Today (Generic Payer Pend)
              </button>
            </div>
          </div>
        </div>

        ${bodySchematicHtml}

        <div class="wt-footer-row">
          <span>Synthetic patient demonstration · Zero live PHI</span>
          <button type="button" class="btn-quiet-link" id="overview-simone-btn">
            Inspect raw FHIR payload in Workbench →
          </button>
        </div>
      </section>
    </div>
  `;

  container.querySelectorAll('[data-wt-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.walkthroughPresetId = btn.getAttribute('data-wt-preset');
      renderPitchView(allEvals);
    });
  });

  container.querySelectorAll('[data-wt-lens]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.walkthroughLens = btn.getAttribute('data-wt-lens');
      renderPitchView(allEvals);
    });
  });

  document.getElementById('switch-to-precheck-btn')?.addEventListener('click', () => {
    state.walkthroughLens = 'precheck';
    renderPitchView(allEvals);
  });

  document.getElementById('verify-quote-btn')?.addEventListener('click', () => {
    state.simoneQuoteSigned = true;
    state.provenanceConfirmedByCase['simone-beaulieu-provenance-gate'] = true;
    renderPitchView(allEvals);
  });

  document.getElementById('reset-quote-btn')?.addEventListener('click', () => {
    state.simoneQuoteSigned = false;
    delete state.provenanceConfirmedByCase['simone-beaulieu-provenance-gate'];
    renderPitchView(allEvals);
  });

  document.getElementById('fix-wire-btn')?.addEventListener('click', () => {
    state.owenWireFixed = true;
    renderPitchView(allEvals);
  });

  document.getElementById('reset-wire-btn')?.addEventListener('click', () => {
    state.owenWireFixed = false;
    renderPitchView(allEvals);
  });

  document.getElementById('pitch-to-case-btn')?.addEventListener('click', () => {
    switchView('case');
  });

  document.getElementById('overview-open-desk-btn')?.addEventListener('click', () => {
    switchView('desk');
  });

  document.getElementById('overview-simone-btn')?.addEventListener('click', () => {
    openCaseInDesk(preset.workbenchCaseId, preset.workbenchMode);
  });
}

function buildCalculatorResultsHtml(calc) {
  const electronicPctWidth = Math.max(8, Math.round((PUBLISHED_BENCHMARKS.electronicPaCost / PUBLISHED_BENCHMARKS.manualPaCost) * 100));

  return `
    <div class="calc-kpi-grid">
      <div class="calc-kpi-card is-amber">
        <div class="calc-kpi-label">Annual staff rework time (at 16 min / pended PA)</div>
        <div class="calc-kpi-value">${formatInt(calc.annualReworkHours)} hours / yr</div>
        <div class="calc-kpi-unit">${formatInt(calc.annualPended)} pended PAs / yr (${calc.fteEquivalent} FTE equivalent at 2,080 hrs)</div>
      </div>

      <div class="calc-kpi-card">
        <div class="calc-kpi-label">Annual manual vs electronic transaction gap</div>
        <div class="calc-kpi-value">${formatUsd(calc.annualCostGap)} / yr</div>
        <div class="calc-kpi-unit">$10.85 per shifted PA ($14.49 manual vs $3.64 electronic API)</div>
      </div>
    </div>

    <div class="cost-bars-box" role="region" aria-label="Published CAQH transaction cost comparison">
      <div class="cost-bar-row">
        <div class="cost-bar-meta">
          <span class="cost-bar-name">Manual prior auth cost ($14.49 / PA)</span>
          <span class="cost-bar-num">${formatUsd(calc.annualManualCost)} / yr</span>
        </div>
        <div class="cost-bar-track" aria-hidden="true">
          <div class="cost-bar-fill is-manual" style="width: 100%"></div>
        </div>
      </div>

      <div class="cost-bar-row">
        <div class="cost-bar-meta">
          <span class="cost-bar-name">Electronic portal or FHIR API ($3.64 / PA)</span>
          <span class="cost-bar-num">${formatUsd(calc.annualElectronicCost)} / yr</span>
        </div>
        <div class="cost-bar-track" aria-hidden="true">
          <div class="cost-bar-fill is-electronic" style="width: ${electronicPctWidth}%"></div>
        </div>
      </div>
    </div>

    <p class="calc-footnote">
      Published benchmark math: ${formatInt(calc.monthlyVolume)} monthly PAs × ${calc.pendPct}% pended = ${formatInt(calc.monthlyPended)} pended PAs per month (${formatInt(calc.annualPended)} per year). Multiplies pended volume by CAQH Index benchmarks ($14.49 combined provider + health plan manual cost vs $3.64 electronic cost, and 16 minutes midpoint of 14 to 20 minutes staff rework). Zero internal health-system numbers are used.
    </p>
  `;
}

function renderCaseView() {
  const container = document.getElementById('case-view');
  if (!container) return;

  const calc = computePaReworkModel(state.calcMonthlyVolume, state.calcPendPct);
  const volPresets = [1000, 2500, 10000, 25000];

  container.innerHTML = `
    <div class="section-header-block">
      <span class="blueprint-kicker">Section 2 · Published Industry Evidence Only</span>
      <h1 class="section-display-title">Why manual prior auth pends are a measurable operational tax</h1>
      <p class="section-standfirst">
        Every figure below comes directly from named public benchmarks with zero invented health-system claims. Use the volume calculator below to size rework hours and transaction cost at your monthly PA volume.
      </p>
    </div>

    <div class="benchmark-grid">
      <article class="benchmark-card is-teal">
        <div class="benchmark-card-top">
          <span class="benchmark-source">CAQH Index (2024 / 2025)</span>
          <span class="wire-badge">Cost &amp; minutes</span>
        </div>
        <div class="benchmark-stat-list">
          <div class="benchmark-stat-row">
            <div class="benchmark-figure">$14.49 vs $3.64</div>
            <p class="benchmark-desc">Combined manual PA cost ($10.92 provider + $3.57 health plan) vs $3.64 via electronic portal or API.</p>
          </div>
          <div class="benchmark-stat-row">
            <div class="benchmark-figure">14 to 20 minutes</div>
            <p class="benchmark-desc">Manual clinic and pharmacy staff rework time spent per pended prior authorization request.</p>
          </div>
        </div>
        <a class="benchmark-link" href="https://www.caqh.org/insights/caqh-index" target="_blank" rel="noopener">Read CAQH Index Report →</a>
      </article>

      <article class="benchmark-card">
        <div class="benchmark-card-top">
          <span class="benchmark-source">AMA Prior Auth Survey (2024 / 2025)</span>
          <span class="wire-badge">Care delay &amp; drop-off</span>
        </div>
        <div class="benchmark-stat-list">
          <div class="benchmark-stat-row">
            <div class="benchmark-figure">93% delay · 82% abandonment</div>
            <p class="benchmark-desc">93% of physicians report prior auth delays care, and 82% report it leads to treatment abandonment.</p>
          </div>
          <div class="benchmark-stat-row">
            <div class="benchmark-figure">13 hours / week</div>
            <p class="benchmark-desc">Weekly physician and staff time (~39 PAs per physician per week) spent completing prior authorizations.</p>
          </div>
        </div>
        <a class="benchmark-link" href="https://www.ama-assn.org/practice-management/prior-authorization/prior-authorization-research-and-reports" target="_blank" rel="noopener">Read AMA PA Survey →</a>
      </article>

      <article class="benchmark-card">
        <div class="benchmark-card-top">
          <span class="benchmark-source">CMS Final Rule (CMS-0057-F)</span>
          <span class="wire-badge">Jan 2027 mandate</span>
        </div>
        <div class="benchmark-stat-list">
          <div class="benchmark-stat-row">
            <div class="benchmark-figure">72-hr &amp; 7-day SLAs</div>
            <p class="benchmark-desc">Mandates 72-hour expedited and 7-calendar-day standard decisions plus HL7 FHIR CRD, DTR, and PAS APIs by January 2027.</p>
          </div>
          <div class="benchmark-stat-row">
            <div class="benchmark-figure">~$15B projected</div>
            <p class="benchmark-desc">CMS 10-year projection of provider administrative relief from electronic FHIR prior authorization adoption.</p>
          </div>
        </div>
        <a class="benchmark-link" href="https://www.cms.gov/newsroom/fact-sheets/cms-interoperability-and-prior-authorization-final-rule-cms-0057-f" target="_blank" rel="noopener">Read CMS-0057-F Fact Sheet →</a>
      </article>
    </div>

    <section class="calc-plate" aria-label="Estimate rework hours and admin cost at your PA volume">
      <div class="calc-head">
        <div>
          <h2 class="calc-title">Estimate rework hours &amp; admin cost at your PA volume</h2>
          <p class="calc-subtitle">Interactive benchmark estimator using published CAQH ($14.49 manual vs $3.64 electronic, 16 min avg manual rework) rates.</p>
        </div>
        <button type="button" class="btn-quiet-link" id="case-to-dataask-btn">Next: 3 · Week-1 Data Ask →</button>
      </div>

      <div class="calc-grid">
        <div class="calc-controls">
          <div class="slider-field">
            <div class="slider-label-row">
              <label class="slider-label" for="pa-vol-slider">Monthly prior auth volume</label>
              <span class="slider-readout" id="pa-vol-readout">${formatInt(calc.monthlyVolume)} PAs / mo</span>
            </div>
            <input
              type="range"
              id="pa-vol-slider"
              class="calc-range"
              min="500"
              max="25000"
              step="250"
              value="${calc.monthlyVolume}"
            >
            <div class="vol-preset-row" role="group" aria-label="Monthly PA volume presets">
              ${volPresets
                .map(
                  (v) => `
                  <button type="button" class="vol-chip ${v === calc.monthlyVolume ? 'is-active' : ''}" data-vol-preset="${v}">
                    ${formatInt(v)} / mo
                  </button>
                `
                )
                .join('')}
            </div>
          </div>

          <div class="slider-field">
            <div class="slider-label-row">
              <label class="slider-label" for="pa-pend-slider">Initial manual pend / rework share</label>
              <span class="slider-readout" id="pa-pend-readout">${calc.pendPct}% pended</span>
            </div>
            <input
              type="range"
              id="pa-pend-slider"
              class="calc-range"
              min="15"
              max="70"
              step="5"
              value="${calc.pendPct}"
            >
          </div>
        </div>

        <div class="calc-results" id="calc-results-panel" aria-live="polite">
          ${buildCalculatorResultsHtml(calc)}
        </div>
      </div>
    </section>
  `;

  const volSlider = document.getElementById('pa-vol-slider');
  const pendSlider = document.getElementById('pa-pend-slider');
  const volReadout = document.getElementById('pa-vol-readout');
  const pendReadout = document.getElementById('pa-pend-readout');
  const resultsPanel = document.getElementById('calc-results-panel');

  const refreshCalculatorDom = () => {
    const updated = computePaReworkModel(state.calcMonthlyVolume, state.calcPendPct);
    if (volReadout) volReadout.textContent = `${formatInt(updated.monthlyVolume)} PAs / mo`;
    if (pendReadout) pendReadout.textContent = `${updated.pendPct}% pended`;
    if (resultsPanel) resultsPanel.innerHTML = buildCalculatorResultsHtml(updated);
    container.querySelectorAll('[data-vol-preset]').forEach((chip) => {
      const v = Number(chip.getAttribute('data-vol-preset'));
      chip.classList.toggle('is-active', v === updated.monthlyVolume);
    });
  };

  volSlider?.addEventListener('input', (e) => {
    state.calcMonthlyVolume = Number(e.target.value);
    refreshCalculatorDom();
  });

  pendSlider?.addEventListener('input', (e) => {
    state.calcPendPct = Number(e.target.value);
    refreshCalculatorDom();
  });

  container.querySelectorAll('[data-vol-preset]').forEach((chip) => {
    chip.addEventListener('click', () => {
      const val = Number(chip.getAttribute('data-vol-preset'));
      state.calcMonthlyVolume = val;
      if (volSlider) volSlider.value = String(val);
      refreshCalculatorDom();
    });
  });

  document.getElementById('case-to-dataask-btn')?.addEventListener('click', () => {
    switchView('data-ask');
  });
}

function renderDataAskView() {
  const container = document.getElementById('data-ask-view');
  if (!container) return;

  const cardsHtml = WEEK1_DATA_BUCKETS.map((b) => {
    const rowsHtml = b.items
      .map(
        (item) => `
          <li class="bucket-item">
            <strong>${escapeHtml(item.lead)}</strong>
            <span>${escapeHtml(item.detail)}</span>
          </li>
        `
      )
      .join('');

    return `
      <article class="bucket-card ${b.cardClass}">
        <div class="bucket-head">
          <div class="bucket-top-row">
            <span class="bucket-step-tag">${escapeHtml(b.step)}</span>
            <span class="pill ${b.pillClass}">${escapeHtml(b.sourceTag)}</span>
          </div>
          <h2 class="bucket-title">${escapeHtml(b.title)}</h2>
          <p class="bucket-subtitle">${escapeHtml(b.subtitle)}</p>
        </div>
        <ul class="bucket-items">
          ${rowsHtml}
        </ul>
      </article>
    `;
  }).join('');

  container.innerHTML = `
    <div class="section-header-block">
      <span class="blueprint-kicker">Section 3 · Week-1 Partner Discovery Plan</span>
      <h1 class="section-display-title">What exact internal data we ask a company to pull in Week 1</h1>
      <p class="section-standfirst">
        Instead of a six-month IT scoping exercise, Week 1 splits discovery into three concrete buckets: logs already in SQL, partner API specs on file, and pilot metrics we instrument together.
      </p>
    </div>

    <div class="bucket-grid" aria-label="Three-bucket Week-1 data pull breakdown">
      ${cardsHtml}
    </div>

    <div class="hard-stop-banner">
      <div class="hard-stop-copy">
        <div class="hard-stop-title">Pilot safety boundary: 0-unverified-AI-quote hard stop rule</div>
        <p class="hard-stop-desc">
          Zero unverified AI or OCR chart quotes may transmit to a payer endpoint. Every model-extracted clinical quote stays locked behind US Core FHIR Provenance until a licensed pharmacist or clinician verifies and signs it.
        </p>
      </div>
      <button type="button" class="btn-primary" id="dataask-to-desk-btn">Inspect 4 · Full 8-Rx Workbench →</button>
    </div>
  `;

  document.getElementById('dataask-to-desk-btn')?.addEventListener('click', () => {
    switchView('desk');
  });
}

function renderStandardsView() {
  const container = document.getElementById('standards-view');
  if (!container) return;

  const plans = listPlanProfiles();
  const rows = [
    {
      label: 'TB IGRA & HBsAg lab window',
      val: (p) => `${p.labRecencyDays['71426-1']} days`
    },
    {
      label: 'HbA1c, eGFR & CRP lab window',
      val: (p) => `${p.labRecencyDays['4548-4']} days`
    },
    {
      label: 'BMI vitals window',
      val: (p) => `${p.labRecencyDays['39156-5']} days`
    },
    {
      label: 'Prior step-therapy date evidence',
      val: (p) =>
        p.trialEvidenceMode === 'duration_sufficient'
          ? 'Stated duration accepted without start and stop dates'
          : 'Calendar start and stop dates required'
    },
    {
      label: 'Patient age verification',
      val: (p) =>
        p.ageVerificationMode === 'allow_approx_clearing_cutoff_by_2y'
          ? 'Approximate age allowed when 2+ years clear of cutoff'
          : 'Exact date of birth required'
    },
    {
      label: 'Separate fax prescriber signature',
      val: (p) => (p.requirePrescriberSignature ? 'Required on every packet' : 'Waived on electronic orders')
    }
  ];

  const headerCols = plans
    .map((p) => {
      const isActive = p.id === state.selectedPlanId;
      return `
        <th scope="col" class="${isActive ? 'is-active-col' : ''}">
          ${escapeHtml(p.name)}
          <span class="plan-col-sub">${escapeHtml(p.payerOrgName)}</span>
          <button type="button" class="plan-pick-btn ${isActive ? 'is-active' : ''}" data-pick-plan="${escapeHtml(p.id)}">
            ${isActive ? '✓ Active rulebook' : 'Activate rulebook'}
          </button>
        </th>
      `;
    })
    .join('');

  const bodyRows = rows
    .map(
      (r) => `
      <tr>
        <th scope="row">${escapeHtml(r.label)}</th>
        ${plans
          .map((p) => `<td class="${p.id === state.selectedPlanId ? 'is-active-col' : ''}">${escapeHtml(r.val(p))}</td>`)
          .join('')}
      </tr>
    `
    )
    .join('');

  const mobilePlanCards = plans
    .map((p) => {
      const isActive = p.id === state.selectedPlanId;
      return `
        <article class="rulebook-card ${isActive ? 'is-active' : ''}">
          <div class="rulebook-card-head">
            <div>
              <h3 class="rulebook-card-title">${escapeHtml(p.name)}</h3>
              <p class="plan-col-sub">${escapeHtml(p.payerOrgName)}</p>
            </div>
            <button type="button" class="plan-pick-btn ${isActive ? 'is-active' : ''}" data-pick-plan="${escapeHtml(p.id)}">
              ${isActive ? '✓ Active rulebook' : 'Activate rulebook'}
            </button>
          </div>
          <dl class="rules-dl">
            ${rows
              .map(
                (r) => `
              <div class="rules-dl-row">
                <dt>${escapeHtml(r.label)}</dt>
                <dd>${escapeHtml(r.val(p))}</dd>
              </div>
            `
              )
              .join('')}
          </dl>
        </article>
      `;
    })
    .join('');

  container.innerHTML = `
    <div class="standards-head">
      <span class="blueprint-kicker">Plan rulebooks &amp; public standards</span>
      <h2 class="standards-title">Fictional payer rulebooks and public clinical citations</h2>
      <p class="standards-standfirst">
        Every referral in the workbench is evaluated deterministically against the active fictional rulebook while keeping wire invariants, administrative packet readiness, and provenance steward checks separate from clinical criteria.
      </p>
    </div>

    <div class="rules-table-wrap">
      <table class="rules-table">
        <thead>
          <tr>
            <th scope="col">Rulebook parameter</th>
            ${headerCols}
          </tr>
        </thead>
        <tbody>
          ${bodyRows}
        </tbody>
      </table>
    </div>

    <div class="rules-cards-mobile" aria-label="Fictional payer rulebook comparison">
      ${mobilePlanCards}
    </div>

    <div class="standards-grid">
      <section class="standards-group">
        <h3>Interoperability &amp; regulatory specifications</h3>
        <ul class="standards-list">
          <li><strong>CMS-0057-F Interoperability and Prior Authorization Final Rule:</strong> 72-hour expedited and 7-calendar-day standard turnaround windows with FHIR Prior Authorization APIs. <a href="https://www.cms.gov/newsroom/fact-sheets/cms-interoperability-and-prior-authorization-final-rule-cms-0057-f" target="_blank" rel="noopener">CMS Fact Sheet</a></li>
          <li><strong>HL7 Da Vinci CRD, DTR, and PAS:</strong> CDS Hooks order-select coverage cards, QuestionnaireResponse prefill, and Claim use="preauthorization" round-trip. <a href="https://hl7.org/fhir/us/davinci-pas/" target="_blank" rel="noopener">Da Vinci PAS IG</a></li>
          <li><strong>HL7 US Core Provenance (FHIR R4):</strong> Target lineage, establishment activity modes, and custodian steward accountability. <a href="https://hl7.org/fhir/us/core/StructureDefinition-us-core-provenance.html" target="_blank" rel="noopener">US Core Provenance</a></li>
          <li><strong>ASC X12N 005010X217 (278) &amp; HL7 v2.5.1:</strong> HCR01 A1/A3/A4 action codes, PWK01 pended attachment requests, and MSH-1 segment indexing. <a href="./docs/SOURCES.md">Full source bibliography</a></li>
        </ul>
      </section>

      <section class="standards-group">
        <h3>Clinical guidelines &amp; FDA prescribing labels</h3>
        <ul class="standards-list">
          <li><strong>AAD-NPF Psoriasis Biologics Guideline:</strong> High-impact hand, foot, scalp, face, or genital involvement and methotrexate reproductive planning contraindication. <a href="https://pubmed.ncbi.nlm.nih.gov/30772098/" target="_blank" rel="noopener">PubMed 30772098</a></li>
          <li><strong>AGA Crohn Disease Clinical Guideline:</strong> Biologic positioning and pre-treatment TB and hepatitis B safety screening. <a href="https://pubmed.ncbi.nlm.nih.gov/34051985/" target="_blank" rel="noopener">PubMed 34051985</a></li>
          <li><strong>2021 ACR Rheumatoid Arthritis Guideline:</strong> Targeted synthetic DMARD escalation after conventional or biologic DMARD trial. <a href="https://pubmed.ncbi.nlm.nih.gov/34101376/" target="_blank" rel="noopener">PubMed 34101376</a></li>
          <li><strong>FDA Wegovy Label &amp; AHS Migraine Consensus:</strong> Cardiometabolic BMI criteria and CGRP preventive migraine thresholds. <a href="./docs/SOURCES.md">All clinical sources</a></li>
        </ul>
      </section>
    </div>
  `;

  container.querySelectorAll('[data-pick-plan]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.selectedPlanId = btn.getAttribute('data-pick-plan');
      state.copiedNotice = '';
      render();
    });
  });
}

function renderPipeline(activeEval) {
  const strip = document.getElementById('pipeline-strip');
  if (!strip) return;
  const steps = activeEval.validation.taskLifecycle.steps;
  const html = [];

  steps.forEach((s, idx) => {
    const stateCls =
      s.state === 'done'
        ? 'is-done'
        : s.state === 'active'
          ? 'is-active'
          : s.state === 'blocked'
            ? 'is-blocked'
            : '';
    const glyph = s.state === 'done' ? '✓' : s.state === 'blocked' ? '×' : s.state === 'active' ? '+' : '·';
    html.push(`
      <div class="flow-step">
        <span class="flow-pill ${stateCls}">${glyph} ${escapeHtml(s.step)}</span>
        <span class="flow-caption">${escapeHtml(s.label)}</span>
      </div>
    `);
    if (idx < steps.length - 1) {
      html.push('<span class="flow-arrow flow-arrow-right" aria-hidden="true">→</span>');
      html.push('<span class="flow-arrow flow-arrow-down" aria-hidden="true">↓</span>');
    }
  });

  strip.innerHTML = html.join('');
}

function renderQueue(allEvals) {
  const summaryEl = document.getElementById('queue-summary');
  const filtersEl = document.getElementById('queue-filters');
  const listEl = document.getElementById('queue-list');
  if (!summaryEl || !filtersEl || !listEl) return;

  const counts = { all: allEvals.length, hold: 0, confirm: 0, ready: 0 };
  allEvals.forEach((ev) => {
    const b = overallBadge(ev.validation.overallStatus);
    counts[b.bucket] += 1;
  });

  summaryEl.textContent = `${counts.ready} ready · ${counts.confirm} confirm · ${counts.hold} hold`;

  const filterDefs = [
    { id: 'all', label: `All (${counts.all})` },
    { id: 'hold', label: `Holds (${counts.hold})` },
    { id: 'confirm', label: `Confirm (${counts.confirm})` },
    { id: 'ready', label: `Ready (${counts.ready})` }
  ];

  filtersEl.innerHTML = filterDefs
    .map(
      (f) => `
      <button type="button" class="filter-chip ${state.queueFilter === f.id ? 'is-active' : ''}" data-filter="${f.id}">
        ${escapeHtml(f.label)}
      </button>
    `
    )
    .join('');

  const visible = allEvals.filter((ev) => {
    if (state.queueFilter === 'all') return true;
    return overallBadge(ev.validation.overallStatus).bucket === state.queueFilter;
  });

  listEl.innerHTML = visible
    .map((ev) => {
      const c = ev.caseItem;
      const b = overallBadge(ev.validation.overallStatus);
      const selected = c.id === state.selectedCaseId ? 'is-selected' : '';
      return `
        <button type="button" class="queue-card ${selected}" data-case-id="${escapeHtml(c.id)}">
          <div class="queue-card-top">
            <span class="queue-patient">${escapeHtml(c.patientDisplay)}</span>
            <span class="pill ${b.cls}">${b.glyph} ${escapeHtml(b.label)}</span>
          </div>
          <div class="queue-meta">${escapeHtml(c.specialty)} · ${escapeHtml(c.therapyShort)}</div>
          <div class="queue-channel">${escapeHtml(c.intakeChannel)}</div>
        </button>
      `;
    })
    .join('');
}

function renderNextMove(activeEval) {
  const card = document.getElementById('next-move-card');
  if (!card) return;
  const v = activeEval.validation;
  const badge = overallBadge(v.overallStatus);
  const c = activeEval.caseItem;

  let primaryBtnLabel = 'Copy clinic outreach note';
  if (v.overallStatus === 'hold_provenance_review') {
    primaryBtnLabel = 'Confirm human provenance + steward sync';
  } else if (v.overallStatus === 'clinician_confirmation') {
    primaryBtnLabel = 'Confirm clinician severity sign-off';
  } else if (v.readyForPas) {
    primaryBtnLabel = 'Download Da Vinci PAS Bundle (.json)';
  }

  card.className = `next-move-card ${badge.tone}`;
  card.innerHTML = `
    <div class="next-move-eyebrow">
      <span>Single next move · Owner: ${escapeHtml(v.oneNextMove.owner)}</span>
      <span class="pill ${badge.cls}">${badge.glyph} ${escapeHtml(badge.label)}</span>
    </div>
    <h2 class="next-move-headline">${escapeHtml(v.oneNextMove.headline)}</h2>
    <p class="next-move-why">${escapeHtml(v.oneNextMove.whyItUnblocks)}</p>
    <div class="next-move-actions">
      <button type="button" class="btn-primary" id="primary-action-btn">${escapeHtml(primaryBtnLabel)}</button>
      <button type="button" class="btn-secondary" id="copy-note-btn">Copy drafted note</button>
      ${state.copiedNotice ? `<span class="copy-feedback">${escapeHtml(state.copiedNotice)}</span>` : ''}
    </div>
    <div class="draft-box">
      <strong>Drafted handoff note for ${escapeHtml(c.patientDisplay)}:</strong>
      ${escapeHtml(v.oneNextMove.draftMessage)}
    </div>
  `;

  document.getElementById('copy-note-btn')?.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(v.oneNextMove.draftMessage);
      state.copiedNotice = '✓ Copied note';
      render();
    } catch {
      state.copiedNotice = '✓ Note ready above';
      render();
    }
  });

  document.getElementById('primary-action-btn')?.addEventListener('click', async () => {
    if (v.overallStatus === 'hold_provenance_review') {
      state.provenanceConfirmedByCase[c.id] = true;
      if (c.id === 'simone-beaulieu-provenance-gate') state.simoneQuoteSigned = true;
      state.activeMode = 'provenance';
      state.copiedNotice = '✓ Human provenance attestation recorded';
      render();
      return;
    }
    if (v.overallStatus === 'clinician_confirmation') {
      state.clinicianConfirmedByCase[c.id] = true;
      state.copiedNotice = '✓ Clinician severity confirmed';
      render();
      return;
    }
    if (v.readyForPas) {
      const blob = new Blob([JSON.stringify(activeEval.pasBundle, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${c.id}-davinci-pas-bundle.json`;
      a.click();
      URL.revokeObjectURL(url);
      state.copiedNotice = '✓ Downloaded PAS Bundle JSON';
      render();
    } else {
      try {
        await navigator.clipboard.writeText(v.oneNextMove.draftMessage);
        state.copiedNotice = '✓ Copied clinic request';
        render();
      } catch {
        state.copiedNotice = '✓ Clinic request ready above';
        render();
      }
    }
  });
}

function renderCheckRow(check) {
  const b = checkBadge(check.status);
  let recencyHtml = '';
  if (check.recency && check.recency.elapsedDays !== null) {
    const pct = Math.min(100, Math.round((check.recency.elapsedDays / check.recency.maxDays) * 100));
    const expired = check.recency.elapsedDays > check.recency.maxDays;
    recencyHtml = `
      <div class="recency-meter">
        <div class="recency-track" aria-hidden="true">
          <div class="recency-fill ${expired ? 'is-expired' : ''}" style="width: ${pct}%"></div>
        </div>
        <span class="recency-caption">${check.recency.elapsedDays}d elapsed / ${check.recency.maxDays}d plan limit</span>
      </div>
    `;
  }

  return `
    <div class="check-row">
      <div class="check-row-head">
        <span class="check-label">${escapeHtml(check.label)}</span>
        <span class="pill ${b.cls}">${b.glyph} ${escapeHtml(b.label)}</span>
      </div>
      <p class="check-detail">${escapeHtml(check.detail)}</p>
      ${recencyHtml}
      <div class="check-trace">Source trace: ${escapeHtml(check.sourceTrace)}</div>
    </div>
  `;
}

function renderReadinessView(activeEval) {
  const v = activeEval.validation;
  const c = activeEval.caseItem;
  const sources = v.protocol.sources || [];
  const clinicianSigned = Boolean(state.clinicianConfirmedByCase[c.id]);

  return `
    <section class="panel-card">
      <div class="panel-top">
        <div>
          <h3 class="panel-title">Clinical criteria (${v.counts.clinicalMeets} of ${v.counts.clinicalTotal} aligned)</h3>
          <p class="panel-subtitle">${escapeHtml(v.protocol.medicationLabel)} · Rulebook: ${escapeHtml(v.plan.summary)}</p>
        </div>
        ${
          clinicianSigned
            ? '<button type="button" class="btn-secondary" id="reset-clinician-btn">Reset clinician sign-off</button>'
            : ''
        }
      </div>
      <div class="check-list">
        ${v.clinicalChecks.map(renderCheckRow).join('')}
      </div>
      ${
        sources.length > 0
          ? `<ul class="sources-list">${sources
              .map((s) => `<li><a href="${escapeHtml(s.url)}" target="_blank" rel="noopener">${escapeHtml(s.label)}</a></li>`)
              .join('')}</ul>`
          : ''
      }
    </section>

    <section class="panel-card">
      <div class="panel-top">
        <div>
          <h3 class="panel-title">Administrative and packet readiness (${v.counts.adminPass} of ${v.counts.adminTotal} clear)</h3>
          <p class="panel-subtitle">Tracked separately from clinical criteria so missing pages, low OCR, or missing signatures never read as clinical denials.</p>
        </div>
      </div>
      <div class="check-list">
        ${v.adminChecks.map(renderCheckRow).join('')}
      </div>
    </section>

    <section class="panel-card">
      <div class="panel-top">
        <div>
          <h3 class="panel-title">FHIR R4 and US NPI wire invariants (${v.counts.schemaPass} of ${v.counts.schemaTotal} passing)</h3>
          <p class="panel-subtitle">Checks internal Bundle references (including Provenance targets), CMS 80840 NPI Luhn check digits, ICD-10-CM, RxNorm, and Task linkage.</p>
        </div>
      </div>
      <div class="check-list">
        ${v.schemaChecks.map(renderCheckRow).join('')}
      </div>
    </section>
  `;
}

function renderProvenanceRow(p) {
  const b = checkBadge(p.status);
  const f = p.freshness || {};
  let meterHtml = '';
  if (f.elapsedDays !== null && f.elapsedDays !== undefined && f.freshnessDays) {
    const pct = Math.max(0, Math.min(100, Math.round((f.elapsedDays / f.freshnessDays) * 100)));
    const expired = f.elapsedDays > f.freshnessDays || f.elapsedDays < 0;
    meterHtml = `
      <div class="recency-meter">
        <div class="recency-track" aria-hidden="true">
          <div class="recency-fill ${expired ? 'is-expired' : ''}" style="width: ${pct}%"></div>
        </div>
        <span class="recency-caption">${f.elapsedDays}d old / ${f.freshnessDays}d window · exp ${escapeHtml(f.expiresOn || 'n/a')}</span>
      </div>
    `;
  }

  const versionTag =
    p.observedVersion === p.canonicalVersion
      ? `def v${p.canonicalVersion}`
      : `def v${p.observedVersion || 'none'} vs v${p.canonicalVersion}`;

  return `
    <div class="check-row">
      <div class="check-row-head">
        <span class="check-label">${escapeHtml(p.label)}</span>
        <span class="pill ${b.cls}">${b.glyph} ${escapeHtml(b.label)}</span>
      </div>
      <div class="prov-meta-row">
        <span class="meta-chip">mode: ${escapeHtml(p.mode)}</span>
        <span class="meta-chip">${escapeHtml(versionTag)}</span>
      </div>
      <p class="check-detail">${escapeHtml(p.detail)}</p>
      ${meterHtml}
      <div class="check-trace">Steward: ${escapeHtml(p.steward)} · Trace: ${escapeHtml(p.sourceTrace)}</div>
    </div>
  `;
}

function renderProvenanceView(activeEval) {
  const v = activeEval.validation;
  const c = activeEval.caseItem;
  const isConfirmed = Boolean(state.provenanceConfirmedByCase[c.id]);
  const provenanceResources = (activeEval.intakeBundle.entry || [])
    .map((e) => e.resource)
    .filter((r) => r && r.resourceType === 'Provenance');

  return `
    <section class="panel-card">
      <div class="panel-top">
        <div>
          <h3 class="panel-title">HL7 FHIR R4 Provenance and steward gating (${v.counts.provenanceVerified} of ${v.counts.provenanceTotal} verified)</h3>
          <p class="panel-subtitle">Blocks downstream PAS automation when facts rely on unconfirmed OCR/model quotes, expired provenance windows, or drifted steward definition versions.</p>
        </div>
      </div>

      ${
        isConfirmed
          ? `
        <div class="panel-actions">
          <span class="pill pill-ok">✓ Human provenance attestation active</span>
          <button type="button" class="btn-secondary" id="reset-prov-btn">Reset to intake provenance</button>
        </div>
      `
          : ''
      }

      <div class="check-list">
        ${v.provenanceChecks.map(renderProvenanceRow).join('')}
      </div>

      <details class="json-disclosure">
        <summary>Inspect linked FHIR R4 Provenance resources (${provenanceResources.length} entries)</summary>
        <pre class="code-output">${escapeHtml(JSON.stringify(provenanceResources, null, 2))}</pre>
      </details>
    </section>
  `;
}

function renderRoundTripSpotlight(activeEval) {
  const rt = activeEval.roundTrip;
  const stage = state.activeRoundTripStage;

  if (stage === 'crd') {
    const card = rt.crd.card;
    const covInfo = card.coverageInformation;
    const crdPill =
      rt.crd.stageState === 'done'
        ? '<span class="pill pill-ok">✓ CRD hook evaluated</span>'
        : '<span class="pill pill-err">× Blocked on wire</span>';

    return `
      <div class="stage-spotlight">
        <div class="check-row-head">
          <h4 class="panel-title">Stage 1 · Da Vinci CRD order-select coverage card</h4>
          ${crdPill}
        </div>
        <p class="check-detail">${escapeHtml(card.detail)}</p>
        <div class="kv-grid">
          <div class="kv-cell">
            <div class="kv-key">CDS Hooks trigger</div>
            <div class="kv-val kv-mono">${escapeHtml(rt.crd.hook)}</div>
          </div>
          <div class="kv-cell">
            <div class="kv-key">CMS-0057-F decision turnaround</div>
            <div class="kv-val">${escapeHtml(covInfo.cms0057Sla.maxDaysLabel)} (by ${escapeHtml(covInfo.cms0057Sla.decisionDeadlineDate)})</div>
          </div>
          <div class="kv-cell">
            <div class="kv-key">Prior authorization required</div>
            <div class="kv-val">${covInfo.paRequired ? 'Yes · Clinical DTR required' : 'No'}</div>
          </div>
          <div class="kv-cell">
            <div class="kv-key">DTR canonical Questionnaire</div>
            <div class="kv-val kv-mono">${escapeHtml(covInfo.questionnaireCanonical)}</div>
          </div>
        </div>
        <details class="json-disclosure">
          <summary>Inspect Da Vinci CRD order-select request and CDS Hooks card JSON</summary>
          <pre class="code-output">${escapeHtml(JSON.stringify(rt.crd, null, 2))}</pre>
        </details>
      </div>
    `;
  }

  if (stage === 'dtr') {
    const dtr = rt.dtr;
    const dtrPill =
      dtr.status === 'complete'
        ? '<span class="pill pill-ok">✓ DTR prefill complete</span>'
        : dtr.status === 'awaiting_clinician_confirm'
          ? '<span class="pill pill-warn">+ Clinician confirm due</span>'
          : '<span class="pill pill-err">× Gaps or provenance hold</span>';

    const qrResource = (activeEval.intakeBundle.entry || [])
      .map((e) => e.resource)
      .find((r) => r && r.resourceType === 'QuestionnaireResponse');

    return `
      <div class="stage-spotlight">
        <div class="check-row-head">
          <h4 class="panel-title">Stage 2 · Da Vinci DTR QuestionnaireResponse prefill (${dtr.prefilledCount} of ${dtr.totalCount} verified)</h4>
          ${dtrPill}
        </div>
        <p class="panel-subtitle panel-subtitle-spaced">Prefills clinical criteria from EHR and claim feeds while checking Provenance freshness and steward version alignment.</p>
        <div class="check-list">
          ${dtr.items
            .map((item) => {
              const b = dtrStatusBadge(item.dtrStatus);
              return `
                <div class="check-row">
                  <div class="check-row-head">
                    <span class="check-label">${escapeHtml(item.label)}</span>
                    <span class="pill ${b.cls}">${b.glyph} ${escapeHtml(b.label)}</span>
                  </div>
                  <div class="prov-meta-row">
                    <span class="meta-chip">mode: ${escapeHtml(item.provenanceMode)}</span>
                    <span class="meta-chip">def v${escapeHtml(item.definitionVersion)}</span>
                  </div>
                  <p class="check-detail">${escapeHtml(item.detail)}</p>
                </div>
              `;
            })
            .join('')}
        </div>
        <details class="json-disclosure">
          <summary>Inspect Da Vinci DTR QuestionnaireResponse resource JSON</summary>
          <pre class="code-output">${escapeHtml(JSON.stringify(qrResource || dtr, null, 2))}</pre>
        </details>
      </div>
    `;
  }

  if (stage === 'pas') {
    const pas = rt.pas;
    const pasPill = pas.transmittable
      ? '<span class="pill pill-ok">✓ Cleared for $submit</span>'
      : '<span class="pill pill-warn">× Held pre-submission</span>';

    return `
      <div class="stage-spotlight">
        <div class="check-row-head">
          <h4 class="panel-title">Stage 3 · Da Vinci PAS Request Bundle (Claim use="preauthorization")</h4>
          ${pasPill}
        </div>
        <p class="check-detail">Bundles Claim/pas-claim-1 at entry 0 alongside Patient, Coverage, Practitioner, DTR QuestionnaireResponse, LOINC Observations, and linked FHIR R4 Provenance records.</p>
        <div class="kv-grid">
          <div class="kv-cell">
            <div class="kv-key">PAS Bundle profile</div>
            <div class="kv-val kv-mono">profile-pas-request-bundle</div>
          </div>
          <div class="kv-cell">
            <div class="kv-key">Bundled FHIR entries</div>
            <div class="kv-val">${pas.entryCount} entries (${pas.supportingInfoCount} supportingInfo · ${pas.provenanceCount} Provenance)</div>
          </div>
          <div class="kv-cell">
            <div class="kv-key">Focal entry[0] resource</div>
            <div class="kv-val kv-mono">${escapeHtml(pas.claimId)} (use="${escapeHtml(pas.use)}")</div>
          </div>
          <div class="kv-cell">
            <div class="kv-key">Closed-loop Task status</div>
            <div class="kv-val kv-mono">${escapeHtml(activeEval.closedLoopTask.status)}</div>
          </div>
        </div>
        <details class="json-disclosure">
          <summary>Inspect Da Vinci PAS Request Bundle and Closed-Loop Task JSON</summary>
          <pre class="code-output">${escapeHtml(JSON.stringify({ pasBundle: activeEval.pasBundle, closedLoopTask: activeEval.closedLoopTask }, null, 2))}</pre>
        </details>
      </div>
    `;
  }

  const pr = rt.payerResponse;
  const dispBadge = dispositionBadge(pr.disposition);
  const canAttestProv = activeEval.validation.overallStatus === 'hold_provenance_review';
  const canAttestClin = activeEval.validation.overallStatus === 'clinician_confirmation';

  return `
    <div class="stage-spotlight">
      <div class="check-row-head">
        <h4 class="panel-title">Stage 4 · Payer ClaimResponse and X12 278 adjudication</h4>
        <span class="pill ${dispBadge.cls}">${dispBadge.glyph} ${escapeHtml(dispBadge.label)}</span>
      </div>
      <p class="check-detail">${escapeHtml(pr.claimResponse.disposition)}</p>

      <div class="kv-grid">
        <div class="kv-cell">
          <div class="kv-key">FHIR ClaimResponse.outcome</div>
          <div class="kv-val kv-mono">${
            pr.fhirOutcome === pr.disposition
              ? escapeHtml(pr.fhirOutcome)
              : `${escapeHtml(pr.fhirOutcome)} (FHIR code for ${escapeHtml(pr.disposition)})`
          }</div>
        </div>
        <div class="kv-cell">
          <div class="kv-key">X12 005010X217 (278) HCR01</div>
          <div class="kv-val">${escapeHtml(pr.x12.hcr01Code)} · ${escapeHtml(pr.x12.hcr01Label)}</div>
        </div>
        <div class="kv-cell">
          <div class="kv-key">${
            pr.disposition === 'complete'
              ? 'Prior authorization number (preAuthRef)'
              : pr.disposition === 'pended'
                ? 'X12 PWK01 pended attachment type'
                : 'X12 AAA gateway reject codes'
          }</div>
          <div class="kv-val kv-mono">${
            pr.disposition === 'complete'
              ? `${escapeHtml(pr.authNumber)} (${escapeHtml(pr.effectivePeriod.start)} to ${escapeHtml(pr.effectivePeriod.end)})`
              : pr.disposition === 'pended'
                ? `PWK ${escapeHtml(pr.x12.pwkAttachmentType.code)} · ${escapeHtml(pr.x12.pwkAttachmentType.label)}`
                : escapeHtml(pr.x12.aaaRejectCodes.map((a) => `AAA ${a.code}: ${a.label}`).join(' | '))
          }</div>
        </div>
        <div class="kv-cell">
          <div class="kv-key">CMS-0057-F SLA window</div>
          <div class="kv-val">${escapeHtml(pr.sla.maxDaysLabel)} · due ${escapeHtml(pr.sla.decisionDeadlineDate)}</div>
        </div>
      </div>

      ${
        pr.disposition === 'pended' && pr.requestedItems?.length
          ? `
        <div class="draft-box">
          <strong>Pended documentation request (CommunicationRequest/commreq-pas-pend-1):</strong>
          <ul class="sources-list">
            ${pr.requestedItems.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}
          </ul>
        </div>
      `
          : ''
      }

      ${
        pr.disposition === 'error' && pr.x12.aaaRejectCodes?.length
          ? `
        <div class="draft-box">
          <strong>Gateway wire validation rejections (X12 278 AAA):</strong>
          <ul class="sources-list">
            ${pr.x12.aaaRejectCodes.map((a) => `<li><strong>AAA ${escapeHtml(a.code)}:</strong> ${escapeHtml(a.detail)}</li>`).join('')}
          </ul>
        </div>
      `
          : ''
      }

      ${
        canAttestProv || canAttestClin
          ? `
        <div class="panel-actions panel-actions-compact">
          ${
            canAttestProv
              ? `<button type="button" class="btn-secondary" id="rt-attest-prov-btn">Apply human provenance attestation + re-run 278</button>`
              : `<button type="button" class="btn-secondary" id="rt-attest-clin-btn">Apply clinician severity sign-off + re-run 278</button>`
          }
        </div>
      `
          : ''
      }

      <details class="json-disclosure">
        <summary>Inspect Da Vinci PAS Response Bundle (ClaimResponse${pr.pendedDocumentationRequest ? ' + CommunicationRequest' : ''}) JSON</summary>
        <pre class="code-output">${escapeHtml(JSON.stringify(pr.responseBundle, null, 2))}</pre>
      </details>
    </div>
  `;
}

function renderRoundTripView(activeEval) {
  const rt = activeEval.roundTrip;
  const stageDefs = [
    { id: 'crd', num: '1', title: 'CRD order-select', sub: rt.steps[0].label, state: rt.steps[0].state },
    { id: 'dtr', num: '2', title: 'DTR prefill', sub: rt.steps[1].label, state: rt.steps[1].state },
    { id: 'pas', num: '3', title: 'PAS Claim', sub: rt.steps[2].label, state: rt.steps[2].state },
    { id: 'response', num: '4', title: 'ClaimResponse', sub: rt.steps[3].label, state: rt.steps[3].state }
  ];

  const stripHtml = [];
  stageDefs.forEach((s, idx) => {
    const selectedCls = state.activeRoundTripStage === s.id ? 'is-selected' : '';
    const pillCls = s.state === 'done' ? 'pill-ok' : s.state === 'active' ? 'pill-warn' : 'pill-err';
    const glyph = s.state === 'done' ? '✓' : s.state === 'active' ? '+' : '×';
    stripHtml.push(`
      <button type="button" class="rt-stage-btn ${selectedCls}" data-rt-stage="${s.id}">
        <div class="rt-stage-head">
          <span class="rt-stage-title">${s.num}. ${escapeHtml(s.title)}</span>
          <span class="pill ${pillCls}">${glyph}</span>
        </div>
        <span class="rt-stage-sub">${escapeHtml(s.sub)}</span>
      </button>
    `);
    if (idx < stageDefs.length - 1) {
      stripHtml.push('<span class="rt-arrow rt-arrow-right" aria-hidden="true">→</span>');
      stripHtml.push('<span class="rt-arrow rt-arrow-down" aria-hidden="true">↓</span>');
    }
  });

  return `
    <section class="panel-card">
      <div class="panel-top">
        <div>
          <h3 class="panel-title">CMS-0057-F prior authorization API round-trip</h3>
          <p class="panel-subtitle">End-to-end Da Vinci CRD, DTR, and PAS workflow with X12 278 adjudication. Select any stage to inspect its contract.</p>
        </div>
      </div>

      <div class="roundtrip-strip" role="group" aria-label="CMS-0057-F prior authorization round-trip stages">
        ${stripHtml.join('')}
      </div>

      ${renderRoundTripSpotlight(activeEval)}
    </section>
  `;
}

function renderTranslatorView(activeEval) {
  const c = activeEval.caseItem;
  const hasHl7 = Boolean(c.hl7Message);
  const currentHl7 = state.hl7EditsByCase[c.id] ?? c.hl7Message ?? '';

  if (!hasHl7) {
    return `
      <section class="panel-card">
        <div class="panel-top">
          <div>
            <h3 class="panel-title">Native HL7 FHIR R4 EHR intake bundle</h3>
            <p class="panel-subtitle">${escapeHtml(c.patientDisplay)} arrived directly as an HL7 FHIR R4 Bundle (${activeEval.intakeBundle.entry.length} resources including linked Provenance). Select any HL7 v2 case in the queue to edit pipe-delimited segments live.</p>
          </div>
        </div>
        <pre class="code-output">${escapeHtml(JSON.stringify(activeEval.intakeBundle, null, 2))}</pre>
      </section>
    `;
  }

  return `
    <section class="panel-card">
      <div class="panel-top">
        <div>
          <h3 class="panel-title">Live HL7 v2.5.1 (${escapeHtml(activeEval.metadata.messageType)}) to HL7 FHIR R4 Bundle translator</h3>
          <p class="panel-subtitle">Edit any segment field (PID-7 DOB, PRD-7 NPI, IN1-36 subscriber ID, OBX-14 lab date, or NTE packet and PROVENANCE metadata) and run deterministic normalization.</p>
        </div>
      </div>
      <div class="quick-mutations">
        <button type="button" class="btn-secondary" id="apply-hl7-btn">Translate + re-run checks</button>
        <button type="button" class="btn-secondary" id="reset-hl7-btn">Reset to original message</button>
      </div>
      ${state.parseError ? `<p class="check-detail parse-error-msg">× ${escapeHtml(state.parseError)}</p>` : ''}
      <div class="translator-grid">
        <div>
          <label for="hl7-textarea" class="plan-label">Inbound HL7 v2.5.1 pipe-delimited message</label>
          <textarea id="hl7-textarea" class="code-editor" spellcheck="false">${escapeHtml(currentHl7)}</textarea>
        </div>
        <div>
          <span class="plan-label">Normalized HL7 FHIR R4 Bundle (${activeEval.intakeBundle.entry.length} resources)</span>
          <pre class="code-output">${escapeHtml(JSON.stringify(activeEval.intakeBundle, null, 2))}</pre>
        </div>
      </div>
    </section>
  `;
}

function bindDeskEvents(activeEval) {
  const caseId = activeEval.caseItem.id;

  document.querySelectorAll('.mode-btn').forEach((btn) => {
    const mode = btn.getAttribute('data-mode');
    const isActive = mode === state.activeMode;
    btn.classList.toggle('is-active', isActive);
    btn.setAttribute('aria-selected', isActive ? 'true' : 'false');
    btn.onclick = () => {
      state.activeMode = mode;
      state.copiedNotice = '';
      render();
    };
  });

  document.querySelectorAll('.rt-stage-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activeRoundTripStage = btn.getAttribute('data-rt-stage');
      render();
    });
  });

  document.getElementById('reset-prov-btn')?.addEventListener('click', () => {
    delete state.provenanceConfirmedByCase[caseId];
    if (caseId === 'simone-beaulieu-provenance-gate') state.simoneQuoteSigned = false;
    state.copiedNotice = '';
    render();
  });

  document.getElementById('reset-clinician-btn')?.addEventListener('click', () => {
    delete state.clinicianConfirmedByCase[caseId];
    state.copiedNotice = '';
    render();
  });

  document.getElementById('rt-attest-prov-btn')?.addEventListener('click', () => {
    state.provenanceConfirmedByCase[caseId] = true;
    if (caseId === 'simone-beaulieu-provenance-gate') state.simoneQuoteSigned = true;
    state.copiedNotice = '✓ Provenance attested and 278 re-adjudicated';
    render();
  });

  document.getElementById('rt-attest-clin-btn')?.addEventListener('click', () => {
    state.clinicianConfirmedByCase[caseId] = true;
    state.copiedNotice = '✓ Clinician sign-off recorded and 278 certified';
    render();
  });

  document.getElementById('apply-hl7-btn')?.addEventListener('click', () => {
    const textarea = document.getElementById('hl7-textarea');
    if (!textarea) return;
    try {
      evaluateCase(activeEval.caseItem, {
        planId: state.selectedPlanId,
        hl7Override: textarea.value
      });
      state.hl7EditsByCase[caseId] = textarea.value;
      state.parseError = null;
      state.copiedNotice = '✓ Re-translated HL7 v2 message';
      render();
    } catch (err) {
      state.parseError = err.message;
      render();
    }
  });

  document.getElementById('reset-hl7-btn')?.addEventListener('click', () => {
    delete state.hl7EditsByCase[caseId];
    state.parseError = null;
    state.copiedNotice = '';
    render();
  });
}

function render() {
  renderPlanSelector();
  renderNavigation();

  const allEvals = SYNTHETIC_CASES.map((c) => evaluateWithState(c));
  const selectedCase = getCaseById(state.selectedCaseId);
  const activeEval = allEvals.find((ev) => ev.caseItem.id === selectedCase.id) || allEvals[0];

  renderPitchView(allEvals);
  renderCaseView();
  renderDataAskView();
  renderStandardsView();

  renderPipeline(activeEval);
  renderQueue(allEvals);
  renderNextMove(activeEval);

  const bodyEl = document.getElementById('desk-body');
  if (bodyEl) {
    if (state.activeMode === 'provenance') {
      bodyEl.innerHTML = renderProvenanceView(activeEval);
    } else if (state.activeMode === 'roundtrip') {
      bodyEl.innerHTML = renderRoundTripView(activeEval);
    } else if (state.activeMode === 'translator') {
      bodyEl.innerHTML = renderTranslatorView(activeEval);
    } else {
      bodyEl.innerHTML = renderReadinessView(activeEval);
    }
  }

  bindDeskEvents(activeEval);

  document.querySelectorAll('.queue-card').forEach((card) => {
    card.addEventListener('click', () => {
      state.selectedCaseId = card.getAttribute('data-case-id');
      state.parseError = null;
      state.copiedNotice = '';
      render();
    });
  });

  document.querySelectorAll('.filter-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      state.queueFilter = chip.getAttribute('data-filter');
      render();
    });
  });
}

if (typeof document !== 'undefined') {
  document.querySelectorAll('.nav-tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      switchView(tab.getAttribute('data-view') || 'pitch');
    });
  });

  document.getElementById('brand-home-link')?.addEventListener('click', (e) => {
    e.preventDefault();
    switchView('pitch');
  });

  document.getElementById('plan-select')?.addEventListener('change', (e) => {
    state.selectedPlanId = e.target.value;
    state.copiedNotice = '';
    render();
  });

  render();
}

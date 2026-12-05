import {
  SYNTHETIC_CASES,
  listPlanProfiles,
  getPlanProfile,
  getCaseById,
  evaluateCase
} from '../engine/index.js';

const state = {
  activeView: 'overview',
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

let lastViewportNarrow = typeof window !== 'undefined' ? window.innerWidth <= 640 : false;

function escapeHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function countWord(n) {
  const words = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight'];
  return words[n] || String(n);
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
  return evaluateCase(caseItem, {
    planId: state.selectedPlanId,
    provenanceConfirmed: Boolean(state.provenanceConfirmedByCase[caseItem.id]),
    clinicianConfirmed: Boolean(state.clinicianConfirmedByCase[caseItem.id]),
    ...(customHl7 !== undefined ? { hl7Override: customHl7 } : {})
  });
}

function classifyOverviewGate(ev) {
  const pr = ev.roundTrip.payerResponse;
  if (pr.x12.hcr01Code === 'A1') return 'cleared';
  const status = ev.validation.overallStatus;
  if (status === 'hold_interface_error' || pr.x12.hcr01Code === 'A3') return 'wire';
  if (status === 'hold_provenance_review') return 'provenance';
  if (
    status === 'hold_incomplete_packet' ||
    status === 'hold_illegible_scan' ||
    status === 'hold_admin_gap'
  ) {
    return 'packet';
  }
  return 'clinical';
}

function preferredModeForCase(caseId) {
  if (caseId === 'simone-beaulieu-provenance-gate') return 'provenance';
  if (caseId === 'owen-lindqvist-interface-defect') return 'roundtrip';
  return 'readiness';
}

function openCaseInDesk(caseId, mode) {
  state.activeView = 'desk';
  state.selectedCaseId = caseId;
  state.activeMode = mode || preferredModeForCase(caseId);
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

  const overviewEl = document.getElementById('overview-view');
  const deskEl = document.getElementById('desk-view');
  const standardsEl = document.getElementById('standards-view');

  if (overviewEl) overviewEl.hidden = state.activeView !== 'overview';
  if (deskEl) deskEl.hidden = state.activeView !== 'desk';
  if (standardsEl) standardsEl.hidden = state.activeView !== 'standards';
}

function renderOverviewView(allEvals) {
  const container = document.getElementById('overview-view');
  if (!container) return;

  const activePlan = getPlanProfile(state.selectedPlanId);
  const totalCount = allEvals.length;
  const missEvals = allEvals.filter((ev) => ev.roundTrip.payerResponse.x12.hcr01Code !== 'A1');
  const missCount = missEvals.length;

  const groupDefs = [
    { id: 'wire', label: 'Wire defect', code: '278 A3', barClass: 'gate-bar-wire', items: [] },
    { id: 'packet', label: 'Packet or admin hold', code: '278 A4', barClass: 'gate-bar-packet', items: [] },
    { id: 'provenance', label: 'Provenance or steward gate', code: '278 A4', barClass: 'gate-bar-provenance', items: [] },
    { id: 'clinical', label: 'Clinical review or confirm', code: '278 A4', barClass: 'gate-bar-clinical', items: [] },
    { id: 'cleared', label: 'Cleared for PAS', code: '278 A1', barClass: 'gate-bar-cleared', items: [] }
  ];

  const byId = Object.fromEntries(groupDefs.map((g) => [g.id, g]));
  allEvals.forEach((ev) => {
    const key = classifyOverviewGate(ev);
    byId[key].items.push(ev);
  });

  const activeGateCount = groupDefs.filter((g) => g.id !== 'cleared' && g.items.length > 0).length;
  const clearedCount = byId.cleared.items.length;

  const headlineHtml =
    missCount > 0
      ? `${missCount} of ${totalCount} referrals miss first-pass 278 A1 clearance, <em>across ${countWord(activeGateCount)} distinct ${activeGateCount === 1 ? 'gate' : 'gates'}</em>`
      : `All ${totalCount} referrals clear <em>first-pass 278 A1 authorization</em>`;

  const narrow = typeof window !== 'undefined' && window.innerWidth <= 640;
  const W = narrow ? 358 : 620;
  const L = 0;
  const R = narrow ? 54 : 148;
  const scaleMax = Math.max(4, ...groupDefs.map((g) => g.items.length));
  const x = (val) => L + (val / scaleMax) * (W - L - R);
  const T = 28;
  const rowH = narrow ? 50 : 54;
  const barH = narrow ? 16 : 18;
  const H = T + groupDefs.length * rowH + 6;

  const ticks = [];
  for (let i = 0; i <= scaleMax; i += 1) {
    const tx = x(i);
    ticks.push(`
      <g>
        <line x1="${tx}" x2="${tx}" y1="${T - 6}" y2="${H - 4}" class="g-grid" />
        <text x="${tx}" y="${T - 13}" class="g-tick" text-anchor="${i === 0 ? 'start' : 'middle'}">${i}</text>
      </g>
    `);
  }

  const bars = groupDefs.map((g, idx) => {
    const y = T + idx * rowH;
    const count = g.items.length;
    const width = count > 0 ? Math.max(12, x(count) - L) : 4;
    const barCls = count > 0 ? g.barClass : 'gate-bar-empty';
    const countLabel = `${count} ${count === 1 ? 'referral' : 'referrals'}`;
    return `
      <g>
        <text x="${L}" y="${y + 15}" class="g-label">${escapeHtml(g.label)} <tspan class="g-code">· ${escapeHtml(g.code)}</tspan></text>
        <rect x="${L}" y="${y + 23}" width="${width}" height="${barH}" rx="1" class="${barCls}" />
        <text x="${L + width + 9}" y="${y + 23 + (narrow ? 12.5 : 14)}" class="g-val">${escapeHtml(countLabel)}</text>
      </g>
    `;
  });

  let braceHtml = '';
  if (!narrow && missCount > 0) {
    const yTop = T + 23 + barH / 2;
    const yBot = T + 3 * rowH + 23 + barH / 2;
    const yMid = (yTop + yBot) / 2;
    const bx = W - 122;
    braceHtml = `
      <g>
        <path class="g-brace" d="M ${bx} ${yTop} h 10 v ${yBot - yTop} h -10 M ${bx + 10} ${yMid} h 8" />
        <text x="${bx + 26}" y="${yMid - 4}" class="g-brace-val">${missCount} of ${totalCount}</text>
        <text x="${bx + 26}" y="${yMid + 14}" class="g-brace-sub">miss 278 A1</text>
      </g>
    `;
  }

  const ariaChartSummary = groupDefs.map((g) => `${g.label} (${g.code}): ${g.items.length}`).join(', ');

  const indexRowsHtml = groupDefs
    .map((g) => {
      const linksHtml =
        g.items.length > 0
          ? g.items
              .map(
                (ev) =>
                  `<button type="button" class="gate-case-btn" data-open-case="${escapeHtml(ev.caseItem.id)}">${escapeHtml(ev.caseItem.patientDisplay)}</button>`
              )
              .join('')
          : '<span class="gate-empty-note">None under this rulebook</span>';
      return `
        <div class="gate-index-row">
          <span class="gate-index-name"><span class="gate-swatch ${g.id}" aria-hidden="true"></span>${escapeHtml(g.label)}</span>
          <div class="gate-case-links">${linksHtml}</div>
        </div>
      `;
    })
    .join('');

  container.innerHTML = `
    <div class="overview-lead">
      <div class="overview-copy">
        <span class="overview-kicker">Synthetic intake · ${escapeHtml(activePlan.name)}</span>
        <h1 class="overview-headline">${headlineHtml}</h1>
        <p class="overview-standfirst">
          An X12 278 pend or gateway error mixes wire defects, missing fax pages, unconfirmed OCR quotes, and expired safety labs into one queue. Separating those gates stops administrative or provenance holds from reading as clinical denials.
        </p>
        <div class="overview-actions">
          <button type="button" class="btn-editorial-primary" id="overview-open-desk-btn">Open referral queue</button>
          <button type="button" class="btn-editorial-link" id="overview-simone-btn">Inspect Simone's provenance gate</button>
        </div>
      </div>

      <figure class="overview-fig">
        <div class="overview-fig-head">
          <figcaption class="overview-fig-title">
            First-pass disposition across ${totalCount} synthetic referrals (${clearedCount} cleared for PAS)
          </figcaption>
          <p class="overview-fig-sub">
            Grouped by the stopping gate under ${escapeHtml(activePlan.name)}. Select any patient below to inspect the referral.
          </p>
        </div>

        <svg viewBox="0 0 ${W} ${H}" class="gate-chart-svg" role="img" aria-label="${escapeHtml(ariaChartSummary)}">
          ${ticks.join('')}
          ${bars.join('')}
          ${braceHtml}
        </svg>

        <div class="gate-index" aria-label="Jump to referral by gate">
          ${indexRowsHtml}
        </div>

        <div class="overview-fig-note">
          <p><strong>Active rulebook:</strong> ${escapeHtml(activePlan.summary)}</p>
          <button type="button" class="btn-editorial-link" id="overview-standards-btn">Compare all three plan rulebooks</button>
        </div>
      </figure>
    </div>
  `;

  document.getElementById('overview-open-desk-btn')?.addEventListener('click', () => {
    state.activeView = 'desk';
    render();
    if (typeof window !== 'undefined' && window.scrollTo) window.scrollTo(0, 0);
  });

  document.getElementById('overview-simone-btn')?.addEventListener('click', () => {
    openCaseInDesk('simone-beaulieu-provenance-gate', 'provenance');
  });

  document.getElementById('overview-standards-btn')?.addEventListener('click', () => {
    state.activeView = 'standards';
    render();
    if (typeof window !== 'undefined' && window.scrollTo) window.scrollTo(0, 0);
  });

  container.querySelectorAll('[data-open-case]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const caseId = btn.getAttribute('data-open-case');
      openCaseInDesk(caseId, preferredModeForCase(caseId));
    });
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
              <h2 class="rulebook-card-title">${escapeHtml(p.name)}</h2>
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
      <span class="overview-kicker">Plan rulebooks &amp; public standards</span>
      <h1 class="standards-title">Fictional payer rulebooks and public clinical citations</h1>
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
    const crdPill = rt.crd.stageState === 'done'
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

  renderOverviewView(allEvals);
  renderStandardsView();

  renderPipeline(activeEval);
  renderQueue(allEvals);
  renderNextMove(activeEval);

  const bodyEl = document.getElementById('desk-body');
  if (state.activeMode === 'provenance') {
    bodyEl.innerHTML = renderProvenanceView(activeEval);
  } else if (state.activeMode === 'roundtrip') {
    bodyEl.innerHTML = renderRoundTripView(activeEval);
  } else if (state.activeMode === 'translator') {
    bodyEl.innerHTML = renderTranslatorView(activeEval);
  } else {
    bodyEl.innerHTML = renderReadinessView(activeEval);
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

document.querySelectorAll('.nav-tab').forEach((tab) => {
  tab.addEventListener('click', () => {
    state.activeView = tab.getAttribute('data-view') || 'overview';
    render();
    if (typeof window !== 'undefined' && window.scrollTo) window.scrollTo(0, 0);
  });
});

document.getElementById('brand-home-link')?.addEventListener('click', (e) => {
  e.preventDefault();
  state.activeView = 'overview';
  render();
  if (typeof window !== 'undefined' && window.scrollTo) window.scrollTo(0, 0);
});

document.getElementById('plan-select')?.addEventListener('change', (e) => {
  state.selectedPlanId = e.target.value;
  state.copiedNotice = '';
  render();
});

if (typeof window !== 'undefined') {
  window.addEventListener('resize', () => {
    const nowNarrow = window.innerWidth <= 640;
    if (nowNarrow !== lastViewportNarrow) {
      lastViewportNarrow = nowNarrow;
      if (state.activeView === 'overview') {
        render();
      }
    }
  });
}

render();

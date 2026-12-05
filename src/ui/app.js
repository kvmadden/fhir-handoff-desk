import {
  SYNTHETIC_CASES,
  listPlanProfiles,
  getCaseById,
  evaluateCase
} from '../engine/index.js';

const state = {
  selectedCaseId: SYNTHETIC_CASES[0].id,
  selectedPlanId: 'meridian-strict',
  activeMode: 'readiness',
  queueFilter: 'all',
  hl7EditsByCase: {},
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

function overallBadge(overallStatus) {
  switch (overallStatus) {
    case 'ready_to_submit':
      return { glyph: '✓', label: 'Ready for PAS', cls: 'pill-ok', tone: 'tone-ok', bucket: 'ready' };
    case 'clinician_confirmation':
      return { glyph: '+', label: 'Clinician confirm', cls: 'pill-warn', tone: 'tone-warn', bucket: 'confirm' };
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
  if (status === 'pass' || status === 'meets') {
    return { glyph: '✓', label: status === 'meets' ? 'Meets' : 'Pass', cls: 'pill-ok' };
  }
  if (status === 'clinician_confirm') {
    return { glyph: '+', label: 'Clinician confirm', cls: 'pill-warn' };
  }
  if (status === 'uncertain') {
    return { glyph: '·', label: 'Uncertain', cls: 'pill-warn' };
  }
  if (status === 'admin_gap') {
    return { glyph: '×', label: 'Admin gap', cls: 'pill-info' };
  }
  if (status === 'does_not_meet') {
    return { glyph: '×', label: 'Does not meet', cls: 'pill-err' };
  }
  return { glyph: '×', label: 'Wire defect', cls: 'pill-err' };
}

function evaluateWithState(caseItem) {
  const customHl7 = state.hl7EditsByCase[caseItem.id];
  return evaluateCase(caseItem, {
    planId: state.selectedPlanId,
    ...(customHl7 ? { hl7Override: customHl7 } : {})
  });
}

function renderPlanSelector() {
  const select = document.getElementById('plan-select');
  const plans = listPlanProfiles();
  select.innerHTML = plans
    .map(
      (p) =>
        `<option value="${escapeHtml(p.id)}" ${p.id === state.selectedPlanId ? 'selected' : ''}>${escapeHtml(p.name)}</option>`
    )
    .join('');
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
    { id: 'hold', label: `Needs fix (${counts.hold})` },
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

  const primaryBtnLabel = v.readyForPas ? 'Download Da Vinci PAS Bundle (.json)' : 'Copy clinic outreach note';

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
  const sources = v.protocol.sources || [];

  return `
    <section class="panel-card">
      <div class="panel-top">
        <div>
          <h3 class="panel-title">Clinical criteria (${v.counts.clinicalMeets} of ${v.counts.clinicalTotal} aligned)</h3>
          <p class="panel-subtitle">${escapeHtml(v.protocol.medicationLabel)} · Rulebook: ${escapeHtml(v.plan.summary)}</p>
        </div>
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
          <p class="panel-subtitle">Checks internal Bundle references, CMS 80840 NPI Luhn check digits, ICD-10-CM, RxNorm, and closed-loop Task linkage.</p>
        </div>
      </div>
      <div class="check-list">
        ${v.schemaChecks.map(renderCheckRow).join('')}
      </div>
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
            <p class="panel-subtitle">${escapeHtml(c.patientDisplay)} arrived directly as an HL7 FHIR R4 Bundle (${activeEval.intakeBundle.entry.length} resources). Select any HL7 v2 case in the queue to edit pipe-delimited segments live.</p>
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
          <p class="panel-subtitle">Edit any segment field (PID-7 DOB, PRD-7 NPI, IN1-36 subscriber ID, OBX-14 lab date, or NTE packet metadata) and run deterministic normalization.</p>
        </div>
      </div>
      <div class="quick-mutations">
        <button type="button" class="btn-secondary" id="apply-hl7-btn">Translate + re-run checks</button>
        <button type="button" class="btn-secondary" id="reset-hl7-btn">Reset to original message</button>
      </div>
      ${state.parseError ? `<p class="check-detail" style="color: var(--err-ink); margin-bottom: 10px;">× ${escapeHtml(state.parseError)}</p>` : ''}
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

function renderPasView(activeEval) {
  return `
    <section class="panel-card">
      <div class="panel-top">
        <div>
          <h3 class="panel-title">HL7 Da Vinci PAS Request Bundle (Claim use="preauthorization")</h3>
          <p class="panel-subtitle">Profile: ${escapeHtml(activeEval.pasBundle.meta.profile[0])} · ${activeEval.pasBundle.entry.length} bundled entries with Claim first.</p>
        </div>
      </div>
      <div class="translator-grid">
        <div>
          <span class="plan-label">Da Vinci PAS Request Bundle JSON</span>
          <pre class="code-output">${escapeHtml(JSON.stringify(activeEval.pasBundle, null, 2))}</pre>
        </div>
        <div>
          <span class="plan-label">Closed-loop FHIR R4 Referral Task</span>
          <pre class="code-output">${escapeHtml(JSON.stringify(activeEval.closedLoopTask, null, 2))}</pre>
        </div>
      </div>
    </section>
  `;
}

function bindDeskEvents(activeEval) {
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

  document.getElementById('apply-hl7-btn')?.addEventListener('click', () => {
    const textarea = document.getElementById('hl7-textarea');
    if (!textarea) return;
    try {
      evaluateCase(activeEval.caseItem, {
        planId: state.selectedPlanId,
        hl7Override: textarea.value
      });
      state.hl7EditsByCase[activeEval.caseItem.id] = textarea.value;
      state.parseError = null;
      state.copiedNotice = '✓ Re-translated HL7 v2 message';
      render();
    } catch (err) {
      state.parseError = err.message;
      render();
    }
  });

  document.getElementById('reset-hl7-btn')?.addEventListener('click', () => {
    delete state.hl7EditsByCase[activeEval.caseItem.id];
    state.parseError = null;
    state.copiedNotice = '';
    render();
  });
}

function render() {
  renderPlanSelector();
  const allEvals = SYNTHETIC_CASES.map((c) => evaluateWithState(c));
  const selectedCase = getCaseById(state.selectedCaseId);
  const activeEval = allEvals.find((ev) => ev.caseItem.id === selectedCase.id) || allEvals[0];

  renderPipeline(activeEval);
  renderQueue(allEvals);
  renderNextMove(activeEval);

  const bodyEl = document.getElementById('desk-body');
  if (state.activeMode === 'translator') {
    bodyEl.innerHTML = renderTranslatorView(activeEval);
  } else if (state.activeMode === 'pas') {
    bodyEl.innerHTML = renderPasView(activeEval);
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

document.getElementById('plan-select')?.addEventListener('change', (e) => {
  state.selectedPlanId = e.target.value;
  state.copiedNotice = '';
  render();
});

render();

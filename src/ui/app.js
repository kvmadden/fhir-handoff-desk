import {
  SYNTHETIC_CASES,
  listPlanProfiles,
  evaluateCase,
  getCaseFaxFixture,
  validateNpi,
  PII_REDACTION_BENCHMARK,
  ROUTING_EVAL_120_BENCHMARK,
  normalizeClinicalMeasurement,
  calculateCkdEpi2021Egfr,
  X12_278_AAA_RECOVERY_CATALOG,
  mapX12AaaRejectToRecovery
} from '../engine/index.js';

const CHAPTERS = [
  { id: 'ch-01', num: '01', label: 'Fax intake' },
  { id: 'ch-02', num: '02', label: 'Privacy screen' },
  { id: 'ch-03', num: '03', label: 'Chart quotes' },
  { id: 'ch-04', num: '04', label: 'Pharmacist sign-off' },
  { id: 'ch-05', num: '05', label: 'Payer delivery' }
];

const state = {
  chapterId: 'ch-01',
  caseId: SYNTHETIC_CASES[0].id,
  planId: 'meridian-strict',
  simulateRedactorFault: false,
  provenanceConfirmed: false,
  clinicianConfirmed: false,
  egfr: {
    creatinine: 1.42,
    unit: 'mg/dL',
    age: 64,
    sex: 'F',
    ldlMmol: 3.4,
    a1cIfcc: 64
  },
  aaaCode: '42'
};

function cleanCopy(str) {
  return String(str ?? '')
    .replace(/\u2014/g, ', ')
    .replace(/\u2013/g, ' to ')
    .replace(/;/g, '.');
}

function esc(str) {
  return cleanCopy(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function rawEsc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function toneForStatus(status) {
  const s = String(status || '').toLowerCase();
  if (s === 'ready' || s === 'pass' || s === 'passed' || s === 'complete' || s === 'evidence_found' || s === 'clean') {
    return 'tone-ok';
  }
  if (s === 'blocked' || s === 'fail' || s === 'failed' || s === 'error' || s === 'missing') {
    return 'tone-stop';
  }
  return 'tone-warn';
}

function getSelectedCase() {
  return SYNTHETIC_CASES.find((c) => c.id === state.caseId) || SYNTHETIC_CASES[0];
}

function buildPacketBanner(evalResult) {
  const { caseItem, validation, redaction, roundTrip } = evalResult;
  const pasState = redaction.blocked
    ? { label: 'Outbound blocked (redactor fault)', tone: 'tone-stop' }
    : validation.readyForPas
      ? { label: `PAS ready · ${roundTrip.payerResponse.x12.hcr01Code}`, tone: 'tone-ok' }
      : { label: `Hold · ${validation.oneNextMove.code}`, tone: 'tone-warn' };

  return `
    <div class="packet-banner">
      <div>
        <p class="packet-meta-title">${esc(caseItem.patientDisplay)} · ${esc(caseItem.therapyShort)}</p>
        <p class="packet-meta-sub">${esc(caseItem.specialty)} · ${esc(caseItem.intakeChannel)} · Plan: ${esc(validation.plan.name)}</p>
      </div>
      <span class="status-badge ${pasState.tone}">${esc(pasState.label)}</span>
    </div>
  `;
}

function buildPager() {
  const idx = CHAPTERS.findIndex((c) => c.id === state.chapterId);
  const prev = idx > 0 ? CHAPTERS[idx - 1] : null;
  const next = idx < CHAPTERS.length - 1 ? CHAPTERS[idx + 1] : null;
  return `
    <nav class="chapter-pager" aria-label="Chapter step navigation">
      <div>
        ${prev ? `<button type="button" class="btn-secondary" data-goto-chapter="${prev.id}">Previous: ${prev.num} ${esc(prev.label)}</button>` : ''}
      </div>
      <div>
        ${next ? `<button type="button" class="btn-secondary" data-goto-chapter="${next.id}">Next: ${next.num} ${esc(next.label)}</button>` : `<a class="header-back-link" href="/projects/clinical-evidence-map/">Return to PA review case note</a>`}
      </div>
    </nav>
  `;
}

function renderChapter01(evalResult) {
  const { caseItem, redaction, evidenceMap, validation, roundTrip } = evalResult;
  const evFound = evidenceMap.criteria.filter((c) => c.status === 'evidence_found').length;
  const evTotal = evidenceMap.criteria.length;
  const provCount = validation.provenanceRecords.length;

  return `
    <section class="chapter-panel" id="panel-ch-01" role="tabpanel" aria-labelledby="tab-ch-01">
      <p class="eyebrow">01 · Clinical intake bottleneck</p>
      <h1 class="chapter-title">Why specialty prior authorization breaks between the clinic fax and the payer gateway</h1>
      <p class="chapter-lede">
        Specialty referrals arrive as multi-page clinic faxes or legacy HL7 v2 orders carrying mixed laboratory units, undated step-therapy notes, and unverified transcriptions. Transmitting an incomplete packet triggers avoidable X12 278 rejections, while routing raw clinic faxes directly into a language model exposes patient identifiers.
      </p>

      ${buildPacketBanner(evalResult)}

      <div class="specimen-box">
        <div class="specimen-header">
          <h2 class="specimen-title">Four deterministic gates on ${esc(caseItem.patientDisplay)}</h2>
          <p class="specimen-caption">Selected scenario: ${esc(caseItem.referenceDate)}</p>
        </div>
        <ul class="ledger-list">
          <li class="ledger-row">
            <span class="ledger-label">Gate 01 · Screening</span>
            <span class="ledger-body">
              <strong>Pre-model identifier guard:</strong> ${redaction.blocked ? 'Blocked fail-closed before extraction.' : `Screened ${redaction.identifierCount} synthetic identifier spans while preserving ${redaction.preservedCount} clinical lab and dosing spans.`}
            </span>
            <span class="status-badge ${redaction.blocked ? 'tone-stop' : 'tone-ok'}">${redaction.blocked ? 'Blocked' : 'Screened'}</span>
          </li>
          <li class="ledger-row">
            <span class="ledger-label">Gate 02 · Evidence</span>
            <span class="ledger-body">
              <strong>Verbatim chart spans:</strong> ${evFound} of ${evTotal} plan criteria anchored to verified character offsets (OCR confidence ${evidenceMap.ocrConfidence}%).
            </span>
            <span class="status-badge ${toneForStatus(evidenceMap.routingDecision)}">${esc(evidenceMap.routingDecision)}</span>
          </li>
          <li class="ledger-row">
            <span class="ledger-label">Gate 03 · Provenance</span>
            <span class="ledger-body">
              <strong>US Core Steward gate:</strong> ${provCount} Provenance resources evaluated across LOINC recency windows and clinician attestation rules.
            </span>
            <span class="status-badge ${validation.readyForPas ? 'tone-ok' : 'tone-warn'}">${validation.readyForPas ? 'Verified' : 'Hold for review'}</span>
          </li>
          <li class="ledger-row">
            <span class="ledger-label">Gate 04 · CMS-0057-F</span>
            <span class="ledger-body">
              <strong>Single next move:</strong> ${esc(validation.oneNextMove.headline)}. Payer 278 status: ${esc(roundTrip.payerResponse.x12.hcr01Code)} (${esc(roundTrip.payerResponse.x12.hcr01Label)}).
            </span>
            <span class="status-badge ${toneForStatus(roundTrip.payerResponse.disposition)}">${esc(roundTrip.payerResponse.x12.hcr01Code)}</span>
          </li>
        </ul>
      </div>

      <p class="quiet-note">
        Switch the synthetic referral packet or fictional health plan in the top bar to watch how strict trial-date rules, lab recency windows, and HL7 v2 translations alter the downstream decision.
      </p>
      ${buildPager()}
    </section>
  `;
}

function extractFourRepresentativeLines(rawFax, redactedText, removedSpans) {
  const rawLines = String(rawFax || '').split('\n').map((l) => l.trim()).filter(Boolean);
  const redLines = String(redactedText || '').split('\n').map((l) => l.trim()).filter(Boolean);
  const pairs = [];
  for (let i = 0; i < Math.min(rawLines.length, redLines.length); i += 1) {
    if (rawLines[i] !== redLines[i]) {
      pairs.push({ before: rawLines[i], after: redLines[i] });
    }
    if (pairs.length === 4) break;
  }
  if (pairs.length === 0) {
    return removedSpans.slice(0, 4).map((s) => ({
      before: `${s.label}: ${s.original}`,
      after: `${s.label}: ${s.token}`
    }));
  }
  return pairs;
}

function renderChapter02(evalResult) {
  const { caseItem, redaction } = evalResult;
  const fixture = getCaseFaxFixture(caseItem.id);
  const sampleRows = extractFourRepresentativeLines(
    fixture.rawClinicFax,
    redaction.text,
    redaction.removedSpans || []
  );

  return `
    <section class="chapter-panel" id="panel-ch-02" role="tabpanel" aria-labelledby="tab-ch-02">
      <p class="eyebrow">02 · Deterministic pre-model screening</p>
      <h1 class="chapter-title">Screen direct identifiers locally before any chart text reaches a model</h1>
      <p class="chapter-lede">
        Before criterion extraction runs, a deterministic local pass replaces synthetic patient names, birth dates, MRNs, phone numbers, subscriber IDs, and street addresses with typed tokens while keeping ICD-10 codes, LOINC labs, dosages, and clinical trial durations intact.
      </p>

      ${buildPacketBanner(evalResult)}

      <div class="specimen-box">
        <div class="specimen-header">
          <h2 class="specimen-title">Four-line synthetic fax screening specimen</h2>
          <p class="specimen-caption">Synthetic packet · ${redaction.identifierCount} spans replaced · ${redaction.preservedCount} clinical spans preserved</p>
        </div>

        ${redaction.blocked ? `
          <p class="ledger-body">
            <strong>Fail-closed outbound hold triggered:</strong> Simulated redactor fault blocked downstream model access and zero chart characters were released (${esc(redaction.text)}).
          </p>
        ` : `
          <table class="redaction-table">
            <thead>
              <tr>
                <th scope="col">Synthetic clinic fax line (input)</th>
                <th scope="col">Screened text passed to Gate 02</th>
              </tr>
            </thead>
            <tbody>
              ${sampleRows.map((row) => `
                <tr>
                  <td class="mono-cell">${esc(row.before)}</td>
                  <td class="mono-cell">${esc(row.after)}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        `}

        <div class="action-toggle-row">
          <button type="button" class="btn-secondary ${state.simulateRedactorFault ? 'is-on' : ''}" id="toggle-redactor-fault" aria-pressed="${state.simulateRedactorFault}">
            ${state.simulateRedactorFault ? 'Clear simulated redactor fault' : 'Simulate redactor fault (fail-closed)'}
          </button>
          <span class="specimen-caption">
            Benchmarked across ${PII_REDACTION_BENCHMARK.totalIdentifiers} synthetic identifiers · Not HIPAA de-identification.
          </span>
        </div>
      </div>

      <details class="deep-disclosure">
        <summary>Inspect full screened clinic note text</summary>
        <div class="disclosure-body">
          <pre class="json-pre">${esc(redaction.text)}</pre>
        </div>
      </details>

      ${buildPager()}
    </section>
  `;
}

function renderChapter03(evalResult) {
  const { evidenceMap } = evalResult;
  const egfrRes = calculateCkdEpi2021Egfr({
    serumCreatinine: state.egfr.creatinine,
    unit: state.egfr.unit,
    ageYears: state.egfr.age,
    sex: state.egfr.sex
  });
  const ldlNorm = normalizeClinicalMeasurement({
    analyte: 'ldl',
    value: state.egfr.ldlMmol,
    unit: 'mmol/L',
    targetUnit: 'mg/dL'
  });
  const a1cNorm = normalizeClinicalMeasurement({
    analyte: 'hba1c',
    value: state.egfr.a1cIfcc,
    unit: 'mmol/mol',
    targetUnit: '%'
  });

  let renalNote = 'Clears standard adult renal initiation thresholds (eGFR at or above 45 mL/min/1.73m2).';
  let renalTone = 'tone-ok';
  if (egfrRes.valid && egfrRes.renalFlags.metforminContraindicated) {
    renalNote = 'eGFR below 30: metformin contraindicated and severe renal specialist review flagged.';
    renalTone = 'tone-stop';
  } else if (egfrRes.valid && egfrRes.renalFlags.metforminInitiationHold) {
    renalNote = 'eGFR 30 to 44: new metformin initiation held and SGLT2i glycemic efficacy reduced.';
    renalTone = 'tone-warn';
  }

  return `
    <section class="chapter-panel" id="panel-ch-03" role="tabpanel" aria-labelledby="tab-ch-03">
      <p class="eyebrow">03 · Verbatim chart spans and quantitative lab checks</p>
      <h1 class="chapter-title">Every policy criterion requires a verified character offset and normalized UCUM math</h1>
      <p class="chapter-lede">
        Summary prose from a model is never accepted as prior authorization proof. Each criterion must cite an exact substring slice in the screened chart, and laboratory observations pass through deterministic 2021 NKF/ASN race-free CKD-EPI eGFR and UCUM molar conversions.
      </p>

      ${buildPacketBanner(evalResult)}

      <div class="specimen-box">
        <div class="specimen-header">
          <h2 class="specimen-title">Character-offset criterion ledger (${esc(evidenceMap.profileTitle)})</h2>
          <p class="specimen-caption">Routing benchmark: ${ROUTING_EVAL_120_BENCHMARK.autoAssembledCalls} of ${ROUTING_EVAL_120_BENCHMARK.totalCalls} blind calls matched reference</p>
        </div>
        <ul class="ledger-list">
          ${evidenceMap.criteria.map((c) => `
            <li class="ledger-row">
              <span class="ledger-label">${esc(c.badgeLabel || c.status)}</span>
              <span class="ledger-body">
                <strong>${esc(c.label)}:</strong> ${esc(c.requirement)}
                ${c.verbatimQuote ? `<code class="quote-span">${esc(c.verbatimQuote)}</code>` : `<span class="quote-span">Hold reason: ${esc(c.holdReason || 'Missing dated chart span')}</span>`}
              </span>
              <span class="status-badge ${toneForStatus(c.status)}">${esc(c.status.replace(/_/g, ' '))}</span>
            </li>
          `).join('')}
        </ul>
      </div>

      <div class="specimen-box">
        <div class="specimen-header">
          <h2 class="specimen-title">2021 CKD-EPI race-free eGFR and UCUM unit normalizer</h2>
          <p class="specimen-caption">Inker et al., NEJM 2021 · NGSP-IFCC HbA1c · UCUM molar factors</p>
        </div>

        <div class="controls-grid">
          <div class="field-control">
            <label for="calc-scr">Serum creatinine</label>
            <input id="calc-scr" type="number" step="0.05" min="0.2" max="15" value="${state.egfr.creatinine}">
          </div>
          <div class="field-control">
            <label for="calc-scr-unit">Creatinine unit</label>
            <select id="calc-scr-unit">
              <option value="mg/dL" ${state.egfr.unit === 'mg/dL' ? 'selected' : ''}>mg/dL (US conventional)</option>
              <option value="umol/L" ${state.egfr.unit === 'umol/L' ? 'selected' : ''}>umol/L (SI molar)</option>
            </select>
          </div>
          <div class="field-control">
            <label for="calc-age">Adult age (years)</label>
            <input id="calc-age" type="number" step="1" min="18" max="105" value="${state.egfr.age}">
          </div>
          <div class="field-control">
            <label for="calc-sex">Sex parameter (kappa/alpha)</label>
            <select id="calc-sex">
              <option value="F" ${state.egfr.sex === 'F' ? 'selected' : ''}>Female (kappa 0.7, alpha -0.241)</option>
              <option value="M" ${state.egfr.sex === 'M' ? 'selected' : ''}>Male (kappa 0.9, alpha -0.302)</option>
            </select>
          </div>
          <div class="field-control">
            <label for="calc-ldl">LDL-C (mmol/L to mg/dL)</label>
            <input id="calc-ldl" type="number" step="0.1" min="0.5" max="12" value="${state.egfr.ldlMmol}">
          </div>
          <div class="field-control">
            <label for="calc-a1c">HbA1c (IFCC mmol/mol to %)</label>
            <input id="calc-a1c" type="number" step="1" min="25" max="140" value="${state.egfr.a1cIfcc}">
          </div>
        </div>

        <div class="calc-readout">
          <div class="metric-pair">
            <span class="metric-kicker">2021 CKD-EPI eGFR</span>
            <span class="metric-val">${egfrRes.valid ? `${egfrRes.egfrRounded.toFixed(1)} mL/min` : 'Invalid input'}</span>
            <span class="metric-sub">${egfrRes.valid ? `KDIGO stage ${egfrRes.kdigoStage} (SCr ${egfrRes.serumCreatinineMgDl.toFixed(2)} mg/dL)` : esc(egfrRes.error)}</span>
          </div>
          <div class="metric-pair">
            <span class="metric-kicker">Step-therapy renal flag</span>
            <span class="metric-val"><span class="status-badge ${renalTone}">${egfrRes.valid ? `Stage ${egfrRes.kdigoStage}` : 'Check input'}</span></span>
            <span class="metric-sub">${esc(renalNote)}</span>
          </div>
          <div class="metric-pair">
            <span class="metric-kicker">UCUM lab conversions</span>
            <span class="metric-val">${ldlNorm.valid ? `${ldlNorm.normalizedValue.toFixed(1)} mg/dL` : 'Invalid'} · ${a1cNorm.valid ? `${a1cNorm.normalizedValue.toFixed(1)}%` : 'Invalid'}</span>
            <span class="metric-sub">LDL (${state.egfr.ldlMmol} mmol/L) and NGSP HbA1c (${state.egfr.a1cIfcc} mmol/mol)</span>
          </div>
        </div>
      </div>

      ${buildPager()}
    </section>
  `;
}

function renderChapter04(evalResult) {
  const { validation, intakeBundle } = evalResult;
  const prac = (intakeBundle.entry || [])
    .map((e) => e.resource)
    .find((r) => r && r.resourceType === 'Practitioner');
  const rawNpi = prac?.identifier?.[0]?.value || '';
  const npiCheck = validateNpi(rawNpi);

  const allChecks = [
    ...(validation.adminChecks || []),
    ...(validation.clinicalChecks || []),
    ...(validation.provenanceChecks || [])
  ];

  return `
    <section class="chapter-panel" id="panel-ch-04" role="tabpanel" aria-labelledby="tab-ch-04">
      <p class="eyebrow">04 · US Core FHIR R4 Provenance and NPI validation</p>
      <h1 class="chapter-title">Inferred or stale clinical facts hold fail-closed until a named steward attests</h1>
      <p class="chapter-lede">
        HL7 v2 translations and fax extractions often carry inferred mappings or expired safety labs. Each resource in the handoff bundle carries a US Core Provenance record tracking source mode, steward domain, freshness window, and SHA-256 target integrity.
      </p>

      ${buildPacketBanner(evalResult)}

      <div class="specimen-box">
        <div class="specimen-header">
          <h2 class="specimen-title">Bundle validation and steward checks</h2>
          <p class="specimen-caption">Ordering NPI ${esc(rawNpi || 'missing')} · CMS 80840 Luhn: ${npiCheck.valid ? 'Valid' : 'Failed'}</p>
        </div>

        <ul class="ledger-list">
          ${allChecks.slice(0, 6).map((chk) => `
            <li class="ledger-row">
              <span class="ledger-label">${esc(chk.id || chk.category || 'check')}</span>
              <span class="ledger-body">
                <strong>${esc(chk.label || chk.title || 'Rule check')}:</strong> ${esc(chk.detail || chk.message || '')}
              </span>
              <span class="status-badge ${toneForStatus(chk.status)}">${esc(chk.status)}</span>
            </li>
          `).join('')}
        </ul>

        <div class="action-toggle-row">
          <button type="button" class="btn-secondary ${state.provenanceConfirmed ? 'is-on' : ''}" id="toggle-prov-attest" aria-pressed="${state.provenanceConfirmed}">
            ${state.provenanceConfirmed ? 'Revoke human Provenance attestation' : 'Apply human Provenance attestation'}
          </button>
          <button type="button" class="btn-secondary ${state.clinicianConfirmed ? 'is-on' : ''}" id="toggle-clin-confirm" aria-pressed="${state.clinicianConfirmed}">
            ${state.clinicianConfirmed ? 'Revoke clinician confirmation' : 'Confirm clinician review'}
          </button>
        </div>
      </div>

      <details class="deep-disclosure">
        <summary>Inspect ${validation.provenanceRecords.length} US Core Provenance records</summary>
        <div class="disclosure-body">
          <ul class="ledger-list">
            ${validation.provenanceRecords.map((p) => `
              <li class="ledger-row">
                <span class="ledger-label">${esc(p.targetRefs.join(', '))}</span>
                <span class="ledger-body">
                  <strong>${esc(p.steward)}</strong> (${esc(p.modeLabel)}) · Recorded ${esc(p.occurredDate)}, expires ${esc(p.expiresOn)}.
                </span>
                <span class="status-badge tone-ok">${esc(p.definitionVersion)}</span>
              </li>
            `).join('')}
          </ul>
        </div>
      </details>

      ${buildPager()}
    </section>
  `;
}

function renderChapter05(evalResult) {
  const { roundTrip, pasBundle } = evalResult;
  const pr = roundTrip.payerResponse;
  const aaaSelected = mapX12AaaRejectToRecovery(state.aaaCode);
  const aaaCatalogEntries = Object.values(X12_278_AAA_RECOVERY_CATALOG);

  return `
    <section class="chapter-panel" id="panel-ch-05" role="tabpanel" aria-labelledby="tab-ch-05">
      <p class="eyebrow">05 · CMS-0057-F prior authorization API and X12N 278 recovery</p>
      <h1 class="chapter-title">Close the loop across Da Vinci CRD, DTR, PAS, and X12 278 AAA gateway rejects</h1>
      <p class="chapter-lede">
        CMS-0057-F requires covered payers to return prior authorization decisions within 72 hours for expedited requests and 7 calendar days for standard requests. When a clearinghouse returns an ANSI X12N 278 AAA reject segment, deterministic routing separates idempotent gateway retries from human chart corrections.
      </p>

      ${buildPacketBanner(evalResult)}

      <div class="specimen-box">
        <div class="specimen-header">
          <h2 class="specimen-title">CMS-0057-F round-trip disposition</h2>
          <p class="specimen-caption">${esc(pr.sla.rule)} · SLA ${esc(pr.sla.maxDaysLabel)}</p>
        </div>
        <ul class="ledger-list">
          <li class="ledger-row">
            <span class="ledger-label">X12 278 HCR01</span>
            <span class="ledger-body">
              <strong>${esc(pr.x12.hcr01Code)} (${esc(pr.x12.hcr01Label)}):</strong> ${esc(pr.claimResponse.disposition)}
            </span>
            <span class="status-badge ${toneForStatus(pr.disposition)}">${esc(pr.fhirOutcome)}</span>
          </li>
          <li class="ledger-row">
            <span class="ledger-label">Decision SLA</span>
            <span class="ledger-body">
              <strong>Deadline ${esc(pr.sla.decisionDeadlineDate)}:</strong> ${pr.authNumber ? `Pre-auth reference ${esc(pr.authNumber)} active ${esc(pr.effectivePeriod.start)} to ${esc(pr.effectivePeriod.end)}.` : 'Held prior to payer submission until missing clinical or administrative elements clear.'}
            </span>
            <span class="status-badge tone-ok">${pr.sla.maxHours}h max</span>
          </li>
        </ul>
      </div>

      <div class="specimen-box">
        <div class="specimen-header">
          <h2 class="specimen-title">ANSI X12N 278 AAA03 reject recovery mapper</h2>
          <p class="specimen-caption">005010X217 Health Care Services Review · 11 gateway codes</p>
        </div>

        <div class="controls-grid">
          <div class="field-control">
            <label for="aaa-code-select">Inspect X12 278 AAA03 reject reason code</label>
            <select id="aaa-code-select">
              ${aaaCatalogEntries.map((item) => `
                <option value="${item.aaa03Code}" ${state.aaaCode === item.aaa03Code ? 'selected' : ''}>
                  AAA03 = ${item.aaa03Code} · ${cleanCopy(item.x12Definition)}
                </option>
              `).join('')}
            </select>
          </div>
        </div>

        <div class="calc-readout">
          <div class="metric-pair">
            <span class="metric-kicker">X12 / PAS outcome</span>
            <span class="metric-val">HCR01 ${esc(aaaSelected.x12Hcr01Code)} · ${esc(aaaSelected.pasClaimResponseOutcome)}</span>
            <span class="metric-sub">Follow-up AAA04 = ${esc(aaaSelected.aaa04FollowUpCode)} (${esc(aaaSelected.aaa04FollowUpLabel)})</span>
          </div>
          <div class="metric-pair">
            <span class="metric-kicker">Assigned owner and retry</span>
            <span class="metric-val">${aaaSelected.autoRetryEligible ? 'Auto-retry queued' : 'Manual correction'}</span>
            <span class="metric-sub">Owner role: ${esc(aaaSelected.ownerRole.replace(/_/g, ' '))}</span>
          </div>
          <div class="metric-pair">
            <span class="metric-kicker">Remediation action</span>
            <span class="metric-sub">${esc(aaaSelected.remediationStep)}</span>
          </div>
        </div>
      </div>

      <details class="deep-disclosure">
        <summary>Inspect generated HL7 FHIR R4 Da Vinci PAS Claim bundle JSON</summary>
        <div class="disclosure-body">
          <pre class="json-pre">${rawEsc(JSON.stringify(pasBundle, null, 2))}</pre>
        </div>
      </details>

      ${buildPager()}
    </section>
  `;
}

function populateHeaderSelects() {
  const caseSelect = document.getElementById('case-select');
  const planSelect = document.getElementById('plan-select');
  if (caseSelect && !caseSelect.options.length) {
    caseSelect.innerHTML = SYNTHETIC_CASES.map((c) => (
      `<option value="${c.id}">${esc(c.patientDisplay)} · ${esc(c.therapyShort)}</option>`
    )).join('');
  }
  if (planSelect && !planSelect.options.length) {
    planSelect.innerHTML = listPlanProfiles().map((p) => (
      `<option value="${p.id}">${esc(p.name)}</option>`
    )).join('');
  }
  if (caseSelect) caseSelect.value = state.caseId;
  if (planSelect) planSelect.value = state.planId;
}

function syncTabsUI() {
  const tabs = document.querySelectorAll('.chapter-tab');
  tabs.forEach((btn) => {
    const active = btn.dataset.chapter === state.chapterId;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-selected', active ? 'true' : 'false');
    btn.setAttribute('tabindex', active ? '0' : '-1');
  });
}

function render() {
  populateHeaderSelects();
  syncTabsUI();

  const evalResult = evaluateCase(getSelectedCase(), {
    planId: state.planId,
    simulateRedactorFault: state.simulateRedactorFault,
    provenanceConfirmed: state.provenanceConfirmed,
    clinicianConfirmed: state.clinicianConfirmed
  });

  const root = document.getElementById('app-root');
  if (!root) return;

  if (state.chapterId === 'ch-01') root.innerHTML = renderChapter01(evalResult);
  else if (state.chapterId === 'ch-02') root.innerHTML = renderChapter02(evalResult);
  else if (state.chapterId === 'ch-03') root.innerHTML = renderChapter03(evalResult);
  else if (state.chapterId === 'ch-04') root.innerHTML = renderChapter04(evalResult);
  else root.innerHTML = renderChapter05(evalResult);

  bindDynamicControls();
}

function setChapter(chapterId, pushHash = true) {
  if (!CHAPTERS.some((c) => c.id === chapterId)) return;
  state.chapterId = chapterId;
  if (pushHash && window.location.hash !== `#${chapterId}`) {
    window.history.replaceState(null, '', `#${chapterId}`);
  }
  render();
}

function bindDynamicControls() {
  const faultBtn = document.getElementById('toggle-redactor-fault');
  if (faultBtn) {
    faultBtn.addEventListener('click', () => {
      state.simulateRedactorFault = !state.simulateRedactorFault;
      render();
    });
  }

  const provBtn = document.getElementById('toggle-prov-attest');
  if (provBtn) {
    provBtn.addEventListener('click', () => {
      state.provenanceConfirmed = !state.provenanceConfirmed;
      render();
    });
  }

  const clinBtn = document.getElementById('toggle-clin-confirm');
  if (clinBtn) {
    clinBtn.addEventListener('click', () => {
      state.clinicianConfirmed = !state.clinicianConfirmed;
      render();
    });
  }

  const scrInput = document.getElementById('calc-scr');
  const scrUnit = document.getElementById('calc-scr-unit');
  const ageInput = document.getElementById('calc-age');
  const sexSelect = document.getElementById('calc-sex');
  const ldlInput = document.getElementById('calc-ldl');
  const a1cInput = document.getElementById('calc-a1c');

  if (scrInput) {
    scrInput.addEventListener('change', (e) => {
      state.egfr.creatinine = Number(e.target.value) || 1.0;
      render();
    });
  }
  if (scrUnit) {
    scrUnit.addEventListener('change', (e) => {
      state.egfr.unit = e.target.value;
      state.egfr.creatinine = e.target.value === 'umol/L' ? 125 : 1.42;
      render();
    });
  }
  if (ageInput) {
    ageInput.addEventListener('change', (e) => {
      state.egfr.age = Number(e.target.value) || 64;
      render();
    });
  }
  if (sexSelect) {
    sexSelect.addEventListener('change', (e) => {
      state.egfr.sex = e.target.value;
      render();
    });
  }
  if (ldlInput) {
    ldlInput.addEventListener('change', (e) => {
      state.egfr.ldlMmol = Number(e.target.value) || 3.4;
      render();
    });
  }
  if (a1cInput) {
    a1cInput.addEventListener('change', (e) => {
      state.egfr.a1cIfcc = Number(e.target.value) || 64;
      render();
    });
  }

  const aaaSelect = document.getElementById('aaa-code-select');
  if (aaaSelect) {
    aaaSelect.addEventListener('change', (e) => {
      state.aaaCode = e.target.value;
      render();
    });
  }

  document.querySelectorAll('[data-goto-chapter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      setChapter(btn.dataset.gotoChapter);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  });
}

function init() {
  const hash = window.location.hash.replace('#', '');
  if (CHAPTERS.some((c) => c.id === hash)) {
    state.chapterId = hash;
  }

  const caseSelect = document.getElementById('case-select');
  const planSelect = document.getElementById('plan-select');
  if (caseSelect) {
    caseSelect.addEventListener('change', (e) => {
      state.caseId = e.target.value;
      render();
    });
  }
  if (planSelect) {
    planSelect.addEventListener('change', (e) => {
      state.planId = e.target.value;
      render();
    });
  }

  const tablist = document.getElementById('chapter-tablist');
  if (tablist) {
    tablist.addEventListener('click', (e) => {
      const tab = e.target.closest('.chapter-tab');
      if (!tab) return;
      setChapter(tab.dataset.chapter);
    });
    tablist.addEventListener('keydown', (e) => {
      if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(e.key)) return;
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      e.preventDefault();
      const idx = CHAPTERS.findIndex((c) => c.id === state.chapterId);
      let nextIdx;
      if (e.key === 'Home') nextIdx = 0;
      else if (e.key === 'End') nextIdx = CHAPTERS.length - 1;
      else if (e.key === 'ArrowRight') nextIdx = (idx + 1) % CHAPTERS.length;
      else nextIdx = (idx - 1 + CHAPTERS.length) % CHAPTERS.length;
      const nextId = CHAPTERS[nextIdx].id;
      setChapter(nextId);
      const btn = document.getElementById(`tab-${nextId}`);
      if (btn) btn.focus();
    });
  }

  const homeLink = document.getElementById('brand-home-link');
  if (homeLink) {
    homeLink.addEventListener('click', (e) => {
      e.preventDefault();
      setChapter('ch-01');
    });
  }

  window.addEventListener('hashchange', () => {
    const nextHash = window.location.hash.replace('#', '');
    if (CHAPTERS.some((c) => c.id === nextHash) && nextHash !== state.chapterId) {
      setChapter(nextHash, false);
    }
  });

  render();
}

init();

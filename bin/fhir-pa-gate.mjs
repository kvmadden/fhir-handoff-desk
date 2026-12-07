#!/usr/bin/env node
// CMS-0057-F Prior Authorization, HL7 Da Vinci DTR, Provenance, and PHI Redaction CI Gate.
// Emits OASIS SARIF 2.1.0, JSON, or concise text summaries and exits non-zero when blocking
// PHI leaks, un-anchored LLM answers, missing Provenance, or Da Vinci PAS wire defects appear.
// Usage:
//   node ./bin/fhir-pa-gate.mjs <bundle.json> [--format sarif|json|text] [--questionnaire <q.json>] [--note <chart.txt>]
//   node ./bin/fhir-pa-gate.mjs --case <caseId> [--confirm-provenance] [--format sarif|json|text]

import { readFileSync, writeFileSync } from 'node:fs';
import {
  SYNTHETIC_CASES,
  getCaseById,
  applyHumanProvenanceAttestation,
  evaluateCase
} from '../src/engine/index.js';
import {
  runFhirPaGate,
  buildPaGateSarifReport
} from '../src/dtrQuestionnaireGate.mjs';

function parseArgs(argv) {
  const out = {
    bundlePath: null,
    caseId: null,
    questionnairePath: null,
    notePath: null,
    outputPath: null,
    template: null,
    plan: 'meridian-strict',
    referenceDate: null,
    format: 'text',
    pas: false,
    confirmProvenance: false,
    confirmClinician: false,
    allowWarnings: false,
    noFail: false,
    requireCharOffsets: false,
    help: false
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') out.help = true;
    else if (arg === '--sarif') out.format = 'sarif';
    else if (arg === '--json') out.format = 'json';
    else if (arg === '--pas') out.pas = true;
    else if (arg === '--confirm-provenance') out.confirmProvenance = true;
    else if (arg === '--confirm-clinician') out.confirmClinician = true;
    else if (arg === '--allow-warnings') out.allowWarnings = true;
    else if (arg === '--no-fail') out.noFail = true;
    else if (arg === '--require-char-offsets') out.requireCharOffsets = true;
    else if (arg === '--format' && argv[i + 1]) {
      out.format = argv[i + 1].toLowerCase();
      i += 1;
    } else if ((arg === '--fhir' || arg === '--bundle') && argv[i + 1]) {
      out.bundlePath = argv[i + 1];
      i += 1;
    } else if (arg === '--case' && argv[i + 1]) {
      out.caseId = argv[i + 1];
      i += 1;
    } else if (arg === '--questionnaire' && argv[i + 1]) {
      out.questionnairePath = argv[i + 1];
      i += 1;
    } else if (arg === '--template' && argv[i + 1]) {
      out.template = argv[i + 1];
      i += 1;
    } else if (arg === '--note' && argv[i + 1]) {
      out.notePath = argv[i + 1];
      i += 1;
    } else if ((arg === '--output' || arg === '-o') && argv[i + 1]) {
      out.outputPath = argv[i + 1];
      i += 1;
    } else if (arg === '--plan' && argv[i + 1]) {
      out.plan = argv[i + 1];
      i += 1;
    } else if (arg === '--reference-date' && argv[i + 1]) {
      out.referenceDate = argv[i + 1];
      i += 1;
    } else if (!arg.startsWith('-') && !out.bundlePath) {
      out.bundlePath = arg;
    }
  }
  return out;
}

function formatTextReport(label, report) {
  const glyph = report.passed ? '✓' : '×';
  const nextOwner = report.passed ? 'Automated PAS gateway' : report.validation.oneNextMove.owner;
  const nextHeadline = report.passed
    ? 'Cleared for CMS-0057-F Da Vinci PAS transmission with verified Provenance'
    : report.validation.oneNextMove.headline;
  const lines = [
    `${glyph} fhir-pa-gate · ${label}`,
    `  Gate status: ${report.passed ? 'PASS' : 'FAIL'} (${report.errorCount} errors, ${report.warningCount} warnings) · DTR=${report.dtr.gateStatus}`,
    `  Next move (${nextOwner}): ${nextHeadline}`
  ];
  for (const f of report.findings) {
    const fg = f.level === 'error' ? '×' : '+';
    lines.push(`    ${fg} [${f.ruleId}/${f.level}] ${f.logicalPath} (line ${f.startLine}): ${f.message}`);
  }
  return `${lines.join('\n')}\n`;
}

const args = parseArgs(process.argv.slice(2));

if (args.help || (!args.bundlePath && !args.caseId)) {
  process.stdout.write(
    [
      'fhir-pa-gate · CMS-0057-F Da Vinci DTR, Provenance, PAS, and PHI Redaction CI Gate',
      'Usage:',
      '  node ./bin/fhir-pa-gate.mjs <bundle.json> [--format sarif|json|text]',
      '  node ./bin/fhir-pa-gate.mjs --case <caseId> [--pas] [--confirm-provenance] [--format sarif]',
      'Options:',
      '  --format <fmt>          Output format: text (default), json, or sarif (OASIS SARIF 2.1.0)',
      '  --questionnaire <path>  Optional HL7 FHIR Questionnaire JSON or rule definition',
      '  --template <id>         Built-in DTR template (dtr-glp1-t2d or dtr-pcsk9-ascvd)',
      '  --note <path>           Source chart note text for Provenance character-offset verification',
      '  --plan <planId>         meridian-strict (default), pelican-flex, or harbor-tight',
      '  --reference-date <iso>  Evaluation reference date YYYY-MM-DD',
      '  --require-char-offsets  Require verified character-offset Provenance on every DTR answer',
      '  --allow-warnings        Exit 0 when only warnings are present and errorCount is 0',
      '  --output <path>         Write report output to file instead of stdout',
      '  --no-fail               Always exit 0 after emitting SARIF or JSON report'
    ].join('\n') + '\n'
  );
  process.exit(args.help ? 0 : 1);
}

let bundle = null;
let rawJsonText = '';
let artifactUri = 'bundle.json';
let referenceDate = args.referenceDate || '2026-12-05';

if (args.bundlePath) {
  rawJsonText = readFileSync(args.bundlePath, 'utf8');
  const parsed = JSON.parse(rawJsonText);
  bundle = args.confirmProvenance
    ? applyHumanProvenanceAttestation(parsed, { referenceDate })
    : parsed;
  artifactUri = args.bundlePath;
} else {
  if (!SYNTHETIC_CASES.some((c) => c.id === args.caseId)) {
    process.stderr.write(`Unrecognized synthetic case ID: ${args.caseId}\n`);
    process.exit(1);
  }
  const selected = getCaseById(args.caseId);
  referenceDate = args.referenceDate || selected.referenceDate;
  const evaluated = evaluateCase(selected, {
    planId: args.plan,
    provenanceConfirmed: args.confirmProvenance,
    clinicianConfirmed: args.confirmClinician
  });
  bundle = args.pas ? evaluated.pasBundle : evaluated.intakeBundle;
  rawJsonText = JSON.stringify(bundle, null, 2);
  artifactUri = `cases/${selected.id}.json`;
}

const questionnaire = args.questionnairePath
  ? JSON.parse(readFileSync(args.questionnairePath, 'utf8'))
  : null;
const sourceNoteText = args.notePath ? readFileSync(args.notePath, 'utf8') : null;

const gateReport = runFhirPaGate(bundle, {
  artifactUri,
  rawJsonText,
  referenceDate,
  planId: args.plan,
  clinicianConfirmed: args.confirmClinician,
  questionnaire,
  template: args.template,
  sourceNoteText,
  allowWarnings: args.allowWarnings,
  requireCharOffsetsForAllAnswers: args.requireCharOffsets
});

let rendered = '';
if (args.format === 'sarif') {
  rendered = `${JSON.stringify(buildPaGateSarifReport(gateReport), null, 2)}\n`;
} else if (args.format === 'json') {
  rendered = `${JSON.stringify(
    {
      passed: gateReport.passed,
      errorCount: gateReport.errorCount,
      warningCount: gateReport.warningCount,
      findings: gateReport.findings,
      dtr: gateReport.dtr
    },
    null,
    2
  )}\n`;
} else {
  rendered = formatTextReport(artifactUri, gateReport);
}

if (args.outputPath) {
  writeFileSync(args.outputPath, rendered, 'utf8');
} else {
  process.stdout.write(rendered);
}

if (!args.noFail && !gateReport.passed) {
  process.exit(1);
}

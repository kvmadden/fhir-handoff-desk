#!/usr/bin/env node
// Command-line interface for FHIR Handoff Desk.
// Usage:
//   node ./bin/fhir-handoff.mjs --all [--plan meridian-strict|pelican-flex|harbor-tight]
//   node ./bin/fhir-handoff.mjs --case elena-rostova-confirm [--pas] [--json]
//   node ./bin/fhir-handoff.mjs --hl7 path/to/message.hl7 [--plan meridian-strict]
//   node ./bin/fhir-handoff.mjs --fhir path/to/bundle.json [--plan meridian-strict]

import { readFileSync } from 'node:fs';
import {
  SYNTHETIC_CASES,
  getCaseById,
  evaluateCase,
  translateHl7v2ToFhirBundle,
  validateHandoffBundle,
  buildDaVinciPasBundle
} from '../src/engine/index.js';

function parseArgs(argv) {
  const out = { plan: 'meridian-strict', all: false, pas: false, json: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--all' || arg === '--list') out.all = true;
    else if (arg === '--pas') out.pas = true;
    else if (arg === '--json') out.json = true;
    else if (arg === '--case' && argv[i + 1]) {
      out.caseId = argv[i + 1];
      i += 1;
    } else if (arg === '--plan' && argv[i + 1]) {
      out.plan = argv[i + 1];
      i += 1;
    } else if (arg === '--hl7' && argv[i + 1]) {
      out.hl7Path = argv[i + 1];
      i += 1;
    } else if (arg === '--fhir' && argv[i + 1]) {
      out.fhirPath = argv[i + 1];
      i += 1;
    } else if (arg === '--help' || arg === '-h') {
      out.help = true;
    }
  }
  return out;
}

function statusGlyph(status) {
  if (status === 'ready_to_submit' || status === 'pass' || status === 'meets') return '✓';
  if (status === 'clinician_confirmation' || status === 'clinician_confirm') return '+';
  if (status === 'action_clarify_evidence' || status === 'uncertain') return '·';
  return '×';
}

function printSingleEvaluation(label, result, opts) {
  if (opts.json) {
    process.stdout.write(
      `${JSON.stringify(
        opts.pas
          ? { validation: result.validation, pasBundle: result.pasBundle, closedLoopTask: result.closedLoopTask }
          : result.validation,
        null,
        2
      )}\n`
    );
    return;
  }

  const v = result.validation;
  process.stdout.write(`\n${statusGlyph(v.overallStatus)} ${label}\n`);
  process.stdout.write(`  Plan: ${v.plan.name}\n`);
  process.stdout.write(`  Status: ${v.overallStatus} | Ready for PAS: ${v.readyForPas ? 'yes' : 'no'}\n`);
  process.stdout.write(`  Next move (${v.oneNextMove.owner}): ${v.oneNextMove.headline}\n`);
  process.stdout.write(
    `  Scorecard: Schema ${v.counts.schemaPass}/${v.counts.schemaTotal} · Admin ${v.counts.adminPass}/${v.counts.adminTotal} · Clinical ${v.counts.clinicalMeets}/${v.counts.clinicalTotal}\n`
  );

  for (const check of [...v.schemaChecks, ...v.adminChecks, ...v.clinicalChecks]) {
    const g = statusGlyph(check.status);
    if (g !== '✓') {
      process.stdout.write(`    ${g} [${check.status}] ${check.label}: ${check.detail} (${check.sourceTrace})\n`);
    }
  }

  if (opts.pas) {
    process.stdout.write(`\n  Da Vinci PAS Claim Bundle (${result.pasBundle.entry.length} entries):\n`);
    process.stdout.write(`${JSON.stringify(result.pasBundle, null, 2)}\n`);
  }
}

const args = parseArgs(process.argv.slice(2));

if (args.help) {
  process.stdout.write(
    [
      'FHIR Handoff Desk CLI',
      '  --all                    Evaluate all 7 synthetic specialty referral and PA cases',
      '  --case <id>              Evaluate one synthetic case by ID',
      '  --plan <planId>          meridian-strict (default), pelican-flex, or harbor-tight',
      '  --hl7 <path>             Translate and validate an HL7 v2.5.1 REF^I12 or ORM^O01 file',
      '  --fhir <path>            Validate an HL7 FHIR R4 Bundle JSON file',
      '  --pas                    Include assembled HL7 Da Vinci PAS Claim bundle',
      '  --json                   Emit machine-readable JSON output'
    ].join('\n') + '\n'
  );
  process.exit(0);
}

if (args.hl7Path) {
  const raw = readFileSync(args.hl7Path, 'utf8');
  const { bundle, metadata } = translateHl7v2ToFhirBundle(raw);
  const validation = validateHandoffBundle(bundle, { planId: args.plan, metadata });
  const { pasBundle, closedLoopTask } = buildDaVinciPasBundle(bundle, validation);
  printSingleEvaluation(args.hl7Path, { validation, pasBundle, closedLoopTask }, args);
  process.exit(0);
}

if (args.fhirPath) {
  const bundle = JSON.parse(readFileSync(args.fhirPath, 'utf8'));
  const validation = validateHandoffBundle(bundle, { planId: args.plan });
  const { pasBundle, closedLoopTask } = buildDaVinciPasBundle(bundle, validation);
  printSingleEvaluation(args.fhirPath, { validation, pasBundle, closedLoopTask }, args);
  process.exit(0);
}

if (args.all || !args.caseId) {
  const results = SYNTHETIC_CASES.map((c) => evaluateCase(c, { planId: args.plan }));
  if (args.json) {
    process.stdout.write(
      `${JSON.stringify(
        results.map((r) => ({
          id: r.caseItem.id,
          patient: r.caseItem.patientDisplay,
          overallStatus: r.validation.overallStatus,
          readyForPas: r.validation.readyForPas,
          oneNextMove: r.validation.oneNextMove.headline
        })),
        null,
        2
      )}\n`
    );
    process.exit(0);
  }
  for (const r of results) {
    printSingleEvaluation(`${r.caseItem.patientDisplay} (${r.caseItem.specialty} · ${r.caseItem.therapyShort})`, r, args);
  }
  process.exit(0);
}

const selected = getCaseById(args.caseId);
const evaluated = evaluateCase(selected, { planId: args.plan });
printSingleEvaluation(`${selected.patientDisplay} (${selected.specialty} · ${selected.therapyShort})`, evaluated, args);

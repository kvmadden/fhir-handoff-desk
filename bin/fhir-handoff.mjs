#!/usr/bin/env node
// Command-line interface for PA Desk.
// Usage:
//   node ./bin/fhir-handoff.mjs --all [--plan meridian-strict|pelican-flex|harbor-tight]
//   node ./bin/fhir-handoff.mjs --case simone-beaulieu-provenance-gate [--provenance] [--roundtrip] [--json]
//   node ./bin/fhir-handoff.mjs --case simone-beaulieu-provenance-gate --confirm-provenance --roundtrip
//   node ./bin/fhir-handoff.mjs --hl7 path/to/message.hl7 [--plan meridian-strict]
//   node ./bin/fhir-handoff.mjs --fhir path/to/bundle.json [--plan meridian-strict]

import { readFileSync } from 'node:fs';
import {
  SYNTHETIC_CASES,
  getCaseById,
  evaluateCase,
  translateHl7v2ToFhirBundle,
  applyHumanProvenanceAttestation,
  validateHandoffBundle,
  buildDaVinciPasBundle,
  buildCms0057RoundTrip
} from '../src/engine/index.js';

function parseArgs(argv) {
  const out = {
    plan: 'meridian-strict',
    all: false,
    pas: false,
    roundtrip: false,
    provenance: false,
    confirmProvenance: false,
    confirmClinician: false,
    json: false
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--all' || arg === '--list') out.all = true;
    else if (arg === '--pas') out.pas = true;
    else if (arg === '--roundtrip') out.roundtrip = true;
    else if (arg === '--provenance') out.provenance = true;
    else if (arg === '--confirm-provenance') out.confirmProvenance = true;
    else if (arg === '--confirm-clinician') out.confirmClinician = true;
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
  if (status === 'ready_to_submit' || status === 'pass' || status === 'meets' || status === 'verified' || status === 'complete') {
    return '✓';
  }
  if (status === 'clinician_confirmation' || status === 'clinician_confirm' || status === 'pended') {
    return '+';
  }
  if (status === 'action_clarify_evidence' || status === 'uncertain') {
    return '·';
  }
  return '×';
}

function printSingleEvaluation(label, result, opts) {
  if (opts.json) {
    let payload = result.validation;
    if (opts.roundtrip) {
      payload = {
        validation: result.validation,
        roundTrip: result.roundTrip,
        pasBundle: result.pasBundle,
        closedLoopTask: result.closedLoopTask
      };
    } else if (opts.pas) {
      payload = {
        validation: result.validation,
        pasBundle: result.pasBundle,
        closedLoopTask: result.closedLoopTask
      };
    } else if (opts.provenance) {
      payload = {
        overallStatus: result.validation.overallStatus,
        readyForPas: result.validation.readyForPas,
        provenanceChecks: result.validation.provenanceChecks,
        provenanceRecords: result.validation.provenanceRecords
      };
    }
    process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
    return;
  }

  const v = result.validation;
  const rt = result.roundTrip;
  const pr = rt.payerResponse;
  const authSummary =
    pr.disposition === 'complete'
      ? `Auth ${pr.authNumber}`
      : pr.disposition === 'pended'
        ? `PWK ${pr.x12.pwkAttachmentType.code} (${rt.dtr.gaps.length} due)`
        : `AAA ${pr.x12.aaaRejectCodes.map((c) => c.code).join(',')}`;

  process.stdout.write(`\n${statusGlyph(v.overallStatus)} ${label}\n`);
  process.stdout.write(`  Plan: ${v.plan.name}\n`);
  process.stdout.write(`  Status: ${v.overallStatus} | Ready for PAS: ${v.readyForPas ? 'yes' : 'no'}\n`);
  process.stdout.write(
    `  CMS-0057-F Round-Trip: CRD (${rt.crd.hook}) -> DTR (${rt.dtr.prefilledCount}/${rt.dtr.totalCount}) -> PAS (${rt.pas.entryCount} entries) -> ClaimResponse [${pr.disposition} · X12 278 ${pr.x12.hcr01Code} · ${authSummary}]\n`
  );
  process.stdout.write(`  Next move (${v.oneNextMove.owner}): ${v.oneNextMove.headline}\n`);
  if (result.redaction && result.evidenceMap) {
    process.stdout.write(
      `  Gate 1 PHI Redaction: ${result.redaction.status} (${result.redaction.identifierCount} IDs stripped, ${result.redaction.preservedCount} clinical spans kept) | Gate 2 Evidence Map: ${result.evidenceMap.counts.found}/${result.evidenceMap.counts.total} verbatim quotes (${result.evidenceMap.routingDecision})\n`
    );
  }
  process.stdout.write(`  Scorecard: Schema ${v.counts.schemaPass}/${v.counts.schemaTotal} · Admin ${v.counts.adminPass}/${v.counts.adminTotal} · Clinical ${v.counts.clinicalMeets}/${v.counts.clinicalTotal} · Provenance ${v.counts.provenanceVerified}/${v.counts.provenanceTotal}\n`
  );

  for (const check of [...v.schemaChecks, ...v.adminChecks, ...v.clinicalChecks, ...v.provenanceChecks]) {
    const g = statusGlyph(check.status);
    if (g !== '✓') {
      process.stdout.write(`    ${g} [${check.status}] ${check.label}: ${check.detail} (${check.sourceTrace})\n`);
    }
  }

  if (opts.provenance) {
    process.stdout.write('\n  FHIR R4 Provenance & Steward Records:\n');
    for (const p of v.provenanceChecks) {
      process.stdout.write(
        `    ${statusGlyph(p.status)} ${p.domain}: mode=${p.mode} · steward=${p.steward} · v${p.observedVersion || 'none'} (canonical v${p.canonicalVersion}) · expires=${p.freshness.expiresOn || 'n/a'}\n`
      );
    }
  }

  if (opts.roundtrip) {
    process.stdout.write(`\n  Payer ClaimResponse (${pr.disposition}):\n`);
    process.stdout.write(`${JSON.stringify(pr.claimResponse, null, 2)}\n`);
    if (pr.pendedDocumentationRequest) {
      process.stdout.write('\n  Pended Documentation CommunicationRequest:\n');
      process.stdout.write(`${JSON.stringify(pr.pendedDocumentationRequest, null, 2)}\n`);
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
      'PA Desk CLI · From messy clinical fax and EHR order to PHI-scrubbed, provenance-signed FHIR submission.',
      '  --all                    Evaluate all 8 synthetic specialty referral and PA cases',
      '  --case <id>              Evaluate one synthetic case by ID',
      '  --plan <planId>          meridian-strict (default), pelican-flex, or harbor-tight',
      '  --hl7 <path>             Translate and validate an HL7 v2.5.1 REF^I12 or ORM^O01 file',
      '  --fhir <path>            Validate an HL7 FHIR R4 Bundle JSON file',
      '  --provenance             Inspect HL7 FHIR R4 Provenance and Definition-Steward checks',
      '  --roundtrip              Inspect CMS-0057-F CRD -> DTR -> PAS -> ClaimResponse round-trip',
      '  --confirm-provenance     Apply human reviewer attestation to Provenance and steward drift',
      '  --confirm-clinician      Apply reviewing clinician confirmation to guideline severity',
      '  --pas                    Include assembled HL7 Da Vinci PAS Claim bundle',
      '  --json                   Emit machine-readable JSON output'
    ].join('\n') + '\n'
  );
  process.exit(0);
}

if (args.hl7Path) {
  const raw = readFileSync(args.hl7Path, 'utf8');
  const translated = translateHl7v2ToFhirBundle(raw);
  const bundle = args.confirmProvenance
    ? applyHumanProvenanceAttestation(translated.bundle, { referenceDate: translated.metadata.referenceDate })
    : translated.bundle;
  const validation = validateHandoffBundle(bundle, {
    planId: args.plan,
    clinicianConfirmed: args.confirmClinician,
    metadata: translated.metadata
  });
  const pas = buildDaVinciPasBundle(bundle, validation);
  const roundTrip = buildCms0057RoundTrip(bundle, validation, pas);
  printSingleEvaluation(args.hl7Path, { validation, pasBundle: pas.pasBundle, closedLoopTask: pas.closedLoopTask, roundTrip }, args);
  process.exit(0);
}

if (args.fhirPath) {
  const rawBundle = JSON.parse(readFileSync(args.fhirPath, 'utf8'));
  const bundle = args.confirmProvenance ? applyHumanProvenanceAttestation(rawBundle) : rawBundle;
  const validation = validateHandoffBundle(bundle, {
    planId: args.plan,
    clinicianConfirmed: args.confirmClinician
  });
  const pas = buildDaVinciPasBundle(bundle, validation);
  const roundTrip = buildCms0057RoundTrip(bundle, validation, pas);
  printSingleEvaluation(args.fhirPath, { validation, pasBundle: pas.pasBundle, closedLoopTask: pas.closedLoopTask, roundTrip }, args);
  process.exit(0);
}

if (args.all || !args.caseId) {
  const results = SYNTHETIC_CASES.map((c) =>
    evaluateCase(c, {
      planId: args.plan,
      provenanceConfirmed: args.confirmProvenance,
      clinicianConfirmed: args.confirmClinician
    })
  );
  if (args.json) {
    process.stdout.write(
      `${JSON.stringify(
        results.map((r) => ({
          id: r.caseItem.id,
          patient: r.caseItem.patientDisplay,
          overallStatus: r.validation.overallStatus,
          readyForPas: r.validation.readyForPas,
          provenanceVerified: r.validation.counts.provenanceVerified,
          provenanceTotal: r.validation.counts.provenanceTotal,
          roundTripDisposition: r.roundTrip.payerResponse.disposition,
          x12ActionCode: r.roundTrip.payerResponse.x12.hcr01Code,
          authNumber: r.roundTrip.payerResponse.authNumber,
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
const evaluated = evaluateCase(selected, {
  planId: args.plan,
  provenanceConfirmed: args.confirmProvenance,
  clinicianConfirmed: args.confirmClinician
});
printSingleEvaluation(`${selected.patientDisplay} (${selected.specialty} · ${selected.therapyShort})`, evaluated, args);

# Prior Auth Desk

**Explore how a fictional referral moves from fax intake through identifier screening, chart evidence review, pharmacist sign-off and simulated FHIR submission.**

## Try the fictional demo

[Open Prior Auth Desk](https://kvmadden.com/pa/). Choose a **Referral packet** and **Health plan profile** using the selectors in the header. Follow the five chapters in order: Fax intake, Privacy screen, Chart quotes, Pharmacist sign-off and Payer delivery.

Use the sample packets only. The payer response is simulated, no live payer submission takes place, and the identifier screen is not certified de-identification. Do not enter real patient information.

## How it works

Clinics burn 13 hours per physician per week (~40 prior authorizations) faxing chart notes where raw patient identifiers risk leaking into AI prompts, blurry or missing lab scans trigger 10-day payer pends, and unverified OCR quotes get treated like verified chart history. Under the [CMS Interoperability and Prior Authorization Final Rule (CMS-0057-F)](https://www.cms.gov/newsroom/fact-sheets/cms-interoperability-and-prior-authorization-final-rule-cms-0057-f), payers and providers are converging on HL7 FHIR Prior Authorization APIs across Da Vinci CRD, DTR, and PAS before the January 2027 mandate, while real clinical intake still mixes raw faxes, HL7 v2 feeds, and plan-specific rulebooks.

**Prior Auth Desk** consolidates four deterministic safety and interoperability gates into one executive walkthrough and 8-prescription clinical workbench:

1. **Gate 1 · Screen identifiers (`src/engine/redaction.js`):** Runs [PHI Redaction Gate](https://github.com/kvmadden/patient-identifier-screen) on each fax before any model prompt or record write. It replaces synthetic patient and clinician names, dates of birth, record and member numbers, phone numbers, addresses and dates with typed tokens, keeps medications, doses and labs intact, and marks spans it is unsure of for review. Its sealed `assertSendable` guard refuses anything it did not seal and blocks the send (`[redaction-blocked]`) if any stage faults. This desk keeps no copy of the engine.
2. **Gate 2 · Map chart evidence (`src/engine/evidence-map.js`):** Ties each fictional plan criterion to an exact quote in the screened chart (`chars start..end`), holding blurry `<80%` OCR scans or missing fax pages for a pharmacist instead of guessing. The quote check is `verifyVerbatimSpan` from [Prior Auth Evidence Review](https://github.com/kvmadden/prior-auth-evidence-review). What stays here is the desk's own fixture reading: which labeled fax line answers each criterion.
3. **Gate 3 · Sign & Bind FHIR (`src/engine/hl7v2-translator.js` and `src/engine/provenance.js`):** Normalizes pipe-delimited **HL7 v2.5.1** (`REF^I12` and `ORM^O01`) into linked **HL7 FHIR R4** bundles (`RxNorm`, `LOINC`, `SNOMED CT`, `ICD-10-CM`, and `CPT`), stamping **US Core `Provenance`** (`agent`, `recorded`, and deterministic `SHA-256` quote target digests) so zero unverified AI quotes pass Gate 3 without clinician attestation.
4. **Gate 4 · Send 278 Packet (`src/engine/davinci-pas.js` and `src/engine/validator.js`):** Executes the end-to-end **CMS-0057-F** round-trip (`CRD` -> `DTR` -> `PAS` -> Payer `ClaimResponse` mapped to X12 `005010X217 (278)` `HCR01` action codes `A1` Certified, `A4` Pended with `PWK01` remediation items, and `A3` gateway rejects), paired with published CAQH and AMA volume calculators and a three-bucket Week-1 partner discovery plan (`Likely already has` · `Could find` · `Would have to pull`).

Screens are demos with fictional data. Every patient, clinician, clinic, MRN, subscriber ID, fax note, and health plan in this repository is synthetic, and standards and clinical criteria cite public specifications ([docs/SOURCES.md](docs/SOURCES.md)).

## Where the engines come from

The desk owns only its FHIR, HL7 v2 and X12 278 gates. The other two engines are imported, not copied:

| Engine | Owner repo | Pin |
|---|---|---|
| Identifier screen and its blind metrics (`docs/metrics.json`) | kvmadden/patient-identifier-screen | `v2.1.0` |
| Verbatim quote check and routing totals (`eval/portfolio-aggregate.json`) | kvmadden/prior-auth-evidence-review | commit in `vendor.json` |

`scripts/sync-vendor.mjs` copies each pinned file into `src/vendor/` and records its SHA-256 in `vendor.json`. `tests/vendor-pins.test.mjs` fails if any vendored file drifts, and CI runs `npm run vendor:check`, which fetches every pin and compares bytes. To move a pin, merge the change in the owner repo, then run `node scripts/sync-vendor.mjs <id> <commit> [tag]`.

The semaglutide protocol in `src/engine/terminology.js` is not a copy of Prior Auth Evidence Review's `eval/criteria/glp1-t2d.json`. That set covers semaglutide 0.5 mg for type 2 diabetes after metformin, and this protocol covers the 2.4 mg pen for weight management with a BMI rule and a lifestyle program, so the two stay separate.

## Synthetic research benchmarks

Both evaluations were run offline on synthetic fixtures by their owner repos. The desk reads the numbers from the pinned files above, so they move when the owners re-score. They are engineering diagnostics, not certified de-identification or clinical validation:

- **PHI Redaction Gate blind run:** On `132` blind synthetic notes with `2,577` labeled identifier mentions, it removed `2,037` directly, sent `120` notes to a person for review, and left `12` identifiers in notes it marked clean. Offline Microsoft Presidio, which has no review step, left `701` in the text it returned.
- **Prior Auth Evidence Review routing run:** Across `120` held-out synthetic criterion calls (`24` packets, `5` criteria each), Design E (at least `3 of 4` models agree, the quote reproduces exactly, no rules-reader veto) decided `73` with `0` silent errors and sent `47` to pharmacist review.

## What is checked

Every `node --test` suite runs with no npm dependencies:

- **Gate 1 identifier screen and send guard:** Verifies the imported engine removes synthetic names, birth dates, record and member numbers, phones and addresses while keeping medications, doses and labs, refuses unsealed or copied results, and blocks on simulated faults, invalid profiles and non-string input (`tests/redaction-and-evidence.test.mjs`).
- **Gate 2 quote offsets and holds:** Verifies exact character-offset quotes through the imported verifier, SHA-256 parity against `node:crypto`, rejection of blank or mismatched citations, and holds on `<80%` OCR and missing fax pages (`tests/redaction-and-evidence.test.mjs`).
- **Vendored engine pins:** Every file in `src/vendor/` matches the owner bytes recorded in `vendor.json`, and no forked engine remains in `src/engine/` (`tests/vendor-pins.test.mjs`).
- **HL7 v2 segment indexing, FHIR translation, and Provenance steward gating:** Covers `REF^I12` and `ORM^O01` messages, NPI Luhn check digits, missing middle fax pages, low-OCR negative-finding blocks, partner pregnancy planning contraindications, LOINC recency windows, and `Provenance` / steward version gating (`tests/hl7v2-translator.test.mjs`, `tests/validator-and-rulings.test.mjs`, and `tests/provenance-and-roundtrip.test.mjs`).
- **CMS-0057-F CRD, DTR, PAS, ClaimResponse, and public text guards:** Verifies `order-select` SLA cards, DTR gap tracking, `Claim` entry ordering, X12 `278` `A1`/`A4`/`A3` mappings, zero dark-mode overrides, zero ellipses, zero real employer or payer names, zero local paths, zero em dashes or prose semicolons, zero emoji, and zero simulated outcome claims (`tests/davinci-pas-and-cli.test.mjs`, `tests/overview-and-editorial.test.mjs`, `tests/ui-and-edge-cases.test.mjs`, and `tests/public-guards.test.mjs`).
- **2021 CKD-EPI race-free eGFR, UCUM lab normalization, and X12 278 AAA recovery mapping (`src/engine/clinicalCalculators.js`):** Verifies NKF/ASN 2021 race-free creatinine eGFR across male and female kappa/alpha branches and KDIGO G1 to G5 renal PA dose flags, UCUM conversions (`mg/dL` and `mmol/L` for LDL-C/cholesterol and glucose, `mg/dL` and `umol/L` creatinine, NGSP `%` and IFCC `mmol/mol` HbA1c, `lb` and `kg`, and imperial/metric adult BMI), and ANSI X12N `278` `AAA03` reject-code (`15, 33, 41, 42, 56, 57, 72, 73, 79`) remediation and Da Vinci PAS `ClaimResponse` disposition mapping (`tests/clinical-calculators.test.mjs`).
- **HL7 Da Vinci DTR coverage-rule evaluator and OASIS SARIF 2.1.0 CI gate (`src/dtrQuestionnaireGate.mjs` and `bin/fhir-pa-gate.mjs`):** Evaluates deterministic CQL-equivalent `AND`, `OR`, and `NOT` rules over FHIR `Questionnaire` and `QuestionnaireResponse` items, UCUM-normalized laboratory recency windows (`HbA1c` and `LDL-C` within `N` days), and `MedicationDispense` step-therapy `daysSupply` totals while binding populated answers to verified `Provenance` character-offset extensions (`needs-pharmacist-signoff` on un-anchored LLM answers) and emitting GitHub Code Scanning SARIF 2.1.0 diagnostics `PA001` through `PA007` (`tests/dtr-questionnaire-and-sarif.test.mjs`).

## Proposed evidence plan

This workbench has no production outcome data yet, and validating whether deterministic PHI scrubbing, verbatim quote mapping, and pre-submission FHIR Provenance checks reduce avoidable payer pends requires a prospective study under institutional governance:

1. **Shadow replay first:** Replay de-identified historical specialty referrals and prior authorization packets to measure agreement between the deterministic 4-gate pipeline and pharmacist/nurse intake review, false-hold rate on clean packets, and reviewer catch rate on unconfirmed quotes.
2. **Paired intake queue trial:** Randomize specialty clinic pods or intake queues stratified by therapeutic area and PA volume so control pods use existing EHR and fax checklists while intervention pods run the 4-gate pre-check before first PAS transmission.
3. **Primary measures:** Measure first-pass payer `ClaimResponse` certification without administrative or documentation pend, business days from referral receipt to clean PAS submission, clinic callbacks per 100 referrals, and zero silent pass-through of unconfirmed OCR quotes or raw identifiers.
4. **Stop rules:** Pause immediately if any valid urgent referral is delayed by a false interface or provenance hold, or if clinician confirmation prompts increase net review time above preset thresholds.

## What it does not do

- **Not certified clinical de-identification:** Pattern and vocabulary redaction can miss unusual identifiers, and every fixture in this repository is 100% synthetic.
- **No clinical or operational outcome evidence:** Every patient, fax note, and plan profile in this workbench is fictional.
- **No live EHR, clearinghouse, or payer transport:** Executes redaction, quote verification, CRD, DTR, PAS, and `ClaimResponse` deterministically in-memory without network sockets or external model calls.
- **No automated clinical coverage denials:** Uncertain, low-OCR, unconfirmed-provenance, and borderline severity cases route to a human clinician or pharmacist reviewer.

## Run it

The engines and unit tests require Node 20 or newer and no external runtime packages. The optional `npm run serve` command uses `npx` to obtain a static file server if needed. The browser demo is also available at the link above.

```bash
npm test
node ./bin/fhir-handoff.mjs --all
node ./bin/fhir-handoff.mjs --case simone-beaulieu-provenance-gate --provenance
node ./bin/fhir-handoff.mjs --case simone-beaulieu-provenance-gate --confirm-provenance --roundtrip
node ./bin/fhir-handoff.mjs --case carmen-delgado-plan-sensitive --plan pelican-flex --roundtrip --json
node ./bin/fhir-pa-gate.mjs --case nadia-kowalski-ready --pas --format sarif
node ./bin/fhir-pa-gate.mjs path/to/bundle.json --format sarif
npm run serve
```

## CMS-0057-F GitHub Code Scanning SARIF 2.1.0 Gate

Teams preparing FHIR prior-authorization pipelines for CMS-0057-F can run `fhir-pa-gate` in pull requests to fail CI on unredacted PHI (`PA001`), missing or drifted `Provenance` (`PA002`), un-anchored LLM `QuestionnaireResponse` answers (`PA003`), broken Da Vinci PAS `Claim` entry ordering or NPI Luhn digits (`PA004`), expired labs (`PA005`), short step-therapy `daysSupply` (`PA006`), or incomplete fax packets (`PA007`), and upload line-anchored SARIF 2.1.0 alerts directly to GitHub Code Scanning:

```yaml
- name: Run CMS-0057-F FHIR Prior Authorization and Da Vinci DTR Gate
  run: node ./bin/fhir-pa-gate.mjs fixtures/pas-bundle.json --format sarif --output pa-gate.sarif --no-fail

- name: Upload SARIF 2.1.0 report to GitHub Code Scanning
  uses: github/codeql-action/upload-sarif@v3
  with:
    sarif_file: pa-gate.sarif

- name: Enforce blocking PHI, Provenance, and Da Vinci DTR invariants
  run: node ./bin/fhir-pa-gate.mjs fixtures/pas-bundle.json --format text
```

## Stack

Zero-dependency ES modules (`src/engine` and `src/dtrQuestionnaireGate.mjs`), browser UI (`index.html`, `styles.css`, `src/ui/app.js`), Node CLIs (`bin/fhir-handoff.mjs` and `bin/fhir-pa-gate.mjs`), and Node's built-in test runner (`node --test`).

## Copyright

Copyright Kevin Madden, all rights reserved, shared for viewing as portfolio work with no license granted to use, copy, or modify, and all fixtures are fictional or synthetic.

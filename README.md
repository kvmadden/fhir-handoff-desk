# PA Desk

**From messy clinical fax and EHR order to PHI-scrubbed, provenance-signed FHIR submission.**

Live demo: [kvmadden.com/pa](https://kvmadden.com/pa/)

Clinics burn 13 hours per physician per week (~40 prior authorizations) faxing chart notes where raw patient identifiers risk leaking into AI prompts, blurry or missing lab scans trigger 10-day payer pends, and unverified OCR quotes get treated like verified chart history. Under the [CMS Interoperability and Prior Authorization Final Rule (CMS-0057-F)](https://www.cms.gov/newsroom/fact-sheets/cms-interoperability-and-prior-authorization-final-rule-cms-0057-f), payers and providers are converging on HL7 FHIR Prior Authorization APIs across Da Vinci CRD, DTR, and PAS before the January 2027 mandate, while real clinical intake still mixes raw faxes, HL7 v2 feeds, and plan-specific rulebooks.

**PA Desk** consolidates three deterministic safety and interoperability layers into one executive walkthrough and 8-prescription clinical workbench:

1. **Gate 1 · Strip PHI (`src/engine/redaction-gate.js`):** Deterministic layered clinical text redaction removing synthetic `Patient Name`, `DOB`, `MRN`, `Phone`, `Member ID`, and `Address` tokens before any model prompt or record write while keeping clinical medications, doses, and labs (`Semaglutide`, `Metformin 1000mg BID`, `Dupixent 300 mg`, `HbA1c 8.6%`, `eGFR 54 mL/min`, `LDL-C 148 mg/dL`, `PASI 16.4`, `EASI 22.4`) intact, paired with a sealed fail-closed `assertSendable` send guard (`[redaction-blocked]`) if any redaction stage throws.
2. **Gate 2 · Map Chart Evidence (`src/engine/evidence-map.js`):** Maps plan coverage criteria (`Specialist Diagnosis`, `Prior Metformin / Step >=90d`, `Recent HbA1c / Lab`, `Contraindication Screen`) to exact character-offset verbatim quotes (`chars start..end`) in the PHI-scrubbed chart, holding blurry `<80%` OCR scans or missing fax pages in Amber instead of hallucinating, and enforcing 4-model consensus plus verbatim quote verification (`Design E`).
3. **Gate 3 · Sign & Bind FHIR (`src/engine/hl7v2-translator.js` and `src/engine/provenance.js`):** Normalizes pipe-delimited **HL7 v2.5.1** (`REF^I12` and `ORM^O01`) into linked **HL7 FHIR R4** bundles (`RxNorm`, `LOINC`, `SNOMED CT`, `ICD-10-CM`, and `CPT`), stamping **US Core `Provenance`** (`agent`, `recorded`, and deterministic `SHA-256` quote target digests) so zero unverified AI quotes pass Gate 3 without clinician attestation.
4. **Gate 4 · Send 278 Packet (`src/engine/davinci-pas.js` and `src/engine/validator.js`):** Executes the end-to-end **CMS-0057-F** round-trip (`CRD` -> `DTR` -> `PAS` -> Payer `ClaimResponse` mapped to X12 `005010X217 (278)` `HCR01` action codes `A1` Certified, `A4` Pended with `PWK01` remediation items, and `A3` gateway rejects), paired with published CAQH and AMA volume calculators and a three-bucket Week-1 partner discovery plan (`Likely already has` · `Could find` · `Would have to pull`).

Screens are demos with fictional data. Every patient, clinician, clinic, MRN, subscriber ID, fax note, and health plan in this repository is synthetic, and standards and clinical criteria cite public specifications ([docs/SOURCES.md](docs/SOURCES.md)).

## Synthetic research benchmarks consolidated in PA Desk

Both historical evaluations below were run offline on synthetic clinical fixtures and are presented as inspectable engineering diagnostics, not certified de-identification or clinical validation:

- **Gate 1 blind 132-note synthetic redaction benchmark:** Across `132` blind synthetic clinical notes (`2,577` labeled identifier mentions and `9,198` clinical `KEEP` spans), the deterministic gate removed `2,037 of 2,577` (`79.0%`) directly while keeping `9,142 of 9,198` (`99.4%`) clinical spans intact, and routed `120 of 132` uncertain notes to human review under the default send-guard block, leaving `12 of 2,577` (`0.5%` silent leaks, `99.5%` stripped or held for review) in clean-marked notes compared to `701 of 2,577` (`27.2%`) unflagged misses returned by offline Microsoft Presidio (which has no review state).
- **Gate 2 blind 120-call 4-model PA routing benchmark:** Across `120` held-out synthetic PA criterion calls (`24` fictional packets, `5` criteria each), `Design E` (requiring at least `3 of 4` model agreement, exact verbatim quote reproduction on the scrubbed packet, and zero deterministic rules-reader veto) auto-assembled `73 of 120` (`61%`) with `0` silent coverage errors and routed `47 of 120` (`39%`) with conflicting dates, missing labs, or low OCR to pharmacist review, capturing `5 of 5` pharmacist benchmark rulings.

## What is checked

All `118` deterministic `node --test` assertions across `15` suites pass with zero external dependencies:

- **Gate 1 PHI redaction and fail-closed `assertSendable` send guard:** Verifies deterministic removal of synthetic names, DOBs, MRNs, member IDs, phone numbers, and street addresses, preservation of medications, doses, and lab values, and `[redaction-blocked]` refusal on simulated stage faults, invalid profiles, non-string inputs, and unsealed payloads (`tests/redaction-and-evidence.test.mjs`).
- **Gate 2 verbatim quote offsets, low-OCR Amber holds, and 120-call routing:** Verifies exact character-offset slice reproduction (`scrubbedText.slice(start, end) === quote`), SHA-256 parity against `node:crypto`, rejection of blank or mismatched citations, Amber `needs_review` holds on `<80%` OCR and missing fax pages, and 4-model consensus routing (`tests/redaction-and-evidence.test.mjs`).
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

No external runtime packages are required, and every command runs on Node 20 or newer:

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

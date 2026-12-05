# FHIR Handoff Desk

Live demo: [kvmadden.github.io/fhir-handoff-desk](https://kvmadden.github.io/fhir-handoff-desk/)

Specialty referrals and prior authorizations rarely stall for one clean reason. Under the `Meridian Strict` rulebook in this synthetic queue, 7 of 8 referrals miss first-pass X12 `278 A1` clearance across four distinct gates: an interface export drops an RxNorm URI or sends an invalid NPI check digit, a clinic fax skips page 3 of 4, a scanned hepatitis B lab is too blurry to trust, an unconfirmed OCR model quote gets mistaken for verified chart history, or a policy definition drifts from its clinical steward's active version. Under the [CMS Interoperability and Prior Authorization Final Rule (CMS-0057-F)](https://www.cms.gov/newsroom/fact-sheets/cms-interoperability-and-prior-authorization-final-rule-cms-0057-f), payers and providers are converging on HL7 FHIR Prior Authorization APIs across Da Vinci CRD, DTR, and PAS, while intake still mixes HL7 v2 feeds, attachments, and plan-specific rulebooks. Treating an unsigned order, a missing fax page, or an unverified model quote like a clinical denial wastes clinician time and triggers avoidable rework.

FHIR Handoff Desk pairs a plain-English executive walkthrough with a deterministic clinical interoperability workbench across **HL7 v2.5.1** (`REF^I12` and `ORM^O01`), **HL7 FHIR R4** (including **FHIR `Provenance` and Definition-Steward Gating**), and the **CMS-0057-F Prior Authorization API round-trip** (`CRD` -> `DTR` -> `PAS` -> Payer `ClaimResponse` + X12 `278` disposition). Across four views (`1 · Pitch & Walkthrough`, `2 · Published Case`, `3 · Week-1 Data Ask`, and `4 · Full 8-Rx Workbench`), it explains why generic payer pends stall specialty and GLP-1 starts, sizes rework with published CAQH, AMA, and CMS-0057-F benchmarks, outlines a concrete three-bucket Week-1 data pull, and lets engineers inspect the full 8-prescription payload engine.

Screens are demos with fictional data. Every patient, clinician, clinic, MRN, subscriber ID, and health plan in this repository is synthetic, and standards and clinical criteria cite public specifications ([docs/SOURCES.md](docs/SOURCES.md)).

## What it does

- **Overview finding and stopping-gate exhibit:** Opens on the live disposition across all 8 synthetic referrals under the active plan rulebook (`Meridian Strict`, `Pelican Choice`, or `Harbor Exchange`), grouping every referral by the first gate that stops `278 A1` certification (`Wire defect`, `Packet or admin hold`, `Provenance or steward gate`, `Clinical review or confirm`, or `Cleared for PAS`).
- **HL7 v2.5.1 to HL7 FHIR R4 normalization:** Parses pipe-delimited `REF^I12` specialty referrals and `ORM^O01` medication orders (`MSH`, `RF1`, `PRD`, `PID`, `IN1`, `DG1`, `ORC`, `OBR`, `RXO`, `OBX`, and `NTE`) using authentic `MSH-1` field indexing, emitting a linked FHIR R4 `Bundle` (`Patient`, `Practitioner`, `Organization`, `Coverage`, `Condition`, `ServiceRequest`, `MedicationRequest`, `Observation`, `QuestionnaireResponse`, `Task`, and `Provenance`) with field-level source traces.
- **HL7 FHIR R4 `Provenance` and Definition-Steward Gating:** Emits linked `Provenance` resources (`us-core-provenance`) recording how each clinical or coverage fact was established (`claim_feed`, `ehr_extract`, `ocr_model_quote`, or `clinician_confirmed`), the canonical definition version and steward owner, and an explicit freshness and expiry window, blocking automated PAS transmission whenever a status relies on an unconfirmed OCR/model quote, an expired provenance window, or a drifted steward definition version.
- **CMS-0057-F Prior Authorization API end-to-end round-trip:** Executes and inspects the four-stage deterministic workflow from **Da Vinci CRD** (`order-select` coverage discovery card with 72-hour expedited and 7-calendar-day standard SLA windows) through **Da Vinci DTR** (`QuestionnaireResponse` prefill and provenance-aware gap check) and **Da Vinci PAS** (`Claim` `use="preauthorization"` request bundle) to **Payer `ClaimResponse`** (`complete`, `pended`, or `error` mapped to X12 `005010X217 (278)` `HCR01` action codes `A1`, `A4`, and `A3`, issued `preAuthRef` authorization numbers, `PWK01` pended `CommunicationRequest` documentation asks, and `AAA` gateway reject codes).
- **Wire and identifier gates before clinical review:** Verifies internal FHIR `Reference` resolution (including `Provenance.target` links), 10-digit US NPI check digits using the CMS `80840` Luhn formula (45 CFR 162.406), canonical `ICD-10-CM`, `RxNorm`, `LOINC`, and `CPT` URIs, and closed-loop `Task` focus linkage.
- **Found stays found on incomplete or blurry packets:** Keeps missing subscriber IDs, missing prescriber signatures, missing middle fax pages, and blurry scans in an administrative readiness layer rather than reading them as clinical failures, holding for page 3 on partial faxes while preserving confirmed findings and blocking `"does not meet"` findings when scan legibility drops below 85% OCR confidence or 15% unread lines.
- **Distinct clinical states and configurable plan rulebooks:** Separates `meets`, `does_not_meet`, `uncertain`, and `clinician_confirm` (including partner pregnancy planning as a methotrexate contraindication and high-impact psoriasis under 3% BSA), and lets you switch live between `Meridian Strict`, `Pelican Choice`, and `Harbor Exchange` to compare trial date rules, age verification, signature waivers, and 90/180/365-day LOINC lab recency windows.

## What is checked

- **HL7 v2 segment indexing and FHIR translation:** Covers `REF^I12` and `ORM^O01` messages, partial dates, `PROVENANCE` NTE overrides, and linked `Provenance` resource emission (`tests/hl7v2-translator.test.mjs`).
- **Clinical, packet, and provenance gating rules:** Covers NPI Luhn check digits, missing middle fax pages, low-OCR negative-finding blocks, partner pregnancy planning contraindications, palmar-plantar psoriasis clinician confirmation, LOINC recency expiration math, and `Provenance` / steward version gating (`tests/validator-and-rulings.test.mjs` and `tests/provenance-and-roundtrip.test.mjs`).
- **CMS-0057-F CRD, DTR, PAS, and ClaimResponse round-trip invariants:** Verifies `order-select` SLA cards, DTR gap tracking, `Claim` entry ordering, X12 `278` `A1`/`A4`/`A3` mappings, `CommunicationRequest` pend items, and CLI flags (`tests/davinci-pas-and-cli.test.mjs` and `tests/provenance-and-roundtrip.test.mjs`).
- **Editorial overview, standards table, and public text guards:** Verifies Overview broadsheet grouping across plan rulebooks, zero dark-mode override blocks, native cursor defaults, zero real employer or payer names, zero local paths, zero em dashes or prose semicolons, zero emoji, and zero simulated outcome claims (`tests/overview-and-editorial.test.mjs`, `tests/ui-and-edge-cases.test.mjs`, and `tests/public-guards.test.mjs`).

## Proposed evidence plan

This workbench has no production outcome data yet, and validating whether deterministic pre-submission and provenance checks reduce avoidable payer pends or rework requires a prospective study on real intake queues under institutional governance:

1. **Shadow replay first:** Replay de-identified historical specialty referrals and prior authorization submissions to measure agreement between the deterministic rulebook and pharmacist/nurse intake review, false-hold rate on clean packets, and rate of unconfirmed extraction catches.
2. **Paired intake queue trial:** Randomize specialty clinic pods or intake queues stratified by therapeutic area and referral volume so control pods use existing EHR and fax checklists while intervention pods run pre-submission wire, packet, provenance, and plan-window checks before first PAS transmission.
3. **Primary measures:** Measure first-pass payer `ClaimResponse` certification without administrative or documentation pend, business days from referral receipt to clean PAS submission, clinic callbacks per 100 referrals, and zero silent pass-through of unconfirmed OCR quotes or drifted policy definitions.
4. **Stop rules:** Pause immediately if any valid urgent referral is delayed by a false interface or provenance hold, or if clinician confirmation prompts increase net review time above preset thresholds.

## What it does not do

- **No clinical or operational outcome evidence:** Every patient and plan profile in this workbench is synthetic.
- **No live EHR, clearinghouse, or payer transport:** Builds and adjudicates CRD, DTR, PAS, and `ClaimResponse` payloads deterministically in-memory without OAuth/SMART on FHIR network transport or EDI clearinghouse sockets.
- **Five illustrative specialty protocols:** Real payer medical policies span hundreds of drug-specific criteria sets, state mandates, and site-of-care rules that require governed clinical authoring.
- **No OCR or language-model extraction:** Structured `NTE`, `QuestionnaireResponse`, and `Provenance` inputs represent the downstream output of an extraction step so deterministic gating rules can be inspected cleanly.
- **No automated clinical coverage denials:** Uncertain, borderline, unconfirmed-provenance, and guideline-inferred severity cases route to a human clinician or steward reviewer.

## Run it

No external runtime packages are required, and every command runs on Node 20 or newer:

```bash
npm test
node ./bin/fhir-handoff.mjs --all
node ./bin/fhir-handoff.mjs --case simone-beaulieu-provenance-gate --provenance
node ./bin/fhir-handoff.mjs --case simone-beaulieu-provenance-gate --confirm-provenance --roundtrip
node ./bin/fhir-handoff.mjs --case carmen-delgado-plan-sensitive --plan pelican-flex --roundtrip --json
npm run serve
```

## Stack

Zero-dependency ES modules (`src/engine`), browser UI (`index.html`, `styles.css`, `src/ui/app.js`), Node CLI (`bin/fhir-handoff.mjs`), and Node's built-in test runner (`node --test`).

## Copyright

Copyright Kevin Madden, all rights reserved, shared for viewing as portfolio work with no license granted to use, copy, or modify, and all fixtures are fictional or synthetic.

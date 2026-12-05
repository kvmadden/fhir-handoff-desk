# FHIR Handoff Desk

Live demo: [kvmadden.github.io/fhir-handoff-desk](https://kvmadden.github.io/fhir-handoff-desk/)

**The insight.** Specialty referrals and prior authorizations rarely stall for one clean reason. An EHR interface drops an RxNorm URI or sends a mistyped NPI check digit, a clinic fax skips page 3 of 4, a scanned hepatitis B lab is too blurry to trust, an unconfirmed OCR model quote gets mistaken for verified chart history, or a policy definition drifts from its clinical steward's active version. Under the [CMS Interoperability and Prior Authorization Final Rule (CMS-0057-F)](https://www.cms.gov/newsroom/fact-sheets/cms-interoperability-and-prior-authorization-final-rule-cms-0057-f), payers and providers are converging on HL7 FHIR Prior Authorization APIs across Da Vinci CRD, DTR, and PAS, yet intake still mixes HL7 v2 feeds, attachments, and plan-specific rulebooks. Treating an unsigned order, a missing fax page, or an unverified model quote like a clinical denial wastes clinician time and triggers avoidable rework.

**The tool.** A deterministic clinical interoperability workbench and validator for closed-loop specialty referrals and prior authorizations across **HL7 v2.5.1** (`REF^I12` and `ORM^O01`), **HL7 FHIR R4** (including **FHIR `Provenance` and Definition-Steward Gating**), and the **CMS-0057-F Prior Authorization API round-trip** (`CRD` -> `DTR` -> `PAS` -> Payer `ClaimResponse` + X12 `278` disposition). For each referral in the queue, it separates wire defects, administrative packet holds, clinical guideline checks, and provenance/steward gates, names the single next move that unblocks the handoff, and inspects the end-to-end payer round-trip.

Screens are demos with fictional data. Every patient, clinician, clinic, MRN, subscriber ID, and health plan in this repository is synthetic. Standards and clinical criteria cite public specifications ([docs/SOURCES.md](docs/SOURCES.md)).

## What it does

- **HL7 v2.5.1 to HL7 FHIR R4 normalization.** Parses pipe-delimited `REF^I12` specialty referrals and `ORM^O01` medication orders (`MSH`, `RF1`, `PRD`, `PID`, `IN1`, `DG1`, `ORC`, `OBR`, `RXO`, `OBX`, and `NTE`) using authentic `MSH-1` field indexing. Emits a linked FHIR R4 `Bundle` (`Patient`, `Practitioner`, `Organization`, `Coverage`, `Condition`, `ServiceRequest`, `MedicationRequest`, `Observation`, `QuestionnaireResponse`, `Task`, and `Provenance`) with field-level source traces.
- **HL7 FHIR R4 `Provenance` and Definition-Steward Gating.** Emits linked `Provenance` resources (`us-core-provenance`) recording how each clinical or coverage fact was established (`claim_feed`, `ehr_extract`, `ocr_model_quote`, or `clinician_confirmed`), the canonical definition version and steward owner, and an explicit freshness and expiry window. Deterministic gating blocks automated PAS transmission and routes to human review whenever a status relies on an unconfirmed OCR/model quote, an expired provenance window, or a drifted steward definition version.
- **CMS-0057-F Prior Authorization API end-to-end round-trip.** Executes and inspects the four-stage deterministic workflow: **Da Vinci CRD** (`order-select` coverage discovery card with 72-hour expedited and 7-calendar-day standard SLA windows) -> **Da Vinci DTR** (`QuestionnaireResponse` prefill and provenance-aware gap check) -> **Da Vinci PAS** (`Claim` `use="preauthorization"` request bundle) -> **Payer `ClaimResponse`** (`complete` / `pended` / `error` mapped to X12 `005010X217 (278)` `HCR01` action codes `A1`, `A4`, and `A3`, issued `preAuthRef` authorization numbers, `PWK01` pended `CommunicationRequest` documentation asks, and `AAA` gateway reject codes).
- **Wire and identifier gates before clinical review.** Verifies internal FHIR `Reference` resolution (including `Provenance.target` links), 10-digit US NPI check digits using the CMS `80840` Luhn formula (45 CFR 162.406), canonical `ICD-10-CM`, `RxNorm`, `LOINC`, and `CPT` URIs, and closed-loop `Task` focus linkage.
- **Administrative holds kept separate from clinical criteria.** Missing subscriber IDs, missing prescriber signatures, missing middle fax pages, and blurry scans stay in an administrative readiness layer rather than reading as clinical failures.
- **Found stays found on incomplete or blurry packets.** If pages 1, 2, and 4 of a 4-page referral arrive, confirmed diagnoses, labs, and drug trials stay confirmed while the packet holds for page 3. If scan legibility drops below 85% OCR confidence (or 15% or more unread lines), unextracted items are blocked from `"does not meet"` until a readable copy arrives.
- **Distinct clinical states and clinician sign-off.** Separates `meets`, `does_not_meet`, `uncertain`, and `clinician_confirm`. Recognizes methotrexate stopped for pregnancy planning or reproductive partner pregnancy planning as a documented contraindication citing FDA labeling and AAD-NPF guidelines, and flags plaque psoriasis on high-impact sites (`hands`, `feet`, `scalp`, `face`, or `genitals`) under 3% BSA for clinician confirmation.
- **Configurable health plan rulebooks.** Switch live between three fictional plan profiles (`Meridian Strict`, `Pelican Choice`, and `Harbor Exchange`) to test how trial date rules, age verification, signature waivers, and 90/180/365-day LOINC lab recency windows flip both readiness and the X12 `278` `ClaimResponse` disposition.

## What's checked

- **HL7 v2 segment indexing and FHIR translation** across `REF^I12` and `ORM^O01` messages, partial dates, `PROVENANCE` NTE overrides, and linked `Provenance` resource emission (`tests/hl7v2-translator.test.mjs`).
- **Clinical, packet, and provenance gating rules** covering NPI Luhn check digits, missing middle fax pages, low-OCR negative-finding blocks, partner pregnancy planning contraindications, palmar-plantar psoriasis clinician confirmation, LOINC recency expiration math, and `Provenance` / steward version gating (`tests/validator-and-rulings.test.mjs` and `tests/provenance-and-roundtrip.test.mjs`).
- **CMS-0057-F CRD, DTR, PAS, and ClaimResponse round-trip invariants** verifying `order-select` SLA cards, DTR gap tracking, `Claim` entry ordering, X12 `278` `A1`/`A4`/`A3` mappings, `CommunicationRequest` pend items, and CLI flags (`tests/davinci-pas-and-cli.test.mjs` and `tests/provenance-and-roundtrip.test.mjs`).
- **Public text, redaction, and claim guards** verifying zero real employer or payer names, zero local filesystem paths, zero em dashes or prose semicolons, zero emoji, zero simulated outcome claims, and positive mutation controls proving each guard catches planted violations (`tests/public-guards.test.mjs`).

## Proposed evidence plan

This workbench has no production outcome data yet. Validating whether deterministic pre-submission and provenance checks reduce avoidable payer pends or rework requires a prospective study on real intake queues under institutional governance:

1. **Shadow replay first.** Replay de-identified historical specialty referrals and prior authorization submissions to measure agreement between the deterministic rulebook and pharmacist/nurse intake review, false-hold rate on clean packets, and rate of unconfirmed extraction catches.
2. **Paired intake queue trial.** Randomize specialty clinic pods or intake queues stratified by therapeutic area and referral volume. Control pods use existing EHR and fax checklists, while intervention pods run pre-submission wire, packet, provenance, and plan-window checks before first PAS transmission.
3. **Primary measures.** First-pass payer `ClaimResponse` certification without administrative or documentation pend, business days from referral receipt to clean PAS submission, clinic callbacks per 100 referrals, and zero silent pass-through of unconfirmed OCR quotes or drifted policy definitions.
4. **Stop rules.** Pause immediately if any valid urgent referral is delayed by a false interface or provenance hold, or if clinician confirmation prompts increase net review time above preset thresholds.

## What it can't do

- **It has no clinical or operational outcome evidence yet.** Every patient and plan profile here is synthetic.
- **It does not connect to live EHR, clearinghouse, or payer endpoints.** It builds and adjudicates CRD, DTR, PAS, and `ClaimResponse` payloads deterministically in-memory without OAuth/SMART on FHIR network transport or EDI clearinghouse sockets.
- **It covers five illustrative specialty protocols.** Real payer medical policies span hundreds of drug-specific criteria sets, state mandates, and site-of-care rules that require governed clinical authoring.
- **It does not perform OCR or language-model extraction.** Structured `NTE`, `QuestionnaireResponse`, and `Provenance` inputs represent the downstream output of an extraction step so deterministic gating rules can be inspected cleanly.
- **It does not make clinical coverage denials.** Uncertain, borderline, unconfirmed-provenance, and guideline-inferred severity cases route to a human clinician or steward reviewer.

## Run it

No external runtime packages are required. Run on Node 20 or newer:

```bash
npm test                                                                     # run the full node --test suite and guards
node ./bin/fhir-handoff.mjs --all                                            # evaluate all 8 synthetic referrals in terminal
node ./bin/fhir-handoff.mjs --case simone-beaulieu-provenance-gate --provenance
node ./bin/fhir-handoff.mjs --case simone-beaulieu-provenance-gate --confirm-provenance --roundtrip
node ./bin/fhir-handoff.mjs --case carmen-delgado-plan-sensitive --plan pelican-flex --roundtrip --json
npm run serve                                                                # open the interactive web workbench locally
```

## Stack

Zero-dependency ES modules (`src/engine`), browser UI (`index.html`, `styles.css`, `src/ui/app.js`), Node CLI (`bin/fhir-handoff.mjs`), and Node's built-in test runner (`node --test`).

## Copyright

Copyright Kevin Madden. All rights reserved. Shared for viewing as portfolio work. No license is granted to use, copy, or modify. All fixtures are fictional or synthetic.

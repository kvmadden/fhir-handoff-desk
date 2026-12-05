# FHIR Handoff Desk

Live demo: [kvmadden.github.io/fhir-handoff-desk](https://kvmadden.github.io/fhir-handoff-desk/)

**The insight.** Specialty referrals and prior authorizations rarely stall for one clean reason. An EHR interface drops an RxNorm URI or sends a mistyped NPI check digit, a clinic fax skips page 3 of 4, a scanned hepatitis B lab is too blurry to trust, or a safety TB screen aged past a health plan's 180-day window. Under the [CMS Interoperability and Prior Authorization Final Rule (CMS-0057-F)](https://www.cms.gov/newsroom/fact-sheets/cms-interoperability-and-prior-authorization-final-rule-cms-0057-f), payers and providers are moving toward HL7 FHIR prior authorization APIs, yet pre-submission intake still mixes HL7 v2 messages, scanned attachments, and plan-specific clinical rules. Treating an unsigned order or a missing fax page like a clinical denial wastes clinician review and triggers avoidable back-and-forth with the referring office.

**The tool.** A deterministic pre-submission clinical interoperability workbench for closed-loop specialty referrals and prior authorizations across **HL7 v2.5.1** (`REF^I12` and `ORM^O01`), **HL7 FHIR R4**, and **HL7 Da Vinci CRD, DTR, and PAS**. For each referral in the intake queue, it isolates wire defects, administrative packet holds, and clinical guideline checks, names the single next move that unblocks the handoff, and assembles a standards-aligned Da Vinci PAS `Claim` preauthorization bundle.

Screens are demos with fictional data. Every patient, clinician, clinic, MRN, subscriber ID, and health plan in this repository is synthetic. Standards and clinical criteria cite public specifications ([docs/SOURCES.md](docs/SOURCES.md)).

## What it does

- **HL7 v2.5.1 to HL7 FHIR R4 normalization.** Parses pipe-delimited `REF^I12` specialty referrals and `ORM^O01` medication orders (`MSH`, `RF1`, `PRD`, `PID`, `IN1`, `DG1`, `ORC`, `OBR`, `RXO`, `OBX`, and `NTE`) using authentic `MSH-1` field indexing. Emits a linked FHIR R4 `Bundle` (`Patient`, `Practitioner`, `Organization`, `Coverage`, `Condition`, `ServiceRequest`, `MedicationRequest`, `Observation`, `QuestionnaireResponse`, and `Task`) with field-level source provenance on every check.
- **Wire and identifier gates before clinical review.** Verifies internal FHIR `Reference` resolution, 10-digit US NPI check digits using the CMS `80840` Luhn formula (45 CFR 162.406), canonical `ICD-10-CM`, `RxNorm`, `LOINC`, and `CPT` URIs, and closed-loop `Task` focus linkage.
- **Administrative holds kept separate from clinical criteria.** Missing subscriber IDs, missing prescriber signatures, missing middle fax pages, and blurry scans stay in an administrative readiness layer rather than reading as clinical failures.
- **Found stays found on incomplete or blurry packets.** If pages 1, 2, and 4 of a 4-page referral arrive, confirmed diagnoses, labs, and drug trials stay confirmed while the packet holds for page 3. If scan legibility drops below 85% OCR confidence (or 15% or more unread lines), unextracted items are blocked from `"does not meet"` until a readable copy arrives.
- **Distinct clinical states and clinician sign-off.** Separates `meets`, `does_not_meet`, `uncertain`, and `clinician_confirm`. Recognizes methotrexate stopped for pregnancy planning or reproductive partner pregnancy planning as a documented contraindication citing FDA labeling and AAD-NPF guidelines, and flags plaque psoriasis on high-impact sites (`hands`, `feet`, `scalp`, `face`, or `genitals`) under 3% BSA for clinician confirmation.
- **Configurable health plan rulebooks.** Switch live between three fictional plan profiles (`Meridian Strict`, `Pelican Choice`, and `Harbor Exchange`) to test how trial date rules (calendar start/stop dates vs stated duration), age verification (exact `YYYY-MM-DD` DOB vs approximate age clearing cutoff by 2+ years), signature waivers, and 90/180/365-day LOINC lab recency windows change routing.
- **HL7 Da Vinci PAS bundle assembly.** Builds a `profile-pas-request-bundle` collection with a `Claim` (`use = "preauthorization"`) at entry 0, sequenced `supportingInfo` references to the DTR `QuestionnaireResponse` and LOINC `Observation` resources, and a companion closed-loop `Task`.

## What's checked

- **HL7 v2 segment indexing and FHIR translation** across `REF^I12` and `ORM^O01` messages, partial dates, and provenance links (`tests/hl7v2-translator.test.mjs`).
- **Clinical and packet rules** covering NPI Luhn check digits, missing middle fax pages, low-OCR negative-finding blocks, partner pregnancy planning contraindications, palmar-plantar psoriasis clinician confirmation, LOINC recency expiration math, and plan-profile transitions (`tests/validator-and-rulings.test.mjs`).
- **Da Vinci PAS bundle invariants and CLI execution** verifying `Claim` entry ordering, `supportingInfo` linkages, closed-loop `Task` states, and non-zero/zero CLI runs (`tests/davinci-pas-and-cli.test.mjs`).
- **Public text, redaction, and claim guards** verifying zero real employer or payer names, zero local filesystem paths, zero em dashes or prose semicolons, zero emoji, zero simulated outcome claims, and positive mutation controls proving each guard catches planted violations (`tests/public-guards.test.mjs`).

## Proposed evidence plan

This workbench has no production outcome data yet. Validating whether deterministic pre-submission checks reduce avoidable payer pends or rework requires a prospective study on real intake queues under institutional governance:

1. **Shadow replay first.** Replay de-identified historical specialty referrals and prior authorization submissions to measure agreement between the deterministic rulebook and pharmacist/nurse intake review, false-hold rate on clean packets, and time spent per outreach cycle.
2. **Paired intake queue trial.** Randomize specialty clinic pods or intake queues stratified by therapeutic area and referral volume. Control pods use existing EHR and fax checklists, while intervention pods run pre-submission wire, packet, and plan-window checks before first payer transmission.
3. **Primary measures.** First-pass payer acceptance without administrative pend, business days from referral receipt to clean PAS submission, clinic callbacks per 100 referrals (verifying administrative and clinical asks are consolidated into one outreach), and zero silent pass-through of expired baseline safety labs.
4. **Stop rules.** Pause immediately if any valid urgent referral is delayed by a false interface hold or if clinician confirmation prompts increase net review time above preset thresholds.

## What it can't do

- **It has no clinical or operational outcome evidence yet.** Every patient and plan profile here is synthetic.
- **It does not connect to live EHR, clearinghouse, or payer endpoints.** It builds and inspects FHIR R4 and Da Vinci PAS payloads locally without OAuth/SMART on FHIR transport, X12 278 translation, or `$submit` network calls.
- **It covers five illustrative specialty protocols.** Real payer medical policies span hundreds of drug-specific criteria sets, state mandates, and site-of-care rules that require governed clinical authoring.
- **It does not perform OCR or free-text extraction.** Structured `NTE` and `QuestionnaireResponse` inputs represent the downstream output of an extraction step so deterministic rule logic can be inspected cleanly.
- **It does not make clinical coverage denials.** Uncertain, borderline, and guideline-inferred severity cases route to a licensed clinician.

## Run it

No external runtime packages are required. Run on Node 20 or newer:

```bash
npm test                                               # run the full node --test suite and guards
node ./bin/fhir-handoff.mjs --all                      # evaluate all 7 synthetic referrals in terminal
node ./bin/fhir-handoff.mjs --case carmen-delgado-plan-sensitive --plan pelican-flex
node ./bin/fhir-handoff.mjs --case nadia-kowalski-ready --pas --json
npm run serve                                          # open the interactive web workbench locally
```

## Stack

Zero-dependency ES modules (`src/engine`), browser UI (`index.html`, `styles.css`, `src/ui/app.js`), Node CLI (`bin/fhir-handoff.mjs`), and Node's built-in test runner (`node --test`).

## Copyright

Copyright Kevin Madden. All rights reserved. Shared for viewing as portfolio work. No license is granted to use, copy, or modify. All fixtures are fictional or synthetic.

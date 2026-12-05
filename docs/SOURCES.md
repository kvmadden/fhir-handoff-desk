# Standards and Clinical Sources

Every wire rule, identifier check, and clinical protocol in FHIR Handoff Desk cites a public interoperability specification, federal regulation, FDA label, or specialty society guideline.

## Interoperability and Regulatory Specifications

- **CMS Interoperability and Prior Authorization Final Rule (CMS-0057-F):** Mandates HL7 FHIR Prior Authorization APIs and shortened prior authorization turnaround windows (72 hours for expedited requests and 7 calendar days for standard requests starting in 2026, with API compliance dates in 2027) for impacted payers. [CMS Fact Sheet](https://www.cms.gov/newsroom/fact-sheets/cms-interoperability-and-prior-authorization-final-rule-cms-0057-f)
- **HL7 FHIR Release 4 (v4.0.1):** Base resource definitions for `Bundle`, `Patient`, `Practitioner`, `Organization`, `Coverage`, `Condition`, `ServiceRequest`, `MedicationRequest`, `Observation`, `QuestionnaireResponse`, `Task`, and `Claim`. [hl7.org/fhir/R4](https://hl7.org/fhir/R4/)
- **HL7 Da Vinci Prior Authorization Support (PAS) Implementation Guide:** Defines the `PAS Request Bundle` (`profile-pas-request-bundle`) with `Claim` (`use = "preauthorization"`) as the focal first entry and `supportingInfo` links to clinical documentation. [build.fhir.org/ig/HL7/davinci-pas](https://hl7.org/fhir/us/davinci-pas/)
- **HL7 Da Vinci Coverage Requirements Discovery (CRD) Implementation Guide:** Profiles `ServiceRequest` and `MedicationRequest` coverage hooks at order sign. [hl7.org/fhir/us/davinci-crd](https://hl7.org/fhir/us/davinci-crd/)
- **HL7 Da Vinci Documentation Templates and Rules (DTR) Implementation Guide:** Profiles `QuestionnaireResponse` pre-population with EHR provenance. [hl7.org/fhir/us/davinci-dtr](https://hl7.org/fhir/us/davinci-dtr/)
- **HL7 Version 2.5.1 Messaging Standard:** Chapter 4 (`ORM^O01` Pharmacy/Treatment Order) and Chapter 11 (`REF^I12` Patient Referral), including MSH-1 separator field numbering. [hl7.org V2 Standards](https://www.hl7.org/implement/standards/product_brief.cfm?product_id=185)
- **CMS National Provider Identifier (NPI) Check Digit Specification (45 CFR 162.406):** Defines the 10-digit Luhn check-digit calculation using the `80840` US health-industry prefix. [CMS NPI Standard](https://www.cms.gov/regulations-and-guidance/administrative-simplification/nationalprovidentstand)

## Clinical Guidelines and FDA Prescribing Information

- **Plaque Psoriasis Biologics and High-Impact Sites:** Joint AAD-NPF Guidelines of Care for the Management and Treatment of Psoriasis with Biologics (Menter et al., *J Am Acad Dermatol*, 2019). Establishes >=10% BSA as moderate-to-severe disease and notes that involvement of hands, feet, scalp, face, or genitals warrants systemic or biologic therapy even below 3% BSA. [PubMed 30772098](https://pubmed.ncbi.nlm.nih.gov/30772098/)
- **Methotrexate Reproductive Contraindication:** FDA Methotrexate Prescribing Information and AAD-NPF biologic guidelines address embryo-fetal toxicity and contraception/washout windows for patients and reproductive partners planning pregnancy. [DailyMed Methotrexate](https://dailymed.nlm.nih.gov/dailymed/search.cfm?labeltype=all&query=methotrexate)
- **Crohn Disease Biologic Positioning:** AGA Clinical Practice Guidelines on the Medical Management of Moderate to Severe Luminal and Perianal Fistulizing Crohn Disease (Feuerstein et al., *Gastroenterology*, 2021). [PubMed 34051985](https://pubmed.ncbi.nlm.nih.gov/34051985/)
- **Rheumatoid Arthritis Targeted Synthetic DMARDs:** 2021 American College of Rheumatology Guideline for the Treatment of Rheumatoid Arthritis (Fraenkel et al., *Arthritis Care Res*, 2021). [PubMed 34101376](https://pubmed.ncbi.nlm.nih.gov/34101376/)
- **Chronic Weight Management:** FDA Wegovy (semaglutide injection 2.4 mg) Prescribing Information. [FDA Label PDF](https://www.accessdata.fda.gov/drugsatfda_docs/label/2024/215256s011lbl.pdf)
- **CGRP Preventive Therapy in Migraine:** American Headache Society Consensus Statement Update on Integrating New Migraine Treatments into Clinical Practice (Charles et al., *Headache*, 2024). [PubMed 38465624](https://pubmed.ncbi.nlm.nih.gov/38465624/)

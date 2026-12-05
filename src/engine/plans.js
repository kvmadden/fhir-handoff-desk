// Settable fictional health plan profiles demonstrating configurable clinical vs administrative rules.
// No real payer, PBM, or employer names appear here.

export const PLAN_PROFILES = Object.freeze({
  'meridian-strict': {
    id: 'meridian-strict',
    name: 'Meridian Commercial PPO (Strict Dates)',
    payerId: 'PAYER-MERIDIAN-01',
    payerOrgName: 'Meridian Regional Health Plan (Fictional)',
    trialEvidenceMode: 'dates_required',
    ageVerificationMode: 'exact_dob_required',
    requirePrescriberSignature: true,
    requireSubscriberId: true,
    labRecencyDays: {
      '71426-1': 180,
      '5196-1': 180,
      '4548-4': 90,
      '98979-8': 90,
      '1988-5': 90,
      '39156-5': 60
    },
    summary: 'Requires start and stop dates on prior step-therapy trials, full date of birth, prescriber attestation, and 180-day TB and HBsAg safety labs.'
  },
  'pelican-flex': {
    id: 'pelican-flex',
    name: 'Pelican Choice Commercial (Duration Accepted)',
    payerId: 'PAYER-PELICAN-02',
    payerOrgName: 'Pelican Mutual Health Plan (Fictional)',
    trialEvidenceMode: 'duration_sufficient',
    ageVerificationMode: 'allow_approx_clearing_cutoff_by_2y',
    requirePrescriberSignature: true,
    requireSubscriberId: true,
    labRecencyDays: {
      '71426-1': 365,
      '5196-1': 365,
      '4548-4': 120,
      '98979-8': 120,
      '1988-5': 120,
      '39156-5': 90
    },
    summary: 'Accepts stated trial duration without exact calendar start dates, permits approximate age when clearing the threshold by at least 2 years, and allows 365-day TB and HBsAg labs.'
  },
  'harbor-tight': {
    id: 'harbor-tight',
    name: 'Harbor Exchange Silver (90-Day Lab Window)',
    payerId: 'PAYER-HARBOR-03',
    payerOrgName: 'Harbor Exchange Plan (Fictional)',
    trialEvidenceMode: 'dates_required',
    ageVerificationMode: 'exact_dob_required',
    requirePrescriberSignature: false,
    requireSubscriberId: true,
    labRecencyDays: {
      '71426-1': 90,
      '5196-1': 90,
      '4548-4': 60,
      '98979-8': 60,
      '1988-5': 60,
      '39156-5': 30
    },
    summary: 'Tight 90-day infectious safety lab recency window and exact trial dates, while waiving separate fax signature attestation on electronic orders.'
  }
});

export function getPlanProfile(planId = 'meridian-strict') {
  return PLAN_PROFILES[planId] || PLAN_PROFILES['meridian-strict'];
}

export function listPlanProfiles() {
  return Object.values(PLAN_PROFILES);
}

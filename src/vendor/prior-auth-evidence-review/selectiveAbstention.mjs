// Zero-dependency selective prediction, exact Clopper-Pearson safety calibration,
// multi-rater inter-annotator reliability, and Unicode code-point verbatim provenance verification.
// Designed for clinical prior-authorization review routing where uncertain cases abstain to human review.

const LANCZOS_COEFFS = [
  0.99999999999980993, 676.5203681218851, -1259.1392167224028,
  771.32342877765313, -176.61502916214059, 12.507343278686905,
  -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7,
]

const HALF_LOG_TWO_PI = 0.91893853320467274178

function logGamma(z) {
  if (z < 0.5) {
    return Math.log(Math.PI / Math.sin(Math.PI * z)) - logGamma(1 - z)
  }
  const shifted = z - 1
  let sum = LANCZOS_COEFFS[0]
  for (let i = 1; i < LANCZOS_COEFFS.length; i += 1) {
    sum += LANCZOS_COEFFS[i] / (shifted + i)
  }
  const t = shifted + 7.5
  return HALF_LOG_TWO_PI + (shifted + 0.5) * Math.log(t) - t + Math.log(sum)
}

function logBeta(a, b) {
  return logGamma(a) + logGamma(b) - logGamma(a + b)
}

function clampTiny(val) {
  const TINY = 1e-30
  return Math.abs(val) < TINY ? TINY : val
}

function betaContinuedFraction(x, a, b) {
  const MAX_ITER = 200
  const EPS = 1e-15
  const qab = a + b
  const qap = a + 1
  const qam = a - 1

  let c = 1
  let d = 1 / clampTiny(1 - (qab * x) / qap)
  let h = d

  for (let m = 1; m <= MAX_ITER; m += 1) {
    const m2 = 2 * m
    const evenNum = (m * (b - m) * x) / ((qam + m2) * (a + m2))
    d = 1 / clampTiny(1 + evenNum * d)
    c = clampTiny(1 + evenNum / c)
    h *= d * c

    const oddNum = -((a + m) * (qab + m) * x) / ((a + m2) * (qap + m2))
    d = 1 / clampTiny(1 + oddNum * d)
    c = clampTiny(1 + oddNum / c)
    const delta = d * c
    h *= delta

    if (Math.abs(delta - 1) <= EPS) {
      break
    }
  }
  return h
}

export function regularizedIncompleteBeta(x, a, b) {
  if (!Number.isFinite(x) || x < 0 || x > 1) {
    throw new RangeError("x must be a finite number in [0, 1]")
  }
  if (!Number.isFinite(a) || a <= 0 || !Number.isFinite(b) || b <= 0) {
    throw new RangeError(
      "Beta shape parameters a and b must be positive finite numbers",
    )
  }
  if (x === 0) return 0
  if (x === 1) return 1

  const logPrefactor = a * Math.log(x) + b * Math.log(1 - x) - logBeta(a, b)
  const prefactor = Math.exp(logPrefactor)
  const pivot = (a + 1) / (a + b + 2)

  if (x < pivot) {
    return (prefactor * betaContinuedFraction(x, a, b)) / a
  }
  return 1 - (prefactor * betaContinuedFraction(1 - x, b, a)) / b
}

function extractItemLoss(item) {
  if (!item || typeof item !== "object") {
    throw new TypeError("Each selective prediction item must be an object")
  }
  if (!Number.isFinite(item.confidence)) {
    throw new RangeError(
      "Each item must carry a finite numeric confidence score",
    )
  }
  if (item.loss !== undefined) {
    if (!Number.isFinite(item.loss) || item.loss < 0) {
      throw new RangeError("Item loss must be a non-negative finite number")
    }
    return Number(item.loss)
  }
  if (typeof item.correct === "boolean") {
    return item.correct ? 0 : 1
  }
  if (item.predicted !== undefined && item.gold !== undefined) {
    return item.predicted === item.gold ? 0 : 1
  }
  throw new TypeError(
    "Each item must specify boolean correct, numeric loss, or predicted and gold labels",
  )
}

// Computes the empirical Geifman and El-Yaniv (2017) selective risk-coverage curve.
// Tied confidence scores share their group conditional expected loss so the curve is
// invariant to input array permutations and equals constant risk r under uninformative scores.
export function computeRiskCoverageCurve(items) {
  if (!Array.isArray(items) || items.length === 0) {
    throw new RangeError(
      "computeRiskCoverageCurve requires a non-empty array of items",
    )
  }

  const parsed = items.map((item) => ({
    confidence: Number(item.confidence),
    loss: extractItemLoss(item),
  }))

  parsed.sort((a, b) => b.confidence - a.confidence)

  // Group tied confidence scores so tie order never distorts selective risk or AURC
  const n = parsed.length
  const expectedLosses = new Array(n)
  let start = 0
  while (start < n) {
    let end = start + 1
    let groupLossSum = parsed[start].loss
    while (end < n && parsed[end].confidence === parsed[start].confidence) {
      groupLossSum += parsed[end].loss
      end += 1
    }
    const groupMeanLoss = groupLossSum / (end - start)
    for (let idx = start; idx < end; idx += 1) {
      expectedLosses[idx] = groupMeanLoss
    }
    start = end
  }

  const curve = []
  let cumulativeLoss = 0
  for (let i = 0; i < n; i += 1) {
    const rank = i + 1
    cumulativeLoss += expectedLosses[i]
    curve.push({
      rank,
      acceptedCount: rank,
      coverage: rank / n,
      threshold: parsed[i].confidence,
      selectiveRisk: cumulativeLoss / rank,
      cumulativeLoss,
    })
  }
  return curve
}

function isRiskCoverageCurve(candidate) {
  return (
    Array.isArray(candidate) &&
    candidate.length > 0 &&
    typeof candidate[0] === "object" &&
    candidate[0] !== null &&
    Number.isFinite(candidate[0].coverage) &&
    Number.isFinite(candidate[0].selectiveRisk) &&
    candidate[0].confidence === undefined
  )
}

// Computes exact Area Under the Risk-Coverage Curve (AURC).
// Supports "step" (Geifman and El-Yaniv 2017 discrete empirical mean over k = 1..N)
// and "trapezoidal" (exact trapezoidal rule across coverage coordinates, optionally anchored at c = 0).
export function computeAURC(itemsOrCurve, options = {}) {
  const method = options.method ?? "step"
  if (method !== "step" && method !== "trapezoidal") {
    throw new RangeError("computeAURC method must be step or trapezoidal")
  }

  const curve = isRiskCoverageCurve(itemsOrCurve)
    ? itemsOrCurve
    : computeRiskCoverageCurve(itemsOrCurve)

  if (curve.length === 0) {
    throw new RangeError("Cannot compute AURC on an empty curve")
  }

  for (let i = 0; i < curve.length; i += 1) {
    const pt = curve[i]
    if (!Number.isFinite(pt.coverage) || pt.coverage < 0 || pt.coverage > 1) {
      throw new RangeError("Curve coverage values must lie in [0, 1]")
    }
    if (!Number.isFinite(pt.selectiveRisk) || pt.selectiveRisk < 0) {
      throw new RangeError(
        "Curve selectiveRisk values must be non-negative finite numbers",
      )
    }
    if (i > 0 && pt.coverage < curve[i - 1].coverage) {
      throw new RangeError(
        "Curve points must be ordered by non-decreasing coverage",
      )
    }
  }

  if (method === "step") {
    let sum = 0
    for (const pt of curve) {
      sum += pt.selectiveRisk
    }
    return sum / curve.length
  }

  const anchorZero = Boolean(options.anchorZero)
  let area = anchorZero ? curve[0].coverage * curve[0].selectiveRisk : 0
  for (let i = 0; i < curve.length - 1; i += 1) {
    const width = curve[i + 1].coverage - curve[i].coverage
    area += 0.5 * (curve[i].selectiveRisk + curve[i + 1].selectiveRisk) * width
  }
  return area
}

export function summarizeSelectivePrediction(items) {
  const curve = computeRiskCoverageCurve(items)
  const n = items.length
  const losses = items.map(extractItemLoss).sort((a, b) => a - b)
  let cumOracle = 0
  let oracleRiskSum = 0
  for (let i = 0; i < n; i += 1) {
    cumOracle += losses[i]
    oracleRiskSum += cumOracle / (i + 1)
  }
  const aurcStep = computeAURC(curve, { method: "step" })
  const aurcTrapezoidal = computeAURC(curve, {
    method: "trapezoidal",
    anchorZero: true,
  })
  const oracleAurc = oracleRiskSum / n
  return {
    n,
    fullCoverageRisk: curve[curve.length - 1].selectiveRisk,
    aurcStep,
    aurcTrapezoidal,
    oracleAurc,
    excessAurc: Math.max(0, aurcStep - oracleAurc),
    curve,
  }
}

// Exact one-sided (1 - delta) Clopper-Pearson upper confidence bound on a binomial error rate
// when k failures are observed across n independent trials.
export function clopperPearsonUpperBound(failures, trials, delta = 0.05) {
  if (!Number.isInteger(trials) || trials < 0) {
    throw new RangeError("trials must be a non-negative integer")
  }
  if (!Number.isInteger(failures) || failures < 0 || failures > trials) {
    throw new RangeError(
      "failures must be an integer satisfying 0 <= failures <= trials",
    )
  }
  if (!Number.isFinite(delta) || delta <= 0 || delta >= 1) {
    throw new RangeError("delta must be a finite significance level in (0, 1)")
  }

  if (trials === 0 || failures === trials) {
    return 1
  }
  if (failures === 0) {
    return 1 - Math.pow(delta, 1 / trials)
  }

  // Solve regularizedIncompleteBeta(p, failures + 1, trials - failures) = 1 - delta
  const target = 1 - delta
  const a = failures + 1
  const b = trials - failures
  let lo = 0
  let hi = 1
  for (let iter = 0; iter < 64; iter += 1) {
    const mid = 0.5 * (lo + hi)
    if (regularizedIncompleteBeta(mid, a, b) < target) {
      lo = mid
    } else {
      hi = mid
    }
  }
  return Math.min(1, hi + 8 * Number.EPSILON)
}

function isFalseApprovalItem(item, errorType) {
  if (!item || typeof item !== "object") {
    throw new TypeError("Each calibration item must be an object")
  }
  if (!Number.isFinite(item.confidence)) {
    throw new RangeError(
      "Each calibration item must carry a finite numeric confidence score",
    )
  }
  if (typeof item.falseApproval === "boolean") {
    return item.falseApproval
  }
  if (item.predicted !== undefined && item.gold !== undefined) {
    if (errorType === "any_error") {
      return item.predicted !== item.gold
    }
    return item.predicted === "evidence_found" && item.gold !== "evidence_found"
  }
  if (typeof item.correct === "boolean") {
    return !item.correct
  }
  throw new TypeError(
    "Each calibration item must specify boolean falseApproval, boolean correct, or predicted and gold statuses",
  )
}

// Solves the minimum confidence or margin threshold tau* maximizing auto-decision coverage
// subject to the exact one-sided (1 - delta) Clopper-Pearson upper bound staying <= alpha.
// Fails closed (abstainAll: true, threshold: Infinity, coverage: 0) when no threshold certifies <= alpha.
export function calibrateAbstentionThreshold(items, options = {}) {
  if (!Array.isArray(items) || items.length === 0) {
    throw new RangeError(
      "calibrateAbstentionThreshold requires a non-empty array of calibration items",
    )
  }
  const alpha = options.alpha ?? 0.05
  const delta = options.delta ?? 0.05
  const riskBasis = options.riskBasis ?? "selective"
  const errorType = options.errorType ?? "false_approval"

  if (!Number.isFinite(alpha) || alpha <= 0 || alpha >= 1) {
    throw new RangeError("alpha must be a finite target error bound in (0, 1)")
  }
  if (!Number.isFinite(delta) || delta <= 0 || delta >= 1) {
    throw new RangeError("delta must be a finite failure probability in (0, 1)")
  }
  if (riskBasis !== "selective" && riskBasis !== "overall") {
    throw new RangeError("riskBasis must be selective or overall")
  }

  const parsed = items.map((item) => ({
    confidence: Number(item.confidence),
    falseApproval: isFalseApprovalItem(item, errorType),
  }))

  parsed.sort((a, b) => b.confidence - a.confidence)
  const totalCount = parsed.length
  const uniqueThresholds = []

  let idx = 0
  let acceptedCount = 0
  let falseApprovals = 0

  while (idx < totalCount) {
    const tau = parsed[idx].confidence
    while (idx < totalCount && parsed[idx].confidence === tau) {
      acceptedCount += 1
      if (parsed[idx].falseApproval) falseApprovals += 1
      idx += 1
    }
    const trials = riskBasis === "selective" ? acceptedCount : totalCount
    const upperBound = clopperPearsonUpperBound(falseApprovals, trials, delta)
    uniqueThresholds.push({
      threshold: tau,
      acceptedCount,
      totalCount,
      coverage: acceptedCount / totalCount,
      falseApprovals,
      empiricalRisk: falseApprovals / trials,
      upperBound,
      certified: upperBound <= alpha,
    })
  }

  const effectiveDelta = options.bonferroni
    ? delta / uniqueThresholds.length
    : delta
  if (options.bonferroni) {
    for (const row of uniqueThresholds) {
      const trials = riskBasis === "selective" ? row.acceptedCount : totalCount
      row.upperBound = clopperPearsonUpperBound(
        row.falseApprovals,
        trials,
        effectiveDelta,
      )
      row.certified = row.upperBound <= alpha
    }
  }

  // Pick the lowest confidence threshold (largest coverage) where the exact bound is certified <= alpha.
  // Under selective Guaranteed Risk (SGR) / monotone step-down from the highest coverage downward,
  // uniqueThresholds is ordered from highest threshold (lowest coverage) to lowest threshold (highest coverage).
  let chosen = null
  for (let i = uniqueThresholds.length - 1; i >= 0; i -= 1) {
    if (uniqueThresholds[i].certified) {
      chosen = uniqueThresholds[i]
      break
    }
  }

  if (!chosen) {
    return {
      feasible: false,
      abstainAll: true,
      threshold: Number.POSITIVE_INFINITY,
      coverage: 0,
      acceptedCount: 0,
      totalCount,
      falseApprovals: 0,
      empiricalRisk: 0,
      upperBound:
        riskBasis === "overall"
          ? clopperPearsonUpperBound(0, totalCount, effectiveDelta)
          : 1,
      alpha,
      delta,
      effectiveDelta,
      riskBasis,
      candidates: uniqueThresholds,
    }
  }

  return {
    feasible: true,
    abstainAll: false,
    threshold: chosen.threshold,
    coverage: chosen.coverage,
    acceptedCount: chosen.acceptedCount,
    totalCount,
    falseApprovals: chosen.falseApprovals,
    empiricalRisk: chosen.empiricalRisk,
    upperBound: chosen.upperBound,
    alpha,
    delta,
    effectiveDelta,
    riskBasis,
    candidates: uniqueThresholds,
  }
}

function buildFleissCountMatrix(input) {
  if (
    input &&
    typeof input === "object" &&
    !Array.isArray(input) &&
    Array.isArray(input.counts)
  ) {
    const matrix = input.counts
    if (matrix.length === 0) {
      throw new RangeError(
        "Fleiss count matrix must contain at least one item row",
      )
    }
    const numCategories = matrix[0].length
    if (numCategories === 0) {
      throw new RangeError(
        "Fleiss count matrix must contain at least one category column",
      )
    }
    let ratersPerItem = null
    for (const row of matrix) {
      if (!Array.isArray(row) || row.length !== numCategories) {
        throw new RangeError(
          "Every row in Fleiss count matrix must have identical category length",
        )
      }
      let rowSum = 0
      for (const val of row) {
        if (!Number.isInteger(val) || val < 0) {
          throw new RangeError(
            "Category counts in Fleiss count matrix must be non-negative integers",
          )
        }
        rowSum += val
      }
      if (ratersPerItem === null) {
        ratersPerItem = rowSum
      } else if (rowSum !== ratersPerItem) {
        throw new RangeError(
          "Fleiss kappa requires an identical number of raters on every item",
        )
      }
    }
    if (ratersPerItem === null || ratersPerItem < 2) {
      throw new RangeError("Fleiss kappa requires at least 2 raters per item")
    }
    return {
      counts: matrix,
      numItems: matrix.length,
      numCategories,
      ratersPerItem,
    }
  }

  if (!Array.isArray(input) || input.length === 0) {
    throw new RangeError(
      "fleissKappa requires a non-empty array of item rating arrays or { counts }",
    )
  }

  const ratersPerItem = Array.isArray(input[0]) ? input[0].length : 0
  if (ratersPerItem < 2) {
    throw new RangeError("Fleiss kappa requires at least 2 raters per item")
  }

  const categoryIndex = new Map()
  for (const row of input) {
    if (!Array.isArray(row) || row.length !== ratersPerItem) {
      throw new RangeError(
        "Every item in fleissKappa must carry the exact same number of rater assignments",
      )
    }
    for (const label of row) {
      if (
        label === null ||
        label === undefined ||
        (typeof label === "number" && Number.isNaN(label))
      ) {
        throw new RangeError(
          "fleissKappa does not allow missing ratings, use krippendorffAlphaNominal for incomplete panels",
        )
      }
      const key = `${typeof label}:${String(label)}`
      if (!categoryIndex.has(key)) {
        categoryIndex.set(key, categoryIndex.size)
      }
    }
  }

  const numCategories = categoryIndex.size
  const counts = input.map((row) => {
    const tally = new Array(numCategories).fill(0)
    for (const label of row) {
      const key = `${typeof label}:${String(label)}`
      tally[categoryIndex.get(key)] += 1
    }
    return tally
  })

  return { counts, numItems: counts.length, numCategories, ratersPerItem }
}

// Computes exact Fleiss (1971) multi-rater kappa for nominal categories.
export function fleissKappa(input) {
  const { counts, numItems, numCategories, ratersPerItem } =
    buildFleissCountMatrix(input)
  const totalAssignments = numItems * ratersPerItem
  const categoryTotals = new Array(numCategories).fill(0)

  let sumItemAgreement = 0
  const denomPairs = ratersPerItem * (ratersPerItem - 1)

  for (let i = 0; i < numItems; i += 1) {
    let sumSquares = 0
    for (let j = 0; j < numCategories; j += 1) {
      const nij = counts[i][j]
      categoryTotals[j] += nij
      sumSquares += nij * nij
    }
    sumItemAgreement += (sumSquares - ratersPerItem) / denomPairs
  }

  const observedAgreement = sumItemAgreement / numItems
  let expectedAgreement = 0
  for (let j = 0; j < numCategories; j += 1) {
    const pj = categoryTotals[j] / totalAssignments
    expectedAgreement += pj * pj
  }

  if (Math.abs(1 - expectedAgreement) <= 1e-15) {
    return 1
  }
  return (observedAgreement - expectedAgreement) / (1 - expectedAgreement)
}

function normalizeKrippendorffUnits(input) {
  if (
    input &&
    typeof input === "object" &&
    !Array.isArray(input) &&
    Array.isArray(input.observers)
  ) {
    const observers = input.observers
    if (observers.length < 2) {
      throw new RangeError("Krippendorff alpha requires at least 2 observers")
    }
    const numUnits = Array.isArray(observers[0]) ? observers[0].length : 0
    if (numUnits === 0) {
      throw new RangeError("Observer matrix must contain at least one unit")
    }
    for (const obs of observers) {
      if (!Array.isArray(obs) || obs.length !== numUnits) {
        throw new RangeError("Every observer row must have equal unit length")
      }
    }
    const units = []
    for (let u = 0; u < numUnits; u += 1) {
      units.push(observers.map((obs) => obs[u]))
    }
    return units
  }

  if (!Array.isArray(input) || input.length === 0) {
    throw new RangeError(
      "krippendorffAlphaNominal requires a non-empty array of unit rating arrays or { observers }",
    )
  }
  for (const unit of input) {
    if (!Array.isArray(unit)) {
      throw new TypeError(
        "Each unit entry in krippendorffAlphaNominal must be an array of ratings",
      )
    }
  }
  return input
}

// Computes exact Krippendorff (2011) nominal alpha-reliability across arbitrary rater counts
// and missing values (null or undefined), excluding unpairable lone-rater units (m_u < 2).
export function krippendorffAlphaNominal(input) {
  const rawUnits = normalizeKrippendorffUnits(input)

  const pairableUnits = []
  const marginalCounts = new Map()
  let totalPairableValues = 0

  for (const unit of rawUnits) {
    const valid = unit.filter(
      (v) =>
        v !== null &&
        v !== undefined &&
        !(typeof v === "number" && Number.isNaN(v)),
    )
    if (valid.length < 2) {
      continue
    }
    const unitMap = new Map()
    for (const v of valid) {
      const key = `${typeof v}:${String(v)}`
      unitMap.set(key, (unitMap.get(key) ?? 0) + 1)
    }
    pairableUnits.push({ m: valid.length, counts: unitMap })
    totalPairableValues += valid.length
    for (const [key, count] of unitMap.entries()) {
      marginalCounts.set(key, (marginalCounts.get(key) ?? 0) + count)
    }
  }

  if (pairableUnits.length === 0 || totalPairableValues < 2) {
    throw new RangeError(
      "krippendorffAlphaNominal requires at least one unit with 2 or more valid ratings",
    )
  }

  let offDiagonalCoincidences = 0
  for (const unit of pairableUnits) {
    let sumSq = 0
    for (const c of unit.counts.values()) {
      sumSq += c * c
    }
    offDiagonalCoincidences += (unit.m * unit.m - sumSq) / (unit.m - 1)
  }

  let sumMarginalSq = 0
  for (const nc of marginalCounts.values()) {
    sumMarginalSq += nc * nc
  }

  const expectedDenom =
    totalPairableValues * totalPairableValues - sumMarginalSq
  if (expectedDenom === 0) {
    return offDiagonalCoincidences === 0 ? 1 : 0
  }

  return (
    1 - ((totalPairableValues - 1) * offDiagonalCoincidences) / expectedDenom
  )
}

const DOSE_IGNORE_PREFIX = new Set([
  "dose",
  "dosing",
  "strength",
  "sig",
  "requested",
  "request",
  "start",
  "started",
  "continue",
  "continuing",
  "take",
  "taking",
  "agent",
  "drug",
  "medication",
  "therapy",
  "prior",
  "current",
  "daily",
  "weekly",
  "biweekly",
  "oral",
  "po",
  "sc",
  "sq",
  "subq",
  "iv",
  "im",
  "page",
  "line",
  "at",
  "of",
  "to",
  "on",
  "for",
  "with",
  "and",
  "or",
  "is",
  "was",
  "aprox",
  "approx",
])

function canonicalizeDoseUnit(rawUnit, numericValue) {
  const cleaned = rawUnit.toLowerCase().replace(/\s+/g, "")
  if (
    cleaned === "mcg" ||
    cleaned === "ug" ||
    cleaned === "µg" ||
    cleaned === "μg"
  ) {
    return {
      dimension: "mass_mg",
      canonicalValue: numericValue / 1000,
      display: `${numericValue} mcg`,
    }
  }
  if (cleaned === "mg") {
    return {
      dimension: "mass_mg",
      canonicalValue: numericValue,
      display: `${numericValue} mg`,
    }
  }
  if (cleaned === "g" || cleaned === "gm") {
    return {
      dimension: "mass_mg",
      canonicalValue: numericValue * 1000,
      display: `${numericValue} g`,
    }
  }
  if (cleaned === "ml") {
    return {
      dimension: "volume_ml",
      canonicalValue: numericValue,
      display: `${numericValue} mL`,
    }
  }
  if (cleaned === "units" || cleaned === "unit" || cleaned === "u") {
    return {
      dimension: "units",
      canonicalValue: numericValue,
      display: `${numericValue} units`,
    }
  }
  if (cleaned === "iu") {
    return {
      dimension: "iu",
      canonicalValue: numericValue,
      display: `${numericValue} IU`,
    }
  }
  if (cleaned === "mg/ml") {
    return {
      dimension: "conc_mg_ml",
      canonicalValue: numericValue,
      display: `${numericValue} mg/mL`,
    }
  }
  return {
    dimension: cleaned,
    canonicalValue: numericValue,
    display: `${numericValue} ${rawUnit}`,
  }
}

export function extractNumericDoses(text) {
  if (typeof text !== "string" || text.length === 0) return []
  const results = []
  // Match optional preceding clinical drug token + numeric value + clinical dose unit
  const dosePattern =
    /(?:([A-Za-z][A-Za-z0-9-]{2,24})\s*(?:[:|-]\s*|\s+))?(\d+(?:\.\d+)?)\s*(mg\/mL|mcg|ug|µg|μg|mg|gm|g|mL|ml|units?|IU)\b/gi

  for (const match of text.matchAll(dosePattern)) {
    const candidateDrug = match[1] ? match[1].toLowerCase() : null
    const drug =
      candidateDrug && !DOSE_IGNORE_PREFIX.has(candidateDrug)
        ? candidateDrug
        : "unspecified"
    const value = Number(match[2])
    if (!Number.isFinite(value) || value <= 0) continue
    const norm = canonicalizeDoseUnit(match[3], value)
    results.push({
      drug,
      rawValue: value,
      rawUnit: match[3],
      dimension: norm.dimension,
      canonicalValue: norm.canonicalValue,
      display: norm.display,
    })
  }
  return results
}

function normalizeOcrWhitespace(str) {
  return str.replace(/[\s\u00A0]+/g, " ").trim()
}

function hasDisallowedControlChars(str) {
  return /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(str)
}

function parseVerifierArgs(arg1, arg2, arg3, arg4, arg5) {
  if (arg1 && typeof arg1 === "object" && !Array.isArray(arg1)) {
    return {
      pageText: arg1.pageText ?? arg1.text,
      start: arg1.start,
      end: arg1.end,
      quote: arg1.quote ?? arg1.claimedText ?? arg1.span?.text,
      pageNumber: arg1.pageNumber ?? 1,
      peerSpans: arg1.peerSpans ?? [],
      allowWhitespaceNormalization: arg1.allowWhitespaceNormalization ?? true,
    }
  }
  if (typeof arg1 === "string" && arg2 && typeof arg2 === "object") {
    const opts = arg3 && typeof arg3 === "object" ? arg3 : {}
    return {
      pageText: arg1,
      start: arg2.start,
      end: arg2.end,
      quote: arg2.quote ?? arg2.text,
      pageNumber: arg2.pageNumber ?? opts.pageNumber ?? 1,
      peerSpans: opts.peerSpans ?? [],
      allowWhitespaceNormalization: opts.allowWhitespaceNormalization ?? true,
    }
  }
  const opts = arg5 && typeof arg5 === "object" ? arg5 : {}
  return {
    pageText: arg1,
    quote: arg2,
    start: arg3,
    end: arg4,
    pageNumber: opts.pageNumber ?? 1,
    peerSpans: opts.peerSpans ?? [],
    allowWhitespaceNormalization: opts.allowWhitespaceNormalization ?? true,
  }
}

// Validates Unicode code-point offsets [start, end) against pageText, recording explicit
// audit flags when OCR whitespace normalization is required and detecting cross-page
// numeric dose contradictions across cited peer spans.
export function verifyVerbatimSpan(arg1, arg2, arg3, arg4, arg5) {
  const {
    pageText,
    start,
    end,
    quote,
    pageNumber,
    peerSpans,
    allowWhitespaceNormalization,
  } = parseVerifierArgs(arg1, arg2, arg3, arg4, arg5)

  if (typeof pageText !== "string" || typeof quote !== "string") {
    return {
      valid: false,
      exactMatch: false,
      whitespaceNormalized: false,
      hasDoseContradiction: false,
      needsReview: true,
      reason: "non_string_input",
      extractedText: null,
      codePointLength: 0,
      auditFlags: ["non_string_input"],
      contradictions: [],
    }
  }

  if (
    !Number.isInteger(start) ||
    !Number.isInteger(end) ||
    start < 0 ||
    end <= start
  ) {
    return {
      valid: false,
      exactMatch: false,
      whitespaceNormalized: false,
      hasDoseContradiction: false,
      needsReview: true,
      reason: "invalid_code_point_offsets",
      extractedText: null,
      codePointLength: 0,
      auditFlags: ["invalid_code_point_offsets"],
      contradictions: [],
    }
  }

  const codePoints = Array.from(pageText)
  if (end > codePoints.length) {
    return {
      valid: false,
      exactMatch: false,
      whitespaceNormalized: false,
      hasDoseContradiction: false,
      needsReview: true,
      reason: "offset_out_of_bounds",
      extractedText: null,
      codePointLength: codePoints.length,
      auditFlags: ["offset_out_of_bounds"],
      contradictions: [],
    }
  }

  if (hasDisallowedControlChars(quote) || !/[A-Za-z0-9]/.test(quote)) {
    return {
      valid: false,
      exactMatch: false,
      whitespaceNormalized: false,
      hasDoseContradiction: false,
      needsReview: true,
      reason: "empty_or_non_alphanumeric_quote",
      extractedText: null,
      codePointLength: end - start,
      auditFlags: ["empty_or_non_alphanumeric_quote"],
      contradictions: [],
    }
  }

  const extractedText = codePoints.slice(start, end).join("")
  const exactMatch = extractedText === quote
  const normalizedEqual =
    !exactMatch &&
    allowWhitespaceNormalization &&
    normalizeOcrWhitespace(extractedText) === normalizeOcrWhitespace(quote)

  const auditFlags = []
  if (!exactMatch && !normalizedEqual) {
    return {
      valid: false,
      exactMatch: false,
      whitespaceNormalized: false,
      hasDoseContradiction: false,
      needsReview: true,
      reason: "span_mismatch",
      extractedText,
      codePointLength: end - start,
      auditFlags: ["span_mismatch"],
      contradictions: [],
    }
  }

  if (normalizedEqual) {
    auditFlags.push("whitespace_normalized")
  }

  const primaryDoses = extractNumericDoses(extractedText)
  const contradictions = []

  if (Array.isArray(peerSpans) && peerSpans.length > 0) {
    for (const peer of peerSpans) {
      if (!peer || typeof peer !== "object") continue
      const peerPage = peer.pageNumber ?? 2
      let peerExtracted = peer.quote ?? peer.text ?? null

      if (
        typeof peer.pageText === "string" &&
        Number.isInteger(peer.start) &&
        Number.isInteger(peer.end)
      ) {
        const peerCodePoints = Array.from(peer.pageText)
        if (
          peer.start < 0 ||
          peer.end <= peer.start ||
          peer.end > peerCodePoints.length
        ) {
          if (!auditFlags.includes("invalid_peer_span"))
            auditFlags.push("invalid_peer_span")
          continue
        }
        const slicedPeer = peerCodePoints.slice(peer.start, peer.end).join("")
        if (
          peerExtracted !== null &&
          slicedPeer !== peerExtracted &&
          normalizeOcrWhitespace(slicedPeer) !==
            normalizeOcrWhitespace(peerExtracted)
        ) {
          if (!auditFlags.includes("invalid_peer_span"))
            auditFlags.push("invalid_peer_span")
          continue
        }
        peerExtracted = slicedPeer
      }

      if (typeof peerExtracted !== "string" || peerExtracted.length === 0)
        continue

      const peerDoses = extractNumericDoses(peerExtracted)
      for (const d1 of primaryDoses) {
        for (const d2 of peerDoses) {
          const sameMedicationContext =
            d1.drug === d2.drug ||
            d1.drug === "unspecified" ||
            d2.drug === "unspecified"
          const comparableDimension = d1.dimension === d2.dimension
          if (
            sameMedicationContext &&
            comparableDimension &&
            Math.abs(d1.canonicalValue - d2.canonicalValue) > 1e-9
          ) {
            contradictions.push({
              drug: d1.drug !== "unspecified" ? d1.drug : d2.drug,
              primaryPage: pageNumber,
              primaryDose: d1.display,
              peerPage,
              peerDose: d2.display,
            })
          }
        }
      }
    }
  }

  const hasDoseContradiction = contradictions.length > 0
  if (
    hasDoseContradiction &&
    !auditFlags.includes("conflicting_numeric_dose")
  ) {
    auditFlags.push("conflicting_numeric_dose")
  }

  const needsReview =
    normalizedEqual ||
    hasDoseContradiction ||
    auditFlags.includes("invalid_peer_span")

  const reason = hasDoseContradiction
    ? "Conflicting numeric dose detected across cited spans"
    : normalizedEqual
      ? "Verified via OCR whitespace normalization"
      : "Exact Unicode code-point span verified"

  return {
    valid: true,
    exactMatch,
    whitespaceNormalized: normalizedEqual,
    hasDoseContradiction,
    needsReview,
    reason,
    extractedText,
    codePointLength: end - start,
    auditFlags,
    contradictions,
  }
}

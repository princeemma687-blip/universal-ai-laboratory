// Universal AI Laboratory — Teacher/Author Studio logic (pure, no DOM).
// Blueprint Section: Teacher/Author Studio. Every function here is a pure
// data transform so it can be unit-tested in Node and wired into any UI.
//
// Honest limits (also stated in README):
// - scoreReflection is deterministic keyword scoring, NOT AI grading and
//   NOT a judgement of understanding; it rewards mentioning technique
//   points and is labelled as keyword-based wherever it is shown.
// - Assignment codes are base64url JSON with a non-cryptographic checksum.
//   The checksum catches accidental edits/corruption; it does not
//   authenticate the teacher, and a teacherTrueConcentration inside a code
//   is readable by anyone who decodes it. Treat codes as classroom
//   handouts, not secrets (omit teacherTrueConcentration to use the
//   generated practice value instead).

import { SUBSTANCES, INDICATORS, classifyPair } from './engine.js';

// ---------------------------------------------------------------------------
// The 8 blueprint rubric dimensions
// ---------------------------------------------------------------------------
export const RUBRIC_DIMENSIONS = [
  { id: 'preparation', label: 'Preparation', description: 'Correct indicator and bench preparation choices before titrating.' },
  { id: 'procedure', label: 'Procedure', description: 'Following the ordered practical procedure without recorded errors.' },
  { id: 'interaction', label: 'Interaction', description: 'Hands-on bench technique: swirling, endpoint control, avoiding overshoot.' },
  { id: 'measurement', label: 'Measurement', description: 'Titre accuracy, concordance and averaging of repeated titres.' },
  { id: 'reasoning', label: 'Reasoning', description: 'Stoichiometric calculation with the correct ratio and units.' },
  { id: 'safety', label: 'Safety', description: 'Safe, correct handling decisions (virtual-lab safety and error avoidance).' },
  { id: 'result', label: 'Result', description: 'Accuracy of the final determined concentration against the true value.' },
  { id: 'reflection', label: 'Reflection', description: 'Written reflection on mistakes and what to change next time.' },
];

export const RUBRIC_DIMENSION_IDS = RUBRIC_DIMENSIONS.map((d) => d.id);
const DIMENSION_LABEL = Object.fromEntries(RUBRIC_DIMENSIONS.map((d) => [d.id, d.label]));

// Equal weights are the neutral default a teacher can adjust.
export function defaultRubricWeights() {
  return Object.fromEntries(RUBRIC_DIMENSION_IDS.map((id) => [id, 1 / RUBRIC_DIMENSION_IDS.length]));
}

const WEIGHT_SUM_TOLERANCE = 0.001;

// validateRubricWeights(weights, { autoNormalize })
// - every blueprint dimension must be present with a finite weight in 0..1
// - unknown dimension ids are rejected
// - the weights must sum to 1 within 0.001, unless autoNormalize is true,
//   in which case they are scaled to sum to 1 (a note records that this
//   happened; a zero/negative total can never be normalized)
export function validateRubricWeights(weights, { autoNormalize = false } = {}) {
  const errors = [];
  const notes = [];
  if (!weights || typeof weights !== 'object' || Array.isArray(weights)) {
    return { ok: false, errors: ['Rubric weights must be an object keyed by dimension id.'], normalized: null, notes };
  }
  for (const key of Object.keys(weights)) {
    if (!RUBRIC_DIMENSION_IDS.includes(key)) errors.push(`Unknown rubric dimension "${key}".`);
  }
  let sum = 0;
  for (const id of RUBRIC_DIMENSION_IDS) {
    if (!(id in weights)) { errors.push(`Missing weight for dimension "${id}".`); continue; }
    const w = Number(weights[id]);
    if (!Number.isFinite(w)) { errors.push(`Weight for "${id}" must be a number.`); continue; }
    if (w < 0) { errors.push(`Weight for "${id}" must not be negative (got ${w}).`); continue; }
    if (w > 1) { errors.push(`Weight for "${id}" must be between 0 and 1 (got ${w}).`); continue; }
    sum += w;
  }
  if (errors.length) return { ok: false, errors, normalized: null, notes };

  if (Math.abs(sum - 1) <= WEIGHT_SUM_TOLERANCE) {
    // Within tolerance: use as-is but scale the tiny drift away so the
    // normalized weights sum to exactly 1 for downstream maths.
    const normalized = Object.fromEntries(RUBRIC_DIMENSION_IDS.map((id) => [id, Number(weights[id]) / sum]));
    return { ok: true, errors: [], normalized, notes };
  }
  if (autoNormalize) {
    if (sum <= 0) return { ok: false, errors: ['Rubric weights sum to zero and cannot be normalized.'], normalized: null, notes };
    const normalized = Object.fromEntries(RUBRIC_DIMENSION_IDS.map((id) => [id, Number(weights[id]) / sum]));
    notes.push(`Weights summed to ${sum.toFixed(4)} and were auto-normalized to sum to 1.`);
    return { ok: true, errors: [], normalized, notes };
  }
  return {
    ok: false,
    errors: [`Rubric weights must sum to 1 (got ${sum.toFixed(4)}); adjust them or enable auto-normalize.`],
    normalized: null, notes,
  };
}

// applyRubricWeights(dimensionScores, weights)
// dimensionScores: { dimensionId: 0..1 | null } — a null/missing score is
// EXCLUDED and the remaining weights are re-normalized proportionally, so
// e.g. a session without a reflection is not silently scored 0 for it.
// A sum mismatch in `weights` is auto-normalized (noted); structural
// problems (negative/missing/unknown weights) return ok:false.
export function applyRubricWeights(dimensionScores, weights) {
  const validation = validateRubricWeights(weights, { autoNormalize: true });
  if (!validation.ok) {
    return { ok: false, errors: validation.errors, totalPercent: null, total01: null, breakdown: [], excluded: [], notes: validation.notes };
  }
  const notes = [...validation.notes];
  const breakdown = [];
  const excluded = [];
  let includedWeight = 0;
  for (const id of RUBRIC_DIMENSION_IDS) {
    const raw = dimensionScores?.[id];
    if (raw == null || !Number.isFinite(Number(raw))) { excluded.push(id); continue; }
    includedWeight += validation.normalized[id];
  }
  if (includedWeight <= 0) {
    return { ok: false, errors: ['No dimension scores were supplied, so no weighted total can be computed.'], totalPercent: null, total01: null, breakdown: [], excluded, notes };
  }
  let total01 = 0;
  for (const id of RUBRIC_DIMENSION_IDS) {
    const weight = validation.normalized[id];
    const raw = dimensionScores?.[id];
    if (raw == null || !Number.isFinite(Number(raw))) {
      breakdown.push({ id, label: DIMENSION_LABEL[id], score: null, weight, effectiveWeight: 0, weighted: null, contributionPercent: null, excluded: true });
      continue;
    }
    const score = Math.max(0, Math.min(1, Number(raw)));
    const effectiveWeight = weight / includedWeight;
    const weighted = score * effectiveWeight;
    total01 += weighted;
    breakdown.push({
      id, label: DIMENSION_LABEL[id], score, weight, effectiveWeight,
      weighted, contributionPercent: Number((weighted * 100).toFixed(2)), excluded: false,
    });
  }
  if (excluded.length) {
    notes.push(`Excluded dimension(s) with no score: ${excluded.join(', ')}. Remaining weights were re-normalized proportionally.`);
  }
  return {
    ok: true, errors: [], total01: Number(total01.toFixed(6)),
    totalPercent: Number((total01 * 100).toFixed(2)),
    breakdown, excluded, notes,
  };
}

// ---------------------------------------------------------------------------
// Mapping bench.results() (7 bench rubric rows) onto the 8 blueprint dims
// ---------------------------------------------------------------------------
// Bench rubric ids (src/bench.js results()): indicator, procedure, titre,
// concordance, technique, calculation, accuracy.
//
// Mapping (documented here and in README):
//   preparation <- indicator            (choosing the right indicator is
//                                        the key preparation decision)
//   procedure   <- procedure            (direct)
//   interaction <- technique            (swirl continuity, overshoot,
//                                        reading precision = hands-on
//                                        interaction with the bench)
//   measurement <- mean(titre, concordance)
//   reasoning   <- calculation          (stoichiometry + units)
//   safety      <- derived from recorded mistakes: 1 - 0.2 per mistake,
//                  floored at 0; falls back to the procedure score when
//                  no mistake list is present. Virtual-lab "safety" is
//                  error-avoidance (funnel/bubble/rinse/indicator
//                  handling), which the bench already records.
//   result      <- accuracy             (final value vs true value)
//   reflection  <- reflectionScore argument (from scoreReflection);
//                  default null -> excluded with a note, never faked.
export const BENCH_TO_BLUEPRINT_MAPPING = [
  { blueprint: 'preparation', bench: ['indicator'], rule: 'direct' },
  { blueprint: 'procedure', bench: ['procedure'], rule: 'direct' },
  { blueprint: 'interaction', bench: ['technique'], rule: 'direct' },
  { blueprint: 'measurement', bench: ['titre', 'concordance'], rule: 'mean of the two' },
  { blueprint: 'reasoning', bench: ['calculation'], rule: 'direct' },
  { blueprint: 'safety', bench: ['mistakes'], rule: '1 - 0.2 per recorded mistake (floor 0); procedure score if no mistake list' },
  { blueprint: 'result', bench: ['accuracy'], rule: 'direct' },
  { blueprint: 'reflection', bench: [], rule: 'scoreReflection(text); excluded when no reflection was written' },
];

function benchScore01(rowsById, id) {
  const row = rowsById[id];
  if (!row || !Number.isFinite(Number(row.score))) return null;
  const max = Number.isFinite(Number(row.max)) && Number(row.max) > 0 ? Number(row.max) : 1;
  return Math.max(0, Math.min(1, Number(row.score) / max));
}

export function mapBenchRubricToDimensions(benchResults, { reflectionScore = null } = {}) {
  const notes = [];
  const rubricRows = Array.isArray(benchResults) ? benchResults : (benchResults?.rubric ?? []);
  const rowsById = Object.fromEntries(rubricRows.filter((r) => r?.id).map((r) => [r.id, r]));
  const mistakes = Array.isArray(benchResults?.mistakes) ? benchResults.mistakes : null;

  const dimensionScores = {};
  dimensionScores.preparation = benchScore01(rowsById, 'indicator');
  dimensionScores.procedure = benchScore01(rowsById, 'procedure');
  dimensionScores.interaction = benchScore01(rowsById, 'technique');

  const titre = benchScore01(rowsById, 'titre');
  const concordance = benchScore01(rowsById, 'concordance');
  const measurementParts = [titre, concordance].filter((v) => v != null);
  dimensionScores.measurement = measurementParts.length
    ? measurementParts.reduce((s, v) => s + v, 0) / measurementParts.length : null;
  if (measurementParts.length === 1) notes.push('Measurement used only one of titre/concordance because the other was missing.');

  dimensionScores.reasoning = benchScore01(rowsById, 'calculation');

  if (mistakes) {
    dimensionScores.safety = Math.max(0, 1 - mistakes.length * 0.2);
    notes.push(`Safety derived from ${mistakes.length} recorded mistake(s): 1 - 0.2 each.`);
  } else if (dimensionScores.procedure != null) {
    dimensionScores.safety = dimensionScores.procedure;
    notes.push('No mistake list was supplied, so safety fell back to the procedure score.');
  } else {
    dimensionScores.safety = null;
    notes.push('Safety could not be derived (no mistakes list and no procedure score).');
  }

  dimensionScores.result = benchScore01(rowsById, 'accuracy');

  if (reflectionScore == null || !Number.isFinite(Number(reflectionScore))) {
    dimensionScores.reflection = null;
    notes.push('Reflection excluded: no reflection score was supplied (the student has not written one, or it was not scored).');
  } else {
    dimensionScores.reflection = Math.max(0, Math.min(1, Number(reflectionScore)));
  }

  const excluded = RUBRIC_DIMENSION_IDS.filter((id) => dimensionScores[id] == null);
  return { dimensionScores, excluded, notes, mapping: BENCH_TO_BLUEPRINT_MAPPING };
}

// ---------------------------------------------------------------------------
// Assignments: createAssignment / parseAssignmentCode (base64url JSON)
// ---------------------------------------------------------------------------
function fnv1aChecksum(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(16).padStart(8, '0');
}

function encodeBase64Url(text) {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function decodeBase64Url(code) {
  const padded = String(code).replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(String(code).length / 4) * 4, '=');
  const binary = atob(padded);
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

function validatePlanFields(plan) {
  const errors = [];
  if (!plan || typeof plan !== 'object') return ['Assignment plan is missing.'];
  if (!SUBSTANCES[plan.analyte]) errors.push(`Unknown analyte substance: ${plan.analyte ?? '(missing)'}.`);
  if (!SUBSTANCES[plan.titrant]) errors.push(`Unknown titrant substance: ${plan.titrant ?? '(missing)'}.`);
  if (errors.length) return errors;

  const classification = classifyPair(plan.analyte, plan.titrant);
  if (!classification.supported) errors.push(classification.explanation);

  const unit = plan.concentrationUnit ?? 'mol/dm3';
  let concentration = Number(plan.titrantConcentration);
  if (unit === 'g/dm3') concentration /= SUBSTANCES[plan.titrant].molarMass;
  else if (!['mol/dm3', 'mol/L', 'M'].includes(unit)) errors.push(`Unsupported concentration unit "${unit}"; use mol/dm3 (or g/dm3).`);
  if (!Number.isFinite(concentration) || concentration < 0.01 || concentration > 2.0) {
    errors.push('Titrant concentration must be within 0.01-2.0 mol/dm3.');
  }
  const volume = Number(plan.analyteVolumeCm3);
  if (!Number.isFinite(volume) || volume < 5 || volume > 50) errors.push('Pipette (analyte) volume must be within 5-50 cm3.');

  const indicator = plan.indicator ?? (classification.family === 'permanganateRedox' ? 'none' : null);
  if (!indicator || !INDICATORS[indicator]) errors.push('Plan must name a known indicator (or "none" for KMnO4).');
  return errors;
}

export function createAssignment({ title, plan, rubricWeights, teacherTrueConcentration = null, dueNote = '' } = {}) {
  const errors = [];
  if (!String(title ?? '').trim()) errors.push('Assignment title is required.');
  errors.push(...validatePlanFields(plan));

  const weightsValidation = validateRubricWeights(rubricWeights ?? defaultRubricWeights(), { autoNormalize: true });
  if (!weightsValidation.ok) errors.push(...weightsValidation.errors);

  let truth = null;
  if (teacherTrueConcentration != null) {
    truth = Number(teacherTrueConcentration);
    if (!Number.isFinite(truth) || truth < 0.01 || truth > 2.0) {
      errors.push('Teacher true concentration must be within 0.01-2.0 mol/dm3.');
    }
  }
  if (errors.length) return { ok: false, errors, assignment: null, code: null };

  const payload = {
    kind: 'ual-assignment',
    version: 1,
    title: String(title).trim(),
    plan: {
      analyte: plan.analyte,
      titrant: plan.titrant,
      titrantConcentration: Number(plan.titrantConcentration),
      concentrationUnit: plan.concentrationUnit ?? 'mol/dm3',
      analyteVolumeCm3: Number(plan.analyteVolumeCm3),
      indicator: plan.indicator ?? (classifyPair(plan.analyte, plan.titrant).family === 'permanganateRedox' ? 'none' : null),
      aim: plan.aim ?? 'determineConcentration',
    },
    rubricWeights: weightsValidation.normalized,
    teacherTrueConcentration: truth,
    dueNote: String(dueNote ?? ''),
    createdAt: new Date().toISOString(),
  };
  const checksum = fnv1aChecksum(JSON.stringify(payload));
  const code = encodeBase64Url(JSON.stringify({ ...payload, checksum }));
  return { ok: true, errors: [], assignment: { ...payload, checksum }, code };
}

export function parseAssignmentCode(code) {
  const errors = [];
  if (!String(code ?? '').trim()) return { ok: false, assignment: null, errors: ['Assignment code is empty.'] };
  let parsed;
  try {
    parsed = JSON.parse(decodeBase64Url(String(code).trim()));
  } catch {
    return { ok: false, assignment: null, errors: ['Assignment code could not be decoded (it may be truncated or corrupted).'] };
  }
  if (parsed?.kind !== 'ual-assignment') errors.push('Code is not a Universal AI Laboratory assignment (kind mismatch).');
  if (parsed?.version !== 1) errors.push(`Unsupported assignment version: ${parsed?.version ?? '(missing)'}.`);
  if (!String(parsed?.title ?? '').trim()) errors.push('Assignment title is missing.');
  errors.push(...validatePlanFields(parsed?.plan));

  const weightsValidation = validateRubricWeights(parsed?.rubricWeights ?? {}, { autoNormalize: false });
  if (!weightsValidation.ok) errors.push(...weightsValidation.errors.map((e) => `Rubric weights: ${e}`));

  if (parsed?.teacherTrueConcentration != null) {
    const truth = Number(parsed.teacherTrueConcentration);
    if (!Number.isFinite(truth) || truth < 0.01 || truth > 2.0) errors.push('Teacher true concentration must be within 0.01-2.0 mol/dm3.');
  }

  const { checksum, ...payload } = parsed ?? {};
  if (!checksum || fnv1aChecksum(JSON.stringify(payload)) !== checksum) {
    errors.push('Assignment code checksum mismatch: the code was edited or corrupted and is rejected.');
  }
  if (errors.length) return { ok: false, assignment: null, errors };
  return { ok: true, assignment: parsed, errors: [] };
}

// ---------------------------------------------------------------------------
// Student session import (bench exportSession JSON) -> class table
// ---------------------------------------------------------------------------
function median(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function parseOneSession(raw, index) {
  const errors = [];
  let data = raw;
  if (typeof raw === 'string') {
    try { data = JSON.parse(raw); } catch { return { index, ok: false, errors: ['File is not valid JSON.'] }; }
  }
  if (!data || typeof data !== 'object') return { index, ok: false, errors: ['Session entry is not a JSON object.'] };
  if (data.app !== 'universal-ai-laboratory') errors.push(`Unexpected app field: ${data.app ?? '(missing)'} (expected "universal-ai-laboratory").`);
  if (!data.question || typeof data.question !== 'object') errors.push('Session is missing its question block.');
  if (!Array.isArray(data.titresCm3)) errors.push('Session titresCm3 is missing or not a list.');
  if (errors.length) return { index, ok: false, errors };

  const scored = data.results != null && Number.isFinite(Number(data.results.totalPercent));
  let dimensionScores = null;
  let benchRubric = null;
  if (Array.isArray(data.results?.rubric)) {
    benchRubric = Object.fromEntries(data.results.rubric
      .filter((r) => r?.id && Number.isFinite(Number(r.score)))
      .map((r) => [r.id, Math.max(0, Math.min(1, Number(r.score) / (Number(r.max) > 0 ? Number(r.max) : 1)))]));
    dimensionScores = mapBenchRubricToDimensions(
      { rubric: data.results.rubric, mistakes: Array.isArray(data.mistakes) ? data.mistakes : null },
    ).dimensionScores;
  }
  return {
    index,
    ok: true,
    errors: [],
    label: `Session ${index + 1}`,
    exportedAt: data.exportedAt ?? null,
    presetId: data.question.presetId ?? 'custom',
    analyte: data.question.analyte ?? null,
    titrant: data.question.titrant ?? null,
    family: data.question.family ?? null,
    titresCm3: data.titresCm3.map(Number).filter((t) => Number.isFinite(t)),
    concordantAverageCm3: data.concordance?.average ?? null,
    calculatedMolDm3: data.calculated?.molDm3 ?? null,
    mistakesCount: Array.isArray(data.mistakes) ? data.mistakes.length : 0,
    scored,
    totalPercent: scored ? Number(data.results.totalPercent) : null,
    grade: scored ? (data.results.grade ?? null) : null,
    benchRubric,
    dimensionScores,
    note: scored ? null : 'Session was exported before scoring, so it has no total and is excluded from class totals.',
  };
}

// importStudentSessions(jsonTexts): never throws. Malformed entries are
// collected per file; valid rows form the class table; the summary holds
// per-dimension averages plus class mean/median total (scored rows only).
export function importStudentSessions(jsonTexts) {
  const list = Array.isArray(jsonTexts) ? jsonTexts : [jsonTexts];
  const rows = [];
  const errors = [];
  list.forEach((raw, index) => {
    try {
      const row = parseOneSession(raw, index);
      if (row.ok) rows.push(row);
      else errors.push({ index, errors: row.errors });
    } catch (err) {
      errors.push({ index, errors: [`Unexpected import failure: ${err?.message ?? 'unknown error'}`] });
    }
  });

  const scoredRows = rows.filter((r) => r.scored);
  const totals = scoredRows.map((r) => r.totalPercent);
  const perDimensionAverages = {};
  for (const id of RUBRIC_DIMENSION_IDS) {
    const values = rows.map((r) => r.dimensionScores?.[id]).filter((v) => v != null && Number.isFinite(v));
    perDimensionAverages[id] = values.length
      ? Number((values.reduce((s, v) => s + v, 0) / values.length).toFixed(4)) : null;
  }
  const benchDimensionAverages = {};
  for (const row of rows) {
    for (const [id, value] of Object.entries(row.benchRubric ?? {})) {
      (benchDimensionAverages[id] ??= []).push(value);
    }
  }
  for (const id of Object.keys(benchDimensionAverages)) {
    const values = benchDimensionAverages[id];
    benchDimensionAverages[id] = Number((values.reduce((s, v) => s + v, 0) / values.length).toFixed(4));
  }

  return {
    rows,
    errors,
    summary: {
      submittedCount: list.length,
      importedCount: rows.length,
      scoredCount: scoredRows.length,
      errorCount: errors.length,
      perDimensionAverages,
      benchDimensionAverages,
      classMeanTotal: totals.length ? Number((totals.reduce((s, v) => s + v, 0) / totals.length).toFixed(2)) : null,
      classMedianTotal: totals.length ? Number(median(totals).toFixed(2)) : null,
    },
  };
}

// ---------------------------------------------------------------------------
// Reflection scoring (deterministic, keyword-based — labelled as such)
// ---------------------------------------------------------------------------
const REFLECTION_CATEGORIES = [
  {
    id: 'mistake', label: 'identifying a mistake',
    keywords: ['overshoot', 'overshot', 'mistake', 'error', 'wrong', 'bubble', 'funnel', 'rinse', 'meniscus', 'too fast', 'spilled', 'forgot'],
    prompt: 'Name one specific mistake or difficulty (for example an overshoot, an air bubble, or a reading error).',
  },
  {
    id: 'change', label: 'saying what you would change',
    keywords: ['next time', 'swirl', 'drop by drop', 'drop-by-drop', 'single drop', 'slower', 'slow down', 'endpoint', 'concordant', 'repeat', 'improve', 'careful'],
    prompt: 'Say what you would change next time (for example swirling continuously, or finishing drop by drop near the endpoint).',
  },
  {
    id: 'reasoning', label: 'explaining why it matters',
    keywords: ['because', 'therefore', 'so that', 'concentration', 'moles', 'ratio', 'accurate', 'precision', 'endpoint colour', 'permanent'],
    prompt: 'Explain why it matters for the result (for example how the mistake changed the titre or the calculated concentration).',
  },
];

// scoreReflection(text) -> { score 0..1, feedback, ... }
// Scoring: up to 0.25 for substance (word count, saturating at ~60 words)
// plus up to 0.25 per keyword category (first hit 0.15, second distinct
// hit +0.10). It rewards mentioning real technique points; it cannot tell
// whether the reflection is sincere or correct — that stays the teacher's
// judgement, and the feedback says so.
export function scoreReflection(text) {
  const clean = String(text ?? '').trim();
  const method = 'keyword-based (deterministic; not AI-graded)';
  if (!clean) {
    return {
      score: 0, method, wordCount: 0, matchedKeywords: [],
      feedback: 'No reflection written yet. In 2-4 sentences: what went wrong or nearly went wrong, what you would change next time, and why it matters for the result.',
    };
  }
  const lower = ` ${clean.toLowerCase()} `;
  const words = clean.split(/\s+/).filter(Boolean);
  const wordCount = words.length;
  let score = Math.min(0.25, (wordCount / 60) * 0.25);
  const matchedKeywords = [];
  const strengths = [];
  const prompts = [];
  for (const category of REFLECTION_CATEGORIES) {
    const hits = category.keywords.filter((k) => lower.includes(k));
    matchedKeywords.push(...hits);
    if (hits.length >= 2) { score += 0.25; strengths.push(`You covered ${category.label} (${hits.slice(0, 2).join(', ')}).`); }
    else if (hits.length === 1) { score += 0.15; strengths.push(`You mentioned ${category.label} (${hits[0]}); one more specific detail would strengthen it.`); }
    else prompts.push(category.prompt);
  }
  score = Number(Math.min(1, score).toFixed(4));
  const parts = [];
  if (strengths.length) parts.push(strengths.join(' '));
  if (prompts.length) parts.push(prompts.join(' '));
  if (wordCount < 20) parts.push('Aim for at least 2-4 full sentences so the reflection carries real detail.');
  parts.push('This score is keyword-based and only checks that technique points were mentioned; your teacher judges the reflection itself.');
  return { score, method, wordCount, matchedKeywords, feedback: parts.join(' ') };
}

// ---------------------------------------------------------------------------
// Classification labels for a parsed question
// ---------------------------------------------------------------------------
// classificationLabels(parsed): accepts the parser result ({ plan, ... }),
// a bare plan, or an assignment. Returns { family, aim, techniqueTags }.
export function classificationLabels(parsed) {
  const plan = parsed?.plan ?? parsed ?? {};
  const analyte = plan.analyte;
  const titrant = plan.titrant;
  const aim = plan.aim ?? 'determineConcentration';
  const classification = (analyte && titrant) ? classifyPair(analyte, titrant) : { supported: false, family: null };
  const family = classification.family ?? null;
  const tags = [];
  if (!classification.supported) {
    return { family, aim, techniqueTags: tags, supported: false, explanation: classification.explanation ?? 'Substances are missing or unsupported.' };
  }

  tags.push('drop-by-drop endpoint', 'concordant titres', 'eye-level meniscus reading');

  if (family === 'permanganateRedox') {
    tags.push('self-indicating', 'redox colour endpoint', 'first permanent pale pink', 'meniscus top-reading');
    if (analyte === 'oxalicAcid' || analyte === 'oxalicAcidDihydrate' || titrant === 'oxalicAcid' || titrant === 'oxalicAcidDihydrate') {
      tags.push('warm acid condition (virtual, safety note)');
    }
  } else if (family === 'dichromateRedox') {
    tags.push('redox colour endpoint', 'redox indicator (diphenylamine, simplified)', 'meniscus bottom-reading');
  } else {
    tags.push('meniscus bottom-reading');
  }

  const pair = [SUBSTANCES[analyte], SUBSTANCES[titrant]];
  if (pair.some((s) => s?.kind === 'carbonateBase')) tags.push('2H+ carbonate');
  if (pair.some((s) => s?.id === 'sulfuricAcid')) tags.push('diprotic 1:2 ratio');
  if (pair.some((s) => s?.id === 'oxalicAcid' || s?.id === 'oxalicAcidDihydrate')) tags.push('diprotic acid (2H+)');
  if (plan.indicator === 'phenolphthalein') tags.push('phenolphthalein endpoint');
  if (plan.indicator === 'methylOrange') tags.push('methyl-orange endpoint');
  if (family === 'weakAcidStrongBase') tags.push('weak acid-strong base pH jump');
  if (family === 'strongAcidWeakBase') tags.push('strong acid-weak base pH jump');
  if (family === 'strongStrong') tags.push('strong-strong pH jump');

  const AIM_TAGS = {
    determineConcentration: 'concentration calculation',
    determinePurity: 'percentage purity calculation',
    determineWaterOfCrystallisation: 'water of crystallisation calculation',
    prepareStandardSolution: 'standard solution preparation',
  };
  if (AIM_TAGS[aim]) tags.push(AIM_TAGS[aim]);

  return {
    family, aim, supported: true,
    ratio: classification.ratio ?? null,
    reactionNote: classification.reactionNote ?? null,
    techniqueTags: [...new Set(tags)],
  };
}

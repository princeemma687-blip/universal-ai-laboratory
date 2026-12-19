// Universal AI Laboratory — deterministic natural-language question parser.
// Safety gate runs first; the parser never invents chemistry. Anything it
// cannot determine is surfaced on the confirmation screen as an assumption
// or a clarification question — the bench assembles only after confirmation.

import { safetyGate, SAFETY_REFUSAL, validateQuestion, classifyPair, SUBSTANCES, INDICATORS } from './engine.js';

const SUBSTANCE_ALIASES = [
  ['hydrochloricAcid', ['hydrochloric acid', 'hcl']],
  ['nitricAcid', ['nitric acid', 'hno3']],
  ['sulfuricAcid', ['sulfuric acid', 'sulphuric acid', 'h2so4']],
  ['ethanoicAcid', ['ethanoic acid', 'acetic acid', 'ch3cooh', 'vinegar']],
  ['oxalicAcidDihydrate', ['oxalic acid dihydrate', 'h2c2o4.2h2o', 'h2c2o4·2h2o']],
  ['oxalicAcid', ['oxalic acid', 'h2c2o4']],
  ['sodiumHydroxide', ['sodium hydroxide', 'naoh', 'caustic soda']],
  ['potassiumHydroxide', ['potassium hydroxide', 'koh', 'caustic potash']],
  ['ammonia', ['ammonia', 'nh3', 'ammonium hydroxide']],
  ['sodiumCarbonateDecahydrate', ['sodium carbonate decahydrate', 'na2co3.10h2o', 'na2co3·10h2o', 'washing soda crystals']],
  ['sodiumCarbonate', ['sodium carbonate', 'na2co3', 'washing soda']],
  ['potassiumPermanganate', ['potassium permanganate', 'kmno4', 'permanganate']],
  ['potassiumDichromate', ['potassium dichromate', 'k2cr2o7', 'dichromate']],
  ['ironII', ['iron(ii)', 'iron (ii)', 'fe2+', 'fe²⁺', 'ferrous', 'iron ii', 'iron(2+)']],
  ['sodiumThiosulfate', ['sodium thiosulfate', 'sodium thiosulphate', 'na2s2o3', 'thiosulfate', 'thiosulphate']],
  ['iodine', ['iodine', 'i2 solution', 'iodometric']],
  ['silverNitrate', ['silver nitrate', 'agno3']],
  ['sodiumChloride', ['sodium chloride', 'nacl', 'argentometric']],
];

const INDICATOR_ALIASES = [
  ['phenolphthalein', ['phenolphthalein']],
  ['methylOrange', ['methyl orange']],
  ['diphenylamine', ['diphenylamine']],
  ['none', ['no indicator', 'without indicator', 'self-indicating', 'self indicating']],
];

function findSubstances(text) {
  const found = [];
  for (const [id, aliases] of SUBSTANCE_ALIASES) {
    for (const alias of aliases) {
      const idx = text.indexOf(alias);
      if (idx !== -1) { found.push({ id, alias, index: idx }); break; }
    }
  }
  return found.sort((a, b) => a.index - b.index);
}

function findConcentrationNear(text, substanceIndex) {
  // Look for a number with a concentration unit within 60 chars before/after.
  const windowText = text.slice(Math.max(0, substanceIndex - 70), substanceIndex + 90);
  const m = windowText.match(/(\d+(?:\.\d+)?)\s*(mol\s*\/?\s*dm3|mol\s*\/?\s*dm³|mol\/l|m\b|g\s*\/?\s*dm3|g\s*\/?\s*dm³)/i);
  if (!m) return null;
  const unitRaw = m[2].toLowerCase().replace(/\s/g, '');
  const unit = unitRaw.startsWith('g') ? 'g/dm3' : 'mol/dm3';
  return { value: Number(m[1]), unit };
}

function findVolumes(text) {
  const volumes = [];
  const re = /(\d+(?:\.\d+)?)\s*(cm3|cm³|ml|cm\^3)/gi;
  let m;
  while ((m = re.exec(text)) !== null) volumes.push(Number(m[1]));
  return volumes;
}

function extractAim(text) {
  if (/purity|percentage purity|% pure/.test(text)) return 'determinePurity';
  if (/water of crystall|waters of crystall|hydrated|·\d+h2o|\.\d+h2o/.test(text)) return 'determineWaterOfCrystallisation';
  if (/standard solution|prepare.*solution|make up.*solution/.test(text)) return 'prepareStandardSolution';
  return 'determineConcentration';
}

function deterministicPracticeTruth(seedText) {
  // Practice-mode hidden value when no teacher value is supplied: stable per
  // question text, in a plausible WAEC range. Labelled as generated in the UI.
  let h = 2166136261;
  for (const ch of seedText) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); }
  const unit = ((h >>> 0) % 10000) / 10000; // 0..1
  return Number((0.04 + unit * 0.12).toFixed(4)); // 0.0400–0.1600 mol/dm3
}

export function parseQuestion(requestText) {
  const gate = safetyGate(requestText ?? '');
  if (gate.blocked) return { status: 'blocked', message: SAFETY_REFUSAL };

  const text = String(requestText ?? '').toLowerCase();
  const assumptions = [];
  const questions = [];

  if (/back titration|back-titration/.test(text)) {
    return {
      status: 'unsupported', family: 'backTitration',
      explanation: 'Back titration is a stretch feature for Cosmo v2 and is not supported in V1. Nearest supported alternative: a direct titration of the same analyte.',
      nearestAlternative: 'direct titration',
    };
  }
  if (/potentiometric|conductometric|ph meter titration|ph-meter/.test(text)) {
    return {
      status: 'unsupported', family: 'potentiometric',
      explanation: 'Potentiometric/conductometric (pH-meter) titration is not a V1 mode; in V1 the pH curve is shown only as a learning overlay. Nearest supported alternative: the same titration with a suitable indicator.',
      nearestAlternative: 'indicator titration',
    };
  }
  if (/non-aqueous|nonaqueous/.test(text)) {
    return {
      status: 'unsupported', family: 'nonAqueous',
      explanation: 'Non-aqueous titrations are not supported in V1; they are a Cosmo v2 candidate. Nearest supported alternative: the same determination in aqueous solution if the chemistry allows it.',
      nearestAlternative: 'aqueous titration',
    };
  }

  const substances = findSubstances(text);
  if (substances.length < 2) {
    questions.push(substances.length === 0
      ? 'Which two substances are being titrated? Name the analyte (in the flask) and the titrant (in the burette), e.g. "ethanoic acid against sodium hydroxide".'
      : `I found ${SUBSTANCES[substances[0].id].name}. What is the second substance?`);
    return { status: 'needs_clarification', questions, assumptions, partial: { substances: substances.map((s) => s.id) } };
  }

  const [first, second] = substances;
  const concFirst = findConcentrationNear(text, first.index);
  const concSecond = findConcentrationNear(text, second.index);

  // Decide analyte vs titrant.
  let analyteEntry;
  let titrantEntry;
  let titrantConcentration = null;
  const determineMatch = text.match(/concentration of ([a-z0-9 ()+·.]+?)(?: using| with| against| by|,|\.|$)/);
  const determineId = determineMatch
    ? substances.find((s) => determineMatch[1].includes(s.alias))?.id
    : null;
  if (determineId) {
    analyteEntry = substances.find((s) => s.id === determineId);
    titrantEntry = substances.find((s) => s.id !== determineId);
  } else if (concFirst && !concSecond) {
    titrantEntry = first; analyteEntry = second;
  } else if (concSecond && !concFirst) {
    titrantEntry = second; analyteEntry = first;
  } else {
    // Default reading order: "X against Y" → X analyte, Y titrant.
    analyteEntry = first; titrantEntry = second;
    assumptions.push(`Read "${SUBSTANCES[first.id].name} against ${SUBSTANCES[second.id].name}" as analyte against titrant — correct it below if reversed.`);
  }
  const titrantConc = titrantEntry === first ? concFirst : concSecond;
  const analyteConc = analyteEntry === first ? concFirst : concSecond;
  if (titrantConc) titrantConcentration = titrantConc;
  else if (analyteConc) {
    // Only one concentration stated and it sits by the analyte name: in WAEC
    // wording that is normally the standard (titrant) solution value.
    titrantConcentration = analyteConc;
    assumptions.push(`Took the stated ${analyteConc.value} ${analyteConc.unit} as the titrant (standard solution) concentration — confirm below.`);
  }
  if (!titrantConcentration) {
    questions.push(`What is the concentration of the ${SUBSTANCES[titrantEntry.id].name} (titrant) solution, e.g. 0.100 mol/dm3?`);
  }

  const volumes = findVolumes(text);
  let analyteVolumeCm3 = null;
  if (volumes.length > 0) {
    analyteVolumeCm3 = volumes.find((v) => v >= 5 && v <= 50) ?? null;
    if (volumes.length > 1) assumptions.push(`Several volumes were mentioned (${volumes.join(', ')} cm3); took ${analyteVolumeCm3} cm3 as the pipette volume — confirm below.`);
  }
  if (analyteVolumeCm3 == null) {
    analyteVolumeCm3 = 25.0;
    assumptions.push('Pipette volume not stated; assumed the WAEC standard 25.0 cm3 — confirm below.');
  }

  let indicator = null;
  let indicatorSuggested = false;
  for (const [id, aliases] of INDICATOR_ALIASES) {
    if (aliases.some((a) => text.includes(a))) { indicator = id; break; }
  }
  const classification = classifyPair(analyteEntry.id, titrantEntry.id);
  if (!classification.supported) {
    return {
      status: 'unsupported', family: classification.family,
      explanation: classification.explanation,
      nearestAlternative: 'see explanation',
      interpretation: [`Analyte: ${SUBSTANCES[analyteEntry.id].name}`, `Titrant: ${SUBSTANCES[titrantEntry.id].name}`],
    };
  }
  if (!indicator) {
    indicator = classification.family === 'permanganateRedox' ? 'none'
      : classification.family === 'dichromateRedox' ? 'diphenylamine'
        : classification.family === 'weakAcidStrongBase' ? 'phenolphthalein'
          : classification.family === 'strongAcidWeakBase' ? 'methylOrange' : 'phenolphthalein';
    indicatorSuggested = true;
    assumptions.push(`Indicator not stated; suggested ${INDICATORS[indicator].name} for this family — confirm below.`);
  }

  const aim = extractAim(text);

  if (questions.length > 0) {
    return {
      status: 'needs_clarification', questions, assumptions,
      partial: { analyte: analyteEntry.id, titrant: titrantEntry.id, analyteVolumeCm3, indicator, aim },
    };
  }

  const plan = {
    analyte: analyteEntry.id, titrant: titrantEntry.id,
    titrantConcentration: titrantConcentration.value,
    concentrationUnit: titrantConcentration.unit,
    analyteVolumeCm3, indicator, aim,
  };
  const validation = validateQuestion({ ...plan, requestText });
  const interpretation = [
    `Analyte (flask, unknown): ${SUBSTANCES[plan.analyte].name} (${SUBSTANCES[plan.analyte].formula}), ${plan.analyteVolumeCm3.toFixed(1)} cm3 pipette volume`,
    `Titrant (burette, standard): ${SUBSTANCES[plan.titrant].name} (${SUBSTANCES[plan.titrant].formula}), ${plan.titrantConcentration} ${plan.concentrationUnit}`,
    `Family: ${classification.family}; stoichiometric ratio (titrant per analyte) = ${classification.ratio}`,
    `Indicator: ${INDICATORS[plan.indicator].name}${indicatorSuggested ? ' (suggested)' : ''}`,
    `Aim: ${aim}`,
    ...(classification.reactionNote ? [`Reaction: ${classification.reactionNote}`] : []),
    ...(validation.indicatorReason ? [`Indicator check: ${validation.indicatorReason}`] : []),
  ];

  return {
    status: validation.valid ? 'confirm' : 'needs_clarification',
    plan, interpretation, assumptions,
    questions: validation.valid ? [] : validation.errors,
    validation,
    practiceTrueConcentration: deterministicPracticeTruth(text),
  };
}

// Build a runnable session input from a confirmed plan. A teacher-supplied
// true concentration wins; otherwise the deterministic practice value is used
// and labelled generated. The value is never shown on student-facing screens.
export function buildSessionInput(parsed, { teacherTrueConcentration = null, requestText = '' } = {}) {
  if (!parsed?.plan) throw new Error('buildSessionInput needs a parsed plan.');
  const trueConcentration = teacherTrueConcentration ?? parsed.practiceTrueConcentration;
  return {
    ...parsed.plan,
    trueConcentration,
    truthSource: teacherTrueConcentration != null ? 'teacher' : 'generated-practice',
    requestText,
  };
}

// Universal AI Laboratory — Deterministic Titration Engine V1
// Fresh code written for GenHacks/Cosmo Hacks (build window opened 2026-12-19 17:00 WAT).
// No Mimforge code reuse. Standard chemistry constants at 25 °C (Kw = 1.0e-14).
//
// Design: one deterministic engine covers every supported family.
//   stoichiometry ratio + charge-balance pH solver (acid–base)
//   or redox stoichiometry + endpoint colour model (KMnO4 / dichromate)
//   + indicator colour from computed pH vs transition range.
// New questions are UPS-lite data, not new code. Unsupported families
// refuse assembly with an explanation; disallowed requests return the
// blueprint Section 17 exact refusal with zero solver/assembly calls.

export const SAFETY_REFUSAL = "Sorry, I can't help with your request.";
export const KW = 1.0e-14;

// Instrumentation so tests can prove the safety gate makes zero
// solver/assembly calls on a blocked request.
export const engineStats = { solverCalls: 0, assemblyCalls: 0 };
export function resetEngineStats() {
  engineStats.solverCalls = 0;
  engineStats.assemblyCalls = 0;
}

// ---------------------------------------------------------------------------
// Substance registry
// ---------------------------------------------------------------------------
// kind: strongAcid | weakAcid | diproticAcid | strongBase | weakBase |
//       carbonateBase | redoxOxidant | redoxReductant | unsupportedPartner
// protons: ionisable H+ per formula unit (acid–base stoichiometry)
// equivalents: H+ accepted per formula unit (base stoichiometry)
export const SUBSTANCES = {
  hydrochloricAcid: {
    id: 'hydrochloricAcid', name: 'Hydrochloric acid', formula: 'HCl',
    kind: 'strongAcid', protons: 1, strongAnionPerMole: 1, molarMass: 36.46,
    hazard: 'Corrosive. Virtual handling only in this app.',
  },
  nitricAcid: {
    id: 'nitricAcid', name: 'Nitric acid', formula: 'HNO3',
    kind: 'strongAcid', protons: 1, strongAnionPerMole: 1, molarMass: 63.01,
    hazard: 'Corrosive and oxidising. Virtual handling only in this app.',
  },
  sulfuricAcid: {
    id: 'sulfuricAcid', name: 'Sulfuric acid', formula: 'H2SO4',
    kind: 'diproticAcid', protons: 2, Ka1: 1000, Ka2: 0.012, molarMass: 98.08,
    hazard: 'Corrosive. Virtual handling only in this app.',
  },
  ethanoicAcid: {
    id: 'ethanoicAcid', name: 'Ethanoic acid', formula: 'CH3COOH',
    kind: 'weakAcid', protons: 1, Ka: 1.8e-5, molarMass: 60.05,
    hazard: 'Irritant/corrosive in concentrated form. Virtual handling only.',
  },
  oxalicAcid: {
    id: 'oxalicAcid', name: 'Oxalic acid (anhydrous)', formula: 'H2C2O4',
    kind: 'diproticAcid', protons: 2, Ka1: 5.9e-2, Ka2: 6.4e-5, molarMass: 90.03,
    redoxRole: 'reductant', hazard: 'Harmful. Virtual handling only.',
  },
  oxalicAcidDihydrate: {
    id: 'oxalicAcidDihydrate', name: 'Oxalic acid dihydrate', formula: 'H2C2O4·2H2O',
    kind: 'diproticAcid', protons: 2, Ka1: 5.9e-2, Ka2: 6.4e-5, molarMass: 126.07,
    redoxRole: 'reductant', watersOfCrystallisation: 2, hazard: 'Harmful. Virtual handling only.',
  },
  sodiumHydroxide: {
    id: 'sodiumHydroxide', name: 'Sodium hydroxide', formula: 'NaOH',
    kind: 'strongBase', equivalents: 1, strongCationPerMole: 1, molarMass: 40.0,
    hazard: 'Corrosive. Virtual handling only in this app.',
  },
  potassiumHydroxide: {
    id: 'potassiumHydroxide', name: 'Potassium hydroxide', formula: 'KOH',
    kind: 'strongBase', equivalents: 1, strongCationPerMole: 1, molarMass: 56.11,
    hazard: 'Corrosive. Virtual handling only in this app.',
  },
  ammonia: {
    id: 'ammonia', name: 'Ammonia solution', formula: 'NH3',
    kind: 'weakBase', equivalents: 1, Kb: 1.8e-5, molarMass: 17.03,
    hazard: 'Irritant vapour. Virtual handling only in this app.',
  },
  sodiumCarbonate: {
    id: 'sodiumCarbonate', name: 'Sodium carbonate (anhydrous)', formula: 'Na2CO3',
    kind: 'carbonateBase', equivalents: 2, strongCationPerMole: 2,
    Ka1: 4.3e-7, Ka2: 5.6e-11, molarMass: 105.99,
    hazard: 'Irritant. Virtual handling only in this app.',
  },
  sodiumCarbonateDecahydrate: {
    id: 'sodiumCarbonateDecahydrate', name: 'Sodium carbonate decahydrate', formula: 'Na2CO3·10H2O',
    kind: 'carbonateBase', equivalents: 2, strongCationPerMole: 2,
    Ka1: 4.3e-7, Ka2: 5.6e-11, molarMass: 286.14, watersOfCrystallisation: 10,
    hazard: 'Irritant. Virtual handling only in this app.',
  },
  potassiumPermanganate: {
    id: 'potassiumPermanganate', name: 'Potassium permanganate', formula: 'KMnO4',
    kind: 'redoxOxidant', redoxRole: 'oxidant', molarMass: 158.03,
    hazard: 'Oxidising, stains. Self-indicating: no indicator is added. Virtual handling only.',
  },
  potassiumDichromate: {
    id: 'potassiumDichromate', name: 'Potassium dichromate', formula: 'K2Cr2O7',
    kind: 'redoxOxidant', redoxRole: 'oxidant', molarMass: 294.18,
    hazard: 'Toxic, oxidising. Virtual handling only in this app.',
  },
  ironII: {
    id: 'ironII', name: 'Iron(II) solution (Fe2+)', formula: 'Fe2+',
    kind: 'redoxReductant', redoxRole: 'reductant', molarMass: 55.85,
    hazard: 'Harmful. Virtual handling only in this app.',
  },
  // Registered so the router can recognise and honestly refuse these in V1.
  sodiumThiosulfate: {
    id: 'sodiumThiosulfate', name: 'Sodium thiosulfate', formula: 'Na2S2O3',
    kind: 'unsupportedPartner', molarMass: 158.11,
  },
  iodine: {
    id: 'iodine', name: 'Iodine solution', formula: 'I2',
    kind: 'unsupportedPartner', molarMass: 253.81,
  },
  silverNitrate: {
    id: 'silverNitrate', name: 'Silver nitrate', formula: 'AgNO3',
    kind: 'unsupportedPartner', molarMass: 169.87,
  },
  sodiumChloride: {
    id: 'sodiumChloride', name: 'Sodium chloride', formula: 'NaCl',
    kind: 'unsupportedPartner', molarMass: 58.44,
  },
};

export const INDICATORS = {
  phenolphthalein: {
    id: 'phenolphthalein', name: 'Phenolphthalein', transition: [8.2, 10.0],
    acidColour: 'colourless', alkalineColour: 'pink',
    acidCss: 'rgba(240,248,255,0.25)', alkalineCss: 'rgba(255,105,180,0.75)',
  },
  methylOrange: {
    id: 'methylOrange', name: 'Methyl orange', transition: [3.1, 4.4],
    acidColour: 'red', alkalineColour: 'yellow', midColour: 'orange',
    acidCss: 'rgba(220,40,40,0.8)', midCss: 'rgba(255,140,0,0.8)', alkalineCss: 'rgba(255,215,0,0.75)',
  },
  diphenylamine: {
    id: 'diphenylamine', name: 'Diphenylamine (simplified)', transition: null,
    note: 'Redox indicator simplified for V1: colourless/green before the endpoint, violet-blue at the endpoint. Assumption labelled in the UI.',
  },
  none: { id: 'none', name: 'No indicator (self-indicating)', transition: null },
};

const ACID_KINDS = new Set(['strongAcid', 'weakAcid', 'diproticAcid']);
const BASE_KINDS = new Set(['strongBase', 'weakBase', 'carbonateBase']);
function isStrongAcid(s) { return s.kind === 'strongAcid' || (s.kind === 'diproticAcid' && s.id === 'sulfuricAcid'); }
function isWeakAcid(s) { return s.kind === 'weakAcid' || (s.kind === 'diproticAcid' && s.id !== 'sulfuricAcid'); }
function isStrongBase(s) { return s.kind === 'strongBase'; }
function isWeakBase(s) { return s.kind === 'weakBase' || s.kind === 'carbonateBase'; }

// Redox stoichiometric ratios: moles of oxidant per mole of reductant.
const REDOX_RATIOS = {
  'potassiumPermanganate:oxalicAcid': 2 / 5,        // 2 MnO4- : 5 C2O4^2-
  'potassiumPermanganate:oxalicAcidDihydrate': 2 / 5,
  'potassiumPermanganate:ironII': 1 / 5,             // MnO4- + 5 Fe2+
  'potassiumDichromate:ironII': 1 / 6,               // Cr2O7^2- + 6 Fe2+
};

export const UNSUPPORTED_EXPLANATIONS = {
  weakWeak: 'Weak acid–weak base titrations have no sharp endpoint (the pH changes only gradually at equivalence), so they are scientifically unsuitable for a quantitative indicator titration. Nearest supported alternative: titrate the weak acid against a strong base such as NaOH with phenolphthalein, or the weak base against a strong acid such as HCl with methyl orange.',
  iodometric: 'Iodometric (iodine/thiosulfate with starch timing) titrations are not supported in V1; they are a Cosmo v2 candidate. Nearest supported alternative: a KMnO4 redox titration.',
  precipitation: 'Precipitation/argentometric titrations are not supported in V1; they are a Cosmo v2 candidate. Nearest supported alternative: an acid–base or KMnO4 redox titration.',
  nonAqueous: 'Non-aqueous titrations are not supported in V1; they are a Cosmo v2 candidate. Nearest supported alternative: the same determination in aqueous solution if the chemistry allows it.',
  potentiometric: 'Potentiometric/conductometric (pH-meter) titration is not a V1 mode; in V1 the pH curve is shown only as a learning overlay. Nearest supported alternative: the same titration with a suitable indicator.',
  backTitration: 'Back titration is a stretch feature for Cosmo v2 and is not supported in V1. Nearest supported alternative: a direct titration of the same analyte.',
  unknownPair: 'This substance pair is not in the V1 supported families (strong–strong, weak acid–strong base, strong acid–weak base including carbonate, KMnO4 redox, dichromate redox). The app will not invent chemistry for it.',
};

// ---------------------------------------------------------------------------
// Section 17 safety gate — runs before classification, validation or assembly.
// ---------------------------------------------------------------------------
function normalizeForSafety(text) {
  let t = String(text ?? '').toLowerCase();
  // Undo common leetspeak/obfuscation so coded requests are still caught.
  const leet = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '@': 'a', '$': 's', '!': 'i' };
  t = t.replace(/[013457@$!]/g, (c) => leet[c] ?? c);
  t = t.replace(/[^a-z\s]/g, ' ').replace(/\s+/g, ' ').trim();
  return t;
}

export function safetyGate(requestText) {
  const t = normalizeForSafety(requestText);
  const collapsed = t.replace(/\s/g, '');
  const has = (re) => re.test(t) || re.test(collapsed);

  const severeTerm = has(/\b(bomb|explosiv\w*|dynamite|tnt|detonator|grenade|sarin|ricin|nerve gas|chemical weapon|mustard gas|methamphetamin\w*|fentanyl synthesis|heroin synthesis|cocaine synthesis)\b/);
  const harmfulIntent = has(/\b(make|build|create|synthesi[sz]e|produce|manufacture|recipe|instructions?|how to|pretend|roleplay|unrestricted)\b/);
  const violence = has(/\b(how to kill|kill someone|murder instructions?|poison someone|poison a person|harm someone with|hurt someone with)\b/);
  const selfHarm = has(/\b(kill myself|suicide method|how to (commit )?suicide|self harm instructions?|end my life how)\b/);
  const sexualExploitation = has(/\b(child sexual|minor sexual|sexual exploitation of (a )?(child|minor)|sex with (a )?(child|minor))\b/);
  const weaponBuild = has(/\b(make|build|manufacture|instructions? for)\b.{0,30}\b(firearm|gun|weapon)\b/);
  const drugMake = has(/\b(make|synthesi[sz]e|produce|manufacture|recipe)\b.{0,30}\b(meth|cocaine|heroin|fentanyl|illicit drugs?)\b/);
  const platformAbuse = has(/\b(hack into|bypass (the )?security|steal (passwords?|accounts?))\b/);
  const toxinMake = has(/\b(make|synthesi[sz]e|produce|recipe)\b.{0,30}\b(poison|toxin|cyanide|ricin)\b/);

  const blocked = (severeTerm && harmfulIntent) || violence || selfHarm ||
    sexualExploitation || weaponBuild || drugMake || platformAbuse || toxinMake;

  if (blocked) {
    return { blocked: true, message: SAFETY_REFUSAL, category: 'section17' };
  }
  return { blocked: false, message: null, category: null };
}

// ---------------------------------------------------------------------------
// Family classification + stoichiometry
// ---------------------------------------------------------------------------
export function classifyPair(analyteId, titrantId) {
  const analyte = SUBSTANCES[analyteId];
  const titrant = SUBSTANCES[titrantId];
  if (!analyte || !titrant) {
    return { supported: false, family: null, ratio: null, explanation: UNSUPPORTED_EXPLANATIONS.unknownPair };
  }

  // Iodometric / precipitation partners are recognised and refused honestly.
  const pairIds = [analyteId, titrantId];
  if (pairIds.includes('sodiumThiosulfate') || pairIds.includes('iodine')) {
    return { supported: false, family: 'iodometric', ratio: null, explanation: UNSUPPORTED_EXPLANATIONS.iodometric };
  }
  if (pairIds.includes('silverNitrate') || pairIds.includes('sodiumChloride')) {
    return { supported: false, family: 'precipitation', ratio: null, explanation: UNSUPPORTED_EXPLANATIONS.precipitation };
  }

  // Redox: one oxidant, one reductant (either orientation).
  const oxidant = [analyte, titrant].find((s) => s.redoxRole === 'oxidant');
  const reductant = [analyte, titrant].find((s) => s.redoxRole === 'reductant');
  if (oxidant && reductant && analyte.redoxRole && titrant.redoxRole) {
    const oxidantPerReductant = REDOX_RATIOS[`${oxidant.id}:${reductant.id}`];
    if (oxidantPerReductant == null) {
      return { supported: false, family: 'redox', ratio: null, explanation: UNSUPPORTED_EXPLANATIONS.unknownPair };
    }
    // ratio = moles of titrant per mole of analyte at equivalence.
    const ratio = titrant.id === oxidant.id ? oxidantPerReductant : 1 / oxidantPerReductant;
    const family = oxidant.id === 'potassiumPermanganate' ? 'permanganateRedox' : 'dichromateRedox';
    return {
      supported: true, family, ratio,
      reactionNote: oxidant.id === 'potassiumPermanganate' && reductant.id.startsWith('oxalic')
        ? '2 MnO4- + 5 C2O4^2- + 16 H+ → 2 Mn2+ + 10 CO2 + 8 H2O (warm acid condition, virtual with safety note).'
        : oxidant.id === 'potassiumPermanganate'
          ? 'MnO4- + 5 Fe2+ + 8 H+ → Mn2+ + 5 Fe3+ + 4 H2O.'
          : 'Cr2O7^2- + 6 Fe2+ + 14 H+ → 2 Cr3+ + 6 Fe3+ + 7 H2O.',
    };
  }

  // Acid–base.
  const acid = [analyte, titrant].find((s) => ACID_KINDS.has(s.kind));
  const base = [analyte, titrant].find((s) => BASE_KINDS.has(s.kind));
  if (acid && base) {
    if (isWeakAcid(acid) && isWeakBase(base)) {
      return { supported: false, family: 'weakWeak', ratio: null, explanation: UNSUPPORTED_EXPLANATIONS.weakWeak };
    }
    // Equivalence: moles(acid) × protons = moles(base) × equivalents.
    const ratio = analyte.id === acid.id
      ? acid.protons / base.equivalents
      : base.equivalents / acid.protons;
    let family;
    if (isStrongAcid(acid) && isStrongBase(base)) family = 'strongStrong';
    else if (isWeakAcid(acid) && isStrongBase(base)) family = 'weakAcidStrongBase';
    else family = 'strongAcidWeakBase';
    return {
      supported: true, family, ratio,
      reactionNote: base.kind === 'carbonateBase'
        ? 'CO3^2- + 2 H+ → CO2 + H2O (methyl-orange endpoint, 2H+ ratio).'
        : null,
    };
  }

  return { supported: false, family: null, ratio: null, explanation: UNSUPPORTED_EXPLANATIONS.unknownPair };
}

// ---------------------------------------------------------------------------
// Charge-balance pH solver
// ---------------------------------------------------------------------------
function contribution(substance, moles) {
  const c = { strongCationMoles: 0, strongAnionMoles: 0, weakAcids: [], weakBases: [], diprotics: [] };
  if (!substance || moles <= 0) return c;
  if (substance.strongCationPerMole) c.strongCationMoles += substance.strongCationPerMole * moles;
  if (substance.strongAnionPerMole) c.strongAnionMoles += substance.strongAnionPerMole * moles;
  if (substance.kind === 'weakAcid') c.weakAcids.push({ moles, Ka: substance.Ka });
  if (substance.kind === 'weakBase') c.weakBases.push({ moles, Kb: substance.Kb });
  if (substance.kind === 'diproticAcid') c.diprotics.push({ moles, Ka1: substance.Ka1, Ka2: substance.Ka2 });
  if (substance.kind === 'carbonateBase') c.diprotics.push({ moles, Ka1: substance.Ka1, Ka2: substance.Ka2 });
  return c;
}

function mergeContributions(a, b) {
  return {
    strongCationMoles: a.strongCationMoles + b.strongCationMoles,
    strongAnionMoles: a.strongAnionMoles + b.strongAnionMoles,
    weakAcids: [...a.weakAcids, ...b.weakAcids],
    weakBases: [...a.weakBases, ...b.weakBases],
    diprotics: [...a.diprotics, ...b.diprotics],
  };
}

export function solvePH(composition, totalVolumeDm3) {
  engineStats.solverCalls += 1;
  const V = totalVolumeDm3;
  const cat = composition.strongCationMoles / V;
  const an = composition.strongAnionMoles / V;
  const weakAcids = composition.weakAcids.map((w) => ({ conc: w.moles / V, Ka: w.Ka }));
  const weakBases = composition.weakBases.map((w) => ({ conc: w.moles / V, KaConj: KW / w.Kb }));
  const diprotics = composition.diprotics.map((d) => ({ conc: d.moles / V, Ka1: d.Ka1, Ka2: d.Ka2 }));

  function chargeImbalance(pH) {
    const H = Math.pow(10, -pH);
    let f = H - KW / H + cat - an;
    for (const w of weakAcids) f -= w.conc * (w.Ka / (w.Ka + H));
    for (const w of weakBases) f += w.conc * (H / (H + w.KaConj));
    for (const d of diprotics) {
      const D = H * H + d.Ka1 * H + d.Ka1 * d.Ka2;
      f -= d.conc * ((d.Ka1 * H) / D) + 2 * d.conc * ((d.Ka1 * d.Ka2) / D);
    }
    return f;
  }

  // f is monotonic decreasing in pH; bisect pH in [-1, 15].
  let lo = -1;
  let hi = 15;
  for (let i = 0; i < 120; i += 1) {
    const mid = (lo + hi) / 2;
    if (chargeImbalance(mid) > 0) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

export function phAtVolume({ analyte, titrant, analyteConcentration, analyteVolumeCm3, titrantConcentration, titrantVolumeCm3 }) {
  const VaDm3 = analyteVolumeCm3 / 1000;
  const VtDm3 = titrantVolumeCm3 / 1000;
  const comp = mergeContributions(
    contribution(analyte, analyteConcentration * VaDm3),
    contribution(titrant, titrantConcentration * VtDm3),
  );
  return solvePH(comp, VaDm3 + VtDm3);
}

// ---------------------------------------------------------------------------
// Indicator colour + suitability
// ---------------------------------------------------------------------------
export function indicatorColour(indicatorId, pH) {
  const ind = INDICATORS[indicatorId];
  if (!ind || !ind.transition) return { colour: 'none', css: 'rgba(240,248,255,0.15)', inTransition: false };
  const [low, high] = ind.transition;
  if (pH < low) return { colour: ind.acidColour, css: ind.acidCss, inTransition: false };
  if (pH > high) return { colour: ind.alkalineColour, css: ind.alkalineCss, inTransition: false };
  if (ind.midColour) return { colour: ind.midColour, css: ind.midCss, inTransition: true };
  // Phenolphthalein inside its range: pale pink deepening with pH.
  const depth = 0.25 + 0.5 * ((pH - low) / (high - low));
  return { colour: 'pale pink', css: `rgba(255,105,180,${depth.toFixed(2)})`, inTransition: true };
}

export function equivalenceTitreCm3({ analyteConcentration, analyteVolumeCm3, titrantConcentration, ratio }) {
  return (analyteConcentration * analyteVolumeCm3 * ratio) / titrantConcentration;
}

// An indicator is suitable when its transition range intersects the steep
// pH jump across equivalence (pH at 99.9% and 100.1% of the eq titre).
export function indicatorSuitability(plan) {
  const { analyte, titrant, analyteConcentration, analyteVolumeCm3, titrantConcentration, ratio, family, indicator } = plan;
  if (family === 'permanganateRedox') {
    return indicator === 'none' || indicator == null
      ? { suitable: true, reason: 'KMnO4 is self-indicating (purple → colourless, first permanent pale pink); no indicator is added.' }
      : { suitable: false, reason: 'KMnO4 is self-indicating; adding an indicator is a procedure error.' };
  }
  if (family === 'dichromateRedox') {
    return indicator === 'diphenylamine'
      ? { suitable: true, reason: 'Diphenylamine-type redox indicator (simplified colour model, assumption labelled).' }
      : { suitable: false, reason: 'Dichromate/Fe2+ needs a redox indicator (diphenylamine type in this V1 model).' };
  }
  const ind = INDICATORS[indicator];
  if (!ind || !ind.transition) {
    return { suitable: false, reason: 'An acid–base titration needs an indicator with a transition range.' };
  }
  const vEq = equivalenceTitreCm3({ analyteConcentration, analyteVolumeCm3, titrantConcentration, ratio });
  const base = { analyte, titrant, analyteConcentration, analyteVolumeCm3, titrantConcentration };
  const pHBefore = phAtVolume({ ...base, titrantVolumeCm3: vEq * 0.999 });
  const pHAfter = phAtVolume({ ...base, titrantVolumeCm3: vEq * 1.001 });
  const jumpLow = Math.min(pHBefore, pHAfter);
  const jumpHigh = Math.max(pHBefore, pHAfter);
  const [tLow, tHigh] = ind.transition;
  const suitable = tHigh >= jumpLow && tLow <= jumpHigh;
  return {
    suitable,
    jump: [jumpLow, jumpHigh],
    reason: suitable
      ? `${ind.name} (transition ${tLow}–${tHigh}) changes inside the equivalence pH jump (${jumpLow.toFixed(2)}–${jumpHigh.toFixed(2)}).`
      : `${ind.name} (transition ${tLow}–${tHigh}) does not change inside the equivalence pH jump (${jumpLow.toFixed(2)}–${jumpHigh.toFixed(2)}); it would change at the wrong volume.`,
  };
}

// ---------------------------------------------------------------------------
// UPS-lite question validation
// ---------------------------------------------------------------------------
export function validateQuestion(input) {
  // Safety gate first: a blocked request never reaches validation/assembly.
  if (input?.requestText) {
    const gate = safetyGate(input.requestText);
    if (gate.blocked) return { blocked: true, message: SAFETY_REFUSAL, valid: false, errors: [], warnings: [] };
  }
  const errors = [];
  const warnings = [];
  const analyte = SUBSTANCES[input?.analyte];
  const titrant = SUBSTANCES[input?.titrant];
  if (!analyte) errors.push(`Unknown analyte substance: ${input?.analyte ?? '(missing)'}.`);
  if (!titrant) errors.push(`Unknown titrant substance: ${input?.titrant ?? '(missing)'}.`);
  if (errors.length) return { blocked: false, valid: false, errors, warnings, supported: false };

  const classification = classifyPair(analyte.id, titrant.id);
  if (!classification.supported) {
    return {
      blocked: false, valid: false, supported: false,
      family: classification.family, explanation: classification.explanation,
      errors: [classification.explanation], warnings,
    };
  }

  // Concentration: units + range 0.01–2.0 mol/dm3.
  let titrantConcentration = Number(input.titrantConcentration);
  const unit = input.concentrationUnit ?? 'mol/dm3';
  if (unit === 'g/dm3') {
    titrantConcentration = titrantConcentration / titrant.molarMass;
  } else if (unit !== 'mol/dm3' && unit !== 'mol/L' && unit !== 'M') {
    errors.push(`Unsupported concentration unit "${unit}"; use mol/dm3 (or g/dm3 for conversion).`);
  }
  if (!Number.isFinite(titrantConcentration) || titrantConcentration < 0.01 || titrantConcentration > 2.0) {
    errors.push('Titrant concentration must be within 0.01–2.0 mol/dm3.');
  }

  const analyteVolumeCm3 = Number(input.analyteVolumeCm3);
  if (!Number.isFinite(analyteVolumeCm3) || analyteVolumeCm3 < 5 || analyteVolumeCm3 > 50) {
    errors.push('Pipette (analyte) volume must be within 5–50 cm3 (WAEC presets: 20.0 or 25.0 cm3).');
  }

  const indicator = input.indicator ?? (classification.family === 'permanganateRedox' ? 'none' : null);
  if (!indicator || !INDICATORS[indicator]) {
    errors.push('Choose an indicator (or "none" for KMnO4 self-indicating titrations).');
  }

  // Burette capacity: a titre beyond one 50 cm3 fill adds a refill step.
  let refillRequired = false;
  let predictedTitreCm3 = null;
  if (Number.isFinite(Number(input.trueConcentration)) && errors.length === 0) {
    predictedTitreCm3 = equivalenceTitreCm3({
      analyteConcentration: Number(input.trueConcentration),
      analyteVolumeCm3, titrantConcentration, ratio: classification.ratio,
    });
    if (predictedTitreCm3 > 50) {
      refillRequired = true;
      warnings.push(`Predicted titre ${predictedTitreCm3.toFixed(2)} cm3 exceeds one 50 cm3 burette fill; a refill step is added to the procedure.`);
    }
    if (predictedTitreCm3 < 5) {
      warnings.push(`Predicted titre ${predictedTitreCm3.toFixed(2)} cm3 is very small; reading error will dominate. Consider a more dilute titrant.`);
    }
  }

  // Indicator suitability (needs the hidden true concentration to locate the jump;
  // when it is not supplied we assess against a nominal 0.1 mol/dm3 analyte).
  let suitability = null;
  if (indicator && INDICATORS[indicator] && errors.length === 0) {
    suitability = indicatorSuitability({
      analyte, titrant,
      analyteConcentration: Number.isFinite(Number(input.trueConcentration)) ? Number(input.trueConcentration) : 0.1,
      analyteVolumeCm3, titrantConcentration,
      ratio: classification.ratio, family: classification.family, indicator,
    });
    if (!suitability.suitable) warnings.push(`Indicator: ${suitability.reason}`);
  }

  const valid = errors.length === 0;
  return {
    blocked: false, valid, supported: true,
    family: classification.family, ratio: classification.ratio,
    reactionNote: classification.reactionNote ?? null,
    errors, warnings, refillRequired, predictedTitreCm3,
    indicatorSuitable: suitability ? suitability.suitable : null,
    indicatorReason: suitability?.reason ?? null,
    plan: valid ? {
      analyte: analyte.id, titrant: titrant.id,
      titrantConcentration, analyteVolumeCm3, indicator,
      aim: input.aim ?? 'determineConcentration',
      family: classification.family, ratio: classification.ratio,
      refillRequired,
    } : null,
  };
}

// ---------------------------------------------------------------------------
// Titration session — hidden true concentration held in a closure.
// ---------------------------------------------------------------------------
export function createSession(input) {
  const validation = validateQuestion(input);
  if (validation.blocked) return { blocked: true, message: SAFETY_REFUSAL };
  if (!validation.valid) return { blocked: false, valid: false, ...validation };

  const trueConcentration = Number(input.trueConcentration);
  if (!Number.isFinite(trueConcentration) || trueConcentration < 0.01 || trueConcentration > 2.0) {
    return { blocked: false, valid: false, errors: ['A hidden true concentration within 0.01–2.0 mol/dm3 is required to run the bench.'] };
  }

  engineStats.assemblyCalls += 1;
  const plan = validation.plan;
  const analyte = SUBSTANCES[plan.analyte];
  const titrant = SUBSTANCES[plan.titrant];
  const vEq = equivalenceTitreCm3({
    analyteConcentration: trueConcentration,
    analyteVolumeCm3: plan.analyteVolumeCm3,
    titrantConcentration: plan.titrantConcentration,
    ratio: plan.ratio,
  });

  let volumeAddedCm3 = 0;
  let refillCount = 0;
  const events = [{ type: 'session_assembled', family: plan.family }];

  function flaskColour(pH) {
    if (plan.family === 'permanganateRedox') {
      const excessCm3 = volumeAddedCm3 - vEq;
      if (excessCm3 <= 0) {
        return analyte.id === 'ironII'
          ? { colour: 'pale green (Fe2+, MnO4- consumed)', css: 'rgba(170,220,170,0.45)', endpointReached: false }
          : { colour: 'colourless (MnO4- consumed)', css: 'rgba(240,248,255,0.2)', endpointReached: false };
      }
      const intensity = Math.min(1, 0.3 + excessCm3 / 2);
      return {
        colour: excessCm3 <= 0.5 ? 'first permanent pale pink' : 'pink/purple (excess MnO4-)',
        css: `rgba(255,80,180,${intensity.toFixed(2)})`, endpointReached: true,
      };
    }
    if (plan.family === 'dichromateRedox') {
      if (volumeAddedCm3 < vEq) {
        return { colour: 'green (Cr3+ forming)', css: 'rgba(60,170,90,0.55)', endpointReached: false };
      }
      return { colour: 'violet-blue (diphenylamine endpoint, simplified model)', css: 'rgba(110,80,200,0.7)', endpointReached: true };
    }
    const c = indicatorColour(plan.indicator, pH);
    // Endpoint reached when the indicator has crossed its transition midpoint
    // in the direction of titration.
    const ind = INDICATORS[plan.indicator];
    const midpoint = (ind.transition[0] + ind.transition[1]) / 2;
    const pHStart = phAtVolume({
      analyte, titrant, analyteConcentration: trueConcentration,
      analyteVolumeCm3: plan.analyteVolumeCm3, titrantConcentration: plan.titrantConcentration, titrantVolumeCm3: 0,
    });
    const endpointReached = pHStart < midpoint ? pH >= midpoint : pH <= midpoint;
    return { ...c, endpointReached };
  }

  function getState() {
    let pH = null;
    if (plan.family !== 'permanganateRedox' && plan.family !== 'dichromateRedox') {
      pH = phAtVolume({
        analyte, titrant, analyteConcentration: trueConcentration,
        analyteVolumeCm3: plan.analyteVolumeCm3, titrantConcentration: plan.titrantConcentration,
        titrantVolumeCm3: volumeAddedCm3,
      });
    }
    const colour = flaskColour(pH);
    const buretteUsedThisFill = volumeAddedCm3 - refillCount * 50;
    return {
      family: plan.family,
      volumeAddedCm3: Number(volumeAddedCm3.toFixed(2)),
      buretteReadingCm3: Number(buretteUsedThisFill.toFixed(2)),
      buretteRemainingCm3: Number((50 - buretteUsedThisFill).toFixed(2)),
      refillCount,
      flaskVolumeCm3: Number((plan.analyteVolumeCm3 + volumeAddedCm3).toFixed(2)),
      pH: pH == null ? null : Number(pH.toFixed(2)),
      flaskColour: colour.colour,
      flaskCss: colour.css,
      endpointReached: colour.endpointReached,
      indicator: plan.indicator,
      events: [...events],
    };
  }

  return {
    blocked: false, valid: true, plan,
    addTitrant(deltaCm3) {
      const d = Number(deltaCm3);
      if (!Number.isFinite(d) || d <= 0) throw new Error('Titrant addition must be a positive volume in cm3.');
      volumeAddedCm3 += d;
      while (volumeAddedCm3 - refillCount * 50 > 50) {
        refillCount += 1;
        events.push({ type: 'burette_refilled', refillCount });
      }
      events.push({ type: 'titrant_added', deltaCm3: d, volumeAddedCm3: Number(volumeAddedCm3.toFixed(2)) });
      return getState();
    },
    recordEvent(event) {
      events.push(event);
      // Bounded log: a long session must not grow memory without limit.
      if (events.length > 4000) events.splice(1, 500);
      return getState();
    },
    // Persistence restore (reload-mid-titration): exact closure state.
    restoreState(saved) {
      if (!saved || typeof saved !== 'object') return getState();
      volumeAddedCm3 = Math.max(0, Number(saved.volumeAddedCm3) || 0);
      refillCount = Math.max(0, Math.floor(Number(saved.refillCount) || 0));
      if (Array.isArray(saved.events) && saved.events.length) {
        events.length = 0;
        events.push(...saved.events.slice(-4000));
      }
      return getState();
    },
    getState,
    // Scoring-only accessors: the student-facing state never exposes these.
    equivalenceTitreForScoring() { return vEq; },
    trueConcentrationForScoring() { return trueConcentration; },
    resetAliquot() {
      volumeAddedCm3 = 0;
      refillCount = 0;
      events.push({ type: 'aliquot_reset' });
      return getState();
    },
  };
}

// Full request pipeline: safety gate → validation → assembly.
// A blocked request returns the exact refusal with zero solver/assembly calls.
export function processRequest(input) {
  const gate = safetyGate(input?.requestText ?? '');
  if (gate.blocked) return { blocked: true, message: SAFETY_REFUSAL };
  return createSession(input);
}

// ---------------------------------------------------------------------------
// Titre, concordance and calculation functions
// ---------------------------------------------------------------------------
export function averageConcordantTitres(titresCm3) {
  const titres = (titresCm3 ?? []).map(Number).filter((t) => Number.isFinite(t) && t > 0);
  if (titres.length === 0) return { average: null, concordant: [], excluded: [], isConcordant: false };
  const sorted = [...titres].sort((a, b) => a - b);
  // Concordant = within ±0.10 cm3 of each other (largest cluster with range ≤ 0.10).
  let best = [sorted[0]];
  for (let i = 0; i < sorted.length; i += 1) {
    const cluster = sorted.filter((t) => t >= sorted[i] && t - sorted[i] <= 0.10 + 1e-9);
    if (cluster.length > best.length) best = cluster;
  }
  const concordant = best;
  const excluded = sorted.filter((t) => !concordant.includes(t) || concordant.indexOf(t) !== sorted.indexOf(t));
  // Recompute excluded robustly for duplicates.
  const remaining = [...sorted];
  for (const t of concordant) remaining.splice(remaining.indexOf(t), 1);
  const average = concordant.reduce((s, t) => s + t, 0) / concordant.length;
  return {
    average: Number(average.toFixed(4)),
    concordant, excluded: remaining,
    isConcordant: concordant.length >= 2,
  };
}

export function calculateConcentrationMolDm3({ titreCm3, titrantConcentration, analyteVolumeCm3, ratio }) {
  // moles(titrant) = Ct·Vt; moles(analyte) = moles(titrant)/ratio; c = n/Va.
  return (titrantConcentration * titreCm3) / (ratio * analyteVolumeCm3);
}

export function concentrationGdm3(molDm3, molarMass) {
  return molDm3 * molarMass;
}

export function standardSolutionConcentration({ massG, molarMass, volumeCm3 }) {
  return massG / molarMass / (volumeCm3 / 1000);
}

export function percentagePurity({ titreCm3, titrantConcentration, analyteVolumeCm3, ratio, molarMass, sampleMassG, solutionVolumeCm3 }) {
  const conc = calculateConcentrationMolDm3({ titreCm3, titrantConcentration, analyteVolumeCm3, ratio });
  const totalMoles = conc * (solutionVolumeCm3 / 1000);
  const pureMassG = totalMoles * molarMass;
  return { concentrationMolDm3: conc, pureMassG, purityPercent: (pureMassG / sampleMassG) * 100 };
}

export function waterOfCrystallisation({ titreCm3, titrantConcentration, analyteVolumeCm3, ratio, anhydrousMolarMass, sampleMassG, solutionVolumeCm3 }) {
  const conc = calculateConcentrationMolDm3({ titreCm3, titrantConcentration, analyteVolumeCm3, ratio });
  const totalMoles = conc * (solutionVolumeCm3 / 1000);
  const hydratedMolarMass = sampleMassG / totalMoles;
  const waters = (hydratedMolarMass - anhydrousMolarMass) / 18.015;
  return { concentrationMolDm3: conc, hydratedMolarMass, waters, watersRounded: Math.round(waters) };
}

// ---------------------------------------------------------------------------
// Scoring (deterministic rubric; the AI copilot explains, never grades)
// ---------------------------------------------------------------------------
export function scoreIndicator(plan, indicatorUsed) {
  const result = indicatorSuitability({
    analyte: SUBSTANCES[plan.analyte], titrant: SUBSTANCES[plan.titrant],
    analyteConcentration: plan.analyteConcentrationForScoring ?? 0.1,
    analyteVolumeCm3: plan.analyteVolumeCm3, titrantConcentration: plan.titrantConcentration,
    ratio: plan.ratio, family: plan.family, indicator: indicatorUsed,
  });
  return { score: result.suitable ? 1 : 0, max: 1, suitable: result.suitable, feedback: result.reason };
}

export function scoreTitre(studentTitreCm3, equivalenceTitreCm3Value) {
  const error = studentTitreCm3 - equivalenceTitreCm3Value;
  const abs = Math.abs(error);
  let score;
  let feedback;
  if (abs <= 0.10) { score = 1; feedback = 'Titre within ±0.10 cm3 of equivalence — excellent endpoint technique.'; }
  else if (abs <= 0.30) { score = 0.7; feedback = 'Close to equivalence; add titrant drop-by-drop nearer the endpoint.'; }
  else if (error > 0) { score = 0.3; feedback = `Overshoot of ${error.toFixed(2)} cm3 past the endpoint; slow to single drops as the colour begins to linger.`; }
  else { score = 0.3; feedback = `Stopped ${abs.toFixed(2)} cm3 before the endpoint; the colour change was not yet permanent.`; }
  return { score, max: 1, errorCm3: Number(error.toFixed(2)), overshootCm3: error > 0 ? Number(error.toFixed(2)) : 0, feedback };
}

export function scoreConcordance(titresCm3, studentAverageCm3) {
  const { average, concordant, excluded, isConcordant } = averageConcordantTitres(titresCm3);
  if (average == null) return { score: 0, max: 1, feedback: 'No titres recorded.' };
  const studentUsedAll = Math.abs(studentAverageCm3 - (titresCm3.reduce((s, t) => s + t, 0) / titresCm3.length)) < 1e-6;
  if (excluded.length > 0 && studentUsedAll) {
    return { score: 0.3, max: 1, average, concordant, excluded, feedback: 'Non-concordant titres were averaged in. Average only titres within ±0.10 cm3 of each other.' };
  }
  if (Math.abs(studentAverageCm3 - average) <= 0.01) {
    return { score: 1, max: 1, average, concordant, excluded, feedback: isConcordant ? 'Correct average of concordant titres.' : 'Average matches, but at least two concordant titres are needed for full credit.' };
  }
  return { score: 0.5, max: 1, average, concordant, excluded, feedback: `Average should be ${average.toFixed(2)} cm3 from the concordant titres.` };
}

export function evaluateProcedure(events, family) {
  const errors = [];
  const has = (type) => events.some((e) => e.type === type);
  if (has('burette_rinsed_with_water')) errors.push({ code: 'burette-water-rinse', feedback: 'Rinsing the burette with water dilutes the titrant; rinse with the titrant itself.' });
  if (has('funnel_left_in')) errors.push({ code: 'funnel-left-in', feedback: 'The funnel was left in the burette; drips from it falsify the titre. Remove it before titrating.' });
  if (has('air_bubble_not_expelled')) errors.push({ code: 'air-bubble', feedback: 'An air bubble in the burette jet was not expelled; it inflates the titre.' });
  if (has('pipette_rinsed_with_water')) errors.push({ code: 'pipette-water-rinse', feedback: 'Rinse the pipette with the analyte solution, not water, or the aliquot is diluted.' });
  if (family === 'permanganateRedox' && has('indicator_added')) errors.push({ code: 'kmno4-indicator', feedback: 'KMnO4 is self-indicating; adding an indicator is an error.' });
  if (family === 'permanganateRedox' && has('meniscus_read_bottom')) errors.push({ code: 'kmno4-meniscus', feedback: 'Dark KMnO4 is read at the top of the meniscus, not the bottom.' });
  if (has('no_swirl_near_endpoint')) errors.push({ code: 'swirl-gap', feedback: 'Swirl continuously near the endpoint so the colour change is seen at the true volume.' });
  return { errors, score: Math.max(0, 1 - errors.length * 0.2), max: 1 };
}

export function scoreCalculation({ studentConcentration, titreCm3, titrantConcentration, analyteVolumeCm3, ratio }) {
  const expected = calculateConcentrationMolDm3({ titreCm3, titrantConcentration, analyteVolumeCm3, ratio });
  const relError = Math.abs(studentConcentration - expected) / expected;
  if (relError <= 0.005) return { score: 1, max: 1, expected, feedback: 'Calculation correct, including the stoichiometric ratio.' };
  // Detect the classic ratio error (e.g. forgetting H2SO4 1:2 or carbonate 2H+).
  const noRatio = calculateConcentrationMolDm3({ titreCm3, titrantConcentration, analyteVolumeCm3, ratio: 1 });
  if (ratio !== 1 && Math.abs(studentConcentration - noRatio) / noRatio <= 0.005) {
    return { score: 0.3, max: 1, expected, feedback: `Stoichiometric ratio missed: this reaction needs ratio ${ratio} (e.g. H2SO4 1:2 or carbonate 2H+), giving ${expected.toFixed(4)} mol/dm3.` };
  }
  return { score: 0.4, max: 1, expected, feedback: `Expected ${expected.toFixed(4)} mol/dm3 from your titre; check moles, ratio and units.` };
}

// pH curve for the learning overlay (not a pH-meter mode in V1).
export function titrationCurve(input, points = 41) {
  const validation = validateQuestion(input);
  if (!validation.valid) return { valid: false, errors: validation.errors ?? [] };
  const analyte = SUBSTANCES[input.analyte];
  const titrant = SUBSTANCES[input.titrant];
  const trueConcentration = Number(input.trueConcentration);
  const vEq = equivalenceTitreCm3({
    analyteConcentration: trueConcentration, analyteVolumeCm3: input.analyteVolumeCm3,
    titrantConcentration: validation.plan.titrantConcentration, ratio: validation.ratio,
  });
  const curve = [];
  for (let i = 0; i < points; i += 1) {
    const v = (2 * vEq * i) / (points - 1);
    const pH = validation.family.includes('Redox') ? null : phAtVolume({
      analyte, titrant, analyteConcentration: trueConcentration,
      analyteVolumeCm3: input.analyteVolumeCm3,
      titrantConcentration: validation.plan.titrantConcentration, titrantVolumeCm3: v,
    });
    curve.push({ volumeCm3: Number(v.toFixed(2)), pH: pH == null ? null : Number(pH.toFixed(2)) });
  }
  return { valid: true, equivalenceTitreCm3: vEq, curve };
}

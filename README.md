# Universal AI Laboratory

An immersive virtual chemistry laboratory where a student performs WAEC-style
titration practicals on a 3D bench — manipulating the conical flask with real
hand gestures tracked by the camera, with a full touch fallback — while a
deterministic chemistry engine computes pH, indicator colour and the endpoint
from real equilibrium chemistry, scores procedure and hand technique against a
rubric, and an AI copilot tutors from the live session state.

Built for **GenHacks** (V1, closes 26 Dec 2026) and **Cosmo Hacks** (expanded
V2). Fresh code only; no code reused from earlier projects. The governing
spec is Prince's Universal AI Laboratory Master Blueprint v2; V1 is scoped to
titration practicals that handle any question within the supported families.

## Status — Full V1 (19 Dec 2026)

- ✅ Deterministic titration engine (`src/engine.js`): charge-balance pH
  solver, indicator colour from computed pH, KMnO4 self-indicating endpoint,
  hidden true concentration, concordance/calculation functions, UPS-lite
  validation, Section 17 safety gate.
- ✅ Three.js 3D bench (`src/bench3d.js`): procedural burette + stand,
  pipette, conical flask, wash bottle and indicator bottle; liquid levels,
  meniscus zoom view, engine-driven colour, orbit-limited camera, click to
  select apparatus. A 2D canvas bench remains as the no-WebGL fallback.
- ✅ MediaPipe hand-tracking (`src/handtracking.js`, `src/gestures.js`):
  pinch-grab the flask, circular motion to swirl, tilt to pour, point to
  select; ghost-hand overlay, calibration-lite reach zone, pinch
  sensitivity, negotiated camera settings, lighting/confidence indicators.
  The burette tap stays touch-controlled (stream / drop / single-drop)
  because a single camera cannot judge fine tap depth honestly.
- ✅ Procedure state machine + scoring: 9-step rail with live completion,
  mistake interventions that explain the consequence and stay recorded,
  technique scoring (swirl continuity, overshoot, reading precision),
  results card with rubric breakdown and calculation walkthrough, lab
  notebook with concordant averaging, pH-curve learning overlay, session
  timeline with scoring overlay, JSON export and print view.
- ✅ Question builder: 10 WAEC-style presets, structured custom form, and a
  natural-language request box parsed deterministically into a UPS-lite plan
  with a confirmation screen. Unsupported families explain themselves and
  offer the nearest supported alternative; disallowed requests return the
  exact Section 17 refusal with zero solver calls.
- ✅ AI copilot (`src/copilot.js` + `worker/ai-proxy.js`): state-aware tutor
  over semantic session events. With a Worker endpoint configured it calls
  Muse Spark through a Cloudflare Worker; otherwise a local rule-based
  tutor answers so the demo never fails. The copilot never grades — the
  deterministic rubric does.
- ✅ Offline: service worker caches the app shell and the CDN runtime after
  first load; installable web-app manifest.
- ⏳ Real-device proof: hand-tracking on Prince's Infinix phone + laptop is
  the next gate. VM/Node tests do not prove phone behaviour.

## Run it

Serve the folder over HTTP (ES modules and the service worker need it):

```bash
cd universal-ai-laboratory
python3 -m http.server 8000
# open http://localhost:8000
```

Tests and audit (Node 18+):

```bash
node --test tests/*.test.mjs   # full suite
node tools/audit.mjs           # syntax, DOM ids, CDN checks, app-output proof
```

**First-load data size:** the app shell is ~150 KB. The first load also
downloads the Three.js + MediaPipe runtime from official CDNs — Three.js
0.160.0 module 670,681 bytes; MediaPipe tasks-vision 0.10.14 bundle
136,870 bytes + WASM 9,423,986 + JS 209,826 bytes; hand_landmarker.task
(float16) 7,819,105 bytes — **≈18.3 MB total**, cached by the service
worker afterwards so later sessions work offline. Camera video is processed
locally in the browser and never uploaded.

## Hand-control guide

1. In the Camera Centre, pick your camera and tap **Start hand-tracking**.
   Allow camera permission; the negotiated resolution/FPS is shown.
2. **Pinch** (thumb tip to index tip) inside the bench area to grab the
   conical flask. Move your hand to carry it.
3. **Circle** your hand while holding the flask to swirl — the engine counts
   swirls for technique scoring, exactly like the touch Swirl button.
4. **Tilt** your hand past ~35° while holding the flask to pour (completes
   the pipette transfer step).
5. **Point** (index extended) to select apparatus.
6. **Release** the pinch to set the flask back on the bench.
7. Use **Calibrate reach zone** once: sweep your hand to the corners of your
   comfortable reach, then finish. Adjust pinch sensitivity if grabs feel
   too eager or too stiff.
8. The burette tap is touch-only by design: Stream / Drop / Single drop.
   Every hand action has a touch equivalent, so the practical always works
   without a camera.

## How it works

One deterministic engine covers every supported family, so a new question is
data (UPS-lite JSON — see `examples/ups-lite-ethanoic.json`), not new code:

- **Stoichiometry** — reaction ratios including H2SO4 1:2, carbonate 2H+,
  KMnO4:oxalate 2:5, KMnO4:Fe2+ 1:5, dichromate:Fe2+ 1:6.
- **Charge-balance pH solver** — strong/weak acids and bases, diprotic
  systems (H2SO4, oxalic acid, carbonate), solved by bisection at 25 °C.
- **Indicator colour from computed pH** vs the indicator's transition range;
  suitability is judged against the steep pH jump at equivalence, so a wrong
  indicator is scored as a real technique error.
- **KMnO4 self-indicating endpoint** — purple → colourless, first permanent
  pale pink from excess MnO4−. Dichromate uses a simplified diphenylamine
  colour model (assumption labelled in the UI).
- **Hidden true concentration** — held in a closure; the student's titre
  determines their calculated value. Student-facing state, exports before
  scoring, and copilot snapshots never expose it.
- **Calculations** — concentration in mol/dm3 and g/dm3, percentage purity,
  water of crystallisation, standard-solution preparation.
- **Concordance** — only titres within ±0.10 cm3 of each other are averaged.
- **UPS-lite validation** — units, 0.01–2.0 mol/dm3 range, 50 cm3 burette
  (a refill step is added when the predicted titre exceeds one fill),
  indicator suitability.
- **Safety gate (blueprint Section 17)** — runs before classification,
  assembly, or any model call. Disallowed requests return exactly
  "Sorry, I can't help with your request." with zero solver/assembly calls
  (proven by test). Legitimate curriculum chemistry is never blocked for
  mentioning hazardous substances at syllabus level.

## Supported titration families (V1)

1. Strong acid – strong base (e.g. HCl/NaOH, H2SO4/NaOH)
2. Weak acid – strong base (e.g. ethanoic acid/NaOH, oxalic acid/NaOH)
3. Strong acid – weak base (e.g. HCl/ammonia, HCl/Na2CO3 to the
   methyl-orange endpoint)
4. Redox — permanganate (KMnO4 vs oxalic acid, KMnO4 vs Fe2+)
5. Redox — dichromate (K2Cr2O7 vs Fe2+)
6. Determination variants: unknown concentration, percentage purity,
   water of crystallisation, standard-solution preparation

## Unsupported in V1 (the app says so and offers the nearest alternative)

Weak acid–weak base quantitative titration (no sharp endpoint — scientifically
unsuitable), iodometric/thiosulfate with starch timing,
precipitation/argentometric, non-aqueous, potentiometric/conductometric
(the pH curve is a learning overlay only), back titration. These are
Cosmo v2 candidates. The app never invents chemistry.

## Verified engine examples (regression tests)

| System | Titre | Equivalence pH |
|---|---|---|
| 25.0 cm3 0.100 M NaOH vs 0.100 M HCl | 25.00 cm3 | 7.00 |
| 25.0 cm3 0.0850 M ethanoic acid vs 0.100 M NaOH | 21.25 cm3 | 8.70 |
| 25.0 cm3 0.100 M NH3 vs 0.100 M HCl | 25.00 cm3 | 5.28 |
| 25.0 cm3 0.0500 M oxalic acid vs 0.0200 M KMnO4 | 25.00 cm3 | — |
| 25.0 cm3 0.100 M Fe2+ vs 0.0167 M K2Cr2O7 | 24.95 cm3 | — |
| 25.0 cm3 0.0500 M Na2CO3 vs 0.100 M HCl | 25.00 cm3 | — |
| 23.40 cm3 0.100 M HCl on 25.0 cm3 NaOH | 0.0936 mol/dm3 | — |

## AI-use disclosure

- **Deterministic core**: all chemistry, scoring and colour behaviour is
  computed by the hand-written engine in `src/engine.js` — no AI model sets
  numbers, grades, or invents chemistry.
- **MediaPipe Hands (ML library)**: hand-landmark tracking uses Google's
  MediaPipe Tasks Vision Hand Landmarker (Apache-2.0), loaded at runtime
  from the official CDN. Inclusion follows the project blueprint (Section 8
  vision pipeline, Section 11 stack, Section 16 sources name MediaPipe
  Tasks Vision). Gesture recognition on top of the landmarks is original
  code in `src/gestures.js`, unit-tested on synthetic sequences.
- **Three.js (library)**: 3D rendering uses Three.js 0.160.0 (MIT) from
  jsDelivr; all apparatus geometry is procedural and original.
- **Muse copilot (model route)**: when the project owner deploys
  `worker/ai-proxy.js` and configures its endpoint in the app, copilot
  hints are generated by Muse Spark (`muse-spark-1.3`) from a
  semantic session snapshot (no hidden truth, no camera data). The Worker
  runs the Section 17 safety gate before any model call. Without the
  Worker, a local rule-based tutor answers instead. Either way the
  deterministic rubric remains the grader.
- **Development assistance**: AI tooling assisted with code drafting during
  the hackathon build window; all chemistry results are verified by the
  regression tests in `tests/`.

## Copilot Worker deployment (project owner's steps)

1. `npx wrangler deploy --config worker/wrangler.toml`
2. In the Cloudflare dashboard for the deployed Worker, add a secret named
   `META_MODEL_API_KEY` holding the existing shared Muse key value.
   Never create a new key; never commit any key to this repo. Verify the
   secret is listed by name after saving.
3. Paste `https://<your-worker>.workers.dev/copilot` into the app's
   copilot endpoint field.

Until then the local fallback tutor answers every copilot request.

## Demo script outline (≤3 minutes)

1. **Problem (20 s)**: students without equipped labs cannot practise
   titration technique; click-based simulators never watch their hands.
2. **Ask (20 s)**: type "Determine the concentration of ethanoic acid using
   0.100 mol/dm3 sodium hydroxide" — the confirmation screen shows the
   parsed plan; build the bench.
3. **Hands on (70 s)**: pinch-grab the flask, swirl by circling, add
   titrant by touch drops, meniscus zoom reading, first permanent pale
   pink; record two concordant titres.
4. **Copilot + scoring (40 s)**: ask the copilot why the indicator suits;
   finish and show the rubric breakdown and calculation walkthrough.
5. **Any question (30 s)**: switch to the KMnO4 preset — same bench, same
   gestures, self-indicating endpoint, top-of-meniscus rule. Close on the
   unsupported-family honesty and the Cosmo v2 expansion (MLS practicals).

## First-commit pack (prepared for approval, not yet pushed)

Repository: `princeemma687-blip/universal-ai-laboratory` (created by Prince,
2026-12-19 20:10 WAT, inside the build window).

Files: `README.md`, `index.html`, `package.json`, `.gitignore`,
`manifest.webmanifest`, `sw.js`, `icons/icon.svg`,
`src/engine.js`, `src/bench.js`, `src/bench3d.js`, `src/gestures.js`,
`src/parser.js`, `src/copilot.js`, `src/handtracking.js`, `src/app.js`,
`src/styles.css`, `tests/engine.test.mjs`, `tests/gestures.test.mjs`,
`tests/parser.test.mjs`, `tests/copilot.test.mjs`,
`tests/procedure.test.mjs`, `tools/audit.mjs`,
`examples/ups-lite-ethanoic.json`, `worker/ai-proxy.js`,
`worker/wrangler.toml`.

Suggested commit message:
`V1: hand-tracked 3D titration laboratory with deterministic engine and AI copilot`

## Safety

Virtual-only laboratory. No real chemicals are handled, and per-substance
hazard notes are shown in the app. The Section 17 safety gate is
launch-blocking and covered by red-team and false-positive tests.

## Licence

To be decided by the project owner before public release beyond the
hackathon submission. Third-party libraries keep their own licences
(MediaPipe Apache-2.0, Three.js MIT) and load from their official CDNs.

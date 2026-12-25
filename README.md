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

## Status — V1.0.5 (25 Dec 2026)

Laptop-first build (Windows installer is the priority deliverable):
- ✅ Voice control of the practical: "grab the flask", "release",
  "rinse burette", "fill burette", "next step", "stream", "drop",
  "stop", "swirl", "record titre", "finish and score", apparatus
  selection by name. Spoken recognition runs in Chrome/Edge; inside
  the installed desktop app there is no speech service, so the app
  says so plainly and a typed command box runs the identical commands.
- ✅ Touch + mouse: press-drag-release moves the flask, pipette,
  indicator and wash bottles with the same grab feedback as hand
  mode; tap/click selects; press-and-hold the burette runs titrant.
  Vertical finger drags still scroll the page on phones.
- ✅ Data honesty in-app: practical, hand tracking, dragging and
  typed commands work fully offline; data is used only for optional
  sign-in sync, AI copilot answers, and spoken commands in a browser.
- Includes the unpushed v1.0.4 work: small virtual hand on the bench,
  close-to-grab / open-to-release with plain-language feedback
  ("you have grabbed the conical flask"), guided hand-only titration
  to reading/results, adaptive tracking performance, and a copyable
  "Report a problem" log.

## Status — V1.0.3 (22 Dec 2026)

Fix build from Prince's real-phone verdict on v1.0.2:
- ✅ Android Google sign-in opens the live web app in the phone's real
  browser via a native bridge (Google blocks sign-in inside embedded app
  browsers); web popup/redirect flow unchanged, signed-out mode complete.
- ✅ Bench tab scrolls on phones (vertical swipe scrolls the page, sideways
  drag orbits; content clears the dock/tab bar), and app content sits
  below the status bar via system window insets + safe-area padding.
- ✅ Privacy camera view always on: raw video is never displayed — only
  the hand skeleton on a clean backdrop. During a practical there is no
  self-video on the bench at all; gestures apply directly, with a small
  gesture-status pill. Bench has a Start gesture control button.
- ✅ Smoother tracking: One Euro landmark filter, ~30 fps pacing, 960x540
  capture, GPU with CPU fallback.
- ✅ Plain-language UI: no library/infrastructure names in app copy
  (credits remain here in the README). Polish pass on tabs/buttons/cards.

## Status — V1.0.2 (20 Dec 2026)

- ✅ Tabbed laboratory: Studio, Bench, Camera, Notebook, Teacher and Results
  tabs (bottom tab bar on phones, sticky top tabs on wider screens); each tab
  shows only its own screen. The Bench tab keeps the layout switcher
  (Split / Bench / Camera / Notebook companion panels).
- ✅ Light theme by default with a dark-mode toggle (persisted); the 3D bench,
  2D fallback and instrument canvases follow the theme.
- ✅ Accounts + cloud storage (Firebase, free Spark plan): Google sign-in,
  per-user Firestore sessions/results (`users/{uid}/sessions/current`,
  `users/{uid}/results/{id}`) with owner-only rules. The app is fully usable
  signed-out on localStorage; signing in merges the newest session and never
  loses local data. To activate: paste the Firebase web config into
  `src/firebase-config.js` and set owner-only Firestore rules:
  `match /users/{uid}/{document=**} { allow read, write: if request.auth != null && request.auth.uid == uid; }`
- ✅ Packaged builds bundle the MediaPipe/Three.js runtime locally (offline
  hand-tracking, no first-load download); the web build loads the same
  runtime from official CDNs and caches it after first load.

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
- ✅ Teacher/Author Studio logic (`src/teacher.js`): 8-dimension blueprint
  rubric with validated weights, assignment codes, class-table import of
  student session exports, reflection scoring and question classification
  labels — pure modules, unit-tested, ready for the Studio UI panel.
- ✅ Voice commands (`src/voice.js`): phrase parser for bench commands
  (drop, single drop, stream, stop, swirl, record titre, hint, new
  aliquot) plus a guarded Web Speech helper; touch/hand always remain.
- ✅ Asset factory (`tools/asset-factory.mjs`): generates
  `src/assets-manifest.js` (apparatus geometry, labels, licence and
  provenance) from the bench's real parameters; the 3D bench consumes it.
- ✅ Phone companion camera (`src/signaling.js`, `src/fusion.js`,
  `src/qr.js`, `companion.html`): laptops without a camera borrow a phone
  camera over WebRTC — QR + 6-character pairing code, SDP/ICE exchange
  through the Worker's `/signal` routes (KV, 10-minute codes), and
  two-camera confidence fusion with hand-loss fallback. Live two-device
  proof and the KV deploy are the project owner's next steps.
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

## Phone companion (laptop without camera)

Laptops without a camera can borrow a phone camera over WebRTC:

1. The lab generates a 6-character pairing code (`src/signaling.js`) and
   shows it as a QR code (`src/qr.js`), with the pairing link and code
   also shown as text.
2. Scan the QR with the phone, or open the link and type the code. The
   phone opens `companion.html`, picks front or back camera, and taps
   **Start phone camera**.
3. The phone streams video peer-to-peer to the laptop, where it feeds
   the same MediaPipe hand-tracking pipeline as a local camera. When two
   cameras are present, confidence fusion (`src/fusion.js`) drives the
   bench from the higher-confidence hand each frame and falls back to
   the other camera when one loses the hand; each camera keeps its own
   reach-zone calibration.

Pairing codes use an unambiguous alphabet (A–Z, 2–9; never 0/O/1/I) and
expire after 10 minutes. SDP/ICE exchange goes through the Worker's
`/signal` routes; video itself never touches the Worker. If the QR
library CDN is unreachable, the pairing link and code are shown as text
instead, so pairing still works.

**Deploy pack (project owner's steps, after the copilot Worker deploy):**

- KV binding name: `SIGNAL_KV` (see `worker/wrangler.toml`).
- Create the namespace once: `npx wrangler kv namespace create SIGNAL_KV`
  (or Cloudflare dashboard → Workers & Pages → KV → Create namespace),
  paste the returned id into `worker/wrangler.toml`, and redeploy.
- Routes: `POST|GET /signal/:code/offer`, `POST|GET /signal/:code/answer`,
  `POST|GET /signal/:code/ice/:role` (`host` = phone, `guest` = laptop).
- Without the binding the signal routes return 503 and the copilot is
  unaffected; the touch fallback always works.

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

## Teacher/Author Studio (`src/teacher.js`)

Pure logic for the teacher workflow (the Studio panel UI wires these
functions to form fields; no DOM lives in the module):

- **8-dimension rubric** — preparation, procedure, interaction,
  measurement, reasoning, safety, result, reflection. Teachers set a
  weight per dimension (0–1, summing to 1; an auto-normalize option
  rescales a near-miss sum and says so). A dimension with no score (for
  example no reflection written) is excluded and the remaining weights
  re-normalize — it is never silently scored 0.
- **Bench → blueprint mapping**: preparation ← indicator choice;
  procedure ← procedure; interaction ← technique (swirl/overshoot/reading);
  measurement ← mean(titre, concordance); reasoning ← calculation;
  safety ← 1 − 0.2 per recorded mistake; result ← accuracy;
  reflection ← reflection score (excluded until one exists).
- **Assignments**: `createAssignment` validates the plan against the
  engine's substance/indicator registries and emits a base64url
  assignment code; `parseAssignmentCode` verifies kind, version, plan,
  weights and a checksum, rejecting edited/corrupted codes. Honest
  limit: the checksum is tamper-evidence, not authentication, and a
  teacher true concentration inside a code is readable by anyone who
  decodes it — treat codes as classroom handouts, or omit the teacher
  value to use the generated practice concentration.
- **Class import**: `importStudentSessions` reads students' exported
  session JSON files into a class table (per-student totals, per-dimension
  averages, class mean/median). Malformed files are reported per file and
  never abort the import; sessions exported before scoring are listed
  without a total and excluded from class totals.
- **Reflection scoring**: deterministic and keyword-based (length plus
  mistake/change/reasoning keyword categories). It checks that technique
  points were mentioned; it does not judge sincerity or correctness, and
  its feedback says so. The teacher remains the grader of reflections.
- **Classification labels**: `classificationLabels` turns a parsed
  question into its family, aim and technique tags (e.g. KMnO4 →
  self-indicating, redox colour endpoint, meniscus top-reading;
  carbonate → 2H+ carbonate, methyl-orange endpoint).

## Voice commands (`src/voice.js`)

Say or type: **grab the flask · release · rinse burette · fill
burette · next step · stream · drop · stop · swirl · record titre ·
finish and score · hint · new aliquot**. The parser is
case/punctuation tolerant, prefers the longest matching phrase
("single drop" never becomes "drop", "drop it" releases instead of
adding titrant), always lets stop win ("stop the stream" stops), and
returns no command for unrecognized speech instead of guessing.
Spoken recognition uses the browser's built-in speech service where
available (Chrome/Edge; the vendor may receive the audio, which uses
data). Inside the installed desktop app there is no speech service:
the app says so plainly and the typed command box runs the identical
command layer. Recognition quality varies with browser, microphone
and room noise — the UI shows the recognized command as it acts.

## Asset factory (`tools/asset-factory.mjs`)

```bash
node tools/asset-factory.mjs   # regenerates src/assets-manifest.js
```

The factory extracts the bench's real procedural parameters (burette
dimensions, flask lathe profile, label texts/positions, stand, pipette,
bottles, droplet) and writes `src/assets-manifest.js`: one entry per
apparatus piece with geometry, materials, label texture, and licence /
provenance fields ("Procedural — original code, no external assets").
`src/bench3d.js` consumes the manifest's labels, flask profile and
burette dimensions, so the manifest cannot drift from the rendered
bench; regeneration is idempotent. There are no external models,
textures or fonts anywhere in the app.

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
- **qrcode-generator (library)**: pairing QR codes use
  qrcode-generator 2.0.4 (MIT) from jsDelivr
  (`dist/qrcode.min.mjs`, 22,033 bytes), loaded at runtime by
  `src/qr.js`; a text pairing fallback covers CDN failure.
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

Files: `README.md`, `index.html`, `companion.html`, `package.json`, `.gitignore`,
`manifest.webmanifest`, `sw.js`, `icons/icon.svg`,
`src/engine.js`, `src/bench.js`, `src/bench3d.js`, `src/gestures.js`,
`src/parser.js`, `src/copilot.js`, `src/handtracking.js`, `src/app.js`,
`src/signaling.js`, `src/fusion.js`, `src/qr.js`,
`src/teacher.js`, `src/voice.js`, `src/assets-manifest.js`,
`src/styles.css`, `tests/engine.test.mjs`, `tests/gestures.test.mjs`,
`tests/parser.test.mjs`, `tests/copilot.test.mjs`,
`tests/procedure.test.mjs`, `tests/teacher.test.mjs`,
`tests/voice.test.mjs`, `tests/assets.test.mjs`, `tests/signaling.test.mjs`,
`tests/fusion.test.mjs`, `tests/qr.test.mjs`, `tools/audit.mjs`,
`tools/asset-factory.mjs`,
`examples/ups-lite-ethanoic.json`, `worker/ai-proxy.js`,
`worker/wrangler.toml`.

Suggested commit message:
`V1: hand-tracked 3D titration laboratory with deterministic engine and AI copilot`

## Safety

Virtual-only laboratory. No real chemicals are handled, and per-substance
hazard notes are shown in the app. The Section 17 safety gate is
launch-blocking and covered by red-team and false-positive tests.

## Testing

![Tests](https://github.com/princeemma687-blip/universal-ai-laboratory/actions/workflows/test.yml/badge.svg)

```bash
node --test tests/*.test.mjs   # unit + real-video fixture tests
node tools/audit.mjs           # syntax, DOM ids, safety gate, subpath hosting
```

The recognizer is tuned against freely-licensed real hand videos
(Wikimedia Commons: hand-washing, Ghanaian/Nigerian sign language,
dough-kneading, piano) replayed through the actual MediaPipe pipeline;
representative landmark sequences live in `tests/fixtures/` and are
asserted in `tests/video-fixtures.test.mjs`. MediaPipe is pretrained —
the recognizer (pinch hysteresis, confidence gating, hand-loss grace,
adaptive smoothing) is tuned, the model is not retrained.

Desktop/Android packages: `bash tools/build-packages.sh` builds the
Windows Electron folder + NSIS installer and the Android APK from the
same web bundle (hashes in `release/web-bundle-manifest.json`).

## Licence

To be decided by the project owner before public release beyond the
hackathon submission. Third-party libraries keep their own licences
(MediaPipe Apache-2.0, Three.js MIT, qrcode-generator MIT) and load from
their official CDNs.

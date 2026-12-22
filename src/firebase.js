// Universal AI Laboratory — Firebase layer (Google sign-in + per-user
// Firestore storage on the free Spark plan).
//
// Fail-soft by design: every Firebase call is wrapped so the laboratory
// works fully signed-out on localStorage when the config is missing, the
// network is down, or auth is unavailable (e.g. an embedded WebView where
// Google may refuse OAuth). Signing in never loses local data: the local
// session is merged with the cloud copy by timestamp, newest wins, and a
// newer local session is pushed up.
//
// Data layout (Firestore security rules are owner-only):
//   users/{uid}/sessions/current   live session (bench snapshot + meta)
//   users/{uid}/results/{resultId} completed practical results

import { FIREBASE_CONFIG, isFirebaseConfigured } from './firebase-config.js';

const SDK_BASE = 'https://www.gstatic.com/firebasejs/10.14.1';

// The live web app. Google refuses sign-in inside embedded app browsers
// (disallowed_useragent — Prince's v1.0.2 phone verdict), so inside the
// Android app the sign-in button opens this address in the phone's real
// browser instead, where Google sign-in works and the account syncs.
export const WEB_APP_URL = 'https://princeemma687-blip.github.io/universal-ai-laboratory/';

export const EXTERNAL_SIGNIN_MESSAGE =
  'Opening secure sign-in in your browser — sign in there and your sessions and results sync to your account. This app keeps saving on this device too.';

// True for embedded app browsers (Android WebView and friends), where
// Google sign-in is blocked. Real Chrome/Safari never match.
export function isEmbeddedWebView(userAgent = '', hostname = '') {
  const ua = String(userAgent ?? '');
  if (hostname === 'appassets.androidplatform.net') return true;
  if (/;\s*wv\)/i.test(ua)) return true; // Android WebView marker
  if (/Android/i.test(ua) && /Version\/[\d.]+/i.test(ua) && /Chrome\//i.test(ua)) return true;
  return false;
}

// Decide how the sign-in button behaves in this environment.
// 'external-bridge': Android app bridge opens the system browser.
// 'external-window': embedded browser without a bridge — open a new tab.
// 'popup': normal browser — in-page Google sign-in.
export function signInRoute({ bridge = null, userAgent = '', hostname = '' } = {}) {
  if (bridge && typeof bridge.openExternal === 'function') return 'external-bridge';
  if (isEmbeddedWebView(userAgent, hostname)) return 'external-window';
  return 'popup';
}

export function currentSignInRoute() {
  const bridge = globalThis.AndroidBridge ?? null;
  return signInRoute({
    bridge,
    userAgent: globalThis.navigator?.userAgent ?? '',
    hostname: globalThis.location?.hostname ?? '',
  });
}

// Open the web app for sign-in. Returns true when an external route was
// taken (caller must not also attempt in-page sign-in).
export function openExternalSignIn({ onStatus = () => {} } = {}) {
  const route = currentSignInRoute();
  if (route === 'popup') return false;
  onStatus(EXTERNAL_SIGNIN_MESSAGE);
  try {
    if (route === 'external-bridge') globalThis.AndroidBridge.openExternal(WEB_APP_URL);
    else globalThis.open?.(WEB_APP_URL, '_blank', 'noopener');
  } catch { /* status copy already tells the user where to sign in */ }
  return true;
}

// --- Pure helpers (unit-tested) ---

export function serializeSessionForCloud(localSave, extra = {}) {
  const bench = localSave?.bench ?? null;
  const savedAtMs = Number(localSave?.savedAt) || Date.now();
  return {
    kind: 'ual-cloud-session',
    version: 1,
    updatedAtMs: savedAtMs,
    savedAtIso: new Date(savedAtMs).toISOString(),
    presetId: bench?.preset?.id ?? 'custom',
    presetLabel: bench?.preset?.label ?? 'Custom question',
    titreCount: Array.isArray(bench?.recordedTitres) ? bench.recordedTitres.length : 0,
    bench,
    endpoint: localSave?.endpoint ?? '',
    sensitivity: localSave?.sensitivity ?? '1',
    reflection: extra.reflection ?? '',
    reflectionScore: extra.reflectionScore ?? null,
  };
}

export function resultDocId(completedAtMs) {
  return `r-${Math.max(0, Math.floor(Number(completedAtMs) || 0))}`;
}

export function serializeResultForCloud(exported, completedAtMs = Date.now()) {
  const res = exported?.results ?? null;
  return {
    kind: 'ual-cloud-result',
    version: 1,
    completedAtMs,
    completedAtIso: new Date(completedAtMs).toISOString(),
    presetId: exported?.question?.presetId ?? 'custom',
    family: exported?.question?.family ?? null,
    aim: exported?.question?.aim ?? null,
    titresCm3: exported?.titresCm3 ?? [],
    concordanceAverageCm3: exported?.concordance?.average ?? null,
    calculatedMolDm3: exported?.calculated?.molDm3 ?? null,
    totalPercent: res?.totalPercent ?? null,
    grade: res?.grade ?? null,
    export: exported ?? null,
  };
}

// Decide which session to restore when a user signs in. Newest wins; a
// newer local session is flagged for upload so nothing is ever lost.
export function mergeSessionChoice(localSave, cloudDoc) {
  const local = localSave?.bench ? localSave : null;
  const cloud = cloudDoc?.bench ? cloudDoc : null;
  if (!local && !cloud) return { source: 'none', bench: null, pushLocalUp: false };
  if (!local) {
    return { source: 'cloud', bench: cloud.bench, endpoint: cloud.endpoint ?? '', sensitivity: cloud.sensitivity ?? '1', pushLocalUp: false };
  }
  if (!cloud) return { source: 'local', bench: local.bench, pushLocalUp: true };
  const localMs = Number(local.savedAt) || 0;
  const cloudMs = Number(cloud.updatedAtMs) || 0;
  if (cloudMs > localMs) {
    return { source: 'cloud', bench: cloud.bench, endpoint: cloud.endpoint ?? '', sensitivity: cloud.sensitivity ?? '1', pushLocalUp: false };
  }
  return { source: 'local', bench: local.bench, pushLocalUp: true };
}

// --- Live Firebase wiring (browser only; every step fail-soft) ---

export async function createCloudSync({ onAuthChange = () => {}, onStatus = () => {} } = {}) {
  const unavailable = {
    available: false,
    configured: isFirebaseConfigured(),
    async signIn() {
      // Even when the cloud layer could not start here (offline, embedded
      // browser), the Android app can still open browser sign-in.
      if (openExternalSignIn({ onStatus })) return;
      onStatus(isFirebaseConfigured()
        ? 'Cloud sign-in is unavailable right now. Your work keeps saving on this device.'
        : 'Cloud sign-in is not set up yet. Your work keeps saving on this device.');
    },
    async signOut() {},
    saveSessionDebounced() {},
    async saveSessionNow() {},
    async saveResult() {},
    async loadLatest() { return { session: null, results: [] }; },
  };
  if (!isFirebaseConfigured()) return unavailable;

  let appMod; let authMod; let fsMod;
  try {
    [appMod, authMod, fsMod] = await Promise.all([
      import(/* @vite-ignore */ `${SDK_BASE}/firebase-app.js`),
      import(/* @vite-ignore */ `${SDK_BASE}/firebase-auth.js`),
      import(/* @vite-ignore */ `${SDK_BASE}/firebase-firestore.js`),
    ]);
  } catch {
    return unavailable;
  }

  let auth; let db;
  try {
    const app = appMod.initializeApp(FIREBASE_CONFIG);
    auth = authMod.getAuth(app);
    try {
      db = fsMod.initializeFirestore(app, {
        localCache: fsMod.persistentLocalCache({ tabManager: fsMod.persistentMultipleTabManager() }),
      });
    } catch {
      db = fsMod.getFirestore(app);
    }
  } catch {
    return unavailable;
  }

  const provider = new authMod.GoogleAuthProvider();
  let currentUser = null;
  let saveTimer = null;
  let pendingDoc = null;

  try { await authMod.getRedirectResult(auth); } catch { /* no redirect pending */ }
  authMod.onAuthStateChanged(auth, (user) => {
    currentUser = user;
    try { onAuthChange(user); } catch { /* UI callback must not break auth */ }
  });

  async function writeSession(docData) {
    if (!currentUser || !docData) return;
    try {
      await fsMod.setDoc(fsMod.doc(db, 'users', currentUser.uid, 'sessions', 'current'), docData, { merge: true });
    } catch { /* offline queue / rules: local copy remains the safety net */ }
  }

  return {
    available: true,
    configured: true,
    get user() { return currentUser; },
    async signIn() {
      // Android app / embedded browser: Google blocks sign-in in here, so
      // open the web app in the real browser instead of failing silently.
      if (openExternalSignIn({ onStatus })) return;
      try {
        await authMod.signInWithPopup(auth, provider);
      } catch (err) {
        const code = err?.code ?? '';
        if (['auth/popup-blocked', 'auth/popup-closed-by-user', 'auth/cancelled-popup-request',
          'auth/operation-not-supported-in-this-environment'].includes(code)) {
          try {
            await authMod.signInWithRedirect(auth, provider);
            return;
          } catch { /* fall through to guidance */ }
        }
        if (!openExternalSignIn({ onStatus })) {
          onStatus('Google sign-in could not complete here. Your work keeps saving on this device either way — try again when you are online.');
        }
      }
    },
    async signOut() {
      try { await authMod.signOut(auth); } catch { /* already signed out */ }
    },
    saveSessionDebounced(docData) {
      pendingDoc = docData;
      if (saveTimer) clearTimeout(saveTimer);
      saveTimer = setTimeout(() => { const d = pendingDoc; pendingDoc = null; void writeSession(d); }, 2000);
    },
    async saveSessionNow(docData) {
      if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
      pendingDoc = null;
      await writeSession(docData);
    },
    async saveResult(docData) {
      if (!currentUser || !docData) return;
      try {
        await fsMod.setDoc(fsMod.doc(db, 'users', currentUser.uid, 'results', resultDocId(docData.completedAtMs)), docData);
        onStatus('Result saved to your account.');
      } catch {
        onStatus('Result saved on this device; account save will retry when you are online.');
      }
    },
    async loadLatest() {
      if (!currentUser) return { session: null, results: [] };
      let session = null;
      let results = [];
      try {
        const snap = await fsMod.getDoc(fsMod.doc(db, 'users', currentUser.uid, 'sessions', 'current'));
        if (snap.exists()) session = snap.data();
      } catch { /* offline: local session stands */ }
      try {
        const q = fsMod.query(
          fsMod.collection(db, 'users', currentUser.uid, 'results'),
          fsMod.orderBy('completedAtMs', 'desc'),
          fsMod.limit(20),
        );
        const snaps = await fsMod.getDocs(q);
        results = snaps.docs.map((d) => ({ id: d.id, ...d.data() }));
      } catch { /* results list is best-effort */ }
      return { session, results };
    },
  };
}

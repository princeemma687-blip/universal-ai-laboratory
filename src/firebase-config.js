// Firebase web configuration for the Universal AI Laboratory.
// Project: universal-ai-laboratory (Spark free plan), Google sign-in enabled,
// Firestore in production mode with owner-only rules:
//   match /users/{userId}/{document=**} {
//     allow read, write: if request.auth != null && request.auth.uid == userId;
//   }
// The web apiKey is a public project identifier, not a secret; access is
// controlled by Firebase Auth + those Firestore rules.
export const FIREBASE_CONFIG = {
  apiKey: 'AIzaSyBMiB4CEGOsuhgToVYa5BPP_mZw4bXpXQQ',
  authDomain: 'universal-ai-laboratory.firebaseapp.com',
  projectId: 'universal-ai-laboratory',
  storageBucket: 'universal-ai-laboratory.firebasestorage.app',
  messagingSenderId: '282689597946',
  appId: '1:282689597946:web:da4279c8df5d071a62f443',
};

export function isFirebaseConfigured(config = FIREBASE_CONFIG) {
  if (!config || typeof config !== 'object') return false;
  const required = ['apiKey', 'authDomain', 'projectId', 'appId'];
  return required.every((key) => {
    const value = config[key];
    return typeof value === 'string' && value.trim().length > 0 && !value.includes('TODO');
  });
}

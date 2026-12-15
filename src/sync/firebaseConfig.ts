/**
 * firebaseConfig.ts — PASTE YOUR FIREBASE SETTINGS HERE to turn on co-op.
 *
 * While this is `null`, the game runs in "solo" mode and saves only on this phone.
 * See docs/FIREBASE-SETUP.md for the click-by-click steps.
 *
 * These values are NOT secret passwords. Firebase web settings are meant to be
 * inside the app; the security rules (docs/firestore.rules) are what protect the data.
 *
 * After pasting, it should look like:
 *
 * export const FIREBASE_CONFIG: FirebaseConfig | null = {
 *   apiKey: "AIza....",
 *   authDomain: "haven-1-xxxx.firebaseapp.com",
 *   projectId: "haven-1-xxxx",
 *   storageBucket: "haven-1-xxxx.firebasestorage.app",
 *   messagingSenderId: "1234567890",
 *   appId: "1:1234567890:web:abc123",
 * };
 */
export interface FirebaseConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  storageBucket?: string;
  messagingSenderId?: string;
  appId: string;
}

export const FIREBASE_CONFIG: FirebaseConfig | null = null;

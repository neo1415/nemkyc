/**
 * Firebase app and Auth only. Kept apart from Firestore and Storage (`./config`) so the first page
 * a visitor opens does not download them: Firestore alone is about 600 kB of script (audit P-01).
 * Code that needs `db` or `storage` imports `./config`, which re-exports everything here.
 */
import { initializeApp } from 'firebase/app';
import { getAuth, setPersistence, browserSessionPersistence, connectAuthEmulator } from 'firebase/auth';

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
  measurementId: import.meta.env.VITE_FIREBASE_MEASUREMENT_ID
};

// Fail with a clear message (variable names only, never values) instead of a Firebase error deep
// inside getAuth. main.tsx catches this and shows a plain error page (audit U-01).
const REQUIRED_ENV = {
  VITE_FIREBASE_API_KEY: firebaseConfig.apiKey,
  VITE_FIREBASE_AUTH_DOMAIN: firebaseConfig.authDomain,
  VITE_FIREBASE_PROJECT_ID: firebaseConfig.projectId,
  VITE_FIREBASE_APP_ID: firebaseConfig.appId,
};
const missingEnv = Object.entries(REQUIRED_ENV).filter(([, value]) => !value).map(([name]) => name);
if (missingEnv.length > 0) {
  throw new Error(`Firebase configuration is missing: ${missingEnv.join(', ')}`);
}

const app = initializeApp(firebaseConfig);

export const auth = getAuth(app);

// Session persistence: the user signs in again when the tab or browser closes.
setPersistence(auth, browserSessionPersistence).catch((error) => {
  console.error('Error setting auth persistence:', error);
});

/** Local development against the Firebase emulators (off unless explicitly enabled). */
export const EMULATOR_HOST =
  import.meta.env.VITE_USE_FIREBASE_EMULATORS === 'true'
    ? import.meta.env.VITE_FIREBASE_EMULATOR_HOST || '127.0.0.1'
    : null;

/** Emulator ports can be moved so several emulator copies run side by side; defaults are the emulator's. */
export const emulatorPort = (name: string, fallback: number) => Number(import.meta.env[name]) || fallback;

if (EMULATOR_HOST) {
  connectAuthEmulator(auth, `http://${EMULATOR_HOST}:${emulatorPort('VITE_AUTH_EMULATOR_PORT', 9099)}`, { disableWarnings: true });
}

export default app;

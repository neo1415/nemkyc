
import { initializeApp } from 'firebase/app';
import { getAuth, setPersistence, browserSessionPersistence, connectAuthEmulator } from 'firebase/auth';
import { getFirestore, connectFirestoreEmulator } from 'firebase/firestore';
import { getStorage, connectStorageEmulator } from 'firebase/storage';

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

// Initialize Firebase
const app = initializeApp(firebaseConfig);

// Initialize Firebase services
export const auth = getAuth(app);

// Set session persistence - user must log in again when tab/browser closes
setPersistence(auth, browserSessionPersistence)
  .then(() => {
    console.log('Firebase auth persistence set to SESSION (clears on tab close)');
  })
  .catch((error) => {
    console.error('Error setting auth persistence:', error);
  });
export const db = getFirestore(app);
export const storage = getStorage(app);

// Local development against the Firebase Local Emulator Suite (off unless explicitly enabled).
// Use with a `demo-` project id so nothing can reach a real Firebase project.
if (import.meta.env.VITE_USE_FIREBASE_EMULATORS === 'true') {
  const host = import.meta.env.VITE_FIREBASE_EMULATOR_HOST || '127.0.0.1';
  // Ports can be moved so several emulator copies can run side by side; defaults are the emulator's.
  const port = (name: string, fallback: number) => Number(import.meta.env[name]) || fallback;
  connectAuthEmulator(auth, `http://${host}:${port('VITE_AUTH_EMULATOR_PORT', 9099)}`, { disableWarnings: true });
  connectFirestoreEmulator(db, host, port('VITE_FIRESTORE_EMULATOR_PORT', 8080));
  connectStorageEmulator(storage, host, port('VITE_STORAGE_EMULATOR_PORT', 9199));
}

// Test Firebase connection
console.log('Firebase initialized successfully');

// Test Firestore connection
try {
  console.log('Firestore app:', db.app.name);
} catch (error) {
  console.error('Firestore connection error:', error);
}

// Test Storage connection
try {
  console.log('Storage app:', storage.app.name);
} catch (error) {
  console.error('Storage connection error:', error);
}

export default app;

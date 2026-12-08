/**
 * Firestore and Storage, plus everything in `./app`. Import from here when you need `db` or
 * `storage`; import `./app` when Auth is enough, so the landing page stays small (audit P-01).
 */
import { getFirestore, connectFirestoreEmulator } from 'firebase/firestore';
import { getStorage, connectStorageEmulator } from 'firebase/storage';
import app, { auth, EMULATOR_HOST, emulatorPort } from './app';

export { auth };
export const db = getFirestore(app);
export const storage = getStorage(app);

if (EMULATOR_HOST) {
  connectFirestoreEmulator(db, EMULATOR_HOST, emulatorPort('VITE_FIRESTORE_EMULATOR_PORT', 8080));
  connectStorageEmulator(storage, EMULATOR_HOST, emulatorPort('VITE_STORAGE_EMULATOR_PORT', 9199));
}

export default app;

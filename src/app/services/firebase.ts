import { initializeApp } from 'firebase/app';
import { connectAuthEmulator, getAuth } from 'firebase/auth';
import { connectFirestoreEmulator, getFirestore } from 'firebase/firestore';
import { environment } from '../../environments/environment';

const firebaseConfig = {
  apiKey: 'AIzaSyDV8mXim2kJex5C9ilorx_XUriWdbAvR2w',
  authDomain: 'flatfolio2.firebaseapp.com',
  projectId: 'flatfolio2',
  storageBucket: 'flatfolio2.firebasestorage.app',
  messagingSenderId: '171840329421',
  appId: '1:171840329421:web:0896226e25891e08f13b84',
  measurementId: 'G-5Z64TZ13VN',
};

export const firebaseApp = initializeApp(firebaseConfig);
export const firebaseAuth = getAuth(firebaseApp);
export const firestoreDb = getFirestore(firebaseApp);

let emulatorsConnected = false;

export function connectFirebaseEmulators(): void {
  if (emulatorsConnected || environment.production || !environment.useEmulators) {
    return;
  }
  emulatorsConnected = true;
  connectAuthEmulator(
    firebaseAuth,
    `http://${environment.emulatorHost}:${environment.authEmulatorPort}`,
    { disableWarnings: true },
  );
  connectFirestoreEmulator(
    firestoreDb,
    environment.emulatorHost,
    environment.firestoreEmulatorPort,
  );
}

connectFirebaseEmulators();

export async function initializeAnalytics(): Promise<void> {
  if (!environment.production) {
    return;
  }
  const analyticsSdk = await import('firebase/analytics');
  if (await analyticsSdk.isSupported()) {
    analyticsSdk.getAnalytics(firebaseApp);
  }
}

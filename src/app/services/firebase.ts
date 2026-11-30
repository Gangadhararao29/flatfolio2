import { initializeApp } from 'firebase/app';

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

export async function initializeAnalytics(): Promise<void> {
  const analyticsSdk = await import('firebase/analytics');
  if (await analyticsSdk.isSupported()) {
    analyticsSdk.getAnalytics(firebaseApp);
  }
}

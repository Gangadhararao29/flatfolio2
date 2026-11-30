import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';

const ADMIN_EMAIL = 'gangadhararao29@gmail.com';

export const appAdminGuard: CanActivateFn = async () => {
  const router = inject(Router);
  const [{ getAuth }, { firebaseApp }] = await Promise.all([
    import('firebase/auth'),
    import('../services/firebase'),
  ]);
  const auth = getAuth(firebaseApp);
  await auth.authStateReady();

  const user = auth.currentUser;
  return user?.email?.toLowerCase() === ADMIN_EMAIL && user.emailVerified
    ? true
    : router.parseUrl('/admin');
};

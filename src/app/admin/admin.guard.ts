import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { PermissionService } from '../services/permission.service';

export const signedInGuard: CanActivateFn = async () => {
  const router = inject(Router);
  const permissions = inject(PermissionService);
  const user = await permissions.waitForAuth();
  return user ? true : router.parseUrl('/admin');
};

export const superAdminGuard: CanActivateFn = async () => {
  const router = inject(Router);
  const permissions = inject(PermissionService);
  const user = await permissions.waitForAuth();
  if (!user) {
    return router.parseUrl('/admin');
  }
  return permissions.isSuperAdmin(user.uid) ? true : router.parseUrl('/admin');
};

/** @deprecated Kept as alias for signedInGuard during migration. */
export const appAdminGuard: CanActivateFn = signedInGuard;

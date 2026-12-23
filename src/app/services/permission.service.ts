import { Injectable, signal } from '@angular/core';
import { onAuthStateChanged, User } from 'firebase/auth';
import { SUPER_ADMIN_UIDS } from '../app.config.constants';
import { Apartment, AuditActorRole } from '../models/models';
import { firebaseAuth } from './firebase';

@Injectable({ providedIn: 'root' })
export class PermissionService {
  private readonly userSignal = signal<User | null>(firebaseAuth.currentUser);
  private readonly readySignal = signal(false);

  readonly user = this.userSignal.asReadonly();
  readonly ready = this.readySignal.asReadonly();

  private readonly readyPromise: Promise<User | null>;

  constructor() {
    this.readyPromise = new Promise<User | null>((resolve) => {
      let resolved = false;
      onAuthStateChanged(firebaseAuth, (user) => {
        this.userSignal.set(user);
        this.readySignal.set(true);
        if (!resolved) {
          resolved = true;
          resolve(user);
        }
      });
    });
  }

  async waitForAuth(): Promise<User | null> {
    return this.readyPromise;
  }

  isSignedIn(): boolean {
    return this.userSignal() !== null;
  }

  isSuperAdmin(uid?: string | null): boolean {
    const targetUid = uid ?? this.userSignal()?.uid ?? null;
    if (!targetUid) {
      return false;
    }
    return SUPER_ADMIN_UIDS.includes(targetUid);
  }

  isApartmentAdmin(apartment: Pick<Apartment, 'adminUid'> | null | undefined, uid?: string | null): boolean {
    if (!apartment || !apartment.adminUid) {
      return false;
    }
    const targetUid = uid ?? this.userSignal()?.uid ?? null;
    if (!targetUid) {
      return false;
    }
    return apartment.adminUid === targetUid;
  }

  canViewApartment(_apartment: Apartment | null | undefined): boolean {
    return true;
  }

  canManageApartment(
    apartment: Pick<Apartment, 'adminUid' | 'status'> | null | undefined,
    uid?: string | null,
  ): boolean {
    if (!apartment) {
      return false;
    }
    if (this.isSuperAdmin(uid)) {
      return true;
    }
    if (apartment.status !== 'active') {
      return false;
    }
    return this.isApartmentAdmin(apartment, uid);
  }

  canManageOwnership(
    apartment: Pick<Apartment, 'adminUid' | 'status'> | null | undefined,
    uid?: string | null,
  ): boolean {
    if (!apartment) {
      return false;
    }
    if (this.isSuperAdmin(uid)) {
      return true;
    }
    return apartment.status === 'active' && this.isApartmentAdmin(apartment, uid);
  }

  actorRoleForApartment(
    apartment: Pick<Apartment, 'adminUid'> | null | undefined,
    uid?: string | null,
  ): AuditActorRole | null {
    if (this.isSuperAdmin(uid)) {
      return 'super-admin';
    }
    if (this.isApartmentAdmin(apartment, uid)) {
      return 'apartment-admin';
    }
    return null;
  }
}

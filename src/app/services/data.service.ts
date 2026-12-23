import { inject, Injectable } from '@angular/core';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  Timestamp,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  Apartment,
  ApartmentFundCharge,
  ApartmentFundYear,
  ApartmentStatus,
  AuditActorRole,
  AuditLog,
  ChargeCategory,
  DEFAULT_CATEGORIES,
  DEFAULT_EXPENSE_GROUPS,
  ExpenseGroup,
  House,
  isApartmentStatus,
  isExpenseGroup,
  MonthlyBill,
  OwnershipInvitation,
  OwnershipInvitationStatus,
  OwnershipRequest,
  OwnershipRequestStatus,
} from '../models/models';
import { firebaseAuth, firestoreDb } from './firebase';
import { currentMonthId, isValidMonthId } from './month-utils';
import { PermissionService } from './permission.service';

export const DEFAULT_INVITATION_EXPIRY_DAYS = 7;

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function isValidEmailFormat(email: string): boolean {
  const normalized = normalizeEmail(email);
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized) && normalized.length <= 254;
}

function legacyExpenseGroupId(
  value: unknown,
  categoryId: string,
  label: string,
  groups: ExpenseGroup[],
): string {
  const legacyGroup = typeof value === 'string' ? value.trim().toLocaleLowerCase() : '';
  const matchingGroup = groups.find(
    (group) => group.id === value || group.label.trim().toLocaleLowerCase() === legacyGroup,
  );
  if (matchingGroup) {
    return matchingGroup.id;
  }
  if (legacyGroup === 'water' || categoryId === 'manjeera-water' || categoryId === 'tankers') {
    return 'water';
  }
  if (
    legacyGroup === 'others'
    || legacyGroup === 'other'
    || categoryId === 'other'
    || label.trim().toLocaleLowerCase() === 'other charges'
  ) {
    return 'others';
  }
  return 'common';
}

export function normalizeApartment(id: string, data: Record<string, unknown>): Apartment {
  const storedGroups = Array.isArray(data['groups']) ? data['groups'] : [];
  const groups = DEFAULT_EXPENSE_GROUPS.map((defaultGroup) => {
    const stored = storedGroups.find(
      (value) => isExpenseGroup(value) && value.id === defaultGroup.id,
    );
    return isExpenseGroup(stored) ? { ...defaultGroup, ...stored } : { ...defaultGroup };
  });
  for (const value of storedGroups) {
    if (isExpenseGroup(value) && !groups.some((group) => group.id === value.id)) {
      groups.push({ ...value });
    }
  }
  const houses: House[] = Array.isArray(data['houses'])
    ? data['houses'].flatMap((value, index) => {
        if (typeof value === 'string') {
          return [{ id: value, number: value }];
        }
        if (typeof value !== 'object' || value === null) {
          return [];
        }
        const house = value as Record<string, unknown>;
        const number = typeof house['number'] === 'string' ? house['number'] : '';
        return number
          ? [{ id: typeof house['id'] === 'string' ? house['id'] : `${number}-${index}`, number }]
          : [];
      })
    : [];
  const categories: ChargeCategory[] = Array.isArray(data['categories'])
    ? data['categories'].flatMap((value) => {
        if (typeof value !== 'object' || value === null) {
          return [];
        }
        const category = value as Record<string, unknown>;
        if (
          typeof category['id'] !== 'string'
          || typeof category['label'] !== 'string'
        ) {
          return [];
        }
        return [{
          id: category['id'],
          label: category['label'],
          group: legacyExpenseGroupId(
            category['group'] ?? category['groupLabel'],
            category['id'],
            category['label'],
            groups,
          ),
          fixedAmountCents: Number.isSafeInteger(category['fixedAmountCents'])
            ? Number(category['fixedAmountCents'])
            : 0,
          usageUnit: typeof category['usageUnit'] === 'string' ? category['usageUnit'] : '',
          ...(typeof category['useQuantityRate'] === 'boolean'
            ? { useQuantityRate: category['useQuantityRate'] }
            : {}),
        }];
      })
    : [];
  const categoriesById = new Map<string, ChargeCategory>();
  for (const category of categories) {
    if (!categoriesById.has(category.id)) {
      categoriesById.set(category.id, category);
    }
  }
  const normalizedCategories = Array.from(categoriesById.values());
  const version = data['editorTokenVersion'];

  return {
    id,
    uniqueId: typeof data['uniqueId'] === 'string' ? data['uniqueId'] : id,
    name: typeof data['name'] === 'string' ? data['name'] : 'Unnamed apartment',
    location: typeof data['location'] === 'string' ? data['location'] : '',
    startMonth: isValidMonthId(data['startMonth']) ? data['startMonth'] : '',
    houses,
    groups,
    categories: Array.isArray(data['categories'])
      ? normalizedCategories
      : DEFAULT_CATEGORIES.map((category) => ({ ...category })),
    adminUid: typeof data['adminUid'] === 'string' ? data['adminUid'] : '',
    adminEmail: typeof data['adminEmail'] === 'string' ? data['adminEmail'] : '',
    adminName: typeof data['adminName'] === 'string' ? data['adminName'] : '',
    status: isApartmentStatus(data['status']) ? data['status'] : 'active',
    createdAt: (data['createdAt'] as Timestamp | Date | undefined) ?? null,
    updatedAt: (data['updatedAt'] as Timestamp | Date | undefined) ?? null,
    ...(typeof data['lastOwnershipTransfer'] === 'object' && data['lastOwnershipTransfer'] !== null
      ? { lastOwnershipTransfer: data['lastOwnershipTransfer'] as Apartment['lastOwnershipTransfer'] }
      : {}),
    ...(Number.isSafeInteger(version) && Number(version) >= 0 ? { editorTokenVersion: Number(version) } : {}),
  };
}

@Injectable({ providedIn: 'root' })
export class DataService {
  private readonly permissions = inject(PermissionService);

  async listApartments(): Promise<Apartment[]> {
    const snapshot = await getDocs(query(collection(firestoreDb, 'apartments'), orderBy('name')));
    return snapshot.docs.map((item) => normalizeApartment(item.id, item.data()));
  }

  async listApartmentsByAdmin(adminUid: string): Promise<Apartment[]> {
    if (!adminUid) {
      return [];
    }
    const snapshot = await getDocs(
      query(collection(firestoreDb, 'apartments'), where('adminUid', '==', adminUid)),
    );
    return snapshot.docs
      .map((item) => normalizeApartment(item.id, item.data()))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  async getApartment(apartmentId: string): Promise<Apartment | null> {
    const snapshot = await getDoc(doc(firestoreDb, 'apartments', apartmentId));
    return snapshot.exists()
      ? normalizeApartment(snapshot.id, snapshot.data())
      : null;
  }

  async listMonths(apartmentId: string): Promise<MonthlyBill[]> {
    const snapshot = await getDocs(
      query(collection(firestoreDb, 'apartments', apartmentId, 'months'), orderBy('month', 'desc')),
    );
    return snapshot.docs.map((item) => ({
      ...item.data(),
      month: item.id,
    }) as MonthlyBill);
  }

  async createApartment(input: {
    name: string;
    location: string;
    startMonth: string;
    houses: string[];
  }): Promise<{ apartmentId: string }> {
    const user = this.requireSignedInUser();
    if (!isValidMonthId(input.startMonth) || input.startMonth > currentMonthId()) {
      throw new Error('Choose a valid start month that is not in the future.');
    }

    const apartmentRef = doc(collection(firestoreDb, 'apartments'));
    const houses: House[] = input.houses.map((number) => ({
      id: crypto.randomUUID(),
      number,
    }));

    const batch = writeBatch(firestoreDb);
    batch.set(apartmentRef, {
      uniqueId: apartmentRef.id,
      name: input.name.trim(),
      location: input.location.trim(),
      startMonth: input.startMonth,
      houses,
      groups: DEFAULT_EXPENSE_GROUPS,
      categories: DEFAULT_CATEGORIES,
      adminUid: user.uid,
      adminEmail: user.email ?? '',
      adminName: user.displayName ?? user.email ?? 'Administrator',
      status: 'active' as ApartmentStatus,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    this.addAuditLogToBatch(batch, apartmentRef.id, {
      actorRole: this.permissions.isSuperAdmin(user.uid) ? 'super-admin' : 'apartment-admin',
      action: 'apartment_created',
      entityType: 'apartment',
      entityId: apartmentRef.id,
      description: `Created apartment "${input.name.trim()}"`,
    });
    await batch.commit();

    return { apartmentId: apartmentRef.id };
  }

  async updateCategories(
    apartment: Apartment,
    groups: ExpenseGroup[],
    categories: ChargeCategory[],
  ): Promise<void> {
    const role = this.requireActorRole(apartment);
    const batch = writeBatch(firestoreDb);
    batch.update(doc(firestoreDb, 'apartments', apartment.id), {
      groups,
      categories,
      updatedAt: serverTimestamp(),
    });
    this.addAuditLogToBatch(batch, apartment.id, {
      actorRole: role,
      action: 'apartment_settings_changed',
      entityType: 'apartment',
      entityId: apartment.id,
      description: 'Updated billing groups and expense categories',
    });
    await batch.commit();
  }

  async updateApartment(
    apartment: Apartment,
    input: { name: string; location: string; startMonth: string; houses: House[] },
  ): Promise<void> {
    if (!isValidMonthId(input.startMonth) || input.startMonth > currentMonthId()) {
      throw new Error('Choose a valid start month that is not in the future.');
    }
    const role = this.requireActorRole(apartment);
    const batch = writeBatch(firestoreDb);
    batch.update(doc(firestoreDb, 'apartments', apartment.id), {
      name: input.name.trim(),
      location: input.location.trim(),
      startMonth: input.startMonth,
      houses: input.houses,
      updatedAt: serverTimestamp(),
    });
    this.addAuditLogToBatch(batch, apartment.id, {
      actorRole: role,
      action: 'apartment_settings_changed',
      entityType: 'apartment',
      entityId: apartment.id,
      description: `Updated details for "${input.name.trim()}"`,
      changes: {
        name: { from: apartment.name, to: input.name.trim() },
        location: { from: apartment.location, to: input.location.trim() },
      },
    });
    await batch.commit();
  }

  async updateApartmentStatus(apartment: Apartment, status: ApartmentStatus): Promise<void> {
    const user = this.requireSignedInUser();
    if (!this.permissions.isSuperAdmin(user.uid)) {
      throw new Error('Only Super Admin can change apartment status.');
    }
    const batch = writeBatch(firestoreDb);
    batch.update(doc(firestoreDb, 'apartments', apartment.id), {
      status,
      updatedAt: serverTimestamp(),
    });
    this.addAuditLogToBatch(batch, apartment.id, {
      actorRole: 'super-admin',
      action: status === 'suspended' ? 'apartment_suspended' : status === 'active' ? 'apartment_reactivated' : 'apartment_archived',
      entityType: 'apartment',
      entityId: apartment.id,
      description: `Changed apartment status from ${apartment.status} to ${status}`,
      changes: { status: { from: apartment.status, to: status } },
    });
    await batch.commit();
  }

  async assignApartmentToSuperAdmin(apartment: Apartment): Promise<void> {
    const user = this.requireSignedInUser();
    if (!this.permissions.isSuperAdmin(user.uid)) {
      throw new Error('Only Super Admin can assign apartment ownership to themselves.');
    }
    if (apartment.adminUid === user.uid) {
      return;
    }
    const adminEmail = normalizeEmail(user.email ?? '');
    const adminName = user.displayName ?? adminEmail;
    const batch = writeBatch(firestoreDb);
    batch.update(doc(firestoreDb, 'apartments', apartment.id), {
      adminUid: user.uid,
      adminEmail,
      adminName,
      updatedAt: serverTimestamp(),
      lastOwnershipTransfer: {
        type: 'super-admin-recovery',
        id: user.uid,
      },
    });
    this.addAuditLogToBatch(batch, apartment.id, {
      actorRole: 'super-admin',
      action: 'ownership_transferred',
      entityType: 'apartment',
      entityId: apartment.id,
      description: `Super Admin assigned ownership to ${adminEmail || user.uid}`,
      changes: {
        fromAdminUid: apartment.adminUid,
        fromAdminEmail: apartment.adminEmail,
        toAdminUid: user.uid,
        toAdminEmail: adminEmail,
      },
    });
    await batch.commit();
  }

  async saveMonth(apartment: Apartment, bill: MonthlyBill, isNewBill: boolean): Promise<void> {
    const role = this.requireActorRole(apartment);
    const { proofId: _proofId, proofNonce: _proofNonce, ...cleanBill } = bill;
    const batch = writeBatch(firestoreDb);
    batch.set(doc(firestoreDb, 'apartments', apartment.id, 'months', bill.month), cleanBill);
    this.addAuditLogToBatch(batch, apartment.id, {
      actorRole: role,
      action: isNewBill ? 'bill_created' : 'bill_edited',
      entityType: 'month',
      entityId: bill.month,
      description: `${isNewBill ? 'Created' : 'Updated'} monthly bill for ${bill.month}`,
    });
    await batch.commit();
  }

  async deleteMonth(apartment: Apartment, monthId: string): Promise<void> {
    const role = this.requireActorRole(apartment);
    const batch = writeBatch(firestoreDb);
    batch.delete(doc(firestoreDb, 'apartments', apartment.id, 'months', monthId));
    this.addAuditLogToBatch(batch, apartment.id, {
      actorRole: role,
      action: 'bill_deleted',
      entityType: 'month',
      entityId: monthId,
      description: `Deleted monthly bill for ${monthId}`,
    });
    await batch.commit();
  }

  async deleteApartment(apartmentId: string): Promise<void> {
    const user = this.requireSignedInUser();
    if (!this.permissions.isSuperAdmin(user.uid)) {
      throw new Error('Only Super Admin can permanently delete an apartment.');
    }

    const [monthsSnap, fundSnap, reqSnap, invSnap, auditSnap] = await Promise.all([
      getDocs(collection(firestoreDb, 'apartments', apartmentId, 'months')),
      getDocs(collection(firestoreDb, 'apartments', apartmentId, 'fund')),
      getDocs(collection(firestoreDb, 'apartments', apartmentId, 'ownershipRequests')),
      getDocs(collection(firestoreDb, 'apartments', apartmentId, 'ownershipInvitations')),
      getDocs(collection(firestoreDb, 'apartments', apartmentId, 'auditLogs')),
    ]);

    const chargeSnaps = await Promise.all(
      fundSnap.docs.map((yearDoc) =>
        getDocs(collection(firestoreDb, 'apartments', apartmentId, 'fund', yearDoc.id, 'charges')),
      ),
    );

    const subcollectionRefs = [
      ...monthsSnap.docs.map((item) => item.ref),
      ...chargeSnaps.flatMap((snap) => snap.docs.map((item) => item.ref)),
      ...fundSnap.docs.map((item) => item.ref),
      ...reqSnap.docs.map((item) => item.ref),
      ...invSnap.docs.map((item) => item.ref),
    ];

    // 1. Delete all non-audit subcollections first in chunks.
    for (let index = 0; index < subcollectionRefs.length; index += 450) {
      const batch = writeBatch(firestoreDb);
      for (const ref of subcollectionRefs.slice(index, index + 450)) {
        batch.delete(ref);
      }
      await batch.commit();
    }

    // 2. Delete the parent apartment document.
    await deleteDoc(doc(firestoreDb, 'apartments', apartmentId));

    // 3. Delete ALL remaining audit logs in chunks after parent deletion.
    //    Firestore rules permit auditLog deletion for Super Admin whenever
    //    !apartmentExistsAfter(apartmentId), so every chunk succeeds with zero orphans.
    const auditRefs = auditSnap.docs.map((item) => item.ref);
    for (let index = 0; index < auditRefs.length; index += 450) {
      const batch = writeBatch(firestoreDb);
      for (const ref of auditRefs.slice(index, index + 450)) {
        batch.delete(ref);
      }
      await batch.commit();
    }
  }

  // ===== Ownership Transfer Requests (Default Workflow) =====

  async createOwnershipRequest(apartment: Apartment): Promise<string> {
    const user = this.requireSignedInUser();
    if (!user.email || !user.emailVerified) {
      throw new Error('Sign in with a verified Google account to request admin access.');
    }
    const requesterEmail = normalizeEmail(user.email);
    if (apartment.adminUid === user.uid) {
      throw new Error('You are already the administrator of this apartment.');
    }
    if (apartment.status !== 'active') {
      throw new Error('Ownership requests cannot be submitted for inactive apartments.');
    }
    const existingSnap = await getDocs(
      query(
        collection(firestoreDb, 'apartments', apartment.id, 'ownershipRequests'),
        where('requesterUid', '==', user.uid),
        where('status', '==', 'pending'),
      ),
    );
    if (!existingSnap.empty) {
      throw new Error('You already have a pending ownership request for this apartment.');
    }

    const reqRef = doc(collection(firestoreDb, 'apartments', apartment.id, 'ownershipRequests'));
    const batch = writeBatch(firestoreDb);
    batch.set(reqRef, {
      requesterUid: user.uid,
      requesterEmail,
      requesterName: user.displayName ?? requesterEmail,
      status: 'pending' as OwnershipRequestStatus,
      createdAt: serverTimestamp(),
    });
    this.addAuditLogToBatch(batch, apartment.id, {
      actorRole: this.permissions.isSuperAdmin(user.uid) ? 'super-admin' : 'user',
      action: 'ownership_request_submitted',
      entityType: 'ownershipRequest',
      entityId: reqRef.id,
      description: `Ownership access requested by ${requesterEmail}`,
      changes: {
        requesterUid: user.uid,
        requesterEmail,
      },
    });
    await batch.commit();
    return reqRef.id;
  }

  async listOwnershipRequests(apartmentId: string): Promise<OwnershipRequest[]> {
    const snapshot = await getDocs(
      query(
        collection(firestoreDb, 'apartments', apartmentId, 'ownershipRequests'),
        orderBy('createdAt', 'desc'),
      ),
    );
    return snapshot.docs.map((item) => {
      const data = item.data();
      return {
        id: item.id,
        requesterUid: String(data['requesterUid'] ?? ''),
        requesterEmail: String(data['requesterEmail'] ?? ''),
        requesterName: String(data['requesterName'] ?? ''),
        status: (data['status'] as OwnershipRequestStatus) ?? 'pending',
        createdAt: (data['createdAt'] as Timestamp | Date | undefined) ?? null,
        reviewedAt: (data['reviewedAt'] as Timestamp | Date | undefined) ?? null,
        reviewedByUid: typeof data['reviewedByUid'] === 'string' ? data['reviewedByUid'] : undefined,
        reviewedByEmail: typeof data['reviewedByEmail'] === 'string' ? data['reviewedByEmail'] : undefined,
      };
    });
  }

  async listMyPendingOwnershipRequest(apartmentId: string, uid: string): Promise<OwnershipRequest | null> {
    const snapshot = await getDocs(
      query(
        collection(firestoreDb, 'apartments', apartmentId, 'ownershipRequests'),
        where('requesterUid', '==', uid),
        where('status', '==', 'pending'),
      ),
    );
    if (snapshot.empty) {
      return null;
    }
    const item = snapshot.docs[0];
    const data = item.data();
    return {
      id: item.id,
      requesterUid: String(data['requesterUid'] ?? ''),
      requesterEmail: String(data['requesterEmail'] ?? ''),
      requesterName: String(data['requesterName'] ?? ''),
      status: 'pending',
      createdAt: (data['createdAt'] as Timestamp | Date | undefined) ?? null,
    };
  }

  async cancelOwnershipRequest(apartmentId: string, requestId: string): Promise<void> {
    const user = this.requireSignedInUser();
    const reqRef = doc(firestoreDb, 'apartments', apartmentId, 'ownershipRequests', requestId);
    const batch = writeBatch(firestoreDb);
    batch.update(reqRef, {
      status: 'cancelled',
      reviewedAt: serverTimestamp(),
    });
    this.addAuditLogToBatch(batch, apartmentId, {
      actorRole: 'user',
      action: 'ownership_request_cancelled',
      entityType: 'ownershipRequest',
      entityId: requestId,
      description: `Ownership access request cancelled by ${user.email || user.uid}`,
      changes: {
        apartmentId,
        requestId,
        cancelledByUid: user.uid,
        cancelledByEmail: user.email ?? '',
      },
    });
    await batch.commit();
  }

  async reviewOwnershipRequest(
    apartment: Apartment,
    requestId: string,
    decision: 'approved' | 'rejected',
  ): Promise<void> {
    const user = this.requireSignedInUser();
    const isSuperAdmin = this.permissions.isSuperAdmin(user.uid);
    const apartmentRef = doc(firestoreDb, 'apartments', apartment.id);
    const requestRef = doc(firestoreDb, 'apartments', apartment.id, 'ownershipRequests', requestId);
    const auditRef = doc(collection(firestoreDb, 'apartments', apartment.id, 'auditLogs'));

    await runTransaction(firestoreDb, async (transaction) => {
      const [aptSnap, requestSnap] = await Promise.all([
        transaction.get(apartmentRef),
        transaction.get(requestRef),
      ]);
      if (!aptSnap.exists()) {
        throw new Error('Apartment no longer exists.');
      }
      const aptData = aptSnap.data();
      const currentAdminUid = String(aptData['adminUid'] ?? '');
      const currentAdminEmail = String(aptData['adminEmail'] ?? '');
      const currentStatus = String(aptData['status'] ?? 'active');

      if (!isSuperAdmin && (currentStatus !== 'active' || currentAdminUid !== user.uid)) {
        throw new Error('You are no longer the active administrator of this apartment.');
      }

      const role: AuditActorRole = isSuperAdmin ? 'super-admin' : 'apartment-admin';

      if (!requestSnap.exists()) {
        throw new Error('Ownership request no longer exists.');
      }
      const reqData = requestSnap.data();
      if (reqData['status'] !== 'pending') {
        throw new Error('This ownership request is no longer pending.');
      }
      const requesterUid = String(reqData['requesterUid'] ?? '');
      const requesterEmail = String(reqData['requesterEmail'] ?? '');
      const requesterName = String(reqData['requesterName'] ?? '');
      if (!requesterUid) {
        throw new Error('Ownership request is missing a valid requester UID.');
      }
      if (!isSuperAdmin && requesterUid === user.uid) {
        throw new Error('You cannot review your own ownership request.');
      }

      if (decision === 'approved') {
        transaction.update(apartmentRef, {
          adminUid: requesterUid,
          adminEmail: requesterEmail,
          adminName: requesterName,
          updatedAt: serverTimestamp(),
          lastOwnershipTransfer: { type: 'request', id: requestId },
        });
        transaction.update(requestRef, {
          status: 'approved',
          reviewedAt: serverTimestamp(),
          reviewedByUid: user.uid,
          reviewedByEmail: user.email ?? '',
        });
        transaction.set(auditRef, {
          actorUid: user.uid,
          actorEmail: user.email ?? '',
          actorRole: role,
          action: 'ownership_request_approved',
          entityType: 'apartment',
          entityId: apartment.id,
          timestamp: serverTimestamp(),
          description: `Approved ownership request and transferred ownership from ${currentAdminEmail || currentAdminUid} to ${requesterEmail || requesterUid}`,
          changes: {
            requestId,
            adminUid: { from: currentAdminUid, to: requesterUid },
            adminEmail: { from: currentAdminEmail, to: requesterEmail },
          },
        });
      } else {
        transaction.update(requestRef, {
          status: 'rejected',
          reviewedAt: serverTimestamp(),
          reviewedByUid: user.uid,
          reviewedByEmail: user.email ?? '',
        });
        transaction.set(auditRef, {
          actorUid: user.uid,
          actorEmail: user.email ?? '',
          actorRole: role,
          action: 'ownership_request_rejected',
          entityType: 'ownershipRequest',
          entityId: requestId,
          timestamp: serverTimestamp(),
          description: `Rejected ownership request from ${requesterEmail || requesterUid}`,
          changes: {
            requesterUid,
            requesterEmail,
          },
        });
      }
    });
  }

  // ===== Direct Email Ownership Invitations (Alternative Workflow) =====

  async createOwnershipInvitation(
    apartment: Apartment,
    rawEmail: string,
    expiresInDays = DEFAULT_INVITATION_EXPIRY_DAYS,
  ): Promise<string> {
    const user = this.requireSignedInUser();
    const role = this.requireActorRole(apartment);
    const invitedEmail = normalizeEmail(rawEmail);

    if (!isValidEmailFormat(invitedEmail)) {
      throw new Error('Enter a valid email address.');
    }
    if (
      apartment.adminUid === user.uid
      && user.email
      && normalizeEmail(user.email) === invitedEmail
    ) {
      throw new Error('You are already the administrator of this apartment.');
    }

    const existingSnap = await getDocs(
      query(
        collection(firestoreDb, 'apartments', apartment.id, 'ownershipInvitations'),
        where('invitedEmail', '==', invitedEmail),
        where('status', '==', 'pending'),
      ),
    );
    const nowMs = Date.now();
    const activeExisting = existingSnap.docs.find((item) => {
      const expiresAt = item.data()['expiresAt'] as Timestamp | undefined;
      return !expiresAt || expiresAt.toMillis() > nowMs;
    });
    if (activeExisting) {
      throw new Error(`A pending invitation already exists for ${invitedEmail}.`);
    }

    const expiresAt = Timestamp.fromDate(new Date(nowMs + expiresInDays * 24 * 60 * 60 * 1000));
    const invRef = doc(collection(firestoreDb, 'apartments', apartment.id, 'ownershipInvitations'));
    const batch = writeBatch(firestoreDb);
    batch.set(invRef, {
      apartmentId: apartment.id,
      invitedEmail,
      expectedAdminUid: apartment.adminUid,
      createdByUid: user.uid,
      createdByEmail: user.email ?? '',
      createdByRole: role === 'super-admin' ? 'super-admin' : 'apartment-admin',
      status: 'pending' as OwnershipInvitationStatus,
      createdAt: serverTimestamp(),
      expiresAt,
    });
    this.addAuditLogToBatch(batch, apartment.id, {
      actorRole: role,
      action: 'ownership_invitation_created',
      entityType: 'ownershipInvitation',
      entityId: invRef.id,
      description: `Created direct ownership invitation for ${invitedEmail}`,
      changes: {
        invitedEmail,
        expiresAt: expiresAt.toDate().toISOString(),
      },
    });
    await batch.commit();
    return invRef.id;
  }

  async listOwnershipInvitations(apartmentId: string): Promise<OwnershipInvitation[]> {
    const snapshot = await getDocs(
      query(
        collection(firestoreDb, 'apartments', apartmentId, 'ownershipInvitations'),
        orderBy('createdAt', 'desc'),
      ),
    );
    return snapshot.docs.map((item) => this.normalizeInvitation(item.id, item.data()));
  }

  async listMyPendingInvitation(apartmentId: string, email: string): Promise<OwnershipInvitation | null> {
    const normalized = normalizeEmail(email);
    if (!normalized) {
      return null;
    }
    const snapshot = await getDocs(
      query(
        collection(firestoreDb, 'apartments', apartmentId, 'ownershipInvitations'),
        where('invitedEmail', '==', normalized),
        where('status', '==', 'pending'),
      ),
    );
    if (snapshot.empty) {
      return null;
    }
    const invitations = snapshot.docs.map((item) => this.normalizeInvitation(item.id, item.data()));
    const now = Date.now();
    const valid = invitations.find((inv) => {
      if (!inv.expiresAt) return false;
      const expMs = inv.expiresAt instanceof Timestamp ? inv.expiresAt.toMillis() : inv.expiresAt.getTime();
      return expMs > now;
    });
    return valid ?? invitations[0] ?? null;
  }

  async getOwnershipInvitation(apartmentId: string, invitationId: string): Promise<OwnershipInvitation | null> {
    const snap = await getDoc(doc(firestoreDb, 'apartments', apartmentId, 'ownershipInvitations', invitationId));
    if (!snap.exists()) {
      return null;
    }
    return this.normalizeInvitation(snap.id, snap.data());
  }

  async cancelOwnershipInvitation(apartment: Apartment, invitationId: string): Promise<void> {
    const user = this.requireSignedInUser();
    const role = this.requireActorRole(apartment);
    const invRef = doc(firestoreDb, 'apartments', apartment.id, 'ownershipInvitations', invitationId);
    const batch = writeBatch(firestoreDb);
    batch.update(invRef, {
      status: 'cancelled' as OwnershipInvitationStatus,
      cancelledAt: serverTimestamp(),
      cancelledByUid: user.uid,
    });
    this.addAuditLogToBatch(batch, apartment.id, {
      actorRole: role,
      action: 'ownership_invitation_cancelled',
      entityType: 'ownershipInvitation',
      entityId: invitationId,
      description: 'Cancelled direct ownership invitation',
    });
    await batch.commit();
  }

  async markOwnershipInvitationExpired(apartment: Apartment, invitationId: string): Promise<void> {
    const role = this.requireActorRole(apartment);
    const invRef = doc(firestoreDb, 'apartments', apartment.id, 'ownershipInvitations', invitationId);
    const batch = writeBatch(firestoreDb);
    batch.update(invRef, {
      status: 'expired' as OwnershipInvitationStatus,
    });
    this.addAuditLogToBatch(batch, apartment.id, {
      actorRole: role,
      action: 'ownership_invitation_expired',
      entityType: 'ownershipInvitation',
      entityId: invitationId,
      description: 'Marked expired ownership invitation as expired',
    });
    await batch.commit();
  }

  async acceptOwnershipInvitation(apartmentId: string, invitationId: string): Promise<void> {
    const user = this.requireSignedInUser();
    const userEmail = user.email ? normalizeEmail(user.email) : '';
    if (!userEmail || !user.emailVerified) {
      throw new Error('Sign in with a verified Google account to accept this invitation.');
    }

    const apartmentRef = doc(firestoreDb, 'apartments', apartmentId);
    const invitationRef = doc(firestoreDb, 'apartments', apartmentId, 'ownershipInvitations', invitationId);
    const auditRef = doc(collection(firestoreDb, 'apartments', apartmentId, 'auditLogs'));

    await runTransaction(firestoreDb, async (transaction) => {
      const [aptSnap, invSnap] = await Promise.all([
        transaction.get(apartmentRef),
        transaction.get(invitationRef),
      ]);
      if (!aptSnap.exists()) {
        throw new Error('Apartment no longer exists.');
      }
      if (!invSnap.exists()) {
        throw new Error('Ownership invitation no longer exists.');
      }

      const aptData = aptSnap.data();
      const invData = invSnap.data();
      const currentAdminUid = String(aptData['adminUid'] ?? '');
      const currentAdminEmail = String(aptData['adminEmail'] ?? '');
      const aptStatus = String(aptData['status'] ?? 'active');

      if (aptStatus !== 'active') {
        throw new Error('This apartment is not active and cannot transfer ownership.');
      }

      const invStatus = String(invData['status'] ?? '');
      if (invStatus === 'accepted') {
        throw new Error('This invitation has already been accepted.');
      }
      if (invStatus === 'cancelled') {
        throw new Error('This invitation has been cancelled by the administrator.');
      }
      if (invStatus !== 'pending') {
        throw new Error('This invitation is no longer valid.');
      }

      const invitedEmail = normalizeEmail(String(invData['invitedEmail'] ?? ''));
      if (userEmail !== invitedEmail) {
        throw new Error(
          `This invitation is for ${invitedEmail}. Please sign in with that exact Google account.`,
        );
      }

      const expiresAt = invData['expiresAt'] as Timestamp | undefined;
      if (!expiresAt || expiresAt.toMillis() <= Date.now()) {
        throw new Error('This invitation has expired.');
      }

      const expectedAdminUid = typeof invData['expectedAdminUid'] === 'string'
        ? invData['expectedAdminUid']
        : String(invData['createdByUid'] ?? '');
      if (expectedAdminUid !== currentAdminUid) {
        throw new Error('The apartment administrator changed after this invitation was created. Please ask the current administrator for a new invitation.');
      }

      const displayName = user.displayName || userEmail;

      transaction.update(apartmentRef, {
        adminUid: user.uid,
        adminEmail: userEmail,
        adminName: displayName,
        updatedAt: serverTimestamp(),
        lastOwnershipTransfer: { type: 'invitation', id: invitationId },
      });
      transaction.update(invitationRef, {
        status: 'accepted' as OwnershipInvitationStatus,
        acceptedAt: serverTimestamp(),
        acceptedByUid: user.uid,
        acceptedByEmail: userEmail,
        acceptedByName: displayName,
      });
      transaction.set(auditRef, {
        actorUid: user.uid,
        actorEmail: userEmail,
        actorRole: 'user' as AuditActorRole,
        action: 'ownership_invitation_accepted',
        entityType: 'apartment',
        entityId: apartmentId,
        timestamp: serverTimestamp(),
        description: `Accepted direct invitation and transferred ownership from ${currentAdminEmail || currentAdminUid} to ${userEmail}`,
        changes: {
          invitationId,
          adminUid: { from: currentAdminUid, to: user.uid },
          adminEmail: { from: currentAdminEmail, to: userEmail },
        },
      });
    });
  }

  // ===== Apartment Fund =====

  async listFundYears(apartmentId: string): Promise<ApartmentFundYear[]> {
    const snapshot = await getDocs(
      query(collection(firestoreDb, 'apartments', apartmentId, 'fund'), orderBy('year', 'desc')),
    );
    return snapshot.docs.map((item) => {
      const data = item.data();
      return {
        id: item.id,
        year: Number(data['year'] ?? item.id),
        totalAmountPaise: Number.isSafeInteger(data['totalAmountPaise']) ? Number(data['totalAmountPaise']) : 0,
        createdAt: (data['createdAt'] as Timestamp | Date | undefined) ?? null,
        updatedAt: (data['updatedAt'] as Timestamp | Date | undefined) ?? null,
      };
    });
  }

  async upsertFundYear(
    apartment: Apartment,
    year: number,
    totalAmountPaise: number,
    isNewYear: boolean,
  ): Promise<void> {
    const role = this.requireActorRole(apartment);
    const yearId = String(year);
    const yearRef = doc(firestoreDb, 'apartments', apartment.id, 'fund', yearId);
    const batch = writeBatch(firestoreDb);
    if (isNewYear) {
      batch.set(yearRef, {
        year,
        totalAmountPaise,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.update(yearRef, {
        year,
        totalAmountPaise,
        updatedAt: serverTimestamp(),
      });
    }
    this.addAuditLogToBatch(batch, apartment.id, {
      actorRole: role,
      action: isNewYear ? 'fund_year_created' : 'fund_year_updated',
      entityType: 'fundYear',
      entityId: yearId,
      description: `${isNewYear ? 'Created' : 'Updated'} Apartment Fund for ${year}`,
      changes: { totalAmountPaise },
    });
    await batch.commit();
  }

  async listFundCharges(apartmentId: string, yearId: string): Promise<ApartmentFundCharge[]> {
    const snapshot = await getDocs(
      query(
        collection(firestoreDb, 'apartments', apartmentId, 'fund', yearId, 'charges'),
        orderBy('date', 'asc'),
      ),
    );
    return snapshot.docs.map((item) => {
      const data = item.data();
      return {
        id: item.id,
        date: (data['date'] as Timestamp | Date | undefined) ?? new Date(),
        summary: String(data['summary'] ?? ''),
        amountPaise: Number.isSafeInteger(data['amountPaise']) ? Number(data['amountPaise']) : 0,
        createdAt: (data['createdAt'] as Timestamp | Date | undefined) ?? null,
        updatedAt: (data['updatedAt'] as Timestamp | Date | undefined) ?? null,
      };
    });
  }

  async addFundCharge(
    apartment: Apartment,
    yearId: string,
    input: { date: Date; summary: string; amountPaise: number },
  ): Promise<string> {
    const role = this.requireActorRole(apartment);
    const chargeRef = doc(collection(firestoreDb, 'apartments', apartment.id, 'fund', yearId, 'charges'));
    const batch = writeBatch(firestoreDb);
    batch.set(chargeRef, {
      date: Timestamp.fromDate(input.date),
      summary: input.summary.trim(),
      amountPaise: input.amountPaise,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    this.addAuditLogToBatch(batch, apartment.id, {
      actorRole: role,
      action: 'fund_charge_added',
      entityType: 'fundCharge',
      entityId: chargeRef.id,
      description: `Added fund charge "${input.summary.trim()}" (${yearId})`,
      changes: { yearId, amountPaise: input.amountPaise },
    });
    await batch.commit();
    return chargeRef.id;
  }

  async updateFundCharge(
    apartment: Apartment,
    yearId: string,
    chargeId: string,
    input: { date: Date; summary: string; amountPaise: number },
  ): Promise<void> {
    const role = this.requireActorRole(apartment);
    const chargeRef = doc(firestoreDb, 'apartments', apartment.id, 'fund', yearId, 'charges', chargeId);
    const batch = writeBatch(firestoreDb);
    batch.update(chargeRef, {
      date: Timestamp.fromDate(input.date),
      summary: input.summary.trim(),
      amountPaise: input.amountPaise,
      updatedAt: serverTimestamp(),
    });
    this.addAuditLogToBatch(batch, apartment.id, {
      actorRole: role,
      action: 'fund_charge_edited',
      entityType: 'fundCharge',
      entityId: chargeId,
      description: `Updated fund charge "${input.summary.trim()}" (${yearId})`,
      changes: { yearId, amountPaise: input.amountPaise },
    });
    await batch.commit();
  }

  async deleteFundCharge(
    apartment: Apartment,
    yearId: string,
    chargeId: string,
    summary: string,
  ): Promise<void> {
    const role = this.requireActorRole(apartment);
    const batch = writeBatch(firestoreDb);
    batch.delete(doc(firestoreDb, 'apartments', apartment.id, 'fund', yearId, 'charges', chargeId));
    this.addAuditLogToBatch(batch, apartment.id, {
      actorRole: role,
      action: 'fund_charge_deleted',
      entityType: 'fundCharge',
      entityId: chargeId,
      description: `Deleted fund charge "${summary}" (${yearId})`,
      changes: { yearId },
    });
    await batch.commit();
  }

  // ===== Audit Logs =====

  async listAuditLogs(apartmentId: string): Promise<AuditLog[]> {
    const snapshot = await getDocs(
      query(
        collection(firestoreDb, 'apartments', apartmentId, 'auditLogs'),
        orderBy('timestamp', 'desc'),
      ),
    );
    return snapshot.docs.map((item) => {
      const data = item.data();
      return {
        id: item.id,
        actorUid: String(data['actorUid'] ?? ''),
        actorEmail: String(data['actorEmail'] ?? ''),
        actorRole: (data['actorRole'] as AuditActorRole) ?? 'apartment-admin',
        action: String(data['action'] ?? ''),
        entityType: String(data['entityType'] ?? ''),
        entityId: String(data['entityId'] ?? ''),
        timestamp: (data['timestamp'] as Timestamp | Date | undefined) ?? null,
        description: typeof data['description'] === 'string' ? data['description'] : undefined,
        changes: typeof data['changes'] === 'object' && data['changes'] !== null
          ? (data['changes'] as Record<string, unknown>)
          : undefined,
      };
    });
  }

  // ===== Helpers =====

  private normalizeInvitation(id: string, data: Record<string, unknown>): OwnershipInvitation {
    return {
      id,
      apartmentId: String(data['apartmentId'] ?? ''),
      invitedEmail: String(data['invitedEmail'] ?? ''),
      ...(typeof data['expectedAdminUid'] === 'string' ? { expectedAdminUid: data['expectedAdminUid'] } : {}),
      createdByUid: String(data['createdByUid'] ?? ''),
      createdByEmail: String(data['createdByEmail'] ?? ''),
      createdByRole: (data['createdByRole'] as 'apartment-admin' | 'super-admin') ?? 'apartment-admin',
      status: (data['status'] as OwnershipInvitationStatus) ?? 'pending',
      createdAt: (data['createdAt'] as Timestamp | Date | undefined) ?? null,
      expiresAt: (data['expiresAt'] as Timestamp | Date | undefined) ?? null,
      acceptedAt: (data['acceptedAt'] as Timestamp | Date | undefined) ?? null,
      acceptedByUid: typeof data['acceptedByUid'] === 'string' ? data['acceptedByUid'] : undefined,
      acceptedByEmail: typeof data['acceptedByEmail'] === 'string' ? data['acceptedByEmail'] : undefined,
      acceptedByName: typeof data['acceptedByName'] === 'string' ? data['acceptedByName'] : undefined,
      cancelledAt: (data['cancelledAt'] as Timestamp | Date | undefined) ?? null,
      cancelledByUid: typeof data['cancelledByUid'] === 'string' ? data['cancelledByUid'] : undefined,
    };
  }

  private requireSignedInUser() {
    const user = firebaseAuth.currentUser;
    if (!user) {
      throw new Error('Sign in with Google to continue.');
    }
    return user;
  }

  private requireActorRole(apartment: Apartment): AuditActorRole {
    const user = this.requireSignedInUser();
    if (this.permissions.isSuperAdmin(user.uid)) {
      return 'super-admin';
    }
    if (apartment.status !== 'active') {
      throw new Error('This apartment is not active and cannot be modified.');
    }
    if (apartment.adminUid === user.uid) {
      return 'apartment-admin';
    }
    throw new Error('You do not have permission to modify this apartment.');
  }

  private addAuditLogToBatch(
    batch: ReturnType<typeof writeBatch>,
    apartmentId: string,
    input: {
      actorRole: AuditActorRole;
      action: string;
      entityType: string;
      entityId: string;
      description?: string;
      changes?: Record<string, unknown>;
    },
  ): void {
    const user = firebaseAuth.currentUser;
    if (!user) {
      return;
    }
    const auditRef = doc(collection(firestoreDb, 'apartments', apartmentId, 'auditLogs'));
    batch.set(auditRef, {
      actorUid: user.uid,
      actorEmail: user.email ?? '',
      actorRole: input.actorRole,
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId,
      timestamp: serverTimestamp(),
      ...(input.description ? { description: input.description } : {}),
      ...(input.changes ? { changes: input.changes } : {}),
    });
  }
}

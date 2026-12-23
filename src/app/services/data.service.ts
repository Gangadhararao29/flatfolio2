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
  setDoc,
  Timestamp,
  updateDoc,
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
  OwnershipRequest,
  OwnershipRequestStatus,
} from '../models/models';
import { firebaseAuth, firestoreDb } from './firebase';
import { currentMonthId, isValidMonthId } from './month-utils';
import { PermissionService } from './permission.service';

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
    const monthsSnap = await getDocs(collection(firestoreDb, 'apartments', apartmentId, 'months'));
    const refs = [
      ...monthsSnap.docs.map((item) => item.ref),
      doc(firestoreDb, 'apartments', apartmentId),
    ];

    for (let index = 0; index < refs.length; index += 450) {
      const batch = writeBatch(firestoreDb);
      for (const ref of refs.slice(index, index + 450)) {
        batch.delete(ref);
      }
      await batch.commit();
    }
  }

  // ===== Ownership Transfer Requests =====

  async createOwnershipRequest(apartment: Apartment): Promise<string> {
    const user = this.requireSignedInUser();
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
    await setDoc(reqRef, {
      requesterUid: user.uid,
      requesterEmail: user.email ?? '',
      requesterName: user.displayName ?? user.email ?? 'User',
      status: 'pending' as OwnershipRequestStatus,
      createdAt: serverTimestamp(),
    });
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
    await updateDoc(
      doc(firestoreDb, 'apartments', apartmentId, 'ownershipRequests', requestId),
      {
        status: 'cancelled',
        reviewedAt: serverTimestamp(),
      },
    );
  }

  async reviewOwnershipRequest(
    apartment: Apartment,
    requestId: string,
    decision: 'approved' | 'rejected',
  ): Promise<void> {
    const user = this.requireSignedInUser();
    const role = this.requireActorRole(apartment);

    const pendingSnap = decision === 'approved'
      ? await getDocs(
          query(
            collection(firestoreDb, 'apartments', apartment.id, 'ownershipRequests'),
            where('status', '==', 'pending'),
          ),
        )
      : null;

    const apartmentRef = doc(firestoreDb, 'apartments', apartment.id);
    const requestRef = doc(firestoreDb, 'apartments', apartment.id, 'ownershipRequests', requestId);
    const auditRef = doc(collection(firestoreDb, 'apartments', apartment.id, 'auditLogs'));

    await runTransaction(firestoreDb, async (transaction) => {
      const requestSnap = await transaction.get(requestRef);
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

      if (decision === 'approved') {
        transaction.update(apartmentRef, {
          adminUid: requesterUid,
          adminEmail: requesterEmail,
          adminName: requesterName,
          updatedAt: serverTimestamp(),
        });
        transaction.update(requestRef, {
          status: 'approved',
          reviewedAt: serverTimestamp(),
          reviewedByUid: user.uid,
          reviewedByEmail: user.email ?? '',
        });
        if (pendingSnap) {
          for (const other of pendingSnap.docs) {
            if (other.id !== requestId) {
              transaction.update(other.ref, {
                status: 'rejected',
                reviewedAt: serverTimestamp(),
                reviewedByUid: user.uid,
                reviewedByEmail: user.email ?? '',
              });
            }
          }
        }
        transaction.set(auditRef, {
          actorUid: user.uid,
          actorEmail: user.email ?? '',
          actorRole: role,
          action: 'ownership_transferred',
          entityType: 'apartment',
          entityId: apartment.id,
          timestamp: serverTimestamp(),
          description: `Transferred ownership from ${apartment.adminEmail || apartment.adminUid} to ${requesterEmail || requesterUid}`,
          changes: {
            adminUid: { from: apartment.adminUid, to: requesterUid },
            adminEmail: { from: apartment.adminEmail, to: requesterEmail },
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
        });
      }
    });
  }

  async transferOwnershipDirect(
    apartment: Apartment,
    target: { uid: string; email: string; name: string },
  ): Promise<void> {
    const user = this.requireSignedInUser();
    if (!this.permissions.isSuperAdmin(user.uid)) {
      throw new Error('Only Super Admin can directly transfer ownership.');
    }
    const batch = writeBatch(firestoreDb);
    batch.update(doc(firestoreDb, 'apartments', apartment.id), {
      adminUid: target.uid.trim(),
      adminEmail: target.email.trim(),
      adminName: target.name.trim(),
      updatedAt: serverTimestamp(),
    });
    this.addAuditLogToBatch(batch, apartment.id, {
      actorRole: 'super-admin',
      action: 'ownership_transferred',
      entityType: 'apartment',
      entityId: apartment.id,
      description: `Super Admin transferred ownership to ${target.email.trim() || target.uid.trim()}`,
      changes: {
        adminUid: { from: apartment.adminUid, to: target.uid.trim() },
        adminEmail: { from: apartment.adminEmail, to: target.email.trim() },
      },
    });
    await batch.commit();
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

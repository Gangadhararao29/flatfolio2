import { Injectable } from '@angular/core';
import { firebaseApp } from './firebase';
import {
  Apartment,
  ChargeCategory,
  DEFAULT_CATEGORIES,
  DEFAULT_EXPENSE_GROUPS,
  ExpenseGroup,
  House,
  isExpenseGroup,
  MonthlyBill,
} from '../models/models';
import { currentMonthId, isValidMonthId } from './month-utils';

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
    editorTokenVersion: Number.isSafeInteger(version) && Number(version) >= 0 ? Number(version) : 0,
  };
}

@Injectable({ providedIn: 'root' })
export class DataService {
  async listApartments(): Promise<Apartment[]> {
    const { firestore, db } = await this.firestore();
    const { collection, getDocs, orderBy, query } = firestore;
    const snapshot = await getDocs(query(collection(db, 'apartments'), orderBy('name')));
    return snapshot.docs.map((item) => normalizeApartment(item.id, item.data()));
  }

  async listEditorTokens(apartments: Apartment[]): Promise<Map<string, string>> {
    const { firestore, db } = await this.firestore();
    const { collection, getDocs, query, where } = firestore;
    const tokenResults = await Promise.all(apartments.map(async (apartment) => {
      const snapshot = await getDocs(
        query(collection(db, 'apartmentEditorTokens'), where('apartmentId', '==', apartment.id)),
      );
      const activeTokens = snapshot.docs.filter((item) => (
        item.data()['version'] === apartment.editorTokenVersion
      ));
      if (activeTokens.length > 1) {
        throw new Error(`Multiple active editor codes were found for ${apartment.name}.`);
      }
      return { apartmentId: apartment.id, token: activeTokens[0]?.id };
    }));

    return new Map(
      tokenResults.flatMap(({ apartmentId, token }) => token ? [[apartmentId, token] as const] : []),
    );
  }

  async getApartment(apartmentId: string): Promise<Apartment | null> {
    const { firestore, db } = await this.firestore();
    const { doc, getDoc } = firestore;
    const snapshot = await getDoc(doc(db, 'apartments', apartmentId));
    return snapshot.exists()
      ? normalizeApartment(snapshot.id, snapshot.data())
      : null;
  }

  async listMonths(apartmentId: string): Promise<MonthlyBill[]> {
    const { firestore, db } = await this.firestore();
    const { collection, getDocs, orderBy, query } = firestore;
    const snapshot = await getDocs(
      query(collection(db, 'apartments', apartmentId, 'months'), orderBy('month', 'desc')),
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
  }): Promise<{ apartmentId: string; editorToken: string }> {
    const { firestore, db } = await this.firestore();
    const { collection, doc, runTransaction } = firestore;
    if (!isValidMonthId(input.startMonth) || input.startMonth > currentMonthId()) {
      throw new Error('Choose a valid start month that is not in the future.');
    }

    const apartmentRef = doc(collection(db, 'apartments'));
    const editorToken = this.generateSecret();
    const editorTokenRef = doc(db, 'apartmentEditorTokens', editorToken);
    const editorTokenVersion = 1;
    const houses: House[] = input.houses.map((number) => ({
      id: crypto.randomUUID(),
      number,
    }));

    await runTransaction(db, async (transaction) => {
      const existingApartment = await transaction.get(apartmentRef);
      if (existingApartment.exists()) {
        throw new Error('An apartment with this ID already exists. Please try again.');
      }

      transaction.set(apartmentRef, {
        uniqueId: apartmentRef.id,
        name: input.name.trim(),
        location: input.location.trim(),
        startMonth: input.startMonth,
        houses,
        groups: DEFAULT_EXPENSE_GROUPS,
        categories: DEFAULT_CATEGORIES,
        editorTokenVersion,
      });
      transaction.set(editorTokenRef, {
        apartmentId: apartmentRef.id,
        version: editorTokenVersion,
      });
    });

    return { apartmentId: apartmentRef.id, editorToken };
  }

  async updateCategories(
    apartmentId: string,
    groups: ExpenseGroup[],
    categories: ChargeCategory[],
  ): Promise<void> {
    const { firestore, db } = await this.firestore();
    const { doc, updateDoc } = firestore;
    await updateDoc(doc(db, 'apartments', apartmentId), { groups, categories });
  }

  async updateApartment(
    apartmentId: string,
    input: { name: string; location: string; startMonth: string; houses: House[] },
  ): Promise<void> {
    if (!isValidMonthId(input.startMonth) || input.startMonth > currentMonthId()) {
      throw new Error('Choose a valid start month that is not in the future.');
    }

    const { firestore, db } = await this.firestore();
    const { doc, updateDoc } = firestore;
    await updateDoc(doc(db, 'apartments', apartmentId), {
      name: input.name.trim(),
      location: input.location.trim(),
      startMonth: input.startMonth,
      houses: input.houses,
    });
  }

  async rotateEditorToken(apartmentId: string): Promise<string> {
    const { firestore, db } = await this.firestore();
    const { doc, getDoc, writeBatch } = firestore;
    const apartmentRef = doc(db, 'apartments', apartmentId);
    const apartment = await getDoc(apartmentRef);
    if (!apartment.exists()) {
      throw new Error('Apartment no longer exists.');
    }

    const version = Number(apartment.data()['editorTokenVersion'] ?? 0) + 1;
    const editorToken = this.generateSecret();
    const batch = writeBatch(db);
    batch.update(apartmentRef, { editorTokenVersion: version });
    batch.set(doc(db, 'apartmentEditorTokens', editorToken), {
      apartmentId,
      version,
    });
    await batch.commit();
    return editorToken;
  }

  async saveMonth(apartmentId: string, editorToken: string, bill: MonthlyBill): Promise<void> {
    const { firestore, db } = await this.firestore();
    const { doc, writeBatch } = firestore;
    const proofId = `${apartmentId}_${bill.month}`;
    const proofNonce = this.generateSecret();
    const batch = writeBatch(db);

    batch.set(doc(db, 'editorWriteProofs', proofId), {
      apartmentId,
      monthId: bill.month,
      token: editorToken,
      nonce: proofNonce,
    });
    batch.set(doc(db, 'apartments', apartmentId, 'months', bill.month), {
      ...bill,
      proofId,
      proofNonce,
    });
    await batch.commit();
  }

  async saveMonthAsAdmin(apartmentId: string, bill: MonthlyBill): Promise<void> {
    const { firestore, db } = await this.firestore();
    const { doc, setDoc } = firestore;
    await setDoc(doc(db, 'apartments', apartmentId, 'months', bill.month), bill);
  }

  async deleteApartment(apartmentId: string): Promise<void> {
    const { firestore, db } = await this.firestore();
    const { collection, doc, getDocs, query, where, writeBatch } = firestore;

    const [monthsSnap, tokensSnap] = await Promise.all([
      getDocs(collection(db, 'apartments', apartmentId, 'months')),
      getDocs(query(collection(db, 'apartmentEditorTokens'), where('apartmentId', '==', apartmentId))),
    ]);

    const refs = [
      ...monthsSnap.docs.map((item) => item.ref),
      ...tokensSnap.docs.map((item) => item.ref),
      doc(db, 'apartments', apartmentId),
    ];

    for (let index = 0; index < refs.length; index += 450) {
      const batch = writeBatch(db);
      for (const ref of refs.slice(index, index + 450)) {
        batch.delete(ref);
      }
      await batch.commit();
    }
  }

  async verifyEditorToken(apartmentId: string, editorToken: string, monthId: string): Promise<void> {
    const { firestore, db } = await this.firestore();
    const proofId = `${apartmentId}_${monthId}`;
    const batch = firestore.writeBatch(db);
    batch.set(firestore.doc(db, 'editorWriteProofs', proofId), {
      apartmentId,
      monthId,
      token: editorToken,
      nonce: this.generateSecret(),
    });
    await batch.commit();
  }

  private async firestore() {
    const firestore = await import('firebase/firestore');
    return { firestore, db: firestore.getFirestore(firebaseApp) };
  }

  private generateSecret(): string {
    const bytes = crypto.getRandomValues(new Uint8Array(24));
    return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  }
}

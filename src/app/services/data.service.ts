import { Injectable } from '@angular/core';
import { firebaseApp } from './firebase';
import {
  AllocationMethod,
  Apartment,
  ChargeCategory,
  DEFAULT_CATEGORIES,
  House,
  MonthlyBill,
} from '../models/models';
import { currentMonthId, isValidMonthId } from './month-utils';

function isAllocationMethod(value: unknown): value is AllocationMethod {
  return value === 'equal' || value === 'manual' || value === 'fixed' || value === 'usage';
}

export function normalizeApartment(id: string, data: Record<string, unknown>): Apartment {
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
        const allocation = category['allocation'];
        if (
          typeof category['id'] !== 'string'
          || typeof category['label'] !== 'string'
          || !isAllocationMethod(allocation)
        ) {
          return [];
        }
        return [{
          id: category['id'],
          label: category['label'],
          groupLabel: typeof category['groupLabel'] === 'string'
            ? category['groupLabel']
            : category['id'] === 'manjeera-water' || category['id'] === 'tankers' ? 'Water' : '',
          allocation,
          fixedAmountCents: Number.isSafeInteger(category['fixedAmountCents'])
            ? Number(category['fixedAmountCents'])
            : 0,
          usageUnit: typeof category['usageUnit'] === 'string' ? category['usageUnit'] : '',
        }];
      })
    : [];
  const version = data['editorTokenVersion'];

  return {
    id,
    uniqueId: typeof data['uniqueId'] === 'string' ? data['uniqueId'] : id,
    name: typeof data['name'] === 'string' ? data['name'] : 'Unnamed apartment',
    location: typeof data['location'] === 'string' ? data['location'] : '',
    startMonth: isValidMonthId(data['startMonth']) ? data['startMonth'] : '',
    houses,
    categories: Array.isArray(data['categories'])
      ? categories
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
    placeId?: string;
    houses: string[];
  }): Promise<{ apartmentId: string; editorToken: string }> {
    const { firestore, db } = await this.firestore();
    const { collection, doc, runTransaction } = firestore;
    const placeId = input.placeId?.trim() ?? '';
    if (placeId && !/^[A-Za-z0-9_-]+$/.test(placeId)) {
      throw new Error('Enter a valid Google Maps Place ID using letters, numbers, underscores, and hyphens.');
    }
    if (!isValidMonthId(input.startMonth) || input.startMonth > currentMonthId()) {
      throw new Error('Choose a valid start month that is not in the future.');
    }

    const apartmentRef = placeId
      ? doc(db, 'apartments', placeId)
      : doc(collection(db, 'apartments'));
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
        throw new Error('An apartment with this ID already exists. Choose a different Place ID or leave it blank to generate one.');
      }

      transaction.set(apartmentRef, {
        uniqueId: apartmentRef.id,
        name: input.name.trim(),
        location: input.location.trim(),
        startMonth: input.startMonth,
        houses,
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

  async updateCategories(apartmentId: string, categories: ChargeCategory[]): Promise<void> {
    const { firestore, db } = await this.firestore();
    const { doc, updateDoc } = firestore;
    await updateDoc(doc(db, 'apartments', apartmentId), { categories });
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

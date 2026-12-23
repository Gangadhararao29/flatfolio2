import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

const PROJECT_ID = 'flatfolio2';
const FIRESTORE_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
const BASE_URL = `http://${FIRESTORE_HOST}/v1/projects/${PROJECT_ID}/databases/(default)/documents`;
const CLEAR_URL = `http://${FIRESTORE_HOST}/emulator/v1/projects/${PROJECT_ID}/databases/(default)/documents`;

const SUPER_ADMIN_UID = 'gHty9jDCjJW6sKJe1qz7QDalWwf1';
const ADMIN_A_UID = 'admin-a-uid';
const ADMIN_B_UID = 'admin-b-uid';
const REQUESTER_UID = 'requester-uid';
const OTHER_USER_UID = 'other-user-uid';

function fakeJwt(uid, email = `${uid}@example.com`) {
  const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({
    sub: uid,
    user_id: uid,
    email,
    email_verified: true,
    iss: `https://securetoken.google.com/${PROJECT_ID}`,
    aud: PROJECT_ID,
    iat: Math.floor(Date.now() / 1000) - 60,
    exp: Math.floor(Date.now() / 1000) + 3600,
  })).toString('base64url');
  return `${header}.${payload}.`;
}

function authHeader(uid) {
  if (uid === 'owner') {
    return { Authorization: 'Bearer owner' };
  }
  if (!uid) {
    return {};
  }
  return { Authorization: `Bearer ${fakeJwt(uid)}` };
}

function toFirestoreValue(value) {
  if (value === null || value === undefined) return { nullValue: null };
  if (typeof value === 'boolean') return { booleanValue: value };
  if (typeof value === 'number') {
    return Number.isInteger(value)
      ? { integerValue: String(value) }
      : { doubleValue: value };
  }
  if (typeof value === 'string') return { stringValue: value };
  if (value instanceof Date) return { timestampValue: value.toISOString() };
  if (Array.isArray(value)) return { arrayValue: { values: value.map(toFirestoreValue) } };
  if (typeof value === 'object') {
    return {
      mapValue: {
        fields: Object.fromEntries(
          Object.entries(value).map(([k, v]) => [k, toFirestoreValue(v)]),
        ),
      },
    };
  }
  throw new Error(`Unsupported value: ${typeof value}`);
}

function toFields(obj) {
  return {
    fields: Object.fromEntries(
      Object.entries(obj).map(([k, v]) => [k, toFirestoreValue(v)]),
    ),
  };
}

async function fsGet(path, uid = null) {
  return fetch(`${BASE_URL}/${path}`, {
    method: 'GET',
    headers: { ...authHeader(uid) },
  });
}

async function fsSet(path, data, uid = null) {
  return fetch(`${BASE_URL}/${path}`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      ...authHeader(uid),
    },
    body: JSON.stringify(toFields(data)),
  });
}

async function fsPatch(path, data, updateMaskFields, uid = null) {
  const mask = updateMaskFields.map((f) => `updateMask.fieldPaths=${encodeURIComponent(f)}`).join('&');
  return fetch(`${BASE_URL}/${path}?${mask}`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      ...authHeader(uid),
    },
    body: JSON.stringify(toFields(data)),
  });
}

async function fsDelete(path, uid = null) {
  return fetch(`${BASE_URL}/${path}`, {
    method: 'DELETE',
    headers: { ...authHeader(uid) },
  });
}

async function clearDb() {
  const res = await fetch(CLEAR_URL, { method: 'DELETE' });
  assert.equal(res.ok, true, 'Failed to clear emulator database');
}

function makeApartment(id, adminUid, status = 'active') {
  return {
    uniqueId: id,
    name: `Apartment ${id}`,
    location: 'Hyderabad',
    startMonth: '2026-01',
    houses: [{ id: 'h1', number: '101' }],
    groups: [{ id: 'common', label: 'Common', allocation: 'equal' }],
    categories: [{ id: 'watchman', label: 'Watchman', group: 'common', fixedAmountCents: 0, usageUnit: '' }],
    adminUid,
    adminEmail: `${adminUid}@example.com`,
    adminName: adminUid,
    status,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

function makeBill(month = '2026-11') {
  return {
    month,
    comment: 'Test bill',
    entries: { watchman: { h1: 100000 } },
    totalsCents: { watchman: 100000 },
    usage: {},
    paid: { h1: false },
    customColumns: [],
  };
}

beforeEach(async () => {
  await clearDb();
  const resA = await fsSet('apartments/apt-a', makeApartment('apt-a', ADMIN_A_UID, 'active'), 'owner');
  assert.equal(resA.status, 200, 'seed apt-a');
  const resB = await fsSet('apartments/apt-b', makeApartment('apt-b', ADMIN_B_UID, 'active'), 'owner');
  assert.equal(resB.status, 200, 'seed apt-b');
  const resS = await fsSet('apartments/apt-susp', makeApartment('apt-susp', ADMIN_A_UID, 'suspended'), 'owner');
  assert.equal(resS.status, 200, 'seed apt-susp');
  const billRes = await fsSet('apartments/apt-a/months/2026-11', makeBill('2026-11'), 'owner');
  assert.equal(billRes.status, 200, 'seed bill');
  const fundRes = await fsSet('apartments/apt-a/fund/2026', {
    year: 2026,
    totalAmountPaise: 5000000,
    createdAt: new Date(),
    updatedAt: new Date(),
  }, 'owner');
  assert.equal(fundRes.status, 200, 'seed fund');
  const chargeRes = await fsSet('apartments/apt-a/fund/2026/charges/c1', {
    date: new Date(),
    summary: 'Sewage cleanup',
    amountPaise: 250000,
    createdAt: new Date(),
    updatedAt: new Date(),
  }, 'owner');
  assert.equal(chargeRes.status, 200, 'seed charge');
});

test('Apartment access rules', async () => {
  // Public reads allowed
  assert.equal((await fsGet('apartments/apt-a', null)).status, 200);
  // Public writes denied
  assert.equal((await fsPatch('apartments/apt-a', { name: 'Hacked' }, ['name'], null)).status, 403);
  // Admin A edits own apartment
  assert.equal((await fsPatch('apartments/apt-a', { name: 'Updated A', updatedAt: new Date() }, ['name', 'updatedAt'], ADMIN_A_UID)).status, 200);
  // Admin A cannot edit Admin B apartment
  assert.equal((await fsPatch('apartments/apt-b', { name: 'Hacked B', updatedAt: new Date() }, ['name', 'updatedAt'], ADMIN_A_UID)).status, 403);
  // Super Admin can edit any apartment
  assert.equal((await fsPatch('apartments/apt-b', { name: 'SA Updated B', updatedAt: new Date() }, ['name', 'updatedAt'], SUPER_ADMIN_UID)).status, 200);
  // Ordinary user cannot change adminUid
  assert.equal((await fsPatch('apartments/apt-a', { adminUid: OTHER_USER_UID }, ['adminUid'], OTHER_USER_UID)).status, 403);
  // Suspended apartment blocks normal admin write
  assert.equal((await fsPatch('apartments/apt-susp', { name: 'Should Fail', updatedAt: new Date() }, ['name', 'updatedAt'], ADMIN_A_UID)).status, 403);
  // Super Admin can reactivate suspended apartment
  assert.equal((await fsPatch('apartments/apt-susp', { status: 'active', updatedAt: new Date() }, ['status', 'updatedAt'], SUPER_ADMIN_UID)).status, 200);
});

test('Monthly billing rules', async () => {
  assert.equal((await fsGet('apartments/apt-a/months/2026-11', null)).status, 200);
  assert.equal((await fsSet('apartments/apt-a/months/2026-12', makeBill('2026-12'), null)).status, 403);
  assert.equal((await fsSet('apartments/apt-a/months/2026-12', makeBill('2026-12'), ADMIN_B_UID)).status, 403);
  assert.equal((await fsSet('apartments/apt-a/months/2026-12', makeBill('2026-12'), ADMIN_A_UID)).status, 200);
  assert.equal((await fsSet('apartments/apt-b/months/2026-12', makeBill('2026-12'), SUPER_ADMIN_UID)).status, 200);
  assert.equal((await fsDelete('apartments/apt-a/months/2026-11', ADMIN_B_UID)).status, 403);
  assert.equal((await fsDelete('apartments/apt-a/months/2026-11', ADMIN_A_UID)).status, 200);
});

test('Apartment Fund rules', async () => {
  assert.equal((await fsGet('apartments/apt-a/fund/2026', null)).status, 200);
  assert.equal((await fsGet('apartments/apt-a/fund/2026/charges/c1', null)).status, 200);
  assert.equal((await fsSet('apartments/apt-a/fund/2026/charges/c2', {
    date: new Date(),
    summary: 'Unauth',
    amountPaise: 1000,
    createdAt: new Date(),
    updatedAt: new Date(),
  }, null)).status, 403);
  assert.equal((await fsSet('apartments/apt-a/fund/2026/charges/c2', {
    date: new Date(),
    summary: 'Pump repair',
    amountPaise: 300000,
    createdAt: new Date(),
    updatedAt: new Date(),
  }, ADMIN_A_UID)).status, 200);
  assert.equal((await fsSet('apartments/apt-a/fund/2026/charges/c3', {
    date: new Date(),
    summary: 'Super admin charge',
    amountPaise: 50000,
    createdAt: new Date(),
    updatedAt: new Date(),
  }, SUPER_ADMIN_UID)).status, 200);
  assert.equal((await fsDelete('apartments/apt-a/fund/2026/charges/c1', ADMIN_B_UID)).status, 403);
  assert.equal((await fsDelete('apartments/apt-a/fund/2026/charges/c1', ADMIN_A_UID)).status, 200);
});

test('Ownership request and transfer rules', async () => {
  const reqData = {
    requesterUid: REQUESTER_UID,
    requesterEmail: 'req@example.com',
    requesterName: 'Requester',
    status: 'pending',
    createdAt: new Date(),
  };
  // Unauthenticated denied
  assert.equal((await fsSet('apartments/apt-a/ownershipRequests/r1', reqData, null)).status, 403);
  // Signed-in non-admin can create pending request
  assert.equal((await fsSet('apartments/apt-a/ownershipRequests/r1', reqData, REQUESTER_UID)).status, 200);
  // Public cannot read ownership requests
  assert.equal((await fsGet('apartments/apt-a/ownershipRequests/r1', null)).status, 403);
  // Requester cannot approve their own request
  assert.equal((await fsPatch(
    'apartments/apt-a/ownershipRequests/r1',
    { status: 'approved', reviewedAt: new Date(), reviewedByUid: REQUESTER_UID, reviewedByEmail: 'req@example.com' },
    ['status', 'reviewedAt', 'reviewedByUid', 'reviewedByEmail'],
    REQUESTER_UID,
  )).status, 403);
  // Admin A approves request and transfers ownership
  assert.equal((await fsPatch(
    'apartments/apt-a/ownershipRequests/r1',
    { status: 'approved', reviewedAt: new Date(), reviewedByUid: ADMIN_A_UID, reviewedByEmail: 'admin-a@example.com' },
    ['status', 'reviewedAt', 'reviewedByUid', 'reviewedByEmail'],
    ADMIN_A_UID,
  )).status, 200);
  assert.equal((await fsPatch(
    'apartments/apt-a',
    { adminUid: REQUESTER_UID, adminEmail: 'req@example.com', adminName: 'Requester', updatedAt: new Date() },
    ['adminUid', 'adminEmail', 'adminName', 'updatedAt'],
    ADMIN_A_UID,
  )).status, 200);
  // Previous admin immediately loses write access; new admin gains write access
  assert.equal((await fsPatch('apartments/apt-a', { name: 'Old Admin Blocked', updatedAt: new Date() }, ['name', 'updatedAt'], ADMIN_A_UID)).status, 403);
  assert.equal((await fsPatch('apartments/apt-a', { name: 'New Admin Works', updatedAt: new Date() }, ['name', 'updatedAt'], REQUESTER_UID)).status, 200);
});

test('Audit log and legacy token lockdown rules', async () => {
  const logData = {
    actorUid: ADMIN_A_UID,
    actorEmail: 'admin-a@example.com',
    actorRole: 'apartment-admin',
    action: 'bill_created',
    entityType: 'month',
    entityId: '2026-12',
    timestamp: new Date(),
    description: 'Created bill',
  };
  // Unauthorized user cannot create audit log
  assert.equal((await fsSet('apartments/apt-a/auditLogs/l1', logData, OTHER_USER_UID)).status, 403);
  // Admin A can create audit log for own apartment
  assert.equal((await fsSet('apartments/apt-a/auditLogs/l1', logData, ADMIN_A_UID)).status, 200);
  // Public cannot read audit log
  assert.equal((await fsGet('apartments/apt-a/auditLogs/l1', null)).status, 403);
  // Admin A and Super Admin can read audit log
  assert.equal((await fsGet('apartments/apt-a/auditLogs/l1', ADMIN_A_UID)).status, 200);
  assert.equal((await fsGet('apartments/apt-a/auditLogs/l1', SUPER_ADMIN_UID)).status, 200);
  // Audit logs cannot be edited or deleted
  assert.equal((await fsPatch('apartments/apt-a/auditLogs/l1', { description: 'Tampered' }, ['description'], ADMIN_A_UID)).status, 403);
  assert.equal((await fsDelete('apartments/apt-a/auditLogs/l1', ADMIN_A_UID)).status, 403);
  assert.equal((await fsDelete('apartments/apt-a/auditLogs/l1', SUPER_ADMIN_UID)).status, 403);
  // Legacy token collections completely locked down
  assert.equal((await fsGet('apartmentEditorTokens/tok1', ADMIN_A_UID)).status, 403);
  assert.equal((await fsSet('editorWriteProofs/p1', { apartmentId: 'apt-a' }, ADMIN_A_UID)).status, 403);
});

test('Atomic new apartment creation with initial apartment_created audit log', async () => {
  const newId = 'apt-brand-new';
  const commitUrl = `http://${FIRESTORE_HOST}/v1/projects/${PROJECT_ID}/databases/(default)/documents:commit`;
  const basePath = `projects/${PROJECT_ID}/databases/(default)/documents`;

  const res = await fetch(commitUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...authHeader(OTHER_USER_UID),
    },
    body: JSON.stringify({
      writes: [
        {
          update: {
            name: `${basePath}/apartments/${newId}`,
            ...toFields(makeApartment(newId, OTHER_USER_UID, 'active')),
          },
          currentDocument: { exists: false },
        },
        {
          update: {
            name: `${basePath}/apartments/${newId}/auditLogs/init-log`,
            ...toFields({
              actorUid: OTHER_USER_UID,
              actorEmail: `${OTHER_USER_UID}@example.com`,
              actorRole: 'apartment-admin',
              action: 'apartment_created',
              entityType: 'apartment',
              entityId: newId,
              timestamp: new Date(),
              description: `Created apartment ${newId}`,
            }),
          },
          currentDocument: { exists: false },
        },
      ],
    }),
  });
  assert.equal(res.status, 200, `Expected 200 creating apartment+auditLog batch, got ${res.status}: ${await res.text()}`);
});

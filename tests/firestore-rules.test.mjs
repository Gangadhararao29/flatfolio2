import { beforeEach } from 'node:test';
import test from 'node:test';
import assert from 'node:assert/strict';

const PROJECT_ID = 'flatfolio2';
const FIRESTORE_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
const BASE_URL = `http://${FIRESTORE_HOST}/v1/projects/${PROJECT_ID}/databases/(default)/documents`;
const COMMIT_URL = `http://${FIRESTORE_HOST}/v1/projects/${PROJECT_ID}/databases/(default)/documents:commit`;
const CLEAR_URL = `http://${FIRESTORE_HOST}/emulator/v1/projects/${PROJECT_ID}/databases/(default)/documents`;
const DOC_PREFIX = `projects/${PROJECT_ID}/databases/(default)/documents`;

const SUPER_ADMIN_UID = 'gHty9jDCjJW6sKJe1qz7QDalWwf1';
const ADMIN_A_UID = 'admin-a-uid';
const ADMIN_B_UID = 'admin-b-uid';
const REQUESTER_UID = 'requester-uid';
const INVITEE_UID = 'invitee-uid';
const OTHER_USER_UID = 'other-user-uid';

const ADMIN_A_EMAIL = 'admin-a@example.com';
const REQUESTER_EMAIL = 'req@example.com';
const INVITEE_EMAIL = 'invitee@example.com';
const OTHER_EMAIL = 'other@example.com';

function fakeJwt(uid, email = `${uid}@example.com`, emailVerified = true) {
  const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({
    sub: uid,
    user_id: uid,
    email,
    email_verified: emailVerified,
    iss: `https://securetoken.google.com/${PROJECT_ID}`,
    aud: PROJECT_ID,
    iat: Math.floor(Date.now() / 1000) - 60,
    exp: Math.floor(Date.now() / 1000) + 3600,
  })).toString('base64url');
  return `${header}.${payload}.`;
}

function authHeader(uid, email, emailVerified = true) {
  if (uid === 'owner') return { Authorization: 'Bearer owner' };
  if (!uid) return {};
  return { Authorization: `Bearer ${fakeJwt(uid, email, emailVerified)}` };
}

function toFirestoreValue(value) {
  if (value === null || value === undefined) return { nullValue: null };
  if (typeof value === 'boolean') return { booleanValue: value };
  if (typeof value === 'number') {
    return Number.isInteger(value) ? { integerValue: String(value) } : { doubleValue: value };
  }
  if (typeof value === 'string') return { stringValue: value };
  if (value instanceof Date) return { timestampValue: value.toISOString() };
  if (Array.isArray(value)) return { arrayValue: { values: value.map(toFirestoreValue) } };
  if (typeof value === 'object') {
    return {
      mapValue: {
        fields: Object.fromEntries(Object.entries(value).map(([k, v]) => [k, toFirestoreValue(v)])),
      },
    };
  }
  throw new Error(`Unsupported value: ${typeof value}`);
}

function toFields(obj) {
  return {
    fields: Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, toFirestoreValue(v)])),
  };
}

async function fsGet(path, uid = null, email, emailVerified = true) {
  return fetch(`${BASE_URL}/${path}`, {
    method: 'GET',
    headers: { ...authHeader(uid, email, emailVerified) },
  });
}

async function fsSet(path, data, uid = null, email, emailVerified = true) {
  return fetch(`${BASE_URL}/${path}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...authHeader(uid, email, emailVerified) },
    body: JSON.stringify(toFields(data)),
  });
}

async function fsPatch(path, data, updateMaskFields, uid = null, email, emailVerified = true) {
  const mask = updateMaskFields.map((f) => `updateMask.fieldPaths=${encodeURIComponent(f)}`).join('&');
  return fetch(`${BASE_URL}/${path}?${mask}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...authHeader(uid, email, emailVerified) },
    body: JSON.stringify(toFields(data)),
  });
}

async function fsDelete(path, uid = null, email) {
  return fetch(`${BASE_URL}/${path}`, {
    method: 'DELETE',
    headers: { ...authHeader(uid, email) },
  });
}

async function fsCommit(writes, uid = null, email, emailVerified = true) {
  return fetch(COMMIT_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader(uid, email, emailVerified) },
    body: JSON.stringify({ writes }),
  });
}

function updateWrite(path, data, maskPaths) {
  const write = {
    update: {
      name: `${DOC_PREFIX}/${path}`,
      ...toFields(data),
    },
  };
  if (maskPaths) {
    write.updateMask = { fieldPaths: maskPaths };
  }
  return write;
}

function deleteWrite(path) {
  return { delete: `${DOC_PREFIX}/${path}` };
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
  assert.equal((await fsSet('apartments/apt-a', makeApartment('apt-a', ADMIN_A_UID, 'active'), 'owner')).status, 200);
  assert.equal((await fsSet('apartments/apt-b', makeApartment('apt-b', ADMIN_B_UID, 'active'), 'owner')).status, 200);
  assert.equal((await fsSet('apartments/apt-susp', makeApartment('apt-susp', ADMIN_A_UID, 'suspended'), 'owner')).status, 200);
  assert.equal((await fsSet('apartments/apt-a/months/2026-11', makeBill('2026-11'), 'owner')).status, 200);
  assert.equal((await fsSet('apartments/apt-a/fund/2026', {
    year: 2026,
    totalAmountPaise: 5000000,
    createdAt: new Date(),
    updatedAt: new Date(),
  }, 'owner')).status, 200);
  assert.equal((await fsSet('apartments/apt-a/fund/2026/charges/c1', {
    date: new Date(),
    summary: 'Sewage cleanup',
    amountPaise: 250000,
    createdAt: new Date(),
    updatedAt: new Date(),
  }, 'owner')).status, 200);
});

test('Apartment access, privacy, and deletion rules', async () => {
  // Public get for known apartment link allowed
  assert.equal((await fsGet('apartments/apt-a', null)).status, 200);
  // Public list (anonymous directory enumeration) denied
  assert.equal((await fsGet('apartments', null)).status, 403);
  // Non-super-admin unfiltered list denied
  assert.equal((await fsGet('apartments', ADMIN_A_UID, ADMIN_A_EMAIL)).status, 403);
  assert.equal((await fsGet('apartments', OTHER_USER_UID, OTHER_EMAIL)).status, 403);
  // Apartment admin filtered query (where adminUid == uid) allowed
  const queryUrl = `http://${FIRESTORE_HOST}/v1/projects/${PROJECT_ID}/databases/(default)/documents:runQuery`;
  const adminQueryRes = await fetch(queryUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader(ADMIN_A_UID, ADMIN_A_EMAIL) },
    body: JSON.stringify({
      structuredQuery: {
        from: [{ collectionId: 'apartments' }],
        where: {
          fieldFilter: {
            field: { fieldPath: 'adminUid' },
            op: 'EQUAL',
            value: { stringValue: ADMIN_A_UID },
          },
        },
      },
    }),
  });
  assert.equal(adminQueryRes.status, 200);
  // Super Admin unfiltered list allowed
  assert.equal((await fsGet('apartments', SUPER_ADMIN_UID)).status, 200);
  // Public writes denied
  assert.equal((await fsPatch('apartments/apt-a', { name: 'Hacked' }, ['name'], null)).status, 403);
  // Admin A edits own apartment
  assert.equal((await fsPatch('apartments/apt-a', { name: 'Updated A', updatedAt: new Date() }, ['name', 'updatedAt'], ADMIN_A_UID, ADMIN_A_EMAIL)).status, 200);
  // Admin A cannot edit Admin B apartment
  assert.equal((await fsPatch('apartments/apt-b', { name: 'Hacked B', updatedAt: new Date() }, ['name', 'updatedAt'], ADMIN_A_UID, ADMIN_A_EMAIL)).status, 403);
  // Super Admin can edit any apartment
  assert.equal((await fsPatch('apartments/apt-b', { name: 'SA Updated B', updatedAt: new Date() }, ['name', 'updatedAt'], SUPER_ADMIN_UID)).status, 200);
  // Suspended apartment blocks normal admin write
  assert.equal((await fsPatch('apartments/apt-susp', { name: 'Should Fail', updatedAt: new Date() }, ['name', 'updatedAt'], ADMIN_A_UID, ADMIN_A_EMAIL)).status, 403);
  // Super Admin can reactivate suspended apartment
  assert.equal((await fsPatch('apartments/apt-susp', { status: 'active', updatedAt: new Date() }, ['status', 'updatedAt'], SUPER_ADMIN_UID)).status, 200);
  // Ordinary apartment admin CANNOT permanently delete apartment
  assert.equal((await fsDelete('apartments/apt-a', ADMIN_A_UID, ADMIN_A_EMAIL)).status, 403);
  // Arbitrary adminUid change by current admin WITHOUT matching approved request is DENIED
  assert.equal((await fsPatch(
    'apartments/apt-a',
    { adminUid: OTHER_USER_UID, adminEmail: OTHER_EMAIL, adminName: 'Other', updatedAt: new Date() },
    ['adminUid', 'adminEmail', 'adminName', 'updatedAt'],
    ADMIN_A_UID,
    ADMIN_A_EMAIL,
  )).status, 403);
});

test('Monthly billing rules', async () => {
  assert.equal((await fsGet('apartments/apt-a/months/2026-11', null)).status, 200);
  assert.equal((await fsSet('apartments/apt-a/months/2026-12', makeBill('2026-12'), null)).status, 403);
  assert.equal((await fsSet('apartments/apt-a/months/2026-12', makeBill('2026-12'), ADMIN_B_UID)).status, 403);
  assert.equal((await fsSet('apartments/apt-a/months/2026-12', makeBill('2026-12'), ADMIN_A_UID, ADMIN_A_EMAIL)).status, 200);
  assert.equal((await fsSet('apartments/apt-b/months/2026-12', makeBill('2026-12'), SUPER_ADMIN_UID)).status, 200);
  assert.equal((await fsDelete('apartments/apt-a/months/2026-11', ADMIN_B_UID)).status, 403);
  assert.equal((await fsDelete('apartments/apt-a/months/2026-11', ADMIN_A_UID, ADMIN_A_EMAIL)).status, 200);
});

test('Apartment Fund rules', async () => {
  assert.equal((await fsGet('apartments/apt-a/fund/2026', null)).status, 200);
  assert.equal((await fsGet('apartments/apt-a/fund/2026/charges/c1', null)).status, 200);
  assert.equal((await fsSet('apartments/apt-a/fund/2026/charges/c2', {
    date: new Date(), summary: 'Unauth', amountPaise: 1000, createdAt: new Date(), updatedAt: new Date(),
  }, null)).status, 403);
  assert.equal((await fsSet('apartments/apt-a/fund/2026/charges/c2', {
    date: new Date(), summary: 'Pump repair', amountPaise: 300000, createdAt: new Date(), updatedAt: new Date(),
  }, ADMIN_A_UID, ADMIN_A_EMAIL)).status, 200);
  assert.equal((await fsDelete('apartments/apt-a/fund/2026/charges/c1', ADMIN_B_UID)).status, 403);
  assert.equal((await fsDelete('apartments/apt-a/fund/2026/charges/c1', ADMIN_A_UID, ADMIN_A_EMAIL)).status, 200);
});

test('Atomic Request Admin Access rules (bidirectional enforcement)', async () => {
  const reqData = {
    requesterUid: REQUESTER_UID,
    requesterEmail: REQUESTER_EMAIL,
    requesterName: 'Requester',
    status: 'pending',
    createdAt: new Date(),
  };

  // Unauthenticated denied
  assert.equal((await fsSet('apartments/apt-a/ownershipRequests/r1', reqData, null)).status, 403);
  // Unverified email claim denied
  assert.equal((await fsSet('apartments/apt-a/ownershipRequests/r-unver', reqData, REQUESTER_UID, REQUESTER_EMAIL, false)).status, 403);
  // Missing email claim denied
  const noEmailHeader = {
    Authorization: `Bearer ${Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url')}.${Buffer.from(JSON.stringify({
      sub: REQUESTER_UID, user_id: REQUESTER_UID, iss: `https://securetoken.google.com/${PROJECT_ID}`, aud: PROJECT_ID,
      iat: Math.floor(Date.now() / 1000) - 60, exp: Math.floor(Date.now() / 1000) + 3600,
    })).toString('base64url')}.`,
  };
  const noEmailRes = await fetch(`${BASE_URL}/apartments/apt-a/ownershipRequests/r-noemail`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...noEmailHeader },
    body: JSON.stringify(toFields(reqData)),
  });
  assert.equal(noEmailRes.status, 403);
  // Mismatched email claim denied
  assert.equal((await fsSet('apartments/apt-a/ownershipRequests/r-mismatch', {
    ...reqData, requesterEmail: OTHER_EMAIL,
  }, REQUESTER_UID, REQUESTER_EMAIL, true)).status, 403);
  // Spoofed requesterUid denied
  assert.equal((await fsSet('apartments/apt-a/ownershipRequests/r-spoof', {
    ...reqData, requesterUid: OTHER_USER_UID,
  }, REQUESTER_UID, REQUESTER_EMAIL)).status, 403);
  // Valid signed-in request + audit log succeeds atomically
  const createRes = await fsCommit([
    updateWrite('apartments/apt-a/ownershipRequests/r1', reqData),
    updateWrite('apartments/apt-a/auditLogs/req-log-1', {
      actorUid: REQUESTER_UID,
      actorEmail: REQUESTER_EMAIL,
      actorRole: 'user',
      action: 'ownership_request_submitted',
      entityType: 'ownershipRequest',
      entityId: 'r1',
      timestamp: new Date(),
      description: 'Requested admin access',
    }),
  ], REQUESTER_UID, REQUESTER_EMAIL);
  assert.equal(createRes.status, 200, `Expected 200 for request+audit commit: ${await createRes.clone().text()}`);

  // Public cannot read ownership requests
  assert.equal((await fsGet('apartments/apt-a/ownershipRequests/r1', null)).status, 403);
  // Requester cannot approve own request
  assert.equal((await fsPatch(
    'apartments/apt-a/ownershipRequests/r1',
    { status: 'approved', reviewedAt: new Date(), reviewedByUid: REQUESTER_UID, reviewedByEmail: REQUESTER_EMAIL },
    ['status', 'reviewedAt', 'reviewedByUid', 'reviewedByEmail'],
    REQUESTER_UID,
    REQUESTER_EMAIL,
  )).status, 403);

  // Approving request WITHOUT transferring apartment ownership in the same commit is DENIED
  assert.equal((await fsPatch(
    'apartments/apt-a/ownershipRequests/r1',
    { status: 'approved', reviewedAt: new Date(), reviewedByUid: ADMIN_A_UID, reviewedByEmail: ADMIN_A_EMAIL },
    ['status', 'reviewedAt', 'reviewedByUid', 'reviewedByEmail'],
    ADMIN_A_UID,
    ADMIN_A_EMAIL,
  )).status, 403);

  // Transferring apartment ownership WITHOUT approving request in the same commit is DENIED
  assert.equal((await fsPatch(
    'apartments/apt-a',
    {
      adminUid: REQUESTER_UID,
      adminEmail: REQUESTER_EMAIL,
      adminName: 'Requester',
      updatedAt: new Date(),
      lastOwnershipTransfer: { type: 'request', id: 'r1' },
    },
    ['adminUid', 'adminEmail', 'adminName', 'updatedAt', 'lastOwnershipTransfer'],
    ADMIN_A_UID,
    ADMIN_A_EMAIL,
  )).status, 403);

  // Atomic approval + ownership transfer + audit log SUCCEEDS
  const approveRes = await fsCommit([
    updateWrite('apartments/apt-a', {
      adminUid: REQUESTER_UID,
      adminEmail: REQUESTER_EMAIL,
      adminName: 'Requester',
      updatedAt: new Date(),
      lastOwnershipTransfer: { type: 'request', id: 'r1' },
    }, ['adminUid', 'adminEmail', 'adminName', 'updatedAt', 'lastOwnershipTransfer']),
    updateWrite('apartments/apt-a/ownershipRequests/r1', {
      status: 'approved',
      reviewedAt: new Date(),
      reviewedByUid: ADMIN_A_UID,
      reviewedByEmail: ADMIN_A_EMAIL,
    }, ['status', 'reviewedAt', 'reviewedByUid', 'reviewedByEmail']),
    updateWrite('apartments/apt-a/auditLogs/approve-log-1', {
      actorUid: ADMIN_A_UID,
      actorEmail: ADMIN_A_EMAIL,
      actorRole: 'apartment-admin',
      action: 'ownership_request_approved',
      entityType: 'apartment',
      entityId: 'apt-a',
      timestamp: new Date(),
      description: 'Approved transfer',
    }),
  ], ADMIN_A_UID, ADMIN_A_EMAIL);
  assert.equal(approveRes.status, 200, `Expected 200 for atomic approval: ${await approveRes.clone().text()}`);

  // Previous admin immediately loses edit access, retains public read access
  assert.equal((await fsPatch('apartments/apt-a', { name: 'Blocked', updatedAt: new Date() }, ['name', 'updatedAt'], ADMIN_A_UID, ADMIN_A_EMAIL)).status, 403);
  assert.equal((await fsGet('apartments/apt-a', ADMIN_A_UID, ADMIN_A_EMAIL)).status, 200);
  // New admin gains edit access
  assert.equal((await fsPatch('apartments/apt-a', { name: 'New Owner Edit', updatedAt: new Date() }, ['name', 'updatedAt'], REQUESTER_UID, REQUESTER_EMAIL)).status, 200);
});

test('Direct email ownership invitation rules (positive & negative)', async () => {
  const futureExpiry = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  const pastExpiry = new Date(Date.now() - 60 * 1000);

  const validInvite = {
    apartmentId: 'apt-a',
    invitedEmail: INVITEE_EMAIL,
    expectedAdminUid: ADMIN_A_UID,
    createdByUid: ADMIN_A_UID,
    createdByEmail: ADMIN_A_EMAIL,
    createdByRole: 'apartment-admin',
    status: 'pending',
    createdAt: new Date(),
    expiresAt: futureExpiry,
  };

  // Current admin creates invitation; ownership stays with ADMIN_A_UID
  assert.equal((await fsSet('apartments/apt-a/ownershipInvitations/inv1', validInvite, ADMIN_A_UID, ADMIN_A_EMAIL)).status, 200);
  // Create expired invitation (seeded with owner)
  assert.equal((await fsSet('apartments/apt-a/ownershipInvitations/inv-exp', {
    ...validInvite, expiresAt: pastExpiry,
  }, 'owner')).status, 200);
  // Create cancelled invitation (seeded with owner)
  assert.equal((await fsSet('apartments/apt-a/ownershipInvitations/inv-can', {
    ...validInvite, status: 'cancelled', cancelledAt: new Date(), cancelledByUid: ADMIN_A_UID,
  }, 'owner')).status, 200);

  // Wrong email CANNOT read or accept invitation
  assert.equal((await fsGet('apartments/apt-a/ownershipInvitations/inv1', OTHER_USER_UID, OTHER_EMAIL)).status, 403);
  const wrongEmailAccept = await fsCommit([
    updateWrite('apartments/apt-a', {
      adminUid: OTHER_USER_UID,
      adminEmail: OTHER_EMAIL,
      adminName: 'Other',
      updatedAt: new Date(),
      lastOwnershipTransfer: { type: 'invitation', id: 'inv1' },
    }, ['adminUid', 'adminEmail', 'adminName', 'updatedAt', 'lastOwnershipTransfer']),
    updateWrite('apartments/apt-a/ownershipInvitations/inv1', {
      status: 'accepted',
      acceptedAt: new Date(),
      acceptedByUid: OTHER_USER_UID,
      acceptedByEmail: OTHER_EMAIL,
      acceptedByName: 'Other',
    }, ['status', 'acceptedAt', 'acceptedByUid', 'acceptedByEmail', 'acceptedByName']),
  ], OTHER_USER_UID, OTHER_EMAIL);
  assert.equal(wrongEmailAccept.status, 403);

  // Unverified email CANNOT accept invitation
  const unverifiedAccept = await fsCommit([
    updateWrite('apartments/apt-a', {
      adminUid: INVITEE_UID,
      adminEmail: INVITEE_EMAIL,
      adminName: 'Invitee',
      updatedAt: new Date(),
      lastOwnershipTransfer: { type: 'invitation', id: 'inv1' },
    }, ['adminUid', 'adminEmail', 'adminName', 'updatedAt', 'lastOwnershipTransfer']),
    updateWrite('apartments/apt-a/ownershipInvitations/inv1', {
      status: 'accepted',
      acceptedAt: new Date(),
      acceptedByUid: INVITEE_UID,
      acceptedByEmail: INVITEE_EMAIL,
      acceptedByName: 'Invitee',
    }, ['status', 'acceptedAt', 'acceptedByUid', 'acceptedByEmail', 'acceptedByName']),
  ], INVITEE_UID, INVITEE_EMAIL, false);
  assert.equal(unverifiedAccept.status, 403);

  // Expired invitation CANNOT be accepted
  const expiredAccept = await fsCommit([
    updateWrite('apartments/apt-a', {
      adminUid: INVITEE_UID,
      adminEmail: INVITEE_EMAIL,
      adminName: 'Invitee',
      updatedAt: new Date(),
      lastOwnershipTransfer: { type: 'invitation', id: 'inv-exp' },
    }, ['adminUid', 'adminEmail', 'adminName', 'updatedAt', 'lastOwnershipTransfer']),
    updateWrite('apartments/apt-a/ownershipInvitations/inv-exp', {
      status: 'accepted',
      acceptedAt: new Date(),
      acceptedByUid: INVITEE_UID,
      acceptedByEmail: INVITEE_EMAIL,
      acceptedByName: 'Invitee',
    }, ['status', 'acceptedAt', 'acceptedByUid', 'acceptedByEmail', 'acceptedByName']),
  ], INVITEE_UID, INVITEE_EMAIL, true);
  assert.equal(expiredAccept.status, 403);

  // Cancelled invitation CANNOT be accepted
  const cancelledAccept = await fsCommit([
    updateWrite('apartments/apt-a', {
      adminUid: INVITEE_UID,
      adminEmail: INVITEE_EMAIL,
      adminName: 'Invitee',
      updatedAt: new Date(),
      lastOwnershipTransfer: { type: 'invitation', id: 'inv-can' },
    }, ['adminUid', 'adminEmail', 'adminName', 'updatedAt', 'lastOwnershipTransfer']),
    updateWrite('apartments/apt-a/ownershipInvitations/inv-can', {
      status: 'accepted',
      acceptedAt: new Date(),
      acceptedByUid: INVITEE_UID,
      acceptedByEmail: INVITEE_EMAIL,
      acceptedByName: 'Invitee',
    }, ['status', 'acceptedAt', 'acceptedByUid', 'acceptedByEmail', 'acceptedByName']),
  ], INVITEE_UID, INVITEE_EMAIL, true);
  assert.equal(cancelledAccept.status, 403);

  // Valid recipient accepting WITHOUT updating apartment is DENIED
  assert.equal((await fsPatch(
    'apartments/apt-a/ownershipInvitations/inv1',
    {
      status: 'accepted',
      acceptedAt: new Date(),
      acceptedByUid: INVITEE_UID,
      acceptedByEmail: INVITEE_EMAIL,
      acceptedByName: 'Invitee',
    },
    ['status', 'acceptedAt', 'acceptedByUid', 'acceptedByEmail', 'acceptedByName'],
    INVITEE_UID,
    INVITEE_EMAIL,
    true,
  )).status, 403);

  // Valid atomic acceptance by verified matching email SUCCEEDS
  const validAccept = await fsCommit([
    updateWrite('apartments/apt-a', {
      adminUid: INVITEE_UID,
      adminEmail: INVITEE_EMAIL,
      adminName: 'Invitee',
      updatedAt: new Date(),
      lastOwnershipTransfer: { type: 'invitation', id: 'inv1' },
    }, ['adminUid', 'adminEmail', 'adminName', 'updatedAt', 'lastOwnershipTransfer']),
    updateWrite('apartments/apt-a/ownershipInvitations/inv1', {
      status: 'accepted',
      acceptedAt: new Date(),
      acceptedByUid: INVITEE_UID,
      acceptedByEmail: INVITEE_EMAIL,
      acceptedByName: 'Invitee',
    }, ['status', 'acceptedAt', 'acceptedByUid', 'acceptedByEmail', 'acceptedByName']),
    updateWrite('apartments/apt-a/auditLogs/inv-accept-log', {
      actorUid: INVITEE_UID,
      actorEmail: INVITEE_EMAIL,
      actorRole: 'user',
      action: 'ownership_invitation_accepted',
      entityType: 'apartment',
      entityId: 'apt-a',
      timestamp: new Date(),
      description: 'Accepted direct invitation',
    }),
  ], INVITEE_UID, INVITEE_EMAIL, true);
  assert.equal(validAccept.status, 200, `Expected 200 for valid invite accept: ${await validAccept.clone().text()}`);

  // Already accepted invitation CANNOT be reused
  const reuseAccept = await fsCommit([
    updateWrite('apartments/apt-a', {
      adminUid: INVITEE_UID,
      adminEmail: INVITEE_EMAIL,
      adminName: 'Invitee',
      updatedAt: new Date(),
      lastOwnershipTransfer: { type: 'invitation', id: 'inv1' },
    }, ['adminUid', 'adminEmail', 'adminName', 'updatedAt', 'lastOwnershipTransfer']),
    updateWrite('apartments/apt-a/ownershipInvitations/inv1', {
      status: 'accepted',
      acceptedAt: new Date(),
      acceptedByUid: INVITEE_UID,
      acceptedByEmail: INVITEE_EMAIL,
      acceptedByName: 'Invitee',
    }, ['status', 'acceptedAt', 'acceptedByUid', 'acceptedByEmail', 'acceptedByName']),
  ], INVITEE_UID, INVITEE_EMAIL, true);
  assert.equal(reuseAccept.status, 403);

  // Previous admin lost edit access; new admin has edit access
  assert.equal((await fsPatch('apartments/apt-a', { name: 'Old Admin Blocked', updatedAt: new Date() }, ['name', 'updatedAt'], ADMIN_A_UID, ADMIN_A_EMAIL)).status, 403);
  assert.equal((await fsPatch('apartments/apt-a', { name: 'Invitee Edit OK', updatedAt: new Date() }, ['name', 'updatedAt'], INVITEE_UID, INVITEE_EMAIL)).status, 200);
});

test('Stale Super Admin invitation is rejected after apartment ownership changes', async () => {
  const futureExpiry = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  // Super Admin creates invitation while ADMIN_A_UID owns apt-a
  assert.equal((await fsSet('apartments/apt-a/ownershipInvitations/sa-stale-inv', {
    apartmentId: 'apt-a',
    invitedEmail: INVITEE_EMAIL,
    expectedAdminUid: ADMIN_A_UID,
    createdByUid: SUPER_ADMIN_UID,
    createdByEmail: 'sa@example.com',
    createdByRole: 'super-admin',
    status: 'pending',
    createdAt: new Date(),
    expiresAt: futureExpiry,
  }, SUPER_ADMIN_UID)).status, 200);

  // Apartment ownership changes to ADMIN_B_UID (e.g., via approved request)
  assert.equal((await fsSet('apartments/apt-a', makeApartment('apt-a', ADMIN_B_UID, 'active'), 'owner')).status, 200);

  // Stale Super Admin invitation CANNOT override the new owner
  const staleAccept = await fsCommit([
    updateWrite('apartments/apt-a', {
      adminUid: INVITEE_UID,
      adminEmail: INVITEE_EMAIL,
      adminName: 'Invitee',
      updatedAt: new Date(),
      lastOwnershipTransfer: { type: 'invitation', id: 'sa-stale-inv' },
    }, ['adminUid', 'adminEmail', 'adminName', 'updatedAt', 'lastOwnershipTransfer']),
    updateWrite('apartments/apt-a/ownershipInvitations/sa-stale-inv', {
      status: 'accepted',
      acceptedAt: new Date(),
      acceptedByUid: INVITEE_UID,
      acceptedByEmail: INVITEE_EMAIL,
      acceptedByName: 'Invitee',
    }, ['status', 'acceptedAt', 'acceptedByUid', 'acceptedByEmail', 'acceptedByName']),
  ], INVITEE_UID, INVITEE_EMAIL, true);
  assert.equal(staleAccept.status, 403);
});

test('Audit log immutability, Super Admin recursive delete, and legacy token lockdown', async () => {
  const logData = {
    actorUid: ADMIN_A_UID,
    actorEmail: ADMIN_A_EMAIL,
    actorRole: 'apartment-admin',
    action: 'bill_created',
    entityType: 'month',
    entityId: '2026-12',
    timestamp: new Date(),
    description: 'Created bill',
  };
  assert.equal((await fsSet('apartments/apt-a/auditLogs/l1', logData, OTHER_USER_UID, OTHER_EMAIL)).status, 403);
  assert.equal((await fsSet('apartments/apt-a/auditLogs/l1', logData, ADMIN_A_UID, ADMIN_A_EMAIL)).status, 200);
  assert.equal((await fsGet('apartments/apt-a/auditLogs/l1', null)).status, 403);
  assert.equal((await fsGet('apartments/apt-a/auditLogs/l1', ADMIN_A_UID, ADMIN_A_EMAIL)).status, 200);
  assert.equal((await fsGet('apartments/apt-a/auditLogs/l1', SUPER_ADMIN_UID)).status, 200);
  // Audit logs cannot be edited or deleted standalone
  assert.equal((await fsPatch('apartments/apt-a/auditLogs/l1', { description: 'Tampered' }, ['description'], ADMIN_A_UID, ADMIN_A_EMAIL)).status, 403);
  assert.equal((await fsDelete('apartments/apt-a/auditLogs/l1', ADMIN_A_UID, ADMIN_A_EMAIL)).status, 403);
  assert.equal((await fsDelete('apartments/apt-a/auditLogs/l1', SUPER_ADMIN_UID)).status, 403);
  // Super Admin CAN delete audit log atomically together with the parent apartment document
  const delAptRes = await fsCommit([
    deleteWrite('apartments/apt-a/auditLogs/l1'),
    deleteWrite('apartments/apt-a'),
  ], SUPER_ADMIN_UID);
  assert.equal(delAptRes.status, 200, `Expected 200 for Super Admin atomic apt+audit delete: ${await delAptRes.clone().text()}`);
  assert.equal((await fsGet('apartments/apt-a', SUPER_ADMIN_UID)).status, 404);
  assert.equal((await fsGet('apartments/apt-a/auditLogs/l1', SUPER_ADMIN_UID)).status, 404);

  // Legacy token collections completely locked down
  assert.equal((await fsGet('apartmentEditorTokens/tok1', ADMIN_A_UID, ADMIN_A_EMAIL)).status, 403);
  assert.equal((await fsSet('editorWriteProofs/p1', { apartmentId: 'apt-a' }, ADMIN_A_UID, ADMIN_A_EMAIL)).status, 403);
});

test('Cancel ownership request atomically writes audit log', async () => {
  assert.equal((await fsCommit([
    updateWrite('apartments/apt-a/ownershipRequests/r-cancel', {
      requesterUid: REQUESTER_UID,
      requesterEmail: REQUESTER_EMAIL,
      requesterName: 'Requester',
      status: 'pending',
      createdAt: new Date(),
    }),
    updateWrite('apartments/apt-a/auditLogs/r-cancel-submit', {
      actorUid: REQUESTER_UID,
      actorEmail: REQUESTER_EMAIL,
      actorRole: 'user',
      action: 'ownership_request_submitted',
      entityType: 'ownershipRequest',
      entityId: 'r-cancel',
      timestamp: new Date(),
    }),
  ], REQUESTER_UID, REQUESTER_EMAIL)).status, 200);

  // Other user cannot cancel or spoof cancel audit log
  assert.equal((await fsCommit([
    updateWrite('apartments/apt-a/ownershipRequests/r-cancel', {
      status: 'cancelled',
      reviewedAt: new Date(),
    }, ['status', 'reviewedAt']),
    updateWrite('apartments/apt-a/auditLogs/r-cancel-spoof', {
      actorUid: OTHER_USER_UID,
      actorEmail: OTHER_EMAIL,
      actorRole: 'user',
      action: 'ownership_request_cancelled',
      entityType: 'ownershipRequest',
      entityId: 'r-cancel',
      timestamp: new Date(),
    }),
  ], OTHER_USER_UID, OTHER_EMAIL)).status, 403);

  // Requester cancels atomically with audit log
  const cancelRes = await fsCommit([
    updateWrite('apartments/apt-a/ownershipRequests/r-cancel', {
      status: 'cancelled',
      reviewedAt: new Date(),
    }, ['status', 'reviewedAt']),
    updateWrite('apartments/apt-a/auditLogs/r-cancel-audit', {
      actorUid: REQUESTER_UID,
      actorEmail: REQUESTER_EMAIL,
      actorRole: 'user',
      action: 'ownership_request_cancelled',
      entityType: 'ownershipRequest',
      entityId: 'r-cancel',
      timestamp: new Date(),
      description: 'Ownership access request cancelled',
      changes: { apartmentId: 'apt-a', requestId: 'r-cancel' },
    }),
  ], REQUESTER_UID, REQUESTER_EMAIL);
  assert.equal(cancelRes.status, 200, `Expected 200 for atomic cancel+audit: ${await cancelRes.clone().text()}`);
});

test('Super Admin recursive apartment deletion removes all 520 audit logs and nested data', async () => {
  const aptId = 'apt-del-large';
  assert.equal((await fsSet(`apartments/${aptId}`, makeApartment(aptId, ADMIN_A_UID, 'active'), 'owner')).status, 200);
  assert.equal((await fsSet(`apartments/${aptId}/months/2026-11`, makeBill('2026-11'), 'owner')).status, 200);
  assert.equal((await fsSet(`apartments/${aptId}/fund/2026`, {
    year: 2026, totalAmountPaise: 100000, createdAt: new Date(), updatedAt: new Date(),
  }, 'owner')).status, 200);
  assert.equal((await fsSet(`apartments/${aptId}/fund/2026/charges/c1`, {
    date: new Date(), summary: 'Charge 1', amountPaise: 5000, createdAt: new Date(), updatedAt: new Date(),
  }, 'owner')).status, 200);
  assert.equal((await fsSet(`apartments/${aptId}/ownershipRequests/r1`, {
    requesterUid: REQUESTER_UID, requesterEmail: REQUESTER_EMAIL, requesterName: 'Req', status: 'pending', createdAt: new Date(),
  }, 'owner')).status, 200);
  assert.equal((await fsSet(`apartments/${aptId}/ownershipInvitations/i1`, {
    apartmentId: aptId,
    invitedEmail: INVITEE_EMAIL,
    createdByUid: ADMIN_A_UID,
    createdByEmail: ADMIN_A_EMAIL,
    createdByRole: 'apartment-admin',
    status: 'pending',
    createdAt: new Date(),
    expiresAt: new Date(Date.now() + 86400000),
  }, 'owner')).status, 200);

  // Seed 520 audit logs (exceeds single Firestore 450/500 batch limit)
  const totalAuditLogs = 520;
  for (let i = 0; i < totalAuditLogs; i += 250) {
    const writes = [];
    for (let j = i; j < Math.min(i + 250, totalAuditLogs); j += 1) {
      writes.push(updateWrite(`apartments/${aptId}/auditLogs/log-${String(j).padStart(4, '0')}`, {
        actorUid: ADMIN_A_UID,
        actorEmail: ADMIN_A_EMAIL,
        actorRole: 'apartment-admin',
        action: 'bill_edited',
        entityType: 'month',
        entityId: '2026-11',
        timestamp: new Date(),
      }));
    }
    assert.equal((await fsCommit(writes, 'owner')).status, 200, `seed audit chunk ${i}`);
  }

  // Ordinary admin CANNOT delete apartment
  assert.equal((await fsDelete(`apartments/${aptId}`, ADMIN_A_UID, ADMIN_A_EMAIL)).status, 403);

  // 1. Delete non-audit subcollections first
  const nonAuditRes = await fsCommit([
    deleteWrite(`apartments/${aptId}/months/2026-11`),
    deleteWrite(`apartments/${aptId}/fund/2026/charges/c1`),
    deleteWrite(`apartments/${aptId}/fund/2026`),
    deleteWrite(`apartments/${aptId}/ownershipRequests/r1`),
    deleteWrite(`apartments/${aptId}/ownershipInvitations/i1`),
  ], SUPER_ADMIN_UID);
  assert.equal(nonAuditRes.status, 200, `delete non-audit failed: ${await nonAuditRes.clone().text()}`);

  // 2. Delete parent apartment document
  assert.equal((await fsDelete(`apartments/${aptId}`, SUPER_ADMIN_UID)).status, 200);

  // 3. Delete ALL 520 audit logs in batches of 450 AFTER parent document deletion
  for (let i = 0; i < totalAuditLogs; i += 450) {
    const writes = [];
    for (let j = i; j < Math.min(i + 450, totalAuditLogs); j += 1) {
      writes.push(deleteWrite(`apartments/${aptId}/auditLogs/log-${String(j).padStart(4, '0')}`));
    }
    const delAuditRes = await fsCommit(writes, SUPER_ADMIN_UID);
    assert.equal(delAuditRes.status, 200, `delete audit chunk ${i} failed: ${await delAuditRes.clone().text()}`);
  }

  // 4. Verify ZERO documents remain across parent and every nested subcollection
  assert.equal((await fsGet(`apartments/${aptId}`, SUPER_ADMIN_UID)).status, 404);
  const subcollections = ['months', 'fund', 'ownershipRequests', 'ownershipInvitations', 'auditLogs'];
  for (const sub of subcollections) {
    const listRes = await fsGet(`apartments/${aptId}/${sub}?pageSize=100`, SUPER_ADMIN_UID);
    assert.equal(listRes.status, 200);
    const body = await listRes.json();
    assert.equal(body.documents?.length ?? 0, 0, `Expected 0 remaining docs in ${sub}, found ${body.documents?.length}`);
  }
});

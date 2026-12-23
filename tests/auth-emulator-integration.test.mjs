import { beforeEach } from 'node:test';
import test from 'node:test';
import assert from 'node:assert/strict';

const PROJECT_ID = 'flatfolio2';
const FIRESTORE_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
const AUTH_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9099';
const FS_BASE = `http://${FIRESTORE_HOST}/v1/projects/${PROJECT_ID}/databases/(default)/documents`;
const FS_COMMIT = `http://${FIRESTORE_HOST}/v1/projects/${PROJECT_ID}/databases/(default)/documents:commit`;
const FS_CLEAR = `http://${FIRESTORE_HOST}/emulator/v1/projects/${PROJECT_ID}/databases/(default)/documents`;
const AUTH_CLEAR = `http://${AUTH_HOST}/emulator/v1/projects/${PROJECT_ID}/accounts`;
const AUTH_SIGNUP = `http://${AUTH_HOST}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake-api-key`;
const AUTH_UPDATE = `http://${AUTH_HOST}/identitytoolkit.googleapis.com/v1/accounts:update?key=fake-api-key`;
const DOC_PREFIX = `projects/${PROJECT_ID}/databases/(default)/documents`;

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

async function createAuthUser(email, password = 'password123', displayName = '') {
  const res = await fetch(AUTH_SIGNUP, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, returnSecureToken: true }),
  });
  assert.equal(res.ok, true, `Failed to sign up ${email} in Auth Emulator`);
  const data = await res.json();

  if (displayName) {
    await fetch(AUTH_UPDATE, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken: data.idToken, displayName, returnSecureToken: true }),
    });
  }

  return { uid: data.localId, email: data.email, idToken: data.idToken };
}

async function markEmailVerified(uid) {
  // Use Auth Emulator admin endpoint to set emailVerified = true (simulating Google Sign-In).
  const res = await fetch(
    `http://${AUTH_HOST}/identitytoolkit.googleapis.com/v1/projects/${PROJECT_ID}/accounts:update`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer owner',
      },
      body: JSON.stringify({ localId: uid, emailVerified: true }),
    },
  );
  assert.equal(res.ok, true, `Failed to verify email for ${uid}: ${await res.text()}`);
}

async function refreshIdToken(email, password = 'password123') {
  const res = await fetch(
    `http://${AUTH_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake-api-key`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, returnSecureToken: true }),
    },
  );
  assert.equal(res.ok, true, `Failed to sign in ${email}`);
  const data = await res.json();
  return data.idToken;
}

function makeApartment(id, admin) {
  return {
    uniqueId: id,
    name: `Integration Apartment ${id}`,
    location: 'Hyderabad',
    startMonth: '2026-01',
    houses: [{ id: 'h1', number: '101' }],
    groups: [{ id: 'common', label: 'Common', allocation: 'equal' }],
    categories: [{ id: 'watchman', label: 'Watchman', group: 'common', fixedAmountCents: 0, usageUnit: '' }],
    adminUid: admin.uid,
    adminEmail: admin.email,
    adminName: admin.email,
    status: 'active',
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

async function fsCommit(writes, idToken) {
  return fetch(FS_COMMIT, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({ writes }),
  });
}

async function fsPatch(path, data, maskPaths, idToken) {
  const mask = maskPaths.map((f) => `updateMask.fieldPaths=${encodeURIComponent(f)}`).join('&');
  return fetch(`${FS_BASE}/${path}?${mask}`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify(toFields(data)),
  });
}

beforeEach(async () => {
  await fetch(FS_CLEAR, { method: 'DELETE' });
  await fetch(AUTH_CLEAR, { method: 'DELETE', headers: { Authorization: 'Bearer owner' } });
});

test('Auth Emulator: end-to-end Request Admin Access workflow', async () => {
  const admin = await createAuthUser('owner@example.com', 'password123', 'Owner');
  const requester = await createAuthUser('requester@example.com', 'password123', 'Requester');
  await markEmailVerified(admin.uid);
  await markEmailVerified(requester.uid);
  const adminToken = await refreshIdToken(admin.email);
  const requesterToken = await refreshIdToken(requester.email);

  // Admin creates apartment + initial audit log
  const createApt = await fsCommit([
    {
      update: { name: `${DOC_PREFIX}/apartments/int-apt`, ...toFields(makeApartment('int-apt', admin)) },
      currentDocument: { exists: false },
    },
    {
      update: {
        name: `${DOC_PREFIX}/apartments/int-apt/auditLogs/init`,
        ...toFields({
          actorUid: admin.uid,
          actorEmail: admin.email,
          actorRole: 'apartment-admin',
          action: 'apartment_created',
          entityType: 'apartment',
          entityId: 'int-apt',
          timestamp: new Date(),
        }),
      },
      currentDocument: { exists: false },
    },
  ], adminToken);
  assert.equal(createApt.status, 200, `createApt failed: ${await createApt.clone().text()}`);

  // Requester submits ownership request + audit log
  const submitReq = await fsCommit([
    {
      update: {
        name: `${DOC_PREFIX}/apartments/int-apt/ownershipRequests/r1`,
        ...toFields({
          requesterUid: requester.uid,
          requesterEmail: requester.email,
          requesterName: 'Requester',
          status: 'pending',
          createdAt: new Date(),
        }),
      },
    },
    {
      update: {
        name: `${DOC_PREFIX}/apartments/int-apt/auditLogs/req1`,
        ...toFields({
          actorUid: requester.uid,
          actorEmail: requester.email,
          actorRole: 'user',
          action: 'ownership_request_submitted',
          entityType: 'ownershipRequest',
          entityId: 'r1',
          timestamp: new Date(),
        }),
      },
    },
  ], requesterToken);
  assert.equal(submitReq.status, 200, `submitReq failed: ${await submitReq.clone().text()}`);

  // Admin approves request + transfers ownership atomically
  const approveReq = await fsCommit([
    {
      update: {
        name: `${DOC_PREFIX}/apartments/int-apt`,
        ...toFields({
          adminUid: requester.uid,
          adminEmail: requester.email,
          adminName: 'Requester',
          updatedAt: new Date(),
          lastOwnershipTransfer: { type: 'request', id: 'r1' },
        }),
      },
      updateMask: { fieldPaths: ['adminUid', 'adminEmail', 'adminName', 'updatedAt', 'lastOwnershipTransfer'] },
    },
    {
      update: {
        name: `${DOC_PREFIX}/apartments/int-apt/ownershipRequests/r1`,
        ...toFields({
          status: 'approved',
          reviewedAt: new Date(),
          reviewedByUid: admin.uid,
          reviewedByEmail: admin.email,
        }),
      },
      updateMask: { fieldPaths: ['status', 'reviewedAt', 'reviewedByUid', 'reviewedByEmail'] },
    },
    {
      update: {
        name: `${DOC_PREFIX}/apartments/int-apt/auditLogs/appr1`,
        ...toFields({
          actorUid: admin.uid,
          actorEmail: admin.email,
          actorRole: 'apartment-admin',
          action: 'ownership_request_approved',
          entityType: 'apartment',
          entityId: 'int-apt',
          timestamp: new Date(),
        }),
      },
    },
  ], adminToken);
  assert.equal(approveReq.status, 200, `approveReq failed: ${await approveReq.clone().text()}`);

  // Previous admin loses edit access, requester gains edit access
  assert.equal((await fsPatch('apartments/int-apt', { name: 'Denied', updatedAt: new Date() }, ['name', 'updatedAt'], adminToken)).status, 403);
  assert.equal((await fsPatch('apartments/int-apt', { name: 'Allowed', updatedAt: new Date() }, ['name', 'updatedAt'], requesterToken)).status, 200);
});

test('Auth Emulator: end-to-end Direct Email Transfer workflow', async () => {
  const admin = await createAuthUser('owner2@example.com', 'password123', 'Owner 2');
  const invitee = await createAuthUser('invitee@gmail.com', 'password123', 'Invitee');
  const impostor = await createAuthUser('other@gmail.com', 'password123', 'Other');
  await markEmailVerified(admin.uid);
  await markEmailVerified(invitee.uid);
  await markEmailVerified(impostor.uid);
  const adminToken = await refreshIdToken(admin.email);
  const inviteeToken = await refreshIdToken(invitee.email);
  const impostorToken = await refreshIdToken(impostor.email);

  // Admin creates apartment
  const createApt = await fsCommit([
    {
      update: { name: `${DOC_PREFIX}/apartments/int-apt-2`, ...toFields(makeApartment('int-apt-2', admin)) },
      currentDocument: { exists: false },
    },
  ], adminToken);
  assert.equal(createApt.status, 200);

  // Admin invites invitee@gmail.com
  const createInvite = await fsCommit([
    {
      update: {
        name: `${DOC_PREFIX}/apartments/int-apt-2/ownershipInvitations/inv1`,
        ...toFields({
          apartmentId: 'int-apt-2',
          invitedEmail: 'invitee@gmail.com',
          expectedAdminUid: admin.uid,
          createdByUid: admin.uid,
          createdByEmail: admin.email,
          createdByRole: 'apartment-admin',
          status: 'pending',
          createdAt: new Date(),
          expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
        }),
      },
    },
    {
      update: {
        name: `${DOC_PREFIX}/apartments/int-apt-2/auditLogs/inv-create-1`,
        ...toFields({
          actorUid: admin.uid,
          actorEmail: admin.email,
          actorRole: 'apartment-admin',
          action: 'ownership_invitation_created',
          entityType: 'ownershipInvitation',
          entityId: 'inv1',
          timestamp: new Date(),
        }),
      },
    },
  ], adminToken);
  assert.equal(createInvite.status, 200, `createInvite failed: ${await createInvite.clone().text()}`);

  // Impostor with different verified email is DENIED
  const impostorAccept = await fsCommit([
    {
      update: {
        name: `${DOC_PREFIX}/apartments/int-apt-2`,
        ...toFields({
          adminUid: impostor.uid,
          adminEmail: impostor.email,
          adminName: 'Other',
          updatedAt: new Date(),
          lastOwnershipTransfer: { type: 'invitation', id: 'inv1' },
        }),
      },
      updateMask: { fieldPaths: ['adminUid', 'adminEmail', 'adminName', 'updatedAt', 'lastOwnershipTransfer'] },
    },
    {
      update: {
        name: `${DOC_PREFIX}/apartments/int-apt-2/ownershipInvitations/inv1`,
        ...toFields({
          status: 'accepted',
          acceptedAt: new Date(),
          acceptedByUid: impostor.uid,
          acceptedByEmail: impostor.email,
          acceptedByName: 'Other',
        }),
      },
      updateMask: { fieldPaths: ['status', 'acceptedAt', 'acceptedByUid', 'acceptedByEmail', 'acceptedByName'] },
    },
  ], impostorToken);
  assert.equal(impostorAccept.status, 403);

  // Matching verified invitee accepts atomically
  const inviteeAccept = await fsCommit([
    {
      update: {
        name: `${DOC_PREFIX}/apartments/int-apt-2`,
        ...toFields({
          adminUid: invitee.uid,
          adminEmail: invitee.email,
          adminName: 'Invitee',
          updatedAt: new Date(),
          lastOwnershipTransfer: { type: 'invitation', id: 'inv1' },
        }),
      },
      updateMask: { fieldPaths: ['adminUid', 'adminEmail', 'adminName', 'updatedAt', 'lastOwnershipTransfer'] },
    },
    {
      update: {
        name: `${DOC_PREFIX}/apartments/int-apt-2/ownershipInvitations/inv1`,
        ...toFields({
          status: 'accepted',
          acceptedAt: new Date(),
          acceptedByUid: invitee.uid,
          acceptedByEmail: invitee.email,
          acceptedByName: 'Invitee',
        }),
      },
      updateMask: { fieldPaths: ['status', 'acceptedAt', 'acceptedByUid', 'acceptedByEmail', 'acceptedByName'] },
    },
    {
      update: {
        name: `${DOC_PREFIX}/apartments/int-apt-2/auditLogs/inv-accept-1`,
        ...toFields({
          actorUid: invitee.uid,
          actorEmail: invitee.email,
          actorRole: 'user',
          action: 'ownership_invitation_accepted',
          entityType: 'apartment',
          entityId: 'int-apt-2',
          timestamp: new Date(),
        }),
      },
    },
  ], inviteeToken);
  assert.equal(inviteeAccept.status, 200, `inviteeAccept failed: ${await inviteeAccept.clone().text()}`);

  // Previous admin loses edit access, invitee gains edit access
  assert.equal((await fsPatch('apartments/int-apt-2', { name: 'Denied', updatedAt: new Date() }, ['name', 'updatedAt'], adminToken)).status, 403);
  assert.equal((await fsPatch('apartments/int-apt-2', { name: 'Accepted', updatedAt: new Date() }, ['name', 'updatedAt'], inviteeToken)).status, 200);
});

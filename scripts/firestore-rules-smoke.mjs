const projectId = 'demo-flatfolio2';
const baseUrl = `http://127.0.0.1:9327/v1/projects/${projectId}/databases/(default)/documents`;
const documentPrefix = `projects/${projectId}/databases/(default)/documents`;
const apartmentId = 'smoke-apartment';
const token = 'a'.repeat(48);
const proofId = `${apartmentId}_2026-11`;
const monthUrl = `${baseUrl}/apartments/${apartmentId}/months/2026-11`;

function document(fields) {
  return { fields };
}

function string(value) {
  return { stringValue: value };
}

async function request(url, options = {}) {
  return fetch(url, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers ?? {}),
    },
  });
}

async function expectStatus(response, expected, message) {
  if (response.status !== expected) {
    throw new Error(`${message}: expected HTTP ${expected}, received ${response.status}: ${await response.text()}`);
  }
}

await expectStatus(await request(`${baseUrl}/apartments/${apartmentId}`, {
  method: 'PATCH',
  headers: { Authorization: 'Bearer owner' },
  body: JSON.stringify(document({
    name: string('Smoke apartment'),
    editorTokenVersion: { integerValue: '1' },
  })),
}), 200, 'Could not seed apartment');

await expectStatus(await request(`${baseUrl}/apartmentEditorTokens/${token}`, {
  method: 'PATCH',
  headers: { Authorization: 'Bearer owner' },
  body: JSON.stringify(document({
    apartmentId: string(apartmentId),
    version: { integerValue: '1' },
  })),
}), 200, 'Could not seed editor token');

await expectStatus(await request(`${baseUrl}/apartments/${apartmentId}`), 200, 'Public apartment read was denied');
await expectStatus(
  await request(`${baseUrl}/apartmentEditorTokens/${token}`),
  403,
  'Editor token was readable without authorization',
);
await expectStatus(
  await request(monthUrl, {
    method: 'PATCH',
    body: JSON.stringify(document({ month: string('2026-11') })),
  }),
  403,
  'Unauthenticated monthly write was allowed',
);

const nonce = 'first-write';
const writes = [
  {
    update: {
      name: `${documentPrefix}/editorWriteProofs/${proofId}`,
      ...document({
        apartmentId: string(apartmentId),
        monthId: string('2026-11'),
        token: string(token),
        nonce: string(nonce),
      }),
    },
  },
  {
    update: {
      name: `${documentPrefix}/apartments/${apartmentId}/months/2026-11`,
      ...document({
        month: string('2026-11'),
        proofId: string(proofId),
        proofNonce: string(nonce),
      }),
    },
  },
];
await expectStatus(
  await request(`${baseUrl}:commit`, {
    method: 'POST',
    body: JSON.stringify({ writes }),
  }),
  200,
  'Valid editor token could not write a monthly bill',
);
await expectStatus(await request(monthUrl), 200, 'Public monthly bill read was denied');

await expectStatus(
  await request(monthUrl, {
    method: 'PATCH',
    body: JSON.stringify(document({
      month: string('2026-11'),
      proofId: string(proofId),
      proofNonce: string(nonce),
    })),
  }),
  403,
  'A previous write proof could be replayed',
);

console.log('Firestore rules smoke checks passed.');

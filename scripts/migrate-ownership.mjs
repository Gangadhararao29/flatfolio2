/**
 * Controlled Firestore ownership migration script for Flatfolio.
 *
 * Usage (DRY RUN by default — makes NO writes):
 *   node scripts/migrate-ownership.mjs --map=./ownership-map.json
 *
 * Apply writes only after verifying the dry-run output AND backing up Firestore:
 *   node scripts/migrate-ownership.mjs --map=./ownership-map.json --apply
 *
 * ownership-map.json format:
 * {
 *   "apartments": {
 *     "<apartmentId>": {
 *       "adminUid": "<verified Firebase Auth UID>",
 *       "adminEmail": "<verified email>",
 *       "adminName": "<display name>"
 *     }
 *   }
 * }
 *
 * Never guess an adminUid from an email address. Look up the actual UID in
 * Firebase Console -> Authentication -> Users (or Admin SDK getUserByEmail).
 *
 * Do NOT delete legacy apartmentEditorTokens or editorWriteProofs documents
 * until the new UID-based authorization system has been verified in production.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const args = process.argv.slice(2);
const mapArg = args.find((arg) => arg.startsWith('--map='));
const shouldApply = args.includes('--apply');

if (!mapArg) {
  console.error('Error: --map=<path-to-ownership-map.json> is required.');
  process.exit(1);
}

const mapPath = resolve(process.cwd(), mapArg.slice('--map='.length));
const raw = JSON.parse(readFileSync(mapPath, 'utf8'));
const mappings = raw?.apartments;

if (!mappings || typeof mappings !== 'object' || Object.keys(mappings).length === 0) {
  console.error('Error: ownership map must contain a non-empty "apartments" object.');
  process.exit(1);
}

for (const [apartmentId, entry] of Object.entries(mappings)) {
  if (!entry?.adminUid || typeof entry.adminUid !== 'string' || !entry.adminUid.trim()) {
    console.error(`Error: apartment "${apartmentId}" is missing a valid adminUid.`);
    process.exit(1);
  }
  if (!entry?.adminEmail || typeof entry.adminEmail !== 'string') {
    console.error(`Error: apartment "${apartmentId}" is missing adminEmail.`);
    process.exit(1);
  }
}

console.log(`Loaded ${Object.keys(mappings).length} apartment ownership mapping(s) from ${mapPath}`);
console.log(`Mode: ${shouldApply ? 'APPLY (writes enabled)' : 'DRY RUN (no writes)'}`);

for (const [apartmentId, entry] of Object.entries(mappings)) {
  console.log(
    `  - ${apartmentId} -> adminUid=${entry.adminUid}, adminEmail=${entry.adminEmail}, adminName=${entry.adminName || ''}, status=active`,
  );
}

if (!shouldApply) {
  console.log('\nDry run complete. Re-run with --apply once backed up and verified.');
  process.exit(0);
}

// Dynamic import so dry-run works without firebase-admin installed.
let admin;
try {
  admin = await import('firebase-admin');
} catch {
  console.error(
    'Error: "firebase-admin" is required for --apply mode. Run against a backed-up project using a trusted service account (GOOGLE_APPLICATION_CREDENTIALS).',
  );
  process.exit(1);
}

if (admin.default.apps.length === 0) {
  admin.default.initializeApp();
}

const db = admin.default.firestore();
const auth = admin.default.auth();

for (const [apartmentId, entry] of Object.entries(mappings)) {
  const userRecord = await auth.getUser(entry.adminUid);
  const aptRef = db.collection('apartments').doc(apartmentId);
  const snap = await aptRef.get();
  if (!snap.exists) {
    console.warn(`SKIP: apartment "${apartmentId}" does not exist.`);
    continue;
  }

  await aptRef.update({
    adminUid: userRecord.uid,
    adminEmail: entry.adminEmail || userRecord.email || '',
    adminName: entry.adminName || userRecord.displayName || userRecord.email || 'Administrator',
    status: snap.data().status || 'active',
    updatedAt: admin.default.firestore.FieldValue.serverTimestamp(),
  });
  console.log(`UPDATED: ${apartmentId} -> ${userRecord.uid} (${userRecord.email})`);
}

console.log('\nMigration complete. Legacy token collections were NOT deleted.');
